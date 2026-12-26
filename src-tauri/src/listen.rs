//! Voice typing. Speech recognition runs on this computer, in a small Python worker (listen_voice.py) with the free
//! transcribe.cpp library and NVIDIA's Parakeet model. The screens cut the sound at pauses and send one piece at a
//! time; the answer is the words.
//!
//! The library is always the app's own copy, in its data folder. The model (730 MB) is used from where it is when
//! another app already put it in the Hugging Face cache, which is only read; otherwise the app downloads it.
use crate::narrator_pack as pack;
use pack::{clean_err, Download};
use serde::Serialize;
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        mpsc::{self, Receiver, RecvTimeoutError},
        Mutex, Once,
    },
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, AppHandle};

/// The microphone cannot be reached from the Linux web view, so there is no button there.
const SUPPORTED: bool = cfg!(all(windows, target_arch = "x86_64"));
const LIBRARY: [&str; 2] = ["transcribe-cpp==0.6.0", "transcribe-cpp-native==0.6.0"];
const LIBRARY_MB: u32 = 20;
const MODEL_REPO: &str = "parakeet-unified-en-0.6b-gguf";
const MODEL_FILE: &str = "parakeet-unified-en-0.6b-Q8_0.gguf";
const MODEL_MB: u32 = 730;
/// The worker holds the model in memory, so it goes when nobody has spoken for a while.
const IDLE: Duration = Duration::from_secs(600);

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListenStatus {
    supported: bool,
    ready: bool,
    /// What still has to be downloaded.
    megabytes: u32,
}

fn folder(data: &Path) -> PathBuf {
    data.join("voices").join("listen-v2")
}

/// A stopped download leaves a short file behind. The real one is 731 MB.
fn is_model(file: &Path) -> bool {
    fs::metadata(file).is_ok_and(|m| m.len() > 700_000_000)
}

fn cached_model(hub: &Path) -> Option<PathBuf> {
    let versions = hub.join(format!("models--handy-computer--{MODEL_REPO}")).join("snapshots");
    fs::read_dir(versions).ok()?.flatten().map(|e| e.path().join(MODEL_FILE)).find(|p| is_model(p))
}

fn find_model(data: &Path) -> Option<PathBuf> {
    let own = folder(data).join(MODEL_FILE);
    if is_model(&own) {
        return Some(own);
    }
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    cached_model(&PathBuf::from(home).join(".cache").join("huggingface").join("hub"))
}

/// Any Python will do: the library sits in a folder of the app's own, and the person's Python is never changed.
#[cfg(windows)]
fn find_python(data: &Path) -> Option<PathBuf> {
    ["311", "312", "313"]
        .iter()
        .find_map(|v| pack::local_python(v, Some(data)))
        .or_else(|| Some(pack::engine(&folder(data), Some(data))).filter(|p| p.is_file()))
}
#[cfg(not(windows))]
fn find_python(_data: &Path) -> Option<PathBuf> {
    None
}

fn has_library(data: &Path) -> bool {
    let libs = folder(data).join("libs");
    libs.join("transcribe_cpp").join("__init__.py").is_file() && libs.join("transcribe_cpp_native").join("_native").is_dir()
}

fn status(data: &Path) -> ListenStatus {
    let library = has_library(data) && find_python(data).is_some();
    let model = find_model(data).is_some();
    ListenStatus {
        supported: SUPPORTED,
        ready: SUPPORTED && library && model,
        megabytes: if library { 0 } else { LIBRARY_MB } + if model { 0 } else { MODEL_MB },
    }
}

struct Worker {
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<String>,
    next: u64,
    used: Instant,
}

impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

static WORKER: Mutex<Option<Worker>> = Mutex::new(None);
static REAPER: Once = Once::new();

