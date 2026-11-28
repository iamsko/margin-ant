use crate::commands::AppContext;
use crate::db::Database;
use chrono::{SecondsFormat, Utc};
use rusqlite::{params, Connection, Row};
use serde::Serialize;
use serde_json::Value;
use tauri::State;

const CONFLICT: &str =
    "This graph changed in another window. Reopen it to load the latest version.";
const COLUMNS: &str = "g.id, g.folder_id, f.space_id, g.title, g.updated_at, g.revision,
    json_array_length(g.document, '$.nodes') + COALESCE(json_array_length(g.document, '$.drawings'), 0),
    json_array_length(g.document, '$.edges')";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphSummary {
    id: String,
    folder_id: String,
    space_id: String,
    title: String,
    updated_at: String,
    revision: i64,
    node_count: i64,
    edge_count: i64,
}

#[derive(Debug, Serialize)]
pub struct GraphRecord {
    #[serde(flatten)]
    pub summary: GraphSummary,
    document: Value,
}

impl GraphRecord {
    pub fn title(&self) -> &str {
        &self.summary.title
    }
    pub fn id(&self) -> &str {
        &self.summary.id
    }

    pub fn image_filenames(&self) -> impl Iterator<Item = &str> {
        self.document["nodes"].as_array().into_iter().flatten().filter_map(|node| {
            if node["kind"] != "image" {
                return None;
            }
            let name = node["src"].as_str()?.strip_prefix("http://folio-media.localhost/")?;
            let (stem, ext) = name.rsplit_once('.')?;
            (uuid::Uuid::parse_str(stem).is_ok() && crate::media::content_type_for_ext(ext).starts_with("image/"))
                .then_some(name)
        })
    }
}

pub fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS space_graphs (
            id TEXT PRIMARY KEY,
            folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            document TEXT NOT NULL,
            revision INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_space_graphs_folder_updated
            ON space_graphs(folder_id, updated_at DESC, id);",
    )
    .map_err(|e| e.to_string())
}

fn summary(row: &Row<'_>) -> rusqlite::Result<GraphSummary> {
    Ok(GraphSummary {
        id: row.get(0)?,
        folder_id: row.get(1)?,
        space_id: row.get(2)?,
        title: row.get(3)?,
        updated_at: row.get(4)?,
        revision: row.get(5)?,
        node_count: row.get(6)?,
        edge_count: row.get(7)?,
    })
}

fn record(row: &Row<'_>) -> rusqlite::Result<GraphRecord> {
    let encoded: String = row.get(8)?;
    let document = serde_json::from_str(&encoded).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(8, rusqlite::types::Type::Text, Box::new(err))
    })?;
    Ok(GraphRecord {
        summary: summary(row)?,
        document,
    })
}

fn read_record(conn: &Connection, id: &str) -> Result<GraphRecord, String> {
    let sql = format!(
        "SELECT {COLUMNS}, g.document FROM space_graphs g JOIN folders f
                       ON g.folder_id=f.id WHERE g.id=?1"
    );
    conn.query_row(&sql, [id], record).map_err(|err| match err {
        rusqlite::Error::QueryReturnedNoRows => "This graph no longer exists.".to_owned(),
        e => e.to_string(),
    })
}

fn checked_title(title: &str) -> Result<&str, String> {
    let title = title.trim();
    if title.is_empty() {
        return Err("Enter a graph title.".into());
    }
    Ok(title)
}

fn encode(document: &Value) -> Result<String, String> {
    if document["version"] != 1 || !document["nodes"].is_array() || !document["edges"].is_array()
        || document.get("drawings").is_some_and(|drawings| !drawings.is_array()) {
        return Err("Unsupported graph document.".into());
    }
    serde_json::to_string(document).map_err(|e| e.to_string())
}

fn now() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn insert_into_folder(
    conn: &Connection,
    folder_id: &str,
    title: &str,
    document: &Value,
) -> Result<GraphRecord, String> {
    let id = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO space_graphs(id,folder_id,title,document,updated_at) VALUES(?1,?2,?3,?4,?5)",
        params![
            id,
            folder_id,
            checked_title(title)?,
            encode(document)?,
            now()
        ],
    )
    .map_err(|e| e.to_string())?;
    read_record(conn, &id)
}

