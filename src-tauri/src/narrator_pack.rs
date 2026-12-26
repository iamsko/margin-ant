use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io::{self, BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, RecvTimeoutError},
        Arc, Mutex, Once, OnceLock,
    },
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, AppHandle, Manager};

#[cfg(windows)]
const PYTHON_NUPKG_URL: &str =
    "https://api.nuget.org/v3-flatcontainer/python/3.11.9/python.3.11.9.nupkg";
const MODEL_REPO: &str = "https://huggingface.co/KittenML/kitten-tts-2-nano";
const USER_AGENT: &str = "FolioNotes/0.4.2";
const SUPPORTED: bool = cfg!(all(
    any(windows, target_os = "linux"),
    target_arch = "x86_64"
));
const PROGRESS_STEP_BYTES: u64 = 131_072; // 128 KB
const MAX_ACTIVE_CLIPS: usize = 8;
const PIPER_SAMPLE_RATE: u32 = 22_050;

const PIPER_SPEAKERS: [(&str, &str, &str, u32); 4] = [
    ("piper:0", "Clara", "Clear studio narrator", 0),
    ("piper:10", "Arthur", "Warm literary narrator", 10),
    ("piper:101", "Evelyn", "Calm fiction reader", 101),
    ("piper:107", "Julian", "Measured nonfiction reader", 107),
];

const PYTHON_RUNTIME_CHECK: &str = "import numpy, onnxruntime as o, espeakng_loader; assert tuple(map(int,o.__version__.split('.')[:2])) >= (1,20); assert 'CPUExecutionProvider' in o.get_available_providers()";

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NarratorVoiceInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub lang: String,
    pub engine: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackStatus {
    pub supported: bool,
    pub installed: bool,
    pub installing: bool,
    pub stage: String,
    pub received: u64,
    pub total: u64,
    pub voices: Vec<NarratorVoiceInfo>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Download {
    pub stage: String,
    pub received: u64,
    pub total: u64,
}

#[derive(Clone, Default)]
struct InstallProgressState {
    installing: bool,
    stage: String,
    received: u64,
    total: u64,
}

pub(crate) static INSTALL: Mutex<()> = Mutex::new(());
pub(crate) static INSTALL_CANCEL: AtomicBool = AtomicBool::new(false);
static INSTALL_STATE: Mutex<InstallProgressState> = Mutex::new(InstallProgressState {
    installing: false,
    stage: String::new(),
    received: 0,
    total: 0,
});

pub(crate) struct InstallStateGuard;

impl InstallStateGuard {
    pub(crate) fn begin(initial_stage: &str) -> Self {
        let mut state = INSTALL_STATE.lock().unwrap_or_else(|e| e.into_inner());
        state.installing = true;
        state.stage = initial_stage.to_owned();
        state.received = 0;
        state.total = 0;
        Self
    }
}

impl Drop for InstallStateGuard {
    fn drop(&mut self) {
        let mut state = INSTALL_STATE.lock().unwrap_or_else(|e| e.into_inner());
        state.installing = false;
        state.stage.clear();
        state.received = 0;
        state.total = 0;
    }
}

pub(crate) fn set_progress(progress: Option<&Channel<Download>>, stage: &str, received: u64, total: u64) {
    {
        let mut state = INSTALL_STATE.lock().unwrap_or_else(|e| e.into_inner());
        state.installing = true;
        state.stage = stage.to_owned();
        state.received = received;
        state.total = total;
    }
    if let Some(ch) = progress {
        let _ = ch.send(Download {
            stage: stage.to_owned(),
            received,
            total,
        });
    }
}

pub(crate) fn check_cancelled() -> Result<(), String> {
    if INSTALL_CANCEL.load(Ordering::Acquire) {
        Err("Voice download was cancelled.".into())
    } else {
        Ok(())
    }
}

fn is_installing() -> bool {
    INSTALL_STATE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .installing
}

pub(crate) fn sanitize_voice_error(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "Voice operation failed. Please try again.".into();
    }
    if trimmed == "Speech stopped."
        || trimmed == "Voice download was cancelled."
        || trimmed.starts_with("Install Python 3")
        || trimmed.starts_with("Install python3-venv")
    {
        return trimmed.to_owned();
    }

    let lower = trimmed.to_ascii_lowercase();
    if lower.contains("permissionerror")
        || lower.contains("winerror 5")
        || lower.contains("access is denied")
        || lower.contains("os error 5")
        || lower.contains("permission denied")
        || lower.contains("os error 13")
    {
        if cfg!(windows) {
            return "Windows blocked access to a voice file. Check folder protection or antivirus settings and retry.".into();
        }
        return "Permission denied while accessing a voice file. Check folder permissions and retry.".into();
    }
    if lower.contains("memoryerror") || lower.contains("not enough memory") {
        return "Not enough free memory is available for the offline voice model.".into();
    }
    if lower.contains("modulenotfounderror") || lower.contains("importerror") {
        return "Offline speech libraries are incomplete. Click Repair or retry the download.".into();
    }

    let candidate = if trimmed.contains("Traceback (most recent call last)") {
        trimmed
            .lines()
            .rev()
            .map(str::trim)
            .find(|line| !line.is_empty() && !line.starts_with('^') && !line.starts_with('~'))
            .unwrap_or("Voice setup encountered an unexpected error.")
    } else {
        trimmed
            .lines()
            .rev()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .unwrap_or(trimmed)
    };

    // Strip leading Python exception class prefix like `RuntimeError: ` or `ValueError: `
    let without_exc = if let Some((prefix, rest)) = candidate.split_once(": ") {
        if prefix
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.')
            && prefix.ends_with("Error")
        {
            rest.trim()
        } else {
            candidate
        }
    } else {
        candidate
    };

    // Redact raw local filesystem paths so UI alerts stay crisp and readable.
    let mut cleaned = String::with_capacity(without_exc.len());
    for token in without_exc.split_whitespace() {
        let unquoted = token.trim_matches(|c| c == '\'' || c == '"' || c == '(' || c == ')');
        let looks_like_win_path = unquoted.len() > 3
            && unquoted.as_bytes().get(1) == Some(&b':')
            && (unquoted.contains('\\') || unquoted.contains('/'));
        let looks_like_unix_path =
            unquoted.starts_with('/') && unquoted.matches('/').count() >= 2;
        let looks_like_url =
            unquoted.starts_with("https://") || unquoted.starts_with("http://");
        if looks_like_win_path || looks_like_unix_path {
            if let Some(name) = Path::new(unquoted).file_name().and_then(|n| n.to_str()) {
                if !cleaned.is_empty() {
                    cleaned.push(' ');
                }
                cleaned.push_str(name);
            }
            continue;
        }
        if looks_like_url {
            continue;
        }
        if !cleaned.is_empty() {
            cleaned.push(' ');
        }
        cleaned.push_str(token);
    }

    let final_msg = if cleaned.trim().is_empty() {
        "Voice operation failed. Please retry."
    } else {
        cleaned.trim()
    };

    let mut out: String = final_msg.chars().take(180).collect();
    if final_msg.chars().count() > 180 {
        out.push('…');
    }
    out
}

pub(crate) fn clean_err(e: impl std::fmt::Display) -> String {
    sanitize_voice_error(&e.to_string())
}

pub(crate) fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map_err(clean_err)
}

