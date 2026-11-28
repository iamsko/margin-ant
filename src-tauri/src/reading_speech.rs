use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingVoice {
    id: String,
    name: String,
    lang: String,
    gender: Option<&'static str>,
    is_default: bool,
}

#[cfg(any(target_os = "linux", test))]
pub(crate) fn espeak_wpm_from_rate(rate: f64) -> u32 {
    ((rate * 175.0).round() as u32).clamp(80, 500)
}

#[cfg(any(target_os = "linux", test))]
pub(crate) fn resolve_espeak_voice_spec(voice_id: &str) -> Option<&str> {
    let trimmed = voice_id.trim();
    let spec = trimmed.strip_prefix("espeak:").unwrap_or(trimmed).trim();
    if spec.is_empty()
        || spec.starts_with('-')
        || !spec
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'+' | b'_'))
    {
        return None;
    }
    Some(spec)
}

#[cfg(windows)]
mod platform {
    use super::ReadingVoice;
    use std::collections::HashMap;
    use std::sync::{LazyLock, Mutex};
    use uuid::Uuid;
    use windows::core::HSTRING;
    use windows::Media::SpeechSynthesis::{SpeechSynthesisStream, SpeechSynthesizer, VoiceGender};
    use windows::Storage::Streams::DataReader;
    use windows::Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED};
    use windows_future::IAsyncOperation;

    type SpeechResult<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;
    type Synthesis = IAsyncOperation<SpeechSynthesisStream>;
    static JOBS: LazyLock<Mutex<HashMap<Uuid, Synthesis>>> = LazyLock::new(Mutex::default);

    struct Apartment;

    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe {
                RoUninitialize();
            }
        }
    }

    fn init_apartment() -> SpeechResult<Option<Apartment>> {
        match unsafe { RoInitialize(RO_INIT_MULTITHREADED) } {
            Ok(()) => Ok(Some(Apartment)),
            // RPC_E_CHANGED_MODE (0x80010106): thread is already initialized in STA/MTA.
            Err(error) if error.code().0 as u32 == 0x80010106 => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    struct JobGuard(Uuid);

    impl Drop for JobGuard {
        fn drop(&mut self) {
            JOBS.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.0);
        }
    }

    pub fn voices() -> SpeechResult<Vec<ReadingVoice>> {
        let _apartment = init_apartment()?;
        let installed = SpeechSynthesizer::AllVoices()?;
        let preferred = SpeechSynthesizer::DefaultVoice()
            .and_then(|voice| voice.Id())
            .ok();
        let mut voices = Vec::new();
        for index in 0..installed.Size()? {
            let voice = installed.GetAt(index)?;
            let id = voice.Id()?;
            let gender = match voice.Gender()? {
                VoiceGender::Female => Some("female"),
                VoiceGender::Male => Some("male"),
                _ => None,
            };
            voices.push(ReadingVoice {
                is_default: preferred.as_ref() == Some(&id),
                id: id.to_string(),
                name: voice.DisplayName()?.to_string(),
                lang: voice.Language()?.to_string(),
                gender,
            });
        }
        Ok(voices)
    }

    fn select_voice(synth: &SpeechSynthesizer, voice_id: &str) -> SpeechResult<()> {
        let installed = SpeechSynthesizer::AllVoices()?;
        for index in 0..installed.Size()? {
            let voice = installed.GetAt(index)?;
            if voice.Id()?.to_string() == voice_id {
                synth.SetVoice(&voice)?;
                return Ok(());
            }
        }
        Err("This Windows voice is no longer installed. Choose another voice.".into())
    }

    pub fn clip(text: &str, voice_id: &str, rate: f64, request_id: &str) -> SpeechResult<Vec<u8>> {
        if text.trim().is_empty() || text.encode_utf16().count() > 8192 {
            return Err(
                "Choose a passage between 1 and 8192 characters for this speech clip.".into(),
            );
        }
        if !(0.5..=6.0).contains(&rate) {
            return Err("Choose a speech rate from 0.5 to 6.".into());
        }
        let id = Uuid::parse_str(request_id)?;
        let _apartment = init_apartment()?;

        let synth = SpeechSynthesizer::new()?;
        select_voice(&synth, voice_id)?;
        synth.Options()?.SetSpeakingRate(rate)?;
        let operation = synth.SynthesizeTextToStreamAsync(&HSTRING::from(text))?;
        {
            use std::collections::hash_map::Entry;
            let mut jobs = JOBS.lock().unwrap_or_else(|e| e.into_inner());
            match jobs.entry(id) {
                Entry::Vacant(slot) => {
                    slot.insert(operation.clone());
                }
                Entry::Occupied(_) => {
                    let _ = operation.Cancel();
                    return Err("Duplicate speech request.".into());
                }
            }
        }
        let _job_guard = JobGuard(id);

        let stream = operation.join()?;
        let size = stream.Size()?;
        if size == 0 || size > 64 * 1024 * 1024 {
            return Err("Windows returned an empty or unexpectedly large audio clip.".into());
        }
        let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
        let loaded = reader.LoadAsync(size as u32)?.join()?;
        if u64::from(loaded) != size {
            return Err("Windows returned an incomplete audio clip.".into());
        }
        let mut bytes = vec![0; loaded as usize];
        reader.ReadBytes(&mut bytes)?;
        Ok(bytes)
    }

    pub fn cancel(request_id: &str) {
        if let Ok(id) = Uuid::parse_str(request_id) {
            let operation = JOBS
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .get(&id)
                .cloned();
            if let Some(operation) = operation {
                let _ = operation.Cancel();
            }
        }
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use super::{espeak_wpm_from_rate, resolve_espeak_voice_spec, ReadingVoice};
    use std::borrow::Cow;
    use std::collections::hash_map::Entry;
    use std::collections::HashMap;
    use std::io::Read;
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, LazyLock, Mutex};
    use uuid::Uuid;

    type SpeechResult<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;
    static JOBS: LazyLock<Mutex<HashMap<Uuid, Arc<AtomicBool>>>> = LazyLock::new(Mutex::default);

    struct JobGuard(Uuid);

    impl Drop for JobGuard {
        fn drop(&mut self) {
            JOBS.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.0);
        }
    }

    fn is_executable_file(path: &Path) -> bool {
        path.is_file()
            && std::fs::metadata(path)
                .map(|m| (m.permissions().mode() & 0o111) != 0)
                .unwrap_or(false)
    }

    pub fn find_espeak_binary() -> Option<PathBuf> {
        let names = ["espeak-ng", "espeak"];
        if let Some(path_os) = std::env::var_os("PATH") {
            for name in names {
                for dir in std::env::split_paths(&path_os) {
                    let candidate = dir.join(name);
                    if is_executable_file(&candidate) {
                        return Some(candidate);
                    }
                }
            }
        }
        for fallback in [
            "/usr/bin/espeak-ng",
            "/usr/local/bin/espeak-ng",
            "/usr/bin/espeak",
            "/usr/local/bin/espeak",
        ] {
            let candidate = PathBuf::from(fallback);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
        None
    }

    pub fn voices() -> SpeechResult<Vec<ReadingVoice>> {
        if find_espeak_binary().is_none() {
            return Ok(Vec::new());
        }
        Ok(vec![
            ReadingVoice {
                id: "espeak:en-us".into(),
                name: "English (US) · System".into(),
                lang: "en-US".into(),
                gender: None,
                is_default: true,
            },
            ReadingVoice {
                id: "espeak:en-gb".into(),
                name: "English (UK) · System".into(),
                lang: "en-GB".into(),
                gender: None,
                is_default: false,
            },
            ReadingVoice {
                id: "espeak:en-us+f3".into(),
                name: "English Warm (Female) · System".into(),
                lang: "en-US".into(),
                gender: Some("female"),
                is_default: false,
            },
            ReadingVoice {
                id: "espeak:en-us+m3".into(),
                name: "English Calm (Male) · System".into(),
                lang: "en-US".into(),
                gender: Some("male"),
                is_default: false,
            },
        ])
    }

    pub fn clip(text: &str, voice_id: &str, rate: f64, request_id: &str) -> SpeechResult<Vec<u8>> {
        if text.trim().is_empty() || text.encode_utf16().count() > 8192 {
            return Err(
                "Choose a passage between 1 and 8192 characters for this speech clip.".into(),
            );
        }
        if !(0.5..=6.0).contains(&rate) {
            return Err("Choose a speech rate from 0.5 to 6.".into());
        }
        let id = Uuid::parse_str(request_id)?;
        let voice_spec = resolve_espeak_voice_spec(voice_id)
            .ok_or("Unsupported Linux system voice. Choose another voice.")?;
        let bin = find_espeak_binary().ok_or(
            "Install espeak-ng (e.g. sudo apt install espeak-ng) or download the Neural Voice Pack for offline narration on Linux.",
        )?;

        let cancelled = Arc::new(AtomicBool::new(false));
        {
            let mut jobs = JOBS.lock().unwrap_or_else(|e| e.into_inner());
            match jobs.entry(id) {
                Entry::Vacant(slot) => {
                    slot.insert(cancelled.clone());
                }
                Entry::Occupied(_) => {
                    return Err("Duplicate speech request.".into());
                }
            }
        }
        let _job_guard = JobGuard(id);

        if cancelled.load(Ordering::Acquire) {
            return Err("Speech stopped.".into());
        }

        let wpm = espeak_wpm_from_rate(rate);
        let safe_text: Cow<'_, str> = if text.starts_with('-') {
            Cow::Owned(format!(" {text}"))
        } else {
            Cow::Borrowed(text)
        };

        let mut child = Command::new(&bin)
            .args(["-v", voice_spec, "-s", &wpm.to_string(), "--stdout", &safe_text])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;

        let mut stdout = child
            .stdout
            .take()
            .ok_or("Could not capture Linux speech audio stream.")?;
        let mut bytes = Vec::with_capacity(65_536);
        let mut buf = [0u8; 16_384];
        loop {
            if cancelled.load(Ordering::Acquire) {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Speech stopped.".into());
            }
            let n = stdout.read(&mut buf)?;
            if n == 0 {
                break;
            }
            bytes.extend_from_slice(&buf[..n]);
            if bytes.len() > 64 * 1024 * 1024 {
                let _ = child.kill();
                let _ = child.wait();
                return Err("System speech returned an unexpectedly large audio clip.".into());
            }
        }

        let status = child.wait()?;
        if cancelled.load(Ordering::Acquire) {
            return Err("Speech stopped.".into());
        }
        if !status.success() || bytes.len() <= 44 || &bytes[0..4] != b"RIFF" {
            return Err("Linux speech synthesizer could not render this passage.".into());
        }

        Ok(bytes)
    }

    pub fn cancel(request_id: &str) {
        if let Ok(id) = Uuid::parse_str(request_id) {
            if let Some(flag) = JOBS
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .get(&id)
                .cloned()
            {
                flag.store(true, Ordering::Release);
            }
        }
    }
}

