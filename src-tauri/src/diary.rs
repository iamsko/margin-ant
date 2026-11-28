use crate::{commands::AppContext, db::Database};
use chrono::NaiveDate;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use serde_json::{json, Value};
use tauri::State;

pub fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS diary_spreads (
            date TEXT PRIMARY KEY NOT NULL, revision INTEGER NOT NULL, document TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sketch_spreads (
            position INTEGER PRIMARY KEY, revision INTEGER NOT NULL, document TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sketch_state (
            id INTEGER PRIMARY KEY CHECK(id=1), position INTEGER NOT NULL
        );",
    )
    .map_err(|err| err.to_string())
}

// Initialize lazily on first use so an older vault is only migrated once.
fn initialize_book(conn: &Connection) -> Result<(), String> {
    let exists: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sketch_state WHERE id=1)",
            [],
            |r| r.get(0),
        )
        .map_err(|err| err.to_string())?;
    if exists {
        return Ok(());
    }
    let migrated = conn
        .execute(
            "INSERT INTO sketch_spreads(position,revision,document)
        SELECT ROW_NUMBER() OVER (ORDER BY date)-1,revision,document FROM diary_spreads",
            [],
        )
        .map_err(|err| err.to_string())?;
    if migrated == 0 {
        conn.execute(
            "INSERT INTO sketch_spreads(position,revision,document) VALUES(0,0,?1)",
            [empty_spread("").document.to_string()],
        )
        .map_err(|err| err.to_string())?;
    }
    conn.execute("INSERT INTO sketch_state(id,position) VALUES(1,0)", [])
        .map_err(|err| err.to_string())?;
    Ok(())
}

#[derive(Serialize)]
pub struct SketchSpread {
    index: i64,
    count: i64,
    revision: i64,
    document: Value,
}

enum OpenSpread {
    Current,
    Select(i64),
    Preview(i64),
    Append,
}

impl Database {
    fn open_sketch(&self, action: OpenSpread) -> Result<SketchSpread, String> {
        let mut conn = self.lock_connection()?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| err.to_string())?;
        initialize_book(&tx)?;
        let (current, mut count): (i64, i64) = tx
            .query_row(
                "SELECT position,(SELECT COUNT(*) FROM sketch_spreads)
            FROM sketch_state WHERE id=1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|err| err.to_string())?;
        let action = match action {
            OpenSpread::Select(i) if i == count => OpenSpread::Append,
            other => other,
        };
        let index = match action {
            OpenSpread::Current => current,
            OpenSpread::Select(i) | OpenSpread::Preview(i) => i,
            OpenSpread::Append => {
                let i = count;
                tx.execute(
                    "INSERT INTO sketch_spreads(position,revision,document) VALUES(?1,0,?2)",
                    params![i, empty_spread("").document.to_string()],
                )
                .map_err(|err| err.to_string())?;
                count += 1;
                i
            }
        };
        if index < 0 || index >= count {
            return Err("This sketchbook spread does not exist.".into());
        }
        if matches!(action, OpenSpread::Select(_) | OpenSpread::Append) && index != current {
            tx.execute("UPDATE sketch_state SET position=?1 WHERE id=1", [index])
                .map_err(|err| err.to_string())?;
        }
        let (revision, source): (i64, String) = tx
            .query_row(
                "SELECT revision,document FROM sketch_spreads WHERE position=?1",
                [index],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|err| err.to_string())?;
        let document = serde_json::from_str(&source).map_err(|err| err.to_string())?;
        tx.commit().map_err(|err| err.to_string())?;
        Ok(SketchSpread {
            index,
            count,
            revision,
            document,
        })
    }

    fn save_sketch(&self, index: i64, revision: i64, document: &Value) -> Result<i64, String> {
        if !valid_document(document) {
            return Err("Unsupported sketchbook spread.".into());
        }
        let encoded = serde_json::to_string(document).map_err(|err| err.to_string())?;
        let conn = self.lock_connection()?;
        let changed = conn
            .execute(
                "UPDATE sketch_spreads SET document=?3,revision=revision+1
            WHERE position=?1 AND revision=?2",
                params![index, revision, encoded],
            )
            .map_err(|err| err.to_string())?;
        if changed == 0 {
            return Err("This sketchbook spread changed in another window. Reload the saved spread to continue.".into());
        }
        Ok(revision + 1)
    }
}

#[tauri::command]
pub fn open_sketch_spread(
    ctx: State<'_, AppContext>,
    index: Option<i64>,
) -> Result<SketchSpread, String> {
    ctx.db
        .open_sketch(index.map_or(OpenSpread::Current, OpenSpread::Select))
}
#[tauri::command]
pub fn read_sketch_spread(ctx: State<'_, AppContext>, index: i64) -> Result<SketchSpread, String> {
    ctx.db.open_sketch(OpenSpread::Preview(index))
}
#[tauri::command]
pub fn append_sketch_spread(ctx: State<'_, AppContext>) -> Result<SketchSpread, String> {
    ctx.db.open_sketch(OpenSpread::Append)
}
#[tauri::command]
pub fn save_sketch_spread(
    ctx: State<'_, AppContext>,
    index: i64,
    revision: i64,
    document: Value,
) -> Result<i64, String> {
    ctx.db.save_sketch(index, revision, &document)
}

