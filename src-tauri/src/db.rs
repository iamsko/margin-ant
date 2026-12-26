use crate::media::media_url;
use crate::vault;
use chrono::{Duration, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpaceStack {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Space {
    pub id: String,
    pub name: String,
    pub cover_path: Option<String>,
    pub cover_url: Option<String>,
    /// Where the cover sits in its frame, as the app saved it (JSON).
    pub cover_frame: Option<String>,
    /// Shown as a square twice the size.
    pub big: bool,
    /// Spaces with the same stack are shown together as one square.
    pub stack_id: Option<String>,
    /// Put away: kept, but shown in a folded row below the others.
    pub archived: bool,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Folder {
    pub id: String,
    pub space_id: String,
    pub name: String,
    pub sort_order: i64,
    pub note_count: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteSummary {
    pub id: String,
    pub folder_id: String,
    pub space_id: String,
    pub space_name: String,
    pub folder_name: String,
    pub title: String,
    pub excerpt: String,
    pub is_pinned: bool,
    pub tags: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Note {
    pub id: String,
    pub folder_id: String,
    pub space_id: String,
    pub title: String,
    pub content_json: String,
    pub content_html: String,
    pub content_text: String,
    pub content_md: String,
    pub annotations_json: String,
    pub is_pinned: bool,
    pub tags_json: String,
    pub manual_tags_json: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// One day's private journal page. Stored by date, never shown in folders or search.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DailyEntry {
    pub date: String,
    pub body: String,
    pub goals_json: String,
    pub plan_json: String,
    pub updated_at: String,
}

/// A day with journal writing, for the Calendar's Journal view.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JournalDay {
    pub date: String,
    /// The start of the page, on one line.
    pub preview: String,
    pub words: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HabitStatus {
    pub id: String,
    pub name: String,
    /// Time of day in minutes from midnight.
    pub time_min: i64,
    pub duration_min: i64,
    pub color: String,
    pub done: bool,
    /// Consecutive checked days ending at the viewed day (or the day before, if not done yet).
    pub streak: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RoutineWindow {
    pub start_min: i64,
    pub duration_min: i64,
}

fn clean_habit_color(color: &str) -> String {
    let c: String = color
        .trim()
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .take(16)
        .collect();
    if c.is_empty() {
        "sage".to_string()
    } else {
        c
    }
}

fn validate_habit_time(start: Option<i64>, duration: Option<i64>) -> Result<(), String> {
    if start.is_some_and(|value| !(0..1440).contains(&value)) {
        return Err("Start time must be within the day".into());
    }
    if duration.is_some_and(|value| !(1..=1440).contains(&value)) {
        return Err("Duration must be between 1 minute and 24 hours".into());
    }
    Ok(())
}

fn is_valid_daily_date(date: &str) -> bool {
    let b = date.as_bytes();
    b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResult {
    pub note_id: String,
    pub folder_id: String,
    pub space_id: String,
    pub space_name: String,
    pub folder_name: String,
    pub title: String,
    pub snippet: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrashItem {
    pub id: String,
    pub folder_id: String,
    pub space_id: String,
    pub space_name: String,
    pub folder_name: String,
    pub title: String,
    pub excerpt: String,
    pub deleted_at: String,
}

/// One saved version of a note with its words, for the time machine.
#[derive(Debug, Clone, Serialize)]
pub struct NoteRevision {
    pub id: String,
    pub title: String,
    pub content_json: String,
    pub content_html: String,
}

/// A single saved snapshot of a note, used by the time machine.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteRevisionSummary {
    pub id: String,
    pub note_id: String,
    pub title: String,
    pub preview: String,
    pub word_count: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultInfo {
    pub vault_dir: String,
    pub db_path: String,
    pub media_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppState {
    pub active_space_id: Option<String>,
    pub active_folder_id: Option<String>,
    pub active_note_id: Option<String>,
    pub theme: String,
    pub editor_mode: String,
}

#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
}

fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

fn normalize_theme(theme: &str) -> String {
    // The five current themes pass through; the older names stay as they are and the app maps them to a current one.
    match theme.trim().to_ascii_lowercase().as_str() {
        "linen" => "linen".to_string(),
        "studio" => "studio".to_string(),
        "vellum" => "vellum".to_string(),
        "stone" => "stone".to_string(),
        "dusk" => "dusk".to_string(),
        "graphite" => "graphite".to_string(),
        "obsidian" => "obsidian".to_string(),
        "picture" => "picture".to_string(),
        "light" => "light".to_string(),
        "dark" => "dark".to_string(),
        "glass" => "glass".to_string(),
        "sage" => "sage".to_string(),
        "sky" => "sky".to_string(),
        "rose" => "rose".to_string(),
        "midnight" => "midnight".to_string(),
        "ember" => "ember".to_string(),
        _ => "warm".to_string(),
    }
}

fn normalize_editor_mode(mode: &str) -> String {
    match mode.trim().to_ascii_lowercase().as_str() {
        "markdown" => "markdown".to_string(),
        "split" => "split".to_string(),
        _ => "rich".to_string(),
    }
}

fn map_space_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Space> {
    let cover_path: Option<String> = row.get(2)?;
    let cover_url = cover_path.as_deref().map(media_url);
    Ok(Space {
        id: row.get(0)?,
        name: row.get(1)?,
        cover_path,
        cover_url,
        cover_frame: row.get(6)?,
        big: row.get(7)?,
        stack_id: row.get(8)?,
        archived: row.get(9)?,
        sort_order: row.get(3)?,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
    })
}

fn map_note_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Note> {
    let pinned_int: i64 = row.get(9)?;
    Ok(Note {
        id: row.get(0)?,
        folder_id: row.get(1)?,
        space_id: row.get(2)?,
        title: row.get(3)?,
        content_json: row.get(4)?,
        content_html: row.get(5)?,
        content_text: row.get(6)?,
        content_md: row.get(7)?,
        annotations_json: row.get(8)?,
        is_pinned: pinned_int != 0,
        tags_json: row.get(10)?,
        manual_tags_json: row.get("manual_tags_json")?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}

fn map_note_summary_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<NoteSummary> {
    let content_text: String = row.get(6)?;
    let pinned_int: i64 = row.get(7)?;
    let tags_json: String = row.get(8)?;
    Ok(NoteSummary {
        id: row.get(0)?,
        folder_id: row.get(1)?,
        space_id: row.get(2)?,
        space_name: row.get(3)?,
        folder_name: row.get(4)?,
        title: row.get(5)?,
        excerpt: make_excerpt(&content_text, 140),
        is_pinned: pinned_int != 0,
        tags: vault::parse_tags(&tags_json),
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
    })
}

fn make_excerpt(text: &str, max_chars: usize) -> String {
    let collapsed: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut chars = collapsed.chars();
    let excerpt: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{}...", excerpt.trim_end())
    } else {
        excerpt
    }
}

fn make_snippet(content_text: &str, query: &str) -> String {
    let collapsed: String = content_text
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if collapsed.is_empty() {
        return String::new();
    }

    let lower_text = collapsed.to_lowercase();
    let lower_query = query.to_lowercase();

    if let Some(byte_idx) = lower_text.find(&lower_query) {
        let char_idx = lower_text[..byte_idx].chars().count();
        let chars: Vec<char> = collapsed.chars().collect();
        let start = char_idx.saturating_sub(45);
        let end = (char_idx + lower_query.chars().count() + 85).min(chars.len());
        let mut snippet: String = chars[start..end].iter().collect();
        if start > 0 {
            snippet = format!("...{}", snippet.trim_start());
        }
        if end < chars.len() {
            snippet = format!("{}...", snippet.trim_end());
        }
        snippet
    } else {
        make_excerpt(&collapsed, 130)
    }
}

/// Keeps the story of a note without keeping everything: the newest 60 versions, one an hour for the last two weeks,
/// one a day before that, and always the very first. The time machine shows them as one line.
fn prune_revisions(conn: &Connection, note_id: &str) -> Result<(), String> {
    let hourly_since = (Utc::now() - Duration::days(14)).to_rfc3339();
    conn.execute(
        "DELETE FROM note_revisions
         WHERE note_id = ?1
           AND id NOT IN (
               SELECT id FROM note_revisions WHERE note_id = ?1 ORDER BY created_at DESC LIMIT 60
           )
           AND id NOT IN (
               SELECT id FROM (SELECT id, MIN(created_at) FROM note_revisions WHERE note_id = ?1)
           )
           AND id NOT IN (
               SELECT id FROM (
                   SELECT id, MAX(created_at) FROM note_revisions WHERE note_id = ?1
                   GROUP BY substr(created_at, 1, CASE WHEN created_at > ?2 THEN 13 ELSE 10 END)
               )
           )",
        params![note_id, hourly_since],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn ensure_column(
    conn: &Connection,
    table: &str,
    column: &str,
    column_def: &str,
) -> Result<(), String> {
    let pragma = format!("PRAGMA table_info({})", table);
    let has_col: bool = {
        let mut stmt = conn
            .prepare(&pragma)
            .map_err(|e| format!("Failed to inspect {} schema: {}", table, e))?;
        let cols = stmt
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        cols.iter().any(|c| c == column)
    };
    if !has_col {
        let alter = format!("ALTER TABLE {} ADD COLUMN {}", table, column_def);
        conn.execute(&alter, [])
            .map_err(|e| format!("Failed to migrate {}.{}: {}", table, column, e))?;
    }
    Ok(())
}

impl Database {
    pub(crate) fn lock_connection(&self) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
        self.conn.lock().map_err(|error| error.to_string())
    }

    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create database directory: {}", e))?;
        }
        let conn =
            Connection::open(path).map_err(|e| format!("Failed to open SQLite database: {}", e))?;
        Self::init_conn(&conn)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory()
            .map_err(|e| format!("Failed to open in-memory SQLite database: {}", e))?;
        Self::init_conn(&conn)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    fn init_conn(conn: &Connection) -> Result<(), String> {
        conn.execute_batch(
            "
            PRAGMA foreign_keys = ON;
            PRAGMA journal_mode = WAL;

            CREATE TABLE IF NOT EXISTS spaces (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                cover_path TEXT,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS folders (
                id TEXT PRIMARY KEY,
                space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS notes (
                id TEXT PRIMARY KEY,
                folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
                space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                content_json TEXT NOT NULL,
                content_html TEXT NOT NULL,
                content_text TEXT NOT NULL,
                content_md TEXT NOT NULL DEFAULT '',
                annotations_json TEXT NOT NULL DEFAULT '[]',
                is_pinned INTEGER NOT NULL DEFAULT 0,
                tags_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            -- Colour, bold and so on for a note's title, kept apart so note rows never change.
            CREATE TABLE IF NOT EXISTS note_title_styles (
                note_id TEXT PRIMARY KEY,
                style TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_state (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                active_space_id TEXT,
                active_folder_id TEXT,
                active_note_id TEXT,
                theme TEXT NOT NULL DEFAULT 'warm',
                editor_mode TEXT NOT NULL DEFAULT 'rich'
            );

            CREATE TABLE IF NOT EXISTS daily_entries (
                date TEXT PRIMARY KEY,
                year INTEGER NOT NULL,
                month INTEGER NOT NULL,
                day INTEGER NOT NULL,
                body TEXT NOT NULL DEFAULT '',
                goals_json TEXT NOT NULL DEFAULT '[]',
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS habits (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                time_min INTEGER NOT NULL DEFAULT 540,
                color TEXT NOT NULL DEFAULT 'sage'
            );

            CREATE TABLE IF NOT EXISTS habit_checks (
                habit_id TEXT NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
                date TEXT NOT NULL,
                PRIMARY KEY (habit_id, date)
            );

            CREATE TABLE IF NOT EXISTS routine_window (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                start_min INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
                duration_min INTEGER NOT NULL CHECK (duration_min BETWEEN 1 AND 1440)
            );
            INSERT OR IGNORE INTO routine_window VALUES (1, 0, 1440);

            CREATE INDEX IF NOT EXISTS idx_folders_space_id ON folders(space_id);
            CREATE INDEX IF NOT EXISTS idx_notes_folder_id ON notes(folder_id);
            CREATE INDEX IF NOT EXISTS idx_notes_space_id ON notes(space_id);
            CREATE INDEX IF NOT EXISTS idx_notes_updated_at ON notes(updated_at DESC);
            ",
        )
        .map_err(|e| format!("Failed to initialize schema: {}", e))?;

        // How a space's cover is moved and zoomed.
        ensure_column(conn, "spaces", "cover_frame", "cover_frame TEXT")?;
        ensure_column(conn, "spaces", "big", "big INTEGER NOT NULL DEFAULT 0")?;
        ensure_column(conn, "spaces", "stack_id", "stack_id TEXT")?;
        ensure_column(conn, "spaces", "archived", "archived INTEGER NOT NULL DEFAULT 0")?;
        conn.execute_batch("CREATE TABLE IF NOT EXISTS space_stacks (id TEXT PRIMARY KEY, name TEXT NOT NULL);")
            .map_err(|e| format!("Failed to initialize stacks: {}", e))?;

        // Day planner blocks live next to each day's journal page.
        ensure_column(
            conn,
            "daily_entries",
            "plan_json",
            "plan_json TEXT NOT NULL DEFAULT '[]'",
        )?;

        // Habits became time blocks: each has a time of day and a color.
        ensure_column(
            conn,
            "habits",
            "time_min",
            "time_min INTEGER NOT NULL DEFAULT 540",
        )?;
        ensure_column(
            conn,
            "habits",
            "color",
            "color TEXT NOT NULL DEFAULT 'sage'",
        )?;
        ensure_column(
            conn,
            "habits",
            "duration_min",
            "duration_min INTEGER NOT NULL DEFAULT 30 CHECK (duration_min BETWEEN 1 AND 1440)",
        )?;

        // Safe v1 -> v2 -> v3 column migrations
        ensure_column(
            conn,
            "notes",
            "annotations_json",
            "annotations_json TEXT NOT NULL DEFAULT '[]'",
        )?;
        ensure_column(
            conn,
            "notes",
            "content_md",
            "content_md TEXT NOT NULL DEFAULT ''",
        )?;
        ensure_column(
            conn,
            "notes",
            "is_pinned",
            "is_pinned INTEGER NOT NULL DEFAULT 0",
        )?;
        ensure_column(
            conn,
            "notes",
            "tags_json",
            "tags_json TEXT NOT NULL DEFAULT '[]'",
        )?;
        ensure_column(conn, "notes", "manual_tags_json", "manual_tags_json TEXT")?;
        ensure_column(conn, "notes", "manual_order", "manual_order INTEGER")?;
        ensure_column(
            conn, "folders", "has_manual_order", "has_manual_order INTEGER NOT NULL DEFAULT 0",
        )?;
        // New arrivals lead their pin group. Folders without a manual sort keep ordering by recency.
        conn.execute_batch(
            "CREATE TRIGGER IF NOT EXISTS notes_order_on_create AFTER INSERT ON notes
             WHEN (SELECT has_manual_order FROM folders WHERE id = NEW.folder_id)
             BEGIN
                UPDATE notes SET manual_order = (
                    SELECT coalesce(min(manual_order) - 1, 0) FROM notes
                    WHERE folder_id = NEW.folder_id AND id != NEW.id
                ) WHERE id = NEW.id;
             END;
             CREATE TRIGGER IF NOT EXISTS notes_order_on_move AFTER UPDATE OF folder_id ON notes
             WHEN OLD.folder_id != NEW.folder_id
             BEGIN
                UPDATE notes SET manual_order = (
                    SELECT CASE WHEN (SELECT has_manual_order FROM folders WHERE id = NEW.folder_id)
                                THEN coalesce(min(manual_order) - 1, 0) END
                    FROM notes WHERE folder_id = NEW.folder_id AND id != NEW.id
                ) WHERE id = NEW.id;
             END;",
        ).map_err(|e| e.to_string())?;
        ensure_column(
            conn,
            "app_state",
            "theme",
            "theme TEXT NOT NULL DEFAULT 'warm'",
        )?;
        ensure_column(
            conn,
            "app_state",
            "editor_mode",
            "editor_mode TEXT NOT NULL DEFAULT 'rich'",
        )?;

        // Soft-delete tombstone powering the Trash view.
        ensure_column(conn, "notes", "deleted_at", "deleted_at TEXT")?;

        conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS note_revisions (
                id TEXT PRIMARY KEY,
                note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                content_json TEXT NOT NULL,
                content_html TEXT NOT NULL,
                content_text TEXT NOT NULL,
                content_md TEXT NOT NULL DEFAULT '',
                annotations_json TEXT NOT NULL DEFAULT '[]',
                tags_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_note_revisions_note
                ON note_revisions(note_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_notes_deleted_at
                ON notes(deleted_at);
            ",
        )
        .map_err(|e| format!("Failed to initialize note history schema: {}", e))?;

        let space_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM spaces", [], |row| row.get(0))
            .map_err(|e| format!("Failed to check spaces count: {}", e))?;

        if space_count == 0 {
            let now = now_iso();
            let space_id = Uuid::new_v4().to_string();
            let folder_id = Uuid::new_v4().to_string();
            let note_id = Uuid::new_v4().to_string();

            let welcome_json = serde_json::json!({
                "type": "doc",
                "content": [
                    {
                        "type": "paragraph",
                        "content": [
                            {
                                "type": "text",
                                "text": "Margin Ant is your calm, local-first Markdown workspace for organizing ideas into visual Spaces, structured Folders, and rich Notes."
                            }
                        ]
                    },
                    {
                        "type": "heading",
                        "attrs": { "level": 2 },
                        "content": [{ "type": "text", "text": "Quick tips" }]
                    },
                    {
                        "type": "bulletList",
                        "content": [
                            {
                                "type": "listItem",
                                "content": [{
                                    "type": "paragraph",
                                    "content": [{ "type": "text", "text": "Create Spaces with custom cover images to separate areas of your life or work." }]
                                }]
                            },
                            {
                                "type": "listItem",
                                "content": [{
                                    "type": "paragraph",
                                    "content": [{ "type": "text", "text": "Switch seamlessly between Rich, Markdown, and Split modes — every note mirrors cleanly to real .md files on disk." }]
                                }]
                            },
                            {
                                "type": "listItem",
                                "content": [{
                                    "type": "paragraph",
                                    "content": [{ "type": "text", "text": "Use / slash commands, [[Wiki-Links]], #tags, precision diagrams, callouts, and inline images." }]
                                }]
                            }
                        ]
                    }
                ]
            })
            .to_string();

            let welcome_html = "<p>Margin Ant is your calm, local-first Markdown workspace for organizing ideas into visual Spaces, structured Folders, and rich Notes.</p><h2>Quick tips</h2><ul><li><p>Create Spaces with custom cover images to separate areas of your life or work.</p></li><li><p>Switch seamlessly between Rich, Markdown, and Split modes — every note mirrors cleanly to real .md files on disk.</p></li><li><p>Use / slash commands, [[Wiki-Links]], #tags, precision diagrams, callouts, and inline images.</p></li></ul>";

            let welcome_md = "Margin Ant is your calm, local-first Markdown workspace for organizing ideas into visual Spaces, structured Folders, and rich Notes.\n\n## Quick tips\n\n- Create Spaces with custom cover images to separate areas of your life or work.\n- Switch seamlessly between Rich, Markdown, and Split modes — every note mirrors cleanly to real .md files on disk.\n- Use / slash commands, [[Wiki-Links]], #tags, precision diagrams, callouts, and inline images.";

            let welcome_text = "Margin Ant is your calm, local-first Markdown workspace for organizing ideas into visual Spaces, structured Folders, and rich Notes. Quick tips: Create Spaces with custom cover images to separate areas of your life or work. Switch seamlessly between Rich, Markdown, and Split modes — every note mirrors cleanly to real .md files on disk. Use / slash commands, [[Wiki-Links]], #tags, precision diagrams, callouts, and inline images.";

            conn.execute(
                "INSERT INTO spaces (id, name, cover_path, sort_order, created_at, updated_at) VALUES (?1, ?2, NULL, 0, ?3, ?3)",
                params![space_id, "Personal", now],
            )
            .map_err(|e| format!("Failed to seed default space: {}", e))?;

            conn.execute(
                "INSERT INTO folders (id, space_id, name, sort_order, created_at, updated_at) VALUES (?1, ?2, ?3, 0, ?4, ?4)",
                params![folder_id, space_id, "General", now],
            )
            .map_err(|e| format!("Failed to seed default folder: {}", e))?;

            conn.execute(
                "INSERT INTO notes (id, folder_id, space_id, title, content_json, content_html, content_text, content_md, annotations_json, is_pinned, tags_json, created_at, updated_at, manual_tags_json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, '[]', 0, '[]', ?9, ?9, '[]')",
                params![
                    note_id,
                    folder_id,
                    space_id,
                    "Welcome to Margin Ant",
                    welcome_json,
                    welcome_html,
                    welcome_text,
                    welcome_md,
                    now
                ],
            )
            .map_err(|e| format!("Failed to seed welcome note: {}", e))?;

            conn.execute(
                "INSERT OR REPLACE INTO app_state (id, active_space_id, active_folder_id, active_note_id, theme, editor_mode)
                 VALUES (1, ?1, ?2, ?3, 'warm', 'rich')",
                params![space_id, folder_id, note_id],
            )
            .map_err(|e| format!("Failed to seed app state: {}", e))?;
        }

        crate::reading::init_schema(conn)?;
        crate::diary::init_schema(conn)?;
        crate::calendar::init_schema(conn)?;
        crate::mods::init_schema(conn)?;
        crate::sidekick::init_schema(conn)
    }

    #[cfg(test)]
    pub fn checkpoint(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
            .map_err(|e| format!("Failed to checkpoint database: {}", e))
    }

    pub fn restore_from_zip(
        &self,
        src_path: &Path,
        db_path: &Path,
        media_dir: &Path,
    ) -> Result<(), String> {
        let mut conn_guard = self.conn.lock().map_err(|e| e.to_string())?;
        let _ = conn_guard.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");

        // Release file handle on Windows before replacing folio_notes.db
        let placeholder = Connection::open_in_memory()
            .map_err(|e| format!("Failed creating temporary connection: {}", e))?;
        let old_conn = std::mem::replace(&mut *conn_guard, placeholder);
        drop(old_conn);

        if let Err(err) = vault::extract_backup_zip(src_path, db_path, media_dir) {
            // Best-effort reopen existing DB so app stays usable
            if let Ok(reopened) = Connection::open(db_path) {
                let _ = Self::init_conn(&reopened);
                *conn_guard = reopened;
            }
            return Err(err);
        }

        let restored = Connection::open(db_path)
            .map_err(|e| format!("Failed opening restored database: {}", e))?;
        Self::init_conn(&restored)?;
        *conn_guard = restored;
        Ok(())
    }

    // --- Spaces ---

    pub fn list_spaces(&self) -> Result<Vec<Space>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, cover_path, sort_order, created_at, updated_at, cover_frame, big, stack_id, archived
                 FROM spaces
                 ORDER BY sort_order ASC, created_at ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], map_space_row)
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn get_space(&self, id: &str) -> Result<Space, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT id, name, cover_path, sort_order, created_at, updated_at, cover_frame, big, stack_id, archived FROM spaces WHERE id = ?1",
            params![id],
            map_space_row,
        )
        .map_err(|e| format!("Space not found: {}", e))
    }

    pub fn create_space(&self, name: &str, cover_path: Option<String>) -> Result<Space, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("Space name cannot be empty".to_string());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let max_order: i64 = conn
            .query_row(
                "SELECT COALESCE(MAX(sort_order), -1) FROM spaces",
                [],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;

        let id = Uuid::new_v4().to_string();
        let now = now_iso();
        let sort_order = max_order + 1;

        conn.execute(
            "INSERT INTO spaces (id, name, cover_path, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
            params![id, trimmed, cover_path, sort_order, now],
        )
        .map_err(|e| format!("Failed to create space: {}", e))?;

        Ok(Space {
            id,
            name: trimmed.to_string(),
            cover_url: cover_path.as_deref().map(media_url),
            cover_path,
            cover_frame: None,
            big: false,
            stack_id: None,
            archived: false,
            sort_order,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    /// Creates a space, or changes one. Returns the cover file it no longer uses.
    pub fn save_space(
        &self,
        id: Option<&str>,
        name: &str,
        cover_path: Option<String>,
        cover_frame: Option<String>,
    ) -> Result<(Space, Option<String>), String> {
        let name = name.trim();
        if name.is_empty() {
            return Err("Space name cannot be empty".to_string());
        }
        // Without a cover there is nothing to frame.
        let cover_frame = cover_frame.filter(|_| cover_path.is_some());
        if let Some(frame) = &cover_frame {
            let is_object = serde_json::from_str::<serde_json::Value>(frame).is_ok_and(|value| value.is_object());
            if frame.len() > 200 || !is_object {
                return Err("The cover's position could not be saved.".to_string());
            }
        }
        let (id, replaced) = match id {
            Some(id) => (id.to_string(), self.get_space(id)?.cover_path),
            None => (self.create_space(name, None)?.id, None),
        };
        let replaced = replaced.filter(|old| Some(old) != cover_path.as_ref());
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE spaces SET name = ?1, cover_path = ?2, cover_frame = ?3, updated_at = ?4 WHERE id = ?5",
            params![name, cover_path, cover_frame, now_iso(), id],
        )
        .map_err(|e| format!("Failed to save space: {}", e))?;
        drop(conn);
        Ok((self.get_space(&id)?, replaced))
    }

    /// Saves the order of the spaces. The list must name every space exactly once.
    pub fn reorder_spaces(&self, ids: &[String]) -> Result<(), String> {
        let changed = || "The spaces changed while they were being moved. Try again.".to_string();
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let transaction = conn.transaction().map_err(|e| e.to_string())?;
        let count: i64 = transaction
            .query_row("SELECT COUNT(*) FROM spaces", [], |row| row.get(0))
            .map_err(|e| e.to_string())?;
        if ids.len() as i64 != count || ids.iter().collect::<std::collections::HashSet<_>>().len() != ids.len() {
            return Err(changed());
        }
        for (place, id) in ids.iter().enumerate() {
            let found = transaction
                .execute("UPDATE spaces SET sort_order = ?1 WHERE id = ?2", params![place as i64, id])
                .map_err(|e| e.to_string())?;
            if found != 1 {
                return Err(changed());
            }
        }
        transaction.commit().map_err(|e| e.to_string())
    }

    /// An archived space leaves its stack, since it is shown on its own below the others.
    pub fn set_space_archived(&self, id: &str, archived: bool) -> Result<Space, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let changed = conn
            .execute(
                "UPDATE spaces SET archived = ?1, stack_id = CASE WHEN ?1 THEN NULL ELSE stack_id END WHERE id = ?2",
                params![archived, id],
            )
            .map_err(|e| e.to_string())?;
        if changed == 0 {
            return Err(format!("Space not found: {}", id));
        }
        // A group stays, however few spaces are left in it.
        drop(conn);
        self.get_space(id)
    }

    pub fn set_space_big(&self, id: &str, big: bool) -> Result<Space, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let changed = conn
            .execute("UPDATE spaces SET big = ?1 WHERE id = ?2", params![big, id])
            .map_err(|e| e.to_string())?;
        if changed == 0 {
            return Err(format!("Space not found: {}", id));
        }
        drop(conn);
        self.get_space(id)
    }

    pub fn list_stacks(&self) -> Result<Vec<SpaceStack>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn.prepare("SELECT id, name FROM space_stacks").map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| Ok(SpaceStack { id: row.get(0)?, name: row.get(1)? }))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    /// Puts one space into the other's stack, making the stack if there is none yet.
    pub fn stack_spaces(&self, onto: &str, moving: &str) -> Result<(), String> {
        if onto == moving {
            return Err("A space cannot be stacked on itself.".to_string());
        }
        let target = self.get_space(onto)?;
        self.get_space(moving)?;
        let stack = target.stack_id.unwrap_or_else(|| Uuid::new_v4().to_string());
        self.change_shelf(|conn, order| {
            conn.execute("INSERT OR IGNORE INTO space_stacks (id, name) VALUES (?1, 'Stack')", params![stack])?;
            conn.execute("UPDATE spaces SET stack_id = ?1 WHERE id IN (?2, ?3)", params![stack, onto, moving])?;
            // The newcomer goes to the end of the stack, where the stack already sits.
            order.retain(|(id, _)| id != moving);
            let last = order.iter().rposition(|(id, in_stack)| id == onto || in_stack.as_deref() == Some(stack.as_str()));
            order.insert(last.map_or(order.len(), |at| at + 1), (moving.to_string(), Some(stack.clone())));
            Ok(())
        })
    }

    /// Takes a space out of its stack and sets it down just after the stack.
    pub fn unstack_space(&self, id: &str) -> Result<(), String> {
        let Some(stack) = self.get_space(id)?.stack_id else { return Ok(()) };
        self.change_shelf(|conn, order| {
            conn.execute("UPDATE spaces SET stack_id = NULL WHERE id = ?1", params![id])?;
            order.retain(|(other, _)| other != id);
            let last = order.iter().rposition(|(_, in_stack)| in_stack.as_deref() == Some(stack.as_str()));
            order.insert(last.map_or(order.len(), |at| at + 1), (id.to_string(), None));
            Ok(())
        })
    }

    /// Deletes a group and leaves its spaces side by side, where the group was.
    pub fn dissolve_stack(&self, stack: &str) -> Result<(), String> {
        self.change_shelf(|conn, _| {
            conn.execute("UPDATE spaces SET stack_id = NULL WHERE stack_id = ?1", params![stack])?;
            conn.execute("DELETE FROM space_stacks WHERE id = ?1", params![stack])?;
            Ok(())
        })
    }

    /// Makes a new, empty group with a name.
    pub fn create_stack(&self, name: &str) -> Result<SpaceStack, String> {
        let name: String = name.trim().chars().take(60).collect();
        if name.is_empty() {
            return Err("A group needs a name.".to_string());
        }
        let stack = SpaceStack { id: Uuid::new_v4().to_string(), name };
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("INSERT INTO space_stacks (id, name) VALUES (?1, ?2)", params![stack.id, stack.name])
            .map_err(|e| e.to_string())?;
        Ok(stack)
    }

    /// Puts a space into a group, after the group's other spaces. An empty group takes it at the end.
    pub fn add_space_to_stack(&self, space: &str, stack: &str) -> Result<(), String> {
        let moving = self.get_space(space)?;
        if moving.archived {
            return Err("Bring the space back before putting it in a group.".to_string());
        }
        {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            let found: i64 = conn
                .query_row("SELECT COUNT(*) FROM space_stacks WHERE id = ?1", params![stack], |row| row.get(0))
                .map_err(|e| e.to_string())?;
            if found == 0 {
                return Err("That group no longer exists.".to_string());
            }
        }
        self.change_shelf(|conn, order| {
            conn.execute("UPDATE spaces SET stack_id = ?1 WHERE id = ?2", params![stack, space])?;
            order.retain(|(id, _)| id != space);
            let last = order.iter().rposition(|(_, in_stack)| in_stack.as_deref() == Some(stack));
            order.insert(last.map_or(order.len(), |at| at + 1), (space.to_string(), Some(stack.to_string())));
            Ok(())
        })
    }

    pub fn rename_stack(&self, id: &str, name: &str) -> Result<(), String> {
        let name: String = name.trim().chars().take(60).collect();
        if name.is_empty() {
            return Err("A stack needs a name.".to_string());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let changed = conn
            .execute("UPDATE space_stacks SET name = ?1 WHERE id = ?2", params![name, id])
            .map_err(|e| e.to_string())?;
        if changed == 0 {
            return Err("That stack no longer exists.".to_string());
        }
        Ok(())
    }

    // Changes groups and order in one step. A group stays however few spaces it holds, even none.
    fn change_shelf(
        &self,
        change: impl FnOnce(&Connection, &mut Vec<(String, Option<String>)>) -> rusqlite::Result<()>,
    ) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let run = |conn: &mut Connection| -> rusqlite::Result<()> {
            let transaction = conn.transaction()?;
            let mut order: Vec<(String, Option<String>)> = {
                let mut stmt = transaction.prepare("SELECT id, stack_id FROM spaces ORDER BY sort_order ASC, created_at ASC")?;
                let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
                rows.collect::<rusqlite::Result<_>>()?
            };
            change(&transaction, &mut order)?;
            for (place, (id, _)) in order.iter().enumerate() {
                transaction.execute("UPDATE spaces SET sort_order = ?1 WHERE id = ?2", params![place as i64, id])?;
            }
            transaction.commit()
        };
        run(&mut conn).map_err(|e| format!("The spaces could not be rearranged: {}", e))
    }

    /// Every file that is some space's cover.
    pub fn covers_in_use(&self) -> Result<Vec<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT cover_path FROM spaces WHERE cover_path IS NOT NULL")
            .map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |row| row.get(0)).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn delete_space(&self, id: &str) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let old_cover: Option<String> = conn
            .query_row(
                "SELECT cover_path FROM spaces WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .flatten();

        let deleted = conn
            .execute("DELETE FROM spaces WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        if deleted == 0 {
            return Err(format!("Space not found: {}", id));
        }
        drop(conn);
        // Close the gap in the order; a group the space was in stays.
        self.change_shelf(|_, _| Ok(()))?;
        let conn = self.conn.lock().map_err(|e| e.to_string())?;

        let _ = conn.execute(
            "UPDATE app_state
             SET active_space_id = CASE WHEN active_space_id = ?1 THEN NULL ELSE active_space_id END,
                 active_folder_id = CASE WHEN active_space_id = ?1 THEN NULL ELSE active_folder_id END,
                 active_note_id = CASE WHEN active_space_id = ?1 THEN NULL ELSE active_note_id END
             WHERE id = 1",
            params![id],
        );

        Ok(old_cover)
    }

    // --- Folders ---

    pub fn list_folders(&self, space_id: &str) -> Result<Vec<Folder>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT f.id, f.space_id, f.name, f.sort_order,
                        (SELECT COUNT(*) FROM notes n WHERE n.folder_id = f.id AND n.deleted_at IS NULL) AS note_count,
                        f.created_at, f.updated_at
                 FROM folders f
                 WHERE f.space_id = ?1
                 ORDER BY f.sort_order ASC, f.created_at ASC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map(params![space_id], |row| {
                Ok(Folder {
                    id: row.get(0)?,
                    space_id: row.get(1)?,
                    name: row.get(2)?,
                    sort_order: row.get(3)?,
                    note_count: row.get(4)?,
                    created_at: row.get(5)?,
                    updated_at: row.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?;

        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn list_all_folders(&self) -> Result<Vec<Folder>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT f.id, f.space_id, f.name, f.sort_order,
                        (SELECT COUNT(*) FROM notes n WHERE n.folder_id = f.id AND n.deleted_at IS NULL) AS note_count,
                        f.created_at, f.updated_at
                 FROM folders f
                 JOIN spaces s ON s.id = f.space_id
                 ORDER BY s.sort_order ASC, s.created_at ASC, f.sort_order ASC, f.created_at ASC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |row| {
                Ok(Folder {
                    id: row.get(0)?,
                    space_id: row.get(1)?,
                    name: row.get(2)?,
                    sort_order: row.get(3)?,
                    note_count: row.get(4)?,
                    created_at: row.get(5)?,
                    updated_at: row.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?;

        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn get_folder(&self, id: &str) -> Result<Folder, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT f.id, f.space_id, f.name, f.sort_order,
                    (SELECT COUNT(*) FROM notes n WHERE n.folder_id = f.id AND n.deleted_at IS NULL) AS note_count,
                    f.created_at, f.updated_at
             FROM folders f
             WHERE f.id = ?1",
            params![id],
            |row| {
                Ok(Folder {
                    id: row.get(0)?,
                    space_id: row.get(1)?,
                    name: row.get(2)?,
                    sort_order: row.get(3)?,
                    note_count: row.get(4)?,
                    created_at: row.get(5)?,
                    updated_at: row.get(6)?,
                })
            },
        )
        .map_err(|e| format!("Folder not found: {}", e))
    }

    pub fn create_folder(&self, space_id: &str, name: &str) -> Result<Folder, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("Folder name cannot be empty".to_string());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let max_order: i64 = conn
            .query_row(
                "SELECT COALESCE(MAX(sort_order), -1) FROM folders WHERE space_id = ?1",
                params![space_id],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;

        let id = Uuid::new_v4().to_string();
        let now = now_iso();
        let sort_order = max_order + 1;

        conn.execute(
            "INSERT INTO folders (id, space_id, name, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
            params![id, space_id, trimmed, sort_order, now],
        )
        .map_err(|e| format!("Failed to create folder: {}", e))?;

        Ok(Folder {
            id,
            space_id: space_id.to_string(),
            name: trimmed.to_string(),
            sort_order,
            note_count: 0,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn rename_folder(&self, id: &str, name: &str) -> Result<Folder, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("Folder name cannot be empty".to_string());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = now_iso();
        let updated = conn
            .execute(
                "UPDATE folders SET name = ?1, updated_at = ?2 WHERE id = ?3",
                params![trimmed, now, id],
            )
            .map_err(|e| e.to_string())?;
        if updated == 0 {
            return Err(format!("Folder not found: {}", id));
        }
        drop(conn);
        self.get_folder(id)
    }

    pub fn move_folder(&self, id: &str, target_space_id: &str) -> Result<Folder, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        let space_exists: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM spaces WHERE id = ?1)",
                params![target_space_id],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        if !space_exists {
            return Err(format!("Target space not found: {}", target_space_id));
        }

        let max_order: i64 = tx
            .query_row(
                "SELECT COALESCE(MAX(sort_order), -1) FROM folders WHERE space_id = ?1",
                params![target_space_id],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;

        let now = now_iso();
        let updated = tx
            .execute(
                "UPDATE folders SET space_id = ?1, sort_order = ?2, updated_at = ?3 WHERE id = ?4",
                params![target_space_id, max_order + 1, now, id],
            )
            .map_err(|e| e.to_string())?;
        if updated == 0 {
            return Err(format!("Folder not found: {}", id));
        }

        tx.execute(
            "UPDATE notes SET space_id = ?1 WHERE folder_id = ?2",
            params![target_space_id, id],
        )
        .map_err(|e| e.to_string())?;

        tx.commit().map_err(|e| e.to_string())?;
        drop(conn);
        self.get_folder(id)
    }

    pub fn delete_folder(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let deleted = conn
            .execute("DELETE FROM folders WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        if deleted == 0 {
            return Err(format!("Folder not found: {}", id));
        }
        let _ = conn.execute(
            "UPDATE app_state
             SET active_folder_id = CASE WHEN active_folder_id = ?1 THEN NULL ELSE active_folder_id END,
                 active_note_id = CASE WHEN active_folder_id = ?1 THEN NULL ELSE active_note_id END
             WHERE id = 1",
            params![id],
        );
        Ok(())
    }

    // --- Notes ---

    pub fn list_notes(&self, folder_id: &str) -> Result<Vec<NoteSummary>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        Self::folder_note_summaries(&conn, folder_id)
    }

    fn folder_note_summaries(conn: &Connection, folder_id: &str) -> Result<Vec<NoteSummary>, String> {
        let mut stmt = conn
            .prepare(
                "SELECT n.id, n.folder_id, n.space_id, s.name, f.name, n.title, n.content_text, n.is_pinned, n.tags_json, n.created_at, n.updated_at
                 FROM notes n
                 JOIN folders f ON f.id = n.folder_id
                 JOIN spaces s ON s.id = n.space_id
                 WHERE n.folder_id = ?1 AND n.deleted_at IS NULL
                 ORDER BY n.is_pinned DESC, n.manual_order ASC, n.updated_at DESC, n.created_at DESC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map(params![folder_id], map_note_summary_row)
            .map_err(|e| e.to_string())?;

        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn list_all_notes(&self) -> Result<Vec<NoteSummary>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT n.id, n.folder_id, n.space_id, s.name, f.name, n.title, n.content_text, n.is_pinned, n.tags_json, n.created_at, n.updated_at
                 FROM notes n
                 JOIN folders f ON f.id = n.folder_id
                 JOIN spaces s ON s.id = n.space_id
                 WHERE n.deleted_at IS NULL
                 ORDER BY n.is_pinned DESC, n.updated_at DESC, n.created_at DESC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], map_note_summary_row)
            .map_err(|e| e.to_string())?;

        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn get_note_summary(&self, id: &str) -> Result<NoteSummary, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT n.id, n.folder_id, n.space_id, s.name, f.name, n.title, n.content_text, n.is_pinned, n.tags_json, n.created_at, n.updated_at
             FROM notes n
             JOIN folders f ON f.id = n.folder_id
                              JOIN spaces s ON s.id = n.space_id
                 WHERE n.id = ?1 AND n.deleted_at IS NULL",
            params![id],
            map_note_summary_row,
        )
        .map_err(|e| format!("Note not found: {}", e))
    }

    pub fn get_note(&self, id: &str) -> Result<Note, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT id, folder_id, space_id, title, content_json, content_html, content_text, content_md, annotations_json, is_pinned, tags_json, created_at, updated_at, manual_tags_json
             FROM notes
             WHERE id = ?1 AND deleted_at IS NULL",
            params![id],
            map_note_row,
        )
        .map_err(|e| format!("Note not found: {}", e))
    }

    pub fn get_note_with_context(&self, id: &str) -> Result<(Note, String, String), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT n.id, n.folder_id, n.space_id, n.title, n.content_json, n.content_html, n.content_text, n.content_md, n.annotations_json, n.is_pinned, n.tags_json, n.created_at, n.updated_at,
                    s.name, f.name, n.manual_tags_json
             FROM notes n
             JOIN folders f ON f.id = n.folder_id
                              JOIN spaces s ON s.id = n.space_id
                 WHERE n.id = ?1 AND n.deleted_at IS NULL",
            params![id],
            |row| {
                let note = map_note_row(row)?;
                let space_name: String = row.get(13)?;
                let folder_name: String = row.get(14)?;
                Ok((note, space_name, folder_name))
            },
        )
        .map_err(|e| format!("Note not found: {}", e))
    }

    pub fn list_all_notes_with_context(&self) -> Result<Vec<(Note, String, String)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT n.id, n.folder_id, n.space_id, n.title, n.content_json, n.content_html, n.content_text, n.content_md, n.annotations_json, n.is_pinned, n.tags_json, n.created_at, n.updated_at,
                        s.name, f.name, n.manual_tags_json
                 FROM notes n
                 JOIN folders f ON f.id = n.folder_id
                 JOIN spaces s ON s.id = n.space_id
                 WHERE n.deleted_at IS NULL",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |row| {
                let note = map_note_row(row)?;
                let space_name: String = row.get(13)?;
                let folder_name: String = row.get(14)?;
                Ok((note, space_name, folder_name))
            })
            .map_err(|e| e.to_string())?;

        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn list_space_notes_with_folder(
        &self,
        space_id: &str,
    ) -> Result<(String, Vec<(Note, String)>), String> {
        let space = self.get_space(space_id)?;
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT n.id, n.folder_id, n.space_id, n.title, n.content_json, n.content_html, n.content_text, n.content_md, n.annotations_json, n.is_pinned, n.tags_json, n.created_at, n.updated_at,
                        f.name, n.manual_tags_json
                 FROM notes n
                 JOIN folders f ON f.id = n.folder_id
                 WHERE n.space_id = ?1 AND n.deleted_at IS NULL
                 ORDER BY f.sort_order ASC, n.updated_at DESC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map(params![space_id], |row| {
                let note = map_note_row(row)?;
                let folder_name: String = row.get(13)?;
                Ok((note, folder_name))
            })
            .map_err(|e| e.to_string())?;

        let notes = rows
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok((space.name, notes))
    }

    pub fn create_note(&self, folder_id: &str, title: Option<String>) -> Result<Note, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let space_id: String = conn
            .query_row(
                "SELECT space_id FROM folders WHERE id = ?1",
                params![folder_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Folder not found: {}", e))?;

        let id = Uuid::new_v4().to_string();
        let now = now_iso();
        let final_title = title.unwrap_or_else(|| "Untitled".to_string());
        let empty_json = r#"{"type":"doc","content":[{"type":"paragraph"}]}"#.to_string();
        let empty_html = "<p></p>".to_string();
        let empty_text = String::new();
        let empty_md = String::new();
        let empty_annotations = "[]".to_string();
        let empty_tags = "[]".to_string();

        conn.execute(
            "INSERT INTO notes (id, folder_id, space_id, title, content_json, content_html, content_text, content_md, annotations_json, is_pinned, tags_json, created_at, updated_at, manual_tags_json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, ?10, ?11, ?11, '[]')",
            params![
                id,
                folder_id,
                space_id,
                final_title,
                empty_json,
                empty_html,
                empty_text,
                empty_md,
                empty_annotations,
                empty_tags,
                now
            ],
        )
        .map_err(|e| format!("Failed to create note: {}", e))?;

        Ok(Note {
            id,
            folder_id: folder_id.to_string(),
            space_id,
            title: final_title,
            content_json: empty_json,
            content_html: empty_html,
            content_text: empty_text,
            content_md: empty_md,
            annotations_json: empty_annotations,
            is_pinned: false,
            tags_json: empty_tags,
            manual_tags_json: Some("[]".into()),
            created_at: now.clone(),
            updated_at: now,
        })
    }

    /// How a note's title looks, as saved by the app. Empty means plain.
    pub fn get_title_style(&self, note_id: &str) -> Result<String, String> {
        let found = self.lock_connection()?.query_row(
            "SELECT style FROM note_title_styles WHERE note_id = ?1",
            [note_id],
            |row| row.get::<_, String>(0),
        );
        match found {
            Ok(style) => Ok(style),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(String::new()),
            Err(error) => Err(error.to_string()),
        }
    }

    pub fn set_title_style(&self, note_id: &str, style: &str) -> Result<(), String> {
        if !style.is_empty()
            && (style.len() > 200 || !serde_json::from_str::<serde_json::Value>(style).is_ok_and(|value| value.is_object()))
        {
            return Err("That title style is not valid.".to_string());
        }
        let conn = self.lock_connection()?;
        if style.is_empty() {
            conn.execute("DELETE FROM note_title_styles WHERE note_id = ?1", [note_id])
        } else {
            conn.execute(
                "INSERT INTO note_title_styles (note_id, style) VALUES (?1, ?2)
                 ON CONFLICT(note_id) DO UPDATE SET style = excluded.style",
                [note_id, style],
            )
        }
        .map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn update_note(
        &self,
        id: &str,
        title: &str,
        content_json: &str,
        content_html: &str,
        content_text: &str,
        content_md: Option<&str>,
        annotations_json: Option<&str>,
        tags_json: Option<&str>,
        manual_tags_json: Option<&str>,
    ) -> Result<Note, String> {
        if let Some(tags) = manual_tags_json {
            serde_json::from_str::<Vec<String>>(tags)
                .map_err(|_| "Manual tags must be a list of strings".to_string())?;
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = now_iso();

        // Keep a bounded, throttled history of the note as it was before this save.
        let previous: Option<(
            String,
            String,
            String,
            String,
            String,
            String,
            String,
        )> = conn
            .query_row(
                "SELECT title, content_json, content_html, content_text, content_md, annotations_json, tags_json
                 FROM notes
                 WHERE id = ?1 AND deleted_at IS NULL",
                params![id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if let Some((old_title, old_json, old_html, old_text, old_md, old_ann, old_tags)) = previous {
            let content_changed = old_json != content_json || old_text != content_text;
            if content_changed {
                // At most one automatic snapshot every five minutes per note.
                let cutoff = (Utc::now() - Duration::minutes(5)).to_rfc3339();
                let latest: Option<String> = conn
                    .query_row(
                        "SELECT created_at FROM note_revisions WHERE note_id = ?1 ORDER BY created_at DESC LIMIT 1",
                        params![id],
                        |row| row.get(0),
                    )
                    .optional()
                    .map_err(|e| e.to_string())?;
                let should_snapshot = latest.map(|stamp| stamp < cutoff).unwrap_or(true);
                if should_snapshot {
                    conn.execute(
                        "INSERT INTO note_revisions (id, note_id, title, content_json, content_html, content_text, content_md, annotations_json, tags_json, created_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                        params![
                            Uuid::new_v4().to_string(),
                            id,
                            old_title,
                            old_json,
                            old_html,
                            old_text,
                            old_md,
                            old_ann,
                            old_tags,
                            now
                        ],
                    )
                    .map_err(|e| e.to_string())?;
                    prune_revisions(&conn, id)?;
                }
            }
        }

        let updated = conn
            .execute(
                "UPDATE notes
                 SET title = ?1,
                     content_json = ?2,
                     content_html = ?3,
                     content_text = ?4,
                     content_md = COALESCE(?5, content_md),
                     annotations_json = COALESCE(?6, annotations_json),
                     tags_json = CASE
                       WHEN ?7 IS NULL THEN tags_json
                       WHEN ?10 IS NULL AND manual_tags_json IS NOT NULL AND manual_tags_json != '[]'
                            AND json_valid(?7) THEN (
                            SELECT json_group_array(value) FROM (
                                SELECT value FROM json_each(?7)
                                UNION SELECT value FROM json_each(notes.manual_tags_json)
                            )
                       ) ELSE ?7 END,
                     manual_tags_json = COALESCE(?10, manual_tags_json),
                     updated_at = ?8
                 WHERE id = ?9 AND deleted_at IS NULL",
                params![
                    title,
                    content_json,
                    content_html,
                    content_text,
                    content_md,
                    annotations_json,
                    tags_json,
                    now,
                    id,
                    manual_tags_json
                ],
            )
            .map_err(|e| e.to_string())?;
        if updated == 0 {
            return Err(format!("Note not found: {}", id));
        }
        drop(conn);
        self.get_note(id)
    }

    pub fn toggle_pin_note(&self, id: &str, pinned: bool) -> Result<NoteSummary, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let pinned_int: i64 = if pinned { 1 } else { 0 };
        let updated = conn
            .execute(
                "UPDATE notes SET is_pinned = ?1 WHERE id = ?2 AND deleted_at IS NULL",
                params![pinned_int, id],
            )
            .map_err(|e| e.to_string())?;
        if updated == 0 {
            return Err(format!("Note not found: {}", id));
        }
        drop(conn);
        self.get_note_summary(id)
    }

    pub fn move_note_relative(
        &self,
        folder_id: &str,
        note_id: &str,
        target_id: &str,
        after: bool,
    ) -> Result<(Vec<NoteSummary>, bool), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let mut notes = Self::folder_note_summaries(&tx, folder_id)?;
        let from = notes.iter().position(|n| n.id == note_id)
            .ok_or("The note is no longer in this folder")?;
        let target = notes.iter().position(|n| n.id == target_id)
            .ok_or("The destination note is no longer in this folder")?;
        let target_pinned = notes[target].is_pinned;
        let pin_changed = notes[from].is_pinned != target_pinned;
        let insert_at = target + usize::from(after) - usize::from(from < target);
        if from == target || (from == insert_at && !pin_changed) {
            return Ok((notes, false));
        }
        let mut moving = notes.remove(from);
        moving.is_pinned = target_pinned;
        notes.insert(insert_at, moving);

        tx.execute("UPDATE folders SET has_manual_order = 1 WHERE id = ?1", [folder_id])
            .map_err(|e| e.to_string())?;
        {
            let mut update = tx.prepare(
                "UPDATE notes SET manual_order = ?1, is_pinned = ?2 WHERE id = ?3
                 AND (manual_order IS NOT ?1 OR is_pinned != ?2)",
            ).map_err(|e| e.to_string())?;
            for (rank, note) in notes.iter().enumerate() {
                update.execute(params![rank as i64, note.is_pinned, &note.id])
                    .map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok((notes, pin_changed))
    }

    pub fn move_note(&self, id: &str, target_folder_id: &str) -> Result<Note, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let target_space_id: String = conn
            .query_row(
                "SELECT space_id FROM folders WHERE id = ?1",
                params![target_folder_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Target folder not found: {}", e))?;

        let now = now_iso();
        let updated = conn
            .execute(
                "UPDATE notes SET folder_id = ?1, space_id = ?2, updated_at = ?3 WHERE id = ?4 AND deleted_at IS NULL",
                params![target_folder_id, target_space_id, now, id],
            )
            .map_err(|e| e.to_string())?;
        if updated == 0 {
            return Err(format!("Note not found: {}", id));
        }
        drop(conn);
        self.get_note(id)
    }

    pub fn delete_note(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = now_iso();
        let deleted = conn
            .execute(
                "UPDATE notes
                 SET deleted_at = ?1, is_pinned = 0
                 WHERE id = ?2 AND deleted_at IS NULL",
                params![now, id],
            )
            .map_err(|e| e.to_string())?;
        if deleted == 0 {
            return Err(format!("Note not found: {}", id));
        }
        let _ = conn.execute(
            "UPDATE app_state
             SET active_note_id = CASE WHEN active_note_id = ?1 THEN NULL ELSE active_note_id END
             WHERE id = 1",
            params![id],
        );
        Ok(())
    }

    /// Notes waiting in Trash, newest deletion first.
    pub fn list_trash(&self) -> Result<Vec<TrashItem>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT n.id, n.folder_id, n.space_id, s.name, f.name, n.title, n.content_text, n.deleted_at
                 FROM notes n
                 JOIN folders f ON f.id = n.folder_id
                 JOIN spaces s ON s.id = n.space_id
                 WHERE n.deleted_at IS NOT NULL
                 ORDER BY n.deleted_at DESC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |row| {
                let content_text: String = row.get(6)?;
                Ok(TrashItem {
                    id: row.get(0)?,
                    folder_id: row.get(1)?,
                    space_id: row.get(2)?,
                    space_name: row.get(3)?,
                    folder_name: row.get(4)?,
                    title: row.get(5)?,
                    excerpt: make_excerpt(&content_text, 140),
                    deleted_at: row.get(7)?,
                })
            })
            .map_err(|e| e.to_string())?;

        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn restore_note(&self, id: &str) -> Result<Note, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let restored = conn
            .execute(
                "UPDATE notes SET deleted_at = NULL, updated_at = ?1
                 WHERE id = ?2 AND deleted_at IS NOT NULL",
                params![now_iso(), id],
            )
            .map_err(|e| e.to_string())?;
        if restored == 0 {
            return Err(format!("Note not found in Trash: {}", id));
        }
        drop(conn);
        self.get_note(id)
    }

    pub fn purge_note(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let deleted = conn
            .execute(
                "DELETE FROM notes WHERE id = ?1 AND deleted_at IS NOT NULL",
                params![id],
            )
            .map_err(|e| e.to_string())?;
        if deleted == 0 {
            return Err(format!("Note not found in Trash: {}", id));
        }
        Ok(())
    }

    pub fn empty_trash(&self) -> Result<usize, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM notes WHERE deleted_at IS NOT NULL",
                [],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM notes WHERE deleted_at IS NOT NULL", [])
            .map_err(|e| e.to_string())?;
        Ok(count as usize)
    }

    pub fn list_note_revisions(
        &self,
        note_id: &str,
    ) -> Result<Vec<NoteRevisionSummary>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT r.id, r.note_id, r.title, r.content_text, r.created_at
                 FROM note_revisions r
                 JOIN notes n ON n.id = r.note_id
                 WHERE r.note_id = ?1 AND n.deleted_at IS NULL
                 ORDER BY r.created_at DESC
                 LIMIT 1000",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map(params![note_id], |row| {
                let text: String = row.get(3)?;
                Ok(NoteRevisionSummary {
                    id: row.get(0)?,
                    note_id: row.get(1)?,
                    title: row.get(2)?,
                    preview: make_excerpt(&text, 180),
                    word_count: text.split_whitespace().count() as i64,
                    created_at: row.get(4)?,
                })
            })
            .map_err(|e| e.to_string())?;

        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn get_note_revision(&self, note_id: &str, revision_id: &str) -> Result<NoteRevision, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT r.id, r.title, r.content_json, r.content_html
             FROM note_revisions r JOIN notes n ON n.id = r.note_id
             WHERE r.id = ?1 AND r.note_id = ?2 AND n.deleted_at IS NULL",
            params![revision_id, note_id],
            |row| Ok(NoteRevision { id: row.get(0)?, title: row.get(1)?, content_json: row.get(2)?, content_html: row.get(3)? }),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "That version is no longer there.".to_string())
    }

    pub fn restore_note_revision(
        &self,
        note_id: &str,
        revision_id: &str,
    ) -> Result<Note, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        let current: Option<(
            String,
            String,
            String,
            String,
            String,
            String,
            String,
        )> = tx
            .query_row(
                "SELECT title, content_json, content_html, content_text, content_md, annotations_json, tags_json
                 FROM notes WHERE id = ?1 AND deleted_at IS NULL",
                params![note_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some((cur_title, cur_json, cur_html, cur_text, cur_md, cur_ann, cur_tags)) = current
        else {
            return Err(format!("Note not found: {}", note_id));
        };

        let revision: Option<(
            String,
            String,
            String,
            String,
            String,
            String,
            String,
        )> = tx
            .query_row(
                "SELECT title, content_json, content_html, content_text, content_md, annotations_json, tags_json
                 FROM note_revisions WHERE id = ?1 AND note_id = ?2",
                params![revision_id, note_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some((rev_title, rev_json, rev_html, rev_text, rev_md, rev_ann, rev_tags)) = revision
        else {
            return Err("Revision not found".to_string());
        };

        let now = now_iso();
        // Preserve the state being replaced so restore itself is reversible.
        tx.execute(
            "INSERT INTO note_revisions (id, note_id, title, content_json, content_html, content_text, content_md, annotations_json, tags_json, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                Uuid::new_v4().to_string(),
                note_id,
                cur_title,
                cur_json,
                cur_html,
                cur_text,
                cur_md,
                cur_ann,
                cur_tags,
                now
            ],
        )
        .map_err(|e| e.to_string())?;

        let updated = tx
            .execute(
                "UPDATE notes
                 SET title = ?1,
                     content_json = ?2,
                     content_html = ?3,
                     content_text = ?4,
                     content_md = ?5,
                     annotations_json = ?6,
                     tags_json = ?7,
                     updated_at = ?8
                 WHERE id = ?9 AND deleted_at IS NULL",
                params![
                    rev_title,
                    rev_json,
                    rev_html,
                    rev_text,
                    rev_md,
                    rev_ann,
                    rev_tags,
                    now,
                    note_id
                ],
            )
            .map_err(|e| e.to_string())?;
        if updated == 0 {
            return Err(format!("Note not found: {}", note_id));
        }

        prune_revisions(&tx, note_id)?;
        tx.commit().map_err(|e| e.to_string())?;
        drop(conn);
        self.get_note(note_id)
    }

    // --- Search ---

    pub fn search_notes(
        &self,
        query: &str,
        space_id: Option<&str>,
    ) -> Result<Vec<SearchResult>, String> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }

        let pattern = format!("%{}%", trimmed.to_lowercase());
        let conn = self.conn.lock().map_err(|e| e.to_string())?;

        let sql = if space_id.is_some() {
            "SELECT n.id, n.folder_id, n.space_id, s.name, f.name, n.title, n.content_text, n.updated_at
             FROM notes n
             JOIN folders f ON f.id = n.folder_id
             JOIN spaces s ON s.id = n.space_id
             WHERE n.space_id = ?2
               AND n.deleted_at IS NULL
               AND (LOWER(n.title) LIKE ?1 OR LOWER(n.content_text) LIKE ?1 OR LOWER(n.content_md) LIKE ?1 OR LOWER(n.tags_json) LIKE ?1)
             ORDER BY
               CASE WHEN LOWER(n.title) LIKE ?1 THEN 0 ELSE 1 END,
               n.is_pinned DESC,
               n.updated_at DESC
             LIMIT 50"
        } else {
            "SELECT n.id, n.folder_id, n.space_id, s.name, f.name, n.title, n.content_text, n.updated_at
             FROM notes n
             JOIN folders f ON f.id = n.folder_id
             JOIN spaces s ON s.id = n.space_id
             WHERE n.deleted_at IS NULL
               AND (LOWER(n.title) LIKE ?1 OR LOWER(n.content_text) LIKE ?1 OR LOWER(n.content_md) LIKE ?1 OR LOWER(n.tags_json) LIKE ?1)
             ORDER BY
               CASE WHEN LOWER(n.title) LIKE ?1 THEN 0 ELSE 1 END,
               n.is_pinned DESC,
               n.updated_at DESC
             LIMIT 50"
        };

        let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
        let map_row = |row: &rusqlite::Row<'_>| {
            let content_text: String = row.get(6)?;
            Ok(SearchResult {
                note_id: row.get(0)?,
                folder_id: row.get(1)?,
                space_id: row.get(2)?,
                space_name: row.get(3)?,
                folder_name: row.get(4)?,
                title: row.get(5)?,
                snippet: make_snippet(&content_text, trimmed),
                updated_at: row.get(7)?,
            })
        };

        let rows = if let Some(sid) = space_id {
            stmt.query_map(params![pattern, sid], map_row)
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        } else {
            stmt.query_map(params![pattern], map_row)
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };

        Ok(rows)
    }

    // --- Daily journal (hidden from folders and search) ---

    pub fn get_daily_entry(&self, date: &str) -> Result<DailyEntry, String> {
        if !is_valid_daily_date(date) {
            return Err("Invalid date".into());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let found = conn
            .query_row(
                "SELECT date, body, goals_json, plan_json, updated_at FROM daily_entries WHERE date = ?1",
                params![date],
                |row| {
                    Ok(DailyEntry {
                        date: row.get(0)?,
                        body: row.get(1)?,
                        goals_json: row.get(2)?,
                        plan_json: row.get(3)?,
                        updated_at: row.get(4)?,
                    })
                },
            )
            .optional()
            .map_err(|e| e.to_string())?;
        Ok(found.unwrap_or(DailyEntry {
            date: date.to_string(),
            body: String::new(),
            goals_json: "[]".into(),
            plan_json: "[]".into(),
            updated_at: String::new(),
        }))
    }

    /// Saves a day. An empty page (no text, no goals) is removed so the day is not marked.
    pub fn save_daily_entry(
        &self,
        date: &str,
        body: &str,
        goals_json: &str,
        plan_json: &str,
    ) -> Result<DailyEntry, String> {
        if !is_valid_daily_date(date) {
            return Err("Invalid date".into());
        }
        let is_empty_list = |s: &str| s.trim().is_empty() || s.trim() == "[]";
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        if body.trim().is_empty() && is_empty_list(goals_json) && is_empty_list(plan_json) {
            conn.execute("DELETE FROM daily_entries WHERE date = ?1", params![date])
                .map_err(|e| e.to_string())?;
            return Ok(DailyEntry {
                date: date.to_string(),
                body: String::new(),
                goals_json: "[]".into(),
                plan_json: "[]".into(),
                updated_at: String::new(),
            });
        }
        let year: i64 = date[0..4].parse().map_err(|_| "Invalid date".to_string())?;
        let month: i64 = date[5..7].parse().map_err(|_| "Invalid date".to_string())?;
        let day: i64 = date[8..10].parse().map_err(|_| "Invalid date".to_string())?;
        let updated_at = now_iso();
        conn.execute(
            "INSERT INTO daily_entries (date, year, month, day, body, goals_json, plan_json, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(date) DO UPDATE SET
               body = excluded.body,
               goals_json = excluded.goals_json,
               plan_json = excluded.plan_json,
               updated_at = excluded.updated_at",
            params![date, year, month, day, body, goals_json, plan_json, updated_at],
        )
        .map_err(|e| e.to_string())?;
        Ok(DailyEntry {
            date: date.to_string(),
            body: body.to_string(),
            goals_json: goals_json.to_string(),
            plan_json: plan_json.to_string(),
            updated_at,
        })
    }

    /// Days between `from` and `to` (inclusive) that have writing, newest first.
    /// Only journal text counts here, not habit checks or old goals.
    pub fn list_journal(&self, from: &str, to: &str, limit: u32) -> Result<Vec<JournalDay>, String> {
        if !is_valid_daily_date(from) || !is_valid_daily_date(to) {
            return Err("Invalid date".into());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT date, body FROM daily_entries
                 WHERE date >= ?1 AND date <= ?2 AND trim(body) <> ''
                 ORDER BY date DESC LIMIT ?3",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![from, to, limit.min(400)], |row| {
                let date: String = row.get(0)?;
                let body: String = row.get(1)?;
                let preview = body.split_whitespace().take(24).collect::<Vec<_>>().join(" ");
                let words = body.split_whitespace().count() as u32;
                Ok(JournalDay { date, preview, words })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    /// Dates (YYYY-MM-DD) that have a saved page in the given month.
    pub fn list_daily_dates(&self, year: i32, month: u32) -> Result<Vec<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT date FROM daily_entries WHERE year = ?1 AND month = ?2
                 UNION
                 SELECT date FROM habit_checks WHERE substr(date, 1, 4) = ?3 AND substr(date, 6, 2) = ?4
                 ORDER BY date",
            )
            .map_err(|e| e.to_string())?;
        let year_text = format!("{:04}", year);
        let month_text = format!("{:02}", month);
        let rows = stmt
            .query_map(params![year, month, year_text, month_text], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    // --- Habits ---

    pub fn get_routine_window(&self) -> Result<RoutineWindow, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT start_min, duration_min FROM routine_window WHERE id = 1",
            [],
            |row| {
                Ok(RoutineWindow {
                    start_min: row.get(0)?,
                    duration_min: row.get(1)?,
                })
            },
        )
        .map_err(|e| e.to_string())
    }

    pub fn set_routine_window(&self, start_min: i64, duration_min: i64) -> Result<(), String> {
        validate_habit_time(Some(start_min), Some(duration_min))?;
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE routine_window SET start_min = ?1, duration_min = ?2 WHERE id = 1",
            params![start_min, duration_min],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn create_habit(
        &self,
        name: &str,
        time_min: i64,
        color: &str,
        duration_min: i64,
    ) -> Result<String, String> {
        let clean = name.trim();
        if clean.is_empty() {
            return Err("Habit name cannot be empty".into());
        }
        validate_habit_time(Some(time_min), Some(duration_min))?;
        let color = clean_habit_color(color);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let next_order: i64 = conn
            .query_row("SELECT COALESCE(MAX(sort_order), -1) + 1 FROM habits", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        let id = Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO habits (id, name, sort_order, created_at, time_min, color, duration_min)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![id, clean, next_order, now_iso(), time_min, color, duration_min],
        )
        .map_err(|e| e.to_string())?;
        Ok(id)
    }

    /// Changes only the fields that are given.
    pub fn update_habit(
        &self,
        id: &str,
        name: Option<&str>,
        time_min: Option<i64>,
        color: Option<&str>,
        duration_min: Option<i64>,
    ) -> Result<(), String> {
        let name = name.map(str::trim);
        if name == Some("") {
            return Err("Habit name cannot be empty".into());
        }
        validate_habit_time(time_min, duration_min)?;
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let changed = conn
            .execute(
                "UPDATE habits SET name = coalesce(?2, name), time_min = coalesce(?3, time_min),
                 color = coalesce(?4, color), duration_min = coalesce(?5, duration_min) WHERE id = ?1",
                params![id, name, time_min, color.map(clean_habit_color), duration_min],
            )
            .map_err(|e| e.to_string())?;
        if changed == 0 {
            return Err("Habit no longer exists".into());
        }
        Ok(())
    }

    /// Split a recurring interval without detaching the original block's completion history.
    pub fn split_habit(
        &self,
        id: &str,
        first_minutes: i64,
        second_name: &str,
    ) -> Result<String, String> {
        let name = second_name.trim();
        if name.is_empty() {
            return Err("Habit name cannot be empty".into());
        }
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let (start, duration, color): (i64, i64, String) = tx
            .query_row(
                "SELECT time_min, duration_min, color FROM habits WHERE id = ?1",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .ok_or("Habit no longer exists")?;
        if !(1..duration).contains(&first_minutes) {
            return Err("Each part of the split must last at least one minute".into());
        }
        let second_id = Uuid::new_v4().to_string();
        tx.execute(
            "UPDATE habits SET duration_min = ?2 WHERE id = ?1",
            params![id, first_minutes],
        )
        .map_err(|e| e.to_string())?;
        let second_start = (start + first_minutes) % 1440;
        let second_duration = duration - first_minutes;
        tx.execute(
            "INSERT INTO habits (id, name, created_at, time_min, duration_min, color, sort_order)
             SELECT ?1, ?2, ?3, ?4, ?5, ?6, coalesce(max(sort_order), -1) + 1 FROM habits",
            params![second_id, name, now_iso(), second_start, second_duration, color],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(second_id)
    }

    /// Moves blocks into `ordered_ids` order. The existing time slots stay put and are
    /// handed out in order, so dragging a block swaps it into the slot it lands on.
    pub fn reorder_habits(&self, ordered_ids: &[String]) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let mut times: Vec<i64> = Vec::with_capacity(ordered_ids.len());
        for id in ordered_ids {
            let t: i64 = tx
                .query_row("SELECT time_min FROM habits WHERE id = ?1", params![id], |r| r.get(0))
                .map_err(|e| e.to_string())?;
            times.push(t);
        }
        times.sort_unstable();
        for (i, id) in ordered_ids.iter().enumerate() {
            tx.execute(
                "UPDATE habits SET time_min = ?1, sort_order = ?2 WHERE id = ?3",
                params![times[i], i as i64, id],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_habit(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM habit_checks WHERE habit_id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM habits WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn set_habit_check(&self, date: &str, habit_id: &str, done: bool) -> Result<(), String> {
        if !is_valid_daily_date(date) {
            return Err("Invalid date".into());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        if done {
            conn.execute(
                "INSERT OR IGNORE INTO habit_checks (habit_id, date) VALUES (?1, ?2)",
                params![habit_id, date],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "DELETE FROM habit_checks WHERE habit_id = ?1 AND date = ?2",
                params![habit_id, date],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Every habit with its checked state for `date` and the streak ending there.
    pub fn get_habits_for_day(&self, date: &str) -> Result<Vec<HabitStatus>, String> {
        if !is_valid_daily_date(date) {
            return Err("Invalid date".into());
        }
        let day = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
            .map_err(|_| "Invalid date".to_string())?;
        let conn = self.conn.lock().map_err(|e| e.to_string())?;

        let habits: Vec<(String, String, i64, String, i64)> = {
            let mut stmt = conn
                .prepare(
                    "SELECT id, name, time_min, color, duration_min FROM habits
                     ORDER BY time_min, sort_order, created_at",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, i64>(4)?,
                    ))
                })
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            rows
        };

        let mut out = Vec::with_capacity(habits.len());
        for (id, name, time_min, color, duration_min) in habits {
            let mut stmt = conn
                .prepare("SELECT date FROM habit_checks WHERE habit_id = ?1")
                .map_err(|e| e.to_string())?;
            let checked: std::collections::HashSet<String> = stmt
                .query_map(params![id], |row| row.get::<_, String>(0))
                .map_err(|e| e.to_string())?
                .collect::<Result<_, _>>()
                .map_err(|e| e.to_string())?;

            let done = checked.contains(date);
            let mut cursor = if done { day } else { day - chrono::Duration::days(1) };
            let mut streak = 0i64;
            while checked.contains(&cursor.format("%Y-%m-%d").to_string()) {
                streak += 1;
                cursor -= chrono::Duration::days(1);
            }
            out.push(HabitStatus { id, name, time_min, duration_min, color, done, streak });
        }
        Ok(out)
    }

    // --- App State ---

    pub fn get_app_state(&self) -> Result<AppState, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let state = conn
            .query_row(
                "SELECT active_space_id, active_folder_id, active_note_id, theme, editor_mode FROM app_state WHERE id = 1",
                [],
                |row| {
                    let theme: String = row.get(3)?;
                    let editor_mode: String = row.get(4)?;
                    Ok(AppState {
                        active_space_id: row.get(0)?,
                        active_folder_id: row.get(1)?,
                        active_note_id: row.get(2)?,
                        theme: normalize_theme(&theme),
                        editor_mode: normalize_editor_mode(&editor_mode),
                    })
                },
            )
            .optional()
            .map_err(|e| e.to_string())?;

        Ok(state.unwrap_or(AppState {
            active_space_id: None,
            active_folder_id: None,
            active_note_id: None,
            theme: "warm".to_string(),
            editor_mode: "rich".to_string(),
        }))
    }

    pub fn set_app_state(
        &self,
        active_space_id: Option<String>,
        active_folder_id: Option<String>,
        active_note_id: Option<String>,
        theme: Option<String>,
        editor_mode: Option<String>,
    ) -> Result<AppState, String> {
        let existing = self.get_app_state()?;
        let final_theme = theme
            .as_deref()
            .map(normalize_theme)
            .unwrap_or(existing.theme);
        let final_mode = editor_mode
            .as_deref()
            .map(normalize_editor_mode)
            .unwrap_or(existing.editor_mode);

        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR REPLACE INTO app_state (id, active_space_id, active_folder_id, active_note_id, theme, editor_mode)
             VALUES (1, ?1, ?2, ?3, ?4, ?5)",
            params![
                active_space_id,
                active_folder_id,
                active_note_id,
                final_theme,
                final_mode
            ],
        )
        .map_err(|e| e.to_string())?;

        Ok(AppState {
            active_space_id,
            active_folder_id,
            active_note_id,
            theme: final_theme,
            editor_mode: final_mode,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seeds_once_on_first_launch_and_never_reseeds() {
        let db = Database::open_in_memory().unwrap();
        let spaces = db.list_spaces().unwrap();
        assert_eq!(spaces.len(), 1);
        assert_eq!(spaces[0].name, "Personal");

        let folders = db.list_folders(&spaces[0].id).unwrap();
        assert_eq!(folders.len(), 1);
        assert_eq!(folders[0].name, "General");
        assert_eq!(folders[0].note_count, 1);

        let notes = db.list_notes(&folders[0].id).unwrap();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].title, "Welcome to Margin Ant");
        assert_eq!(notes[0].space_name, "Personal");
        assert_eq!(notes[0].folder_name, "General");

        let state = db.get_app_state().unwrap();
        assert_eq!(state.active_space_id.as_deref(), Some(spaces[0].id.as_str()));
        assert_eq!(
            state.active_folder_id.as_deref(),
            Some(folders[0].id.as_str())
        );
        assert_eq!(state.active_note_id.as_deref(), Some(notes[0].id.as_str()));
        assert_eq!(state.theme, "warm");
        assert_eq!(state.editor_mode, "rich");
    }

    #[test]
    fn a_space_keeps_its_cover_and_framing_until_they_are_changed() {
        let db = Database::open_in_memory().unwrap();
        let frame = Some(r#"{"x":10,"y":50,"zoom":2,"fit":"fill"}"#.to_string());
        let (space, replaced) = db.save_space(None, "  Trips ", Some("cover-a.gif".into()), frame.clone()).unwrap();
        assert_eq!((space.name.as_str(), replaced), ("Trips", None));
        assert_eq!(space.cover_frame, frame);
        // The same cover with new framing replaces no file.
        let (space, replaced) = db.save_space(Some(&space.id), "Journeys", Some("cover-a.gif".into()), None).unwrap();
        assert_eq!((space.name.as_str(), replaced, space.cover_frame.clone()), ("Journeys", None, None));
        let (space, replaced) = db.save_space(Some(&space.id), "Journeys", Some("cover-b.mp4".into()), frame.clone()).unwrap();
        assert_eq!(replaced.as_deref(), Some("cover-a.gif"));
        assert_eq!(db.get_space(&space.id).unwrap().cover_frame, frame);
        assert_eq!(db.covers_in_use().unwrap(), vec!["cover-b.mp4".to_string()]);
        // Without a cover there is nothing to frame.
        let (space, replaced) = db.save_space(Some(&space.id), "Journeys", None, frame).unwrap();
        assert_eq!(replaced.as_deref(), Some("cover-b.mp4"));
        assert!(space.cover_url.is_none() && space.cover_frame.is_none());
        assert!(db.save_space(Some("missing"), "X", None, None).is_err());
        assert!(db.save_space(None, "   ", None, None).is_err());
        assert!(db.save_space(None, "Big", Some("cover-c.png".into()), Some("x".repeat(500))).is_err());
    }

    #[test]
    fn spaces_stay_in_the_order_they_were_dragged_into() {
        let db = Database::open_in_memory().unwrap();
        let ids = |db: &Database| db.list_spaces().unwrap().into_iter().map(|s| s.id).collect::<Vec<_>>();
        db.create_space("East", None).unwrap();
        db.create_space("West", None).unwrap();
        let before = ids(&db);
        let wanted = vec![before[2].clone(), before[0].clone(), before[1].clone()];
        db.reorder_spaces(&wanted).unwrap();
        assert_eq!(ids(&db), wanted);
        // A new space joins at the end.
        let north = db.create_space("North", None).unwrap();
        assert_eq!(ids(&db).last(), Some(&north.id));
        // A list that does not name every space exactly once changes nothing.
        let now = ids(&db);
        for wrong in [vec![now[0].clone()], vec![now[0].clone(); now.len()], [&now[..3], &["missing".to_string()]].concat()] {
            assert!(db.reorder_spaces(&wrong).is_err());
        }
        assert_eq!(ids(&db), now);
    }

    // Space names in order, with each stacked one marked by a plus.
    fn shelf(db: &Database) -> String {
        db.list_spaces().unwrap().iter().map(|s| format!("{}{}", s.name, if s.stack_id.is_some() { "+" } else { "" })).collect::<Vec<_>>().join(" ")
    }

    fn four(db: &Database) -> Vec<String> {
        for name in ["East", "West", "North"] {
            db.create_space(name, None).unwrap();
        }
        db.list_spaces().unwrap().into_iter().map(|s| s.id).collect()
    }

    #[test]
    fn dragging_one_space_onto_another_stacks_them_beside_each_other() {
        let db = Database::open_in_memory().unwrap();
        let id = four(&db);
        db.stack_spaces(&id[1], &id[3]).unwrap();
        assert_eq!(shelf(&db), "Personal East+ North+ West");
        db.stack_spaces(&id[1], &id[0]).unwrap();
        assert_eq!(shelf(&db), "East+ North+ Personal+ West");
        let stacks = db.list_stacks().unwrap();
        assert_eq!((stacks.len(), stacks[0].name.as_str()), (1, "Stack"));
        db.rename_stack(&stacks[0].id, "  Trips ").unwrap();
        assert_eq!(db.list_stacks().unwrap()[0].name, "Trips");
        assert!(db.rename_stack(&stacks[0].id, "   ").is_err());
        assert!(db.rename_stack("missing", "X").is_err());
        assert!(db.stack_spaces(&id[1], &id[1]).is_err());
        assert!(db.stack_spaces(&id[1], "missing").is_err());
    }

    #[test]
    fn a_group_stays_however_few_spaces_are_left_in_it() {
        let db = Database::open_in_memory().unwrap();
        let id = four(&db);
        db.stack_spaces(&id[1], &id[3]).unwrap();
        db.stack_spaces(&id[1], &id[0]).unwrap();
        // Taken out, a space sits just after the group.
        db.unstack_space(&id[3]).unwrap();
        assert_eq!(shelf(&db), "East+ Personal+ North West");
        db.unstack_space(&id[0]).unwrap();
        assert_eq!(shelf(&db), "East+ Personal North West");
        assert_eq!(db.list_stacks().unwrap().len(), 1);
        db.unstack_space(&id[1]).unwrap();
        assert!(!shelf(&db).contains('+'));
        // Now empty, the group is still there, as is one whose last space was deleted or archived.
        assert_eq!(db.list_stacks().unwrap().len(), 1);
        let group = db.list_stacks().unwrap()[0].id.clone();
        db.add_space_to_stack(&id[0], &group).unwrap();
        db.delete_space(&id[0]).unwrap();
        assert_eq!(db.list_stacks().unwrap().len(), 1);
        db.add_space_to_stack(&id[1], &group).unwrap();
        db.set_space_archived(&id[1], true).unwrap();
        assert_eq!(db.list_stacks().unwrap().len(), 1);
        // Deleting a group sets its spaces free, side by side.
        db.add_space_to_stack(&id[2], &group).unwrap();
        db.add_space_to_stack(&id[3], &group).unwrap();
        db.dissolve_stack(&group).unwrap();
        assert!(db.list_stacks().unwrap().is_empty() && !shelf(&db).contains('+'));
    }

    #[test]
    fn a_group_is_made_with_a_name_and_filled_one_space_at_a_time() {
        let db = Database::open_in_memory().unwrap();
        let id = four(&db);
        let group = db.create_stack("  Trips ").unwrap();
        assert_eq!(group.name, "Trips");
        assert_eq!(db.list_stacks().unwrap().len(), 1);
        assert!(db.create_stack("   ").is_err());
        // One space is enough to make a group show up, and each newcomer goes after the last.
        db.add_space_to_stack(&id[3], &group.id).unwrap();
        assert_eq!(shelf(&db), "Personal East West North+");
        db.add_space_to_stack(&id[0], &group.id).unwrap();
        assert_eq!(shelf(&db), "East West North+ Personal+");
        // Moving a space from one group to another leaves the first group in place.
        let other = db.create_stack("Work").unwrap();
        db.add_space_to_stack(&id[3], &other.id).unwrap();
        assert_eq!(db.list_stacks().unwrap().len(), 2);
        assert!(db.add_space_to_stack("missing", &group.id).is_err());
        assert!(db.add_space_to_stack(&id[1], "missing").is_err());
        db.set_space_archived(&id[2], true).unwrap();
        assert!(db.add_space_to_stack(&id[2], &group.id).is_err());
    }

    #[test]
    fn a_favourite_space_can_be_made_big_and_small_again() {
        let db = Database::open_in_memory().unwrap();
        let space = db.create_space("East", None).unwrap();
        assert!(!space.big);
        assert!(db.set_space_big(&space.id, true).unwrap().big);
        assert!(db.get_space(&space.id).unwrap().big);
        assert!(!db.set_space_big(&space.id, false).unwrap().big);
        assert!(db.set_space_big("missing", true).is_err());
        assert!(!space.archived);
        assert!(db.set_space_archived(&space.id, true).unwrap().archived);
        assert!(db.list_spaces().unwrap().iter().any(|s| s.id == space.id && s.archived));
        assert!(!db.set_space_archived(&space.id, false).unwrap().archived);
        assert!(db.set_space_archived("missing", true).is_err());
    }

    #[test]
    fn crud_spaces_folders_and_notes() {
        let db = Database::open_in_memory().unwrap();

        let work = db.create_space("Work", Some("cover1.png".into())).unwrap();
        assert_eq!(work.name, "Work");
        assert_eq!(
            work.cover_url.as_deref(),
            Some("http://folio-media.localhost/cover1.png")
        );

        let (work, old_cover) = db.save_space(Some(&work.id), "Studio", None, None).unwrap();
        assert_eq!(work.name, "Studio");
        assert_eq!(old_cover.as_deref(), Some("cover1.png"));
        assert!(work.cover_path.is_none());
        assert!(work.cover_url.is_none());

        let folder = db.create_folder(&work.id, "Projects").unwrap();
        assert_eq!(folder.space_id, work.id);

        let folder = db.rename_folder(&folder.id, "Active Projects").unwrap();
        assert_eq!(folder.name, "Active Projects");

        let note = db
            .create_note(&folder.id, Some("Roadmap".into()))
            .unwrap();
        assert_eq!(note.title, "Roadmap");
        assert_eq!(note.space_id, work.id);

        let updated = db
            .update_note(
                &note.id,
                "Q4 Roadmap",
                r#"{"type":"doc","content":[]}"#,
                "<p>Ship sko v3</p>",
                "Ship sko v3",
                Some("Ship sko v3"),
                None,
                Some(r#"["roadmap","v3"]"#),
                None,
            )
            .unwrap();
        assert_eq!(updated.title, "Q4 Roadmap");
        assert_eq!(updated.content_text, "Ship sko v3");
        assert_eq!(updated.content_md, "Ship sko v3");

        let listed = db.list_notes(&folder.id).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].excerpt, "Ship sko v3");
        assert_eq!(listed[0].tags, vec!["roadmap", "v3"]);

        // Deleting space cascades to folders and notes
        db.delete_space(&work.id).unwrap();
        assert!(db.get_folder(&folder.id).is_err());
        assert!(db.get_note(&note.id).is_err());
    }

    #[test]
    fn folder_order_survives_edit_reopen_cross_pin_and_new_arrivals() {
        let path = std::env::temp_dir().join(format!("folio-order-{}.db", Uuid::new_v4()));
        let db = Database::open(&path).unwrap();
        let space_id = &db.list_spaces().unwrap()[0].id;
        let folder = db.create_folder(space_id, "Work").unwrap().id;
        let other = db.create_folder(space_id, "Archive").unwrap().id;
        let a = db.create_note(&folder, Some("A".into())).unwrap().id;
        let b = db.create_note(&folder, Some("B".into())).unwrap().id;
        let c = db.create_note(&folder, Some("C".into())).unwrap().id;
        let outsider = db.create_note(&other, Some("Outside".into())).unwrap().id;
        let ids = |notes: Vec<NoteSummary>| notes.into_iter().map(|n| n.id).collect::<Vec<_>>();
        // Deterministic legacy order before the folder has been rearranged.
        db.conn.lock().unwrap().execute(
            "UPDATE notes SET updated_at = title WHERE folder_id = ?1", [&folder],
        ).unwrap();
        assert_eq!(ids(db.list_notes(&folder).unwrap()), [c.as_str(), b.as_str(), a.as_str()]);
        assert!(db.move_note_relative(&folder, &a, &outsider, false).is_err());
        assert!(db.move_note_relative(&folder, &outsider, &b, false).is_err());
        let (ordered, changed_pin) = db.move_note_relative(&folder, &a, &c, false).unwrap();
        assert!(!changed_pin);
        assert_eq!(ids(ordered), [a.as_str(), c.as_str(), b.as_str()]);
        db.update_note(&b, "B edited", "{}", "", "", None, None, None, None).unwrap();
        assert_eq!(ids(db.list_notes(&folder).unwrap()), [a.as_str(), c.as_str(), b.as_str()]);
        db.toggle_pin_note(&a, true).unwrap();
        let (ordered, changed_pin) = db.move_note_relative(&folder, &b, &a, true).unwrap();
        assert!(changed_pin && ordered[1].is_pinned);
        assert_eq!(ids(ordered), [a.as_str(), b.as_str(), c.as_str()]);
        // A drop across the boundary can change the pin even if the row index is unchanged.
        db.move_note_relative(&folder, &b, &c, false).unwrap();
        assert!(!db.get_note(&b).unwrap().is_pinned);
        let new = db.create_note(&folder, Some("New".into())).unwrap().id;
        db.move_note(&outsider, &folder).unwrap();
        let expected = [a.as_str(), outsider.as_str(), new.as_str(), b.as_str(), c.as_str()];
        assert_eq!(ids(db.list_notes(&folder).unwrap()), expected);
        drop(db);
        let db = Database::open(&path).unwrap();
        assert_eq!(ids(db.list_notes(&folder).unwrap()), expected);
        db.move_note(&b, &other).unwrap();
        let rank: Option<i64> = db.conn.lock().unwrap().query_row(
            "SELECT manual_order FROM notes WHERE id = ?1", [&b], |row| row.get(0),
        ).unwrap();
        assert!(rank.is_none());
        drop(db);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn manual_tags_survive_older_save_payloads_and_can_be_cleared() {
        let db = Database::open_in_memory().unwrap();
        let id = db.list_all_notes().unwrap()[0].id.clone();
        let union = r#"["body","manual"]"#;
        let manual = r#"["manual"]"#;
        let save = |tags, manual_tags| {
            db.update_note(&id, "Note", "{}", "", "", None, None, tags, manual_tags).unwrap()
        };
        let updated = save(Some(union), Some(manual));
        assert_eq!(updated.manual_tags_json.as_deref(), Some(manual));
        let legacy = save(Some(r#"["body"]"#), None);
        assert_eq!(legacy.manual_tags_json.as_deref(), Some(manual));
        assert_eq!(vault::parse_tags(&legacy.tags_json), ["body", "manual"]);
        let cleared = save(Some(r#"["body"]"#), Some("[]"));
        assert_eq!(cleared.manual_tags_json.as_deref(), Some("[]"));
        assert_eq!(vault::parse_tags(&cleared.tags_json), ["body"]);
    }

    #[test]
    fn move_note_and_move_folder_keep_space_ids_consistent() {
        let db = Database::open_in_memory().unwrap();
        let spaces = db.list_spaces().unwrap();
        let personal = &spaces[0];
        let personal_folder = &db.list_folders(&personal.id).unwrap()[0];

        let work = db.create_space("Work", None).unwrap();
        let work_folder = db.create_folder(&work.id, "Specs").unwrap();

        let note = db
            .create_note(&personal_folder.id, Some("Architecture".into()))
            .unwrap();
        assert_eq!(note.space_id, personal.id);

        let moved_note = db.move_note(&note.id, &work_folder.id).unwrap();
        assert_eq!(moved_note.folder_id, work_folder.id);
        assert_eq!(moved_note.space_id, work.id);

        let moved_folder = db.move_folder(&work_folder.id, &personal.id).unwrap();
        assert_eq!(moved_folder.space_id, personal.id);

        let fetched_note = db.get_note(&note.id).unwrap();
        assert_eq!(fetched_note.folder_id, work_folder.id);
        assert_eq!(fetched_note.space_id, personal.id);
    }

    #[test]
    fn search_notes_supports_global_and_space_scoped_queries() {
        let db = Database::open_in_memory().unwrap();
        let personal = &db.list_spaces().unwrap()[0];
        let personal_folder = &db.list_folders(&personal.id).unwrap()[0];

        let work = db.create_space("Work", None).unwrap();
        let work_folder = db.create_folder(&work.id, "Design").unwrap();

        let n1 = db
            .create_note(&personal_folder.id, Some("Sourdough".into()))
            .unwrap();
        db.update_note(
            &n1.id,
            "Sourdough",
            "{}",
            "<p>Use warm water and wild starter for best crust.</p>",
            "Use warm water and wild starter for best crust.",
            None,
            None,
            None,
            None,
        )
        .unwrap();

        let n2 = db
            .create_note(&work_folder.id, Some("Typography".into()))
            .unwrap();
        db.update_note(
            &n2.id,
            "Typography",
            "{}",
            "<p>Warm editorial palette with crisp serif headings.</p>",
            "Warm editorial palette with crisp serif headings.",
            None,
            None,
            None,
            None,
        )
        .unwrap();

        let all_warm = db.search_notes("warm", None).unwrap();
        assert_eq!(all_warm.len(), 2);

        let work_warm = db.search_notes("warm", Some(&work.id)).unwrap();
        assert_eq!(work_warm.len(), 1);
        assert_eq!(work_warm[0].note_id, n2.id);
        assert_eq!(work_warm[0].space_name, "Work");
        assert_eq!(work_warm[0].folder_name, "Design");
        assert!(work_warm[0].snippet.to_lowercase().contains("warm"));

        assert!(db.search_notes("   ", None).unwrap().is_empty());
    }

    #[test]
    fn persists_across_reopen_without_reseeding() {
        let temp_dir = std::env::temp_dir().join(format!("folio_notes_test_{}", Uuid::new_v4()));
        let db_path = temp_dir.join("folio_notes.db");

        let space_id: String;
        let note_id: String;
        {
            let db = Database::open(&db_path).unwrap();
            let space = db.create_space("Journal", None).unwrap();
            let folder = db.create_folder(&space.id, "2026").unwrap();
            let note = db.create_note(&folder.id, Some("Day 1".into())).unwrap();
            db.update_note(
                &note.id,
                "Day 1",
                "{}",
                "<p>Persistent thought</p>",
                "Persistent thought",
                Some("# Day 1\n\nPersistent thought #journal"),
                Some(r#"[{"id":"a1","type":"arrow","x1":10,"y1":20,"x2":140,"y2":80}]"#),
                Some(r#"["journal"]"#),
                None,
            )
            .unwrap();
            db.set_app_state(
                Some(space.id.clone()),
                Some(folder.id.clone()),
                Some(note.id.clone()),
                Some("dark".into()),
                Some("split".into()),
            )
            .unwrap();
            space_id = space.id;
            note_id = note.id;
        }

        {
            let db = Database::open(&db_path).unwrap();
            let spaces = db.list_spaces().unwrap();
            assert_eq!(spaces.len(), 2);
            let note = db.get_note(&note_id).unwrap();
            assert_eq!(note.title, "Day 1");
            assert_eq!(note.content_text, "Persistent thought");
            assert!(note.content_md.contains("#journal"));
            assert!(note.annotations_json.contains(r#""type":"arrow""#));
            let state = db.get_app_state().unwrap();
            assert_eq!(state.active_space_id.as_deref(), Some(space_id.as_str()));
            assert_eq!(state.active_note_id.as_deref(), Some(note_id.as_str()));
            assert_eq!(state.theme, "dark");
            assert_eq!(state.editor_mode, "split");
        }

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn migrates_v1_v2_to_v3_and_supports_pins_tags_and_backlinks() {
        let temp_dir = std::env::temp_dir().join(format!("folio_notes_v3mig_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let db_path = temp_dir.join("folio_notes.db");

        // Create a legacy v2 DB without v3 columns (content_md, is_pinned, tags_json, theme, editor_mode)
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "
                CREATE TABLE spaces (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    cover_path TEXT,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE folders (
                    id TEXT PRIMARY KEY,
                    space_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE notes (
                    id TEXT PRIMARY KEY,
                    folder_id TEXT NOT NULL,
                    space_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    content_json TEXT NOT NULL,
                    content_html TEXT NOT NULL,
                    content_text TEXT NOT NULL,
                    annotations_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE app_state (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    active_space_id TEXT,
                    active_folder_id TEXT,
                    active_note_id TEXT
                );
                INSERT INTO spaces VALUES ('s1', 'Atlas', NULL, 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
                INSERT INTO folders VALUES ('f1', 's1', 'Specs', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
                INSERT INTO notes VALUES ('n1', 'f1', 's1', 'Architecture', '{}', '<p>Core spec</p>', 'Core spec', '[]', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
                INSERT INTO app_state VALUES (1, 's1', 'f1', 'n1');
                ",
            )
            .unwrap();
        }

        let db = Database::open(&db_path).unwrap();
        let state = db.get_app_state().unwrap();
        assert_eq!(state.theme, "warm");
        assert_eq!(state.editor_mode, "rich");

        let n1 = db.get_note("n1").unwrap();
        assert_eq!(n1.content_md, "");
        assert!(!n1.is_pinned);
        assert_eq!(n1.tags_json, "[]");
        assert_eq!(n1.manual_tags_json, None);

        // Create second note referencing [[Architecture]]
        let n2 = db.create_note("f1", Some("Meeting Notes".into())).unwrap();
        db.update_note(
            &n2.id,
            "Meeting Notes",
            "{}",
            "<p>See Architecture for details</p>",
            "See [[Architecture]] for details",
            Some("See [[Architecture|n1]] for details #architecture"),
            None,
            Some(r#"["architecture"]"#),
            None,
        )
        .unwrap();

        // Pin older note n1 so it sorts ABOVE newer n2
        let pinned_summary = db.toggle_pin_note("n1", true).unwrap();
        assert!(pinned_summary.is_pinned);

        let folder_notes = db.list_notes("f1").unwrap();
        assert_eq!(folder_notes.len(), 2);
        assert_eq!(folder_notes[0].id, "n1");
        assert!(folder_notes[0].is_pinned);
        assert_eq!(folder_notes[1].id, n2.id);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn vault_markdown_sync_and_zip_backup_restore_roundtrip() {
        let temp_dir = std::env::temp_dir().join(format!("folio_notes_vault_{}", Uuid::new_v4()));
        let db_path = temp_dir.join("folio_notes.db");
        let media_dir = temp_dir.join("media");
        let vault_dir = temp_dir.join("vault");
        let backup_zip = temp_dir.join("backup.zip");
        let space_zip = temp_dir.join("space.zip");

        std::fs::create_dir_all(&media_dir).unwrap();
        std::fs::write(media_dir.join("sample.png"), b"PNGDATA").unwrap();

        let db = Database::open(&db_path).unwrap();
        let spaces = db.list_spaces().unwrap();
        let space = &spaces[0];
        let folder = &db.list_folders(&space.id).unwrap()[0];

        let note = db.create_note(&folder.id, Some("Design Doc".into())).unwrap();
        let updated = db
            .update_note(
                &note.id,
                "Design Doc",
                "{}",
                "<p>Hello</p>",
                "Hello",
                Some("# Design Doc\n\n![diagram](http://folio-media.localhost/sample.png)"),
                None,
                Some(r#"["design"]"#),
                None,
            )
            .unwrap();

        // Sync markdown mirror file
        let md_path = vault::sync_note_file(&vault_dir, &updated, &space.name, &folder.name).unwrap();
        assert!(md_path.exists());
        let md_contents = std::fs::read_to_string(&md_path).unwrap();
        assert!(md_contents.contains("title: \"Design Doc\""));
        assert!(md_contents.contains("tags: [\"design\"]"));
        assert!(md_contents.contains("# Design Doc"));

        // Export space zip
        let (sname, snotes) = db.list_space_notes_with_folder(&space.id).unwrap();
        vault::export_space_zip(&sname, &snotes, &media_dir, &space_zip).unwrap();
        assert!(space_zip.exists());

        // Backup full vault zip
        db.checkpoint().unwrap();
        vault::backup_vault_zip(&db_path, &media_dir, &vault_dir, &backup_zip).unwrap();
        assert!(backup_zip.exists());

        // Rolling daily backup snapshots the database and does not duplicate.
        let backups_dir = temp_dir.join("backups");
        let auto = vault::auto_backup(&db_path, &media_dir, &vault_dir, &backups_dir).unwrap();
        assert!(auto.exists());
        vault::auto_backup(&db_path, &media_dir, &vault_dir, &backups_dir).unwrap();
        assert_eq!(std::fs::read_dir(&backups_dir).unwrap().count(), 1);

        // Delete the note, then restore from backup zip
        db.delete_note(&note.id).unwrap();
        assert!(db.get_note(&note.id).is_err());

        db.restore_from_zip(&backup_zip, &db_path, &media_dir).unwrap();
        let restored_note = db.get_note(&note.id).unwrap();
        assert_eq!(restored_note.title, "Design Doc");
        assert!(restored_note.content_md.contains("sample.png"));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn habits_track_checks_streaks_and_calendar_marks() {
        let db = Database::open_in_memory().unwrap();
        assert!(db.create_habit("   ", 420, "sage", 30).is_err());
        assert!(db.create_habit("Bad time", 2000, "sage", 30).is_err());
        let read = db.create_habit("Read", 420, "slate", 30).unwrap();
        let walk = db.create_habit("Walk", 480, "sand", 30).unwrap();

        for d in ["2026-11-23", "2026-11-24", "2026-11-25"] {
            db.set_habit_check(d, &read, true).unwrap();
        }
        db.set_habit_check("2026-11-25", &walk, true).unwrap();

        let day = db.get_habits_for_day("2026-11-25").unwrap();
        assert_eq!(day.len(), 2);
        assert_eq!(day[0].name, "Read");
        assert!(day[0].done && day[0].streak == 3);
        assert!(day[1].done && day[1].streak == 1);

        // Not checked yet today: streak still counts through yesterday.
        let next = db.get_habits_for_day("2026-11-26").unwrap();
        assert!(!next[0].done && next[0].streak == 3);
        assert!(!next[1].done && next[1].streak == 1);

        // A gap breaks the streak.
        let gap = db.get_habits_for_day("2026-11-28").unwrap();
        assert_eq!(gap[0].streak, 0);

        // Habit-only days still get a calendar mark.
        assert_eq!(
            db.list_daily_dates(2026, 11).unwrap(),
            vec!["2026-11-23".to_string(), "2026-11-24".to_string(), "2026-11-25".to_string()]
        );

        db.set_habit_check("2026-11-25", &walk, false).unwrap();
        assert!(!db.get_habits_for_day("2026-11-25").unwrap()[1].done);

        db.update_habit(&read, Some("Read 20 pages"), None, None, None).unwrap();
        let renamed = db.get_habits_for_day("2026-11-25").unwrap();
        assert_eq!(renamed[0].name, "Read 20 pages");
        assert_eq!(renamed[0].time_min, 420);
        assert_eq!(renamed[0].color, "slate");

        // Dragging Walk above Read swaps their time slots.
        db.reorder_habits(&[walk.clone(), read.clone()]).unwrap();
        let swapped = db.get_habits_for_day("2026-11-25").unwrap();
        assert_eq!(swapped[0].name, "Walk");
        assert_eq!(swapped[0].time_min, 420);
        assert_eq!(swapped[1].name, "Read 20 pages");
        assert_eq!(swapped[1].time_min, 480);

        // Editing a time re-sorts the list.
        db.update_habit(&walk, None, Some(1200), Some("clay"), None).unwrap();
        let moved = db.get_habits_for_day("2026-11-25").unwrap();
        assert_eq!(moved[0].name, "Read 20 pages");
        assert_eq!(moved[1].name, "Walk");
        assert_eq!(moved[1].time_min, 1200);
        assert_eq!(moved[1].color, "clay");

        db.delete_habit(&read).unwrap();
        assert_eq!(db.get_habits_for_day("2026-11-25").unwrap().len(), 1);
        assert!(db.list_daily_dates(2026, 11).unwrap().is_empty());
    }

    #[test]
    fn recurring_habit_migrates_splits_overnight_and_keeps_history() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE habits (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, sort_order INTEGER NOT NULL,
                created_at TEXT NOT NULL, time_min INTEGER NOT NULL, color TEXT NOT NULL
             );
             INSERT INTO habits VALUES ('night', 'Read', 0, '2026-01-01', 1433, 'slate');"
        ).unwrap();
        Database::init_conn(&conn).unwrap();
        let db = Database { conn: Arc::new(Mutex::new(conn)) };
        let date = "2026-11-25";
        assert_eq!(db.get_habits_for_day(date).unwrap()[0].duration_min, 30);
        assert!(db.create_habit("Bad duration", 0, "slate", 0).is_err());
        assert!(db.update_habit("night", Some("Changed"), None, None, Some(1441)).is_err());
        assert_eq!(db.get_habits_for_day(date).unwrap()[0].name, "Read");
        db.update_habit("night", None, None, None, Some(90)).unwrap();
        db.set_habit_check(date, "night", true).unwrap();
        assert!(db.split_habit("night", 90, "Write").is_err());
        assert!(db.split_habit("night", 7, " ").is_err());
        assert_eq!(db.get_habits_for_day(date).unwrap()[0].duration_min, 90);

        let second_id = db.split_habit("night", 8, "Write").unwrap();
        let blocks = db.get_habits_for_day(date).unwrap();
        assert_eq!(blocks.len(), 2);
        assert_eq!(blocks[0].id, second_id);
        assert_eq!((blocks[0].time_min, blocks[0].duration_min), (1, 82));
        assert_eq!(blocks[0].color, "slate");
        assert!(!blocks[0].done);
        assert_eq!((blocks[1].time_min, blocks[1].duration_min), (1433, 8));
        assert!(blocks[1].done);
        let next = db.get_habits_for_day("2026-11-26").unwrap();
        assert_eq!(next.len(), 2);
        assert!(next.iter().all(|block| !block.done));
    }

    #[test]
    fn routine_window_persists_without_changing_blocks_or_daily_entries() {
        let db = Database::open_in_memory().unwrap();
        assert_eq!(db.get_routine_window().unwrap(), RoutineWindow { start_min: 0, duration_min: 1440 });
        db.create_habit("Lunch", 720, "sage", 30).unwrap();
        db.set_routine_window(1380, 300).unwrap();
        assert!(db.set_routine_window(1440, 30).is_err());
        assert!(db.set_routine_window(0, 0).is_err());
        {
            let conn = db.conn.lock().unwrap();
            Database::init_conn(&conn).unwrap();
        }
        assert_eq!(db.get_routine_window().unwrap(), RoutineWindow { start_min: 1380, duration_min: 300 });
        assert_eq!(db.get_habits_for_day("2026-11-25").unwrap().len(), 1);
        assert!(db.list_daily_dates(2026, 11).unwrap().is_empty());
    }

    #[test]
    fn daily_entries_save_list_and_clear() {
        let db = Database::open_in_memory().unwrap();

        assert!(db.get_daily_entry("2026-11-25").unwrap().body.is_empty());
        assert!(db.get_daily_entry("nope").is_err());

        db.save_daily_entry("2026-11-25", "wrote today", "[]", "[]").unwrap();
        db.save_daily_entry("2026-11-03", "", "[{\"id\":\"a\",\"text\":\"run\",\"done\":false}]", "[]")
            .unwrap();
        db.save_daily_entry("2026-12-01", "december", "[]", "[]").unwrap();

        assert_eq!(
            db.list_daily_dates(2026, 11).unwrap(),
            vec!["2026-11-03".to_string(), "2026-11-25".to_string()]
        );
        assert_eq!(db.get_daily_entry("2026-11-25").unwrap().body, "wrote today");

        // Updating replaces, emptying removes the mark.
        db.save_daily_entry("2026-11-25", "edited", "[]", "[]").unwrap();
        assert_eq!(db.get_daily_entry("2026-11-25").unwrap().body, "edited");
        db.save_daily_entry("2026-11-25", "  ", "[]", "[]").unwrap();
        assert_eq!(db.list_daily_dates(2026, 11).unwrap(), vec!["2026-11-03".to_string()]);

        // The journal list counts writing only, newest first.
        db.save_daily_entry("2026-11-20", "one two  three
four", "[]", "[]").unwrap();
        let days = db.list_journal("2026-11-01", "2026-12-31", 10).unwrap();
        assert_eq!(days.iter().map(|d| d.date.as_str()).collect::<Vec<_>>(), vec!["2026-12-01", "2026-11-20"]);
        assert_eq!(days[1].words, 4);
        assert_eq!(days[1].preview, "one two three four");
        assert!(db.list_journal("bad", "2026-12-31", 10).is_err());

        // A day with only planner blocks still counts, and keeps its plan.
        let plan = "[{\"id\":\"b1\",\"name\":\"Focus\",\"start\":540,\"end\":630,\"color\":\"sage\",\"done\":false}]";
        db.save_daily_entry("2026-11-10", "", "[]", plan).unwrap();
        assert!(db.list_daily_dates(2026, 11).unwrap().contains(&"2026-11-10".to_string()));
        assert_eq!(db.get_daily_entry("2026-11-10").unwrap().plan_json, plan);

        // Daily pages never appear in normal notes search.
        assert!(db.search_notes("december", None).unwrap().is_empty());
    }

    #[test]
    fn notes_move_to_trash_restore_and_purge() {
        let db = Database::open_in_memory().unwrap();
        let spaces = db.list_spaces().unwrap();
        let folder = &db.list_folders(&spaces[0].id).unwrap()[0];
        let note = db.create_note(&folder.id, Some("Trash me".into())).unwrap();

        db.delete_note(&note.id).unwrap();
        assert!(db.get_note(&note.id).is_err());
        assert!(!db.list_notes(&folder.id).unwrap().iter().any(|n| n.id == note.id));
        assert!(!db.list_all_notes().unwrap().iter().any(|n| n.id == note.id));
        assert!(db.search_notes("Trash me", None).unwrap().iter().all(|r| r.note_id != note.id));
        assert_eq!(db.list_trash().unwrap()[0].id, note.id);

        let restored = db.restore_note(&note.id).unwrap();
        assert_eq!(restored.title, "Trash me");
        assert!(db.list_trash().unwrap().is_empty());

        db.delete_note(&note.id).unwrap();
        db.purge_note(&note.id).unwrap();
        assert!(db.get_note(&note.id).is_err());
        assert!(db.list_trash().unwrap().is_empty());
    }

    #[test]
    fn old_versions_thin_out_but_the_first_one_stays() {
        let db = Database::open_in_memory().unwrap();
        let spaces = db.list_spaces().unwrap();
        let folder = &db.list_folders(&spaces[0].id).unwrap()[0];
        let note = db.create_note(&folder.id, Some("Long life".into())).unwrap();
        let now = Utc::now();
        {
            let conn = db.conn.lock().unwrap();
            // A version every 10 minutes for 40 days.
            for step in 0..(40 * 24 * 6) {
                let at = (now - Duration::minutes(step * 10)).to_rfc3339();
                conn.execute(
                    "INSERT INTO note_revisions (id, note_id, title, content_json, content_html, content_text, content_md, annotations_json, tags_json, created_at)
                     VALUES (?1, ?2, 't', '{}', '<p>x</p>', 'x', 'x', '[]', '[]', ?3)",
                    params![format!("r{step}"), note.id, at],
                )
                .unwrap();
            }
            prune_revisions(&conn, &note.id).unwrap();
        }
        let kept = db.list_note_revisions(&note.id).unwrap();
        assert_eq!(kept.first().unwrap().id, "r0");
        assert_eq!(kept.last().unwrap().id, "r5759", "the first version is still there");
        assert!(kept.len() > 380 && kept.len() < 440, "{}", kept.len());
        let first = db.get_note_revision(&note.id, "r5759").unwrap();
        assert_eq!(first.content_html, "<p>x</p>");
        assert!(db.get_note_revision("another note", "r5759").is_err());
    }

    #[test]
    fn note_revisions_capture_and_restore_content() {
        let db = Database::open_in_memory().unwrap();
        let spaces = db.list_spaces().unwrap();
        let folder = &db.list_folders(&spaces[0].id).unwrap()[0];
        let note = db.create_note(&folder.id, Some("Versioned".into())).unwrap();

        db.update_note(
            &note.id,
            "Versioned",
            "{\"type\":\"doc\",\"content\":[{\"type\":\"paragraph\",\"content\":[{\"type\":\"text\",\"text\":\"first\"}]}]}",
            "<p>first</p>",
            "first",
            Some("first"),
            None,
            Some("[]"),
            None,
        )
        .unwrap();

        let revisions = db.list_note_revisions(&note.id).unwrap();
        assert_eq!(revisions.len(), 1);
        assert_eq!(revisions[0].title, "Versioned");
        assert_eq!(revisions[0].preview, "");

        let restored = db.restore_note_revision(&note.id, &revisions[0].id).unwrap();
        assert_eq!(restored.title, "Versioned");
        assert_eq!(restored.content_text, "");

        // Restoring keeps the replaced state in history.
        assert_eq!(db.list_note_revisions(&note.id).unwrap().len(), 2);
    }
}

#[cfg(test)]
mod title_style_tests {
    use super::*;

    #[test]
    fn a_title_style_is_saved_changed_and_cleared() {
        let db = Database::open_in_memory().unwrap();
        assert_eq!(db.get_title_style("n1").unwrap(), "");
        db.set_title_style("n1", r#"{"colour":"blue","bold":true}"#).unwrap();
        db.set_title_style("n1", r#"{"colour":"red"}"#).unwrap();
        assert_eq!(db.get_title_style("n1").unwrap(), r#"{"colour":"red"}"#);
        db.set_title_style("n1", "").unwrap();
        assert_eq!(db.get_title_style("n1").unwrap(), "");
    }

    #[test]
    fn only_a_small_style_object_is_accepted() {
        let db = Database::open_in_memory().unwrap();
        assert!(db.set_title_style("n1", "[1,2]").is_err());
        assert!(db.set_title_style("n1", "plain words").is_err());
        assert!(db.set_title_style("n1", &format!(r#"{{"colour":"{}"}}"#, "x".repeat(300))).is_err());
    }
}