#[tauri::command]
pub async fn reading_voices() -> Result<Vec<ReadingVoice>, String> {
    #[cfg(any(windows, target_os = "linux"))]
    {
        return tauri::async_runtime::spawn_blocking(platform::voices)
            .await
            .map_err(|e| format!("Could not load system voices: {e}"))?
            .map_err(|e| format!("Could not load system voices: {e}"));
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        Ok(Vec::new())
    }
}

#[tauri::command]
pub async fn reading_speech_clip(
    text: String,
    voice_id: String,
    rate: f64,
    request_id: String,
) -> Result<tauri::ipc::Response, String> {
    #[cfg(any(windows, target_os = "linux"))]
    {
        return tauri::async_runtime::spawn_blocking(move || {
            platform::clip(&text, &voice_id, rate, &request_id)
        })
        .await
        .map_err(|e| format!("Could not synthesize the passage: {e}"))?
        .map(tauri::ipc::Response::new)
        .map_err(|e| format!("Could not synthesize the passage: {e}"));
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = (text, voice_id, rate, request_id);
        Err("System speech is unavailable on this platform.".into())
    }
}

#[tauri::command]
pub fn cancel_reading_speech(request_id: String) {
    #[cfg(any(windows, target_os = "linux"))]
    platform::cancel(&request_id);
    #[cfg(not(any(windows, target_os = "linux")))]
    let _ = request_id;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn espeak_rate_and_voice_spec_helpers_are_safe_and_accurate() {
        assert_eq!(espeak_wpm_from_rate(1.0), 175);
        assert_eq!(espeak_wpm_from_rate(0.5), 88);
        assert_eq!(espeak_wpm_from_rate(2.0), 350);

        assert_eq!(resolve_espeak_voice_spec("espeak:en-us"), Some("en-us"));
        assert_eq!(resolve_espeak_voice_spec("espeak:en-gb"), Some("en-gb"));
        assert_eq!(
            resolve_espeak_voice_spec("espeak:en-us+f3"),
            Some("en-us+f3")
        );
        assert_eq!(
            resolve_espeak_voice_spec("espeak:en-us+m3"),
            Some("en-us+m3")
        );
        assert_eq!(resolve_espeak_voice_spec("--version"), None);
        assert_eq!(resolve_espeak_voice_spec("espeak:-f"), None);
        assert_eq!(resolve_espeak_voice_spec("espeak:en us;rm"), None);
    }

    #[cfg(windows)]
    #[test]
    fn winrt_voices_enumerate_inside_worker_thread_with_roinitialize() {
        let handle = std::thread::spawn(|| platform::voices());
        let voices = handle
            .join()
            .unwrap()
            .expect("WinRT AllVoices should succeed on an uninitialized worker thread");
        if let Some(first) = voices.first() {
            let req_id = uuid::Uuid::new_v4().to_string();
            let wav = platform::clip("Testing native reading speech.", &first.id, 1.0, &req_id)
                .expect("WinRT SpeechSynthesizer clip should succeed synchronously");
            assert!(wav.len() > 44);
            assert_eq!(&wav[0..4], b"RIFF");
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_espeak_voices_and_in_memory_wav_synthesis_when_installed() {
        let voices = platform::voices().expect("Linux voice discovery should succeed");
        if let Some(first) = voices.first() {
            let req_id = uuid::Uuid::new_v4().to_string();
            let wav = platform::clip("Testing native Linux reading speech.", &first.id, 1.0, &req_id)
                .expect("espeak-ng --stdout clip should produce valid WAV bytes");
            assert!(wav.len() > 44);
            assert_eq!(&wav[0..4], b"RIFF");
        }
    }
}
