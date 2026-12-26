use std::{path::PathBuf, time::Duration};

#[derive(serde::Deserialize)]
struct StudioConnection {
    supabase_url: Option<String>,
    supabase_publishable_key: Option<String>,
    #[cfg(windows)]
    ssh_destination: Option<String>,
    gmail_account: Option<String>,
}

fn studio_data_dir() -> Result<PathBuf, &'static str> {
    std::env::var_os("APPDATA")
        .map(|base| PathBuf::from(base).join("MarginAnt"))
        .ok_or("Studio connection not configured")
}

fn read_studio_connection() -> Result<StudioConnection, &'static str> {
    let path = studio_data_dir()?.join("studio-connection.json");
    let contents = std::fs::read(path).map_err(|_| "Studio connection not configured")?;
    serde_json::from_slice(&contents).map_err(|_| "Invalid studio connection settings")
}

pub(crate) fn configured_gmail_account() -> Option<String> {
    read_studio_connection().ok()?.gmail_account.filter(|account| !account.is_empty())
}

fn studio_rpc_settings(operation: &str) -> Result<(url::Url, String, String), String> {
    let connection = read_studio_connection()?;
    let endpoint = connection.supabase_url.ok_or("Studio endpoint not configured")?;
    let mut endpoint = url::Url::parse(&endpoint).map_err(|_| "Invalid studio endpoint")?;
    if endpoint.scheme() != "https" || endpoint.host_str().is_none()
        || !endpoint.username().is_empty() || endpoint.password().is_some()
    {
        return Err("Invalid studio endpoint".into());
    }
    endpoint.set_path(&format!("/rest/v1/rpc/{operation}"));
    endpoint.set_query(None);
    endpoint.set_fragment(None);
    let api_key = connection.supabase_publishable_key
        .filter(|key| key.starts_with("sb_publishable_"))
        .ok_or("Studio publishable key not configured")?;
    let path = studio_data_dir()?.join("nfs-reader.dpapi");
    let protected = std::fs::read_to_string(path).map_err(|_| "Studio inbox not configured")?;
    let reader_key = crate::appdata::unprotect_secret(protected)?;
    Ok((endpoint, api_key, reader_key))
}

#[tauri::command]
pub async fn studio_inbox(after: u64) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (endpoint, api_key, key) = studio_rpc_settings("nfs_inbox")?;
        let agent = ureq::AgentBuilder::new().redirects(0).timeout(Duration::from_secs(15)).build();
        let response = agent.post(endpoint.as_str())
            .set("apikey", &api_key)
            .set("x-nfs-key", &key)
            .set("Content-Type", "application/json")
            .send_string(&serde_json::json!({"after_seq": after}).to_string())
            .map_err(|_| "Studio inbox offline")?;
        serde_json::from_reader(response.into_reader()).map_err(|_| "Invalid studio response".to_string())
    }).await.map_err(|_| "Inbox task interrupted".to_string())?
}
// Read only the fixed NFS aggregate report. Its columns are home, work, about,
// quote, form starts and saved quotes. Never pass SSH options or paths from JS.
type StudioCounts = std::collections::BTreeMap<String, [u32; 6]>;

fn parse_studio_counts(data: &[u8]) -> Result<StudioCounts, &'static str> {
    const BAD: &str = "Unexpected website report";
    let mut days = StudioCounts::new();
    for line in std::str::from_utf8(data).map_err(|_| BAD)?.lines() {
        let mut fields = line.split(' ');
        let day = fields.next().ok_or(BAD)?;
        if days.len() >= 90
            || day.len() != 10
            || chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
                .map_err(|_| BAD)?
                .to_string()
                != day
        {
            return Err(BAD);
        }
        let mut counts = [0; 6];
        for value in &mut counts {
            let n = fields.next().ok_or(BAD)?;
            if !n.bytes().all(|b| b.is_ascii_digit()) {
                return Err(BAD);
            }
            *value = n.parse().map_err(|_| BAD)?;
        }
        if fields.next().is_some() || days.insert(day.to_string(), counts).is_some() {
            return Err(BAD);
        }
    }
    Ok(days)
}

