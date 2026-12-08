// Each note can have a Sidekick: a canvas beside it for excerpts, pictures and notes about the note.
// The canvas is one JSON document per note, kept in the vault database so backups include it.
use crate::{commands::AppContext, db::Database};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;
use tauri::State;

pub fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS note_sidekicks (
            note_id TEXT PRIMARY KEY NOT NULL, document TEXT NOT NULL, updated_at TEXT NOT NULL
        );",
    )
    .map_err(|err| err.to_string())
}

/// A Sidekick is version 2 with a list of items (excerpts, comments, text, pictures).
/// Version 1, the earlier graph-based layout, is still accepted so old saves keep working.
fn valid_document(document: &Value) -> bool {
    match document.get("version").and_then(Value::as_i64) {
        Some(2) => document.get("items").map_or(false, Value::is_array),
        Some(1) => document.get("nodes").map_or(false, Value::is_array) && document.get("edges").map_or(false, Value::is_array),
        _ => false,
    }
}

impl Database {
    fn read_sidekick(&self, note_id: &str) -> Result<Option<Value>, String> {
        let conn = self.lock_connection()?;
        let raw: Option<String> = conn
            .query_row("SELECT document FROM note_sidekicks WHERE note_id=?1", params![note_id], |row| row.get(0))
            .optional()
            .map_err(|err| err.to_string())?;
        raw.map(|text| serde_json::from_str(&text).map_err(|err| err.to_string()))
            .transpose()
    }

    fn write_sidekick(&self, note_id: &str, document: &Value) -> Result<(), String> {
        if note_id.trim().is_empty() || !valid_document(document) {
            return Err("Unsupported Sidekick document.".into());
        }
        let encoded = serde_json::to_string(document).map_err(|err| err.to_string())?;
        let conn = self.lock_connection()?;
        conn.execute(
            "INSERT INTO note_sidekicks (note_id, document, updated_at) VALUES (?1, ?2, datetime('now'))
             ON CONFLICT(note_id) DO UPDATE SET document=excluded.document, updated_at=excluded.updated_at",
            params![note_id, encoded],
        )
        .map_err(|err| err.to_string())?;
        Ok(())
    }
}

#[tauri::command]
pub fn get_sidekick(ctx: State<'_, AppContext>, note_id: String) -> Result<Option<Value>, String> {
    ctx.db.read_sidekick(&note_id)
}

#[tauri::command]
pub fn save_sidekick(ctx: State<'_, AppContext>, note_id: String, document: Value) -> Result<(), String> {
    ctx.db.write_sidekick(&note_id, &document)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn each_note_keeps_its_own_sidekick() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("folio_notes.db")).unwrap();
        assert_eq!(db.read_sidekick("a").unwrap(), None);
        let doc = json!({"version": 2, "items": [{"id": "x", "kind": "excerpt", "text": "Quote"}], "links": [], "ink": []});
        db.write_sidekick("a", &doc).unwrap();
        assert_eq!(db.read_sidekick("a").unwrap(), Some(doc));
        assert_eq!(db.read_sidekick("b").unwrap(), None);
        assert!(db.write_sidekick("a", &json!({"version": 1})).is_err());
        assert!(db.write_sidekick("a", &json!({"version": 3, "items": []})).is_err());
    }
}
