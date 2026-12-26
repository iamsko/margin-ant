use crate::covers;
use crate::db::{
    AppState, DailyEntry, Database, JournalDay, Folder, HabitStatus, Note, NoteSummary,
    NoteRevision, NoteRevisionSummary, TrashItem, RoutineWindow, SearchResult, Space, SpaceStack, VaultInfo,
};
use crate::links::{self, LinkMetadata, LinkPreview};
use crate::media::{self, ImportedMedia};
use crate::vault;
use std::path::PathBuf;
use tauri::{Manager, State};

pub struct AppContext {
    pub db: Database,
    pub db_path: PathBuf,
    pub media_dir: PathBuf,
    pub vault_dir: PathBuf,
}

fn mirror_note_best_effort(ctx: &AppContext, note_id: &str) {
    if let Ok((note, space_name, folder_name)) = ctx.db.get_note_with_context(note_id) {
        let _ = vault::sync_note_file(&ctx.vault_dir, &note, &space_name, &folder_name);
    }
}

fn mirror_all_best_effort(ctx: &AppContext) {
    if let Ok(notes) = ctx.db.list_all_notes_with_context() {
        let _ = vault::sync_all_notes(&ctx.vault_dir, &notes);
    }
}

// --- Spaces ---

#[tauri::command]
pub fn list_spaces(ctx: State<'_, AppContext>) -> Result<Vec<Space>, String> {
    ctx.db.list_spaces()
}

/// Creates a space, or saves changes to one. A new cover must have been staged first.
#[tauri::command]
pub fn save_space(
    ctx: State<'_, AppContext>,
    id: Option<String>,
    name: String,
    cover_path: Option<String>,
    cover_frame: Option<String>,
    // Keeps the replaced file, so a quick change can be undone.
    keep_replaced: Option<bool>,
) -> Result<Space, String> {
    let current = match &id {
        Some(id) => ctx.db.get_space(id)?.cover_path,
        None => None,
    };
    if let Some(cover) = &cover_path {
        if current.as_ref() != Some(cover) && !covers::is_stored_cover(&ctx.media_dir, cover) {
            return Err("That cover is no longer available. Add it again.".into());
        }
    }
    let changing = id.is_some();
    let (space, replaced) = ctx.db.save_space(id.as_deref(), &name, cover_path, cover_frame)?;
    if let Some(old) = replaced.filter(|_| keep_replaced != Some(true)) {
        if !ctx.db.covers_in_use()?.contains(&old) {
            media::delete_media_file(&ctx.media_dir, &old);
        }
    }
    if changing {
        mirror_all_best_effort(&ctx);
    }
    Ok(space)
}

#[tauri::command]
pub fn reorder_spaces(ctx: State<'_, AppContext>, ids: Vec<String>) -> Result<(), String> {
    ctx.db.reorder_spaces(&ids)
}

#[tauri::command]
pub fn set_space_archived(ctx: State<'_, AppContext>, id: String, archived: bool) -> Result<Space, String> {
    ctx.db.set_space_archived(&id, archived)
}

#[tauri::command]
pub fn set_space_big(ctx: State<'_, AppContext>, id: String, big: bool) -> Result<Space, String> {
    ctx.db.set_space_big(&id, big)
}

#[tauri::command]
pub fn list_stacks(ctx: State<'_, AppContext>) -> Result<Vec<SpaceStack>, String> {
    ctx.db.list_stacks()
}

#[tauri::command]
pub fn stack_spaces(ctx: State<'_, AppContext>, onto: String, moving: String) -> Result<(), String> {
    ctx.db.stack_spaces(&onto, &moving)
}

#[tauri::command]
pub fn unstack_space(ctx: State<'_, AppContext>, id: String) -> Result<(), String> {
    ctx.db.unstack_space(&id)
}

#[tauri::command]
pub fn dissolve_stack(ctx: State<'_, AppContext>, id: String) -> Result<(), String> {
    ctx.db.dissolve_stack(&id)
}

#[tauri::command]
pub fn create_stack(ctx: State<'_, AppContext>, name: String) -> Result<SpaceStack, String> {
    ctx.db.create_stack(&name)
}

#[tauri::command]
pub fn add_space_to_stack(ctx: State<'_, AppContext>, space: String, stack: String) -> Result<(), String> {
    ctx.db.add_space_to_stack(&space, &stack)
}

#[tauri::command]
pub fn rename_stack(ctx: State<'_, AppContext>, id: String, name: String) -> Result<(), String> {
    ctx.db.rename_stack(&id, &name)
}

#[tauri::command]
pub fn delete_space(ctx: State<'_, AppContext>, id: String) -> Result<(), String> {
    let old_cover = ctx.db.delete_space(&id)?;
    if let Some(old) = old_cover {
        media::delete_media_file(&ctx.media_dir, &old);
    }
    mirror_all_best_effort(&ctx);
    Ok(())
}

