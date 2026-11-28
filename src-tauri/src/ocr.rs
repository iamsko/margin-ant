use crate::commands::AppContext;
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OcrWord {
    text: String,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
}

#[cfg(any(target_os = "linux", test))]
const TESSERACT_MISSING_MSG: &str =
    "Install tesseract-ocr (e.g. sudo apt install tesseract-ocr) to recognize scanned PDF pages offline on Linux.";

#[cfg(any(target_os = "linux", test))]
pub(crate) fn encode_pgm_gray8(bytes: &[u8], width: u32, height: u32) -> Vec<u8> {
    let header = format!("P5\n{width} {height}\n255\n");
    let mut pgm = Vec::with_capacity(header.len() + bytes.len());
    pgm.extend_from_slice(header.as_bytes());
    pgm.extend_from_slice(bytes);
    pgm
}

#[cfg(any(target_os = "linux", test))]
pub(crate) fn parse_tesseract_tsv(tsv: &str, width: u32, height: u32) -> Vec<OcrWord> {
    if width == 0 || height == 0 {
        return Vec::new();
    }
    let page_w = width as f32;
    let page_h = height as f32;
    let mut words = Vec::new();

    for line in tsv.lines() {
        let mut cols = line.splitn(12, '\t');
        let Some(level_str) = cols.next() else {
            continue;
        };
        if level_str.trim() != "5" {
            continue;
        }
        // Skip page_num, block_num, par_num, line_num, word_num
        if cols.nth(4).is_none() {
            continue;
        }
        let (Some(left_s), Some(top_s), Some(w_s), Some(h_s), Some(_conf_s), Some(raw_text)) = (
            cols.next(),
            cols.next(),
            cols.next(),
            cols.next(),
            cols.next(),
            cols.next(),
        ) else {
            continue;
        };

        let text = raw_text.trim();
        if text.is_empty() {
            continue;
        }
        let (Ok(left), Ok(top), Ok(w), Ok(h)) = (
            left_s.trim().parse::<f32>(),
            top_s.trim().parse::<f32>(),
            w_s.trim().parse::<f32>(),
            h_s.trim().parse::<f32>(),
        ) else {
            continue;
        };
        if w <= 0.0 || h <= 0.0 {
            continue;
        }

        words.push(OcrWord {
            text: text.to_owned(),
            x: (left / page_w).clamp(0.0, 1.0),
            y: (top / page_h).clamp(0.0, 1.0),
            width: (w / page_w).clamp(0.0, 1.0),
            height: (h / page_h).clamp(0.0, 1.0),
        });
    }

    words
}

#[tauri::command]
pub fn get_book_ocr(
    ctx: State<'_, AppContext>,
    book_id: String,
    section: u32,
) -> Result<Option<Vec<OcrWord>>, String> {
    let encoded: Option<String> = ctx
        .db
        .lock_connection()?
        .query_row(
            "SELECT words FROM reading_ocr_pages WHERE book_id=?1 AND section=?2",
            params![book_id, section],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    encoded
        .map(|data| serde_json::from_str(&data))
        .transpose()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn recognize_book_page(
    ctx: State<'_, AppContext>,
    book_id: String,
    section: u32,
    width: u32,
    height: u32,
    grayscale: String,
) -> Result<Vec<OcrWord>, String> {
    if let Some(words) = get_book_ocr(ctx.clone(), book_id.clone(), section)? {
        return Ok(words);
    }
    let pixels = u64::from(width) * u64::from(height);
    if pixels == 0 || pixels > 4_194_304 || grayscale.len() as u64 != pixels.div_ceil(3) * 4 {
        return Err("The scan dimensions do not match a supported page image.".into());
    }
    let words = tauri::async_runtime::spawn_blocking(move || {
        let bytes = STANDARD
            .decode(grayscale)
            .map_err(|_| "The page image could not be decoded.".to_string())?;
        if bytes.len() as u64 != pixels {
            return Err("Incomplete page image.".into());
        }
        recognize(&bytes, width, height)
    })
    .await
    .map_err(|e| e.to_string())??;
    let encoded = serde_json::to_string(&words).map_err(|e| e.to_string())?;
    ctx.db
        .lock_connection()?
        .execute(
            "INSERT OR IGNORE INTO reading_ocr_pages(book_id,section,words) VALUES(?1,?2,?3)",
            params![book_id, section, encoded],
        )
        .map_err(|e| e.to_string())?;
    Ok(words)
}

#[cfg(windows)]
fn recognize(bytes: &[u8], width: u32, height: u32) -> Result<Vec<OcrWord>, String> {
    use windows::{
        Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap},
        Media::Ocr::OcrEngine,
        Storage::Streams::DataWriter,
        Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
    };
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { RoUninitialize() }
        }
    }
    let _apartment = match unsafe { RoInitialize(RO_INIT_MULTITHREADED) } {
        Ok(()) => Some(Apartment),
        Err(error) if error.code().0 as u32 == 0x80010106 => None, // Already in another apartment.
        Err(error) => return Err(error.to_string()),
    };
    let engine = OcrEngine::TryCreateFromUserProfileLanguages().map_err(|_| {
        "Windows text recognition needs an OCR language installed in Windows Settings.".to_string()
    })?;
    let recognize = || -> windows::core::Result<Vec<OcrWord>> {
        let writer = DataWriter::new()?;
        writer.WriteBytes(bytes)?;
        let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
            &writer.DetachBuffer()?,
            BitmapPixelFormat::Gray8,
            width as i32,
            height as i32,
        )?;
        let result = engine.RecognizeAsync(&bitmap)?.join()?;
        let mut words = Vec::new();
        for line in result.Lines()? {
            for word in line.Words()? {
                let rect = word.BoundingRect()?;
                let text = word.Text()?.to_string();
                if !text.trim().is_empty() {
                    words.push(OcrWord {
                        text,
                        x: rect.X / width as f32,
                        y: rect.Y / height as f32,
                        width: rect.Width / width as f32,
                        height: rect.Height / height as f32,
                    });
                }
            }
        }
        Ok(words)
    };
    recognize().map_err(|e| format!("Windows could not recognize the page: {e}"))
}

