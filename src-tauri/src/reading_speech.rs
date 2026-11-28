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

#[tauri::command]
pub async fn reading_voices() -> Result<Vec<ReadingVoice>, String> {
    #[cfg(windows)]
    {
        return tauri::async_runtime::spawn_blocking(platform::voices)
            .await
            .map_err(|e| format!("Could not load Windows voices: {e}"))?
            .map_err(|e| format!("Could not load Windows voices: {e}"));
    }
    #[cfg(not(windows))]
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
    #[cfg(windows)]
    {
        return tauri::async_runtime::spawn_blocking(move || {
            platform::clip(&text, &voice_id, rate, &request_id)
        })
        .await
        .map_err(|e| format!("Could not synthesize the passage: {e}"))?
        .map(tauri::ipc::Response::new)
        .map_err(|e| format!("Could not synthesize the passage: {e}"));
    }
    #[cfg(not(windows))]
    {
        let _ = (text, voice_id, rate, request_id);
        Err("Windows speech is unavailable on this platform.".into())
    }
}

#[tauri::command]
pub fn cancel_reading_speech(request_id: String) {
    #[cfg(windows)]
    platform::cancel(&request_id);
    #[cfg(not(windows))]
    let _ = request_id;
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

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
}
