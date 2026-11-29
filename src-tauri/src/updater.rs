use crate::{links, mcp_server::McpServerHandle};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    cmp::Ordering,
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::{Mutex, PoisonError},
    time::Duration,
};
use tauri::{ipc::Channel, AppHandle, State};

// The code and builds are private, so the app asks the website what is new.
const RELEASES_API: &str = "https://marginant.com/api/releases";
const DOWNLOAD_PAGE: &str = "https://marginant.com/download";
const DOWNLOAD_PREFIX: &str = "https://marginant.com/get/";
const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX_ASSET_BYTES: u64 = 300 * 1024 * 1024;
const MIN_ASSET_BYTES: u64 = 4096;
const PROGRESS_STEP_BYTES: u64 = 131_072; // 128 KB

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum AssetKind {
    Exe,
    AppImage,
    Deb,
}

impl AssetKind {
    pub(crate) fn from_name_or_url(value: &str) -> Option<Self> {
        let lower = value.trim().to_ascii_lowercase();
        if lower.ends_with(".exe") {
            Some(Self::Exe)
        } else if lower.ends_with(".appimage") {
            Some(Self::AppImage)
        } else if lower.ends_with(".deb") {
            Some(Self::Deb)
        } else {
            None
        }
    }

    fn default_filename(self) -> &'static str {
        match self {
            Self::Exe => "Margin-Ant-Windows-x64.exe",
            Self::AppImage => "Margin-Ant-Linux-x64.AppImage",
            Self::Deb => "Margin-Ant-Linux-x64.deb",
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseUpdateCheck {
    pub current_version: String,
    pub update_available: bool,
    pub latest_version: Option<String>,
    pub tag_name: Option<String>,
    pub release_name: Option<String>,
    pub release_notes: Option<String>,
    pub release_url: String,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub asset_size: Option<u64>,
    pub asset_sha256: Option<String>,
    pub is_prerelease: bool,
    pub published_at: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    pub stage: String,
    pub received: u64,
    pub total: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallUpdateResult {
    /// The new version is in place; the app has to restart into it.
    pub ready_to_restart: bool,
    pub saved_path: Option<String>,
    pub message: String,
}

/// A new version that is in place and waits for the app to restart into it.
struct PendingRestart {
    program: PathBuf,
    /// The earlier file, put back if the new one cannot start.
    backup: Option<PathBuf>,
}

static PENDING_RESTART: Mutex<Option<PendingRestart>> = Mutex::new(None);

#[cfg(any(target_os = "windows", target_os = "linux"))]
fn ready_to_restart(program: PathBuf, backup: Option<PathBuf>) -> InstallUpdateResult {
    *PENDING_RESTART.lock().unwrap_or_else(PoisonError::into_inner) = Some(PendingRestart { program, backup });
    InstallUpdateResult {
        ready_to_restart: true,
        saved_path: None,
        message: "Update installed. Restarting Margin Ant…".into(),
    }
}

fn start_new_version(pending: &PendingRestart) -> Result<(), String> {
    if Command::new(&pending.program).spawn().is_ok() {
        return Ok(());
    }
    if let Some(backup) = pending.backup.as_ref().filter(|backup| backup.is_file()) {
        if fs::remove_file(&pending.program).is_ok() {
            let _ = fs::rename(backup, &pending.program);
        }
    }
    Err("The new version could not start, so the earlier one was kept.".into())
}

/// Whether this copy was installed from a Linux package, which puts programs under /usr.
#[cfg(any(test, target_os = "linux"))]
fn installed_by_package(program: &Path) -> bool {
    program.starts_with("/usr")
}

/// Installs a downloaded package. The system shows its own password window.
#[cfg(target_os = "linux")]
fn install_package(installer: &Path, package: &Path) -> bool {
    Command::new(installer)
        .args(["/usr/bin/apt-get", "install", "-y"])
        .arg(package)
        .status()
        .is_ok_and(|status| status.success())
}

/// Closes the app and starts the version that was just installed.
#[tauri::command]
pub fn restart_after_update(app: AppHandle, mcp: State<'_, McpServerHandle>) -> Result<(), String> {
    let pending = PENDING_RESTART
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take()
        .ok_or("No update is waiting to start.")?;
    // Free the AI connection's port first, so the new version takes the same one.
    let listening = mcp.status().is_ok_and(|status| status.running);
    let _ = mcp.stop_listener();
    if let Err(error) = start_new_version(&pending) {
        if listening {
            let _ = mcp.set_enabled(true);
        }
        return Err(error);
    }
    app.exit(0);
    Ok(())
}

#[derive(Clone, Debug, Deserialize)]
pub(crate) struct GitHubRelease {
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    html_url: String,
    draft: bool,
    prerelease: bool,
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<GitHubAsset>,
}

#[derive(Clone, Debug, Deserialize)]
pub(crate) struct GitHubAsset {
    name: String,
    browser_download_url: String,
    size: u64,
    digest: Option<String>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
enum PrereleasePart {
    Numeric(u64),
    Alpha(String),
}

impl Ord for PrereleasePart {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self, other) {
            (Self::Numeric(a), Self::Numeric(b)) => a.cmp(b),
            // Per SemVer 2.0.0 §11.4.1: numeric identifiers always have lower precedence than non-numeric.
            (Self::Numeric(_), Self::Alpha(_)) => Ordering::Less,
            (Self::Alpha(_), Self::Numeric(_)) => Ordering::Greater,
            (Self::Alpha(a), Self::Alpha(b)) => a.cmp(b),
        }
    }
}

impl PartialOrd for PrereleasePart {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct SemVer {
    major: u64,
    minor: u64,
    patch: u64,
    prerelease: Vec<PrereleasePart>,
}

impl SemVer {
    pub(crate) fn parse(raw: &str) -> Option<Self> {
        let trimmed = raw.trim();
        let without_prefix = trimmed
            .strip_prefix("sko-")
            .or_else(|| trimmed.strip_prefix('v'))
            .or_else(|| trimmed.strip_prefix('V'))
            .unwrap_or(trimmed);

        // Strip optional +build metadata
        let without_build = without_prefix
            .split_once('+')
            .map(|(head, _)| head)
            .unwrap_or(without_prefix);

        let (core, pre_raw) = match without_build.split_once('-') {
            Some((c, p)) => (c, Some(p)),
            None => (without_build, None),
        };

        let mut nums = core.split('.');
        let major = nums.next()?.parse::<u64>().ok()?;
        let minor = nums.next()?.parse::<u64>().ok()?;
        let patch = nums.next()?.parse::<u64>().ok()?;
        if nums.next().is_some() {
            return None;
        }

        let mut prerelease = Vec::new();
        if let Some(pre) = pre_raw {
            if pre.is_empty() {
                return None;
            }
            for part in pre.split('.') {
                if part.is_empty() {
                    return None;
                }
                if part.bytes().all(|b| b.is_ascii_digit()) {
                    prerelease.push(PrereleasePart::Numeric(part.parse::<u64>().ok()?));
                } else {
                    prerelease.push(PrereleasePart::Alpha(part.to_ascii_lowercase()));
                }
            }
        }

        Some(Self {
            major,
            minor,
            patch,
            prerelease,
        })
    }

    fn display_string(&self, raw_tag: &str) -> String {
        let trimmed = raw_tag.trim();
        trimmed
            .strip_prefix('v')
            .or_else(|| trimmed.strip_prefix('V'))
            .unwrap_or(trimmed)
            .to_owned()
    }
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self.major, self.minor, self.patch).cmp(&(other.major, other.minor, other.patch)) {
            Ordering::Equal => {}
            non_eq => return non_eq,
        }

        // Per SemVer 2.0.0 §11.3: a normal version has higher precedence than a pre-release version.
        match (self.prerelease.is_empty(), other.prerelease.is_empty()) {
            (true, true) => Ordering::Equal,
            (true, false) => Ordering::Greater,
            (false, true) => Ordering::Less,
            (false, false) => {
                for (a, b) in self.prerelease.iter().zip(other.prerelease.iter()) {
                    match a.cmp(b) {
                        Ordering::Equal => continue,
                        non_eq => return non_eq,
                    }
                }
                self.prerelease.len().cmp(&other.prerelease.len())
            }
        }
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn parse_sha256_digest(digest: Option<&str>) -> Option<String> {
    let raw = digest?.trim();
    let hex = raw.strip_prefix("sha256:").unwrap_or(raw).trim();
    if hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        Some(hex.to_ascii_lowercase())
    } else {
        None
    }
}

pub(crate) fn pick_windows_asset(assets: &[GitHubAsset]) -> Option<&GitHubAsset> {
    assets
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case("Margin-Ant-Windows-x64.exe"))
        .or_else(|| {
            assets.iter().find(|a| {
                let lower = a.name.to_ascii_lowercase();
                lower.ends_with(".exe")
                    && (lower.contains("win") || lower.contains("x64") || lower.contains("margin"))
            })
        })
        .or_else(|| {
            assets
                .iter()
                .find(|a| a.name.to_ascii_lowercase().ends_with(".exe"))
        })
}

pub(crate) fn pick_linux_asset(
    assets: &[GitHubAsset],
    running_appimage: bool,
) -> Option<&GitHubAsset> {
    let exact_appimage = || {
        assets
            .iter()
            .find(|a| a.name.eq_ignore_ascii_case("Margin-Ant-Linux-x64.AppImage"))
    };
    let any_appimage = || {
        assets
            .iter()
            .find(|a| {
                let lower = a.name.to_ascii_lowercase();
                lower.ends_with(".appimage")
                    && (lower.contains("x64")
                        || lower.contains("amd64")
                        || lower.contains("x86_64")
                        || lower.contains("linux")
                        || lower.contains("margin"))
            })
            .or_else(|| {
                assets
                    .iter()
                    .find(|a| a.name.to_ascii_lowercase().ends_with(".appimage"))
            })
    };
    let exact_deb = || {
        assets
            .iter()
            .find(|a| a.name.eq_ignore_ascii_case("Margin-Ant-Linux-x64.deb"))
    };
    let any_deb = || {
        assets
            .iter()
            .find(|a| {
                let lower = a.name.to_ascii_lowercase();
                lower.ends_with(".deb")
                    && (lower.contains("x64")
                        || lower.contains("amd64")
                        || lower.contains("x86_64")
                        || lower.contains("linux")
                        || lower.contains("margin"))
            })
            .or_else(|| {
                assets
                    .iter()
                    .find(|a| a.name.to_ascii_lowercase().ends_with(".deb"))
            })
    };

    if running_appimage {
        exact_appimage()
            .or_else(any_appimage)
            .or_else(exact_deb)
            .or_else(any_deb)
    } else {
        exact_appimage()
            .or_else(exact_deb)
            .or_else(any_appimage)
            .or_else(any_deb)
    }
}

pub(crate) fn pick_platform_asset(assets: &[GitHubAsset]) -> Option<&GitHubAsset> {
    if cfg!(target_os = "windows") {
        pick_windows_asset(assets)
    } else if cfg!(target_os = "linux") {
        pick_linux_asset(assets, std::env::var_os("APPIMAGE").is_some())
    } else {
        None
    }
}

/// Turns the website's answer into releases that hold only this system's files.
/// An entry without a checksum is skipped, so it can never be installed unverified.
pub(crate) fn releases_from_website(body: &str, platforms: &[&str]) -> Result<Vec<GitHubRelease>, String> {
    #[derive(Deserialize)]
    struct Entry {
        available: bool,
        version: Option<String>,
        size: Option<u64>,
        sha256: Option<String>,
    }
    let list: std::collections::HashMap<String, Entry> = serde_json::from_str(body)
        .map_err(|_| "marginant.com sent an answer the app could not read.".to_string())?;
    let mut releases: Vec<GitHubRelease> = Vec::new();
    for &platform in platforms {
        let Some(entry) = list.get(platform).filter(|entry| entry.available) else { continue };
        let (Some(version), Some(size), Some(hash), Ok(kind)) = (
            entry.version.as_deref(),
            entry.size,
            parse_sha256_digest(entry.sha256.as_deref()),
            validate_download_url(&format!("{DOWNLOAD_PREFIX}{platform}")),
        ) else {
            continue;
        };
        let tag = format!("v{version}");
        let asset = GitHubAsset {
            name: kind.default_filename().to_owned(),
            browser_download_url: format!("{DOWNLOAD_PREFIX}{platform}"),
            size,
            digest: Some(format!("sha256:{hash}")),
        };
        match releases.iter_mut().find(|release| release.tag_name == tag) {
            Some(release) => release.assets.push(asset),
            None => releases.push(GitHubRelease {
                tag_name: tag,
                name: None,
                body: None,
                html_url: DOWNLOAD_PAGE.to_owned(),
                draft: false,
                prerelease: version.contains('-'),
                published_at: None,
                assets: vec![asset],
            }),
        }
    }
    Ok(releases)
}

/// The website's names for the downloads this installation can use.
fn this_systems_platforms() -> &'static [&'static str] {
    if cfg!(target_os = "windows") {
        &["windows"]
    } else if cfg!(target_os = "linux") {
        if std::env::var_os("APPIMAGE").is_some() { &["appimage"] } else { &["deb"] }
    } else {
        &[]
    }
}

