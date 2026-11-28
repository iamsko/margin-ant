use crate::{commands::AppContext, db::Database};
use chrono::Utc;
use rusqlite::{params, types::Type, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use tauri::http::{Method, Request, Response, StatusCode};
use tauri::{Manager, State};
use uuid::Uuid;

const MAX_BOOK_BYTES: u64 = 128 * 1024 * 1024;
const MAX_ARCHIVE_EXPANDED: u64 = 512 * 1024 * 1024;
const MAX_LOCATION_BYTES: usize = 64 * 1024;
const MAX_MARK_LABEL_BYTES: usize = 4096;
const BOOK_COLUMNS: &str = "id,title,author,description,rating,format,file_name,size_bytes,position,progress,created_at,updated_at,last_opened_at";

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Book {
    id: String,
    title: String,
    author: String,
    description: String,
    rating: i64,
    format: String,
    file_name: String,
    size_bytes: i64,
    position: Option<Value>,
    progress: f64,
    created_at: String,
    updated_at: String,
    last_opened_at: Option<String>,
}

#[derive(Deserialize, Default)]
pub struct BookChanges {
    title: Option<String>,
    author: Option<String>,
    description: Option<String>,
    rating: Option<i64>,
}

#[derive(Deserialize, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BookMark {
    id: String,
    kind: String,
    location: Value,
    #[serde(default)]
    label: String,
    #[serde(default)]
    quote: String,
    #[serde(default)]
    color: String,
    #[serde(default)]
    created_at: String,
}

pub(crate) fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS reading_books (
           id TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT NOT NULL DEFAULT '',
           description TEXT NOT NULL DEFAULT '', rating INTEGER NOT NULL DEFAULT 0 CHECK(rating BETWEEN 0 AND 5),
           format TEXT NOT NULL, file_name TEXT NOT NULL, size_bytes INTEGER NOT NULL,
           position TEXT, progress REAL NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 1),
           created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_opened_at TEXT
         );
         CREATE TABLE IF NOT EXISTS reading_imports (id TEXT PRIMARY KEY);
         CREATE TABLE IF NOT EXISTS reading_ocr_pages (
           book_id TEXT NOT NULL REFERENCES reading_books(id) ON DELETE CASCADE,
           section INTEGER NOT NULL, words TEXT NOT NULL, PRIMARY KEY(book_id,section)
         );
         CREATE TABLE IF NOT EXISTS reading_marks (
           book_id TEXT NOT NULL REFERENCES reading_books(id) ON DELETE CASCADE,
           id TEXT NOT NULL, kind TEXT NOT NULL, location TEXT NOT NULL, label TEXT NOT NULL,
           quote TEXT NOT NULL, color TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(book_id,id)
         );"
    ).map_err(|e| e.to_string())
}

fn from_json(value: String, column: usize) -> rusqlite::Result<Value> {
    serde_json::from_str(&value)
        .map_err(|err| rusqlite::Error::FromSqlConversionFailure(column, Type::Text, Box::new(err)))
}

fn book_row(row: &Row<'_>) -> rusqlite::Result<Book> {
    let position: Option<String> = row.get(8)?;
    Ok(Book {
        id: row.get(0)?,
        title: row.get(1)?,
        author: row.get(2)?,
        description: row.get(3)?,
        rating: row.get(4)?,
        format: row.get(5)?,
        file_name: row.get(6)?,
        size_bytes: row.get(7)?,
        position: position.map(|value| from_json(value, 8)).transpose()?,
        progress: row.get(9)?,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
        last_opened_at: row.get(12)?,
    })
}

fn get_book(conn: &Connection, id: &str) -> Result<Book, String> {
    conn.query_row(
        &format!("SELECT {BOOK_COLUMNS} FROM reading_books WHERE id=?1"),
        [id],
        book_row,
    )
    .optional()
    .map_err(|e| e.to_string())?
    .ok_or_else(|| "Book no longer exists".into())
}

fn all_books(db: &Database) -> Result<Vec<Book>, String> {
    let conn = db.lock_connection()?;
    let mut query = conn.prepare(&format!(
        "SELECT {BOOK_COLUMNS} FROM reading_books ORDER BY coalesce(last_opened_at,created_at) DESC, id"
    )).map_err(|e| e.to_string())?;
    let rows = query.query_map([], book_row).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

fn book_format(path: &Path) -> Result<&'static str, String> {
    let extension = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match extension.as_str() {
        "pdf" => Ok("pdf"),
        "epub" => Ok("epub"),
        "docx" => Ok("docx"),
        "txt" => Ok("txt"),
        "md" | "markdown" => Ok("md"),
        "html" | "htm" => Ok("html"),
        _ => Err("Choose a PDF, EPUB, DOCX, plain text, Markdown or HTML file".into()),
    }
}