impl Worker {
    fn start(data: &Path) -> Result<Self, String> {
        const MISSING: &str = "Voice typing is not set up on this computer yet.";
        let python = find_python(data).ok_or(MISSING)?;
        let model = find_model(data).ok_or(MISSING)?;
        let own = folder(data);
        fs::create_dir_all(&own).map_err(clean_err)?;
        let script = own.join("listen_voice.py");
        fs::write(&script, include_str!("listen_voice.py")).map_err(clean_err)?;
        let mut cmd = Command::new(python);
        cmd.current_dir(&own).args(["-I", "-X", "utf8"]).arg(&script).arg(own.join("libs")).arg(model);
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let mut child = cmd.spawn().map_err(|_| "Voice typing could not start.")?;
        let stdin = child.stdin.take().ok_or("Voice typing could not start.")?;
        let stdout = child.stdout.take().ok_or("Voice typing could not start.")?;
        let (send, lines) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if send.send(line).is_err() {
                    break;
                }
            }
        });
        let mut worker = Self { child, stdin, lines, next: 1, used: Instant::now() };
        // Its first line says the model is loaded.
        worker.answer(0, Duration::from_secs(90))?;
        REAPER.call_once(|| {
            std::thread::spawn(|| loop {
                std::thread::sleep(Duration::from_secs(20));
                if let Ok(mut slot) = WORKER.try_lock() {
                    if slot.as_ref().is_some_and(|w| w.used.elapsed() > IDLE) {
                        slot.take();
                    }
                }
            });
        });
        Ok(worker)
    }

    fn answer(&mut self, id: u64, limit: Duration) -> Result<String, String> {
        let started = Instant::now();
        while started.elapsed() < limit {
            match self.lines.recv_timeout(Duration::from_millis(200)) {
                Ok(line) => {
                    let Ok(value) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
                    if value["id"].as_u64() != Some(id) {
                        continue;
                    }
                    self.used = Instant::now();
                    if value["ok"].as_bool() == Some(true) {
                        return Ok(value["text"].as_str().unwrap_or_default().to_owned());
                    }
                    return Err("Those words could not be written down.".into());
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return Err("Voice typing stopped. Click the microphone to try again.".into()),
            }
        }
        Err("Voice typing took too long to answer.".into())
    }

    fn words(&mut self, pcm: &str) -> Result<String, String> {
        let id = self.next;
        self.next += 1;
        let ask = serde_json::json!({ "id": id, "pcm": pcm });
        writeln!(self.stdin, "{ask}").and_then(|()| self.stdin.flush()).map_err(clean_err)?;
        self.answer(id, Duration::from_secs(60))
    }
}

/// Runs something with the worker, starting it first if needed. A worker that failed is thrown away.
fn with_worker(data: &Path, run: impl FnOnce(&mut Worker) -> Result<String, String>) -> Result<String, String> {
    let mut slot = WORKER.lock().unwrap_or_else(|e| e.into_inner());
    if slot.as_mut().is_some_and(|w| !matches!(w.child.try_wait(), Ok(None))) {
        slot.take();
    }
    if slot.is_none() {
        *slot = Some(Worker::start(data)?);
    }
    let result = run(slot.as_mut().expect("just started"));
    if result.is_err() {
        slot.take();
    }
    result
}

async fn away<T: Send + 'static>(run: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(run).await.map_err(clean_err)?
}

#[tauri::command]
pub async fn listen_status(app: AppHandle) -> Result<ListenStatus, String> {
    let data = pack::app_data_dir(&app)?;
    away(move || Ok(status(&data))).await
}

/// Loads the model, so the first words do not have to wait for it.
#[tauri::command]
pub async fn listen_start(app: AppHandle) -> Result<(), String> {
    let data = pack::app_data_dir(&app)?;
    away(move || with_worker(&data, |w| { w.used = Instant::now(); Ok(String::new()) }).map(|_| ())).await
}

/// One piece of speech (16-bit, 16 kHz, base64) to words.
#[tauri::command]
pub async fn listen_words(app: AppHandle, pcm: String) -> Result<String, String> {
    if pcm.is_empty() || pcm.len() > 4_000_000 {
        return Err("That piece of sound could not be read.".into());
    }
    let data = pack::app_data_dir(&app)?;
    away(move || with_worker(&data, |w| w.words(&pcm))).await
}

