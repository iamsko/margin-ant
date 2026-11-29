use crate::db::Database;
use crate::media;
use crate::second_brain::{
    emit_brain_changed, sync_brain_vault, BatchLinkInput, BatchNodeInput, BrainNodePatch, Patch,
    SecondBrain,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use tauri::State;

pub const DEFAULT_MCP_PORT: u16 = 38475;
pub const MAX_AUTO_MCP_PORT: u16 = 38495;
pub const LATEST_MCP_PROTOCOL_VERSION: &str = "2025-03-26";
pub const MCP_TOOLS_COUNT: usize = 11;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpServerStatus {
    pub enabled: bool,
    pub running: bool,
    pub host: String,
    pub port: u16,
    pub http_base_url: String,
    pub stdio_script_path: String,
    /// Needed by every AI agent that connects. Stays on this computer.
    pub access_key: String,
    pub total_requests: u64,
    pub last_request_at: Option<String>,
    pub last_client_name: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpPingResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub brain_accessible: bool,
    pub protocol_version: String,
    pub tools_count: usize,
    pub message: String,
}

struct RunningListener {
    stop_flag: Arc<AtomicBool>,
    join_handle: Option<JoinHandle<()>>,
}

struct ListenerRuntime {
    listener: Option<RunningListener>,
    active_port: u16,
    last_error: Option<String>,
}

struct McpSharedContext {
    db: Database,
    media_dir: PathBuf,
    vault_dir: PathBuf,
    stdio_script_path: PathBuf,
    app_handle: Option<tauri::AppHandle>,
    runtime: Mutex<ListenerRuntime>,
}

#[derive(Clone)]
pub struct McpServerHandle {
    inner: Arc<McpSharedContext>,
}

impl Drop for RunningListener {
    fn drop(&mut self) {
        self.stop_flag.store(true, Ordering::SeqCst);

        if let Some(handle) = self.join_handle.take() {
            let _ = handle.join();
        }
    }
}

/// Generates the zero-dependency Node.js ESM stdio-to-HTTP MCP bridge script at
/// `<data_dir>/mcp/folio-brain-mcp.mjs` so stdio-only MCP clients (like Claude Desktop)
/// connect seamlessly to a single FolioNotes Second Brain.
/// The private key agents must send. Made once per installation and kept beside the bridge script.
pub fn load_or_create_access_key(stdio_script_path: &Path) -> Result<String, String> {
    let file = stdio_script_path.with_file_name("access-key");
    if let Ok(saved) = fs::read_to_string(&file) {
        let saved = saved.trim();
        if saved.len() == 64 && saved.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Ok(saved.to_string());
        }
    }
    // Two random (version 4) identifiers come from the system's secure random source.
    let key = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("Failed creating MCP folder: {e}"))?;
    }
    fs::write(&file, &key).map_err(|e| format!("Failed saving the access key: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&file, fs::Permissions::from_mode(0o600));
    }
    Ok(key)
}

/// Compares in the same time whatever the guess is.
fn same_key(given: &str, expected: &str) -> bool {
    given.len() == expected.len()
        && given.bytes().zip(expected.bytes()).fold(0u8, |wrong, (a, b)| wrong | (a ^ b)) == 0
}

/// A web page open in a browser must not reach the connection, even by renaming this computer.
fn from_this_computer(headers: &HashMap<String, String>) -> bool {
    let local = |host: &str| {
        let name = host.rsplit_once(':').map_or(host, |(name, _)| name);
        matches!(name, "127.0.0.1" | "localhost")
    };
    headers.get("host").is_none_or(|host| local(host))
        && headers
            .get("origin")
            .is_none_or(|origin| origin.strip_prefix("http://").is_some_and(local))
}

pub fn write_stdio_bridge_script(data_dir: &Path, default_port: u16) -> Result<PathBuf, String> {
    let mcp_dir = data_dir.join("mcp");
    fs::create_dir_all(&mcp_dir)
        .map_err(|e| format!("Failed creating MCP bridge directory: {}", e))?;
    let script_path = mcp_dir.join("folio-brain-mcp.mjs");

    let script = format!(
        r#"#!/usr/bin/env node
// FolioNotes Second Brain — Zero-Dependency MCP Stdio Bridge
// Proxies newline-delimited JSON-RPC 2.0 over stdio to FolioNotes' local Streamable HTTP MCP endpoint.

import fs from "node:fs";
import readline from "node:readline";

// The private key sits beside this file. It is read here so no settings file has to hold it.
let accessKey = "";
try {{
  accessKey = fs.readFileSync(new URL("./access-key", import.meta.url), "utf8").trim();
}} catch {{
  // The app answers with an explanation when the key is missing.
}}

function parseArgs(argv) {{
  let brainId = process.env.FOLIO_BRAIN_ID || "";
  let port = process.env.FOLIO_MCP_PORT || "{default_port}";
  for (let i = 2; i < argv.length; i++) {{
    const arg = argv[i];
    if (arg === "--brain" && argv[i + 1]) {{
      brainId = argv[++i];
    }} else if (arg.startsWith("--brain=")) {{
      brainId = arg.slice("--brain=".length);
    }} else if (arg === "--port" && argv[i + 1]) {{
      port = argv[++i];
    }} else if (arg.startsWith("--port=")) {{
      port = arg.slice("--port=".length);
    }}
  }}
  return {{ brainId: brainId.trim(), port: Number(port) || {default_port} }};
}}

const {{ brainId, port }} = parseArgs(process.argv);
const endpoint = `http://127.0.0.1:${{port}}/mcp/brain/${{encodeURIComponent(brainId)}}`;

const rl = readline.createInterface({{
  input: process.stdin,
  crlfDelay: Infinity,
}});

for await (const rawLine of rl) {{
  const line = rawLine.trim();
  if (!line) continue;

  let parsedId = null;
  let hasId = false;
  try {{
    const msg = JSON.parse(line);
    if (msg && typeof msg === "object" && !Array.isArray(msg) && "id" in msg) {{
      hasId = true;
      parsedId = msg.id;
    }}
  }} catch {{
    // Server will return JSON-RPC parse error
  }}

  try {{
    const response = await fetch(endpoint, {{
      method: "POST",
      headers: {{
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "X-Folio-Brain-Id": brainId,
        "Authorization": `Bearer ${{accessKey}}`,
      }},
      body: line,
    }});

    if (response.status === 202 || response.status === 204) {{
      continue;
    }}

    const text = (await response.text()).trim();
    if (!text) {{
      continue;
    }}

    try {{
      const compact = JSON.stringify(JSON.parse(text));
      process.stdout.write(compact + "\n");
    }} catch {{
      process.stdout.write(text.replace(/\r?\n/g, " ") + "\n");
    }}
  }} catch (err) {{
    if (hasId) {{
      const errPayload = JSON.stringify({{
        jsonrpc: "2.0",
        id: parsedId,
        error: {{
          code: -32000,
          message: `Cannot reach FolioNotes Local MCP Server at http://127.0.0.1:${{port}}. Open FolioNotes and ensure the Local MCP Server switch is ON. (${{err?.message || err}})`,
        }},
      }});
      process.stdout.write(errPayload + "\n");
    }}
  }}
}}
"#
    );

    fs::write(&script_path, script)
        .map_err(|e| format!("Failed writing folio-brain-mcp.mjs: {}", e))?;
    Ok(script_path)
}

impl McpServerHandle {
    pub fn start(
        db: Database,
        media_dir: PathBuf,
        vault_dir: PathBuf,
        stdio_script_path: PathBuf,
        app_handle: Option<tauri::AppHandle>,
    ) -> Result<Self, String> {
        let cfg = db.get_mcp_config()?;
        let shared = Arc::new(McpSharedContext {
            db,
            media_dir,
            vault_dir,
            stdio_script_path,
            app_handle,
            runtime: Mutex::new(ListenerRuntime {
                listener: None,
                active_port: cfg.port,
                last_error: None,
            }),
        });

        let handle = Self { inner: shared };
        if cfg.enabled && handle.inner.db.brain_mod_enabled()? {
            let _ = handle.bind_listener(cfg.port, !cfg.explicit_port);
        }
        Ok(handle)
    }

    #[cfg(test)]
    pub fn start_for_test(
        db: Database,
        media_dir: PathBuf,
        vault_dir: PathBuf,
        stdio_script_path: PathBuf,
        port: u16,
    ) -> Result<Self, String> {
        db.set_mcp_port_db(port, port != 0)?;
        let shared = Arc::new(McpSharedContext {
            db,
            media_dir,
            vault_dir,
            stdio_script_path,
            app_handle: None,
            runtime: Mutex::new(ListenerRuntime {
                listener: None,
                active_port: port,
                last_error: None,
            }),
        });
        let handle = Self { inner: shared };
        handle.bind_listener(port, false)?;
        Ok(handle)
    }

