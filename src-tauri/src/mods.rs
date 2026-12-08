// Small rooms (the Skill Tree) each keep one JSON document in the vault database,
// so vault backups and restores carry them along.
use crate::{commands::AppContext, db::Database};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;
use tauri::State;

const ROOMS: [&str; 1] = ["skills"];

pub fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS mod_state (
            room TEXT PRIMARY KEY NOT NULL, document TEXT NOT NULL, updated_at TEXT NOT NULL
        );",
    )
    .map_err(|err| err.to_string())
}

fn check_room(room: &str) -> Result<(), String> {
    if ROOMS.contains(&room) {
        Ok(())
    } else {
        Err("Unknown room.".into())
    }
}

impl Database {
    fn read_mod(&self, room: &str) -> Result<Option<Value>, String> {
        check_room(room)?;
        let conn = self.lock_connection()?;
        let raw: Option<String> = conn
            .query_row("SELECT document FROM mod_state WHERE room=?1", params![room], |row| row.get(0))
            .optional()
            .map_err(|err| err.to_string())?;
        raw.map(|text| serde_json::from_str(&text).map_err(|err| err.to_string()))
            .transpose()
    }

    fn write_mod(&self, room: &str, document: &Value) -> Result<(), String> {
        check_room(room)?;
        if document.get("version").and_then(Value::as_i64) != Some(1) {
            return Err("Unsupported document.".into());
        }
        let encoded = serde_json::to_string(document).map_err(|err| err.to_string())?;
        let conn = self.lock_connection()?;
        conn.execute(
            "INSERT INTO mod_state (room, document, updated_at) VALUES (?1, ?2, datetime('now'))
             ON CONFLICT(room) DO UPDATE SET document=excluded.document, updated_at=excluded.updated_at",
            params![room, encoded],
        )
        .map_err(|err| err.to_string())?;
        Ok(())
    }

}

#[tauri::command]
pub fn get_mod(ctx: State<'_, AppContext>, room: String) -> Result<Option<Value>, String> {
    ctx.db.read_mod(&room)
}

#[tauri::command]
pub fn save_mod(ctx: State<'_, AppContext>, room: String, document: Value) -> Result<(), String> {
    ctx.db.write_mod(&room, &document)
}


#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn rooms_are_saved_and_read_back() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("folio_notes.db")).unwrap();
        assert_eq!(db.read_mod("skills").unwrap(), None);
        let doc = json!({"version": 1, "skills": []});
        db.write_mod("skills", &doc).unwrap();
        assert_eq!(db.read_mod("skills").unwrap(), Some(doc));
        assert!(db.write_mod("money", &json!({"version": 1})).is_err());
        assert!(db.write_mod("skills", &json!({"version": 2})).is_err());
    }
}