fn validate_file(file: &mut File, format: &str) -> Result<(), String> {
    file.rewind().map_err(|e| e.to_string())?;
    match format {
        "pdf" => {
            let mut prefix = Vec::new();
            file.take(1024)
                .read_to_end(&mut prefix)
                .map_err(|e| e.to_string())?;
            if !prefix.windows(5).any(|bytes| bytes == b"%PDF-") {
                return Err("The file does not contain a PDF header".into());
            }
        }
        "epub" | "docx" => {
            let mut zip = zip::ZipArchive::new(file)
                .map_err(|_| "This document is not a readable ZIP archive")?;
            if zip.len() > 16_384 {
                return Err("Document archive contains too many entries".into());
            }
            let mut total = 0_u64;
            for i in 0..zip.len() {
                let entry = zip.by_index_raw(i).map_err(|e| e.to_string())?;
                total = total
                    .checked_add(entry.size())
                    .ok_or("Document archive size is invalid")?;
                if total > MAX_ARCHIVE_EXPANDED || entry.enclosed_name().is_none() {
                    return Err(
                        "Document archive contains an invalid entry or exceeds the expanded size limit".into(),
                    );
                }
            }
            if format == "docx" {
                for name in ["[Content_Types].xml", "word/document.xml"] {
                    let entry = zip
                        .by_name(name)
                        .map_err(|_| format!("DOCX is missing {name}"))?;
                    if !entry.is_file() || entry.size() == 0 {
                        return Err(format!("DOCX has an invalid {name} part"));
                    }
                }
                return Ok(());
            }
            let mut mime = Vec::new();
            zip.by_name("mimetype")
                .map_err(|_| "EPUB is missing its mimetype")?
                .take(64)
                .read_to_end(&mut mime)
                .map_err(|e| e.to_string())?;
            if mime.as_slice() != b"application/epub+zip"
                || zip.by_name("META-INF/container.xml").is_err()
            {
                return Err("File is missing the required EPUB container".into());
            }
        }
        _ => {
            let mut text = Vec::new();
            file.take(MAX_BOOK_BYTES + 1)
                .read_to_end(&mut text)
                .map_err(|e| e.to_string())?;
            let valid = if text.starts_with(&[0xff, 0xfe]) || text.starts_with(&[0xfe, 0xff]) {
                let little_endian = text[0] == 0xff;
                let words = text[2..].chunks_exact(2).map(|pair| {
                    let bytes = [pair[0], pair[1]];
                    if little_endian {
                        u16::from_le_bytes(bytes)
                    } else {
                        u16::from_be_bytes(bytes)
                    }
                });
                text.len() % 2 == 0
                    && char::decode_utf16(words).all(|ch| matches!(ch, Ok(value) if value != '\0'))
            } else {
                std::str::from_utf8(&text).is_ok() && !text.contains(&0)
            };
            if !valid {
                return Err(
                    "Choose a UTF-8 text document or a UTF-16 document with a byte-order mark"
                        .into(),
                );
            }
        }
    }
    Ok(())
}

fn book_filename(id: &str) -> Result<String, String> {
    let uuid = Uuid::parse_str(id).map_err(|_| "Invalid book identifier")?;
    if uuid.to_string() != id {
        return Err("Invalid book identifier".into());
    }
    Ok(format!("{id}.foliobook"))
}

pub(crate) fn book_path(media: &Path, id: &str) -> Result<PathBuf, String> {
    let filename = book_filename(id)?;
    let canonical = media
        .parent()
        .ok_or("Missing app data directory")?
        .join(&filename);
    if canonical.try_exists().map_err(|e| e.to_string())? {
        return Ok(canonical);
    }
    let legacy = media.join(filename);
    match legacy.try_exists() {
        Ok(true) => Ok(legacy),
        Ok(false) => Ok(canonical),
        Err(e) if e.kind() == io::ErrorKind::NotADirectory => Ok(canonical),
        Err(e) => Err(e.to_string()),
    }
}

/// Removes a partially copied or published file if the following operation fails.
struct PendingFile(Option<PathBuf>);
impl Drop for PendingFile {
    fn drop(&mut self) {
        if let Some(path) = self.0.take() {
            let _ = fs::remove_file(path);
        }
    }
}

fn copy_book(db: &Database, media: &Path, source: &Path) -> Result<Book, String> {
    let format = book_format(source)?;
    let input = File::open(source).map_err(|e| format!("Cannot open the selected book: {e}"))?;
    let metadata = input.metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_BOOK_BYTES {
        return Err("Choose a nonempty file of 128 MiB or less".into());
    }
    let id = Uuid::new_v4().to_string();
    let directory = media.parent().ok_or("Missing app data directory")?;
    let destination = directory.join(book_filename(&id)?);
    // Serialize with this vault's backups, restores, and readers. The UUID enters
    // the shelf only after its immutable file is complete and synced to disk.
    let mut conn = db.lock_connection()?;
    let mut pending = PendingFile(None);
    let mut options = OpenOptions::new();
    options.read(true).write(true).create_new(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(0);
    }
    let output = options.open(&destination).map_err(|e| {
        format!(
            "Could not create a book in the Folio data folder ({}): {e}",
            directory.display()
        )
    })?;
    pending.0 = Some(destination.clone());
    // Commit our claim before writing any content. On restart it identifies the
    // exact files to clean, without sweeping unrelated or previously imported files.
    conn.execute("INSERT INTO reading_imports (id) VALUES (?1)", [&id])
        .map_err(|e| e.to_string())?;
    let result = write_book(&mut conn, input, output, source, format, &id);
    if result.is_ok() {
        pending.0 = None;
    } else {
        drop(pending);
        if matches!(destination.try_exists(), Ok(false)) {
            let _ = conn.execute("DELETE FROM reading_imports WHERE id=?1", [&id]);
        }
    }
    result
}