pub(crate) fn required_checksum(value: Option<&str>) -> Result<String, String> {
    parse_sha256_digest(value)
        .ok_or_else(|| "The update has no checksum, so it was not installed. Download it from marginant.com.".to_string())
}

pub(crate) fn evaluate_releases(
    releases: &[GitHubRelease],
    current_version_str: &str,
) -> Result<ReleaseUpdateCheck, String> {
    let current = SemVer::parse(current_version_str)
        .ok_or_else(|| format!("Invalid current version: {current_version_str}"))?;

    let newest = releases
        .iter()
        .filter(|rel| !rel.draft)
        .filter_map(|rel| SemVer::parse(&rel.tag_name).map(|ver| (ver, rel)))
        .max_by(|(a_ver, _), (b_ver, _)| a_ver.cmp(b_ver));

    let Some((latest_ver, rel)) = newest else {
        return Ok(ReleaseUpdateCheck {
            current_version: current_version_str.to_owned(),
            update_available: false,
            latest_version: None,
            tag_name: None,
            release_name: None,
            release_notes: None,
            release_url: DOWNLOAD_PAGE.to_owned(),
            download_url: None,
            asset_name: None,
            asset_size: None,
            asset_sha256: None,
            is_prerelease: false,
            published_at: None,
        });
    };

    let update_available = latest_ver > current;
    let asset = pick_platform_asset(&rel.assets);

    Ok(ReleaseUpdateCheck {
        current_version: current_version_str.to_owned(),
        update_available,
        latest_version: Some(latest_ver.display_string(&rel.tag_name)),
        tag_name: Some(rel.tag_name.clone()),
        release_name: rel
            .name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned),
        release_notes: rel
            .body
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned),
        release_url: rel.html_url.clone(),
        download_url: asset.map(|a| a.browser_download_url.clone()),
        asset_name: asset.map(|a| a.name.clone()),
        asset_size: asset.map(|a| a.size),
        asset_sha256: asset.and_then(|a| parse_sha256_digest(a.digest.as_deref())),
        is_prerelease: rel.prerelease,
        published_at: rel.published_at.clone(),
    })
}