impl Database {
    fn graph_summaries(&self, folder_id: Option<&str>, space_id: Option<&str>) -> Result<Vec<GraphSummary>, String> {
        let conn = self.lock_connection()?;
        let sql = format!(
            "SELECT {COLUMNS} FROM space_graphs g JOIN folders f ON f.id=g.folder_id
                           WHERE (?1 IS NULL OR g.folder_id=?1) AND (?2 IS NULL OR f.space_id=?2)
                           ORDER BY g.updated_at DESC, g.id"
        );
        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![folder_id, space_id], summary)
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn space_graph_exports(
        &self,
        space_id: &str,
    ) -> Result<Vec<(String, GraphRecord)>, String> {
        let conn = self.lock_connection()?;
        let sql = format!(
            "SELECT {COLUMNS}, g.document, f.name FROM space_graphs g
                           JOIN folders f ON f.id=g.folder_id WHERE f.space_id=?1 ORDER BY g.id"
        );
        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([space_id], |row| Ok((row.get(9)?, record(row)?)))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    fn insert_graph(
        &self,
        folder_id: &str,
        title: &str,
        document: &Value,
    ) -> Result<GraphRecord, String> {
        let mut conn = self.lock_connection()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let created = insert_into_folder(&tx, folder_id, title, document)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(created)
    }

    fn update_graph(
        &self,
        id: &str,
        revision: i64,
        title: Option<&str>,
        document: Option<&Value>,
    ) -> Result<GraphRecord, String> {
        if title.is_none() && document.is_none() {
            return Err("No graph changes to save.".into());
        }
        let title = title.map(checked_title).transpose()?;
        let encoded = document.map(encode).transpose()?;
        let mut conn = self.lock_connection()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let count = tx
            .execute(
                "UPDATE space_graphs SET title=COALESCE(?3,title), document=COALESCE(?4,document),
             updated_at=?5, revision=revision+1 WHERE id=?1 AND revision=?2",
                params![id, revision, title, encoded, now()],
            )
            .map_err(|e| e.to_string())?;
        if count == 0 {
            return Err(CONFLICT.into());
        }
        let saved = read_record(&tx, id)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(saved)
    }

    fn remove_graph(&self, id: &str, revision: i64) -> Result<(), String> {
        let count = self
            .lock_connection()?
            .execute(
                "DELETE FROM space_graphs WHERE id=?1 AND revision=?2",
                params![id, revision],
            )
            .map_err(|e| e.to_string())?;
        if count == 0 {
            return Err(CONFLICT.into());
        }
        Ok(())
    }
}

#[tauri::command]
pub fn list_graphs(
    ctx: State<'_, AppContext>,
    folder_id: Option<String>,
    space_id: Option<String>,
) -> Result<Vec<GraphSummary>, String> {
    ctx.db.graph_summaries(folder_id.as_deref(), space_id.as_deref())
}
#[tauri::command]
pub fn create_graph(
    ctx: State<'_, AppContext>,
    folder_id: String,
    title: String,
    document: Value,
) -> Result<GraphRecord, String> {
    ctx.db.insert_graph(&folder_id, &title, &document)
}
#[tauri::command]
pub fn get_graph(ctx: State<'_, AppContext>, id: String) -> Result<GraphRecord, String> {
    let conn = ctx.db.lock_connection()?;
    read_record(&conn, &id)
}
#[tauri::command]
pub fn save_graph(
    ctx: State<'_, AppContext>,
    id: String,
    revision: i64,
    title: Option<String>,
    document: Option<Value>,
) -> Result<GraphRecord, String> {
    ctx.db
        .update_graph(&id, revision, title.as_deref(), document.as_ref())
}
#[tauri::command]
pub fn delete_graph(ctx: State<'_, AppContext>, id: String, revision: i64) -> Result<(), String> {
    ctx.db.remove_graph(&id, revision)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault;
    use serde_json::json;
    use std::io::Read;

    fn canvas() -> Value {
        json!({"version":1,"nodes":[],"edges":[]})
    }

    #[test]
    fn rejects_stale_window_edits_and_follows_the_parent_folder() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("folio_notes.db");
        let db = Database::open(&path).unwrap();
        let other = Database::open(&path).unwrap();
        let first = db.create_space("East", None).unwrap();
        let second = db.create_space("West", None).unwrap();
        let folder = db.create_folder(&first.id, "Studies").unwrap();
        let graph = db
            .insert_graph(&folder.id, "  Fieldwork  ", &canvas())
            .unwrap();
        let id = graph.id();
        assert_eq!(graph.title(), "Fieldwork");
        assert_eq!(db.graph_summaries(Some(&folder.id), None).unwrap().len(), 1);
        assert_eq!(db.graph_summaries(None, Some(&folder.space_id)).unwrap().len(), 1);
        assert!(db.graph_summaries(None, Some("missing")).unwrap().is_empty());
        assert_eq!(db.graph_summaries(None, None).unwrap().len(), 1);
        assert!(db.insert_graph("missing", "Lost", &canvas()).is_err());
        assert!(db.insert_graph(&folder.id, "  ", &canvas()).is_err());
        assert!(db.insert_graph(&folder.id, "Invalid", &json!({})).is_err());

        let populated = json!({"version":1,"nodes":[{"id":"a"},{"id":"b"}],"edges":[{"id":"ab","from":"a","to":"b"}],"drawings":[{"id":"stroke"}]});
        let updated = db
            .update_graph(id, 1, Some("New name"), Some(&populated))
            .unwrap();
        assert_eq!(
            (updated.summary.node_count, updated.summary.edge_count),
            (3, 1)
        );
        assert_eq!(
            other.update_graph(id, 1, Some("Stale"), None).unwrap_err(),
            CONFLICT
        );
        assert_eq!(other.remove_graph(id, 1).unwrap_err(), CONFLICT);
        let renamed = other.update_graph(id, 2, Some("Journal"), None).unwrap();
        assert_eq!(renamed.document, populated);
        assert_eq!(renamed.summary.revision, 3);
        db.move_folder(&folder.id, &second.id).unwrap();
        assert_eq!(
            other.graph_summaries(Some(&folder.id), None).unwrap()[0].space_id,
            second.id
        );
        assert!(db.space_graph_exports(&first.id).unwrap().is_empty());
        assert_eq!(db.space_graph_exports(&second.id).unwrap().len(), 1);
        db.delete_space(&second.id).unwrap();
        assert!(read_record(&other.lock_connection().unwrap(), id).is_err());
    }

