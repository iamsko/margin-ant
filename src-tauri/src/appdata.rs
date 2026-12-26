// Where the app keeps its data, small named stores for settings and templates, and protection for secrets such as API keys.
use crate::commands::AppContext;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use tauri::State;

/// Every build of the app can share one data folder: a pointer file says where it is.
/// Without a pointer file, the build uses its own folder.
pub fn resolve_data_dir(default_dir: &Path) -> PathBuf {
    if let Ok(base) = std::env::var("APPDATA") {
        let pointer = Path::new(&base).join("MarginAnt").join("data-location.txt");
        if let Ok(text) = std::fs::read_to_string(&pointer) {
            let line = text.trim().trim_matches('"').trim();
            if !line.is_empty() {
                let dir = PathBuf::from(line);
                if std::fs::create_dir_all(&dir).is_ok() {
                    return dir;
                }
            }
        }
    }
    default_dir.to_path_buf()
}

fn store_dir(ctx: &AppContext) -> Result<PathBuf, String> {
    let dir = ctx.db_path.parent().ok_or("No data folder")?.join("store");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn store_path(ctx: &AppContext, name: &str) -> Result<PathBuf, String> {
    let ok = !name.is_empty()
        && name.len() <= 64
        && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_');
    if !ok {
        return Err("Invalid store name".into());
    }
    Ok(store_dir(ctx)?.join(format!("{name}.json")))
}

/// Reads a small named store (settings, templates). None when it has never been written.
#[tauri::command]
pub fn read_store(ctx: State<'_, AppContext>, name: String) -> Result<Option<String>, String> {
    let path = store_path(&ctx, &name)?;
    match std::fs::read_to_string(&path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Writes a small named store through a temporary file, so a crash never leaves half a file.
#[tauri::command]
pub fn write_store(ctx: State<'_, AppContext>, name: String, text: String) -> Result<(), String> {
    let path = store_path(&ctx, &name)?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

// The dot in the versioned name keeps the main desk out of the generic named-store API.
// It still travels with the other JSON files in a backup.
const LAYOUT_FILE: &str = "window-layout.v1.json";
const MAX_LAYOUT_BYTES: usize = 64 * 1024;

fn layout_dir(ctx: &AppContext, window: &tauri::WebviewWindow) -> Result<PathBuf, String> {
    if window.label() != "main" {
        return Err("Only the main window can access its layout".into());
    }
    store_dir(ctx)
}

fn validate_layout(raw: &str) -> Result<(), String> {
    if raw.len() > MAX_LAYOUT_BYTES {
        return Err("Window layout is too large".into());
    }
    let layout: serde_json::Value =
        serde_json::from_str(raw).map_err(|_| "Invalid window layout")?;
    if !layout["main"].is_object() || !layout["wins"].as_array().is_some_and(|w| w.len() <= 12) {
        return Err("Invalid window layout".into());
    }
    Ok(())
}

fn load_layout(dir: &Path) -> Result<Option<String>, String> {
    let file = match std::fs::File::open(dir.join(LAYOUT_FILE)) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let mut raw = String::new();
    file.take((MAX_LAYOUT_BYTES + 1) as u64)
        .read_to_string(&mut raw)
        .map_err(|e| e.to_string())?;
    validate_layout(&raw)?;
    Ok(Some(raw))
}

fn persist_layout(dir: &Path, raw: &str) -> Result<(), String> {
    validate_layout(raw)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    tmp.write_all(raw.as_bytes()).map_err(|e| e.to_string())?;
    tmp.as_file().sync_all().map_err(|e| e.to_string())?;
    tmp.persist(dir.join(LAYOUT_FILE))
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn read_window_layout(
    window: tauri::WebviewWindow,
    ctx: State<'_, AppContext>,
) -> Result<Option<String>, String> {
    load_layout(&layout_dir(&ctx, &window)?)
}

#[tauri::command]
pub async fn save_window_layout(
    window: tauri::WebviewWindow,
    ctx: State<'_, AppContext>,
    raw: String,
) -> Result<(), String> {
    let dir = layout_dir(&ctx, &window)?;
    tauri::async_runtime::spawn_blocking(move || persist_layout(&dir, &raw))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(windows)]
fn dpapi(data: &[u8], protect: bool) -> Result<Vec<u8>, String> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB};
    unsafe {
        let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
        let mut out = CRYPT_INTEGER_BLOB::default();
        if protect {
            CryptProtectData(&input, windows::core::w!("Margin Ant"), None, None, None, 0, &mut out).map_err(|e| e.to_string())?;
        } else {
            CryptUnprotectData(&input, None, None, None, None, 0, &mut out).map_err(|e| e.to_string())?;
        }
        let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(out.pbData as *mut _)));
        Ok(bytes)
    }
}

/// Encrypts a secret so only this Windows user can read it back.
#[tauri::command]
pub fn protect_secret(plain: String) -> Result<String, String> {
    #[cfg(windows)]
    {
        return Ok(format!("dpapi:{}", STANDARD.encode(dpapi(plain.as_bytes(), true)?)));
    }
    #[cfg(not(windows))]
    {
        Ok(format!("b64:{}", STANDARD.encode(plain.as_bytes())))
    }
}

#[tauri::command]
pub fn unprotect_secret(blob: String) -> Result<String, String> {
    if let Some(rest) = blob.strip_prefix("b64:") {
        let bytes = STANDARD.decode(rest).map_err(|e| e.to_string())?;
        return String::from_utf8(bytes).map_err(|e| e.to_string());
    }
    let rest = blob.strip_prefix("dpapi:").ok_or("Unknown secret format")?;
    let bytes = STANDARD.decode(rest).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        let plain = dpapi(&bytes, false)?;
        return String::from_utf8(plain).map_err(|e| e.to_string());
    }
    #[cfg(not(windows))]
    {
        let _ = bytes;
        Err("This secret can only be read on the Windows account that saved it".into())
    }
}

