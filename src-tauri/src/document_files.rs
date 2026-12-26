//! Binary document transfers. Open uses the editors' local file pickers.
//! In the main window Windows sends drops to Tauri instead of the canvas.
use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    DragDropEvent, Manager, WebviewWindow,
};
use tauri_plugin_dialog::DialogExt;

const MAX_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Default)]
pub struct Drops(Mutex<HashMap<String, (Instant, Vec<PathBuf>)>>);

impl Drops {
    pub fn note(&self, window: &str, event: &DragDropEvent) {
        if let DragDropEvent::Drop { paths, .. } = event {
            if let Ok(mut recent) = self.0.lock() {
                recent.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(60));
                recent.insert(window.into(), (Instant::now(), paths.clone()));
            }
        }
    }

    // A path from JS never grants filesystem access on its own.
    fn claim(&self, window: &str, path: &Path) -> bool {
        let Ok(mut recent) = self.0.lock() else {
            return false;
        };
        let Some((at, paths)) = recent.get_mut(window) else {
            return false;
        };
        if at.elapsed() >= Duration::from_secs(60) {
            return false;
        }
        let Some(index) = paths.iter().position(|p| p == path) else {
            return false;
        };
        paths.swap_remove(index);
        true
    }
}

#[tauri::command]
pub async fn take_document_drop(window: WebviewWindow, path: PathBuf) -> Result<Response, String> {
    if !window.state::<Drops>().claim(window.label(), &path) {
        return Err("This drop has expired. Drop the file again or choose File → Open.".into());
    }
    let file = File::open(&path).map_err(|e| e.to_string())?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > MAX_BYTES {
        return Err("Choose a document up to 512 MB.".into());
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("File exceeded 512 MB.".into());
    }
    Ok(Response::new(bytes))
}

fn suggestion(name: &str) -> String {
    let leaf = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let safe: String = leaf
        .chars()
        .filter(|c| !c.is_control() && !r#"<>:"|?*"#.contains(*c))
        .collect();
    let safe = safe.trim_matches([' ', '.']);
    if safe.is_empty() {
        "Document".to_string()
    } else {
        safe.to_string()
    }
}

fn write_document(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    // Do not truncate the previous version if the write fails.
    let mut file =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(std::io::ErrorKind::InvalidInput)?)?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    file.persist(path)?;
    Ok(())
}

#[tauri::command]
pub async fn save_document_file(
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<Option<String>, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected document bytes.".into());
    };
    let name = request
        .headers()
        .get("x-document-name")
        .and_then(|v| STANDARD.decode(v.as_bytes()).ok())
        .and_then(|b| String::from_utf8(b).ok())
        .ok_or("Expected a document name.")?;
    let suggested = suggestion(&name);
    let mut dialog = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(&suggested);
    if let Some(ext) = Path::new(&suggested)
        .extension()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty() && s.len() <= 10 && s.chars().all(|c| c.is_ascii_alphanumeric()))
    {
        dialog = dialog.add_filter(ext.to_ascii_uppercase(), &[ext]);
    }
    let Some(chosen) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let path = chosen.into_path().map_err(|e| e.to_string())?;
    write_document(&path, bytes).map_err(|e| e.to_string())?;
    Ok(Some(
        path.file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filenames_are_suggestions_only() {
        assert_eq!(suggestion("C:\\Folder/../Rép:ort?.docx"), "Réport.docx");
        assert_eq!(suggestion(".."), "Document");
    }

    #[test]
    fn a_drop_is_scoped_and_single_use() {
        let drops = Drops::default();
        let file = Path::new("demo.pdf");
        drops
            .0
            .lock()
            .unwrap()
            .insert("main".into(), (Instant::now(), vec![file.into()]));
        assert!(!drops.claim("secondary", file));
        assert!(!drops.claim("main", Path::new("other.pdf")));
        assert!(drops.claim("main", file));
        assert!(!drops.claim("main", file));
    }

    #[test]
    fn binary_save_replaces_only_on_success() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Report.docx");
        write_document(&path, b"old").unwrap();
        write_document(&path, b"PK\0\xff").unwrap();
        assert_eq!(std::fs::read(path).unwrap(), b"PK\0\xff");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
