use base64::Engine;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportedMedia {
    pub media_path: String,
    pub media_url: String,
}

pub fn media_url(filename: &str) -> String {
    format!("http://folio-media.localhost/{}", filename)
}

pub fn ensure_media_dir(media_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(media_dir).map_err(|e| format!("Failed to create media directory: {}", e))
}

pub fn content_type_for_ext(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "avif" => "image/avif",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

fn sanitize_ext(path_or_name: &str) -> String {
    let ext = Path::new(path_or_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_else(|| "png".to_string());

    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "jfif" | "gif" | "webp" | "bmp" | "avif" | "ico" | "svg" => ext,
        _ => "png".to_string(),
    }
}

pub fn import_image_from_path(
    media_dir: &Path,
    source_path: &str,
) -> Result<ImportedMedia, String> {
    ensure_media_dir(media_dir)?;

    let src = Path::new(source_path);
    if !src.exists() || !src.is_file() {
        return Err(format!("Source image not found: {}", source_path));
    }

    // A file chosen from disk must be a picture the app can show.
    if src.extension().and_then(|e| e.to_str()).is_none_or(|e| !content_type_for_ext(e).starts_with("image/")) {
        return Err("That file is not a supported picture. Use PNG, JPG, GIF, WebP, BMP, AVIF or SVG.".to_string());
    }

    let ext = sanitize_ext(source_path);
    let filename = format!("{}.{}", Uuid::new_v4(), ext);
    let dest = media_dir.join(&filename);

    fs::copy(src, &dest).map_err(|e| format!("Failed to copy image: {}", e))?;

    Ok(ImportedMedia {
        media_url: media_url(&filename),
        media_path: filename,
    })
}

pub fn import_image_from_bytes(
    media_dir: &Path,
    filename: &str,
    base64_data: &str,
) -> Result<ImportedMedia, String> {
    ensure_media_dir(media_dir)?;

    let cleaned = match base64_data.split_once(",") {
        Some((prefix, rest)) if prefix.starts_with("data:") => rest,
        _ => base64_data,
    };

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(cleaned.trim())
        .map_err(|e| format!("Invalid base64 image data: {}", e))?;

    let ext = sanitize_ext(filename);
    let stored_name = format!("{}.{}", Uuid::new_v4(), ext);
    let dest = media_dir.join(&stored_name);

    fs::write(&dest, bytes).map_err(|e| format!("Failed to write image file: {}", e))?;

    Ok(ImportedMedia {
        media_url: media_url(&stored_name),
        media_path: stored_name,
    })
}

pub fn delete_media_file(media_dir: &Path, filename: &str) {
    if is_book_file(Path::new(filename)) {
        return;
    }
    if let Some(safe_name) = Path::new(filename).file_name() {
        let target = media_dir.join(safe_name);
        let _ = fs::remove_file(target);
    }
}

fn is_book_file(path: &Path) -> bool {
    path.extension().and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("foliobook"))
}

pub fn read_media_file(media_dir: &Path, raw_path: &str) -> Result<(Vec<u8>, &'static str), String> {
    let trimmed = raw_path.trim_start_matches('/');
    let safe_name = Path::new(trimmed)
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Invalid media filename".to_string())?;

    let full_path = media_dir.join(safe_name);
    if is_book_file(&full_path) {
        return Err("Unknown note attachment".to_string());
    }
    if !full_path.exists() || !full_path.is_file() {
        return Err(format!("Media file not found: {}", safe_name));
    }

    let bytes = fs::read(&full_path).map_err(|e| format!("Failed to read media file: {}", e))?;
    let ext = full_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    Ok((bytes, content_type_for_ext(ext)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("marginant-media-{name}-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_picture_is_imported_with_its_type() {
        let dir = folder("ok");
        let source = dir.join("Cover.JPEG");
        fs::write(&source, b"jpeg bytes").unwrap();
        let imported = import_image_from_path(&dir.join("media"), source.to_str().unwrap()).unwrap();
        assert!(imported.media_path.ends_with(".jpeg"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn clips_are_served_as_video_but_are_not_note_pictures() {
        assert_eq!(content_type_for_ext("MP4"), "video/mp4");
        assert_eq!(content_type_for_ext("webm"), "video/webm");
        let dir = folder("clip");
        let source = dir.join("walk.mp4");
        fs::write(&source, b"clip").unwrap();
        assert!(import_image_from_path(&dir.join("media"), source.to_str().unwrap()).is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_file_that_is_not_a_picture_is_refused_with_the_supported_types() {
        let dir = folder("pdf");
        let source = dir.join("cover.pdf");
        fs::write(&source, b"%PDF-1.7").unwrap();
        let refused = import_image_from_path(&dir.join("media"), source.to_str().unwrap()).unwrap_err();
        assert!(refused.contains("PNG, JPG"), "{refused}");
        let _ = fs::remove_dir_all(dir);
    }
}