    fn bind_listener(&self, preferred_port: u16, allow_auto_fallback: bool) -> Result<u16, String> {
        let mut rt = self.inner.runtime.lock().map_err(|e| e.to_string())?;
        // Cleanly stop any previous listener before rebinding
        rt.listener = None;

        let candidates: Vec<u16> = if preferred_port == 0 {
            vec![0]
        } else if allow_auto_fallback && preferred_port == DEFAULT_MCP_PORT {
            (DEFAULT_MCP_PORT..=MAX_AUTO_MCP_PORT).collect()
        } else {
            vec![preferred_port]
        };

        let mut last_err = String::new();
        let mut bound: Option<(TcpListener, u16)> = None;
        for candidate in candidates {
            match TcpListener::bind(("127.0.0.1", candidate)) {
                Ok(listener) => {
                    let actual_port = listener
                        .local_addr()
                        .map(|a| a.port())
                        .unwrap_or(candidate);
                    bound = Some((listener, actual_port));
                    break;
                }
                Err(e) => {
                    last_err = format!("Port 127.0.0.1:{} unavailable: {}", candidate, e);
                }
            }
        }

        let Some((listener, actual_port)) = bound else {
            rt.last_error = Some(last_err.clone());
            return Err(last_err);
        };

        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let stop_flag = Arc::new(AtomicBool::new(false));
        let thread_stop = stop_flag.clone();
        let thread_ctx = self.inner.clone();

        let join_handle = thread::Builder::new()
            .name(format!("folio-mcp-{}", actual_port))
            .spawn(move || {
                run_accept_loop(listener, thread_stop, thread_ctx);
            })
            .map_err(|e| format!("Failed spawning MCP listener thread: {}", e))?;

        rt.active_port = actual_port;
        rt.last_error = None;
        rt.listener = Some(RunningListener {
            stop_flag,
            join_handle: Some(join_handle),
        });

        if preferred_port != 0 && actual_port != preferred_port {
            let _ = self.inner.db.set_mcp_port_db(actual_port, false);
        }
        if let Some(mcp_parent) = self.inner.stdio_script_path.parent().and_then(|p| p.parent()) {
            let _ = write_stdio_bridge_script(mcp_parent, actual_port);
        }

        Ok(actual_port)
    }

    pub fn stop_listener(&self) -> Result<(), String> {
        let mut rt = self.inner.runtime.lock().map_err(|e| e.to_string())?;
        rt.listener = None;
        Ok(())
    }

    pub fn status(&self) -> Result<McpServerStatus, String> {
        let cfg = self.inner.db.get_mcp_config()?;
        let rt = self.inner.runtime.lock().map_err(|e| e.to_string())?;
        let running = rt.listener.is_some();
        let port = if running { rt.active_port } else { cfg.port };
        Ok(McpServerStatus {
            enabled: cfg.enabled,
            running,
            host: "127.0.0.1".to_string(),
            port,
            http_base_url: format!("http://127.0.0.1:{}", port),
            stdio_script_path: self.inner.stdio_script_path.to_string_lossy().into_owned(),
            access_key: load_or_create_access_key(&self.inner.stdio_script_path)?,
            total_requests: cfg.total_requests,
            last_request_at: cfg.last_request_at,
            last_client_name: cfg.last_client_name,
            last_error: rt.last_error.clone(),
        })
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<McpServerStatus, String> {
        if enabled && !self.inner.db.brain_mod_enabled()? { return Err("Enable the Second Brain mod first.".into()); }
        let status = self.status()?;
        if status.enabled == enabled && status.running == enabled { return Ok(status); }
        self.inner.db.set_mcp_enabled_db(enabled)?;
        if enabled {
            let cfg = self.inner.db.get_mcp_config()?;
            let _ = self.bind_listener(cfg.port, !cfg.explicit_port);
        } else {
            self.stop_listener()?;
        }
        self.status()
    }

    pub fn set_port(&self, port: u16) -> Result<McpServerStatus, String> {
        if port < 1024 {
            return Err("Choose a local TCP port between 1024 and 65535.".to_string());
        }
        self.inner.db.set_mcp_port_db(port, true)?;
        let cfg = self.inner.db.get_mcp_config()?;
        if cfg.enabled && self.inner.db.brain_mod_enabled()? {
            self.bind_listener(port, false)?;
        } else {
            let mut rt = self.inner.runtime.lock().map_err(|e| e.to_string())?;
            rt.active_port = port;
        }
        self.status()
    }

    pub fn ping_brain(&self, brain_id: &str) -> Result<McpPingResult, String> {
        let status = self.status()?;
        if !status.enabled || !status.running {
            return Ok(McpPingResult {
                ok: false,
                latency_ms: 0,
                brain_accessible: false,
                protocol_version: LATEST_MCP_PROTOCOL_VERSION.to_string(),
                tools_count: MCP_TOOLS_COUNT,
                message: "Local MCP Server is turned OFF. Enable it in Step 1.".to_string(),
            });
        }

        // Real TCP loopback health probe against the live HTTP listener
        let start = Instant::now();
        let url = format!(
            "http://127.0.0.1:{}/mcp/brain/{}/health",
            status.port, brain_id
        );
        let resp = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(3))
            .build()
            .get(&url)
            .set("Authorization", &format!("Bearer {}", status.access_key))
            .call();
        let latency_ms = start.elapsed().as_millis() as u64;

        match resp {
            Ok(http_res) => {
                let raw_text = http_res.into_string().unwrap_or_default();
                let body: Value = serde_json::from_str(&raw_text).unwrap_or_else(|_| json!({}));
                let accessible = body
                    .get("brain_accessible")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let msg = body
                    .get("message")
                    .and_then(|v| v.as_str())
                    .unwrap_or("MCP Server responded.")
                    .to_string();
                Ok(McpPingResult {
                    ok: true,
                    latency_ms,
                    brain_accessible: accessible,
                    protocol_version: LATEST_MCP_PROTOCOL_VERSION.to_string(),
                    tools_count: MCP_TOOLS_COUNT,
                    message: msg,
                })
            }
            Err(ureq::Error::Status(404, _)) => Ok(McpPingResult {
                ok: true,
                latency_ms,
                brain_accessible: false,
                protocol_version: LATEST_MCP_PROTOCOL_VERSION.to_string(),
                tools_count: MCP_TOOLS_COUNT,
                message: "Second Brain was not found.".to_string(),
            }),
            Err(err) => Ok(McpPingResult {
                ok: false,
                latency_ms,
                brain_accessible: false,
                protocol_version: LATEST_MCP_PROTOCOL_VERSION.to_string(),
                tools_count: MCP_TOOLS_COUNT,
                message: format!("MCP Server loopback check failed: {}", err),
            }),
        }
    }
}

// --- Pure-Std HTTP/1.1 Server Loop ---

fn run_accept_loop(
    listener: TcpListener,
    stop_flag: Arc<AtomicBool>,
    ctx: Arc<McpSharedContext>,
) {
    while !stop_flag.load(Ordering::Acquire) {
        match listener.accept() {
            Ok((stream, _)) => {
                if stream.set_nonblocking(false).is_err() { continue; }
                let connection = ctx.clone();
                thread::spawn(move || { let _ = handle_tcp_connection(stream, &connection); });
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(40));
            }
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
}

struct ParsedHttpRequest {
    method: String,
    target: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

fn read_http_request(stream: &mut TcpStream) -> Result<Option<ParsedHttpRequest>, String> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_nodelay(true);

    let cloned = stream.try_clone().map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(cloned);

    let mut request_line = String::new();
    let n = reader
        .read_line(&mut request_line)
        .map_err(|e| e.to_string())?;
    if n == 0 || request_line.trim().is_empty() {
        return Ok(None);
    }

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_uppercase();
    let target = parts.next().unwrap_or("/").to_string();
    if method.is_empty() {
        return Ok(None);
    }

    let mut headers = HashMap::new();
    loop {
        let mut line = String::new();
        let bytes_read = reader.read_line(&mut line).map_err(|e| e.to_string())?;
        if bytes_read == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
        if headers.len() > 128 {
            return Err("Too many HTTP headers".into());
        }
    }

    if headers
        .get("expect")
        .is_some_and(|v| v.eq_ignore_ascii_case("100-continue"))
    {
        let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
        let _ = stream.flush();
    }

    let mut body = Vec::new();
    if headers
        .get("transfer-encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"))
    {
        loop {
            let mut size_line = String::new();
            reader.read_line(&mut size_line).map_err(|e| e.to_string())?;
            let hex_part = size_line
                .trim()
                .split(';')
                .next()
                .unwrap_or("0")
                .trim();
            let chunk_size = usize::from_str_radix(hex_part, 16).unwrap_or(0);
            if chunk_size == 0 {
                let mut trailing = String::new();
                let _ = reader.read_line(&mut trailing);
                break;
            }
            if body.len() + chunk_size > 32 * 1024 * 1024 {
                return Err("Request body exceeds 32 MB limit".into());
            }
            let mut chunk = vec![0u8; chunk_size];
            reader.read_exact(&mut chunk).map_err(|e| e.to_string())?;
            body.extend_from_slice(&chunk);
            let mut crlf = [0u8; 2];
            let _ = reader.read_exact(&mut crlf);
        }
    } else if let Some(len_str) = headers.get("content-length") {
        let content_len = len_str.parse::<usize>().unwrap_or(0);
        if content_len > 32 * 1024 * 1024 {
            return Err("Request body exceeds 32 MB limit".into());
        }
        if content_len > 0 {
            body.resize(content_len, 0);
            reader.read_exact(&mut body).map_err(|e| e.to_string())?;
        }
    }

    Ok(Some(ParsedHttpRequest {
        method,
        target,
        headers,
        body,
    }))
}