fn write_book(
    conn: &mut Connection,
    mut input: File,
    mut output: File,
    source: &Path,
    format: &str,
    id: &str,
) -> Result<Book, String> {
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    if tx
        .execute("DELETE FROM reading_imports WHERE id=?1", [id])
        .map_err(|e| e.to_string())?
        == 0
    {
        return Err("The import was interrupted before copying. Please try again.".into());
    }
    let size = io::copy(&mut (&mut input).take(MAX_BOOK_BYTES + 1), &mut output)
        .map_err(|e| format!("Book import failed: {e}"))?;
    if size == 0 || size > MAX_BOOK_BYTES {
        return Err("Book is empty or larger than 128 MiB".into());
    }
    output
        .flush()
        .map_err(|e| format!("Could not finish writing the book: {e}"))?;
    validate_file(&mut output, format)?;
    let (epub_title, epub_author) = if format == "epub" {
        crate::epub_metadata::details(&mut output)
    } else {
        (None, None)
    };
    output
        .sync_all()
        .map_err(|e| format!("Could not save the complete book to disk: {e}"))?;
    drop(output);
    let title = source
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .trim()
        .to_owned();
    let filename_title = if title.is_empty() {
        "Untitled".to_owned()
    } else {
        title
    };
    let title = epub_title.unwrap_or(filename_title);
    let author = epub_author.unwrap_or_default();
    let file_name = source.file_name().unwrap_or_default().to_string_lossy();
    let now = Utc::now().to_rfc3339();

    tx.execute(
        "INSERT INTO reading_books (id,title,format,file_name,size_bytes,created_at,updated_at,author)
         VALUES (?1,?2,?3,?4,?5,?6,?6,?7)",
        params![id, title, format, file_name, size, now, author],
    )
    .map_err(|e| e.to_string())?;
    let book = get_book(&tx, id)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(book)
}

fn change_metadata(db: &Database, id: &str, changes: BookChanges) -> Result<Book, String> {
    let title = changes.title.as_deref().map(str::trim);
    if title.is_some_and(|s| s.is_empty() || s.len() > 2048)
        || changes.author.as_ref().is_some_and(|s| s.len() > 4096)
        || changes
            .description
            .as_ref()
            .is_some_and(|s| s.len() > 65536)
        || changes.rating.is_some_and(|r| !(0..=5).contains(&r))
    {
        return Err("Enter a title, a rating from 0 to 5, and a description under 64 KiB".into());
    }
    let conn = db.lock_connection()?;
    conn.execute(
        "UPDATE reading_books SET title=coalesce(?2,title), author=coalesce(?3,author),
         description=coalesce(?4,description),rating=coalesce(?5,rating),updated_at=?6 WHERE id=?1",
        params![
            id,
            title,
            changes.author,
            changes.description,
            changes.rating,
            Utc::now().to_rfc3339()
        ],
    )
    .map_err(|e| e.to_string())?;
    get_book(&conn, id)
}

fn location_json(location: &Value) -> Result<String, String> {
    let serialized = location.to_string();
    if serialized.len() > MAX_LOCATION_BYTES {
        return Err("Reading location is too large".into());
    }
    Ok(serialized)
}

fn store_progress(
    db: &Database,
    id: &str,
    position: Option<Value>,
    progress: f64,
) -> Result<(), String> {
    if !(0.0..=1.0).contains(&progress) {
        return Err("Progress must be between 0 and 1".into());
    }
    let position = position.as_ref().map(location_json).transpose()?;
    let changed = db
        .lock_connection()?
        .execute(
            "UPDATE reading_books SET position=?2,progress=?3,last_opened_at=?4 WHERE id=?1",
            params![id, position, progress, Utc::now().to_rfc3339()],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err("Book no longer exists".into());
    }
    Ok(())
}

