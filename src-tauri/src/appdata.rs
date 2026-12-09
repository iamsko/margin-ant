// Where the app keeps its data, small named stores for settings and templates, and protection for secrets such as API keys.
use crate::commands::AppContext;
use base64::{engine::general_purpose::STANDARD, Engine as _};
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

fn store_path(ctx: &AppContext, name: &str) -> Result<PathBuf, String> {
    let ok = !name.is_empty()
        && name.len() <= 64
        && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_');
    if !ok {
        return Err("Invalid store name".into());
    }
    let dir = ctx.db_path.parent().ok_or("No data folder")?.join("store");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(format!("{name}.json")))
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