fn write_http_response(
    stream: &mut TcpStream,
    status_code: u16,
    reason: &str,
    content_type: Option<&str>,
    extra_headers: &[(&str, &str)],
    body: &[u8],
) -> Result<(), String> {
    let mut header_buf = format!(
        "HTTP/1.1 {} {}\r\nConnection: close\r\nContent-Length: {}\r\n",
        status_code,
        reason,
        body.len()
    );
    if let Some(ct) = content_type {
        header_buf.push_str(&format!("Content-Type: {}\r\n", ct));
    }
    for (k, v) in extra_headers {
        header_buf.push_str(&format!("{}: {}\r\n", k, v));
    }
    header_buf.push_str("\r\n");

    stream
        .write_all(header_buf.as_bytes())
        .map_err(|e| e.to_string())?;
    if !body.is_empty() {
        stream.write_all(body).map_err(|e| e.to_string())?;
    }
    stream.flush().map_err(|e| e.to_string())
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn split_path_and_query(target: &str) -> (&str, Option<&str>) {
    match target.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (target, None),
    }
}

fn query_param(query: Option<&str>, key: &str) -> Option<String> {
    let q = query?;
    for pair in q.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                let decoded = percent_decode(v).trim().to_string();
                if !decoded.is_empty() {
                    return Some(decoded);
                }
            }
        }
    }
    None
}

fn extract_brain_id(path: &str, query: Option<&str>, headers: &HashMap<String, String>) -> Option<String> {
    let trimmed = path.trim_end_matches('/');
    if let Some(rest) = trimmed.strip_prefix("/mcp/brain/") {
        let seg = rest.split('/').next().unwrap_or("");
        let decoded = percent_decode(seg).trim().to_string();
        if !decoded.is_empty() {
            return Some(decoded);
        }
    }
    if let Some(from_q) = query_param(query, "brain").or_else(|| query_param(query, "brain_id")) {
        return Some(from_q);
    }
    if let Some(from_h) = headers.get("x-folio-brain-id") {
        let clean = from_h.trim();
        if !clean.is_empty() {
            return Some(clean.to_string());
        }
    }
    None
}

fn handle_tcp_connection(mut stream: TcpStream, ctx: &McpSharedContext) -> Result<(), String> {
    let Some(req) = read_http_request(&mut stream)? else {
        return Ok(());
    };

    let (raw_path, query) = split_path_and_query(&req.target);
    let path = if raw_path.len() > 1 {
        raw_path.trim_end_matches('/')
    } else {
        raw_path
    };

    if !from_this_computer(&req.headers) {
        return write_http_response(&mut stream, 403, "Forbidden", Some("application/json"), &[],
            b"{\"error\":\"Only programs on this computer may connect.\"}");
    }

    // Everything except the plain health check needs the private key.
    if req.method != "OPTIONS" && path != "/health" && path != "/mcp/health" {
        let key = load_or_create_access_key(&ctx.stdio_script_path)?;
        let given = req
            .headers
            .get("authorization")
            .and_then(|value| value.strip_prefix("Bearer "))
            .map(str::to_string)
            .or_else(|| query_param(query, "key"));
        if !given.is_some_and(|given| same_key(&given, &key)) {
            let body = serde_json::to_vec(&jsonrpc_error(
                Value::Null,
                -32001,
                "Missing or wrong access key. Copy the connection settings again from Margin Ant.",
            ))
            .unwrap_or_default();
            return write_http_response(&mut stream, 401, "Unauthorized", Some("application/json"), &[], &body);
        }
    }

    // 1. Preflight & Streamable HTTP session DELETE
    if req.method == "OPTIONS" {
        return write_http_response(&mut stream, 204, "No Content", None, &[], &[]);
    }
    if req.method == "DELETE" {
        return write_http_response(&mut stream, 204, "No Content", None, &[], &[]);
    }

    // 2. Global & Brain-Scoped Health Checks
    if req.method == "GET" && (path == "/mcp/health" || path == "/health") {
        let cfg = ctx.db.get_mcp_config()?;
        let payload = serde_json::to_vec(&json!({
            "ok": true,
            "server": "folionotes-second-brain",
            "version": "0.4.1",
            "protocolVersion": LATEST_MCP_PROTOCOL_VERSION,
            "enabled": cfg.enabled,
            "tools_count": MCP_TOOLS_COUNT,
        }))
        .unwrap_or_default();
        return write_http_response(
            &mut stream,
            200,
            "OK",
            Some("application/json"),
            &[],
            &payload,
        );
    }

    if req.method == "GET"
        && path.starts_with("/mcp/brain/")
        && path.ends_with("/health")
    {
        let mid = &path["/mcp/brain/".len()..path.len() - "/health".len()];
        let brain_id = percent_decode(mid.trim_matches('/'));
        match ctx.db.get_second_brain(&brain_id) {
            Ok(brain) => {
                let accessible = brain.ai_access_enabled;
                let msg = if accessible {
                    format!("MCP Server ready · Scoped exclusively to \"{}\"", brain.name)
                } else {
                    format!(
                        "MCP Server is running, but AI access is turned OFF for \"{}\".",
                        brain.name
                    )
                };
                let payload = serde_json::to_vec(&json!({
                    "ok": true,
                    "brain_id": brain.id,
                    "brain_name": brain.name,
                    "ai_access_enabled": brain.ai_access_enabled,
                    "brain_accessible": accessible,
                    "protocolVersion": LATEST_MCP_PROTOCOL_VERSION,
                    "tools_count": MCP_TOOLS_COUNT,
                    "message": msg,
                }))
                .unwrap_or_default();
                return write_http_response(
                    &mut stream,
                    200,
                    "OK",
                    Some("application/json"),
                    &[],
                    &payload,
                );
            }
            Err(_) => {
                let payload = serde_json::to_vec(&json!({
                    "ok": false,
                    "brain_accessible": false,
                    "message": "Second Brain not found."
                }))
                .unwrap_or_default();
                return write_http_response(
                    &mut stream,
                    404,
                    "Not Found",
                    Some("application/json"),
                    &[],
                    &payload,
                );
            }
        }
    }

    // Per MCP 2025-03-26 Streamable HTTP spec: return 405 Method Not Allowed on GET /mcp/brain/<id>
    // when standalone server-push SSE stream is not offered.
    if req.method == "GET" && (path == "/mcp" || path.starts_with("/mcp/brain/")) {
        return write_http_response(
            &mut stream,
            405,
            "Method Not Allowed",
            Some("application/json"),
            &[("Allow", "POST, DELETE, OPTIONS")],
            b"{\"error\":\"Standalone GET SSE stream not enabled; send JSON-RPC via POST.\"}",
        );
    }

    if req.method != "POST" || !(path == "/mcp" || path.starts_with("/mcp/brain/")) {
        return write_http_response(
            &mut stream,
            404,
            "Not Found",
            Some("application/json"),
            &[],
            b"{\"error\":\"Route not found. Use POST /mcp/brain/<brain_id>.\"}",
        );
    }

    let _ = ctx.db.record_mcp_request(None);

    let cfg = ctx.db.get_mcp_config()?;
    if !cfg.enabled {
        let err_body = serde_json::to_vec(&jsonrpc_error(
            Value::Null,
            -32002,
            "FolioNotes Local MCP Server is currently turned OFF.",
        ))
        .unwrap_or_default();
        return write_http_response(
            &mut stream,
            403,
            "Forbidden",
            Some("application/json"),
            &[],
            &err_body,
        );
    }

    let Some(brain_id) = extract_brain_id(path, query, &req.headers) else {
        let err_body = serde_json::to_vec(&jsonrpc_error(
            Value::Null,
            -32600,
            "Missing Second Brain ID. Point your MCP client to /mcp/brain/<brain_id>.",
        ))
        .unwrap_or_default();
        return write_http_response(
            &mut stream,
            400,
            "Bad Request",
            Some("application/json"),
            &[],
            &err_body,
        );
    };

    let parsed_json: Value = match serde_json::from_slice(&req.body) {
        Ok(v) => v,
        Err(e) => {
            let err_body = serde_json::to_vec(&jsonrpc_error(
                Value::Null,
                -32700,
                &format!("Invalid JSON-RPC payload: {}", e),
            ))
            .unwrap_or_default();
            return write_http_response(
                &mut stream,
                400,
                "Bad Request",
                Some("application/json"),
                &[],
                &err_body,
            );
        }
    };

    match parsed_json {
        Value::Array(items) => {
            let mut responses = Vec::new();
            for item in items {
                if let Some(resp) = dispatch_jsonrpc_message(ctx, &brain_id, item) {
                    responses.push(resp);
                }
            }
            if responses.is_empty() {
                write_http_response(&mut stream, 202, "Accepted", None, &[], &[])
            } else {
                let bytes = serde_json::to_vec(&Value::Array(responses)).unwrap_or_default();
                write_http_response(
                    &mut stream,
                    200,
                    "OK",
                    Some("application/json"),
                    &[],
                    &bytes,
                )
            }
        }
        single => match dispatch_jsonrpc_message(ctx, &brain_id, single) {
            None => write_http_response(&mut stream, 202, "Accepted", None, &[], &[]),
            Some(resp) => {
                let bytes = serde_json::to_vec(&resp).unwrap_or_default();
                write_http_response(
                    &mut stream,
                    200,
                    "OK",
                    Some("application/json"),
                    &[],
                    &bytes,
                )
            }
        },
    }
}