// --- Folders ---

#[tauri::command]
pub fn list_folders(
    ctx: State<'_, AppContext>,
    space_id: String,
) -> Result<Vec<Folder>, String> {
    ctx.db.list_folders(&space_id)
}

#[tauri::command]
pub fn list_all_folders(ctx: State<'_, AppContext>) -> Result<Vec<Folder>, String> {
    ctx.db.list_all_folders()
}

#[tauri::command]
pub fn create_folder(
    ctx: State<'_, AppContext>,
    space_id: String,
    name: String,
) -> Result<Folder, String> {
    ctx.db.create_folder(&space_id, &name)
}

#[tauri::command]
pub fn rename_folder(
    ctx: State<'_, AppContext>,
    id: String,
    name: String,
) -> Result<Folder, String> {
    let folder = ctx.db.rename_folder(&id, &name)?;
    mirror_all_best_effort(&ctx);
    Ok(folder)
}

#[tauri::command]
pub fn move_folder(
    ctx: State<'_, AppContext>,
    id: String,
    target_space_id: String,
) -> Result<Folder, String> {
    let folder = ctx.db.move_folder(&id, &target_space_id)?;
    mirror_all_best_effort(&ctx);
    Ok(folder)
}

#[tauri::command]
pub fn delete_folder(ctx: State<'_, AppContext>, id: String) -> Result<(), String> {
    ctx.db.delete_folder(&id)?;
    mirror_all_best_effort(&ctx);
    Ok(())
}

// --- Notes ---

#[tauri::command]
pub fn list_notes(
    ctx: State<'_, AppContext>,
    folder_id: String,
) -> Result<Vec<NoteSummary>, String> {
    ctx.db.list_notes(&folder_id)
}

#[tauri::command]
pub fn list_all_notes(ctx: State<'_, AppContext>) -> Result<Vec<NoteSummary>, String> {
    ctx.db.list_all_notes()
}

#[tauri::command]
pub fn get_note(ctx: State<'_, AppContext>, id: String) -> Result<Note, String> {
    ctx.db.get_note(&id)
}

#[tauri::command]
pub fn create_note(
    ctx: State<'_, AppContext>,
    folder_id: String,
    title: Option<String>,
) -> Result<Note, String> {
    let note = ctx.db.create_note(&folder_id, title)?;
    mirror_note_best_effort(&ctx, &note.id);
    Ok(note)
}

#[tauri::command]
pub fn get_title_style(ctx: State<'_, AppContext>, note_id: String) -> Result<String, String> {
    ctx.db.get_title_style(&note_id)
}

#[tauri::command]
pub fn set_title_style(ctx: State<'_, AppContext>, note_id: String, style: String) -> Result<(), String> {
    ctx.db.set_title_style(&note_id, &style)
}

#[tauri::command]
pub fn update_note(
    ctx: State<'_, AppContext>,
    id: String,
    title: String,
    content_json: String,
    content_html: String,
    content_text: String,
    content_md: Option<String>,
    annotations_json: Option<String>,
    tags_json: Option<String>,
    manual_tags_json: Option<String>,
) -> Result<Note, String> {
    let note = ctx.db.update_note(
        &id,
        &title,
        &content_json,
        &content_html,
        &content_text,
        content_md.as_deref(),
        annotations_json.as_deref(),
        tags_json.as_deref(),
        manual_tags_json.as_deref(),
    )?;
    mirror_note_best_effort(&ctx, &note.id);
    Ok(note)
}

#[tauri::command]
pub fn toggle_pin_note(
    ctx: State<'_, AppContext>,
    id: String,
    pinned: bool,
) -> Result<NoteSummary, String> {
    let summary = ctx.db.toggle_pin_note(&id, pinned)?;
    mirror_note_best_effort(&ctx, &id);
    Ok(summary)
}

#[tauri::command]
pub fn move_note_relative(
    ctx: State<'_, AppContext>,
    folder_id: String,
    note_id: String,
    target_id: String,
    after: bool,
) -> Result<Vec<NoteSummary>, String> {
    let (notes, pin_changed) = ctx.db.move_note_relative(&folder_id, &note_id, &target_id, after)?;
    if pin_changed {
        mirror_note_best_effort(&ctx, &note_id);
    }
    Ok(notes)
}

#[tauri::command]
pub fn move_note(
    ctx: State<'_, AppContext>,
    id: String,
    target_folder_id: String,
) -> Result<Note, String> {
    let note = ctx.db.move_note(&id, &target_folder_id)?;
    mirror_note_best_effort(&ctx, &note.id);
    Ok(note)
}