    #[test]
    fn creating_a_graph_requires_an_existing_folder() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("folio_notes.db")).unwrap();
        let space = db.create_space("Studio", None).unwrap();
        assert!(db.insert_graph(&space.id, "Map", &canvas()).is_err());
        assert!(db.list_folders(&space.id).unwrap().is_empty());
        let folder = db.create_folder(&space.id, "Journal").unwrap();
        assert!(db.insert_graph(&folder.id, "Map", &canvas()).is_ok());
    }
    #[test]
    fn full_backup_restores_graphs_and_space_export_contains_its_document() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("folio_notes.db");
        let media = dir.path().join("media");
        let vault_folder = dir.path().join("vault");
        std::fs::create_dir(&media).unwrap();
        let db = Database::open(&path).unwrap();
        let space = db.create_space("Archive", None).unwrap();
        let folder = db.create_folder(&space.id, "Maps").unwrap();
        let image = format!("{}.png", uuid::Uuid::new_v4());
        std::fs::write(media.join(&image), b"graph attachment").unwrap();
        let mut document = canvas();
        document["nodes"] = json!([{"kind":"image","src":crate::media::media_url(&image),"width":240,"height":160}]);
        let graph = db.insert_graph(&folder.id, "Gallery", &document).unwrap();
        let id = graph.id();
        let backups = dir.path().join("backup.zip");
        vault::backup_vault_zip(&path, &media, &vault_folder, &backups).unwrap();
        let exports = db.space_graph_exports(&space.id).unwrap();
        let out = dir.path().join("space.zip");
        vault::export_space_zip("Archive", &[], &exports, &media, &out).unwrap();
        let mut archive = zip::ZipArchive::new(std::fs::File::open(out).unwrap()).unwrap();
        let mut exported = String::new();
        archive
            .by_name(&format!("Maps/Gallery-{id}.graph.json"))
            .unwrap()
            .read_to_string(&mut exported)
            .unwrap();
        let object: Value = serde_json::from_str(&exported).unwrap();
        assert_eq!(object["document"], document);
        let mut attachment = Vec::new();
        archive.by_name(&format!("media/{image}")).unwrap().read_to_end(&mut attachment).unwrap();
        assert_eq!(attachment, b"graph attachment");
        assert_eq!(object["spaceId"], space.id);
        db.delete_folder(&folder.id).unwrap();
        assert!(db.graph_summaries(Some(&folder.id), None).unwrap().is_empty());
        db.restore_from_zip(&backups, &path, &media).unwrap();
        assert_eq!(
            read_record(&db.lock_connection().unwrap(), id)
                .unwrap()
                .document,
            document
        );
    }
}