fn read_marks(db: &Database, book_id: &str) -> Result<Vec<BookMark>, String> {
    let conn = db.lock_connection()?;
    let mut stmt=conn.prepare(
        "SELECT id,kind,location,label,quote,color,created_at FROM reading_marks WHERE book_id=?1 ORDER BY created_at,id"
    ).map_err(|e|e.to_string())?;
    let rows = stmt
        .query_map([book_id], |r| {
            Ok(BookMark {
                id: r.get(0)?,
                kind: r.get(1)?,
                location: from_json(r.get(2)?, 2)?,
                label: r.get(3)?,
                quote: r.get(4)?,
                color: r.get(5)?,
                created_at: r.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

fn put_mark(db: &Database, book_id: &str, mut mark: BookMark) -> Result<BookMark, String> {
    if !matches!(mark.kind.as_str(), "bookmark" | "highlight")
        || mark.id.is_empty()
        || mark.id.len() > 160
        || mark.location.is_null()
        || mark.quote.len() > 65536
        || mark.color.len() > 64
    {
        return Err("Invalid reading mark".into());
    }
    // Section labels come from the document. A long heading only affects the
    // list preview; preserve the selection, quote and navigation coordinates.
    if mark.label.len() > MAX_MARK_LABEL_BYTES {
        let mut end = MAX_MARK_LABEL_BYTES - '…'.len_utf8();
        while !mark.label.is_char_boundary(end) {
            end -= 1;
        }
        mark.label.truncate(end);
        mark.label.push('…');
    }
    let location = location_json(&mark.location)?;
    let conn = db.lock_connection()?;
    let created_at = if chrono::DateTime::parse_from_rfc3339(&mark.created_at).is_ok() {
        mark.created_at.clone()
    } else {
        Utc::now().to_rfc3339()
    };
    mark.created_at=conn.query_row(
        "INSERT INTO reading_marks (book_id,id,kind,location,label,quote,color,created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT(book_id,id) DO UPDATE SET
         kind=excluded.kind,location=excluded.location,label=excluded.label,quote=excluded.quote,color=excluded.color
         RETURNING created_at",params![book_id,mark.id,mark.kind,location,mark.label,mark.quote,mark.color,created_at],
        |row|row.get(0)
    ).map_err(|e|format!("Could not save the reading mark: {e}"))?;
    Ok(mark)
}

fn remove_book(db: &Database, media: &Path, id: &str) -> Result<(), String> {
    let filename = book_filename(id)?;
    let root = media.parent().ok_or("Missing app data directory")?;
    let mut conn = db.lock_connection()?;
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    if tx
        .execute("DELETE FROM reading_books WHERE id=?1", [id])
        .map_err(|e| e.to_string())?
        == 0
    {
        return Ok(());
    }
    // A restored vault can contain both layouts. Each location has a distinct
    // recovery name so a failed removal can restore the exact original files.
    let mut moved: Vec<(PathBuf, PathBuf)> = Vec::new();
    let result = (|| {
        for (original, pending) in [
            (
                root.join(&filename),
                root.join(format!("{id}.foliorootremoved")),
            ),
            (
                media.join(&filename),
                root.join(format!("{id}.folioremoved")),
            ),
        ] {
            match fs::rename(&original, &pending) {
                Ok(()) => moved.push((original, pending)),
                Err(e)
                    if matches!(
                        e.kind(),
                        io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
                    ) => {}
                Err(e) => return Err(format!("Cannot remove the local book copy: {e}")),
            }
        }
        tx.commit().map_err(|e| e.to_string())
    })();
    for (original, pending) in moved {
        if result.is_ok() {
            let _ = fs::remove_file(pending);
        } else {
            let _ = fs::rename(pending, original);
        }
    }
    result
}

pub(crate) fn recover_removals(db: &Database, media: &Path) -> Result<(), String> {
    let parent = media.parent().ok_or("Missing app data directory")?;
    let mut conn = db.lock_connection()?;
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    {
        let mut stmt = tx.prepare(
            "SELECT i.id FROM reading_imports i LEFT JOIN reading_books b ON b.id=i.id WHERE b.id IS NULL"
        ).map_err(|e|e.to_string())?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        let interrupted = rows
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        for id in interrupted {
            let filename = book_filename(&id)?;
            match fs::remove_file(parent.join(filename)) {
                Ok(()) => {}
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(_) => continue, // A busy file remains recorded for the next launch.
            }
            tx.execute("DELETE FROM reading_imports WHERE id=?1", [id])
                .map_err(|e| e.to_string())?;
        }
    }
    for entry in fs::read_dir(parent).map_err(|e| e.to_string())? {
        let path = entry.map_err(|e| e.to_string())?.path();
        let original_dir = match path.extension().and_then(|v| v.to_str()) {
            Some("folioremoved") => media,
            Some("foliorootremoved") => parent,
            _ => continue,
        };
        let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let Ok(filename) = book_filename(id) else {
            continue;
        };
        let destination = original_dir.join(filename);
        let exists: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM reading_books WHERE id=?1)",
                [id],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        if exists && !destination.is_file() {
            fs::rename(path, destination).map_err(|e| e.to_string())?;
        } else {
            fs::remove_file(path).map_err(|e| e.to_string())?;
        }
    }
    tx.commit().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_books(ctx: State<'_, AppContext>) -> Result<Vec<Book>, String> {
    all_books(&ctx.db)
}
#[tauri::command]
pub async fn import_book(app: tauri::AppHandle, source_path: String) -> Result<Book, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let ctx = app.state::<AppContext>();
        copy_book(&ctx.db, &ctx.media_dir, Path::new(&source_path))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn update_book(
    ctx: State<'_, AppContext>,
    id: String,
    changes: BookChanges,
) -> Result<Book, String> {
    change_metadata(&ctx.db, &id, changes)
}
#[tauri::command]
pub fn save_book_progress(
    ctx: State<'_, AppContext>,
    id: String,
    position: Option<Value>,
    progress: f64,
) -> Result<(), String> {
    store_progress(&ctx.db, &id, position, progress)
}
#[tauri::command]
pub fn list_book_marks(
    ctx: State<'_, AppContext>,
    book_id: String,
) -> Result<Vec<BookMark>, String> {
    read_marks(&ctx.db, &book_id)
}
#[tauri::command]
pub fn save_book_mark(
    ctx: State<'_, AppContext>,
    book_id: String,
    mark: BookMark,
) -> Result<BookMark, String> {
    put_mark(&ctx.db, &book_id, mark)
}
#[tauri::command]
pub fn delete_book_mark(
    ctx: State<'_, AppContext>,
    book_id: String,
    id: String,
) -> Result<(), String> {
    remove_mark(&ctx.db, &book_id, &id)
}

fn remove_mark(db: &Database, book_id: &str, id: &str) -> Result<(), String> {
    db.lock_connection()?
        .execute(
            "DELETE FROM reading_marks WHERE book_id=?1 AND id=?2",
            params![book_id, id],
        )
        .map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
pub fn delete_book(ctx: State<'_, AppContext>, id: String) -> Result<(), String> {
    remove_book(&ctx.db, &ctx.media_dir, &id)
}

fn open_copy(db: &Database, media: &Path, id: &str) -> Result<(File, u64), String> {
    let conn = db.lock_connection()?;
    let size: u64 = conn
        .query_row(
            "SELECT size_bytes FROM reading_books WHERE id=?1",
            [id],
            |r| r.get(0),
        )
        .map_err(|_| "Book unavailable")?;
    let file = File::open(book_path(media, id)?).map_err(|_| "Book copy unavailable")?;
    if size == 0
        || size > MAX_BOOK_BYTES
        || file.metadata().map_err(|e| e.to_string())?.len() != size
    {
        return Err("Invalid book copy".into());
    }
    Ok((file, size))
}

/// Returns inclusive offsets for a single HTTP range on a nonempty file.
fn byte_range(header: &str, size: u64) -> Option<(u64, u64)> {
    let (start, end) = header.strip_prefix("bytes=")?.split_once('-')?;
    if start.is_empty() {
        let trailing = end.parse::<u64>().ok()?;
        return (trailing > 0).then(|| (size.saturating_sub(trailing), size - 1));
    }
    let start = start.parse::<u64>().ok()?;
    let end = if end.is_empty() {
        size - 1
    } else {
        end.parse::<u64>().ok()?.min(size - 1)
    };
    (start <= end).then_some((start, end))
}

pub(crate) fn book_response(
    db: &Database,
    media: &Path,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let mut response = Response::builder()
        .header("Content-Security-Policy", "default-src 'none'; sandbox")
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        .header("Vary", "Origin");
    if let Some(origin) = request.headers().get("origin") {
        let native = matches!(
            origin.to_str().unwrap_or(""),
            "http://tauri.localhost" | "https://tauri.localhost" | "tauri://localhost"
        );
        let dev = cfg!(debug_assertions)
            && matches!(
                origin.to_str().unwrap_or(""),
                "http://localhost:1420" | "http://127.0.0.1:1420"
            );
        if !(native || dev) {
            return response
                .status(StatusCode::FORBIDDEN)
                .body(Vec::new())
                .unwrap();
        }
        response = response
            .header("Access-Control-Allow-Origin", origin.clone())
            .header(
                "Access-Control-Expose-Headers",
                "Accept-Ranges, Content-Range, Content-Length",
            );
    }
    if request.method() == Method::OPTIONS {
        return response
            .status(StatusCode::NO_CONTENT)
            .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
            .header("Access-Control-Allow-Headers", "Range")
            .body(Vec::new())
            .unwrap();
    }
    if request.method() != Method::GET && request.method() != Method::HEAD {
        return response
            .status(StatusCode::METHOD_NOT_ALLOWED)
            .body(Vec::new())
            .unwrap();
    }
    let id = request.uri().path().strip_prefix('/').unwrap_or("");
    let Ok((mut file, size)) = open_copy(db, media, id) else {
        return response
            .status(StatusCode::NOT_FOUND)
            .body(Vec::new())
            .unwrap();
    };
    if request.uri().query() == Some("cover=1") {
        return match crate::epub_metadata::cover(&mut file) {
            Some((mime, bytes)) => response
                .header("Content-Type", mime)
                .header("Content-Length", bytes.len())
                .body(if request.method() == Method::HEAD {
                    Vec::new()
                } else {
                    bytes
                })
                .unwrap(),
            None => response
                .status(StatusCode::NOT_FOUND)
                .body(Vec::new())
                .unwrap(),
        };
    }
    response = response
        .header("Content-Type", "application/octet-stream")
        .header("Content-Disposition", "attachment")
        .header("Accept-Ranges", "bytes");
    let (start, length) = match request.headers().get("range") {
        Some(range) => match range.to_str().ok().and_then(|s| byte_range(s, size)) {
            Some((from, to)) => {
                response = response
                    .status(StatusCode::PARTIAL_CONTENT)
                    .header("Content-Range", format!("bytes {from}-{to}/{size}"));
                (from, to - from + 1)
            }
            None => {
                return response
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header("Content-Range", format!("bytes */{size}"))
                    .body(Vec::new())
                    .unwrap()
            }
        },
        None => (0, size),
    };
    let mut bytes = Vec::new();
    if request.method() == Method::GET {
        let read = file
            .seek(SeekFrom::Start(start))
            .and_then(|_| file.take(length).read_to_end(&mut bytes));
        if read.ok() != Some(length as usize) {
            return response
                .status(StatusCode::INTERNAL_SERVER_ERROR)
                .body(Vec::new())
                .unwrap();
        }
    }
    response
        .header("Content-Length", length)
        .body(bytes)
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault;

    struct Fixture {
        root: PathBuf,
        media: PathBuf,
        db: Database,
    }
    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("folio-reader-{}", Uuid::new_v4()));
            let media = root.join("media");
            fs::create_dir_all(&media).unwrap();
            let db = Database::open(&root.join("folio_notes.db")).unwrap();
            Self { root, media, db }
        }
        fn source(&self, name: &str, bytes: &[u8]) -> PathBuf {
            let path = self.root.join(name);
            fs::write(&path, bytes).unwrap();
            path
        }
        fn book(&self, name: &str, bytes: &[u8]) -> Book {
            copy_book(&self.db, &self.media, &self.source(name, bytes)).unwrap()
        }
        fn response(&self, id: &str, range: Option<&str>) -> Response<Vec<u8>> {
            let mut req = Request::get(format!("http://folio-book.localhost/{id}"))
                .header("Origin", "http://tauri.localhost");
            if let Some(header) = range {
                req = req.header("Range", header);
            }
            book_response(&self.db, &self.media, req.body(Vec::new()).unwrap())
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            // Release SQLite handles before cleanup on Windows.
            let previous = std::mem::replace(&mut self.db, Database::open_in_memory().unwrap());
            drop(previous);
            let _ = fs::remove_dir_all(&self.root);
        }
    }
    fn mark(id: &str, kind: &str) -> BookMark {
        BookMark {
            id: id.into(),
            kind: kind.into(),
            location: serde_json::json!({"page":2}),
            label: "Chapter".into(),
            quote: "Quote".into(),
            color: "ochre".into(),
            created_at: String::new(),
        }
    }
    #[test]
    fn import_and_serve_only_valid_copies_with_ranges() {
        let f = Fixture::new();
        let data = b"%PDF-1.7\nContent\n";
        let book = f.book("Atlas.PDF", data);
        fs::remove_file(f.root.join("Atlas.PDF")).unwrap();
        assert_eq!(book.format, "pdf");
        assert_eq!(book.title, "Atlas");
        let full = f.response(&book.id, None);
        assert_eq!(full.status(), 200);
        assert_eq!(full.body(), data);
        assert_eq!(
            full.headers()["Access-Control-Allow-Origin"],
            "http://tauri.localhost"
        );
        let partial = f.response(&book.id, Some("bytes=1-3"));
        assert_eq!(partial.status(), 206);
        assert_eq!(partial.body(), b"PDF");
        assert_eq!(f.response(&book.id, Some("bytes=1000-")).status(), 416);
        assert_eq!(f.response("../../folio_notes.db", None).status(), 404);
        let foreign = Request::get(format!("http://folio-book.localhost/{}", book.id))
            .header("Origin", "https://another-origin.invalid")
            .body(vec![])
            .unwrap();
        assert_eq!(book_response(&f.db, &f.media, foreign).status(), 403);
        assert_eq!(f.book("Notes.markdown", b"# Header").format, "md");
        assert_eq!(f.book("archive.HTM", b"<p>Hi</p>").format, "html");
        let original = f.source("Memo.txt", b"keep original");
        let txt = copy_book(&f.db, &f.media, &original).unwrap();
        remove_book(&f.db, &f.media, &txt.id).unwrap();
        assert!(original.exists());
        assert_eq!(f.response(&txt.id, None).status(), 404);

        for (name, bytes) in [
            ("wrong.pdf", &b"broken"[..]),
            ("bad.epub", b"bad"),
            ("empty.txt", b""),
            ("binary.md", b"broken\0"),
            ("script.exe", b"MZ"),
        ] {
            assert!(copy_book(&f.db, &f.media, &f.source(name, bytes)).is_err());
        }
        let huge = f.source("oversized.txt", b"");
        File::options()
            .write(true)
            .open(&huge)
            .unwrap()
            .set_len(MAX_BOOK_BYTES + 1)
            .unwrap();
        assert!(copy_book(&f.db, &f.media, &huge).is_err());
        assert_eq!(all_books(&f.db).unwrap().len(), 3);
        assert_eq!(
            fs::read_dir(&f.root)
                .unwrap()
                .flatten()
                .filter(|entry| entry.path().extension().is_some_and(|v| v == "foliobook"))
                .count(),
            3
        );
        assert!(!fs::read_dir(&f.root)
            .unwrap()
            .flatten()
            .any(|e| e.path().extension().is_some_and(|v| v == "folioimport")));
    }

    #[test]
    fn epub_identification_requires_container_and_mimetype() {
        let f = Fixture::new();
        let path = f.root.join("book.epub");
        let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
        for (name, value) in [
            ("mimetype", "application/epub+zip"),
            ("META-INF/container.xml", "<container/>"),
        ] {
            zip.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(value.as_bytes()).unwrap();
        }
        drop(zip.finish().unwrap());
        assert_eq!(copy_book(&f.db, &f.media, &path).unwrap().format, "epub");
    }

    #[test]
    fn import_uses_the_existing_vault_root_even_when_media_cannot_accept_files() {
        let f = Fixture::new();
        fs::remove_dir(&f.media).unwrap();
        fs::write(&f.media, b"fixture prevents writing any child").unwrap();
        let source = f.source("My reading.pdf", b"%PDF-1.7\nRead me");
        let book = copy_book(&f.db, &f.media, &source).unwrap();
        let destination = f.root.join(format!("{}.foliobook", book.id));
        assert_eq!(book_path(&f.media, &book.id).unwrap(), destination);
        assert_eq!(fs::read(&destination).unwrap(), fs::read(&source).unwrap());
        let reopened = Database::open(&f.root.join("folio_notes.db")).unwrap();
        assert_eq!(all_books(&reopened).unwrap()[0].id, book.id);
        assert_eq!(
            f.response(&book.id, None).body().as_slice(),
            b"%PDF-1.7\nRead me"
        );
        remove_book(&f.db, &f.media, &book.id).unwrap();
        assert!(!destination.exists());
        assert_eq!(fs::read(source).unwrap(), b"%PDF-1.7\nRead me");
    }

    #[test]
    fn old_media_books_reopen_and_both_managed_locations_are_removed() {
        let f = Fixture::new();
        let book = f.book("Legacy.txt", b"original");
        let filename = book_filename(&book.id).unwrap();
        let primary = f.root.join(&filename);
        let legacy = f.media.join(&filename);
        fs::rename(&primary, &legacy).unwrap();
        assert_eq!(book_path(&f.media, &book.id).unwrap(), legacy);
        assert_eq!(f.response(&book.id, None).body(), b"original");
        fs::write(&primary, b"new copy").unwrap();
        assert_eq!(f.response(&book.id, None).body(), b"new copy");
        remove_book(&f.db, &f.media, &book.id).unwrap();
        assert!(!primary.exists() && !legacy.exists());
        assert_eq!(fs::read(f.root.join("Legacy.txt")).unwrap(), b"original");
    }

    #[test]
    fn failed_registration_leaves_no_book_or_copy_and_retry_succeeds() {
        let f = Fixture::new();
        let source = f.source("Retry.txt", b"Original");
        f.db.lock_connection()
            .unwrap()
            .execute_batch(
                "CREATE TEMP TRIGGER refuse_book BEFORE INSERT ON reading_books
             BEGIN SELECT raise(ABORT, 'test registration failure'); END;",
            )
            .unwrap();
        assert!(copy_book(&f.db, &f.media, &source)
            .unwrap_err()
            .contains("test registration failure"));
        assert!(all_books(&f.db).unwrap().is_empty());
        assert!(!fs::read_dir(&f.root)
            .unwrap()
            .flatten()
            .any(|e| e.path().extension().is_some_and(|v| v == "foliobook")));
        {
            let conn = f.db.lock_connection().unwrap();
            let pending: i64 = conn
                .query_row("SELECT count(*) FROM reading_imports", [], |row| row.get(0))
                .unwrap();
            assert_eq!(pending, 0);
            conn.execute_batch("DROP TRIGGER refuse_book;").unwrap();
        }
        let book = copy_book(&f.db, &f.media, &source).unwrap();
        assert_eq!(f.response(&book.id, None).body(), b"Original");
        assert_eq!(all_books(&f.db).unwrap().len(), 1);
    }

    #[test]
    fn interrupted_import_is_private_and_recovery_only_removes_its_claimed_copy() {
        let f = Fixture::new();
        let pending = Uuid::new_v4().to_string();
        let owned = f.root.join(book_filename(&pending).unwrap());
        let unrelated = f
            .root
            .join(book_filename(&Uuid::new_v4().to_string()).unwrap());
        fs::write(&owned, b"partial").unwrap();
        fs::write(&unrelated, b"leave in place").unwrap();
        f.db.lock_connection()
            .unwrap()
            .execute("INSERT INTO reading_imports(id) VALUES (?1)", [&pending])
            .unwrap();
        assert_eq!(f.response(&pending, None).status(), 404);
        assert!(all_books(&f.db).unwrap().is_empty());
        recover_removals(&f.db, &f.media).unwrap();
        assert!(!owned.exists());
        assert_eq!(fs::read(unrelated).unwrap(), b"leave in place");
    }

    fn make_docx(path: &Path) {
        let mut zip = zip::ZipWriter::new(File::create(path).unwrap());
        for (name, value) in [
            (
                "[Content_Types].xml",
                r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>"#,
            ),
            (
                "_rels/.rels",
                r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#,
            ),
            (
                "word/document.xml",
                r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Sample text.</w:t></w:r></w:p></w:body></w:document>"#,
            ),
        ] {
            zip.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(value.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }

    #[test]
    fn reject_wrong_docx_and_preserve_utf16_sources() {
        let f = Fixture::new();
        let fake = f.root.join("missing-parts.docx");
        let mut zip = zip::ZipWriter::new(File::create(&fake).unwrap());
        zip.start_file(
            "word/document.xml",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
        zip.write_all(b"<w:document/>").unwrap();
        zip.finish().unwrap();
        assert!(copy_book(&f.db, &f.media, &fake).is_err());
        for (name, bytes) in [
            ("little.txt", &[0xff, 0xfe, 0x41, 0x00][..]),
            ("big.md", &[0xfe, 0xff, 0x00, 0x41][..]),
        ] {
            let book = f.book(name, bytes);
            assert_eq!(f.response(&book.id, None).body().as_slice(), bytes);
        }
        assert!(copy_book(&f.db, &f.media, &f.source("odd.txt", &[0xff, 0xfe, 65])).is_err());
    }

    #[test]
    fn interrupted_book_removal_recovers_the_committed_state() {
        let f = Fixture::new();
        let book = f.book("draft.txt", b"Original");
        let path = book_path(&f.media, &book.id).unwrap();
        let hold = f.root.join(format!("{}.foliorootremoved", book.id));
        fs::rename(&path, &hold).unwrap();
        recover_removals(&f.db, &f.media).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"Original");
        fs::rename(path, &hold).unwrap();
        f.db.lock_connection()
            .unwrap()
            .execute("DELETE FROM reading_books WHERE id=?1", [&book.id])
            .unwrap();
        recover_removals(&f.db, &f.media).unwrap();
        assert!(!hold.exists());
    }

    #[test]
    fn long_chapter_highlight_saves_and_removes_after_relaunch() {
        let f = Fixture::new();
        let book = f.book("Long headings.html", b"<p>Hello</p>");
        let other = f.book("Collection.txt", b"Another book");
        let location = serde_json::json!({"section": 12, "fraction": 0.453, "start": 987, "end": 1207});
        let label = "عنوان📖".repeat(620);
        let quote = "A selected passage 📖";
        let payload = serde_json::json!({
            "id": "highlight-id", "kind": "highlight", "color": "amber",
            "location": location, "label": label, "quote": quote,
        });
        let saved = put_mark(&f.db, &book.id, serde_json::from_value(payload.clone()).unwrap()).unwrap();
        assert!(saved.label.len() <= MAX_MARK_LABEL_BYTES && saved.label.ends_with('…'));
        assert!(label.starts_with(saved.label.strip_suffix('…').unwrap()));
        put_mark(&f.db, &other.id, serde_json::from_value(payload).unwrap()).unwrap();
        let bookmark = put_mark(&f.db, &book.id, mark("bookmark-id", "bookmark")).unwrap();
        let path = f.root.join("folio_notes.db");
        {
            let reopened = Database::open(&path).unwrap();
            let marks = read_marks(&reopened, &book.id).unwrap();
            let stored = marks.iter().find(|m| m.id == saved.id).unwrap();
            assert_eq!(stored.location, location);
            assert_eq!(stored.quote, quote);
            assert_eq!(stored.label, saved.label);
            assert_eq!(serde_json::to_value(stored).unwrap()["createdAt"], saved.created_at);
            remove_mark(&reopened, &book.id, &saved.id).unwrap();
            remove_mark(&reopened, &book.id, &saved.id).unwrap();
        }
        let reopened = Database::open(&path).unwrap();
        let remaining = read_marks(&reopened, &book.id).unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, bookmark.id);
        assert_eq!(read_marks(&reopened, &other.id).unwrap().len(), 1);
        let original = serde_json::to_value(&saved).unwrap();
        let restored = put_mark(&reopened, &book.id, saved).unwrap();
        assert_eq!(serde_json::to_value(&restored).unwrap(), original);
    }

    #[test]
    fn reading_metadata_annotations_progress_and_files_survive_backup_restore() {
        let f = Fixture::new();
        let source = f.root.join("Reading.docx");
        make_docx(&source);
        let original = fs::read(&source).unwrap();
        let book = copy_book(&f.db, &f.media, &source).unwrap();
        assert_eq!(book.format, "docx");
        fs::remove_file(source).unwrap();
        let id = &book.id;
        let changed = change_metadata(
            &f.db,
            id,
            BookChanges {
                title: Some("Study".into()),
                author: Some("Author".into()),
                description: Some("Field notes".into()),
                rating: Some(4),
            },
        )
        .unwrap();
        assert_eq!(changed.rating, 4);
        assert!(change_metadata(
            &f.db,
            id,
            BookChanges {
                rating: Some(6),
                ..Default::default()
            }
        )
        .is_err());
        let anchor = serde_json::json!({"section":1,"fraction":0.4,"start":32});
        store_progress(&f.db, id, Some(anchor.clone()), 0.4).unwrap();
        assert!(store_progress(&f.db, id, None, 2.0).is_err());
        // The original reader saved a scroll position and chapter label with an empty excerpt.
        let legacy_date = "2026-11-27T14:05:00Z";
        f.db.lock_connection().unwrap().execute(
            r#"INSERT INTO reading_marks (book_id,id,kind,location,label,quote,color,created_at)
               VALUES (?1,'old-place','bookmark','{"fraction":0,"section":1}','The tide table','','amber',?2)"#,
            params![id, legacy_date],
        ).unwrap();
        let nearby = serde_json::json!({"section":1,"fraction":0.0006});
        let mut bookmark = mark("nearby", "bookmark");
        bookmark.location = nearby.clone();
        let saved = put_mark(&f.db, id, bookmark).unwrap();
        let created_at = saved.created_at.clone();
        assert_eq!(put_mark(&f.db, id, saved).unwrap().created_at, created_at);
        let mut highlight = mark("passage", "highlight");
        highlight.location = serde_json::json!({"section":1,"fraction":0,"start":18,"end":26});
        put_mark(&f.db, id, highlight).unwrap();
        let db_path = f.root.join("folio_notes.db");
        {
            let reopen = Database::open(&db_path).unwrap();
            assert_eq!(all_books(&reopen).unwrap()[0].progress, 0.4);
            assert_eq!(read_marks(&reopen, id).unwrap().len(), 3);
        }
        let backup = f.root.join("snapshot.zip");
        f.db.checkpoint().unwrap();
        vault::backup_vault_zip(&db_path, &f.media, &f.root.join("vault"), &backup).unwrap();
        remove_book(&f.db, &f.media, id).unwrap();
        assert!(all_books(&f.db).unwrap().is_empty());
        assert!(read_marks(&f.db, id).unwrap().is_empty());
        f.db.restore_from_zip(&backup, &db_path, &f.media).unwrap();
        let restored = &all_books(&f.db).unwrap()[0];
        assert_eq!(
            (
                &restored.title,
                &restored.author,
                &restored.description,
                restored.rating
            ),
            (&changed.title, &changed.author, &changed.description, 4)
        );
        assert_eq!(restored.position.as_ref(), Some(&anchor));
        assert!(restored.last_opened_at.is_some());
        let restored_marks = read_marks(&f.db, id).unwrap();
        let old = restored_marks.iter().find(|m| m.id == "old-place").unwrap();
        assert_eq!(old.location, serde_json::json!({"section":1,"fraction":0}));
        assert_eq!(old.kind, "bookmark");
        assert_eq!(old.label, "The tide table");
        assert!(old.quote.is_empty());
        assert_eq!(old.created_at, legacy_date);
        remove_mark(&f.db, id, &old.id).unwrap();
        let remaining = read_marks(&f.db, id).unwrap();
        assert_eq!(remaining.len(), 2);
        assert!(remaining.iter().any(|m| m.id == "nearby" && m.location == nearby));
        assert!(remaining.iter().any(|m| m.id == "passage" && m.kind == "highlight"));
        assert_eq!(f.response(id, None).body(), &original);
    }
}