#[tauri::command]
pub fn delete_note(ctx: State<'_, AppContext>, id: String) -> Result<(), String> {
    ctx.db.delete_note(&id)?;
    vault::remove_note_file(&ctx.vault_dir, &id);
    Ok(())
}

#[tauri::command]
pub fn list_trash(ctx: State<'_, AppContext>) -> Result<Vec<TrashItem>, String> {
    ctx.db.list_trash()
}

#[tauri::command]
pub fn restore_note(ctx: State<'_, AppContext>, id: String) -> Result<Note, String> {
    let note = ctx.db.restore_note(&id)?;
    mirror_note_best_effort(&ctx, &note.id);
    Ok(note)
}

#[tauri::command]
pub fn purge_note(ctx: State<'_, AppContext>, id: String) -> Result<(), String> {
    ctx.db.purge_note(&id)
}

#[tauri::command]
pub fn empty_trash(ctx: State<'_, AppContext>) -> Result<usize, String> {
    ctx.db.empty_trash()
}

#[tauri::command]
pub fn list_note_revisions(
    ctx: State<'_, AppContext>,
    note_id: String,
) -> Result<Vec<NoteRevisionSummary>, String> {
    ctx.db.list_note_revisions(&note_id)
}

#[tauri::command]
pub fn get_note_revision(
    ctx: State<'_, AppContext>,
    note_id: String,
    revision_id: String,
) -> Result<NoteRevision, String> {
    ctx.db.get_note_revision(&note_id, &revision_id)
}

#[tauri::command]
pub fn restore_note_revision(
    ctx: State<'_, AppContext>,
    note_id: String,
    revision_id: String,
) -> Result<Note, String> {
    let note = ctx.db.restore_note_revision(&note_id, &revision_id)?;
    mirror_note_best_effort(&ctx, &note.id);
    Ok(note)
}

// --- Search ---

#[tauri::command]
pub fn search_notes(
    ctx: State<'_, AppContext>,
    query: String,
    space_id: Option<String>,
) -> Result<Vec<SearchResult>, String> {
    ctx.db.search_notes(&query, space_id.as_deref())
}

// --- Daily journal ---

#[tauri::command]
pub fn get_daily_entry(ctx: State<'_, AppContext>, date: String) -> Result<DailyEntry, String> {
    ctx.db.get_daily_entry(&date)
}

#[tauri::command]
pub fn save_daily_entry(
    ctx: State<'_, AppContext>,
    date: String,
    body: String,
    goals_json: String,
    plan_json: String,
) -> Result<DailyEntry, String> {
    ctx.db.save_daily_entry(&date, &body, &goals_json, &plan_json)
}

#[tauri::command]
pub fn list_journal(
    ctx: State<'_, AppContext>,
    from: String,
    to: String,
    limit: u32,
) -> Result<Vec<JournalDay>, String> {
    ctx.db.list_journal(&from, &to, limit)
}

#[tauri::command]
pub fn list_daily_dates(
    ctx: State<'_, AppContext>,
    year: i32,
    month: u32,
) -> Result<Vec<String>, String> {
    ctx.db.list_daily_dates(year, month)
}

// --- Habits ---

#[tauri::command]
pub fn get_routine_window(ctx: State<'_, AppContext>) -> Result<RoutineWindow, String> {
    ctx.db.get_routine_window()
}

#[tauri::command]
pub fn set_routine_window(
    ctx: State<'_, AppContext>,
    start_min: i64,
    duration_min: i64,
) -> Result<(), String> {
    ctx.db.set_routine_window(start_min, duration_min)
}

#[tauri::command]
pub fn get_habits_for_day(
    ctx: State<'_, AppContext>,
    date: String,
) -> Result<Vec<HabitStatus>, String> {
    ctx.db.get_habits_for_day(&date)
}

#[tauri::command]
pub fn create_habit(
    ctx: State<'_, AppContext>,
    name: String,
    time_min: i64,
    color: String,
    duration_min: Option<i64>,
) -> Result<String, String> {
    ctx.db.create_habit(&name, time_min, &color, duration_min.unwrap_or(30))
}

#[tauri::command]
pub fn update_habit(
    ctx: State<'_, AppContext>,
    id: String,
    name: Option<String>,
    time_min: Option<i64>,
    color: Option<String>,
    duration_min: Option<i64>,
) -> Result<(), String> {
    ctx.db
        .update_habit(&id, name.as_deref(), time_min, color.as_deref(), duration_min)
}

#[tauri::command]
pub fn split_habit(
    ctx: State<'_, AppContext>,
    id: String,
    first_minutes: i64,
    second_name: String,
) -> Result<String, String> {
    ctx.db.split_habit(&id, first_minutes, &second_name)
}

#[tauri::command]
pub fn reorder_habits(ctx: State<'_, AppContext>, ordered_ids: Vec<String>) -> Result<(), String> {
    ctx.db.reorder_habits(&ordered_ids)
}

