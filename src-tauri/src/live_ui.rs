// Live screens: the app's screens (HTML, scripts, styles) can be loaded from a folder on disk
// instead of the copy built into the .exe. Updating a screen then needs only `npm run build`
// and a reload, not a full Rust build and reinstall.
//
// The folder is used only when its `ui.json` names this exact app version, so screens built
// for a different core are never mixed with it. Anything missing or unreadable falls back to
// the screens built into the app, which always work.

use std::{
    borrow::Cow,
    path::{Component, Path, PathBuf},
};
use tauri::{
    utils::assets::{AssetKey, AssetsIter, CspHash},
    Assets, Runtime,
};

pub const CORE_VERSION: &str = env!("CARGO_PKG_VERSION");
const MARKER: &str = "ui.json";
const MAX_MARKER: u64 = 4096;

/// %APPDATA%\MarginAnt on Windows, ~/.config/MarginAnt elsewhere: home of the live screens,
/// the big engines and the loose-file mods.
pub fn config_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    let base = std::env::var_os("APPDATA").map(PathBuf::from);
    #[cfg(not(windows))]
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")));
    base.map(|b| b.join("MarginAnt"))
}

/// Where the live screens live: %APPDATA%\MarginAnt\live-ui.
pub fn live_dir() -> Option<PathBuf> {
    config_dir().map(|b| b.join("live-ui"))
}

/// Big files that rarely change (the PDF and Writer engines, under /documents). Local builds
/// leave them out of the .exe, which makes the build minutes faster, and read them from here.
pub fn engines_dir() -> Option<PathBuf> {
    config_dir().map(|b| b.join("engines"))
}

/// The marker text, if the folder holds screens made for this core.
pub fn read_marker(dir: &Path, core: &str) -> Option<String> {
    let path = dir.join(MARKER);
    if std::fs::metadata(&path).ok()?.len() > MAX_MARKER {
        return None;
    }
    let text = std::fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    if value.get("core")?.as_str()? != core || !dir.join("index.html").is_file() {
        return None;
    }
    Some(text)
}

/// Turns an asset key such as "/assets/app.js" into a path inside `dir`, refusing anything that
/// would step outside it.
pub fn safe_join(dir: &Path, key: &str) -> Option<PathBuf> {
    let rel = Path::new(key.trim_start_matches(['/', '\\']));
    if rel.as_os_str().is_empty() {
        return None;
    }
    for part in rel.components() {
        if !matches!(part, Component::Normal(_)) {
            return None;
        }
    }
    Some(dir.join(rel))
}

/// Stands in for a moment while the built-in screens are moved into [`LiveAssets`].
pub struct NoAssets;

impl<R: Runtime> Assets<R> for NoAssets {
    fn get(&self, _key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }
    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }
    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

pub struct LiveAssets<R: Runtime> {
    /// The live folder while it holds screens for this core. Checked again each time a page
    /// (index.html) loads, so a reload picks up screens pushed while the app was open.
    dir: std::sync::RwLock<Option<PathBuf>>,
    built_in: Box<dyn Assets<R>>,
}

fn usable_dir() -> Option<PathBuf> {
    live_dir().filter(|d| read_marker(d, CORE_VERSION).is_some())
}

impl<R: Runtime> LiveAssets<R> {
    pub fn new(built_in: Box<dyn Assets<R>>) -> Self {
        Self { dir: std::sync::RwLock::new(usable_dir()), built_in }
    }
}

impl<R: Runtime> Assets<R> for LiveAssets<R> {
    fn setup(&self, app: &tauri::App<R>) {
        self.built_in.setup(app)
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        if key.as_ref().ends_with(".html") {
            if let Ok(mut dir) = self.dir.write() {
                *dir = usable_dir();
            }
        }
        let dir = self.dir.read().ok().and_then(|d| d.clone());
        if let Some(path) = dir.as_deref().and_then(|d| safe_join(d, key.as_ref())) {
            if let Ok(bytes) = std::fs::read(path) {
                return Some(Cow::Owned(bytes));
            }
        }
        if let Some(bytes) = self.built_in.get(key) {
            return Some(bytes);
        }
        let path = engines_dir().and_then(|d| safe_join(&d, key.as_ref()))?;
        std::fs::read(path).ok().map(Cow::Owned)
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        self.built_in.iter()
    }

    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.built_in.csp_hashes(html_path)
    }
}

/// The marker of the live screens on disk now, so the open app can offer a reload after an update.
#[tauri::command]
pub fn live_ui_stamp() -> Option<String> {
    live_dir().and_then(|d| read_marker(&d, CORE_VERSION))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_cannot_leave_the_folder() {
        let dir = Path::new("base");
        assert_eq!(safe_join(dir, "/assets/a.js"), Some(dir.join("assets").join("a.js")));
        assert_eq!(safe_join(dir, "index.html"), Some(dir.join("index.html")));
        assert_eq!(safe_join(dir, "/../secret.txt"), None);
        assert_eq!(safe_join(dir, "/assets/../../x"), None);
        assert_eq!(safe_join(dir, "/"), None);
        assert_eq!(safe_join(dir, "C:/Windows/win.ini"), None);
    }

    #[test]
    fn only_screens_for_this_core_are_used() {
        let dir = std::env::temp_dir().join(format!("ma-live-ui-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert!(read_marker(&dir, "1.0.0").is_none(), "no marker");
        std::fs::write(dir.join(MARKER), r#"{"core":"1.0.0","built":"x"}"#).unwrap();
        assert!(read_marker(&dir, "1.0.0").is_none(), "no index.html");
        std::fs::write(dir.join("index.html"), "<html></html>").unwrap();
        assert!(read_marker(&dir, "1.0.0").is_some());
        assert!(read_marker(&dir, "2.0.0").is_none(), "made for another core");
        std::fs::write(dir.join(MARKER), "not json").unwrap();
        assert!(read_marker(&dir, "1.0.0").is_none(), "damaged marker");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