fn kitten_folder(data_dir: &Path) -> PathBuf {
    data_dir.join("voices").join("kitten-2-nano-en-v1")
}

fn local_appdata_roots(app_data: Option<&Path>) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    let mut push_unique = |p: PathBuf| {
        if !roots.iter().any(|existing| existing == &p) {
            roots.push(p);
        }
    };

    if let Some(dir) = app_data {
        push_unique(dir.to_path_buf());
        if let Some(parent) = dir.parent() {
            push_unique(parent.to_path_buf());
        }
    }
    #[cfg(windows)]
    {
        if let Some(profile) = std::env::var_os("USERPROFILE") {
            push_unique(PathBuf::from(profile).join("AppData").join("Local"));
        }
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            push_unique(PathBuf::from(local));
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()) {
            push_unique(PathBuf::from(xdg));
        }
        if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            push_unique(PathBuf::from(home).join(".local").join("share"));
        }
    }
    roots
}

#[cfg(windows)]
pub(crate) fn local_python(version: &str, app_data: Option<&Path>) -> Option<PathBuf> {
    if !["311", "312", "313"].contains(&version) {
        return None;
    }
    let relative = PathBuf::from("Programs")
        .join("Python")
        .join(format!("Python{version}"))
        .join("python.exe");
    local_appdata_roots(app_data)
        .into_iter()
        .map(|root| root.join(&relative))
        .find(|exe| exe.is_file())
}

#[cfg(target_os = "linux")]
fn find_linux_python3() -> Option<PathBuf> {
    let mut candidates = vec![
        PathBuf::from("/usr/bin/python3"),
        PathBuf::from("/usr/local/bin/python3"),
    ];
    if let Some(path_os) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_os) {
            let py = dir.join("python3");
            if !candidates.iter().any(|existing| existing == &py) {
                candidates.push(py);
            }
        }
    }
    for candidate in candidates {
        if !candidate.is_file() {
            continue;
        }
        let ok = Command::new(&candidate)
            .args(["-I", "-c", "import sys; assert sys.version_info >= (3, 9)"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success());
        if ok {
            return Some(candidate);
        }
    }
    None
}

struct PiperPack {
    exe: PathBuf,
    model: PathBuf,
}

fn find_piper_pack(app_data: Option<&Path>) -> Option<PiperPack> {
    let mut voice_roots = Vec::new();
    let mut push_unique = |p: PathBuf| {
        if !voice_roots.iter().any(|existing| existing == &p) {
            voice_roots.push(p);
        }
    };

    if let Some(dir) = app_data {
        push_unique(dir.join("voices"));
    }
    for root in local_appdata_roots(app_data) {
        push_unique(root.join("com.folionotes.app").join("voices"));
        push_unique(root.join("voices"));
    }

    for voices_dir in voice_roots {
        let pack_dir = voices_dir.join("libritts-r-v1");
        #[cfg(windows)]
        let exe = pack_dir.join("piper").join("piper.exe");
        #[cfg(not(windows))]
        let exe = pack_dir.join("piper").join("piper");
        let model = pack_dir.join("en_US-libritts_r-medium.onnx");
        if exe.is_file() && model.is_file() {
            return Some(PiperPack { exe, model });
        }
    }
    None
}

fn piper_catalog(app_data: Option<&Path>) -> Vec<NarratorVoiceInfo> {
    if !SUPPORTED || find_piper_pack(app_data).is_none() {
        return Vec::new();
    }
    PIPER_SPEAKERS
        .iter()
        .map(|(id, name, desc, _)| NarratorVoiceInfo {
            id: (*id).to_owned(),
            name: (*name).to_owned(),
            description: (*desc).to_owned(),
            lang: "en-US".to_owned(),
            engine: "piper".to_owned(),
        })
        .collect()
}

#[cfg(windows)]
pub(crate) fn engine(path: &Path, app_data: Option<&Path>) -> PathBuf {
    fs::read_to_string(path.join("shared-runtime"))
        .ok()
        .and_then(|s| local_python(s.trim(), app_data))
        .unwrap_or_else(|| path.join("tools").join("python.exe"))
}

#[cfg(not(windows))]
pub(crate) fn engine(path: &Path, app_data: Option<&Path>) -> PathBuf {
    let _ = app_data;
    let venv_py3 = path.join("venv").join("bin").join("python3");
    if venv_py3.is_file() {
        return venv_py3;
    }
    let venv_py = path.join("venv").join("bin").join("python");
    if venv_py.is_file() {
        return venv_py;
    }
    venv_py3
}

pub(crate) fn python(path: &Path, app_data: Option<&Path>) -> Command {
    let mut cmd = Command::new(engine(path, app_data));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.current_dir(path).arg("-I").arg("-X").arg("utf8");
    cmd
}

pub(crate) fn run(cmd: &mut Command) -> Result<Vec<u8>, String> {
    let out = cmd.output().map_err(clean_err)?;
    if !out.status.success() {
        let stderr_text = String::from_utf8_lossy(&out.stderr);
        let detail = sanitize_voice_error(&stderr_text);
        return Err(format!("Voice setup failed: {detail}"));
    }
    Ok(out.stdout)
}

fn has_working_python(path: &Path, app_data: Option<&Path>) -> bool {
    if !engine(path, app_data).is_file() {
        return false;
    }
    run(python(path, app_data).args(["-c", PYTHON_RUNTIME_CHECK])).is_ok()
}

#[cfg(windows)]
fn reuse_cpu_runtime(path: &Path, app_data: Option<&Path>) -> Result<bool, String> {
    let marker = path.join("shared-runtime");
    for version in ["311", "312", "313"] {
        if !local_python(version, app_data).is_some_and(|exe| exe.is_file()) {
            continue;
        }
        fs::write(&marker, version).map_err(clean_err)?;
        if run(python(path, app_data).args(["-c", PYTHON_RUNTIME_CHECK])).is_ok() {
            return Ok(true);
        }
        let _ = fs::remove_file(&marker);
    }
    Ok(false)
}

fn kitten_catalog(path: &Path) -> Vec<NarratorVoiceInfo> {
    let value: serde_json::Value = fs::read(path.join("config.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    value["voices"]["en"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .filter_map(|(idx, v)| {
            let name = v["name"].as_str()?.trim();
            if name.is_empty() {
                return None;
            }
            let description = v["description"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Offline neural narrator")
                .to_owned();
            Some(NarratorVoiceInfo {
                id: format!("kitten:{idx}"),
                name: name.to_owned(),
                description,
                lang: "en-US".to_owned(),
                engine: "kitten".to_owned(),
            })
        })
        .collect()
}

pub(crate) fn complete_wav_bytes(bytes: &[u8]) -> bool {
    if bytes.len() <= 44 || bytes.len() > 32 * 1024 * 1024 {
        return false;
    }
    if &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return false;
    }
    let chunk_size = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
    8usize.saturating_add(chunk_size) == bytes.len()
}

fn complete_wav_file(path: &Path) -> io::Result<bool> {
    let mut input = File::open(path)?;
    let len = input.metadata()?.len();
    if len <= 44 || len > 32 * 1024 * 1024 {
        return Ok(false);
    }
    let mut header = [0u8; 12];
    if input.read(&mut header)? != header.len()
        || &header[..4] != b"RIFF"
        || &header[8..] != b"WAVE"
    {
        return Ok(false);
    }
    let size = 8 + u64::from(u32::from_le_bytes(header[4..8].try_into().unwrap()));
    Ok(size == len)
}