fn cleanup_adjacent_artifacts(bin_path: &Path) {
    if let Some(name) = bin_path.file_name().and_then(|n| n.to_str()) {
        let old_path = bin_path.with_file_name(format!("{name}.old"));
        if old_path.is_file() {
            let _ = fs::remove_file(old_path);
        }
        let tmp_path = bin_path.with_file_name(format!("{name}.update.tmp"));
        if tmp_path.is_file() {
            let _ = fs::remove_file(tmp_path);
        }
    }
}

pub fn cleanup_old_executable() {
    if let Ok(exe) = std::env::current_exe() {
        cleanup_adjacent_artifacts(&exe);
    }
    #[cfg(target_os = "linux")]
    if let Some(appimage) = std::env::var_os("APPIMAGE") {
        cleanup_adjacent_artifacts(&PathBuf::from(appimage));
    }
}

pub(crate) fn validate_download_url(url: &str) -> Result<AssetKind, String> {
    // Exactly the three download addresses. Nothing else is ever fetched or run.
    match url.strip_prefix(DOWNLOAD_PREFIX) {
        Some("windows") => Ok(AssetKind::Exe),
        Some("appimage") => Ok(AssetKind::AppImage),
        Some("deb") => Ok(AssetKind::Deb),
        _ => Err("Update downloads must come from marginant.com.".into()),
    }
}

