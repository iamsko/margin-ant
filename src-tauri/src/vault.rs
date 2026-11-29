use crate::db::Note;
use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

pub fn sanitize_segment(name: &str, fallback: &str) -> String {
    let mut out = String::new();
    for ch in name.chars() {
        if ch.is_control()
            || matches!(
                ch,
                '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
            )
        {
            out.push('-');
        } else {
            out.push(ch);
        }
    }
    let collapsed = out.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim_matches(|c: char| c == '.' || c == '-' || c.is_whitespace());
    let truncated: String = trimmed.chars().take(64).collect();
    let final_str = truncated.trim_end_matches(|c: char| c == '.' || c.is_whitespace());
    if final_str.is_empty() {
        fallback.to_string()
    } else {
        final_str.to_string()
    }
}

pub fn short_id(id: &str) -> String {
    let clean: String = id.chars().filter(|c| c.is_ascii_alphanumeric()).take(8).collect();
    if clean.is_empty() {
        "note".to_string()
    } else {
        clean
    }
}

fn yaml_escape(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', " ")
        .replace('\r', "")
}

pub fn parse_tags(tags_json: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(tags_json).unwrap_or_default()
}

pub fn format_note_markdown(note: &Note, space_name: &str, folder_name: &str) -> String {
    let tags = parse_tags(&note.tags_json);
    let tags_yaml = if tags.is_empty() {
        "[]".to_string()
    } else {
        let items: Vec<String> = tags
            .iter()
            .map(|t| format!("\"{}\"", yaml_escape(t)))
            .collect();
        format!("[{}]", items.join(", "))
    };

    let body = if !note.content_md.trim().is_empty() {
        note.content_md.as_str()
    } else {
        note.content_text.as_str()
    };

    format!(
        "---\nid: \"{}\"\ntitle: \"{}\"\nspace: \"{}\"\nfolder: \"{}\"\npinned: {}\ntags: {}\nupdated_at: \"{}\"\n---\n\n{}\n",
        yaml_escape(&note.id),
        yaml_escape(&note.title),
        yaml_escape(space_name),
        yaml_escape(folder_name),
        note.is_pinned,
        tags_yaml,
        yaml_escape(&note.updated_at),
        body
    )
}

fn remove_files_matching_suffix(dir: &Path, suffix: &str) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            remove_files_matching_suffix(&path, suffix);
            // Prune empty subdirectory
            if let Ok(mut rd) = fs::read_dir(&path) {
                if rd.next().is_none() {
                    let _ = fs::remove_dir(&path);
                }
            }
        } else if let Some(fname) = path.file_name().and_then(|n| n.to_str()) {
            if fname.ends_with(suffix) {
                let _ = fs::remove_file(&path);
            }
        }
    }
}

pub fn remove_note_file(vault_dir: &Path, note_id: &str) {
    if !vault_dir.exists() {
        return;
    }
    let suffix = format!("-{}.md", short_id(note_id));
    remove_files_matching_suffix(vault_dir, &suffix);
}

pub fn sync_note_file(
    vault_dir: &Path,
    note: &Note,
    space_name: &str,
    folder_name: &str,
) -> Result<PathBuf, String> {
    fs::create_dir_all(vault_dir).map_err(|e| format!("Failed to create vault dir: {}", e))?;

    // Remove any previous mirrored file for this note (handles renames/moves cleanly)
    remove_note_file(vault_dir, &note.id);

    let space_dir = sanitize_segment(space_name, "Space");
    let folder_dir = sanitize_segment(folder_name, "Folder");
    let title_part = sanitize_segment(&note.title, "Untitled");
    let file_name = format!("{}-{}.md", title_part, short_id(&note.id));

    let target_dir = vault_dir.join(space_dir).join(folder_dir);
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Failed to create vault folder dir: {}", e))?;

    let target_path = target_dir.join(file_name);
    let content = format_note_markdown(note, space_name, folder_name);
    fs::write(&target_path, content)
        .map_err(|e| format!("Failed to write vault markdown file: {}", e))?;

    Ok(target_path)
}