pub(crate) fn build_wav_from_pcm16_mono(pcm: &[u8], sample_rate: u32) -> Vec<u8> {
    let aligned_len = pcm.len() & !1usize;
    let data_len = aligned_len.min(u32::MAX as usize - 36) as u32;
    let channels: u16 = 1;
    let bits_per_sample: u16 = 16;
    let block_align: u16 = channels * (bits_per_sample / 8);
    let byte_rate: u32 = sample_rate * u32::from(block_align);
    let riff_chunk_size: u32 = 36 + data_len;

    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_chunk_size.to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM = 1
    out.extend_from_slice(&channels.to_le_bytes());
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&byte_rate.to_le_bytes());
    out.extend_from_slice(&block_align.to_le_bytes());
    out.extend_from_slice(&bits_per_sample.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    out.extend_from_slice(&pcm[..data_len as usize]);
    out
}

fn installed(path: &Path, app_data: Option<&Path>) -> bool {
    let has_files = engine(path, app_data).is_file()
        && path.join("english.onnx").is_file()
        && path.join("voices.npz").is_file()
        && path.join("config.json").is_file()
        && path.join("vocab.json").is_file()
        && path.join("lexicon.json").is_file()
        && complete_wav_file(&path.join("preview.wav")).unwrap_or(false);
    if !has_files {
        return false;
    }
    // `ready.json` marks verified installs; also accept pre-existing completed installs when idle.
    path.join("ready.json").is_file() || !is_installing()
}

fn find_installed_kitten_folder(data_dir: &Path) -> Option<PathBuf> {
    let primary = kitten_folder(data_dir);
    if installed(&primary, Some(data_dir)) {
        return Some(primary);
    }
    for root in local_appdata_roots(Some(data_dir)) {
        for candidate in [
            root.join("com.folionotes.app")
                .join("voices")
                .join("kitten-2-nano-en-v1"),
            root.join("voices").join("kitten-2-nano-en-v1"),
        ] {
            if candidate != primary && installed(&candidate, Some(data_dir)) {
                return Some(candidate);
            }
        }
    }
    None
}

fn build_status_for_dir(data_dir: &Path) -> PackStatus {
    let installed_dir = if SUPPORTED {
        find_installed_kitten_folder(data_dir)
    } else {
        None
    };
    let ready = installed_dir.is_some();
    let mut voices = Vec::new();
    if let Some(dir) = installed_dir.as_deref() {
        voices.extend(kitten_catalog(dir));
    }
    voices.extend(piper_catalog(Some(data_dir)));

    let progress = INSTALL_STATE.lock().unwrap_or_else(|e| e.into_inner()).clone();
    PackStatus {
        supported: SUPPORTED,
        installed: ready,
        installing: progress.installing,
        stage: progress.stage,
        received: progress.received,
        total: progress.total,
        voices,
    }
}

#[tauri::command]
pub fn narrator_pack_status(app: AppHandle) -> Result<PackStatus, String> {
    let data_dir = app_data_dir(&app)?;
    Ok(build_status_for_dir(&data_dir))
}

#[tauri::command]
pub fn cancel_narrator_pack_install() {
    INSTALL_CANCEL.store(true, Ordering::Release);
}

fn http_agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(Duration::from_secs(120))
        .build()
}

pub(crate) fn fetch_json_with_retry(url: &str, stage: &str) -> Result<serde_json::Value, String> {
    let agent = http_agent();
    let mut last_err = String::new();
    for attempt in 0..=3 {
        check_cancelled()?;
        match agent
            .get(url)
            .set("Accept-Encoding", "identity")
            .set("User-Agent", USER_AGENT)
            .call()
        {
            Ok(resp) => match resp.into_string() {
                Ok(body) => {
                    return serde_json::from_str(&body)
                        .map_err(|_| format!("Invalid metadata received while {stage}."));
                }
                Err(e) => last_err = e.to_string(),
            },
            Err(e) => last_err = e.to_string(),
        }
        if attempt < 3 {
            std::thread::sleep(Duration::from_millis(500 * (attempt as u64 + 1)));
        }
    }
    let _ = last_err;
    Err("Could not reach the voice catalog server. Check your internet connection and retry.".into())
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(clean_err)?;
    let mut digest = Sha256::new();
    let mut buf = [0u8; 65_536];
    loop {
        let n = file.read(&mut buf).map_err(clean_err)?;
        if n == 0 {
            break;
        }
        digest.update(&buf[..n]);
    }
    Ok(format!("{:x}", digest.finalize()))
}

fn parse_total_from_content_range(header: Option<&str>) -> Option<u64> {
    let value = header?;
    let (_, total_str) = value.rsplit_once('/')?;
    if total_str == "*" {
        return None;
    }
    total_str.trim().parse::<u64>().ok()
}

fn copy_file_plain(src: &Path, dst: &Path) -> Result<(), String> {
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(clean_err)?;
    }
    let mut input = File::open(src).map_err(clean_err)?;
    let mut output = File::create(dst).map_err(clean_err)?;
    io::copy(&mut input, &mut output).map_err(clean_err)?;
    output.sync_all().map_err(clean_err)
}

fn extract_zip_plain(archive_path: &Path, target_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(target_dir).map_err(clean_err)?;
    let file = File::open(archive_path).map_err(clean_err)?;
    let mut archive = zip::ZipArchive::new(file).map_err(clean_err)?;
    for idx in 0..archive.len() {
        check_cancelled()?;
        let mut entry = archive.by_index(idx).map_err(clean_err)?;
        let Some(rel_path) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let out_path = target_dir.join(rel_path);
        if entry.is_dir() {
            fs::create_dir_all(&out_path).map_err(clean_err)?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent).map_err(clean_err)?;
            }
            let mut out_file = File::create(&out_path).map_err(clean_err)?;
            io::copy(&mut entry, &mut out_file).map_err(clean_err)?;
        }
    }
    Ok(())
}