#[tauri::command]
pub fn delete_habit(ctx: State<'_, AppContext>, id: String) -> Result<(), String> {
    ctx.db.delete_habit(&id)
}

#[tauri::command]
pub fn set_habit_check(
    ctx: State<'_, AppContext>,
    date: String,
    habit_id: String,
    done: bool,
) -> Result<(), String> {
    ctx.db.set_habit_check(&date, &habit_id, done)
}

// --- Media ---

#[tauri::command]
pub fn import_image_from_path(
    ctx: State<'_, AppContext>,
    source_path: String,
) -> Result<ImportedMedia, String> {
    media::import_image_from_path(&ctx.media_dir, &source_path)
}

#[tauri::command]
pub fn import_image_from_bytes(
    ctx: State<'_, AppContext>,
    filename: String,
    base64_data: String,
) -> Result<ImportedMedia, String> {
    media::import_image_from_bytes(&ctx.media_dir, &filename, &base64_data)
}


// --- Link Metadata, Reader Preview & External Browser ---

#[tauri::command]
pub async fn fetch_link_metadata(url: String) -> Result<LinkMetadata, String> {
    tauri::async_runtime::spawn_blocking(move || links::fetch_link_metadata(&url))
        .await.map_err(|err| err.to_string())?
}

#[tauri::command]
pub fn fetch_link_preview(url: String) -> Result<LinkPreview, String> {
    links::fetch_link_preview(&url)
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    links::open_external_url(&url)
}

// --- Vault, Export & Backup ---

#[tauri::command]
pub fn get_vault_info(ctx: State<'_, AppContext>) -> Result<VaultInfo, String> {
    Ok(VaultInfo {
        vault_dir: ctx.vault_dir.to_string_lossy().into_owned(),
        db_path: ctx.db_path.to_string_lossy().into_owned(),
        media_dir: ctx.media_dir.to_string_lossy().into_owned(),
    })
}

#[tauri::command]
pub fn get_vault_dir(ctx: State<'_, AppContext>) -> Result<String, String> {
    Ok(ctx.vault_dir.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn open_vault_folder(ctx: State<'_, AppContext>) -> Result<(), String> {
    vault::open_folder_in_explorer(&ctx.vault_dir)
}

#[tauri::command]
pub fn open_folder_in_explorer(path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Folder path cannot be empty".to_string());
    }
    vault::open_folder_in_explorer(&PathBuf::from(trimmed))
}

#[tauri::command]
pub fn export_note_markdown(
    ctx: State<'_, AppContext>,
    note_id: String,
    dest_path: String,
) -> Result<String, String> {
    let (note, space_name, folder_name) = ctx.db.get_note_with_context(&note_id)?;
    vault::export_note_markdown(&note, &space_name, &folder_name, &PathBuf::from(dest_path))
}

#[tauri::command]
pub fn export_space_zip(
    ctx: State<'_, AppContext>,
    space_id: String,
    dest_path: String,
) -> Result<String, String> {
    let (space_name, notes) = ctx.db.list_space_notes_with_folder(&space_id)?;
    vault::export_space_zip(&space_name, &notes, &ctx.media_dir, &PathBuf::from(dest_path))
}

#[tauri::command]
pub async fn backup_vault_zip(app: tauri::AppHandle, dest_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let ctx = app.state::<AppContext>();
        write_backup(&ctx, &PathBuf::from(dest_path))
    }).await.map_err(|e| e.to_string())?
}

fn write_backup(ctx: &AppContext, dest_path: &std::path::Path) -> Result<String, String> {
    mirror_all_best_effort(ctx);
    let _connection = ctx.db.lock_connection()?;
    vault::backup_vault_zip(
        &ctx.db_path,
        &ctx.media_dir,
        &ctx.vault_dir,
        dest_path,
    )
}

#[tauri::command]
pub fn restore_vault_zip(ctx: State<'_, AppContext>, src_path: String) -> Result<(), String> {
    ctx.db
        .restore_from_zip(&PathBuf::from(src_path), &ctx.db_path, &ctx.media_dir)?;
    mirror_all_best_effort(&ctx);
    Ok(())
}

// --- App State ---

#[tauri::command]
pub fn get_app_state(ctx: State<'_, AppContext>) -> Result<AppState, String> {
    ctx.db.get_app_state()
}

#[tauri::command]
pub fn set_app_state(
    ctx: State<'_, AppContext>,
    active_space_id: Option<String>,
    active_folder_id: Option<String>,
    active_note_id: Option<String>,
    theme: Option<String>,
    editor_mode: Option<String>,
) -> Result<AppState, String> {
    ctx.db.set_app_state(
        active_space_id,
        active_folder_id,
        active_note_id,
        theme,
        editor_mode,
    )
}
