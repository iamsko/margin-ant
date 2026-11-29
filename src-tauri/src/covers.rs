//! A space's cover: a picture or a short clip, copied beside the notes' pictures.

use crate::{commands::AppContext, media::{self, ImportedMedia}};
use base64::Engine;
use std::{fs, io::Read, path::{Path, PathBuf}, time::Duration};
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

pub const MAX_BYTES: u64 = 100 * 1024 * 1024;
/// Marks files that exist only to be covers, so unused ones can be removed safely.
const PREFIX: &str = "cover-";
const TYPES: [&str; 10] = ["png", "jpg", "jpeg", "jfif", "gif", "webp", "bmp", "avif", "mp4", "webm"];
const UNSUPPORTED: &str = "That file cannot be a cover. Use PNG, JPG, GIF, WebP, BMP, AVIF, MP4 or WebM.";
const TOO_LARGE: &str = "That file is larger than 100 MB. Choose a shorter clip or a smaller picture.";

fn cover_type(name: &str) -> Result<String, String> {
    let extension = Path::new(name).extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase);
    extension.filter(|e| TYPES.contains(&e.as_str())).ok_or_else(|| UNSUPPORTED.to_string())
}

fn new_cover(media_dir: &Path, extension: &str) -> Result<(PathBuf, ImportedMedia), String> {
    media::ensure_media_dir(media_dir)?;
    let name = format!("{PREFIX}{}.{extension}", Uuid::new_v4());
    let path = media_dir.join(&name);
    Ok((path, ImportedMedia { media_url: media::media_url(&name), media_path: name }))
}

fn write(media_dir: &Path, extension: &str, bytes: &[u8]) -> Result<ImportedMedia, String> {
    if bytes.len() as u64 > MAX_BYTES {
        return Err(TOO_LARGE.into());
    }
    let (path, cover) = new_cover(media_dir, extension)?;
    fs::write(path, bytes).map_err(|e| format!("Could not save the cover: {e}"))?;
    Ok(cover)
}

/// Copies a chosen or dropped file.
pub fn stage_file(media_dir: &Path, source: &str) -> Result<ImportedMedia, String> {
    let extension = cover_type(source)?;
    let facts = fs::metadata(source).ok().filter(|facts| facts.is_file()).ok_or("That file could not be opened.")?;
    if facts.len() > MAX_BYTES {
        return Err(TOO_LARGE.into());
    }
    let (path, cover) = new_cover(media_dir, &extension)?;
    fs::copy(source, path).map_err(|e| format!("Could not save the cover: {e}"))?;
    Ok(cover)
}

/// Stores a pasted picture or clip.
pub fn stage_bytes(media_dir: &Path, file_name: &str, base64_data: &str) -> Result<ImportedMedia, String> {
    let extension = cover_type(file_name)?;
    let data = match base64_data.split_once(',') {
        Some((prefix, rest)) if prefix.starts_with("data:") => rest,
        _ => base64_data,
    };
    // Four characters of base64 carry three bytes.
    if data.len() as u64 / 4 * 3 > MAX_BYTES + 3 {
        return Err(TOO_LARGE.into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.trim())
        .map_err(|_| "The pasted file could not be read.".to_string())?;
    write(media_dir, &extension, &bytes)
}

/// Fetches a picture or clip the person pasted a link to.
pub fn stage_address(media_dir: &Path, address: &str) -> Result<ImportedMedia, String> {
    if !address.starts_with("https://") {
        return Err("Only https links can be used as a cover.".into());
    }
    download(media_dir, address, true)
}

fn download(media_dir: &Path, address: &str, https_only: bool) -> Result<ImportedMedia, String> {
    let response = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(60))
        .https_only(https_only)
        .build()
        .get(address)
        .set("User-Agent", "margin-ant")
        .call()
        .map_err(|_| "That link could not be downloaded.".to_string())?;
    let extension = match response.content_type() {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/bmp" => "bmp",
        "image/avif" => "avif",
        "video/mp4" => "mp4",
        "video/webm" => "webm",
        _ => return Err("That link is not a picture or a video clip.".into()),
    };
    let mut bytes = Vec::new();
    response
        .into_reader()
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "The download was interrupted.".to_string())?;
    write(media_dir, extension, &bytes)
}

/// Whether the name is a file in the app's own folder that can be a cover.
pub fn is_stored_cover(media_dir: &Path, name: &str) -> bool {
    Path::new(name).file_name().and_then(|n| n.to_str()) == Some(name)
        && cover_type(name).is_ok()
        && media_dir.join(name).is_file()
}

pub fn discard(media_dir: &Path, name: &str, in_use: &[String]) {
    if name.starts_with(PREFIX) && is_stored_cover(media_dir, name) && !in_use.iter().any(|used| used == name) {
        let _ = fs::remove_file(media_dir.join(name));
    }
}

pub fn remove_unused(media_dir: &Path, in_use: &[String]) {
    for entry in fs::read_dir(media_dir).into_iter().flatten().flatten() {
        if let Some(name) = entry.file_name().to_str() {
            discard(media_dir, name, in_use);
        }
    }
}

#[tauri::command]
pub async fn stage_cover_file(app: AppHandle, source_path: String) -> Result<ImportedMedia, String> {
    in_background(app, move |media_dir| stage_file(media_dir, &source_path)).await
}

#[tauri::command]
pub async fn stage_cover_data(app: AppHandle, file_name: String, base64_data: String) -> Result<ImportedMedia, String> {
    in_background(app, move |media_dir| stage_bytes(media_dir, &file_name, &base64_data)).await
}