pub fn sync_all_notes(
    vault_dir: &Path,
    notes: &[(Note, String, String)],
) -> Result<(), String> {
    if vault_dir.exists() {
        let _ = fs::remove_dir_all(vault_dir);
    }
    fs::create_dir_all(vault_dir).map_err(|e| format!("Failed to create vault dir: {}", e))?;

    for (note, space_name, folder_name) in notes {
        let space_dir = sanitize_segment(space_name, "Space");
        let folder_dir = sanitize_segment(folder_name, "Folder");
        let title_part = sanitize_segment(&note.title, "Untitled");
        let file_name = format!("{}-{}.md", title_part, short_id(&note.id));
        let target_dir = vault_dir.join(space_dir).join(folder_dir);
        fs::create_dir_all(&target_dir)
            .map_err(|e| format!("Failed to create vault folder dir: {}", e))?;
        let target_path = target_dir.join(file_name);
        let content = format_note_markdown(note, space_name, folder_name);
        fs::write(&target_path, content)
            .map_err(|e| format!("Failed to write vault markdown file: {}", e))?;
    }
    Ok(())
}

pub fn export_note_markdown(
    note: &Note,
    space_name: &str,
    folder_name: &str,
    dest_path: &Path,
) -> Result<String, String> {
    if let Some(parent) = dest_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create export directory: {}", e))?;
        }
    }
    let content = format_note_markdown(note, space_name, folder_name);
    fs::write(dest_path, content)
        .map_err(|e| format!("Failed to export markdown note: {}", e))?;
    Ok(dest_path.to_string_lossy().into_owned())
}

fn extract_media_filenames(text: &str, out: &mut HashSet<String>) {
    let marker = "folio-media.localhost/";
    let mut idx = 0;
    while let Some(rel) = text[idx..].find(marker) {
        let start = idx + rel + marker.len();
        let rest = &text[start..];
        let end = rest
            .find(|c: char| {
                c.is_whitespace()
                    || matches!(c, ')' | '"' | '\'' | '<' | '>' | ']' | '?' | '#')
            })
            .unwrap_or(rest.len());
        let candidate = &rest[..end];
        if !candidate.is_empty() && !candidate.contains("..") && !candidate.contains('/') {
            out.insert(candidate.to_string());
        }
        idx = start + end;
    }
}

pub fn export_space_zip(
    space_name: &str,
    notes: &[(Note, String)],
    graphs: &[(String, crate::space_graphs::GraphRecord)],
    media_dir: &Path,
    dest_path: &Path,
) -> Result<String, String> {
    if let Some(parent) = dest_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create export directory: {}", e))?;
        }
    }

    let file = File::create(dest_path)
        .map_err(|e| format!("Failed to create zip file: {}", e))?;
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let mut referenced_media = HashSet::new();

    for (note, folder_name) in notes {
        let folder_part = sanitize_segment(folder_name, "Folder");
        let title_part = sanitize_segment(&note.title, "Untitled");
        let entry_name = format!("{}/{}-{}.md", folder_part, title_part, short_id(&note.id));
        let md = format_note_markdown(note, space_name, folder_name);

        zip.start_file(&entry_name, options)
            .map_err(|e| format!("Failed adding note to zip: {}", e))?;
        zip.write_all(md.as_bytes())
            .map_err(|e| format!("Failed writing note to zip: {}", e))?;

        extract_media_filenames(&note.content_md, &mut referenced_media);
        extract_media_filenames(&note.content_html, &mut referenced_media);
        extract_media_filenames(&note.content_json, &mut referenced_media);
    }

    for (folder, graph) in graphs {
        let filename = format!("{}/{}-{}.graph.json", sanitize_segment(folder, "Folder"),
            sanitize_segment(graph.title(), "Graph"), graph.id());
        zip.start_file(filename, options).map_err(|e| e.to_string())?;
        referenced_media.extend(graph.image_filenames().map(str::to_owned));
        serde_json::to_writer_pretty(&mut zip, graph).map_err(|e| e.to_string())?;
    }

    for media_name in referenced_media {
        let media_path = media_dir.join(&media_name);
        if media_path.exists() && media_path.is_file() {
            if let Ok(bytes) = fs::read(&media_path) {
                let entry_name = format!("media/{}", media_name);
                zip.start_file(&entry_name, options)
                    .map_err(|e| format!("Failed adding media to zip: {}", e))?;
                zip.write_all(&bytes)
                    .map_err(|e| format!("Failed writing media to zip: {}", e))?;
            }
        }
    }

    zip.finish()
        .map_err(|e| format!("Failed finalizing zip archive: {}", e))?;
    Ok(dest_path.to_string_lossy().into_owned())
}

