// Every mod (Skill Tree, CRM, and any mod added later) keeps one JSON document in the vault
// database, so vault backups and restores carry them along. A new mod needs no change here:
// any short lowercase name is accepted.
use crate::{commands::AppContext, db::Database};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;
use tauri::State;

const MAX_DOCUMENT: usize = 32 * 1024 * 1024;

pub fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS mod_state (
            room TEXT PRIMARY KEY NOT NULL, document TEXT NOT NULL, updated_at TEXT NOT NULL
        );",
    )
    .map_err(|err| err.to_string())
}

/// A mod's name: a lowercase letter, then up to 31 lowercase letters, digits or dashes.
pub(crate) fn check_room(room: &str) -> Result<(), String> {
    let mut chars = room.chars();
    let first_ok = chars.next().is_some_and(|c| c.is_ascii_lowercase());
    let rest_ok = room.len() <= 32 && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if first_ok && rest_ok {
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
        if !document.get("version").and_then(Value::as_i64).is_some_and(|v| v >= 1) {
            return Err("Unsupported document.".into());
        }
        let encoded = serde_json::to_string(document).map_err(|err| err.to_string())?;
        if encoded.len() > MAX_DOCUMENT {
            return Err("This room's data is too large to save.".into());
        }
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
        // Any well-formed mod name works, so new mods need no core change.
        db.write_mod("habit-tracker", &json!({"version": 2})).unwrap();
        assert!(db.read_mod("habit-tracker").unwrap().is_some());
        for bad in ["", "Skills", "9lives", "../vault", "a b", "x".repeat(33).as_str()] {
            assert!(db.write_mod(bad, &json!({"version": 1})).is_err(), "{bad:?} must be refused");
        }
        assert!(db.write_mod("skills", &json!({"version": 0})).is_err());
        assert!(db.write_mod("skills", &json!({"skills": []})).is_err());
    }
}