fn valid_document(document: &Value) -> bool {
    document["version"] == 1
        && document["pages"].as_array().is_some_and(|pages| {
            pages.len() == 2
                && pages.iter().all(|page| {
                    page["text"].is_string()
                        && page["strokes"].is_array()
                        && page["images"].is_array()
                })
        })
}

fn check_date(date: &str) -> Result<(), String> {
    if date.len() != 10
        || !NaiveDate::parse_from_str(date, "%Y-%m-%d")
            .is_ok_and(|day| day.format("%Y-%m-%d").to_string() == date)
    {
        return Err("Choose a valid diary date.".into());
    }
    Ok(())
}

#[derive(Serialize)]
pub struct DiarySpread {
    revision: i64,
    document: Value,
}

fn empty_spread(date: &str) -> DiarySpread {
    let page = json!({"date":date,"text":"","strokes":[],"images":[]});
    DiarySpread {
        revision: 0,
        document: json!({"version":1,"pages":[page,page]}),
    }
}

impl Database {
    fn diary_spread(&self, date: &str) -> Result<DiarySpread, String> {
        check_date(date)?;
        let conn = self.lock_connection()?;
        let saved: Option<(i64, String)> = conn
            .query_row(
                "SELECT revision,document FROM diary_spreads WHERE date=?1",
                [date],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|err| err.to_string())?;
        match saved {
            Some((revision, source)) => Ok(DiarySpread {
                revision,
                document: serde_json::from_str(&source).map_err(|err| err.to_string())?,
            }),
            None => Ok(empty_spread(date)),
        }
    }

    fn store_diary_spread(
        &self,
        date: &str,
        revision: i64,
        document: &Value,
    ) -> Result<i64, String> {
        check_date(date)?;
        if !valid_document(document) {
            return Err("Unsupported diary spread.".into());
        }
        let encoded = serde_json::to_string(document).map_err(|err| err.to_string())?;
        let conn = self.lock_connection()?;
        let count = if revision == 0 {
            conn.execute(
                "INSERT INTO diary_spreads(date,revision,document) VALUES (?1,1,?2)
                ON CONFLICT(date) DO NOTHING",
                params![date, encoded],
            )
        } else {
            conn.execute(
                "UPDATE diary_spreads SET document=?3,revision=revision+1
                WHERE date=?1 AND revision=?2",
                params![date, revision, encoded],
            )
        }
        .map_err(|err| err.to_string())?;
        if count == 0 {
            return Err(
                "This diary spread changed in another window. Reload the saved spread to continue."
                    .into(),
            );
        }
        Ok(revision + 1)
    }
}

#[tauri::command]
pub fn get_diary_spread(ctx: State<'_, AppContext>, date: String) -> Result<DiarySpread, String> {
    ctx.db.diary_spread(&date)
}