pub(crate) fn validate_asset_header(
    kind: AssetKind,
    received: u64,
    header_bytes: &[u8],
) -> Result<(), &'static str> {
    match kind {
        AssetKind::Exe => {
            if received < MIN_ASSET_BYTES || !header_bytes.starts_with(b"MZ") {
                return Err("Downloaded file is not a valid Windows executable.");
            }
        }
        AssetKind::AppImage => {
            if received < MIN_ASSET_BYTES || !header_bytes.starts_with(b"\x7fELF") {
                return Err("Downloaded file is not a valid Linux AppImage.");
            }
        }
        AssetKind::Deb => {
            if received < MIN_ASSET_BYTES || !header_bytes.starts_with(b"!<arch>\n") {
                return Err("Downloaded file is not a valid Debian package.");
            }
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn user_downloads_dir() -> Option<PathBuf> {
    let profile = std::env::var_os("USERPROFILE")?;
    let dir = PathBuf::from(profile).join("Downloads");
    if dir.is_dir() || fs::create_dir_all(&dir).is_ok() {
        Some(dir)
    } else {
        None
    }
}

#[cfg(target_os = "linux")]
fn user_downloads_dir() -> Option<PathBuf> {
    let dir = std::env::var_os("XDG_DOWNLOAD_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME")
                .filter(|v| !v.is_empty())
                .map(|home| PathBuf::from(home).join("Downloads"))
        })?;
    if dir.is_dir() || fs::create_dir_all(&dir).is_ok() {
        Some(dir)
    } else {
        None
    }
}

fn sanitize_download_filename(asset_name: Option<&str>, kind: AssetKind) -> &str {
    asset_name
        .map(str::trim)
        .filter(|n| {
            !n.is_empty()
                && !n.contains(['/', '\\', ':'])
                && !n.contains("..")
                && AssetKind::from_name_or_url(n) == Some(kind)
        })
        .unwrap_or_else(|| kind.default_filename())
}