#[cfg(target_os = "linux")]
fn find_tesseract_binary() -> Option<std::path::PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};

    let is_exec = |p: &Path| {
        p.is_file()
            && std::fs::metadata(p)
                .map(|m| (m.permissions().mode() & 0o111) != 0)
                .unwrap_or(false)
    };

    if let Some(path_os) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_os) {
            let candidate = dir.join("tesseract");
            if is_exec(&candidate) {
                return Some(candidate);
            }
        }
    }
    for fallback in ["/usr/bin/tesseract", "/usr/local/bin/tesseract"] {
        let candidate = PathBuf::from(fallback);
        if is_exec(&candidate) {
            return Some(candidate);
        }
    }
    None
}

#[cfg(target_os = "linux")]
fn recognize(bytes: &[u8], width: u32, height: u32) -> Result<Vec<OcrWord>, String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let tesseract_bin = find_tesseract_binary().ok_or_else(|| TESSERACT_MISSING_MSG.to_string())?;
    let pgm = encode_pgm_gray8(bytes, width, height);

    let mut child = Command::new(&tesseract_bin)
        .args(["stdin", "stdout", "-l", "eng", "--psm", "6", "tsv"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                TESSERACT_MISSING_MSG.to_string()
            } else {
                format!("Could not start tesseract-ocr: {e}")
            }
        })?;

    let output = std::thread::scope(|s| {
        if let Some(mut stdin) = child.stdin.take() {
            s.spawn(move || {
                let _ = stdin.write_all(&pgm);
                let _ = stdin.flush();
            });
        }
        child.wait_with_output()
    })
    .map_err(|e| format!("Could not run tesseract-ocr: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        if stderr.to_ascii_lowercase().contains("traineddata") {
            return Err(
                "Install English OCR language data (e.g. sudo apt install tesseract-ocr-eng) to recognize scanned PDF pages."
                    .into(),
            );
        }
        return Err("Tesseract could not recognize text on this scanned page.".into());
    }

    let tsv = String::from_utf8_lossy(&output.stdout);
    Ok(parse_tesseract_tsv(&tsv, width, height))
}

#[cfg(not(any(windows, target_os = "linux")))]
fn recognize(_: &[u8], _: u32, _: u32) -> Result<Vec<OcrWord>, String> {
    Err("Offline text recognition is available on Windows and Linux.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pgm_encoder_and_tesseract_tsv_parser_normalize_level5_words() {
        let pixels = [0u8, 128, 255, 64, 32, 16];
        let pgm = encode_pgm_gray8(&pixels, 3, 2);
        assert!(pgm.starts_with(b"P5\n3 2\n255\n"));
        assert_eq!(&pgm[pgm.len() - pixels.len()..], &pixels);

        let sample_tsv = "\
level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext
1\t1\t0\t0\t0\t0\t0\t0\t1000\t2000\t-1\t
4\t1\t1\t1\t1\t0\t100\t200\t400\t40\t-1\t
5\t1\t1\t1\t1\t1\t100\t200\t150\t40\t96.12\tChapter
5\t1\t1\t1\t1\t2\t270\t200\t80\t40\t94.50\tOne
5\t1\t1\t1\t1\t3\t360\t200\t20\t40\t0.00\t   
";
        let words = parse_tesseract_tsv(sample_tsv, 1000, 2000);
        assert_eq!(
            words,
            vec![
                OcrWord {
                    text: "Chapter".into(),
                    x: 0.1,
                    y: 0.1,
                    width: 0.15,
                    height: 0.02,
                },
                OcrWord {
                    text: "One".into(),
                    x: 0.27,
                    y: 0.1,
                    width: 0.08,
                    height: 0.02,
                },
            ]
        );
        assert!(TESSERACT_MISSING_MSG.contains("sudo apt install tesseract-ocr"));
    }
}
