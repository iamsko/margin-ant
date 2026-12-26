// Live editing. While `Live editing.cmd` runs, the app shows its screens straight from the
// development server, so a saved change appears in about a second without a build or a restart.
// When the server stops, the app goes back to its own screens by itself.
//
// Also: loose-file mods. A mod built into %APPDATA%\MarginAnt\mods\<id>\mod.js is loaded when
// the app starts and swapped in place when the file changes, with no build of the app at all.

use serde::Serialize;
use std::{
    net::{TcpStream, ToSocketAddrs},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, UNIX_EPOCH},
};

use crate::live_ui::config_dir;

/// The only address the app follows. It matches the `remote` entry in capabilities/default.json.
pub const DEV_URL: &str = "http://localhost:1420/";
const DEV_PORT: u16 = 1420;
const FLAG: &str = "live-edit.json";
const MAX_MOD: u64 = 8 * 1024 * 1024;

#[cfg(windows)]
const HOME_URL: &str = "http://tauri.localhost/";
#[cfg(not(windows))]
const HOME_URL: &str = "tauri://localhost/";

fn server_answers() -> bool {
    let Ok(addrs) = ("localhost", DEV_PORT).to_socket_addrs() else { return false };
    addrs.into_iter().any(|a| TcpStream::connect_timeout(&a, Duration::from_millis(250)).is_ok())
}

#[derive(Serialize)]
pub struct Screens {
    /// The development server, while live editing is on and the server answers.
    dev: Option<&'static str>,
    /// The app's own screens.
    home: &'static str,
}

/// Where the main window should show its screens from right now. Async, so the check for the
/// server never holds up the window.
#[tauri::command]
pub async fn live_edit_screens() -> Screens {
    let on = config_dir().is_some_and(|d| d.join(FLAG).is_file()) && server_answers();
    Screens { dev: on.then_some(DEV_URL), home: HOME_URL }
}

/// A safety net. The page itself moves back to the app's screens when live editing stops, after
/// saving. If it cannot (a broken page), the core moves it after a few seconds.
pub fn watch_main_window<R: tauri::Runtime>(app: tauri::AppHandle<R>) {
    use tauri::Manager;
    std::thread::spawn(move || {
        let mut strikes = 0;
        loop {
            std::thread::sleep(Duration::from_secs(3));
            let Some(window) = app.get_webview_window("main") else { continue };
            let on_dev = window.url().is_ok_and(|u| u.as_str().starts_with(DEV_URL.trim_end_matches('/')));
            let dev_on = config_dir().is_some_and(|d| d.join(FLAG).is_file()) && server_answers();
            strikes = if on_dev && !dev_on { strikes + 1 } else { 0 };
            if strikes >= 3 {
                strikes = 0;
                if let Ok(home) = tauri::Url::parse(HOME_URL) {
                    let _ = window.navigate(home);
                }
            }
        }
    });
}

/// Settings kept in the page (theme, open room...) travel with the window when it moves
/// between the app's screens and the development server, which keep separate page storage.
#[derive(Default)]
pub struct Carry(Mutex<Option<String>>);

#[tauri::command]
pub fn live_edit_carry(state: tauri::State<'_, Carry>, data: String) {
    if let Ok(mut slot) = state.0.lock() {
        *slot = Some(data);
    }
}

#[tauri::command]
pub fn live_edit_take(state: tauri::State<'_, Carry>) -> Option<String> {
    state.0.lock().ok().and_then(|mut slot| slot.take())
}

pub fn mods_dir() -> Option<PathBuf> {
    config_dir().map(|d| d.join("mods"))
}

#[derive(Serialize, Debug, PartialEq)]
pub struct LooseMod {
    id: String,
    code: String,
}

/// Each `<id>/mod.js` in `dir` whose folder name is a valid mod name.
pub fn read_mods(dir: &Path) -> Vec<LooseMod> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut mods: Vec<LooseMod> = entries
        .flatten()
        .filter_map(|entry| {
            let id = entry.file_name().to_str()?.to_owned();
            crate::mods::check_room(&id).ok()?;
            let file = entry.path().join("mod.js");
            if std::fs::metadata(&file).ok()?.len() > MAX_MOD {
                return None;
            }
            Some(LooseMod { id, code: std::fs::read_to_string(file).ok()? })
        })
        .collect();
    mods.sort_by(|a, b| a.id.cmp(&b.id));
    mods
}

/// Changes whenever a loose-file mod is added, removed or rebuilt.
pub fn mods_stamp(dir: &Path) -> String {
    let Ok(entries) = std::fs::read_dir(dir) else { return String::new() };
    let mut parts: Vec<String> = entries
        .flatten()
        .filter_map(|entry| {
            let meta = std::fs::metadata(entry.path().join("mod.js")).ok()?;
            let at = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis();
            Some(format!("{}:{}:{}", entry.file_name().to_string_lossy(), meta.len(), at))
        })
        .collect();
    parts.sort();
    parts.join("|")
}

#[tauri::command]
pub fn loose_mods() -> Vec<LooseMod> {
    mods_dir().map(|d| read_mods(&d)).unwrap_or_default()
}

#[tauri::command]
pub fn loose_mods_stamp() -> String {
    mods_dir().map(|d| mods_stamp(&d)).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loose_mods_are_read_by_folder_name() {
        let dir = std::env::temp_dir().join(format!("ma-loose-mods-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        assert!(read_mods(&dir).is_empty(), "no folder yet");
        for (name, code) in [("scratch", "export default 1"), ("Bad Name", "x"), ("empty", "")] {
            std::fs::create_dir_all(dir.join(name)).unwrap();
            if !code.is_empty() {
                std::fs::write(dir.join(name).join("mod.js"), code).unwrap();
            }
        }
        let before = mods_stamp(&dir);
        assert_eq!(read_mods(&dir), vec![LooseMod { id: "scratch".into(), code: "export default 1".into() }]);
        std::fs::write(dir.join("scratch").join("mod.js"), "export default 22").unwrap();
        assert_ne!(mods_stamp(&dir), before, "a rebuilt mod changes the stamp");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