fn jsonrpc_ok(id: Value, result: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result,
    })
}

fn jsonrpc_error(id: Value, code: i64, message: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": code,
            "message": message,
        }
    })
}

fn ai_off_message(brain_name: &str) -> String {
    format!(
        "AI access is turned OFF for Second Brain '{}'. Turn the brain switch ON in FolioNotes to allow agent access.",
        brain_name
    )
}

/// Enforces hard isolation and per-brain `ai_access_enabled` ON/OFF switch before ANY MCP operation!
fn verify_brain_access(ctx: &McpSharedContext, brain_id: &str) -> Result<SecondBrain, (i64, String)> {
    let cfg = ctx
        .db
        .get_mcp_config()
        .map_err(|e| (-32603, e))?;
    if !cfg.enabled {
        return Err((
            -32002,
            "FolioNotes Local MCP Server is turned OFF.".to_string(),
        ));
    }
    let brain = ctx.db.get_second_brain(brain_id).map_err(|_| {
        (
            -32001,
            format!("Second Brain '{}' does not exist in FolioNotes.", brain_id),
        )
    })?;
    if !brain.ai_access_enabled {
        return Err((-32003, ai_off_message(&brain.name)));
    }
    Ok(brain)
}

fn dispatch_jsonrpc_message(
    ctx: &McpSharedContext,
    brain_id: &str,
    msg: Value,
) -> Option<Value> {
    let Some(obj) = msg.as_object() else {
        return Some(jsonrpc_error(
            Value::Null,
            -32600,
            "Invalid JSON-RPC 2.0 request object.",
        ));
    };

    // JSON-RPC 2.0 Notification (no `id` key): e.g., `notifications/initialized` -> 202 Accepted!
    if !obj.contains_key("id") {
        return None;
    }

    let id = obj.get("id").cloned().unwrap_or(Value::Null);
    let Some(method) = obj.get("method").and_then(|m| m.as_str()) else {
        return Some(jsonrpc_error(id, -32600, "Missing JSON-RPC `method` field."));
    };
    let params = obj.get("params").cloned().unwrap_or_else(|| json!({}));

    if method == "ping" {
        return match verify_brain_access(ctx, brain_id) {
            Ok(_) => Some(jsonrpc_ok(id, json!({}))),
            Err((code, message)) => Some(jsonrpc_error(id, code, &message)),
        };
    }

    let brain = match verify_brain_access(ctx, brain_id) {
        Ok(b) => b,
        Err((code, message)) => return Some(jsonrpc_error(id, code, &message)),
    };

    match method {
        "initialize" => {
            if let Some(client_name) = params
                .get("clientInfo")
                .and_then(|c| c.get("name"))
                .and_then(|n| n.as_str())
            {
                let _ = ctx.db.record_mcp_request(Some(client_name));
            }
            let client_ver = params
                .get("protocolVersion")
                .and_then(|v| v.as_str())
                .unwrap_or(LATEST_MCP_PROTOCOL_VERSION);
            let negotiated = match client_ver {
                "2025-06-18" | "2025-03-26" | "2024-11-05" => client_ver,
                _ => LATEST_MCP_PROTOCOL_VERSION,
            };
            Some(jsonrpc_ok(
                id,
                json!({
                    "protocolVersion": negotiated,
                    "capabilities": {
                        "tools": { "listChanged": false },
                        "resources": { "subscribe": false, "listChanged": false },
                        "prompts": { "listChanged": false }
                    },
                    "serverInfo": {
                        "name": "folionotes-second-brain",
                        "version": "0.4.1"
                    },
                    "instructions": format!(
                        "You are connected exclusively to FolioNotes Second Brain '{}' (id: {}). You CANNOT read or modify any other FolioNotes spaces, regular notes, daily entries, or other Second Brains. Start by calling `get_brain_overview`, then create atomic Markdown notes linked densely via `[[WikiLinks]]` (or `[[Target Title|Alias]]`) and `#tags` using `batch_populate_brain`, `create_node`, `update_node`, or `connect_nodes`.",
                        brain.name, brain.id
                    )
                }),
            ))
        }
        "tools/list" => Some(jsonrpc_ok(id, json!({ "tools": mcp_tools_catalog() }))),
        "tools/call" => {
            let Some(tool_name) = params.get("name").and_then(|n| n.as_str()) else {
                return Some(jsonrpc_error(id, -32602, "Missing tool `name` in tools/call."));
            };
            let args = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            match execute_mcp_tool(ctx, &brain, tool_name, &args) {
                Ok(result_val) => {
                    let pretty =
                        serde_json::to_string_pretty(&result_val).unwrap_or_else(|_| "{}".into());
                    Some(jsonrpc_ok(
                        id,
                        json!({
                            "content": [{ "type": "text", "text": pretty }],
                            "isError": false
                        }),
                    ))
                }
                Err(err_msg) => Some(jsonrpc_ok(
                    id,
                    json!({
                        "content": [{ "type": "text", "text": format!("Error: {}", err_msg) }],
                        "isError": true
                    }),
                )),
            }
        }
        "resources/list" => match ctx.db.get_second_brain_snapshot(&brain.id) {
            Ok(snap) => {
                let resources: Vec<Value> = snap
                    .nodes
                    .iter()
                    .map(|n| {
                        let desc = if n.folder_path.is_empty() {
                            n.excerpt.clone()
                        } else {
                            format!("[{}] {}", n.folder_path, n.excerpt)
                        };
                        json!({
                            "uri": format!("brain://{}/node/{}", brain.id, n.id),
                            "name": n.title,
                            "description": desc,
                            "mimeType": "text/markdown"
                        })
                    })
                    .collect();
                Some(jsonrpc_ok(id, json!({ "resources": resources })))
            }
            Err(e) => Some(jsonrpc_error(id, -32603, &e)),
        },
        "resources/read" => {
            let Some(uri) = params.get("uri").and_then(|u| u.as_str()) else {
                return Some(jsonrpc_error(id, -32602, "Missing `uri` in resources/read."));
            };
            let expected_prefix = format!("brain://{}/node/", brain.id);
            let Some(node_id) = uri.strip_prefix(&expected_prefix) else {
                return Some(jsonrpc_error(
                    id,
                    -32003,
                    "Access denied: resource URI does not belong to this Second Brain.",
                ));
            };
            match ctx.db.resolve_node_in_brain(&brain.id, node_id) {
                Ok(node) => {
                    let md = crate::second_brain::format_brain_node_markdown(&brain.name, &node);
                    Some(jsonrpc_ok(
                        id,
                        json!({
                            "contents": [{
                                "uri": uri,
                                "mimeType": "text/markdown",
                                "text": md
                            }]
                        }),
                    ))
                }
                Err(e) => Some(jsonrpc_error(id, -32004, &e)),
            }
        }
        "prompts/list" => Some(jsonrpc_ok(
            id,
            json!({
                "prompts": [
                    {
                        "name": "build-second-brain",
                        "description": "Architect and populate an interconnected Obsidian-style Second Brain with MOC hubs, atomic Markdown notes, [[WikiLinks]], and #tags.",
                        "arguments": [
                            {
                                "name": "topic",
                                "description": "Subject domain, research question, or project architecture to synthesize",
                                "required": false
                            }
                        ]
                    }
                ]
            }),
        )),
        "prompts/get" => {
            let prompt_name = params.get("name").and_then(|n| n.as_str()).unwrap_or("");
            if prompt_name != "build-second-brain" {
                return Some(jsonrpc_error(
                    id,
                    -32602,
                    &format!("Unknown prompt '{}'. Available: 'build-second-brain'.", prompt_name),
                ));
            }
            let topic = params
                .get("arguments")
                .and_then(|a| a.get("topic"))
                .and_then(|t| t.as_str())
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(if brain.description.trim().is_empty() {
                    brain.name.as_str()
                } else {
                    brain.description.as_str()
                });

            let prompt_text = format!(
                "You are curating the FolioNotes Second Brain \"{}\" (focus: {}).\n\n\
                1. Call `get_brain_overview` to inspect existing nodes, folders, tags, and unresolved `[[WikiLinks]]`.\n\
                2. Design a clean topology: 1–2 Map of Content (MOC) hub notes (`#moc` in folder `MOCs`) plus focused atomic notes organized in clear folders (`Concepts`, `Research`, `Architecture`, `Synthesis`).\n\
                3. Cross-link every note with 2–5 contextual `[[WikiLinks]]` (or `[[Target Title|Alias]]`) and semantic `#tags` so the Obsidian graph forms meaningful clusters with zero unintentional orphans.\n\
                4. Use `batch_populate_brain` (or `create_node` / `connect_nodes`) to populate the graph cleanly.",
                brain.name, topic
            );

            Some(jsonrpc_ok(
                id,
                json!({
                    "description": format!("Build interconnected Second Brain for '{}'", brain.name),
                    "messages": [
                        {
                            "role": "user",
                            "content": {
                                "type": "text",
                                "text": prompt_text
                            }
                        }
                    ]
                }),
            ))
        }
        other => Some(jsonrpc_error(
            id,
            -32601,
            &format!("Method '{}' not found.", other),
        )),
    }
}