pub(crate) fn download_resumable(
    url: &str,
    cache_path: &Path,
    expected_sha256: Option<&str>,
    limit: u64,
    stage: &str,
    progress: Option<&Channel<Download>>,
) -> Result<(), String> {
    if let Some(parent) = cache_path.parent() {
        fs::create_dir_all(parent).map_err(clean_err)?;
    }
    let done_marker = cache_path.with_extension("done");

    // Reuse already-verified artifact in `.cache` without re-downloading.
    if cache_path.is_file() && done_marker.is_file() {
        if let (Ok(meta), Ok(recorded)) =
            (fs::metadata(cache_path), fs::read_to_string(&done_marker))
        {
            let expected_stamp = format!("{url}\n{}", meta.len());
            if meta.len() > 0 && meta.len() <= limit && recorded.trim() == expected_stamp.trim() {
                let hash_ok = match expected_sha256 {
                    Some(expected) => sha256_file(cache_path).is_ok_and(|h| h == expected),
                    None => true,
                };
                if hash_ok {
                    set_progress(progress, stage, meta.len(), meta.len());
                    return Ok(());
                }
            }
        }
        let _ = fs::remove_file(&done_marker);
    }

    let agent = http_agent();

    for attempt in 0..=3 {
        check_cancelled()?;

        let mut existing = fs::metadata(cache_path).map(|m| m.len()).unwrap_or(0);
        if existing > limit {
            let _ = fs::remove_file(cache_path);
            existing = 0;
        }

        let mut req = agent
            .get(url)
            .set("Accept-Encoding", "identity")
            .set("User-Agent", USER_AGENT);
        if existing > 0 {
            req = req.set("Range", &format!("bytes={existing}-"));
        }

        let response = match req.call() {
            Ok(resp) => resp,
            Err(ureq::Error::Status(416, _)) if existing > 0 => {
                let _ = fs::remove_file(cache_path);
                continue;
            }
            Err(ureq::Error::Status(code, _))
                if matches!(code, 408 | 429 | 500 | 502 | 503 | 504) && attempt < 3 =>
            {
                std::thread::sleep(Duration::from_millis(600 * (attempt as u64 + 1)));
                continue;
            }
            Err(ureq::Error::Transport(_)) if attempt < 3 => {
                std::thread::sleep(Duration::from_millis(600 * (attempt as u64 + 1)));
                continue;
            }
            Err(_) => {
                return Err(
                    "Could not download the voice pack. Check your connection and click Retry to resume."
                        .into(),
                );
            }
        };

        let status = response.status();
        let content_encoded = response
            .header("Content-Encoding")
            .is_some_and(|enc| !enc.trim().is_empty() && !enc.eq_ignore_ascii_case("identity"));
        let content_len = response
            .header("Content-Length")
            .and_then(|v| v.trim().parse::<u64>().ok());

        let (mut file, mut received, total) = if status == 206 && existing > 0 && !content_encoded {
            let total = parse_total_from_content_range(response.header("Content-Range"))
                .or_else(|| content_len.map(|rem| existing.saturating_add(rem)))
                .unwrap_or(0);
            let f = OpenOptions::new()
                .create(true)
                .append(true)
                .open(cache_path)
                .map_err(clean_err)?;
            (f, existing, total)
        } else {
            let total = if content_encoded {
                0
            } else {
                content_len.unwrap_or(0)
            };
            let f = File::create(cache_path).map_err(clean_err)?;
            (f, 0u64, total)
        };

        if total > limit {
            return Err("Voice download exceeds its expected size.".into());
        }

        set_progress(progress, stage, received, total);

        let mut reader = response.into_reader();
        let mut buffer = [0u8; 65_536];
        let mut reported = received;
        let mut read_failed = false;

        loop {
            check_cancelled()?;
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(count) => {
                    received += count as u64;
                    if received > limit {
                        drop(file);
                        let _ = fs::remove_file(cache_path);
                        return Err("Voice download exceeds its expected size.".into());
                    }
                    file.write_all(&buffer[..count]).map_err(clean_err)?;
                    if reported == 0 || received.saturating_sub(reported) >= PROGRESS_STEP_BYTES {
                        set_progress(progress, stage, received, total);
                        reported = received;
                    }
                }
                Err(_) => {
                    read_failed = true;
                    break;
                }
            }
        }

        let _ = file.sync_all();
        drop(file);

        if read_failed {
            if attempt < 3 {
                std::thread::sleep(Duration::from_millis(600 * (attempt as u64 + 1)));
                continue;
            }
            return Err(
                "Voice download was interrupted. Click Retry to resume where it left off.".into(),
            );
        }

        if received == 0 || (total > 0 && !content_encoded && received != total) {
            if attempt < 3 {
                std::thread::sleep(Duration::from_millis(500 * (attempt as u64 + 1)));
                continue;
            }
            return Err("Voice download was incomplete. Click Retry to resume.".into());
        }

        if let Some(expected) = expected_sha256 {
            let actual = sha256_file(cache_path)?;
            if actual != expected {
                let _ = fs::remove_file(cache_path);
                if attempt < 3 {
                    continue;
                }
                return Err(
                    "Voice download did not pass checksum verification. Please retry.".into(),
                );
            }
        }

        let final_total = total.max(received);
        set_progress(progress, stage, received, final_total);
        let _ = fs::write(&done_marker, format!("{url}\n{received}"));
        return Ok(());
    }

    Err("Could not complete the voice download. Click Retry to resume.".into())
}

const VOICE_FILES: [(&str, u64); 5] = [
    ("config.json", 1_000_000),
    ("english.onnx", 25_000_000),
    ("voices.npz", 32_000_000),
    ("vocab.json", 200_000),
    ("lexicon.json", 16_000_000),
];

fn extract_voice_files(source: &Path, target: &Path) -> Result<(), String> {
    fs::create_dir_all(target).map_err(clean_err)?;
    let file = File::open(source).map_err(clean_err)?;
    if file.metadata().map_err(clean_err)?.len() > 80_000_000 {
        return Err("Voice pack is too large.".into());
    }
    let mut pack =
        zip::ZipArchive::new(file).map_err(|_| "Choose a Folio English voice pack.".to_string())?;
    for (name, limit) in VOICE_FILES {
        check_cancelled()?;
        let mut entry = pack
            .by_name(name)
            .map_err(|_| format!("Incomplete voice pack: missing {name}."))?;
        let expected = entry.size();
        if expected == 0 || expected > limit {
            return Err(format!("Invalid size for {name}."));
        }
        let mut output = File::create(target.join(name)).map_err(clean_err)?;
        let count = io::copy(&mut (&mut entry).take(limit + 1), &mut output).map_err(clean_err)?;
        output.sync_all().map_err(clean_err)?;
        if count != expected {
            return Err(format!("Incomplete voice pack file: {name}."));
        }
    }
    if kitten_catalog(target).is_empty() {
        return Err("No English narrators in this voice pack.".into());
    }
    Ok(())
}

fn find_bundled_foliovoice() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    for ancestor in exe.parent()?.ancestors().take(6) {
        let direct = ancestor.join("Folio-English.foliovoice");
        if direct.is_file() {
            return Some(direct);
        }
        let repo_pack = ancestor
            .join("scripts")
            .join("voices")
            .join("Folio-English.foliovoice");
        if repo_pack.is_file() {
            return Some(repo_pack);
        }
    }
    None
}

fn bootstrap_pip_wheel(
    cache_dir: &Path,
    site_packages_dir: &Path,
    progress: Option<&Channel<Download>>,
) -> Result<(), String> {
    let meta = fetch_json_with_retry("https://pypi.org/pypi/pip/25.1.1/json", "fetching pip")?;
    let wheel = meta["urls"]
        .as_array()
        .and_then(|a| {
            a.iter()
                .find(|x| x["filename"] == "pip-25.1.1-py3-none-any.whl")
        })
        .ok_or("Python package installer is unavailable.")?;
    let url = wheel["url"]
        .as_str()
        .filter(|s| s.starts_with("https://files.pythonhosted.org/"))
        .ok_or("Unexpected Python installer source.")?;
    let digest = wheel["digests"]["sha256"]
        .as_str()
        .ok_or("Missing Python installer checksum.")?;
    let wheel_file = cache_dir.join("pip-25.1.1.whl");
    download_resumable(
        url,
        &wheel_file,
        Some(digest),
        4_000_000,
        "Setting up CPU runtime",
        progress,
    )?;
    extract_zip_plain(&wheel_file, site_packages_dir)
}