#[tauri::command]
pub fn save_diary_spread(
    ctx: State<'_, AppContext>,
    date: String,
    revision: i64,
    document: Value,
) -> Result<i64, String> {
    ctx.db.store_diary_spread(&date, revision, &document)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sketchbook_migrates_dates_once_and_restores_position_blank_pages_and_ink() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("folio_notes.db");
        let media = dir.path().join("media");
        std::fs::create_dir(&media).unwrap();
        let db = Database::open(&path).unwrap();
        let old_date = "2026-01-02";
        let mut old = empty_spread(old_date).document;
        old["pages"][1]["text"] = json!("The original");
        old["pages"][1]["strokes"] =
            json!([{"id":"ink","points":[{"x":4,"y":5}],"color":"#f00","width":3}]);
        let image = format!("{}.png", uuid::Uuid::new_v4());
        std::fs::write(media.join(&image), b"source").unwrap();
        old["pages"][0]["images"] = json!([{"id":"photo","src":crate::media::media_url(&image)}]);
        db.store_diary_spread("2026-03-01", 0, &empty_spread("2026-03-01").document)
            .unwrap();
        db.store_diary_spread(old_date, 0, &old).unwrap();
        let first = db.open_sketch(OpenSpread::Current).unwrap();
        assert_eq!(
            (first.index, first.count, first.document),
            (0, 2, old.clone())
        );
        let mut edited = old.clone();
        edited["pages"][1]["text"] = json!("Changes in the sketchbook");
        assert_eq!(db.save_sketch(0, 1, &edited).unwrap(), 2);
        assert!(db.save_sketch(0, 1, &old).is_err());
        assert_eq!(db.diary_spread(old_date).unwrap().document, old);
        let blank = db.open_sketch(OpenSpread::Append).unwrap();
        assert_eq!((blank.index, blank.count), (2, 3));
        assert_eq!(db.open_sketch(OpenSpread::Select(2)).unwrap().count, 3);
        assert_eq!(db.open_sketch(OpenSpread::Preview(1)).unwrap().index, 1);
        let another = Database::open(&path).unwrap();
        let reopened = another.open_sketch(OpenSpread::Current).unwrap();
        assert_eq!((reopened.index, reopened.count), (2, 3));
        assert!(another.open_sketch(OpenSpread::Preview(3)).is_err());
        drop(another);
        let zip = dir.path().join("backup.zip");
        crate::vault::backup_vault_zip(&path, &media, &dir.path().join("vault"), &zip).unwrap();
        db.open_sketch(OpenSpread::Select(3)).unwrap();
        std::fs::remove_file(media.join(&image)).unwrap();
        db.restore_from_zip(&zip, &path, &media).unwrap();
        let restored = db.open_sketch(OpenSpread::Current).unwrap();
        assert_eq!((restored.index, restored.count), (2, 3));
        assert_eq!(
            db.open_sketch(OpenSpread::Preview(0)).unwrap().document,
            edited
        );
        assert_eq!(std::fs::read(media.join(image)).unwrap(), b"source");
    }

    #[test]
    fn concurrent_sketchbook_appenders_each_allocate_a_distinct_spread() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("folio_notes.db");
        let db = Database::open(&path).unwrap();
        let blank = db.open_sketch(OpenSpread::Current).unwrap();
        assert_eq!((blank.index, blank.count, blank.revision), (0, 1, 0));
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
        let mut joins = Vec::new();
        for _ in 0..2 {
            let other = Database::open(&path).unwrap();
            let ready = barrier.clone();
            joins.push(std::thread::spawn(move || {
                ready.wait();
                other.open_sketch(OpenSpread::Append).unwrap().index
            }));
        }
        let mut indices: Vec<_> = joins.into_iter().map(|j| j.join().unwrap()).collect();
        indices.sort();
        assert_eq!(indices, vec![1, 2]);
        assert_eq!(db.open_sketch(OpenSpread::Current).unwrap().count, 3);
    }

    #[test]
    fn new_dates_are_sparse_and_stale_spreads_cannot_overwrite_another_window() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("folio_notes.db");
        let db = Database::open(&path).unwrap();
        let other = Database::open(&path).unwrap();
        assert!(db.diary_spread("2025-02-29").is_err());
        let mut doc = db.diary_spread("2028-02-29").unwrap().document;
        assert_eq!(doc["pages"].as_array().unwrap().len(), 2);
        assert_eq!(
            db.lock_connection()
                .unwrap()
                .query_row("SELECT COUNT(*) FROM diary_spreads", [], |row| row
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
        doc["pages"][1]["text"] = json!("Right page");
        assert_eq!(db.store_diary_spread("2028-02-29", 0, &doc).unwrap(), 1);
        assert!(other.store_diary_spread("2028-02-29", 0, &doc).is_err());
        assert_eq!(other.store_diary_spread("2028-02-29", 1, &doc).unwrap(), 2);
        assert!(db.store_diary_spread("2028-02-29", 1, &doc).is_err());
        assert_eq!(db.diary_spread("2028-03-01").unwrap().revision, 0);
        assert_eq!(db.diary_spread("2028-02-29").unwrap().document, doc);
    }

    #[test]
    fn diary_ink_text_and_attached_media_survive_vault_restore() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("folio_notes.db");
        let media = dir.path().join("media");
        let vault = dir.path().join("vault");
        let zip = dir.path().join("backup.zip");
        std::fs::create_dir(&media).unwrap();
        let db = Database::open(&path).unwrap();
        let mut doc = empty_spread("2026-11-28").document;
        doc["pages"][0]["text"] = json!("my diary");
        doc["pages"][1]["strokes"] =
            json!([{"id":"s","color":"#757575","width":2,"points":[{"x":40,"y":40}]}]);
        let image = format!("{}.png", uuid::Uuid::new_v4());
        doc["pages"][0]["images"] = json!([{"id":"pic","src":crate::media::media_url(&image),"label":"sketch","x":5,"y":6,"width":80,"height":80}]);
        std::fs::write(media.join(&image), b"diary attachment").unwrap();
        db.store_diary_spread("2026-11-28", 0, &doc).unwrap();
        crate::vault::backup_vault_zip(&path, &media, &vault, &zip).unwrap();
        std::fs::remove_file(media.join(&image)).unwrap();
        db.store_diary_spread("2026-11-28", 1, &empty_spread("2026-11-28").document)
            .unwrap();
        db.restore_from_zip(&zip, &path, &media).unwrap();
        assert_eq!(db.diary_spread("2026-11-28").unwrap().document, doc);
        assert_eq!(
            std::fs::read(media.join(image)).unwrap(),
            b"diary attachment"
        );
    }
}