fn install(data: &Path, progress: &Channel<Download>) -> Result<(), String> {
    let _one = pack::INSTALL.try_lock().map_err(|_| "Another voice download is running. Wait for it to finish.")?;
    pack::INSTALL_CANCEL.store(false, std::sync::atomic::Ordering::Release);
    let _state = pack::InstallStateGuard::begin("Getting ready");
    let progress = Some(progress);
    let own = folder(data);
    let cache = own.join(".cache");
    let temp = cache.join("tmp");
    fs::create_dir_all(&temp).map_err(clean_err)?;
    if find_python(data).is_none() {
        pack::ensure_python_runtime(data, &own, &cache, &temp, None, progress)?;
    }
    if !has_library(data) {
        pack::check_cancelled()?;
        pack::set_progress(progress, "Getting the listener", 0, 0);
        let mut pip = Command::new(find_python(data).ok_or("Python could not be set up.")?);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            pip.creation_flags(0x0800_0000);
        }
        pack::run(
            pip.current_dir(&own)
                .env("TEMP", &temp)
                .env("TMP", &temp)
                .args(["-I", "-m", "pip", "--isolated", "install", "--disable-pip-version-check", "--no-cache-dir", "--no-deps", "--only-binary=:all:", "--upgrade", "--target"])
                .arg(own.join("libs"))
                .args(LIBRARY),
        )?;
    }
    if find_model(data).is_none() {
        let about = pack::fetch_json_with_retry(&format!("https://huggingface.co/api/models/handy-computer/{MODEL_REPO}"), "reading the word model")?;
        let version = about["sha"]
            .as_str()
            .filter(|s| s.len() == 40 && s.bytes().all(|c| c.is_ascii_hexdigit()))
            .ok_or("The word model could not be found.")?;
        pack::check_cancelled()?;
        pack::download_resumable(
            &format!("https://huggingface.co/handy-computer/{MODEL_REPO}/resolve/{version}/{MODEL_FILE}"),
            &own.join(MODEL_FILE),
            None,
            800_000_000,
            "Getting the word model",
            progress,
        )?;
        if find_model(data).is_none() {
            return Err("The word model did not download completely. Try again.".into());
        }
    }
    let _ = fs::remove_dir_all(&cache);
    pack::set_progress(progress, "Trying it out", 0, 0);
    with_worker(data, |_| Ok(String::new())).map(|_| ())
}

#[tauri::command]
pub async fn listen_install(app: AppHandle, progress: Channel<Download>) -> Result<ListenStatus, String> {
    if !SUPPORTED {
        return Err("Voice typing needs 64-bit Windows.".into());
    }
    let data = pack::app_data_dir(&app)?;
    away(move || install(&data, &progress).map(|()| status(&data))).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, size: usize) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, vec![0u8; size]).unwrap();
    }

    #[test]
    fn a_half_downloaded_model_is_not_used() {
        let dir = tempfile::tempdir().unwrap();
        let version = dir.path().join(format!("models--handy-computer--{MODEL_REPO}")).join("snapshots").join("abc");
        write(&version.join(MODEL_FILE), 10);
        assert_eq!(cached_model(dir.path()), None);
        // A long file that takes no room on the disk.
        fs::OpenOptions::new().write(true).open(version.join(MODEL_FILE)).unwrap().set_len(700_000_001).unwrap();
        assert_eq!(cached_model(dir.path()), Some(version.join(MODEL_FILE)));
    }

    /// Uses an engine that is on this computer. Skipped where there is none.
    #[cfg(windows)]
    #[test]
    fn speech_becomes_words_when_an_engine_is_here() {
        let (Ok(data), Ok(sample)) = (std::env::var("MARGINANT_LISTEN_DATA"), std::env::var("MARGINANT_SPEECH_SAMPLE")) else { return };
        let data = PathBuf::from(data);
        assert!(status(&data).ready);
        use base64::Engine as _;
        let wav = fs::read(sample).unwrap();
        // Forty times softer than recorded: a quiet voice must still be understood.
        let soft: Vec<u8> = wav[46..].chunks_exact(2).flat_map(|b| (i16::from_le_bytes([b[0], b[1]]) / 40).to_le_bytes()).collect();
        let started = Instant::now();
        for pcm in [&wav[46..], &soft[..]] {
            let words = with_worker(&data, |w| w.words(&base64::engine::general_purpose::STANDARD.encode(pcm))).unwrap();
            assert!(words.to_lowercase().contains("alternator"), "{words}");
        }
        eprintln!("start and two sentences: {:?}", started.elapsed());
        WORKER.lock().unwrap().take();
    }
}