fn install_speech_pip_packages(
    target: &Path,
    data_dir: &Path,
    pip_tmp_dir: &Path,
) -> Result<(), String> {
    let primary = run(python(target, Some(data_dir))
        .env("TMPDIR", pip_tmp_dir)
        .env("TEMP", pip_tmp_dir)
        .env("TMP", pip_tmp_dir)
        .args([
            "-m",
            "pip",
            "--isolated",
            "install",
            "--disable-pip-version-check",
            "--no-warn-script-location",
            "--no-cache-dir",
            "--only-binary=:all:",
            "numpy==1.26.4",
            "onnxruntime==1.22.1",
            "espeakng-loader==0.2.4",
        ]));
    if primary.is_ok() {
        return Ok(());
    }
    // On newer Linux distros shipping Python 3.13+, `numpy==1.26.4` has no cp313 wheel;
    // allow compatible numpy wheel while keeping onnxruntime and espeakng-loader pinned.
    #[cfg(target_os = "linux")]
    {
        if run(python(target, Some(data_dir))
            .env("TMPDIR", pip_tmp_dir)
            .env("TEMP", pip_tmp_dir)
            .env("TMP", pip_tmp_dir)
            .args([
                "-m",
                "pip",
                "--isolated",
                "install",
                "--disable-pip-version-check",
                "--no-warn-script-location",
                "--no-cache-dir",
                "--only-binary=:all:",
                "numpy>=1.26.4,<2.3",
                "onnxruntime==1.22.1",
                "espeakng-loader==0.2.4",
            ]))
        .is_ok()
        {
            return Ok(());
        }
    }
    primary.map(|_| ())
}

#[cfg(windows)]
pub(crate) fn ensure_python_runtime(
    data_dir: &Path,
    target: &Path,
    cache_dir: &Path,
    pip_tmp_dir: &Path,
    offline: Option<&Path>,
    progress: Option<&Channel<Download>>,
) -> Result<(), String> {
    if has_working_python(target, Some(data_dir)) || reuse_cpu_runtime(target, Some(data_dir))? {
        return Ok(());
    }
    if offline.is_some() {
        return Err(
            "The model files are ready, but this PC needs the CPU runtime. Click Download once while connected."
                .into(),
        );
    }

    let runtime_archive = cache_dir.join("python-3.11.9.nupkg");
    download_resumable(
        PYTHON_NUPKG_URL,
        &runtime_archive,
        None,
        32_000_000,
        "Getting CPU runtime",
        progress,
    )?;
    check_cancelled()?;
    set_progress(progress, "Extracting CPU runtime", 0, 0);
    extract_zip_plain(&runtime_archive, target)?;

    check_cancelled()?;
    if run(python(target, Some(data_dir)).args(["-m", "pip", "--version"])).is_err() {
        bootstrap_pip_wheel(
            cache_dir,
            &target.join("tools").join("Lib").join("site-packages"),
            progress,
        )?;
    }

    check_cancelled()?;
    set_progress(progress, "Installing CPU speech libraries", 0, 0);
    install_speech_pip_packages(target, data_dir, pip_tmp_dir)
}

#[cfg(target_os = "linux")]
pub(crate) fn ensure_python_runtime(
    data_dir: &Path,
    target: &Path,
    cache_dir: &Path,
    pip_tmp_dir: &Path,
    offline: Option<&Path>,
    progress: Option<&Channel<Download>>,
) -> Result<(), String> {
    if has_working_python(target, Some(data_dir)) {
        return Ok(());
    }
    if offline.is_some() {
        return Err(
            "The model files are ready, but this system needs the CPU speech libraries. Click Download once while connected."
                .into(),
        );
    }

    let sys_py = find_linux_python3().ok_or_else(|| {
        "Install Python 3 (e.g. sudo apt install python3 python3-venv) to enable offline neural voices on Linux."
            .to_string()
    })?;

    let venv_dir = target.join("venv");
    set_progress(progress, "Preparing Python environment", 0, 0);
    if !engine(target, Some(data_dir)).is_file() {
        let try_venv = |args: &[&str]| -> bool {
            Command::new(&sys_py)
                .args(args)
                .arg(&venv_dir)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .is_ok_and(|s| s.success())
                && engine(target, Some(data_dir)).is_file()
        };

        if !try_venv(&["-m", "venv", "--upgrade-deps"]) {
            let _ = fs::remove_dir_all(&venv_dir);
            if !try_venv(&["-m", "venv"]) {
                let _ = fs::remove_dir_all(&venv_dir);
                if !try_venv(&["-m", "venv", "--without-pip"]) {
                    let _ = fs::remove_dir_all(&venv_dir);
                    return Err(
                        "Install python3-venv (e.g. sudo apt install python3-venv) to enable offline neural voices on Linux."
                            .into(),
                    );
                }
            }
        }
    }

    check_cancelled()?;
    if run(python(target, Some(data_dir)).args(["-m", "pip", "--version"])).is_err() {
        let purelib_out = run(python(target, Some(data_dir))
            .args(["-c", "import sysconfig; print(sysconfig.get_path('purelib'))"]))?;
        let purelib_str = String::from_utf8_lossy(&purelib_out);
        let purelib = purelib_str.trim();
        if purelib.is_empty() {
            return Err("Could not locate virtual environment site-packages directory.".into());
        }
        bootstrap_pip_wheel(cache_dir, Path::new(purelib), progress)?;
    }

    check_cancelled()?;
    set_progress(progress, "Installing CPU speech libraries", 0, 0);
    install_speech_pip_packages(target, data_dir, pip_tmp_dir)
}

#[cfg(not(any(windows, target_os = "linux")))]
pub(crate) fn ensure_python_runtime(
    _data_dir: &Path,
    _target: &Path,
    _cache_dir: &Path,
    _pip_tmp_dir: &Path,
    _offline: Option<&Path>,
    _progress: Option<&Channel<Download>>,
) -> Result<(), String> {
    Err("This voice pack requires 64-bit Windows or Linux (x86_64).".into())
}