fn download_verified_asset(
    url: &str,
    kind: AssetKind,
    dest: &Path,
    expected_size: Option<u64>,
    expected_sha256: Option<&str>,
    progress: &Channel<UpdateProgress>,
) -> Result<(), String> {
    let _ = progress.send(UpdateProgress {
        stage: "Connecting to marginant.com…".into(),
        received: 0,
        total: expected_size.unwrap_or(0),
    });

    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(Duration::from_secs(180))
        .https_only(true)
        .build();

    let response = agent
        .get(url)
        .set("Accept-Encoding", "identity")
        .set("User-Agent", &format!("margin-ant/{CURRENT_VERSION}"))
        .call()
        .map_err(|_| "Could not download the update from marginant.com. Check your internet connection and try again.".to_string())?;

    let content_length = response
        .header("Content-Length")
        .and_then(|v| v.trim().parse::<u64>().ok());
    let total = content_length.or(expected_size).unwrap_or(0);

    if total > MAX_ASSET_BYTES {
        return Err("Update package exceeds expected size limit.".into());
    }
    if let (Some(cl), Some(expected)) = (content_length, expected_size) {
        if cl > 0 && expected > 0 && cl != expected {
            return Err("Update package size did not match release metadata.".into());
        }
    }

    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not prepare update folder: {e}"))?;
    }

    let mut reader = response.into_reader();
    let mut file = File::create(dest).map_err(|e| format!("Could not create update file: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65_536];
    let mut received: u64 = 0;
    let mut reported: u64 = 0;
    let mut header_bytes = [0u8; 8];

    loop {
        let count = reader
            .read(&mut buf)
            .map_err(|_| "Update download was interrupted. Please try again.".to_string())?;
        if count == 0 {
            break;
        }
        if received < 8 {
            let start = received as usize;
            let copy_len = (8 - start).min(count);
            header_bytes[start..start + copy_len].copy_from_slice(&buf[..copy_len]);
        }
        received += count as u64;
        if received > MAX_ASSET_BYTES {
            drop(file);
            let _ = fs::remove_file(dest);
            return Err("Update package exceeds expected size limit.".into());
        }
        hasher.update(&buf[..count]);
        file.write_all(&buf[..count])
            .map_err(|e| format!("Could not write update file: {e}"))?;

        if reported == 0 || received.saturating_sub(reported) >= PROGRESS_STEP_BYTES {
            let _ = progress.send(UpdateProgress {
                stage: "Downloading update…".into(),
                received,
                total,
            });
            reported = received;
        }
    }

    file.sync_all()
        .map_err(|e| format!("Could not finalize update file: {e}"))?;
    drop(file);

    if let Err(msg) = validate_asset_header(kind, received, &header_bytes) {
        let _ = fs::remove_file(dest);
        return Err(msg.into());
    }

    if let Some(cl) = content_length {
        if cl > 0 && received != cl {
            let _ = fs::remove_file(dest);
            return Err("Downloaded update was incomplete. Please try again.".into());
        }
    }

    if let Some(expected) = expected_size {
        if expected > 0 && received != expected {
            let _ = fs::remove_file(dest);
            return Err("Downloaded update was incomplete. Please try again.".into());
        }
    }

    if let Some(expected_hex) = expected_sha256 {
        let actual_hex = format!("{:x}", hasher.finalize());
        if !actual_hex.eq_ignore_ascii_case(expected_hex) {
            let _ = fs::remove_file(dest);
            return Err("Downloaded update did not pass SHA-256 verification.".into());
        }
    }

    let _ = progress.send(UpdateProgress {
        stage: "Applying update…".into(),
        received,
        total: total.max(received),
    });

    Ok(())
}

#[tauri::command]
pub async fn check_for_updates() -> Result<ReleaseUpdateCheck, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(12))
            .timeout_read(Duration::from_secs(15))
            .https_only(true)
            .build();

        let response = agent
            .get(RELEASES_API)
            .set("Accept", "application/json")
            .set("User-Agent", &format!("margin-ant/{CURRENT_VERSION}"))
            .call()
            .map_err(|_| "Could not reach marginant.com right now.".to_string())?;

        let body = response
            .into_string()
            .map_err(|_| "Could not read the answer from marginant.com.".to_string())?;
        let releases = releases_from_website(&body, this_systems_platforms())?;

        evaluate_releases(&releases, CURRENT_VERSION)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn install_release_update(
    download_url: String,
    asset_name: Option<String>,
    expected_size: Option<u64>,
    expected_sha256: Option<String>,
    progress: Channel<UpdateProgress>,
) -> Result<InstallUpdateResult, String> {
    let kind = validate_download_url(&download_url)?;
    let expected_hash_clean = Some(required_checksum(expected_sha256.as_deref())?);

    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            if kind == AssetKind::Exe {
                let current_exe = std::env::current_exe()
                    .map_err(|e| format!("Could not locate running app: {e}"))?;
                let exe_name = current_exe
                    .file_name()
                    .and_then(|n| n.to_str())
                    .ok_or("Invalid executable filename.")?;

                let staged_adjacent = current_exe.with_file_name(format!("{exe_name}.update.tmp"));
                let old_backup = current_exe.with_file_name(format!("{exe_name}.old"));

                // Try staging directly beside the running executable first for seamless self-replacement.
                let can_stage_adjacent = File::create(&staged_adjacent).is_ok();
                if can_stage_adjacent {
                    let _ = fs::remove_file(&staged_adjacent);
                    download_verified_asset(
                        &download_url,
                        kind,
                        &staged_adjacent,
                        expected_size,
                        expected_hash_clean.as_deref(),
                        &progress,
                    )?;

                    let _ = fs::remove_file(&old_backup);
                    if fs::rename(&current_exe, &old_backup).is_ok() {
                        match fs::rename(&staged_adjacent, &current_exe) {
                            Ok(()) => return Ok(ready_to_restart(current_exe, Some(old_backup))),
                            Err(_) => {
                                let _ = fs::rename(&old_backup, &current_exe);
                            }
                        }
                    }
                    let _ = fs::remove_file(&staged_adjacent);
                }
            }

            // Fallback when running from a write-protected folder (e.g., Program Files): save into Downloads.
            let downloads = user_downloads_dir().ok_or_else(|| {
                let _ = links::open_external_url(DOWNLOAD_PAGE);
                "Opened marginant.com in your browser to download the update.".to_string()
            })?;
            let safe_filename = sanitize_download_filename(asset_name.as_deref(), kind);
            let saved_dest = downloads.join(safe_filename);

            download_verified_asset(
                &download_url,
                kind,
                &saved_dest,
                expected_size,
                expected_hash_clean.as_deref(),
                &progress,
            )?;

            let _ = Command::new("explorer.exe")
                .arg(format!("/select,{}", saved_dest.display()))
                .spawn();

            return Ok(InstallUpdateResult {
                ready_to_restart: false,
                saved_path: Some(saved_dest.to_string_lossy().into_owned()),
                message: format!("Saved {} to Downloads.", safe_filename),
            });
        }

        #[cfg(target_os = "linux")]
        {
            use std::os::unix::fs::PermissionsExt;
            // Read now: once a package replaces the program, the system no longer reports its path.
            let packaged_program = std::env::current_exe().ok().filter(|program| installed_by_package(program));

            if kind == AssetKind::AppImage {
                if let Some(appimage_os) = std::env::var_os("APPIMAGE") {
                    let appimage_path = PathBuf::from(appimage_os);
                    let is_writable_appimage = appimage_path.is_file()
                        && appimage_path
                            .to_string_lossy()
                            .to_ascii_lowercase()
                            .ends_with(".appimage")
                        && fs::metadata(&appimage_path)
                            .map(|m| (m.permissions().mode() & 0o200) != 0)
                            .unwrap_or(false);

                    if is_writable_appimage {
                        if let Some(file_name) = appimage_path.file_name().and_then(|n| n.to_str())
                        {
                            let staged_adjacent =
                                appimage_path.with_file_name(format!("{file_name}.update.tmp"));
                            let old_backup =
                                appimage_path.with_file_name(format!("{file_name}.old"));

                            if File::create(&staged_adjacent).is_ok() {
                                let _ = fs::remove_file(&staged_adjacent);
                                download_verified_asset(
                                    &download_url,
                                    kind,
                                    &staged_adjacent,
                                    expected_size,
                                    expected_hash_clean.as_deref(),
                                    &progress,
                                )?;

                                fs::set_permissions(
                                    &staged_adjacent,
                                    fs::Permissions::from_mode(0o755),
                                )
                                .map_err(|e| {
                                    let _ = fs::remove_file(&staged_adjacent);
                                    format!("Could not mark updated AppImage executable: {e}")
                                })?;

                                let _ = fs::remove_file(&old_backup);
                                let had_backup = fs::hard_link(&appimage_path, &old_backup).is_ok();

                                if fs::rename(&staged_adjacent, &appimage_path).is_ok() {
                                    let backup = had_backup.then_some(old_backup);
                                    return Ok(ready_to_restart(appimage_path.clone(), backup));
                                } else if had_backup {
                                    let _ = fs::remove_file(&old_backup);
                                }
                                let _ = fs::remove_file(&staged_adjacent);
                            }
                        }
                    }
                }
            }

            let downloads = user_downloads_dir().ok_or_else(|| {
                let _ = links::open_external_url(DOWNLOAD_PAGE);
                "Opened marginant.com in your browser to download the update.".to_string()
            })?;
            let safe_filename = sanitize_download_filename(asset_name.as_deref(), kind);
            let saved_dest = downloads.join(safe_filename);

            download_verified_asset(
                &download_url,
                kind,
                &saved_dest,
                expected_size,
                expected_hash_clean.as_deref(),
                &progress,
            )?;

            if kind == AssetKind::AppImage {
                let _ = fs::set_permissions(&saved_dest, fs::Permissions::from_mode(0o755));
            }

            let mut message = format!("Saved {} to Downloads.", safe_filename);
            if let (AssetKind::Deb, Some(program)) = (kind, packaged_program) {
                let _ = progress.send(UpdateProgress {
                    stage: "Waiting for your password…".into(),
                    received: expected_size.unwrap_or(0),
                    total: expected_size.unwrap_or(0),
                });
                if install_package(Path::new("/usr/bin/pkexec"), &saved_dest) {
                    return Ok(ready_to_restart(program, None));
                }
                message.push_str(" It was not installed.");
            }

            let _ = Command::new("xdg-open").arg(&downloads).spawn();

            return Ok(InstallUpdateResult {
                ready_to_restart: false,
                saved_path: Some(saved_dest.to_string_lossy().into_owned()),
                message,
            });
        }

        #[cfg(not(any(target_os = "windows", target_os = "linux")))]
        {
            let _ = (
                &download_url,
                &asset_name,
                expected_size,
                &expected_hash_clean,
                &progress,
                kind,
            );
            let _ = links::open_external_url(DOWNLOAD_PAGE);
            Err("Opened marginant.com in your browser to download the update.".into())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_asset(name: &str, _tag: &str) -> GitHubAsset {
        GitHubAsset {
            name: name.to_owned(),
            browser_download_url: "https://marginant.com/get/windows".to_owned(),
            size: 24_410_112,
            digest: Some(
                "sha256:840c320345639ce721d3343426a01fc2e8742368a0874240492fd7ca57da01d1".into(),
            ),
        }
    }

    fn sample_release(tag: &str, draft: bool, prerelease: bool) -> GitHubRelease {
        GitHubRelease {
            tag_name: tag.to_owned(),
            name: Some(format!("Margin Ant {tag}")),
            body: Some("Faster notes and bug fixes.".into()),
            html_url: "https://marginant.com/download".to_owned(),
            draft,
            prerelease,
            published_at: Some("2026-11-28T16:00:00Z".into()),
            assets: vec![
                make_asset("Margin-Ant-Windows-x64.exe", tag),
                make_asset("Margin-Ant-Linux-x64.AppImage", tag),
                make_asset("Margin-Ant-Linux-x64.deb", tag),
            ],
        }
    }

    #[test]
    fn semver_orders_prereleases_and_stable_releases_accurately() {
        let b1 = SemVer::parse("v0.1.0-beta.1").unwrap();
        let b2 = SemVer::parse("0.1.0-beta.2").unwrap();
        let b10 = SemVer::parse("v0.1.0-beta.10").unwrap();
        let stable_01 = SemVer::parse("v0.1.0").unwrap();
        let next_beta = SemVer::parse("v0.2.0-beta.1").unwrap();
        let stable_02 = SemVer::parse("v0.2.0").unwrap();

        assert!(b1 < b2);
        assert!(b2 < b10);
        assert!(b10 < stable_01);
        assert!(stable_01 < next_beta);
        assert!(next_beta < stable_02);
    }

    #[test]
    fn ignores_drafts_and_only_flags_strictly_newer_releases() {
        let same_and_draft = vec![
            sample_release("v0.1.0-beta.1", false, true),
            sample_release("v0.2.0", true, false), // draft must be ignored!
        ];
        let res = evaluate_releases(&same_and_draft, "0.1.0-beta.1").unwrap();
        assert!(!res.update_available);
        assert_eq!(res.latest_version.as_deref(), Some("0.1.0-beta.1"));

        let newer_beta = vec![
            sample_release("v0.1.0-beta.1", false, true),
            sample_release("v0.1.0-beta.2", false, true),
        ];
        let res2 = evaluate_releases(&newer_beta, "0.1.0-beta.1").unwrap();
        assert!(res2.update_available);
        assert_eq!(res2.latest_version.as_deref(), Some("0.1.0-beta.2"));
        if cfg!(target_os = "windows") {
            assert_eq!(res2.asset_name.as_deref(), Some("Margin-Ant-Windows-x64.exe"));
        } else if cfg!(target_os = "linux") {
            assert_eq!(res2.asset_name.as_deref(), Some("Margin-Ant-Linux-x64.AppImage"));
        }
        assert_eq!(
            res2.asset_sha256.as_deref(),
            Some("840c320345639ce721d3343426a01fc2e8742368a0874240492fd7ca57da01d1")
        );

        let newer_stable = vec![
            sample_release("v0.1.0-beta.2", false, true),
            sample_release("v0.1.0", false, false),
        ];
        let res3 = evaluate_releases(&newer_stable, "0.1.0-beta.2").unwrap();
        assert!(res3.update_available);
        assert_eq!(res3.latest_version.as_deref(), Some("0.1.0"));
        assert!(!res3.is_prerelease);
    }

    #[test]
    fn windows_and_linux_asset_selection_priorities() {
        let full_assets = vec![
            make_asset("Margin-Ant-Linux-x64.deb", "v0.1.0-beta.2"),
            make_asset("Margin-Ant-Windows-x64.exe", "v0.1.0-beta.2"),
            make_asset("Margin-Ant-Linux-x64.AppImage", "v0.1.0-beta.2"),
        ];
        assert_eq!(
            pick_windows_asset(&full_assets).map(|a| a.name.as_str()),
            Some("Margin-Ant-Windows-x64.exe")
        );
        assert_eq!(
            pick_linux_asset(&full_assets, true).map(|a| a.name.as_str()),
            Some("Margin-Ant-Linux-x64.AppImage")
        );
        assert_eq!(
            pick_linux_asset(&full_assets, false).map(|a| a.name.as_str()),
            Some("Margin-Ant-Linux-x64.AppImage")
        );

        // Fallback .exe on Windows
        let custom_win = vec![make_asset("Margin Ant_0.1.0_x64-setup.exe", "v0.1.0")];
        assert_eq!(
            pick_windows_asset(&custom_win).map(|a| a.name.as_str()),
            Some("Margin Ant_0.1.0_x64-setup.exe")
        );

        // When APPIMAGE env is set vs unset and canonical AppImage name differs
        let mixed_linux = vec![
            make_asset("Margin-Ant-Linux-x64.deb", "v0.1.0-beta.2"),
            make_asset("Margin Ant_0.1.0_amd64.AppImage", "v0.1.0-beta.2"),
        ];
        assert_eq!(
            pick_linux_asset(&mixed_linux, true).map(|a| a.name.as_str()),
            Some("Margin Ant_0.1.0_amd64.AppImage")
        );
        assert_eq!(
            pick_linux_asset(&mixed_linux, false).map(|a| a.name.as_str()),
            Some("Margin-Ant-Linux-x64.deb")
        );

        // Deb-only release on Linux
        let deb_only = vec![make_asset("Margin-Ant-Linux-x64.deb", "v0.1.0-beta.2")];
        assert_eq!(
            pick_linux_asset(&deb_only, false).map(|a| a.name.as_str()),
            Some("Margin-Ant-Linux-x64.deb")
        );
    }

    #[test]
    fn binary_header_signature_validation_checks_mz_elf_and_deb_magic() {
        assert!(validate_asset_header(AssetKind::Exe, 8192, b"MZ\x90\x00\x03\x00\x00\x00").is_ok());
        assert!(validate_asset_header(AssetKind::Exe, 1024, b"MZ\x90\x00\x03\x00\x00\x00").is_err());
        assert!(validate_asset_header(AssetKind::Exe, 8192, b"\x7fELF\x02\x01\x01\x00").is_err());

        assert!(
            validate_asset_header(AssetKind::AppImage, 8192, b"\x7fELF\x02\x01\x01\x00").is_ok()
        );
        assert!(
            validate_asset_header(AssetKind::AppImage, 2048, b"\x7fELF\x02\x01\x01\x00").is_err()
        );
        assert!(validate_asset_header(AssetKind::AppImage, 8192, b"MZ\x90\x00\x03\x00\x00\x00").is_err());

        assert!(validate_asset_header(AssetKind::Deb, 8192, b"!<arch>\n").is_ok());
        assert!(validate_asset_header(AssetKind::Deb, 512, b"!<arch>\n").is_err());
        assert!(validate_asset_header(AssetKind::Deb, 8192, b"PK\x03\x04\x00\x00\x00\x00").is_err());
    }

    #[test]
    fn only_the_three_marginant_download_addresses_are_accepted() {
        assert_eq!(validate_download_url("https://marginant.com/get/windows"), Ok(AssetKind::Exe));
        assert_eq!(validate_download_url("https://marginant.com/get/appimage"), Ok(AssetKind::AppImage));
        assert_eq!(validate_download_url("https://marginant.com/get/deb"), Ok(AssetKind::Deb));
        for refused in [
            "http://marginant.com/get/windows",
            "https://marginant.com/get/windows?next=https://evil.example.com",
            "https://marginant.com/get/../windows",
            "https://marginant.com.evil.example.com/get/windows",
            "https://marginant.com/get/mac",
            "https://github.com/iamsko/sko/releases/download/v0.2.0/Margin-Ant-Windows-x64.exe",
        ] {
            assert!(validate_download_url(refused).is_err(), "{refused}");
        }
    }

    #[test]
    fn updates_are_read_from_the_website_for_this_system_only() {
        let hash = "a".repeat(64);
        let body = format!(
            r#"{{"windows":{{"available":true,"version":"0.2.0","size":100,"sha256":"{hash}"}},
                "appimage":{{"available":true,"version":"0.1.9","size":200,"sha256":"{hash}"}},
                "deb":{{"available":false}}}}"#
        );
        let windows = releases_from_website(&body, &["windows"]).unwrap();
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].tag_name, "v0.2.0");
        assert_eq!(windows[0].assets[0].name, "Margin-Ant-Windows-x64.exe");
        assert_eq!(windows[0].assets[0].browser_download_url, "https://marginant.com/get/windows");
        assert_eq!(windows[0].assets[0].digest.as_deref(), Some(format!("sha256:{hash}").as_str()));

        let linux = releases_from_website(&body, &["appimage"]).unwrap();
        assert_eq!(linux[0].tag_name, "v0.1.9");
        assert!(releases_from_website(&body, &["deb"]).unwrap().is_empty());
    }

    fn scratch_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("margin-ant-update-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_new_version_that_cannot_start_is_replaced_by_the_earlier_one() {
        let dir = scratch_dir("restore");
        let program = dir.join("Margin-Ant.exe");
        let backup = dir.join("Margin-Ant.exe.old");
        fs::write(&program, b"not a program").unwrap();
        fs::write(&backup, b"the earlier version").unwrap();

        let pending = PendingRestart { program: program.clone(), backup: Some(backup.clone()) };
        assert!(start_new_version(&pending).is_err());
        assert_eq!(fs::read(&program).unwrap(), b"the earlier version");
        assert!(!backup.exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn only_an_app_installed_from_a_package_is_updated_through_the_package_system() {
        assert!(installed_by_package(Path::new("/usr/bin/folio-notes")));
        assert!(!installed_by_package(Path::new("/home/a/margin/target/release/folio-notes")));
        assert!(!installed_by_package(Path::new("/tmp/.mount_Margin/usr/bin/folio-notes")));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_linux_package_is_installed_with_the_systems_password_prompt() {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch_dir("package");
        let asked = dir.join("asked");
        // Stands in for pkexec: writes down what it was asked to run, then answers as told.
        let stand_in = |name: &str, answer: i32| {
            let path = dir.join(name);
            fs::write(&path, format!("#!/bin/sh\necho \"$@\" > '{}'\nexit {answer}\n", asked.display())).unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
            path
        };
        let package = dir.join("Margin-Ant-Linux-x64.deb");

        assert!(install_package(&stand_in("agrees", 0), &package));
        assert_eq!(fs::read_to_string(&asked).unwrap().trim(), format!("/usr/bin/apt-get install -y {}", package.display()));
        // 126 is pkexec's answer when the password window is closed.
        assert!(!install_package(&stand_in("refuses", 126), &package));
        assert!(!install_package(&dir.join("missing"), &package));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_download_without_a_checksum_is_never_offered_or_installed() {
        let body = r#"{"windows":{"available":true,"version":"9.0.0","size":100}}"#;
        assert!(releases_from_website(body, &["windows"]).unwrap().is_empty());
        assert!(required_checksum(None).is_err());
        assert!(required_checksum(Some("sha256:1234")).is_err());
        assert_eq!(required_checksum(Some(&"B".repeat(64))).unwrap(), "b".repeat(64));
        assert!(releases_from_website("<html>", &["windows"]).is_err());
    }
}