/// Copies the small settings and template files into a backup folder.
pub fn copy_store(from: &Path, to: &Path) {
    let Ok(entries) = std::fs::read_dir(from) else { return };
    if std::fs::create_dir_all(to).is_err() {
        return;
    }
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) == Some("json") {
            if let Some(name) = path.file_name() {
                let _ = std::fs::copy(&path, to.join(name));
            }
        }
    }
}

#[cfg(test)]
mod layout_tests {
    use super::*;

    const EMPTY: &str = r#"{"main":{"x":0,"y":0,"w":1,"h":1},"wins":[]}"#;

    #[test]
    fn layout_round_trip_preserves_the_last_valid_save() {
        let store = tempfile::tempdir().unwrap();
        let dir = store.path();
        assert_eq!(load_layout(dir).unwrap(), None);
        persist_layout(dir, EMPTY).unwrap();
        let saved = r#"{"main":{"x":0,"y":0,"w":0.5,"h":1},"wins":[{"id":"w1"}],"layout":2}"#;
        persist_layout(dir, saved).unwrap();
        let too_many = serde_json::json!({"main": {}, "wins": vec![0; 13]}).to_string();
        let too_large = format!("{EMPTY}{}", " ".repeat(MAX_LAYOUT_BYTES));
        for invalid in [
            "{",
            "null",
            "{}",
            r#"{"main":{},"wins":null}"#,
            &too_many,
            &too_large,
        ] {
            assert!(persist_layout(dir, invalid).is_err());
        }
        assert_eq!(load_layout(dir).unwrap().as_deref(), Some(saved));
        assert_eq!(std::fs::read_dir(dir).unwrap().count(), 1);
        let backup = tempfile::tempdir().unwrap();
        copy_store(dir, backup.path());
        assert_eq!(load_layout(backup.path()).unwrap().as_deref(), Some(saved));
    }

    #[test]
    fn layout_read_rejects_damaged_and_oversized_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(LAYOUT_FILE);
        std::fs::write(&path, "{").unwrap();
        assert!(load_layout(dir.path()).is_err());
        std::fs::write(&path, format!("{EMPTY}{}", " ".repeat(MAX_LAYOUT_BYTES))).unwrap();
        assert!(load_layout(dir.path()).is_err());
    }
}
