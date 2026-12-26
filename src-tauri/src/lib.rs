mod appdata;
mod backdrop;
mod live_ui;
mod live_edit;
mod app_commands {
    // APP_COMMANDS: every command in generate_handler! below, listed by build.rs.
    include!(concat!(env!("OUT_DIR"), "/app_commands.rs"));
}
mod calendar;
mod mods;
mod studio_inbox;
mod document_files;
mod sidekick;
mod commands;
mod covers;
mod db;
mod diary;
mod epub_metadata;
mod links;
mod media;
mod listen;
mod narrator_pack;
mod ocr;
mod reading;
mod reading_speech;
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
        // Read away from the window's own thread, so a large backdrop video never holds it up.
        .register_asynchronous_uri_scheme_protocol("folio-media", |ctx, request, responder| {
            let app_handle = ctx.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || responder.respond({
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
            }));
        })
        // Sticky notes that float on the desktop are their own small windows. When the main
        // window goes away they go too, so closing Margin Ant really closes it.
        .manage(document_files::Drops::default())
        .manage(live_edit::Carry::default())
        .on_webview_event(|webview, event| {
            if let tauri::WebviewEvent::DragDrop(drop) = event {
                webview.state::<document_files::Drops>().note(webview.label(), drop);
            }
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(drop) = event {
                window.state::<document_files::Drops>().note(window.label(), drop);
            }
            if window.label() == "main" {
                if let tauri::WindowEvent::Destroyed = event {
                    for (label, other) in window.app_handle().webview_windows() {
                        if label.starts_with("sticky-") {
                            let _ = other.destroy();
                        }
                    }
                }
            }
        })
        .setup(|app| {
            app.add_capability(app_commands_capability())?;
            live_edit::watch_main_window(app.handle().clone());
            updater::cleanup_old_executable();

            let own_dir = app
                .path()
                .app_local_data_dir()
                .map_err(|e| format!("Failed to resolve app_local_data_dir: {}", e))?;
            // One shared data folder for every build, when a pointer file names it.
            let data_dir = appdata::resolve_data_dir(&own_dir);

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

            // One rolling backup per day, kept beside the live data.

            let backups_dir = data_dir.join("backups");
            let _ = std::fs::create_dir_all(&backups_dir);

            let auto_store = data_dir.join("store");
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
                        // Settings and templates are kept with the daily backup too.
                        appdata::copy_store(&auto_store, &auto_backups.join("store"));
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
            appdata::read_store,
            appdata::write_store,
            appdata::read_window_layout,
            appdata::save_window_layout,
            appdata::protect_secret,
            appdata::unprotect_secret,
            reading_speech::reading_voices,
            listen::listen_status,
            listen::listen_start,
            listen::listen_words,
            listen::listen_install,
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
            commands::set_space_archived,
            commands::list_stacks,
            commands::stack_spaces,
            commands::unstack_space,
            commands::dissolve_stack,
            commands::rename_stack,
            commands::create_stack,
            commands::add_space_to_stack,
            covers::stage_cover_file,
            covers::stage_cover_data,
            covers::stage_cover_address,
            covers::discard_cover,
            backdrop::stage_backdrop_file,
            backdrop::stage_backdrop_data,
            backdrop::stage_backdrop_address,
            backdrop::discard_backdrop,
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
            commands::get_note_revision,
            commands::restore_note_revision,
            commands::search_notes,
            commands::get_daily_entry,
            commands::save_daily_entry,
            commands::list_daily_dates,
            commands::list_journal,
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
            commands::set_app_state,            calendar::get_calendar,
            calendar::save_calendar,
            calendar::save_png,
            document_files::take_document_drop,
            document_files::save_document_file,
            studio_inbox::studio_inbox,
            studio_inbox::studio_follow,
            studio_inbox::studio_counts,
            studio_inbox::studio_call,
            live_ui::live_ui_stamp,
            live_edit::live_edit_screens,
            live_edit::live_edit_carry,
            live_edit::live_edit_take,
            live_edit::loose_mods,
            live_edit::loose_mods_stamp,
            mods::get_mod,
            mods::save_mod,
            sidekick::get_sidekick,
            sidekick::save_sidekick,
            diary::get_diary_spread,
            diary::open_sketch_spread,
            diary::read_sketch_spread,
            diary::append_sketch_spread,
            diary::save_sketch_spread,
            diary::save_diary_spread,            updater::check_for_updates,
            updater::install_release_update,
            updater::restart_after_update,
        ])
        .run(context_with_live_screens())
        .expect("error while running Margin Ant");
}

/// The app's context, with its screens read from the live folder when one matches this core.
fn context_with_live_screens() -> tauri::Context<tauri::Wry> {
    let mut context = tauri::generate_context!();
    let built_in = context.set_assets(Box::new(live_ui::NoAssets));
    context.set_assets(Box::new(live_ui::LiveAssets::new(built_in)));
    context
}

/// Lets the app's own windows use every command of the core, both on the screens built into the
/// app and while live editing (screens from the development server, which Tauri checks strictly).
fn app_commands_capability() -> tauri::ipc::CapabilityBuilder {
    let dev = live_edit::DEV_URL.trim_end_matches('/');
    let mut capability = tauri::ipc::CapabilityBuilder::new("app-commands")
        .windows(["main", "sticky-*", "item-*"])
        .local(true)
        .remote(dev.to_string())
        .remote(format!("{dev}/*"));
    for command in app_commands::APP_COMMANDS {
        capability = capability.permission(format!("allow-{}", command.replace('_', "-")));
    }
    capability
}