fn execute_mcp_tool(
    ctx: &McpSharedContext,
    brain: &SecondBrain,
    tool_name: &str,
    args: &Value,
) -> Result<Value, String> {
    let brain_id = &brain.id;

    match tool_name {
        "get_brain_overview" => {
            let snap = ctx.db.get_second_brain_snapshot(brain_id)?;
            let mut folders: BTreeMap<String, usize> = BTreeMap::new();
            let mut tags: BTreeMap<String, usize> = BTreeMap::new();
            let mut degree_by_id: HashMap<&str, usize> = HashMap::new();
            let mut unresolved_targets: Vec<String> = Vec::new();

            for n in &snap.nodes {
                let f = if n.folder_path.is_empty() {
                    "(root)".to_string()
                } else {
                    n.folder_path.clone()
                };
                *folders.entry(f).or_insert(0) += 1;
                for t in &n.tags {
                    *tags.entry(t.clone()).or_insert(0) += 1;
                }
            }
            for l in &snap.links {
                *degree_by_id.entry(l.source_node_id.as_str()).or_insert(0) += 1;
                if let Some(ref tid) = l.target_node_id {
                    *degree_by_id.entry(tid.as_str()).or_insert(0) += 1;
                } else if !unresolved_targets
                    .iter()
                    .any(|u| u.eq_ignore_ascii_case(&l.target_title))
                {
                    unresolved_targets.push(l.target_title.clone());
                }
            }

            let nodes_summary: Vec<Value> = snap
                .nodes
                .iter()
                .map(|n| {
                    json!({
                        "id": n.id,
                        "title": n.title,
                        "folder_path": n.folder_path,
                        "tags": n.tags,
                        "degree": degree_by_id.get(n.id.as_str()).copied().unwrap_or(0),
                        "created_by": n.created_by,
                        "updated_at": n.updated_at,
                    })
                })
                .collect();

            Ok(json!({
                "brain": snap.brain,
                "folders": folders,
                "tags": tags,
                "nodes": nodes_summary,
                "unresolved_wikilinks": unresolved_targets,
                "conventions": {
                    "isolation": format!("Scoped strictly to Second Brain '{}' ({}). Regular FolioNotes spaces and other brains are completely inaccessible.", snap.brain.name, snap.brain.id),
                    "wikilinks": "Use [[Target Title]] or [[Target Title|Display Alias]] inside Markdown to form live graph edges.",
                    "tags": "Use #tag or #domain/subtopic in Markdown or pass `tags` array (e.g. #moc for hub notes).",
                    "images": "Use `add_image_to_brain` to import local or base64 images and attach them cleanly."
                }
            }))
        }

        "list_nodes" => {
            let snap = ctx.db.get_second_brain_snapshot(brain_id)?;
            let folder_filter = args
                .get("folder_path")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_lowercase())
                .filter(|s| !s.is_empty());
            let tag_filter = args
                .get("tag")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().trim_start_matches('#').to_lowercase())
                .filter(|s| !s.is_empty());
            let query_filter = args
                .get("query")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_lowercase())
                .filter(|s| !s.is_empty());

            let filtered: Vec<Value> = snap
                .nodes
                .iter()
                .filter(|n| {
                    if let Some(ref f) = folder_filter {
                        if !n.folder_path.to_lowercase().contains(f) {
                            return false;
                        }
                    }
                    if let Some(ref t) = tag_filter {
                        if !n
                            .tags
                            .iter()
                            .any(|nt| nt == t || nt.starts_with(&format!("{}/", t)))
                        {
                            return false;
                        }
                    }
                    if let Some(ref q) = query_filter {
                        let hay = format!(
                            "{} {} {} {}",
                            n.title.to_lowercase(),
                            n.folder_path.to_lowercase(),
                            n.excerpt.to_lowercase(),
                            n.tags.join(" ")
                        );
                        if !hay.contains(q) {
                            return false;
                        }
                    }
                    true
                })
                .map(|n| {
                    json!({
                        "id": n.id,
                        "title": n.title,
                        "folder_path": n.folder_path,
                        "excerpt": n.excerpt,
                        "tags": n.tags,
                        "attachments": n.attachments,
                        "created_by": n.created_by,
                        "updated_at": n.updated_at,
                    })
                })
                .collect();

            Ok(json!({
                "brain_id": brain_id,
                "count": filtered.len(),
                "nodes": filtered,
            }))
        }

        "read_node" => {
            let key = args
                .get("node_id")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .or_else(|| {
                    args.get("title")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty())
                })
                .ok_or_else(|| "Provide `node_id` or `title` to read a node.".to_string())?;
            let bundle = ctx.db.read_node_bundle(brain_id, key)?;
            Ok(serde_json::to_value(bundle).map_err(|e| e.to_string())?)
        }

        "create_node" => {
            let title = args
                .get("title")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "`title` is required to create a node.".to_string())?;
            let content_md = args.get("content_md").and_then(|v| v.as_str()).unwrap_or("");
            let folder_path = args.get("folder_path").and_then(|v| v.as_str()).unwrap_or("");
            let tags: Option<Vec<String>> = args.get("tags").and_then(|v| {
                v.as_array().map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
            });
            let color = args.get("color").and_then(|v| v.as_str());

            let created = ctx.db.create_brain_node_internal(
                brain_id,
                title,
                folder_path,
                content_md,
                tags.as_deref(),
                color,
                None,
                None,
                "agent",
            )?;
            let _ = sync_brain_vault(&ctx.db, &ctx.vault_dir, brain_id);
            emit_brain_changed(ctx.app_handle.as_ref(), brain_id, "mcp", "create_node");
            Ok(serde_json::to_value(created).map_err(|e| e.to_string())?)
        }

        "update_node" => {
            let key = args
                .get("node_id")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .or_else(|| {
                    args.get("title")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty())
                })
                .ok_or_else(|| "Provide `node_id` or `title` to update a node.".to_string())?;

            let target = ctx.db.resolve_node_in_brain(brain_id, key)?;
            let new_title = args
                .get("new_title")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let content_md = args
                .get("content_md")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let append_md = args
                .get("append_md")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let folder_path = args
                .get("folder_path")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let tags: Option<Vec<String>> = args.get("tags").and_then(|v| {
                v.as_array().map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
            });
            let color_patch = match args.get("color") {
                None => Patch::Missing,
                Some(Value::Null) => Patch::Null,
                Some(v) => v
                    .as_str()
                    .map(|s| Patch::Value(s.to_string()))
                    .unwrap_or(Patch::Missing),
            };

            let updated = ctx.db.update_brain_node_internal(
                &target.id,
                Some(brain_id),
                BrainNodePatch {
                    title: new_title,
                    folder_path,
                    content_md,
                    append_md,
                    tags,
                    color: color_patch,
                    mark_agent_activity: true,
                    ..Default::default()
                },
            )?;
            let _ = sync_brain_vault(&ctx.db, &ctx.vault_dir, brain_id);
            emit_brain_changed(ctx.app_handle.as_ref(), brain_id, "mcp", "update_node");
            Ok(serde_json::to_value(updated).map_err(|e| e.to_string())?)
        }

        "connect_nodes" => {
            let source_key = args
                .get("source")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "`source` (node ID or title) is required.".to_string())?;
            let target_key = args
                .get("target")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "`target` (node ID or title) is required.".to_string())?;
            let label = args.get("label").and_then(|v| v.as_str());

            let src = ctx.db.resolve_node_in_brain(brain_id, source_key)?;
            let dst = ctx.db.resolve_node_in_brain(brain_id, target_key)?;
            let link = ctx.db.connect_brain_nodes_internal(
                brain_id, &src.id, &dst.id, label, "agent",
            )?;
            let _ = sync_brain_vault(&ctx.db, &ctx.vault_dir, brain_id);
            emit_brain_changed(ctx.app_handle.as_ref(), brain_id, "mcp", "connect_nodes");
            Ok(serde_json::to_value(link).map_err(|e| e.to_string())?)
        }

        "disconnect_nodes" => {
            let source_key = args
                .get("source")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "`source` (node ID or title) is required.".to_string())?;
            let target_key = args
                .get("target")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "`target` (node ID or title) is required.".to_string())?;

            let src = ctx.db.resolve_node_in_brain(brain_id, source_key)?;
            ctx.db
                .disconnect_brain_nodes_internal(brain_id, &src.id, target_key, true)?;
            let _ = sync_brain_vault(&ctx.db, &ctx.vault_dir, brain_id);
            emit_brain_changed(
                ctx.app_handle.as_ref(),
                brain_id,
                "mcp",
                "disconnect_nodes",
            );
            Ok(json!({
                "disconnected": true,
                "source_node_id": src.id,
                "target": target_key
            }))
        }

        "delete_node" => {
            let key = args
                .get("node_id")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .or_else(|| {
                    args.get("title")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty())
                })
                .ok_or_else(|| "Provide `node_id` or `title` to delete a node.".to_string())?;
            let target = ctx.db.resolve_node_in_brain(brain_id, key)?;
            ctx.db
                .delete_brain_node_internal(&target.id, Some(brain_id), true)?;
            let _ = sync_brain_vault(&ctx.db, &ctx.vault_dir, brain_id);
            emit_brain_changed(ctx.app_handle.as_ref(), brain_id, "mcp", "delete_node");
            Ok(json!({
                "deleted": true,
                "node_id": target.id,
                "title": target.title
            }))
        }

        "add_image_to_brain" => {
            let source_path = args
                .get("source_path")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty());
            let base64_data = args
                .get("base64_data")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty());
            let filename = args
                .get("filename")
                .and_then(|v| v.as_str())
                .unwrap_or("image.png");
            let alt_text = args
                .get("alt_text")
                .and_then(|v| v.as_str())
                .unwrap_or("Image");
            let attach_to = args
                .get("attach_to_node")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty());

            let imported = if let Some(path) = source_path {
                media::import_image_from_path(&ctx.media_dir, path)?
            } else if let Some(b64) = base64_data {
                media::import_image_from_bytes(&ctx.media_dir, filename, b64)?
            } else {
                return Err(
                    "Provide either `source_path` or `base64_data` (+ optional `filename`).".into(),
                );
            };

            let folio_uri = format!("folio-media://localhost/{}", imported.media_path);
            let markdown_snippet = format!("![{}]({})", alt_text, imported.media_url);
            let folio_markdown = format!("![{}]({})", alt_text, folio_uri);

            let mut attached_node_id: Option<String> = None;
            if let Some(node_key) = attach_to {
                let node = ctx.db.resolve_node_in_brain(brain_id, node_key)?;
                let updated = ctx.db.update_brain_node_internal(
                    &node.id,
                    Some(brain_id),
                    BrainNodePatch {
                        append_md: Some(markdown_snippet.clone()),
                        mark_agent_activity: true,
                        ..Default::default()
                    },
                )?;
                attached_node_id = Some(updated.id);
                let _ = sync_brain_vault(&ctx.db, &ctx.vault_dir, brain_id);
                emit_brain_changed(ctx.app_handle.as_ref(), brain_id, "mcp", "attach_image");
            }

            Ok(json!({
                "media_path": imported.media_path,
                "media_url": imported.media_url,
                "folio_uri": folio_uri,
                "markdown": markdown_snippet,
                "folio_markdown": folio_markdown,
                "attached_to_node_id": attached_node_id
            }))
        }

        "search_brain" => {
            let query = args.get("query").and_then(|v| v.as_str()).unwrap_or("");
            let limit = args
                .get("limit")
                .and_then(|v| v.as_u64())
                .map(|n| n as usize)
                .unwrap_or(25);
            let hits = ctx.db.search_brain_nodes(brain_id, query, limit)?;
            Ok(json!({
                "brain_id": brain_id,
                "query": query,
                "count": hits.len(),
                "results": hits
            }))
        }

        "batch_populate_brain" => {
            let nodes_val = args
                .get("nodes")
                .cloned()
                .unwrap_or_else(|| Value::Array(Vec::new()));
            let links_val = args
                .get("links")
                .cloned()
                .unwrap_or_else(|| Value::Array(Vec::new()));
            let nodes_input: Vec<BatchNodeInput> = serde_json::from_value(nodes_val)
                .map_err(|e| format!("Invalid `nodes` array: {}", e))?;
            let links_input: Vec<BatchLinkInput> = serde_json::from_value(links_val)
                .map_err(|e| format!("Invalid `links` array: {}", e))?;

            let summary = ctx
                .db
                .batch_populate_brain(brain_id, &nodes_input, &links_input)?;
            let _ = sync_brain_vault(&ctx.db, &ctx.vault_dir, brain_id);
            emit_brain_changed(
                ctx.app_handle.as_ref(),
                brain_id,
                "mcp",
                "batch_populate_brain",
            );
            Ok(serde_json::to_value(summary).map_err(|e| e.to_string())?)
        }

        other => Err(format!("Unknown MCP tool '{}'.", other)),
    }
}