fn add_dir_to_zip(
    zip: &mut ZipWriter<&mut File>,
    base_dir: &Path,
    prefix: &str,
    options: SimpleFileOptions,
) -> Result<(), String> {
    if !base_dir.exists() {
        return Ok(());
    }
    let mut stack = vec![base_dir.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let entries = fs::read_dir(&dir).map_err(|e| format!("Failed to read {}: {}", dir.display(), e))?;
        for entry in entries {
            let entry = entry.map_err(|e| format!("Failed to list {}: {}", dir.display(), e))?;
            let path = entry.path();
            let kind = entry.file_type().map_err(|e| e.to_string())?;
            if kind.is_dir() {
                stack.push(path);
            } else if kind.is_file() {
                if prefix == "media" && path.extension().is_some_and(|ext| ext == "foliobook") {
                    continue;
                }
                let rel = path
                    .strip_prefix(base_dir)
                    .map_err(|e| e.to_string())?
                    .to_string_lossy()
                    .replace('\\', "/");
                let zip_path = format!("{}/{}", prefix, rel);
                let mut file = File::open(&path)
                    .map_err(|e| format!("Failed reading {}: {}", path.display(), e))?;
                zip.start_file(&zip_path, options)
                    .map_err(|e| format!("Failed adding {} to zip: {}", zip_path, e))?;
                std::io::copy(&mut file, zip)
                    .map_err(|e| format!("Failed writing {} to zip: {}", zip_path, e))?;
            }
        }
    }
    Ok(())
}

fn book_catalog(db: &rusqlite::Connection) -> Result<BTreeMap<String, u64>, String> {
    let exists: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='reading_books')",
        [], |row| row.get(0),
    ).map_err(|e| e.to_string())?;
    if !exists { return Ok(BTreeMap::new()); } // Vaults from before Reading Room.
    let mut stmt = db.prepare("SELECT id, size_bytes FROM reading_books").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?))).map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

pub fn backup_vault_zip(
    db_path: &Path,
    media_dir: &Path,
    vault_dir: &Path,
    dest_path: &Path,
) -> Result<String, String> {
    if !db_path.exists() {
        return Err("Database file does not exist".to_string());
    }
    let parent = dest_path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    fs::create_dir_all(parent).map_err(|e| format!("Failed to create backup directory: {}", e))?;
    let parent = fs::canonicalize(parent).map_err(|e| e.to_string())?;
    let target = parent.join(dest_path.file_name().ok_or("Choose a backup filename")?);
    if target.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("foliobook")) {
        return Err("Choose a ZIP filename for the backup.".into());
    }
    for internal in [db_path, media_dir, vault_dir] {
        if fs::canonicalize(internal).is_ok_and(|p| target.starts_with(p)) {
            return Err("Choose a backup location outside Folio's data folders.".to_string());
        }
    }

    let mut backup = tempfile::NamedTempFile::new_in(&parent)
        .map_err(|e| format!("Failed to prepare the backup: {e}"))?;
    let mut zip = ZipWriter::new(backup.as_file_mut());
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    // A second running Folio can also import or remove a book. Reserve the write
    // lock while copying its catalog and immutable book files into one archive.
    let mut lock = rusqlite::Connection::open_with_flags(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(|e| e.to_string())?;
    let _reservation = lock.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| format!("Could not reserve the vault for backup: {e}"))?;
    let source = rusqlite::Connection::open_with_flags(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| e.to_string())?;
    let snapshot = tempfile::NamedTempFile::new_in(&parent).map_err(|e| e.to_string())?;
    source.execute("VACUUM INTO ?1", [snapshot.path().to_str().ok_or("Invalid backup path")?])
        .map_err(|e| format!("Could not snapshot the vault database: {e}"))?;
    let mut database = File::open(snapshot.path()).map_err(|e| format!("Failed reading database: {}", e))?;
    zip.start_file("folio_notes.db", options)
        .map_err(|e| format!("Failed adding DB to backup zip: {}", e))?;
    std::io::copy(&mut database, &mut zip)
        .map_err(|e| format!("Failed writing DB to backup zip: {}", e))?;

    add_dir_to_zip(&mut zip, media_dir, "media", options)?;
    for (id, expected_size) in book_catalog(&source)? {
        let path = crate::reading::book_path(media_dir, &id)?;
        let mut book = File::open(path).map_err(|e| format!("Could not back up book {id}: {e}"))?;
        zip.start_file(format!("media/{id}.foliobook"), options).map_err(|e| e.to_string())?;
        let count = std::io::copy(&mut book, &mut zip).map_err(|e| e.to_string())?;
        if count != expected_size {
            return Err(format!("Book {id} is incomplete. The backup was not saved."));
        }
    }
    add_dir_to_zip(&mut zip, vault_dir, "vault", options)?;

    zip.finish().map_err(|e| format!("Failed to finish the backup: {e}"))?;
    backup.as_file().sync_all().map_err(|e| e.to_string())?;
    backup.persist(&target).map_err(|e| format!("Failed to save the backup: {e}"))?;
    Ok(dest_path.to_string_lossy().into_owned())
}