#[tauri::command]
pub async fn stage_cover_address(app: AppHandle, address: String) -> Result<ImportedMedia, String> {
    in_background(app, move |media_dir| stage_address(media_dir, &address)).await
}

/// Throws away a cover that was chosen and then not saved.
#[tauri::command]
pub fn discard_cover(ctx: State<'_, AppContext>, media_path: String) -> Result<(), String> {
    discard(&ctx.media_dir, &media_path, &ctx.db.covers_in_use()?);
    Ok(())
}

// Copying and downloading large clips must not freeze the window.
async fn in_background(
    app: AppHandle,
    work: impl FnOnce(&Path) -> Result<ImportedMedia, String> + Send + 'static,
) -> Result<ImportedMedia, String> {
    tauri::async_runtime::spawn_blocking(move || work(&app.state::<AppContext>().media_dir))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, io::{Read, Write}, net::TcpListener, path::PathBuf};
    use uuid::Uuid;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("marginant-covers-{name}-{}", Uuid::new_v4()));
        fs::create_dir_all(dir.join("media")).unwrap();
        dir
    }

    #[test]
    fn pictures_gifs_and_clips_are_copied_in_as_covers() {
        let dir = folder("file");
        for name in ["Photo.JPG", "dance.gif", "walk.mp4", "sea.webm"] {
            let source = dir.join(name);
            fs::write(&source, name).unwrap();
            let stored = stage_file(&dir.join("media"), source.to_str().unwrap()).unwrap();
            assert!(stored.media_path.starts_with("cover-"), "{}", stored.media_path);
            assert!(stored.media_path.ends_with(&name.rsplit('.').next().unwrap().to_ascii_lowercase()));
            assert_eq!(fs::read(dir.join("media").join(&stored.media_path)).unwrap(), name.as_bytes());
            assert!(is_stored_cover(&dir.join("media"), &stored.media_path));
        }
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn other_files_and_oversized_files_are_refused_with_the_reason() {
        let dir = folder("refused");
        let paper = dir.join("report.pdf");
        fs::write(&paper, b"%PDF").unwrap();
        let refused = stage_file(&dir.join("media"), paper.to_str().unwrap()).unwrap_err();
        assert!(refused.contains("MP4 or WebM"), "{refused}");
        let huge = dir.join("huge.mp4");
        fs::File::create(&huge).unwrap().set_len(MAX_BYTES + 1).unwrap();
        let refused = stage_file(&dir.join("media"), huge.to_str().unwrap()).unwrap_err();
        assert!(refused.contains("100 MB"), "{refused}");
        assert_eq!(fs::read_dir(dir.join("media")).unwrap().count(), 0);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_pasted_file_is_stored_as_it_arrived() {
        let dir = folder("bytes");
        let stored = stage_bytes(&dir.join("media"), "image.png", "data:image/png;base64,aGVsbG8=").unwrap();
        assert!(stored.media_path.ends_with(".png"));
        assert_eq!(fs::read(dir.join("media").join(&stored.media_path)).unwrap(), b"hello");
        assert!(stage_bytes(&dir.join("media"), "note.txt", "aGVsbG8=").is_err());
        let _ = fs::remove_dir_all(dir);
    }

    // Answers one request the way a picture host would.
    fn host(content_type: &'static str, body: &'static [u8]) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/picture", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0u8; 2048]);
            let head = format!("HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            stream.write_all(head.as_bytes()).unwrap();
            stream.write_all(body).unwrap();
        });
        address
    }

    #[test]
    fn a_linked_gif_is_fetched_and_a_linked_web_page_is_not() {
        let dir = folder("link");
        let media = dir.join("media");
        let stored = download(&media, &host("image/gif", b"GIF89a-moving"), false).unwrap();
        assert!(stored.media_path.ends_with(".gif"));
        assert_eq!(fs::read(media.join(&stored.media_path)).unwrap(), b"GIF89a-moving");
        assert!(download(&media, &host("text/html; charset=utf-8", b"<html>"), false).is_err());
        assert_eq!(fs::read_dir(&media).unwrap().count(), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn only_secure_links_are_fetched() {
        let dir = folder("secure");
        assert!(stage_address(&dir.join("media"), "http://example.com/a.gif").unwrap_err().contains("https"));
        assert!(stage_address(&dir.join("media"), "file:///etc/passwd").is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn only_unused_covers_are_thrown_away() {
        let dir = folder("unused");
        let media = dir.join("media");
        for name in ["cover-used.gif", "cover-old.png", "cover-draft.mp4", "note-picture.png"] {
            fs::write(media.join(name), b"x").unwrap();
        }
        let in_use = vec!["cover-used.gif".to_string()];
        discard(&media, "cover-used.gif", &in_use);
        discard(&media, "note-picture.png", &in_use);
        discard(&media, "../cover-outside.png", &in_use);
        discard(&media, "cover-draft.mp4", &in_use);
        assert!(media.join("cover-used.gif").exists() && media.join("note-picture.png").exists());
        assert!(!media.join("cover-draft.mp4").exists());
        remove_unused(&media, &in_use);
        assert!(!media.join("cover-old.png").exists());
        assert!(media.join("cover-used.gif").exists() && media.join("note-picture.png").exists());
        assert!(!is_stored_cover(&media, "../media/cover-used.gif"));
        let _ = fs::remove_dir_all(dir);
    }
}
