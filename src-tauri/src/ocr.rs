use crate::commands::AppContext;
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Serialize, Deserialize)]
pub struct OcrWord {
    text: String,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
}

#[tauri::command]
pub fn get_book_ocr(ctx: State<'_, AppContext>, book_id: String, section: u32) -> Result<Option<Vec<OcrWord>>, String> {
    let encoded: Option<String> = ctx.db.lock_connection()?.query_row(
        "SELECT words FROM reading_ocr_pages WHERE book_id=?1 AND section=?2",
        params![book_id, section], |row| row.get(0),
    ).optional().map_err(|e| e.to_string())?;
    encoded.map(|data| serde_json::from_str(&data)).transpose().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn recognize_book_page(ctx: State<'_, AppContext>, book_id: String, section: u32, width: u32, height: u32, grayscale: String) -> Result<Vec<OcrWord>, String> {
    if let Some(words) = get_book_ocr(ctx.clone(), book_id.clone(), section)? {
        return Ok(words);
    }
    let pixels = u64::from(width) * u64::from(height);
    if pixels == 0 || pixels > 4_194_304 || grayscale.len() as u64 != pixels.div_ceil(3) * 4 {
        return Err("The scan dimensions do not match a supported page image.".into());
    }
    let words = tauri::async_runtime::spawn_blocking(move || {
        let bytes = STANDARD.decode(grayscale).map_err(|_| "The page image could not be decoded.".to_string())?;
        if bytes.len() as u64 != pixels { return Err("Incomplete page image.".into()); }
        recognize(&bytes, width, height)
    }).await.map_err(|e| e.to_string())??;
    let encoded = serde_json::to_string(&words).map_err(|e| e.to_string())?;
    ctx.db.lock_connection()?.execute(
        "INSERT OR IGNORE INTO reading_ocr_pages(book_id,section,words) VALUES(?1,?2,?3)",
        params![book_id, section, encoded],
    ).map_err(|e| e.to_string())?;
    Ok(words)
}

#[cfg(windows)]
fn recognize(bytes: &[u8], width: u32, height: u32) -> Result<Vec<OcrWord>, String> {
    use windows::{Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap}, Media::Ocr::OcrEngine,
        Storage::Streams::DataWriter, Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED}};
    struct Apartment;
    impl Drop for Apartment { fn drop(&mut self) { unsafe { RoUninitialize() } } }
    let _apartment = match unsafe { RoInitialize(RO_INIT_MULTITHREADED) } {
        Ok(()) => Some(Apartment),
        Err(error) if error.code().0 as u32 == 0x80010106 => None, // Already in another apartment.
        Err(error) => return Err(error.to_string()),
    };
    let engine = OcrEngine::TryCreateFromUserProfileLanguages()
        .map_err(|_| "Windows text recognition needs an OCR language installed in Windows Settings.".to_string())?;
    let recognize = || -> windows::core::Result<Vec<OcrWord>> {
        let writer = DataWriter::new()?;
        writer.WriteBytes(bytes)?;
        let bitmap = SoftwareBitmap::CreateCopyFromBuffer(&writer.DetachBuffer()?, BitmapPixelFormat::Gray8, width as i32, height as i32)?;
        let result = engine.RecognizeAsync(&bitmap)?.join()?;
        let mut words = Vec::new();
        for line in result.Lines()? {
            for word in line.Words()? {
                let rect = word.BoundingRect()?;
                let text = word.Text()?.to_string();
                if !text.trim().is_empty() {
                    words.push(OcrWord { text, x: rect.X / width as f32, y: rect.Y / height as f32,
                        width: rect.Width / width as f32, height: rect.Height / height as f32 });
                }
            }
        }
        Ok(words)
    };
    recognize().map_err(|e| format!("Windows could not recognize the page: {e}"))
}

#[cfg(not(windows))]
fn recognize(_: &[u8], _: u32, _: u32) -> Result<Vec<OcrWord>, String> {
    Err("Offline text recognition is available on Windows.".into())
}