fn mcp_tools_catalog() -> Vec<Value> {
    vec![
        json!({
            "name": "get_brain_overview",
            "description": "Get metadata, folders, tags, all node titles/IDs/degrees, unresolved [[WikiLinks]], and conventions for this Second Brain.",
            "inputSchema": {
                "type": "object",
                "properties": {}
            }
        }),
        json!({
            "name": "list_nodes",
            "description": "List Markdown nodes inside this Second Brain with optional folder, tag, or text filters.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "folder_path": { "type": "string", "description": "Optional folder filter (e.g. 'Research' or 'MOCs')" },
                    "tag": { "type": "string", "description": "Optional tag filter (e.g. 'moc' or '#systems')" },
                    "query": { "type": "string", "description": "Optional substring query across title, folder, excerpt, and tags" }
                }
            }
        }),
        json!({
            "name": "read_node",
            "description": "Read a node's full Markdown, tags, attachments, outgoing links, and incoming backlinks by `node_id` or `title`.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "node_id": { "type": "string", "description": "Exact UUID of the node" },
                    "title": { "type": "string", "description": "Case-insensitive title of the node" }
                }
            }
        }),
        json!({
            "name": "create_node",
            "description": "Create an atomic Markdown note in this Second Brain. Supports [[WikiLinks]], [[Target|Alias]], #tags, and Markdown images.",
            "inputSchema": {
                "type": "object",
                "required": ["title"],
                "properties": {
                    "title": { "type": "string", "description": "Unique, descriptive note title" },
                    "content_md": { "type": "string", "description": "Rich Markdown body with [[WikiLinks]] and #tags" },
                    "folder_path": { "type": "string", "description": "Optional folder path such as 'MOCs', 'Concepts', or 'Research/Papers'" },
                    "tags": { "type": "array", "items": { "type": "string" }, "description": "Optional tags (without '#')" },
                    "color": { "type": "string", "description": "Optional hex accent override (e.g. '#e6c894')" }
                }
            }
        }),
        json!({
            "name": "update_node",
            "description": "Update an existing node (identified by `node_id` or `title`), replacing or appending Markdown, renaming, moving folder, or updating tags.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "node_id": { "type": "string", "description": "Node ID to update" },
                    "title": { "type": "string", "description": "Existing node title to look up if `node_id` is omitted" },
                    "new_title": { "type": "string", "description": "Optional new title for the node" },
                    "content_md": { "type": "string", "description": "Optional replacement Markdown content" },
                    "append_md": { "type": "string", "description": "Optional Markdown section to append to the node" },
                    "folder_path": { "type": "string", "description": "Optional new folder path" },
                    "tags": { "type": "array", "items": { "type": "string" } },
                    "color": { "type": ["string", "null"] }
                }
            }
        }),
        json!({
            "name": "connect_nodes",
            "description": "Connect two nodes (by ID or title) in this Second Brain and add a [[Target]] WikiLink reference if not already present.",
            "inputSchema": {
                "type": "object",
                "required": ["source", "target"],
                "properties": {
                    "source": { "type": "string", "description": "Source node ID or title" },
                    "target": { "type": "string", "description": "Target node ID or title" },
                    "label": { "type": "string", "description": "Optional semantic relationship label" }
                }
            }
        }),
        json!({
            "name": "disconnect_nodes",
            "description": "Remove a link between `source` and `target` (by ID or title) in this Second Brain.",
            "inputSchema": {
                "type": "object",
                "required": ["source", "target"],
                "properties": {
                    "source": { "type": "string", "description": "Source node ID or title" },
                    "target": { "type": "string", "description": "Target node ID or title" }
                }
            }
        }),
        json!({
            "name": "delete_node",
            "description": "Delete a node from this Second Brain by `node_id` or `title`.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "node_id": { "type": "string" },
                    "title": { "type": "string" }
                }
            }
        }),
        json!({
            "name": "add_image_to_brain",
            "description": "Import a local image file (`source_path`) or base64 image (`base64_data` + `filename`) into FolioNotes media and optionally attach it to a node.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "source_path": { "type": "string", "description": "Absolute local path to an image file" },
                    "base64_data": { "type": "string", "description": "Base64-encoded image bytes (or data URL)" },
                    "filename": { "type": "string", "description": "Filename with extension when using base64_data (e.g. 'diagram.png')" },
                    "attach_to_node": { "type": "string", "description": "Optional node ID or title to append the Markdown image to" },
                    "alt_text": { "type": "string", "description": "Caption / alt text for the Markdown image" }
                }
            }
        }),
        json!({
            "name": "search_brain",
            "description": "Search strictly inside this Second Brain across titles, full-text Markdown, folders, `#tags` (`tag:#moc`, `path:Research`), and 1-hop graph neighbors.",
            "inputSchema": {
                "type": "object",
                "required": ["query"],
                "properties": {
                    "query": { "type": "string", "description": "Search query (supports `tag:#...`, `path:...`, `file:...`, and keywords)" },
                    "limit": { "type": "integer", "description": "Max results to return (default 25)" }
                }
            }
        }),
        json!({
            "name": "batch_populate_brain",
            "description": "Create or update multiple Markdown nodes and cross-links in a single fast atomic batch to build an interconnected Obsidian graph.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "nodes": {
                        "type": "array",
                        "description": "Nodes to create or update in this Second Brain",
                        "items": {
                            "type": "object",
                            "required": ["title"],
                            "properties": {
                                "title": { "type": "string" },
                                "folder_path": { "type": "string" },
                                "content_md": { "type": "string" },
                                "tags": { "type": "array", "items": { "type": "string" } },
                                "color": { "type": "string" }
                            }
                        }
                    },
                    "links": {
                        "type": "array",
                        "description": "Additional semantic links to establish between node titles",
                        "items": {
                            "type": "object",
                            "required": ["source_title", "target_title"],
                            "properties": {
                                "source_title": { "type": "string" },
                                "target_title": { "type": "string" },
                                "label": { "type": "string" }
                            }
                        }
                    }
                }
            }
        }),
    ]
}