fn install(
    data_dir: &Path,
    target: &Path,
    progress: Option<&Channel<Download>>,
    offline: Option<&Path>,
    force: bool,
) -> Result<(), String> {
    let _lock = INSTALL
        .try_lock()
        .map_err(|_| "Voice installation is already in progress.".to_string())?;
    INSTALL_CANCEL.store(false, Ordering::Release);

    if !force && installed(target, Some(data_dir)) {
        let _ = fs::write(
            target.join("kitten_voice.py"),
            include_str!("kitten_voice.py"),
        );
        return Ok(());
    }

    let _guard = InstallStateGuard::begin(if offline.is_some() {
        "Checking local voice pack"
    } else {
        "Preparing voice setup"
    });
    set_progress(
        progress,
        if offline.is_some() {
            "Checking local voice pack"
        } else {
            "Preparing voice setup"
        },
        0,
        0,
    );

    // Stop any running Python host before touching files inside `target`.
    if let Ok(mut slot) = HOST.lock() {
        slot.take();
    }

    let voices_dir = target.parent().ok_or("Invalid voice directory.")?;
    let cache_dir = voices_dir.join(".cache");
    let pip_tmp_dir = cache_dir.join("tmp");
    fs::create_dir_all(&pip_tmp_dir).map_err(clean_err)?;
    fs::create_dir_all(target).map_err(clean_err)?;

    let _ = fs::remove_file(target.join("ready.json"));
    let _ = fs::remove_file(target.join("preview.wav"));

    let bundled = find_bundled_foliovoice();
    let mut model_pack_installed = false;
    if let Some(source) = offline {
        check_cancelled()?;
        set_progress(progress, "Importing local voice pack", 0, 0);
        extract_voice_files(source, target)?;
        model_pack_installed = true;
    } else if let Some(source) = bundled.as_deref() {
        check_cancelled()?;
        set_progress(progress, "Importing bundled voice pack", 0, 0);
        if extract_voice_files(source, target).is_ok() {
            model_pack_installed = true;
        }
    }

    check_cancelled()?;
    ensure_python_runtime(data_dir, target, &cache_dir, &pip_tmp_dir, offline, progress)?;

    if !model_pack_installed {
        check_cancelled()?;
        set_progress(progress, "Reading voice catalog", 0, 0);
        let meta = fetch_json_with_retry(
            "https://huggingface.co/api/models/KittenML/kitten-tts-2-nano",
            "reading voice catalog",
        )?;
        let sha = meta["sha"]
            .as_str()
            .filter(|s| s.len() == 40 && s.bytes().all(|c| c.is_ascii_hexdigit()))
            .ok_or("Missing voice model revision.")?;
        let sha_short = &sha[..12];
        let base_url = format!("{MODEL_REPO}/resolve/{sha}");

        let cached_config = cache_dir.join(format!("{sha_short}-config.json"));
        download_resumable(
            &format!("{base_url}/config.json"),
            &cached_config,
            None,
            1_000_000,
            "Reading voice catalog",
            progress,
        )?;
        copy_file_plain(&cached_config, &target.join("config.json"))?;

        let config: serde_json::Value =
            serde_json::from_slice(&fs::read(target.join("config.json")).map_err(clean_err)?)
                .map_err(|_| "Voice catalog configuration is unreadable.".to_string())?;
        let en = &config["languages"]["en"];
        let model = en["model_files"]["int8"]
            .as_str()
            .or(en["model_file"].as_str())
            .ok_or("English voice model entry is missing.")?;
        let voice_file = en["voices"]
            .as_str()
            .ok_or("English speaker voices entry is missing.")?;

        for (remote, local, limit, stage_label) in [
            (
                model,
                "english.onnx",
                25_000_000u64,
                "Downloading neural voice model",
            ),
            (
                voice_file,
                "voices.npz",
                32_000_000u64,
                "Downloading 10 narrator voices",
            ),
            (
                config["vocab"].as_str().unwrap_or("vocab.json"),
                "vocab.json",
                200_000u64,
                "Downloading pronunciation vocabulary",
            ),
            (
                "g2p/cmu_misaki_us.json",
                "lexicon.json",
                16_000_000u64,
                "Downloading English dictionary",
            ),
        ] {
            check_cancelled()?;
            if remote.contains("..") || remote.contains(':') || remote.starts_with('/') {
                return Err("Invalid model filename in catalog.".into());
            }
            let cached_item = cache_dir.join(format!("{sha_short}-{local}"));
            download_resumable(
                &format!("{base_url}/{remote}"),
                &cached_item,
                None,
                limit,
                stage_label,
                progress,
            )?;
            copy_file_plain(&cached_item, &target.join(local))?;
        }
    }

    check_cancelled()?;
    fs::write(
        target.join("kitten_voice.py"),
        include_str!("kitten_voice.py"),
    )
    .map_err(clean_err)?;
    set_progress(progress, "Testing neural narrator", 0, 0);

    let check_stdout = run(python(target, Some(data_dir))
        .arg(target.join("kitten_voice.py"))
        .arg("check"))?;
    let check_ok = String::from_utf8_lossy(&check_stdout)
        .lines()
        .rev()
        .find(|line| !line.trim().is_empty())
        .and_then(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .and_then(|val| val["ok"].as_bool())
        .unwrap_or(false);

    if !check_ok
        || !complete_wav_file(&target.join("preview.wav")).unwrap_or(false)
        || kitten_catalog(target).is_empty()
    {
        let _ = fs::remove_file(target.join("preview.wav"));
        return Err("Voice activation check did not complete cleanly. Please retry.".into());
    }

    fs::write(
        target.join("ready.json"),
        b"{\"version\":2,\"engine\":\"kitten-2-nano-en-v1\"}\n",
    )
    .map_err(clean_err)?;
    let _ = fs::remove_dir_all(&pip_tmp_dir);
    Ok(())
}

#[tauri::command]
pub async fn install_narrator_pack(
    app: AppHandle,
    progress: Channel<Download>,
    source: Option<PathBuf>,
    force: Option<bool>,
) -> Result<PackStatus, String> {
    if !SUPPORTED {
        return Err("This voice pack requires 64-bit Windows or Linux (x86_64).".into());
    }
    let data_dir = app_data_dir(&app)?;
    let target = kitten_folder(&data_dir);
    let data_dir_for_worker = data_dir.clone();
    let force_reinstall = force.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        install(
            &data_dir_for_worker,
            &target,
            Some(&progress),
            source.as_deref(),
            force_reinstall,
        )
    })
    .await
    .map_err(clean_err)??;
    Ok(build_status_for_dir(&data_dir))
}

struct Host {
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<io::Result<String>>,
    next_id: u64,
    used: Instant,
}

impl Drop for Host {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

static HOST: Mutex<Option<Host>> = Mutex::new(None);
static REAPER: Once = Once::new();
type Flags = Mutex<HashMap<String, Arc<AtomicBool>>>;

fn flags() -> &'static Flags {
    static FLAGS: OnceLock<Flags> = OnceLock::new();
    FLAGS.get_or_init(Mutex::default)
}

fn start_host(path: &Path, app_data: Option<&Path>) -> Result<Host, String> {
    // Always refresh `kitten_voice.py` so existing installations automatically receive the in-memory worker.
    fs::write(
        path.join("kitten_voice.py"),
        include_str!("kitten_voice.py"),
    )
    .map_err(clean_err)?;

    let mut cmd = python(path, app_data);
    cmd.arg(path.join("kitten_voice.py"))
        .arg("1.0")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd.spawn().map_err(|e| {
        format!(
            "Could not start the offline voice: {}",
            sanitize_voice_error(&e.to_string())
        )
    })?;
    let stdin = child
        .stdin
        .take()
        .ok_or("Could not open offline voice input stream.")?;
    let stdout = child
        .stdout
        .take()
        .ok_or("Could not open offline voice output stream.")?;

    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        loop {
            let mut line = String::new();
            match reader.read_line(&mut line) {
                Ok(0) => break,
                Ok(_) => {
                    if tx.send(Ok(line)).is_err() {
                        break;
                    }
                }
                Err(err) => {
                    let _ = tx.send(Err(err));
                    break;
                }
            }
        }
    });

    REAPER.call_once(|| {
        std::thread::spawn(|| loop {
            std::thread::sleep(Duration::from_secs(15));
            if let Ok(mut slot) = HOST.try_lock() {
                if slot
                    .as_ref()
                    .is_some_and(|h| h.used.elapsed() >= Duration::from_secs(90))
                {
                    slot.take();
                }
            }
        });
    });

    Ok(Host {
        child,
        stdin,
        lines: rx,
        next_id: 1,
        used: Instant::now(),
    })
}

enum SpeakError {
    Cancelled,
    Soft(String),
    Fatal(String),
}