#[cfg(windows)]
fn read_studio_counts() -> Result<StudioCounts, &'static str> {
    use std::{
        io::Read,
        os::windows::process::CommandExt,
        process::{Command, Stdio},
        thread,
        time::Instant,
    };
    const MISSING: &str = "Website reports need the original studio PC";
    const OFFLINE: &str = "Website report unavailable";
    const LIMIT: u64 = 8192; // 90 rows of at most 10 date + 6 * 11 numeric + CRLF
    let dir = PathBuf::from(std::env::var_os("USERPROFILE").ok_or(MISSING)?).join(".ssh");
    let key = dir.join("nfs-studio-deploy");
    let ssh = PathBuf::from(std::env::var_os("SystemRoot").ok_or(MISSING)?)
        .join("System32")
        .join("OpenSSH")
        .join("ssh.exe");
    if !key.is_file() || !dir.join("nfs-studio-host").is_file() || !ssh.is_file() {
        return Err(MISSING);
    }
    let connection = read_studio_connection().map_err(|_| MISSING)?;
    let destination = connection.ssh_destination.ok_or(MISSING)?;
    let (user, host) = destination.split_once('@').ok_or(MISSING)?;
    if user.is_empty() || host.is_empty() || host.starts_with('-')
        || !user.bytes().all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
        || !host.bytes().all(|c| c.is_ascii_alphanumeric() || b".-".contains(&c))
    {
        return Err(MISSING);
    }
    let mut child = Command::new(ssh)
        .args([
            "-F",
            "none",
            "-n",
            "-T",
            "-o",
            "BatchMode=yes",
            "-o",
            "IdentitiesOnly=yes",
            "-o",
            "IdentityAgent=none",
            "-o",
            "StrictHostKeyChecking=yes",
            "-o",
            "UpdateHostKeys=no",
            "-o",
            "GlobalKnownHostsFile=none",
            "-o",
            "UserKnownHostsFile=~/.ssh/nfs-studio-host",
            "-o",
            "ConnectTimeout=6",
            "-o",
            "ServerAliveInterval=3",
            "-o",
            "ServerAliveCountMax=1",
            "-i",
        ])
        .arg(key)
        .args(["-l", user, "--", host, "counts"])
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|_| OFFLINE)?;
    // Drain concurrently: a full 90-day report can exceed the Windows pipe buffer.
    let pipe = child.stdout.take().expect("stdout was piped");
    let reader = thread::spawn(move || {
        let mut bytes = Vec::new();
        pipe.take(LIMIT + 1).read_to_end(&mut bytes).map(|_| bytes)
    });
    let deadline = Instant::now() + Duration::from_secs(12);
    loop {
        match child.try_wait() {
            Ok(Some(exit)) if exit.success() => break,
            Ok(Some(_)) => return Err(OFFLINE),
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(50)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(OFFLINE);
            }
        }
    }
    let bytes = reader.join().map_err(|_| OFFLINE)?.map_err(|_| OFFLINE)?;
    if bytes.len() as u64 > LIMIT {
        return Err(OFFLINE);
    }
    parse_studio_counts(&bytes)
}

#[tauri::command]
pub async fn studio_counts() -> Result<StudioCounts, String> {
    #[cfg(not(windows))]
    return Err("Website reports need the original studio PC".to_owned());
    #[cfg(windows)]
    tauri::async_runtime::spawn_blocking(|| {
        // Only one process at a time, even if the room is reopened mid-refresh.
        static ACTIVE: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = ACTIVE
            .try_lock()
            .map_err(|_| "Website report is refreshing")?;
        read_studio_counts()
    })
    .await
    .map_err(|_| "Website report interrupted".to_string())?
    .map_err(String::from)
}

#[cfg(test)]
mod studio_count_tests {
    use super::parse_studio_counts;

    #[test]
    fn accepts_report_and_no_activity() {
        let report =
            parse_studio_counts(b"2026-12-19 4 1 2 0 0 0\r\n2026-12-17 0 0 0 8 5 4\n").unwrap();
        assert_eq!(report["2026-12-19"], [4, 1, 2, 0, 0, 0]);
        assert_eq!(report["2026-12-17"], [0, 0, 0, 8, 5, 4]);
        assert!(parse_studio_counts(b"").unwrap().is_empty());
    }

    #[test]
    fn rejects_broken_or_duplicate_rows() {
        for input in [
            "2026-02-29 1 1 2 3 5 8",
            "2026-12-19 4 1 2 0 0",
            "2026-12-19 4 1 -2 0 0 0",
            "2026-12-19 4 1 2 0 0 0 other",
            "2026-12-19 1 1 2 3 5 8\n2026-12-19 1 1 2 3 5 8",
        ] {
            assert!(parse_studio_counts(input.as_bytes()).is_err());
        }
    }
}


// This command can only open the system's telephone handler, never an arbitrary URI.
#[tauri::command]
pub fn studio_call(number: String) -> Result<(), String> {
    let digits = number.strip_prefix('+').unwrap_or(&number);
    if !(7..=15).contains(&digits.len()) || !digits.bytes().all(|c| c.is_ascii_digit()) {
        return Err("Check the phone number".into());
    }
    let url = format!("tel:{number}");
    #[cfg(windows)]
    {
        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(hwnd: isize, operation: *const u16, file: *const u16,
                parameters: *const u16, directory: *const u16, show: i32) -> isize;
        }
        let address: Vec<u16> = url.encode_utf16().chain(Some(0)).collect();
        let null = std::ptr::null();
        let result = unsafe { ShellExecuteW(0, null, address.as_ptr(), null, null, 1) };
        if result <= 32 { return Err("No telephone handler available".into()); }
    }
    #[cfg(not(windows))]
    std::process::Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" })
        .arg(url).spawn().map_err(|_| "No telephone handler available")?;
    Ok(())
}
#[tauri::command]
pub async fn studio_follow(action:String, data:serde_json::Value) -> Result<serde_json::Value,String> {
    if !matches!(action.as_str(),"sync"|"approve"|"stop"|"status") || !data.is_object() {
        return Err("Unsupported follow-up operation".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let (endpoint, api_key, key) = studio_rpc_settings("nfs_follow")?;
        let agent = ureq::AgentBuilder::new().redirects(0).timeout(Duration::from_secs(15)).build();
        let response = agent.post(endpoint.as_str())
            .set("apikey", &api_key)
            .set("x-nfs-key", &key)
            .set("Content-Type", "application/json")
            .send_string(&serde_json::json!({"action":action,"data":data}).to_string())
            .map_err(|_| "Follow-up service unreachable")?;
        serde_json::from_reader(response.into_reader()).map_err(|_| "Invalid follow-up response".to_string())
    }).await.map_err(|_| "Follow-up interrupted".to_string())?
}