// --- Tauri Commands ---

#[tauri::command]
pub fn get_brain_mod_enabled(mcp: State<'_, McpServerHandle>) -> Result<bool, String> {
    mcp.inner.db.brain_mod_enabled()
}

#[tauri::command]
pub fn set_brain_mod_enabled(mcp: State<'_, McpServerHandle>, enabled: bool) -> Result<(), String> {
    let db = &mcp.inner.db;
    db.save_brain_mod_enabled(enabled)?;
    if enabled {
        let cfg = db.get_mcp_config()?;
        if cfg.enabled && !mcp.status()?.running { let _ = mcp.bind_listener(cfg.port, !cfg.explicit_port); }
    } else {
        mcp.stop_listener()?;
    }
    Ok(())
}

#[tauri::command]
pub fn get_mcp_server_status(mcp: State<'_, McpServerHandle>) -> Result<McpServerStatus, String> {
    mcp.status()
}

#[tauri::command]
pub fn set_mcp_server_enabled(
    mcp: State<'_, McpServerHandle>,
    enabled: bool,
) -> Result<McpServerStatus, String> {
    mcp.set_enabled(enabled)
}

#[tauri::command]
pub fn set_mcp_server_port(
    mcp: State<'_, McpServerHandle>,
    port: u16,
) -> Result<McpServerStatus, String> {
    mcp.set_port(port)
}