impl Host {
    fn speak(
        &mut self,
        text: &str,
        speaker: u32,
        rate: f64,
        flag: &AtomicBool,
    ) -> Result<Vec<u8>, SpeakError> {
        let req_id = self.next_id;
        self.next_id = self.next_id.wrapping_add(1);

        let request = serde_json::json!({
            "id": req_id,
            "text": text,
            "speaker_id": speaker,
            "speed": rate,
        });
        writeln!(self.stdin, "{request}")
            .and_then(|_| self.stdin.flush())
            .map_err(|e| SpeakError::Fatal(clean_err(e)))?;

        let started = Instant::now();
        loop {
            if flag.load(Ordering::Acquire) {
                return Err(SpeakError::Cancelled);
            }
            if started.elapsed() > Duration::from_secs(40) {
                return Err(SpeakError::Fatal(
                    "The voice took too long to respond. Try again.".into(),
                ));
            }

            match self.lines.recv_timeout(Duration::from_millis(40)) {
                Ok(Ok(line)) => {
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    let parsed: serde_json::Value =
                        serde_json::from_str(trimmed).map_err(|_| {
                            SpeakError::Fatal(
                                "Unexpected response from offline voice engine.".into(),
                            )
                        })?;
                    if let Some(id) = parsed["id"].as_u64() {
                        if id != req_id {
                            // Discard response from an earlier cancelled request.
                            continue;
                        }
                    }
                    if parsed["ok"].as_bool() != Some(true) {
                        let msg = parsed["error"]
                            .as_str()
                            .map(sanitize_voice_error)
                            .unwrap_or_else(|| "Could not synthesize this passage.".into());
                        return Err(SpeakError::Soft(msg));
                    }
                    let encoded = parsed["wav_b64"].as_str().ok_or_else(|| {
                        SpeakError::Fatal("Missing audio payload from voice engine.".into())
                    })?;
                    let bytes = BASE64.decode(encoded).map_err(|_| {
                        SpeakError::Fatal("Corrupted audio data from voice engine.".into())
                    })?;
                    if !complete_wav_bytes(&bytes) {
                        return Err(SpeakError::Fatal(
                            "Invalid WAV audio produced by voice engine.".into(),
                        ));
                    }
                    self.used = Instant::now();
                    return Ok(bytes);
                }
                Ok(Err(err)) => return Err(SpeakError::Fatal(clean_err(err))),
                Err(RecvTimeoutError::Timeout) => {
                    if self
                        .child
                        .try_wait()
                        .map_err(|e| SpeakError::Fatal(clean_err(e)))?
                        .is_some()
                    {
                        return Err(SpeakError::Fatal(
                            "The offline voice engine stopped unexpectedly.".into(),
                        ));
                    }
                }
                Err(RecvTimeoutError::Disconnected) => {
                    return Err(SpeakError::Fatal(
                        "The offline voice engine closed unexpectedly.".into(),
                    ));
                }
            }
        }
    }
}

fn synthesize_piper(
    piper: &PiperPack,
    speaker_id: u32,
    text: &str,
    rate: f64,
    flag: &AtomicBool,
) -> Result<Vec<u8>, String> {
    if flag.load(Ordering::Acquire) {
        return Err("Speech stopped.".into());
    }
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = fs::metadata(&piper.exe) {
            if (meta.permissions().mode() & 0o111) == 0 {
                let _ = fs::set_permissions(&piper.exe, fs::Permissions::from_mode(0o755));
            }
        }
    }
    let length_scale = (1.0 / rate).clamp(0.25, 4.0);
    let mut cmd = Command::new(&piper.exe);
    if let Some(piper_dir) = piper.exe.parent() {
        cmd.current_dir(piper_dir);
    }
    cmd.arg("-m")
        .arg(&piper.model)
        .arg("-s")
        .arg(speaker_id.to_string())
        .arg("--length_scale")
        .arg(format!("{length_scale:.4}"))
        .arg("--output-raw")
        .arg("-q")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Could not start Piper narrator: {}", clean_err(e)))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(text.as_bytes())
            .and_then(|_| stdin.write_all(b"\n"))
            .and_then(|_| stdin.flush())
            .map_err(clean_err)?;
    }

    let mut stdout = child
        .stdout
        .take()
        .ok_or("Could not capture Piper audio stream.")?;
    let mut pcm = Vec::with_capacity(65_536);
    let mut buf = [0u8; 16_384];
    loop {
        if flag.load(Ordering::Acquire) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Speech stopped.".into());
        }
        let n = stdout.read(&mut buf).map_err(clean_err)?;
        if n == 0 {
            break;
        }
        pcm.extend_from_slice(&buf[..n]);
        if pcm.len() > 64 * 1024 * 1024 {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Synthesized passage exceeded maximum audio length.".into());
        }
    }

    let status = child.wait().map_err(clean_err)?;
    if flag.load(Ordering::Acquire) {
        return Err("Speech stopped.".into());
    }
    if !status.success() || pcm.len() < 2 {
        return Err("Piper could not synthesize this passage.".into());
    }

    Ok(build_wav_from_pcm16_mono(&pcm, PIPER_SAMPLE_RATE))
}

enum VoiceEngineTarget {
    Kitten(u32),
    Piper(u32),
}

fn parse_voice_target(voice_id: &str) -> Result<VoiceEngineTarget, String> {
    if let Some(rest) = voice_id.strip_prefix("kitten:") {
        let speaker = rest
            .parse::<u32>()
            .map_err(|_| "Unknown audiobook narrator.".to_string())?;
        return Ok(VoiceEngineTarget::Kitten(speaker));
    }
    if let Some(rest) = voice_id.strip_prefix("piper:") {
        let speaker = rest
            .parse::<u32>()
            .ok()
            .filter(|&id| id < 904)
            .ok_or_else(|| "Unknown Piper narrator.".to_string())?;
        return Ok(VoiceEngineTarget::Piper(speaker));
    }
    Err("Unknown audiobook voice.".into())
}

#[tauri::command]
pub async fn narrator_pack_clip(
    app: AppHandle,
    text: String,
    voice_id: String,
    rate: f64,
    request_id: String,
) -> Result<tauri::ipc::Response, String> {
    let target_voice = parse_voice_target(&voice_id)?;
    if !SUPPORTED
        || uuid::Uuid::parse_str(&request_id).is_err()
        || text.trim().is_empty()
        || text.len() > 8192
        || !(0.5..=3.0).contains(&rate)
    {
        return Err("Invalid speech request.".into());
    }

    let data_dir = app_data_dir(&app)?;
    let flag = Arc::new(AtomicBool::new(false));
    {
        let mut active = flags().lock().map_err(clean_err)?;
        if active.len() >= MAX_ACTIVE_CLIPS || active.contains_key(&request_id) {
            return Err("The voice is busy. Try again.".into());
        }
        active.insert(request_id.clone(), flag.clone());
    }

    let result = tauri::async_runtime::spawn_blocking(move || match target_voice {
        VoiceEngineTarget::Kitten(speaker) => {
            let path = find_installed_kitten_folder(&data_dir).unwrap_or_else(|| kitten_folder(&data_dir));
            if speaker as usize >= kitten_catalog(&path).len() {
                return Err("Selected Kitten narrator is unavailable.".into());
            }
            let mut slot = HOST.lock().map_err(clean_err)?;
            if flag.load(Ordering::Acquire) {
                return Err("Speech stopped.".into());
            }
            if slot.is_none() {
                *slot = Some(start_host(&path, Some(&data_dir))?);
            }
            match slot.as_mut().unwrap().speak(&text, speaker, rate, &flag) {
                Ok(bytes) => Ok(tauri::ipc::Response::new(bytes)),
                Err(SpeakError::Cancelled) => Err("Speech stopped.".into()),
                Err(SpeakError::Soft(msg)) => Err(msg),
                Err(SpeakError::Fatal(msg)) => {
                    slot.take();
                    Err(msg)
                }
            }
        }
        VoiceEngineTarget::Piper(speaker_id) => {
            let piper = find_piper_pack(Some(&data_dir))
                .ok_or_else(|| "Piper voice pack is not installed on this system.".to_string())?;
            let wav = synthesize_piper(&piper, speaker_id, &text, rate, &flag)?;
            Ok(tauri::ipc::Response::new(wav))
        }
    })
    .await;

    if let Ok(mut active) = flags().lock() {
        active.remove(&request_id);
    }
    result.map_err(clean_err)?
}