/// Writes at most one rolling backup per calendar day and keeps the newest ten.
pub fn auto_backup(
    db_path: &Path,
    media_dir: &Path,
    vault_dir: &Path,
    backups_dir: &Path,
) -> Result<PathBuf, String> {
    fs::create_dir_all(backups_dir)
        .map_err(|e| format!("Failed to create backups directory: {}", e))?;

    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let dest = backups_dir.join(format!("folio-auto-{}.zip", today));
    if !dest.exists() {
        // VACUUM INTO gives a consistent copy, including committed WAL pages,
        // without pausing the app or shipping a half-written database file.
        let snapshot = backups_dir.join(".folio-auto-snapshot.db");
        let _ = fs::remove_file(&snapshot);
        let conn = rusqlite::Connection::open(db_path)
            .map_err(|e| format!("Failed to open database for snapshot: {}", e))?;
        conn.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(|e| e.to_string())?;
        conn.execute(
            "VACUUM INTO ?1",
            [snapshot.to_string_lossy().into_owned()],
        )
        .map_err(|e| format!("Failed to snapshot database: {}", e))?;
        drop(conn);

        // Write to a temporary file and rename only on success, so an interrupted
        // run can never leave a partial zip that later runs mistake for a backup.
        let temp = backups_dir.join(format!(".folio-auto-{}.zip.tmp", today));
        let _ = fs::remove_file(&temp);
        let result = backup_vault_zip(&snapshot, media_dir, vault_dir, &temp);
        let _ = fs::remove_file(&snapshot);
        result?;

        if let Err(err) = fs::rename(&temp, &dest) {
            let _ = fs::remove_file(&temp);
            return Err(format!("Failed to finalize automatic backup: {}", err));
        }
    }

    prune_auto_backups(backups_dir, 10);
    Ok(dest)
}

fn prune_auto_backups(backups_dir: &Path, keep: usize) {
    let Ok(read_dir) = fs::read_dir(backups_dir) else {
        return;
    };
    let mut files: Vec<PathBuf> = read_dir
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            let name = path.file_name()?.to_str()?;
            if name.starts_with("folio-auto-") && name.ends_with(".zip") {
                Some(path)
            } else {
                None
            }
        })
        .collect();
    files.sort_by(|a, b| b.file_name().cmp(&a.file_name()));
    for path in files.into_iter().skip(keep) {
        let _ = fs::remove_file(path);
    }
}

