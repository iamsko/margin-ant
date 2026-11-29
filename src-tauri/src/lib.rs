mod commands;
mod covers;
mod db;
mod diary;
mod epub_metadata;
mod links;
mod mcp_server;
mod media;
mod narrator_pack;
mod ocr;
mod reading;
mod reading_speech;
mod second_brain;
mod space_graphs;
mod updater;
mod vault;

use commands::AppContext;
use db::Database;
use tauri::http::{header::CONTENT_TYPE, Response, StatusCode};
use tauri::Manager;

#[tauri::command]
fn set_glass_opacity(window: tauri::WebviewWindow, enabled: bool, blur: Option<bool>) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{COLORREF, HWND};
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongW, SetLayeredWindowAttributes, SetWindowLongW, GWL_EXSTYLE,
            LWA_ALPHA, WS_EX_LAYERED,
        };
        use tauri::utils::config::WindowEffectsConfig;
        use tauri::window::{Effect, EffectsBuilder};
        // Acrylic is the blur behind the window. Turning it off leaves clear glass.
        if enabled && !blur.unwrap_or(true) {
            window.set_effects(None::<WindowEffectsConfig>).map_err(|e| e.to_string())?;
        } else {
            window
                .set_effects(EffectsBuilder::new().effect(Effect::Acrylic).build())
                .map_err(|e| e.to_string())?;
        }
        let hwnd = HWND(window.hwnd().map_err(|e| e.to_string())?.0);
        // Keep the backdrop visible even when Windows renders acrylic as an opaque tint.
        unsafe {
            let style = GetWindowLongW(hwnd, GWL_EXSTYLE);
            let layered = WS_EX_LAYERED.0 as i32;
            if enabled {
                SetWindowLongW(hwnd, GWL_EXSTYLE, style | layered);
                SetLayeredWindowAttributes(hwnd, COLORREF(0), 228, LWA_ALPHA)
                    .map_err(|e| e.to_string())?;
            } else if style & layered != 0 {
                SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA)
                    .map_err(|e| e.to_string())?;
                SetWindowLongW(hwnd, GWL_EXSTYLE, style & !layered);
            }
        }
    }
    #[cfg(not(windows))]
    {
        // On Linux (WebKitGTK), `transparent: true` in tauri.conf.json composites cleanly
        // whenever CSS sets opaque theme backgrounds and reveals the glass backdrop in Glass theme.
        let _ = (&window, enabled, blur);
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .register_asynchronous_uri_scheme_protocol("folio-book", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let state = app.state::<AppContext>();
                responder.respond(reading::book_response(&state.db, &state.media_dir, request));
            });
        })
        .register_uri_scheme_protocol("folio-media", |ctx, request| {
            let app_handle = ctx.app_handle();
            let app_ctx = app_handle.state::<AppContext>();
            let path = request.uri().path();

            match media::read_media_file(&app_ctx.media_dir, path) {
                Ok((bytes, content_type)) => Response::builder()
                    .status(StatusCode::OK)
                    .header(CONTENT_TYPE, content_type)
                    .header("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:")
                    .header("Access-Control-Allow-Origin", "*")
                    .body(bytes)
                    .unwrap_or_else(|_| {
                        Response::builder()
                            .status(StatusCode::INTERNAL_SERVER_ERROR)
                            .body(Vec::new())
                            .unwrap()
                    }),
                Err(_) => Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .header(CONTENT_TYPE, "text/plain")
                    .body(b"Not Found".to_vec())
                    .unwrap(),
            }
        })
        .setup(|app| {
            updater::cleanup_old_executable();

            let data_dir = app
                .path()
                .app_local_data_dir()
                .map_err(|e| format!("Failed to resolve app_local_data_dir: {}", e))?;

            std::fs::create_dir_all(&data_dir)
                .map_err(|e| format!("Failed to create app data dir: {}", e))?;

            let db_path = data_dir.join("folio_notes.db");
            let media_dir = data_dir.join("media");
            let vault_dir = data_dir.join("vault");
            media::ensure_media_dir(&media_dir)?;
            std::fs::create_dir_all(&vault_dir)
                .map_err(|e| format!("Failed to create vault dir: {}", e))?;

            let database = Database::open(&db_path)?;
            // Covers that were chosen but never saved, for example because the app closed.
            if let Ok(in_use) = database.covers_in_use() {
                covers::remove_unused(&media_dir, &in_use);
            }
            if let Err(err) = reading::recover_removals(&database, &media_dir) {
                eprintln!("Could not finish a pending book removal: {err}");
            }

            // Ensure Markdown vault mirror is in sync on startup
            if let Ok(all_notes) = database.list_all_notes_with_context() {
                let _ = vault::sync_all_notes(&vault_dir, &all_notes);
            }
            let _ = second_brain::sync_all_second_brains_vault(&database, &vault_dir);

            let initial_mcp_port = database
                .get_mcp_config()
                .map(|c| c.port)
                .unwrap_or(mcp_server::DEFAULT_MCP_PORT);
            let stdio_script_path =
                mcp_server::write_stdio_bridge_script(&data_dir, initial_mcp_port)?;
            let mcp_handle = mcp_server::McpServerHandle::start(
                database.clone(),
                media_dir.clone(),
                vault_dir.clone(),
                stdio_script_path,
                Some(app.handle().clone()),
            )?;
            app.manage(mcp_handle);

            // One rolling backup per day, kept beside the live data.

            let backups_dir = data_dir.join("backups");
            let _ = std::fs::create_dir_all(&backups_dir);

            let (auto_db, auto_media, auto_vault, auto_backups) = (
                db_path.clone(),
                media_dir.clone(),
                vault_dir.clone(),
                backups_dir.clone(),
            );
            let _ = std::thread::Builder::new()
                .name("folio-auto-backup".into())
                .spawn(move || {
                    // Let startup settle, then keep checking while the app stays open
                    // so a long session still rolls over at midnight.
                    std::thread::sleep(std::time::Duration::from_secs(2));
                    loop {
                        let _ = vault::auto_backup(
                            &auto_db,
                            &auto_media,
                            &auto_vault,
                            &auto_backups,
                        );
                        std::thread::sleep(std::time::Duration::from_secs(6 * 60 * 60));
                    }
                });

            app.manage(AppContext {
                db: database,
                db_path,
                media_dir,
                vault_dir,
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            set_glass_opacity,
            reading_speech::reading_voices,
            narrator_pack::narrator_pack_status,
            narrator_pack::install_narrator_pack,
            narrator_pack::cancel_narrator_pack_install,
            narrator_pack::narrator_pack_clip,
            narrator_pack::cancel_narrator_pack_clip,
            reading_speech::reading_speech_clip,
            reading_speech::cancel_reading_speech,
            reading::list_books,
            reading::import_book,
            reading::update_book,
            reading::save_book_progress,
            reading::list_book_marks,
            ocr::get_book_ocr,
            ocr::recognize_book_page,
            reading::save_book_mark,
            reading::delete_book_mark,
            reading::delete_book,
            commands::list_spaces,
            commands::save_space,
            commands::reorder_spaces,
            commands::set_space_big,
            commands::list_stacks,
            commands::stack_spaces,
            commands::unstack_space,
            commands::dissolve_stack,
            commands::rename_stack,
            covers::stage_cover_file,
            covers::stage_cover_data,
            covers::stage_cover_address,
            covers::discard_cover,
            commands::delete_space,
            commands::list_folders,
            commands::list_all_folders,
            commands::create_folder,
            commands::rename_folder,
            commands::move_folder,
            commands::delete_folder,
            commands::list_notes,
            commands::list_all_notes,
            commands::get_note,
            commands::create_note,
            commands::update_note,
            commands::get_title_style,
            commands::set_title_style,
            commands::toggle_pin_note,
            commands::move_note,
            commands::move_note_relative,
            commands::delete_note,
            commands::list_trash,
            commands::restore_note,
            commands::purge_note,
            commands::empty_trash,
            commands::list_note_revisions,
            commands::restore_note_revision,
            commands::get_backlinks,
            commands::search_notes,
            commands::get_daily_entry,
            commands::save_daily_entry,
            commands::list_daily_dates,
            commands::get_habits_for_day,
            commands::get_routine_window,
            commands::set_routine_window,
            commands::create_habit,
            commands::update_habit,
            commands::split_habit,
            commands::reorder_habits,
            commands::delete_habit,
            commands::set_habit_check,
            commands::import_image_from_path,
            commands::import_image_from_bytes,
            commands::fetch_link_metadata,
            commands::fetch_link_preview,
            commands::open_external_url,
            commands::get_vault_info,
            commands::get_vault_dir,
            commands::open_vault_folder,
            commands::open_folder_in_explorer,
            commands::export_note_markdown,
            commands::export_space_zip,
            commands::backup_vault_zip,
            commands::restore_vault_zip,
            commands::get_app_state,
            commands::set_app_state,
            space_graphs::list_graphs,
            diary::get_diary_spread,
            diary::open_sketch_spread,
            diary::read_sketch_spread,
            diary::append_sketch_spread,
            diary::save_sketch_spread,
            diary::save_diary_spread,
            space_graphs::create_graph,
            space_graphs::get_graph,
            space_graphs::save_graph,
            space_graphs::delete_graph,
            second_brain::list_second_brains,
            second_brain::create_second_brain,
            second_brain::update_second_brain,
            second_brain::set_second_brain_ai_access,
            second_brain::delete_second_brain,
            second_brain::get_second_brain_snapshot,
            second_brain::create_brain_node,
            second_brain::update_brain_node,
            second_brain::delete_brain_node,
            second_brain::connect_brain_nodes,
            second_brain::disconnect_brain_nodes,
            second_brain::save_brain_graph_settings,
            second_brain::export_second_brain_zip,
            mcp_server::get_mcp_server_status,
            mcp_server::get_brain_mod_enabled,
            mcp_server::set_brain_mod_enabled,
            mcp_server::set_mcp_server_enabled,
            mcp_server::set_mcp_server_port,
            mcp_server::ping_mcp_server,
            updater::check_for_updates,
            updater::install_release_update,
            updater::restart_after_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Margin Ant");
}