#[tauri::command]
pub async fn ping_mcp_server(
    mcp: State<'_, McpServerHandle>,
    brain_id: String,
) -> Result<McpPingResult, String> {
    let server = mcp.inner().clone();
    tauri::async_runtime::spawn_blocking(move || server.ping_brain(&brain_id))
        .await.map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn post_jsonrpc(url: &str, payload: &Value) -> (u16, Value) {
        match ureq::post(url)
            .set("Content-Type", "application/json")
            .set("Accept", "application/json, text/event-stream")
            .send_string(&payload.to_string())
        {
            Ok(resp) => {
                let status = resp.status();
                let text = resp.into_string().unwrap_or_default();
                if text.trim().is_empty() {
                    (status, Value::Null)
                } else {
                    (status, serde_json::from_str(&text).unwrap_or(Value::Null))
                }
            }
            Err(ureq::Error::Status(code, resp)) => {
                let text = resp.into_string().unwrap_or_default();
                (code, serde_json::from_str(&text).unwrap_or(Value::Null))
            }
            Err(e) => panic!("HTTP call failed: {}", e),
        }
    }

    #[test]
    fn a_new_installation_has_the_ai_connection_off() {
        let db = Database::open_in_memory().unwrap();
        assert!(!db.get_mcp_config().unwrap().enabled);
    }

    #[test]
    fn the_access_key_is_made_once_and_kept() {
        let temp = tempfile::tempdir().unwrap();
        let script = write_stdio_bridge_script(temp.path(), 38475).unwrap();
        let first = load_or_create_access_key(&script).unwrap();
        write_stdio_bridge_script(temp.path(), 38476).unwrap();
        assert_eq!(load_or_create_access_key(&script).unwrap(), first);
        assert_eq!(first.len(), 64);
        assert!(first.bytes().all(|b| b.is_ascii_hexdigit()));
        let bridge = std::fs::read_to_string(&script).unwrap();
        assert!(bridge.contains("access-key") && !bridge.contains(&first), "the key is read, not written into the script");
    }

    #[test]
    fn the_ai_connection_refuses_requests_without_the_access_key() {
        let temp = tempfile::tempdir().unwrap();
        let script = write_stdio_bridge_script(temp.path(), 38475).unwrap();
        let db = Database::open_in_memory().unwrap();
        db.set_mcp_enabled_db(true).unwrap();
        let brain = db.create_second_brain("Locked", "", "#e6c894", true).unwrap();
        let mcp = McpServerHandle::start_for_test(db, temp.path().join("media"), temp.path().join("vault"), script, 0).unwrap();
        let status = mcp.status().unwrap();
        let open = format!("{}/mcp/brain/{}", status.http_base_url, brain.id);
        let hello = json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }).to_string();
        let code = |request: ureq::Request| match request.set("Content-Type", "application/json").send_string(&hello) {
            Ok(reply) => {
                assert!(reply.header("Access-Control-Allow-Origin").is_none(), "web pages must not read answers");
                reply.status()
            }
            Err(ureq::Error::Status(code, _)) => code,
            Err(error) => panic!("HTTP call failed: {error}"),
        };
        let keyed = format!("{open}?key={}", status.access_key);

        assert_eq!(code(ureq::post(&open)), 401);
        assert_eq!(code(ureq::post(&format!("{open}?key={}", "0".repeat(64)))), 401);
        assert_eq!(code(ureq::post(&keyed)), 200);
        assert_eq!(code(ureq::post(&open).set("Authorization", &format!("Bearer {}", status.access_key))), 200);
        assert_eq!(code(ureq::post(&keyed).set("Origin", "https://evil.example.com")), 403);
        assert_eq!(code(ureq::post(&keyed).set("Host", "evil.example.com")), 403);
        assert_eq!(code(ureq::request("GET", &format!("{open}/health"))), 401);
    }

    #[test]
    fn mcp_streamable_http_end_to_end_and_ai_switch_enforcement() {
        let temp = tempfile::tempdir().unwrap();
        let media_dir = temp.path().join("media");
        let vault_dir = temp.path().join("vault");
        let script_path = write_stdio_bridge_script(temp.path(), 38475).unwrap();
        assert!(script_path.exists());

        let db = Database::open_in_memory().unwrap();
        db.set_mcp_enabled_db(true).unwrap();
        let brain_a = db
            .create_second_brain("Neuroscience Atlas", "Cortical circuits", "#e6c894", true)
            .unwrap();
        let brain_b = db
            .create_second_brain("Private Vault", "Confidential", "#7aa2f7", true)
            .unwrap();
        db.create_brain_node_internal(
            &brain_b.id,
            "Top Secret B",
            "Classified",
            "Should never appear in Brain A!",
            None,
            None,
            None,
            None,
            "user",
        )
        .unwrap();

        let mcp = McpServerHandle::start_for_test(db.clone(), media_dir, vault_dir.clone(), script_path, 0)
            .unwrap();
        let status = mcp.status().unwrap();
        assert!(status.running);
        let endpoint_a = format!("{}/mcp/brain/{}?key={}", status.http_base_url, brain_a.id, status.access_key);

        // 1. Initialize records clientInfo.name and negotiates protocolVersion
        let (code, init_res) = post_jsonrpc(
            &endpoint_a,
            &json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-03-26",
                    "clientInfo": { "name": "claude-code-test", "version": "1.0.0" },
                    "capabilities": {}
                }
            }),
        );
        assert_eq!(code, 200);
        assert_eq!(init_res["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(
            mcp.status().unwrap().last_client_name.as_deref(),
            Some("claude-code-test")
        );

        // 2. Notification returns 202 Accepted with empty body
        let (notif_code, notif_body) = post_jsonrpc(
            &endpoint_a,
            &json!({
                "jsonrpc": "2.0",
                "method": "notifications/initialized"
            }),
        );
        assert_eq!(notif_code, 202);
        assert_eq!(notif_body, Value::Null);

        // 3. tools/list returns all 11 Second Brain tools
        let (_, tools_res) = post_jsonrpc(
            &endpoint_a,
            &json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/list"
            }),
        );
        let tools_arr = tools_res["result"]["tools"].as_array().unwrap();
        assert_eq!(tools_arr.len(), MCP_TOOLS_COUNT);

        // 4. batch_populate_brain builds interconnected graph in Brain A
        let (_, batch_res) = post_jsonrpc(
            &endpoint_a,
            &json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "batch_populate_brain",
                    "arguments": {
                        "nodes": [
                            {
                                "title": "Cortex MOC",
                                "folder_path": "MOCs",
                                "content_md": "Hub linking [[Predictive Coding]] and [[Hebbian Plasticity|Hebbian Learning]]. #moc",
                                "tags": ["neuro"]
                            },
                            {
                                "title": "Predictive Coding",
                                "folder_path": "Theories",
                                "content_md": "Top-down predictions vs bottom-up prediction errors. #theory"
                            },
                            {
                                "title": "Hebbian Plasticity",
                                "folder_path": "Mechanisms",
                                "content_md": "Cells that fire together wire together. #plasticity"
                            }
                        ],
                        "links": [
                            {
                                "source_title": "Predictive Coding",
                                "target_title": "Hebbian Plasticity",
                                "label": "implemented-by"
                            }
                        ]
                    }
                }
            }),
        );
        assert_eq!(batch_res["result"]["isError"], false);

        let snap_a = db.get_second_brain_snapshot(&brain_a.id).unwrap();
        assert_eq!(snap_a.brain.node_count, 3);
        assert_eq!(snap_a.brain.link_count, 3);
        assert!(snap_a.brain.last_agent_activity_at.is_some());

        // 5. Brain Isolation: searching or reading Brain B's secret node from Brain A returns 0 results / error!
        let (_, search_res) = post_jsonrpc(
            &endpoint_a,
            &json!({
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "search_brain",
                    "arguments": { "query": "Top Secret B" }
                }
            }),
        );
        let search_txt = search_res["result"]["content"][0]["text"].as_str().unwrap();
        let search_json: Value = serde_json::from_str(search_txt).unwrap();
        assert_eq!(search_json["count"], 0);

        // Cross-brain resource URI read MUST be rejected!
        let snap_b = db.get_second_brain_snapshot(&brain_b.id).unwrap();
        let secret_uri = format!("brain://{}/node/{}", brain_b.id, snap_b.nodes[0].id);
        let (_, cross_res) = post_jsonrpc(
            &endpoint_a,
            &json!({
                "jsonrpc": "2.0",
                "id": 5,
                "method": "resources/read",
                "params": { "uri": secret_uri }
            }),
        );
        assert!(cross_res.get("error").is_some());

        // 6. Toggle Brain A's AI Access Switch OFF -> MCP immediately rejects initialize, tools/call, resources/list!
        db.set_second_brain_ai_access(&brain_a.id, false).unwrap();

        let ping_off = mcp.ping_brain(&brain_a.id).unwrap();
        assert!(ping_off.ok);
        assert!(!ping_off.brain_accessible);

        let (_, rejected_call) = post_jsonrpc(
            &endpoint_a,
            &json!({
                "jsonrpc": "2.0",
                "id": 6,
                "method": "tools/call",
                "params": {
                    "name": "get_brain_overview",
                    "arguments": {}
                }
            }),
        );
        let err_msg = rejected_call["error"]["message"].as_str().unwrap();
        assert!(err_msg.contains("AI access is turned OFF for Second Brain 'Neuroscience Atlas'"));

        // Toggle Brain A back ON -> works immediately again!
        db.set_second_brain_ai_access(&brain_a.id, true).unwrap();
        let ping_on = mcp.ping_brain(&brain_a.id).unwrap();
        assert!(ping_on.ok && ping_on.brain_accessible);

        // 7. Verify resources/list, prompts/get, add_image_to_brain, and Node stdio bridge!
        let (_, res_list) = post_jsonrpc(
            &endpoint_a,
            &json!({
                "jsonrpc": "2.0",
                "id": 7,
                "method": "resources/list"
            }),
        );
        assert_eq!(res_list["result"]["resources"].as_array().unwrap().len(), 3);

        let (_, prompt_res) = post_jsonrpc(
            &endpoint_a,
            &json!({
                "jsonrpc": "2.0",
                "id": 8,
                "method": "prompts/get",
                "params": {
                    "name": "build-second-brain",
                    "arguments": { "topic": "Dendritic Computation" }
                }
            }),
        );
        let prompt_txt = prompt_res["result"]["messages"][0]["content"]["text"]
            .as_str()
            .unwrap();
        assert!(prompt_txt.contains("Dendritic Computation"));

        // Import base64 1x1 PNG and attach to "Cortex MOC"
        let (_, img_res) = post_jsonrpc(
            &endpoint_a,
            &json!({
                "jsonrpc": "2.0",
                "id": 9,
                "method": "tools/call",
                "params": {
                    "name": "add_image_to_brain",
                    "arguments": {
                        "base64_data": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
                        "filename": "cortex.png",
                        "attach_to_node": "Cortex MOC",
                        "alt_text": "Cortical Microcircuit"
                    }
                }
            }),
        );
        assert_eq!(img_res["result"]["isError"], false);
        let img_payload: Value =
            serde_json::from_str(img_res["result"]["content"][0]["text"].as_str().unwrap())
                .unwrap();
        assert!(img_payload["folio_uri"]
            .as_str()
            .unwrap()
            .starts_with("folio-media://localhost/"));

        // Verify Node.js stdio bridge script (`folio-brain-mcp.mjs`) end-to-end if `node` is installed
        let bridge_path = PathBuf::from(&mcp.status().unwrap().stdio_script_path);
        let active_port = mcp.status().unwrap().port;
        if std::process::Command::new("node")
            .arg("--version")
            .output()
            .is_ok_and(|o| o.status.success())
        {
            let mut child = std::process::Command::new("node")
                .arg(&bridge_path)
                .arg("--brain")
                .arg(&brain_a.id)
                .arg("--port")
                .arg(active_port.to_string())
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::null())
                .spawn()
                .unwrap();
            {
                let stdin = child.stdin.as_mut().unwrap();
                // Send notification (must produce NO blank line) followed by ping request!
                writeln!(
                    stdin,
                    "{{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}}"
                )
                .unwrap();
                writeln!(stdin, "{{\"jsonrpc\":\"2.0\",\"id\":42,\"method\":\"ping\"}}").unwrap();
            }
            let out = child.wait_with_output().unwrap();
            assert!(out.status.success());
            let stdout_str = String::from_utf8_lossy(&out.stdout);
            let lines: Vec<&str> = stdout_str.lines().collect();
            assert_eq!(lines.len(), 1);
            let bridge_json: Value = serde_json::from_str(lines[0]).unwrap();
            assert_eq!(bridge_json["id"], 42);
        }

        // 8. Turning Master MCP Server OFF stops listener cleanly
        let stopped_status = mcp.set_enabled(false).unwrap();
        assert!(!stopped_status.enabled && !stopped_status.running);
        let ping_stopped = mcp.ping_brain(&brain_a.id).unwrap();
        assert!(!ping_stopped.ok);
    }
}