#[tauri::command]
pub fn cancel_narrator_pack_clip(request_id: String) {
    if let Ok(active) = flags().lock() {
        if let Some(flag) = active.get(&request_id) {
            flag.store(true, Ordering::Release);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_python_binary() -> Option<PathBuf> {
        #[cfg(windows)]
        {
            return local_python("311", None)
                .or_else(|| local_python("312", None))
                .or_else(|| local_python("313", None));
        }
        #[cfg(target_os = "linux")]
        {
            return find_linux_python3();
        }
        #[cfg(not(any(windows, target_os = "linux")))]
        {
            None
        }
    }

    #[test]
    fn riff_wav_builder_produces_valid_header_and_even_pcm_alignment() {
        let pcm = vec![0x12u8, 0x34, 0x56, 0x78, 0x9A]; // 5 bytes -> aligned to 4 bytes
        let wav = build_wav_from_pcm16_mono(&pcm, PIPER_SAMPLE_RATE);
        assert_eq!(wav.len(), 48);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(&wav[12..16], b"fmt ");
        assert_eq!(u16::from_le_bytes([wav[20], wav[21]]), 1); // PCM
        assert_eq!(u16::from_le_bytes([wav[22], wav[23]]), 1); // mono
        assert_eq!(
            u32::from_le_bytes([wav[24], wav[25], wav[26], wav[27]]),
            22_050
        );
        assert_eq!(
            u32::from_le_bytes([wav[28], wav[29], wav[30], wav[31]]),
            44_100
        );
        assert_eq!(&wav[36..40], b"data");
        assert_eq!(u32::from_le_bytes([wav[40], wav[41], wav[42], wav[43]]), 4);
        assert_eq!(&wav[44..48], &[0x12, 0x34, 0x56, 0x78]);
        assert!(complete_wav_bytes(&wav));

        let scratch = tempfile::tempdir().unwrap();
        let path = scratch.path().join("clip.wav");
        for partial in [0usize, 8, 12, 44, 47] {
            fs::write(&path, &wav[..partial]).unwrap();
            assert!(!complete_wav_file(&path).unwrap());
        }
        fs::write(&path, &wav).unwrap();
        assert!(complete_wav_file(&path).unwrap());
    }

    #[test]
    fn sanitize_voice_error_strips_python_tracebacks_and_winerror5() {
        let winerr5 = r#"Traceback (most recent call last):
  File "C:\Users\salmo\AppData\Local\Packages\OpenAI.Codex\voices\kitten_voice.py", line 84, in <module>
    os.replace(str(destination)+".part", destination)
PermissionError: [WinError 5] Access is denied: 'C:\Users\salmo\preview.wav.part' -> 'C:\Users\salmo\preview.wav'"#;
        let msg = sanitize_voice_error(winerr5);
        assert!(!msg.contains("Traceback"));
        assert!(!msg.contains("C:\\Users"));
        if cfg!(windows) {
            assert!(msg.contains("Windows blocked access"));
        } else {
            assert!(msg.contains("Permission denied"));
        }

        let generic_tb = "Traceback (most recent call last):\n  File \"/home/user/.local/share/voices/kitten_voice.py\", line 32\nRuntimeError: English pronunciation data is missing";
        assert_eq!(
            sanitize_voice_error(generic_tb),
            "English pronunciation data is missing"
        );
    }

    #[test]
    fn pack_status_serializes_exact_camelcase_ipc_contract() {
        let status = PackStatus {
            supported: true,
            installed: true,
            installing: false,
            stage: String::new(),
            received: 0,
            total: 0,
            voices: vec![
                NarratorVoiceInfo {
                    id: "kitten:2".into(),
                    name: "Serena".into(),
                    description: "Gentle, calm narrator (female)".into(),
                    lang: "en-US".into(),
                    engine: "kitten".into(),
                },
                NarratorVoiceInfo {
                    id: "piper:0".into(),
                    name: "Clara".into(),
                    description: "Clear studio narrator".into(),
                    lang: "en-US".into(),
                    engine: "piper".into(),
                },
            ],
        };
        let json = serde_json::to_value(&status).unwrap();
        assert_eq!(json["supported"], true);
        assert_eq!(json["installed"], true);
        assert_eq!(json["installing"], false);
        assert_eq!(json["stage"], "");
        assert_eq!(json["received"], 0);
        assert_eq!(json["total"], 0);
        assert_eq!(json["voices"][0]["id"], "kitten:2");
        assert_eq!(json["voices"][0]["engine"], "kitten");
        assert_eq!(json["voices"][1]["id"], "piper:0");
        assert_eq!(json["voices"][1]["engine"], "piper");
    }

    #[test]
    fn piper_pack_discovery_and_in_memory_wav_synthesis_when_present() {
        if let Some(piper) = find_piper_pack(None) {
            let flag = AtomicBool::new(false);
            let wav = synthesize_piper(&piper, 0, "She opened the book.", 1.0, &flag)
                .expect("Piper synthesis should succeed in memory");
            assert!(complete_wav_bytes(&wav));
            assert!(wav.len() > 4_000);
        }
    }

    #[test]
    fn python_stdout_redirection_and_worker_script_syntax_are_clean() {
        let worker_src = include_str!("kitten_voice.py");
        assert!(!worker_src.contains("os.replace"));
        assert!(!worker_src.contains(".part"));

        if let Some(py) = test_python_binary() {
            let out = Command::new(&py)
                .args([
                    "-I",
                    "-X",
                    "utf8",
                    "-c",
                    "import ast, os, json, sys; ast.parse(sys.stdin.read()); p=os.fdopen(os.dup(1),'w',encoding='utf8'); os.dup2(2,1); print('NOISE_ON_FD1'); p.write(json.dumps({'ok':True})+'\\n'); p.flush()",
                ])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .and_then(|mut child| {
                    child
                        .stdin
                        .take()
                        .unwrap()
                        .write_all(worker_src.as_bytes())?;
                    child.wait_with_output()
                })
                .unwrap();
            assert!(out.status.success());
            let stdout_str = String::from_utf8_lossy(&out.stdout);
            assert!(!stdout_str.contains("NOISE_ON_FD1"));
            let parsed: serde_json::Value = serde_json::from_str(stdout_str.trim()).unwrap();
            assert_eq!(parsed["ok"], true);
        }
    }
}