pub fn extract_backup_zip(
    src_path: &Path,
    db_path: &Path,
    media_dir: &Path,
) -> Result<(), String> {
    if !src_path.exists() || !src_path.is_file() {
        return Err("Backup zip file not found".to_string());
    }

    let file = File::open(src_path).map_err(|e| format!("Failed to open backup zip: {}", e))?;
    let mut archive =
        ZipArchive::new(file).map_err(|e| format!("Invalid backup zip archive: {}", e))?;

    let db_dir = db_path.parent().ok_or("Invalid database location")?;
    fs::create_dir_all(db_dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(media_dir).map_err(|e| e.to_string())?;
    let mut database = tempfile::NamedTempFile::new_in(db_dir).map_err(|e| e.to_string())?;
    let mut expected_books = {
        let mut entry = archive.by_name("folio_notes.db")
            .map_err(|_| "Backup zip does not contain folio_notes.db")?;
        std::io::copy(&mut entry, database.as_file_mut())
            .map_err(|e| format!("Failed to unpack the backup database: {e}"))?;
        database.as_file().sync_all().map_err(|e| e.to_string())?;
        let validation = rusqlite::Connection::open_with_flags(
            database.path(), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        ).map_err(|e| format!("Invalid backup database: {e}"))?;
        let integrity: String = validation.query_row("PRAGMA quick_check", [], |r| r.get(0))
            .map_err(|e| format!("Invalid backup database: {e}"))?;
        let has_notes: bool = validation.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='notes')",
            [], |r| r.get(0),
        ).map_err(|e| e.to_string())?;
        if integrity != "ok" || !has_notes {
            return Err("This archive does not contain a valid Margin Ant database.".to_string());
        }
        book_catalog(&validation)?
    };

    // Verify every archive entry before publishing the restored catalog. TempPath
    // closes the handle between entries, including for a shelf with many books.
    let mut media = Vec::new();
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let Some(name) = entry.name().strip_prefix("media/") else { continue };
        if entry.is_dir() || name.is_empty() { continue; }
        let relative = Path::new(name);
        if name.contains(['\\', ':']) || !relative.components().all(|part| matches!(part, std::path::Component::Normal(_))) {
            return Err("Unexpected media filename in backup".into());
        }
        // Older archives can contain subdirectories. Folio looks up note attachments by basename.
        let file_name = relative.file_name().ok_or("Missing media filename")?;
        let output_dir = if relative.extension().is_some_and(|ext| ext == "foliobook") {
            let id = relative.file_stem().and_then(|s| s.to_str()).ok_or("Invalid book filename")?;
            let Some(size) = expected_books.remove(id) else { continue };
            let uuid = uuid::Uuid::parse_str(id).map_err(|_| "Invalid book in backup")?;
            if uuid.to_string() != id || entry.size() != size { return Err("Damaged book in backup".into()); }
            db_dir
        } else { media_dir };
        let target = output_dir.join(file_name);
        let mut restored = tempfile::NamedTempFile::new_in(output_dir).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, restored.as_file_mut())
            .map_err(|e| format!("Failed to restore {}: {e}", target.display()))?;
        restored.as_file().sync_all().map_err(|e| e.to_string())?;
        media.push((restored.into_temp_path(), target));
    }
    if !expected_books.is_empty() { return Err("The backup is missing one or more books.".into()); }
    for (source, target) in media {
        source.persist(&target).map_err(|e| format!("Failed to save {}: {e}", target.display()))?;
    }
    for suffix in ["-wal", "-shm"] {
        let sidecar = PathBuf::from(format!("{}{suffix}", db_path.display()));
        match fs::remove_file(sidecar) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => {}
        }
    }
    database.persist(db_path).map_err(|e| format!("Failed to restore the database: {e}"))?;
    Ok(())
}

pub fn open_folder_in_explorer(path: &Path) -> Result<(), String> {
    if !path.exists() {
        fs::create_dir_all(path)
            .map_err(|e| format!("Failed to create folder: {}", e))?;
    }

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {}", e))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {}", e))?;
    }

    Ok(())
}

#[cfg(test)]
mod reading_backup_tests {
    use super::*;

    #[test]
    fn backs_up_only_catalogued_books_from_both_locations_and_restores_their_bytes() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let media = root.join("media");
        fs::create_dir(&media).unwrap();
        let db_path = root.join("folio_notes.db");
        let db = crate::db::Database::open(&db_path).unwrap();
        let current = uuid::Uuid::new_v4().to_string();
        let legacy = uuid::Uuid::new_v4().to_string();
        let orphan = format!("{}.foliobook", uuid::Uuid::new_v4());
        for (directory, id, bytes) in [(root, &current, b"root"), (media.as_path(), &legacy, b"old!")] {
            fs::write(directory.join(format!("{id}.foliobook")), bytes).unwrap();
            db.lock_connection().unwrap().execute(
                "INSERT INTO reading_books (id,title,format,file_name,size_bytes,created_at,updated_at)
                 VALUES (?1,'Test','txt','sample.txt',4,'now','now')", [id],
            ).unwrap();
        }
        fs::write(media.join(format!("{current}.foliobook")), b"stale").unwrap();
        fs::write(media.join(&orphan), b"unfinished").unwrap();

        let archive = root.join("backup.zip");
        backup_vault_zip(&db_path, &media, &root.join("vault"), &archive).unwrap();
        let mut packed = ZipArchive::new(File::open(&archive).unwrap()).unwrap();
        assert!(packed.by_name(&format!("media/{orphan}")).is_err());
        assert_eq!(packed.len(), 3); // The catalog and exactly two books.
        drop(packed);

        let restored = root.join("restored");
        extract_backup_zip(&archive, &restored.join("folio_notes.db"), &restored.join("media")).unwrap();
        assert_eq!(fs::read(restored.join(format!("{current}.foliobook"))).unwrap(), b"root");
        assert_eq!(fs::read(restored.join(format!("{legacy}.foliobook"))).unwrap(), b"old!");
    }
}
