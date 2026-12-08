// The Calendar room keeps its events, calendars and preferences as one JSON document in the
// vault database, so vault backups and restores carry it along with everything else.
use crate::{commands::AppContext, db::Database};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;
use tauri::State;

pub fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS calendar_state (
            id INTEGER PRIMARY KEY CHECK(id=1), document TEXT NOT NULL, updated_at TEXT NOT NULL
        );",
    )
    .map_err(|err| err.to_string())
}

/// A calendar document is an object with version 1 and lists of calendars and events.
fn valid_document(document: &Value) -> bool {
    document.get("version").and_then(Value::as_i64) == Some(1)
        && document.get("calendars").map_or(false, Value::is_array)
        && document.get("events").map_or(false, Value::is_array)
}

impl Database {
    fn read_calendar(&self) -> Result<Option<Value>, String> {
        let conn = self.lock_connection()?;
        let raw: Option<String> = conn
            .query_row("SELECT document FROM calendar_state WHERE id=1", [], |row| row.get(0))
            .optional()
            .map_err(|err| err.to_string())?;
        raw.map(|text| serde_json::from_str(&text).map_err(|err| err.to_string()))
            .transpose()
    }

    fn write_calendar(&self, document: &Value) -> Result<(), String> {
        if !valid_document(document) {
            return Err("Unsupported calendar document.".into());
        }
        let encoded = serde_json::to_string(document).map_err(|err| err.to_string())?;
        let conn = self.lock_connection()?;
        conn.execute(
            "INSERT INTO calendar_state (id, document, updated_at) VALUES (1, ?1, datetime('now'))
             ON CONFLICT(id) DO UPDATE SET document=excluded.document, updated_at=excluded.updated_at",
            params![encoded],
        )
        .map_err(|err| err.to_string())?;
        Ok(())
    }
}

#[tauri::command]
pub fn get_calendar(ctx: State<'_, AppContext>) -> Result<Option<Value>, String> {
    ctx.db.read_calendar()
}

#[tauri::command]
pub fn save_calendar(ctx: State<'_, AppContext>, document: Value) -> Result<(), String> {
    ctx.db.write_calendar(&document)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn calendar_is_saved_and_read_back() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("folio_notes.db")).unwrap();
        assert_eq!(db.read_calendar().unwrap(), None);
        let doc = json!({"version": 1, "calendars": [], "events": [{"id": "a", "title": "Lunch"}]});
        db.write_calendar(&doc).unwrap();
        assert_eq!(db.read_calendar().unwrap(), Some(doc.clone()));
        assert!(db.write_calendar(&json!({"version": 2})).is_err());
        assert_eq!(db.read_calendar().unwrap(), Some(doc));
    }
}

/// Writes a PNG the person chose to save (the routine as a wallpaper). Only .png paths are accepted.
#[tauri::command]
pub fn save_png(path: String, data: String) -> Result<(), String> {
    use base64::Engine;
    if !path.to_lowercase().ends_with(".png") {
        return Err("Only .png files can be saved here".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.as_bytes())
        .map_err(|e| e.to_string())?;
    if !bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Err("Not a PNG image".into());
    }
    std::fs::write(&path, bytes).map_err(|e| e.to_string())
}
