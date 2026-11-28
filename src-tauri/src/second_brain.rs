use crate::commands::AppContext;
use crate::db::Database;
use crate::vault::sanitize_segment;
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::{Emitter, State};
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

// --- Public Data Contracts (matching src/second-brain/types.ts) ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecondBrain {
    pub id: String,
    pub name: String,
    pub description: String,
    pub accent_color: String,
    pub ai_access_enabled: bool,
    pub node_count: i64,
    pub link_count: i64,
    pub tag_count: i64,
    pub last_agent_activity_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrainNode {
    pub id: String,
    pub brain_id: String,
    pub title: String,
    pub folder_path: String,
    pub content_md: String,
    pub excerpt: String,
    pub tags: Vec<String>,
    pub attachments: Vec<String>,
    pub color: Option<String>,
    pub is_pinned: bool,
    pub pinned_x: Option<f64>,
    pub pinned_y: Option<f64>,
    pub created_by: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrainLink {
    pub id: String,
    pub brain_id: String,
    pub source_node_id: String,
    pub target_node_id: Option<String>,
    pub target_title: String,
    pub link_type: String,
    pub label: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ObsidianColorGroup {
    pub id: String,
    pub query: String,
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ObsidianGraphSettings {
    pub search_query: String,
    pub show_tags: bool,
    pub show_attachments: bool,
    pub existing_files_only: bool,
    pub show_orphans: bool,
    pub groups: Vec<ObsidianColorGroup>,
    pub show_arrows: bool,
    pub text_fade_threshold: f64,
    pub node_size_multiplier: f64,
    pub link_thickness_multiplier: f64,
    pub center_force: f64,
    pub repel_force: f64,
    pub link_force: f64,
    pub link_distance: f64,
    pub local_graph_enabled: bool,
    pub local_graph_depth: i64,
}

impl Default for ObsidianGraphSettings {
    fn default() -> Self {
        Self {
            search_query: String::new(),
            show_tags: false,
            show_attachments: false,
            existing_files_only: false,
            show_orphans: true,
            groups: vec![
                ObsidianColorGroup {
                    id: "grp-moc".to_string(),
                    query: "tag:#moc".to_string(),
                    color: "#e6c894".to_string(),
                },
                ObsidianColorGroup {
                    id: "grp-research".to_string(),
                    query: "path:Research".to_string(),
                    color: "#7aa2f7".to_string(),
                },
                ObsidianColorGroup {
                    id: "grp-idea".to_string(),
                    query: "tag:#idea".to_string(),
                    color: "#9ece6a".to_string(),
                },
            ],
            show_arrows: false,
            text_fade_threshold: -0.4,
            node_size_multiplier: 1.0,
            link_thickness_multiplier: 1.0,
            center_force: 0.45,
            repel_force: 185.0,
            link_force: 0.65,
            link_distance: 115.0,
            local_graph_enabled: false,
            local_graph_depth: 1,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecondBrainSnapshot {
    pub brain: SecondBrain,
    pub nodes: Vec<BrainNode>,
    pub links: Vec<BrainLink>,
    pub settings: ObsidianGraphSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecondBrainChangedEvent {
    pub brain_id: String,
    pub source: String,
    pub action: String,
}

#[derive(Debug, Clone)]
pub enum Patch<T> {
    Missing,
    Null,
    Value(T),
}

#[derive(Debug, Clone)]
pub struct BrainNodePatch {
    pub title: Option<String>,
    pub folder_path: Option<String>,
    pub content_md: Option<String>,
    pub append_md: Option<String>,
    pub tags: Option<Vec<String>>,
    pub color: Patch<String>,
    pub is_pinned: Option<bool>,
    pub pinned_x: Patch<f64>,
    pub pinned_y: Patch<f64>,
    pub mark_agent_activity: bool,
}

impl Default for BrainNodePatch {
    fn default() -> Self {
        Self {
            title: None,
            folder_path: None,
            content_md: None,
            append_md: None,
            tags: None,
            color: Patch::Missing,
            is_pinned: None,
            pinned_x: Patch::Missing,
            pinned_y: Patch::Missing,
            mark_agent_activity: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OutgoingLinkHit {
    pub target_node_id: Option<String>,
    pub target_title: String,
    pub link_type: String,
    pub label: Option<String>,
    pub resolved: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BacklinkHit {
    pub source_node_id: String,
    pub source_title: String,
    pub source_folder_path: String,
    pub link_type: String,
    pub label: Option<String>,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NodeReadBundle {
    pub node: BrainNode,
    pub outgoing_links: Vec<OutgoingLinkHit>,
    pub incoming_backlinks: Vec<BacklinkHit>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrainSearchHit {
    pub node_id: String,
    pub title: String,
    pub folder_path: String,
    pub tags: Vec<String>,
    pub snippet: String,
    pub neighbor_titles: Vec<String>,
    pub score: i64,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchNodeInput {
    pub title: String,
    #[serde(default)]
    pub folder_path: Option<String>,
    #[serde(default)]
    pub content_md: Option<String>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchLinkInput {
    pub source_title: String,
    pub target_title: String,
    #[serde(default)]
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchPopulateResult {
    pub brain_id: String,
    pub nodes_created: usize,
    pub nodes_updated: usize,
    pub links_connected: usize,
    pub total_nodes: i64,
    pub total_links: i64,
    pub total_tags: i64,
}

#[derive(Debug, Clone)]
pub struct McpConfigRow {
    pub enabled: bool,
    pub port: u16,
    pub explicit_port: bool,
    pub total_requests: u64,
    pub last_request_at: Option<String>,
    pub last_client_name: Option<String>,
}

// --- Schema Initialization ---

pub(crate) fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS second_brains (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            accent_color TEXT NOT NULL DEFAULT '#e6c894',
            ai_access_enabled INTEGER NOT NULL DEFAULT 1,
            node_count INTEGER NOT NULL DEFAULT 0,
            link_count INTEGER NOT NULL DEFAULT 0,
            tag_count INTEGER NOT NULL DEFAULT 0,
            last_agent_activity_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS brain_nodes (
            id TEXT PRIMARY KEY,
            brain_id TEXT NOT NULL REFERENCES second_brains(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            folder_path TEXT NOT NULL DEFAULT '',
            content_md TEXT NOT NULL DEFAULT '',
            excerpt TEXT NOT NULL DEFAULT '',
            tags_json TEXT NOT NULL DEFAULT '[]',
            manual_tags_json TEXT NOT NULL DEFAULT '[]',
            attachments_json TEXT NOT NULL DEFAULT '[]',
            color TEXT,
            is_pinned INTEGER NOT NULL DEFAULT 0,
            pinned_x REAL,
            pinned_y REAL,
            created_by TEXT NOT NULL DEFAULT 'user',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS brain_links (
            id TEXT PRIMARY KEY,
            brain_id TEXT NOT NULL REFERENCES second_brains(id) ON DELETE CASCADE,
            source_node_id TEXT NOT NULL REFERENCES brain_nodes(id) ON DELETE CASCADE,
            target_node_id TEXT REFERENCES brain_nodes(id) ON DELETE SET NULL,
            target_title TEXT NOT NULL,
            link_type TEXT NOT NULL DEFAULT 'wikilink',
            label TEXT,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS brain_graph_settings (
            brain_id TEXT PRIMARY KEY REFERENCES second_brains(id) ON DELETE CASCADE,
            settings_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS second_brain_mod (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL);
        INSERT OR IGNORE INTO second_brain_mod VALUES (1,0);
        CREATE TABLE IF NOT EXISTS mcp_server_config (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            enabled INTEGER NOT NULL DEFAULT 1,
            port INTEGER NOT NULL DEFAULT 38475,
            explicit_port INTEGER NOT NULL DEFAULT 0,
            total_requests INTEGER NOT NULL DEFAULT 0,
            last_request_at TEXT,
            last_client_name TEXT,
            updated_at TEXT NOT NULL
        );

        INSERT OR IGNORE INTO mcp_server_config (id, enabled, port, explicit_port, total_requests, updated_at)
        VALUES (1, 1, 38475, 0, 0, '2026-01-01T00:00:00Z');

        CREATE INDEX IF NOT EXISTS idx_brain_nodes_brain_id ON brain_nodes(brain_id);
        CREATE INDEX IF NOT EXISTS idx_brain_nodes_updated_at ON brain_nodes(brain_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_brain_links_brain_id ON brain_links(brain_id);
        CREATE INDEX IF NOT EXISTS idx_brain_links_source ON brain_links(source_node_id);
        CREATE INDEX IF NOT EXISTS idx_brain_links_target ON brain_links(target_node_id);
        ",
    )
    .map_err(|e| format!("Failed to initialize Second Brain schema: {}", e))
}

fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

pub fn emit_brain_changed(
    app: Option<&tauri::AppHandle>,
    brain_id: &str,
    source: &str,
    action: &str,
) {
    if let Some(handle) = app {
        let _ = handle.emit(
            "second-brain-changed",
            SecondBrainChangedEvent {
                brain_id: brain_id.to_string(),
                source: source.to_string(),
                action: action.to_string(),
            },
        );
    }
}

// --- Markdown Parsing (WikiLinks, #tags, Image Attachments, Excerpts) ---

fn strip_frontmatter(md: &str) -> &str {
    let trimmed_start = md.strip_prefix('\u{feff}').unwrap_or(md);
    if let Some(rest) = trimmed_start
        .strip_prefix("---\n")
        .or_else(|| trimmed_start.strip_prefix("---\r\n"))
    {
        if let Some(end_idx) = rest.find("\n---\n") {
            return &rest[end_idx + 5..];
        }
        if let Some(end_idx) = rest.find("\n---\r\n") {
            return &rest[end_idx + 6..];
        }
    }
    trimmed_start
}

/// Replaces fenced code blocks (```...``` / ~~~...~~~) and inline `code` spans with spaces
/// so neither `[[WikiLinks]]` nor `#tags` inside code blocks are treated as graph entities.
pub fn strip_code_segments(md: &str) -> String {
    let mut out = String::with_capacity(md.len());
    let mut lines = md.split_inclusive('\n');
    let mut active_fence: Option<(char, usize)> = None;

    while let Some(line) = lines.next() {
        let trimmed = line.trim_start();
        if let Some((fence_ch, min_len)) = active_fence {
            let count = trimmed.chars().take_while(|&c| c == fence_ch).count();
            if count >= min_len && trimmed[count..].trim().is_empty() {
                active_fence = None;
            }
            out.push('\n');
            continue;
        } else {
            let backticks = trimmed.chars().take_while(|&c| c == '`').count();
            let tildes = trimmed.chars().take_while(|&c| c == '~').count();
            if backticks >= 3 {
                active_fence = Some(('`', backticks));
                out.push('\n');
                continue;
            } else if tildes >= 3 {
                active_fence = Some(('~', tildes));
                out.push('\n');
                continue;
            }
        }

        // Strip inline `...` code spans within the line
        let chars: Vec<char> = line.chars().collect();
        let mut i = 0;
        while i < chars.len() {
            if chars[i] == '`' {
                let tick_len = chars[i..].iter().take_while(|&&c| c == '`').count();
                let content_start = i + tick_len;
                let mut found_end = None;
                let mut j = content_start;
                while j < chars.len() {
                    if chars[j] == '`' {
                        let close_len = chars[j..].iter().take_while(|&&c| c == '`').count();
                        if close_len == tick_len {
                            found_end = Some(j + close_len);
                            break;
                        }
                        j += close_len;
                    } else {
                        j += 1;
                    }
                }
                if let Some(next_idx) = found_end {
                    out.push(' ');
                    i = next_idx;
                    continue;
                }
            }
            out.push(chars[i]);
            i += 1;
        }
    }

    out
}

/// Extracts unique `[[Target Title]]` and `[[Target Title|Alias]]` (and `[[Target#Heading|Alias]]`)
/// links outside code blocks, ignoring `![[embed]]` image embeds.
pub fn parse_wiki_links(md: &str) -> Vec<String> {
    let stripped = strip_code_segments(strip_frontmatter(md));
    let bytes = stripped.as_bytes();
    let mut seen_lower = HashSet::new();
    let mut results = Vec::new();
    let mut i = 0;

    while i + 3 < bytes.len() {
        if bytes[i] == b'[' && bytes[i + 1] == b'[' {
            let is_embed = i > 0 && bytes[i - 1] == b'!';
            let inner_start = i + 2;
            let mut j = inner_start;
            let mut close_pos = None;
            while j + 1 < bytes.len() {
                if bytes[j] == b'\n' || bytes[j] == b'\r' || bytes[j] == b'[' {
                    break;
                }
                if bytes[j] == b']' && bytes[j + 1] == b']' {
                    close_pos = Some(j);
                    break;
                }
                j += 1;
            }
            if let Some(end_idx) = close_pos {
                if !is_embed {
                    let raw = &stripped[inner_start..end_idx];
                    let before_alias = raw.split('|').next().unwrap_or("");
                    let before_heading = before_alias.split('#').next().unwrap_or("");
                    let title = before_heading.trim();
                    if !title.is_empty() {
                        let lower = title.to_lowercase();
                        if seen_lower.insert(lower) {
                            results.push(title.to_string());
                        }
                    }
                }
                i = end_idx + 2;
                continue;
            }
        }
        i += 1;
    }

    results
}

fn strip_markdown_urls(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == ']' && i + 1 < chars.len() && chars[i + 1] == '(' {
            out.push(']');
            out.push(' ');
            i += 2;
            while i < chars.len() && chars[i] != ')' && chars[i] != '\n' {
                i += 1;
            }
            if i < chars.len() && chars[i] == ')' {
                i += 1;
            }
            continue;
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

/// Extracts lowercase inline `#tags` (including hierarchical `#research/systems`) outside code blocks and URLs.
pub fn parse_inline_tags(md: &str) -> Vec<String> {
    let no_code = strip_code_segments(strip_frontmatter(md));
    let cleaned = strip_markdown_urls(&no_code);
    let chars: Vec<char> = cleaned.chars().collect();
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let mut i = 0;

    while i < chars.len() {
        if chars[i] == '#' {
            let valid_boundary = i == 0
                || chars[i - 1].is_whitespace()
                || matches!(chars[i - 1], '(' | '[' | ',' | ';');
            // Must not be `## Heading`
            let next_is_hash = i + 1 < chars.len() && chars[i + 1] == '#';
            if valid_boundary && !next_is_hash {
                let start = i + 1;
                let mut end = start;
                while end < chars.len() {
                    let c = chars[end];
                    if c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '/') {
                        end += 1;
                    } else {
                        break;
                    }
                }
                if end > start {
                    let raw_tag: String = chars[start..end].iter().collect();
                    let trimmed_tag = raw_tag.trim_matches('/');
                    // Require at least one alphabetic character so `#1` isn't treated as a tag
                    if !trimmed_tag.is_empty() && trimmed_tag.chars().any(|c| c.is_alphabetic()) {
                        let lower = trimmed_tag.to_lowercase();
                        if seen.insert(lower.clone()) {
                            out.push(lower);
                        }
                    }
                    i = end;
                    continue;
                }
            }
        }
        i += 1;
    }

    out
}

/// Extracts Markdown image sources `![alt](src)` and Obsidian `![[image.png]]` embeds outside code blocks.
pub fn parse_attachments(md: &str) -> Vec<String> {
    let stripped = strip_code_segments(strip_frontmatter(md));
    let bytes = stripped.as_bytes();
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let mut i = 0;

    while i + 3 < bytes.len() {
        // Standard Markdown image `![alt](src "optional title")`
        if bytes[i] == b'!' && bytes[i + 1] == b'[' && (i + 2 >= bytes.len() || bytes[i + 2] != b'[') {
            let mut j = i + 2;
            while j < bytes.len() && bytes[j] != b']' && bytes[j] != b'\n' {
                j += 1;
            }
            if j + 1 < bytes.len() && bytes[j] == b']' && bytes[j + 1] == b'(' {
                let url_start = j + 2;
                let mut k = url_start;
                while k < bytes.len() && bytes[k] != b')' && bytes[k] != b'\n' {
                    k += 1;
                }
                if k < bytes.len() && bytes[k] == b')' {
                    let raw_inner = stripped[url_start..k].trim();
                    let src = if let Some(inner_angle) =
                        raw_inner.strip_prefix('<').and_then(|s| s.split('>').next())
                    {
                        inner_angle.trim()
                    } else {
                        raw_inner.split_whitespace().next().unwrap_or("")
                    };
                    if !src.is_empty() && seen.insert(src.to_string()) {
                        out.push(src.to_string());
                    }
                    i = k + 1;
                    continue;
                }
            }
        }
        // Obsidian embed `![[file.png]]`
        if i + 4 < bytes.len() && bytes[i] == b'!' && bytes[i + 1] == b'[' && bytes[i + 2] == b'[' {
            let start = i + 3;
            let mut j = start;
            while j + 1 < bytes.len() && bytes[j] != b'\n' {
                if bytes[j] == b']' && bytes[j + 1] == b']' {
                    let target = stripped[start..j].split('|').next().unwrap_or("").trim();
                    if !target.is_empty() && seen.insert(target.to_string()) {
                        out.push(target.to_string());
                    }
                    i = j + 2;
                    break;
                }
                j += 1;
            }
        }
        i += 1;
    }

    out
}

pub fn make_brain_excerpt(md: &str, max_chars: usize) -> String {
    let body = strip_frontmatter(md);
    // Replace `![alt](...)` with empty and `[[Target|Alias]]` with `Alias` / `Target`
    let mut buf = String::with_capacity(body.len());
    let chars: Vec<char> = body.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        // Skip ![...](...)
        if chars[i] == '!' && i + 1 < chars.len() && chars[i + 1] == '[' {
            let mut j = i + 2;
            while j < chars.len() && chars[j] != ']' && chars[j] != '\n' {
                j += 1;
            }
            if j + 1 < chars.len() && chars[j] == ']' && chars[j + 1] == '(' {
                j += 2;
                while j < chars.len() && chars[j] != ')' && chars[j] != '\n' {
                    j += 1;
                }
                if j < chars.len() && chars[j] == ')' {
                    i = j + 1;
                    buf.push(' ');
                    continue;
                }
            }
        }
        // Unwrap [[Target|Alias]] -> Alias or Target
        if chars[i] == '[' && i + 1 < chars.len() && chars[i + 1] == '[' {
            let mut j = i + 2;
            let mut found = None;
            while j + 1 < chars.len() && chars[j] != '\n' {
                if chars[j] == ']' && chars[j + 1] == ']' {
                    found = Some(j);
                    break;
                }
                j += 1;
            }
            if let Some(end) = found {
                let raw: String = chars[i + 2..end].iter().collect();
                let display = match raw.split_once('|') {
                    Some((_, alias)) if !alias.trim().is_empty() => alias.trim(),
                    _ => raw.split('#').next().unwrap_or(&raw).trim(),
                };
                buf.push_str(display);
                i = end + 2;
                continue;
            }
        }
        if matches!(chars[i], '#' | '>' | '*' | '_' | '`' | '~') {
            buf.push(' ');
        } else {
            buf.push(chars[i]);
        }
        i += 1;
    }

    let collapsed = buf.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut iter = collapsed.chars();
    let head: String = iter.by_ref().take(max_chars).collect();
    if iter.next().is_some() {
        format!("{}…", head.trim_end())
    } else {
        head
    }
}

fn normalize_tags(tags: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for raw in tags {
        let clean = raw.trim().trim_start_matches('#').trim_matches('/').to_lowercase();
        if !clean.is_empty() && seen.insert(clean.clone()) {
            out.push(clean);
        }
    }
    out
}

fn merge_tags(manual: &[String], inline: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for t in manual.iter().chain(inline.iter()) {
        let clean = t.trim().trim_start_matches('#').trim_matches('/').to_lowercase();
        if !clean.is_empty() && seen.insert(clean.clone()) {
            out.push(clean);
        }
    }
    out
}

fn normalize_folder_path(raw: &str) -> String {
    raw.replace('\\', "/")
        .split('/')
        .map(|seg| seg.trim())
        .filter(|seg| !seg.is_empty() && *seg != "." && *seg != "..")
        .collect::<Vec<_>>()
        .join("/")
}

fn map_second_brain_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<SecondBrain> {
    let ai_enabled: i64 = row.get(4)?;
    Ok(SecondBrain {
        id: row.get(0)?,
        name: row.get(1)?,
        description: row.get(2)?,
        accent_color: row.get(3)?,
        ai_access_enabled: ai_enabled != 0,
        node_count: row.get(5)?,
        link_count: row.get(6)?,
        tag_count: row.get(7)?,
        last_agent_activity_at: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
    })
}

fn map_brain_node_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<BrainNode> {
    let tags_json: String = row.get(6)?;
    let attachments_json: String = row.get(8)?;
    let pinned_int: i64 = row.get(10)?;
    let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
    let attachments: Vec<String> = serde_json::from_str(&attachments_json).unwrap_or_default();
    Ok(BrainNode {
        id: row.get(0)?,
        brain_id: row.get(1)?,
        title: row.get(2)?,
        folder_path: row.get(3)?,
        content_md: row.get(4)?,
        excerpt: row.get(5)?,
        tags,
        attachments,
        color: row.get(9)?,
        is_pinned: pinned_int != 0,
        pinned_x: row.get(11)?,
        pinned_y: row.get(12)?,
        created_by: row.get(13)?,
        created_at: row.get(14)?,
        updated_at: row.get(15)?,
    })
}

fn map_brain_link_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<BrainLink> {
    Ok(BrainLink {
        id: row.get(0)?,
        brain_id: row.get(1)?,
        source_node_id: row.get(2)?,
        target_node_id: row.get(3)?,
        target_title: row.get(4)?,
        link_type: row.get(5)?,
        label: row.get(6)?,
        created_at: row.get(7)?,
    })
}

const BRAIN_COLUMNS: &str = "id, name, description, accent_color, ai_access_enabled, node_count, link_count, tag_count, last_agent_activity_at, created_at, updated_at";
const NODE_COLUMNS: &str = "id, brain_id, title, folder_path, content_md, excerpt, tags_json, manual_tags_json, attachments_json, color, is_pinned, pinned_x, pinned_y, created_by, created_at, updated_at";
const LINK_COLUMNS: &str = "id, brain_id, source_node_id, target_node_id, target_title, link_type, label, created_at";

fn make_context_snippet(text: &str, needle: &str) -> String {
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return String::new();
    }
    let lower_text = collapsed.to_lowercase();
    let lower_needle = needle.to_lowercase();
    if !lower_needle.is_empty() {
        if let Some(byte_pos) = lower_text.find(&lower_needle) {
            let char_idx = lower_text[..byte_pos].chars().count();
            let chars: Vec<char> = collapsed.chars().collect();
            let start = char_idx.saturating_sub(42);
            let end = (char_idx + lower_needle.chars().count() + 78).min(chars.len());
            let mut snippet: String = chars[start..end].iter().collect();
            if start > 0 {
                snippet = format!("…{}", snippet.trim_start());
            }
            if end < chars.len() {
                snippet = format!("{}…", snippet.trim_end());
            }
            return snippet;
        }
    }
    make_brain_excerpt(text, 130)
}

/// Recomputes `brain_links` (resolving newly-matching phantom WikiLinks and updating counts)
/// strictly inside a single `brain_id`.
fn recompute_brain_graph(conn: &Connection, brain_id: &str) -> Result<(), String> {
    let nodes: Vec<BrainNode> = {
        let mut stmt = conn
            .prepare(&format!(
                "SELECT {} FROM brain_nodes WHERE brain_id = ?1 ORDER BY created_at ASC",
                NODE_COLUMNS
            ))
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![brain_id], map_brain_node_row)
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };

    let mut by_title: HashMap<String, (String, String)> = HashMap::new();
    let mut by_id: HashMap<String, String> = HashMap::new();
    for n in &nodes {
        by_title
            .entry(n.title.trim().to_lowercase())
            .or_insert_with(|| (n.id.clone(), n.title.clone()));
        by_id.insert(n.id.clone(), n.title.clone());
    }

    // Load explicit (`manual` / `agent`) links for this brain and resolve/update target titles
    let mut explicit_links: Vec<BrainLink> = {
        let mut stmt = conn
            .prepare(&format!(
                "SELECT {} FROM brain_links WHERE brain_id = ?1 AND link_type != 'wikilink'",
                LINK_COLUMNS
            ))
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![brain_id], map_brain_link_row)
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };

    for link in &mut explicit_links {
        if let Some(ref tid) = link.target_node_id {
            if let Some(current_title) = by_id.get(tid) {
                if current_title != &link.target_title {
                    link.target_title = current_title.clone();
                    conn.execute(
                        "UPDATE brain_links SET target_title = ?1 WHERE id = ?2 AND brain_id = ?3",
                        params![link.target_title, link.id, brain_id],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
        } else if let Some((resolved_id, canonical_title)) =
            by_title.get(&link.target_title.trim().to_lowercase())
        {
            if resolved_id != &link.source_node_id {
                link.target_node_id = Some(resolved_id.clone());
                link.target_title = canonical_title.clone();
                conn.execute(
                    "UPDATE brain_links SET target_node_id = ?1, target_title = ?2 WHERE id = ?3 AND brain_id = ?4",
                    params![resolved_id, canonical_title, link.id, brain_id],
                )
                .map_err(|e| e.to_string())?;
            }
        }
    }

    // Regenerate `wikilink` edges cleanly from every node's Markdown in this brain
    conn.execute(
        "DELETE FROM brain_links WHERE brain_id = ?1 AND link_type = 'wikilink'",
        params![brain_id],
    )
    .map_err(|e| e.to_string())?;

    let mut wiki_count: i64 = 0;
    for node in &nodes {
        for raw_target in parse_wiki_links(&node.content_md) {
            let lower = raw_target.trim().to_lowercase();
            let resolved = by_title.get(&lower);
            if let Some((target_id, _)) = resolved {
                if target_id == &node.id {
                    continue;
                }
            }

            let duplicate_explicit = explicit_links.iter().any(|e| {
                e.source_node_id == node.id
                    && (match (&e.target_node_id, resolved) {
                        (Some(eid), Some((tid, _))) => eid == tid,
                        _ => e.target_title.trim().to_lowercase() == lower,
                    })
            });
            if duplicate_explicit {
                continue;
            }

            let (target_node_id, target_title) = match resolved {
                Some((tid, canonical)) => (Some(tid.clone()), canonical.clone()),
                None => (None, raw_target.clone()),
            };
            let link_id = format!("wl-{}-{}", node.id, lower);
            conn.execute(
                "INSERT OR REPLACE INTO brain_links (id, brain_id, source_node_id, target_node_id, target_title, link_type, label, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 'wikilink', NULL, ?6)",
                params![link_id, brain_id, node.id, target_node_id, target_title, node.updated_at],
            )
            .map_err(|e| e.to_string())?;
            wiki_count += 1;
        }
    }

    let mut unique_tags = HashSet::new();
    for node in &nodes {
        for t in &node.tags {
            unique_tags.insert(t.to_lowercase());
        }
    }

    let node_count = nodes.len() as i64;
    let link_count = (explicit_links.len() as i64) + wiki_count;
    let tag_count = unique_tags.len() as i64;

    conn.execute(
        "UPDATE second_brains SET node_count = ?1, link_count = ?2, tag_count = ?3 WHERE id = ?4",
        params![node_count, link_count, tag_count, brain_id],
    )
    .map_err(|e| e.to_string())?;

    Ok(())
}

// --- Database Methods (Strictly Isolated to Second Brain Tables) ---

impl Database {
    pub fn list_second_brains(&self) -> Result<Vec<SecondBrain>, String> {
        let conn = self.lock_connection()?;
        let mut stmt = conn
            .prepare(&format!(
                "SELECT {} FROM second_brains ORDER BY updated_at DESC, created_at DESC",
                BRAIN_COLUMNS
            ))
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], map_second_brain_row)
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn get_second_brain(&self, brain_id: &str) -> Result<SecondBrain, String> {
        let conn = self.lock_connection()?;
        conn.query_row(
            &format!("SELECT {} FROM second_brains WHERE id = ?1", BRAIN_COLUMNS),
            params![brain_id],
            map_second_brain_row,
        )
        .map_err(|_| format!("Second Brain '{}' not found", brain_id))
    }

    pub fn create_second_brain(
        &self,
        name: &str,
        description: &str,
        accent_color: &str,
        ai_access_enabled: bool,
    ) -> Result<SecondBrain, String> {
        let clean_name = if name.trim().is_empty() {
            "Untitled Brain"
        } else {
            name.trim()
        };
        let clean_desc = description.trim();
        let clean_color = if accent_color.trim().is_empty() {
            "#e6c894"
        } else {
            accent_color.trim()
        };
        let id = Uuid::new_v4().to_string();
        let now = now_iso();

        let conn = self.lock_connection()?;
        conn.execute(
            "INSERT INTO second_brains (id, name, description, accent_color, ai_access_enabled, node_count, link_count, tag_count, last_agent_activity_at, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 0, 0, 0, NULL, ?6, ?6)",
            params![
                id,
                clean_name,
                clean_desc,
                clean_color,
                if ai_access_enabled { 1 } else { 0 },
                now
            ],
        )
        .map_err(|e| format!("Failed to create Second Brain: {}", e))?;

        Ok(SecondBrain {
            id,
            name: clean_name.to_string(),
            description: clean_desc.to_string(),
            accent_color: clean_color.to_string(),
            ai_access_enabled,
            node_count: 0,
            link_count: 0,
            tag_count: 0,
            last_agent_activity_at: None,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn update_second_brain(
        &self,
        id: &str,
        name: Option<&str>,
        description: Option<&str>,
        accent_color: Option<&str>,
    ) -> Result<SecondBrain, String> {
        let current = self.get_second_brain(id)?;
        let next_name = match name {
            Some(n) if !n.trim().is_empty() => n.trim().to_string(),
            _ => current.name,
        };
        let next_desc = match description {
            Some(d) => d.trim().to_string(),
            None => current.description,
        };
        let next_color = match accent_color {
            Some(c) if !c.trim().is_empty() => c.trim().to_string(),
            _ => current.accent_color,
        };
        let now = now_iso();
        {
            let conn = self.lock_connection()?;
            conn.execute(
                "UPDATE second_brains SET name = ?1, description = ?2, accent_color = ?3, updated_at = ?4 WHERE id = ?5",
                params![next_name, next_desc, next_color, now, id],
            )
            .map_err(|e| e.to_string())?;
        }
        self.get_second_brain(id)
    }

    pub fn set_second_brain_ai_access(
        &self,
        brain_id: &str,
        enabled: bool,
    ) -> Result<SecondBrain, String> {
        let now = now_iso();
        {
            let conn = self.lock_connection()?;
            let updated = conn
                .execute(
                    "UPDATE second_brains SET ai_access_enabled = ?1, updated_at = ?2 WHERE id = ?3",
                    params![if enabled { 1 } else { 0 }, now, brain_id],
                )
                .map_err(|e| e.to_string())?;
            if updated == 0 {
                return Err(format!("Second Brain '{}' not found", brain_id));
            }
        }
        self.get_second_brain(brain_id)
    }

    pub fn delete_second_brain(&self, brain_id: &str) -> Result<Option<String>, String> {
        let conn = self.lock_connection()?;
        let old_name: Option<String> = conn
            .query_row(
                "SELECT name FROM second_brains WHERE id = ?1",
                params![brain_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM second_brains WHERE id = ?1", params![brain_id])
            .map_err(|e| e.to_string())?;
        Ok(old_name)
    }

    pub fn get_second_brain_snapshot(&self, brain_id: &str) -> Result<SecondBrainSnapshot, String> {
        {
            let conn = self.lock_connection()?;
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM second_brains WHERE id = ?1)",
                    params![brain_id],
                    |row| row.get(0),
                )
                .map_err(|e| e.to_string())?;
            if !exists {
                return Err(format!("Second Brain '{}' not found", brain_id));
            }
            recompute_brain_graph(&conn, brain_id)?;
        }

        let brain = self.get_second_brain(brain_id)?;
        let conn = self.lock_connection()?;

        let nodes: Vec<BrainNode> = {
            let mut stmt = conn
                .prepare(&format!(
                    "SELECT {} FROM brain_nodes WHERE brain_id = ?1 ORDER BY is_pinned DESC, updated_at DESC",
                    NODE_COLUMNS
                ))
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![brain_id], map_brain_node_row)
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };

        let links: Vec<BrainLink> = {
            let mut stmt = conn
                .prepare(&format!(
                    "SELECT {} FROM brain_links WHERE brain_id = ?1 ORDER BY created_at ASC",
                    LINK_COLUMNS
                ))
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![brain_id], map_brain_link_row)
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };

        let settings_raw: Option<String> = conn
            .query_row(
                "SELECT settings_json FROM brain_graph_settings WHERE brain_id = ?1",
                params![brain_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        let settings = settings_raw
            .as_deref()
            .and_then(|s| serde_json::from_str::<ObsidianGraphSettings>(s).ok())
            .unwrap_or_default();

        Ok(SecondBrainSnapshot {
            brain,
            nodes,
            links,
            settings,
        })
    }

    pub fn get_brain_node(&self, node_id: &str) -> Result<BrainNode, String> {
        let conn = self.lock_connection()?;
        conn.query_row(
            &format!("SELECT {} FROM brain_nodes WHERE id = ?1", NODE_COLUMNS),
            params![node_id],
            map_brain_node_row,
        )
        .map_err(|_| format!("Brain node '{}' not found", node_id))
    }

    pub fn resolve_node_in_brain(
        &self,
        brain_id: &str,
        id_or_title: &str,
    ) -> Result<BrainNode, String> {
        let needle = id_or_title.trim();
        if needle.is_empty() {
            return Err("Node identifier or title cannot be empty".to_string());
        }
        let conn = self.lock_connection()?;
        if let Some(by_id) = conn
            .query_row(
                &format!(
                    "SELECT {} FROM brain_nodes WHERE brain_id = ?1 AND id = ?2",
                    NODE_COLUMNS
                ),
                params![brain_id, needle],
                map_brain_node_row,
            )
            .optional()
            .map_err(|e| e.to_string())?
        {
            return Ok(by_id);
        }

        conn.query_row(
            &format!(
                "SELECT {} FROM brain_nodes WHERE brain_id = ?1 AND LOWER(TRIM(title)) = LOWER(?2) ORDER BY updated_at DESC LIMIT 1",
                NODE_COLUMNS
            ),
            params![brain_id, needle],
            map_brain_node_row,
        )
        .map_err(|_| format!("Node '{}' not found in this Second Brain", needle))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn create_brain_node_internal(
        &self,
        brain_id: &str,
        title: &str,
        folder_path: &str,
        content_md: &str,
        tags: Option<&[String]>,
        color: Option<&str>,
        pinned_x: Option<f64>,
        pinned_y: Option<f64>,
        created_by: &str,
    ) -> Result<BrainNode, String> {
        let clean_title = if title.trim().is_empty() {
            "Untitled Node"
        } else {
            title.trim()
        };
        let clean_folder = normalize_folder_path(folder_path);
        let manual_tags = normalize_tags(tags.unwrap_or(&[]));
        let inline_tags = parse_inline_tags(content_md);
        let merged_tags = merge_tags(&manual_tags, &inline_tags);
        let attachments = parse_attachments(content_md);
        let excerpt = make_brain_excerpt(content_md, 140);
        let clean_color = color
            .map(|c| c.trim().to_string())
            .filter(|c| !c.is_empty());
        let is_pinned = pinned_x.is_some() && pinned_y.is_some();
        let author = if created_by == "agent" { "agent" } else { "user" };
        let id = Uuid::new_v4().to_string();
        let now = now_iso();

        {
            let conn = self.lock_connection()?;
            let brain_exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM second_brains WHERE id = ?1)",
                    params![brain_id],
                    |row| row.get(0),
                )
                .map_err(|e| e.to_string())?;
            if !brain_exists {
                return Err(format!("Second Brain '{}' not found", brain_id));
            }

            let tags_json = serde_json::to_string(&merged_tags).unwrap_or_else(|_| "[]".into());
            let manual_json = serde_json::to_string(&manual_tags).unwrap_or_else(|_| "[]".into());
            let attach_json = serde_json::to_string(&attachments).unwrap_or_else(|_| "[]".into());

            conn.execute(
                "INSERT INTO brain_nodes (id, brain_id, title, folder_path, content_md, excerpt, tags_json, manual_tags_json, attachments_json, color, is_pinned, pinned_x, pinned_y, created_by, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15)",
                params![
                    id,
                    brain_id,
                    clean_title,
                    clean_folder,
                    content_md,
                    excerpt,
                    tags_json,
                    manual_json,
                    attach_json,
                    clean_color,
                    if is_pinned { 1 } else { 0 },
                    pinned_x,
                    pinned_y,
                    author,
                    now
                ],
            )
            .map_err(|e| format!("Failed to create brain node: {}", e))?;

            recompute_brain_graph(&conn, brain_id)?;
            if author == "agent" {
                conn.execute(
                    "UPDATE second_brains SET updated_at = ?1, last_agent_activity_at = ?1 WHERE id = ?2",
                    params![now, brain_id],
                )
                .map_err(|e| e.to_string())?;
            } else {
                conn.execute(
                    "UPDATE second_brains SET updated_at = ?1 WHERE id = ?2",
                    params![now, brain_id],
                )
                .map_err(|e| e.to_string())?;
            }
        }

        self.get_brain_node(&id)
    }

    pub fn update_brain_node_internal(
        &self,
        node_id: &str,
        expected_brain_id: Option<&str>,
        patch: BrainNodePatch,
    ) -> Result<BrainNode, String> {
        let now = now_iso();
        {
            let conn = self.lock_connection()?;
            let (
                brain_id,
                cur_title,
                cur_folder,
                cur_md,
                cur_manual_json,
                cur_color,
                cur_pinned,
                cur_px,
                cur_py,
            ): (
                String,
                String,
                String,
                String,
                String,
                Option<String>,
                i64,
                Option<f64>,
                Option<f64>,
            ) = conn
                .query_row(
                    "SELECT brain_id, title, folder_path, content_md, manual_tags_json, color, is_pinned, pinned_x, pinned_y
                     FROM brain_nodes WHERE id = ?1",
                    params![node_id],
                    |row| {
                        Ok((
                            row.get(0)?,
                            row.get(1)?,
                            row.get(2)?,
                            row.get(3)?,
                            row.get(4)?,
                            row.get(5)?,
                            row.get(6)?,
                            row.get(7)?,
                            row.get(8)?,
                        ))
                    },
                )
                .map_err(|_| format!("Brain node '{}' not found", node_id))?;

            if let Some(exp) = expected_brain_id {
                if brain_id != exp {
                    return Err("Access denied: node belongs to a different Second Brain".into());
                }
            }

            let next_title = match patch.title {
                Some(ref t) if !t.trim().is_empty() => t.trim().to_string(),
                _ => cur_title,
            };
            let next_folder = match patch.folder_path {
                Some(ref f) => normalize_folder_path(f),
                None => cur_folder,
            };

            let mut next_md = match patch.content_md {
                Some(md) => md,
                None => cur_md,
            };
            if let Some(ref extra) = patch.append_md {
                if !extra.is_empty() {
                    if next_md.trim().is_empty() {
                        next_md = extra.clone();
                    } else {
                        next_md = format!("{}\n\n{}", next_md.trim_end(), extra);
                    }
                }
            }

            let manual_tags: Vec<String> = match patch.tags {
                Some(ref t) => normalize_tags(t),
                None => serde_json::from_str(&cur_manual_json).unwrap_or_default(),
            };
            let inline_tags = parse_inline_tags(&next_md);
            let merged_tags = merge_tags(&manual_tags, &inline_tags);
            let attachments = parse_attachments(&next_md);
            let excerpt = make_brain_excerpt(&next_md, 140);

            let next_color = match patch.color {
                Patch::Missing => cur_color,
                Patch::Null => None,
                Patch::Value(c) => {
                    let t = c.trim().to_string();
                    if t.is_empty() {
                        None
                    } else {
                        Some(t)
                    }
                }
            };

            let next_pinned = patch.is_pinned.unwrap_or(cur_pinned != 0);
            let next_px = if !next_pinned {
                None
            } else {
                match patch.pinned_x {
                    Patch::Missing => cur_px,
                    Patch::Null => None,
                    Patch::Value(x) => Some(x),
                }
            };
            let next_py = if !next_pinned {
                None
            } else {
                match patch.pinned_y {
                    Patch::Missing => cur_py,
                    Patch::Null => None,
                    Patch::Value(y) => Some(y),
                }
            };

            let tags_json = serde_json::to_string(&merged_tags).unwrap_or_else(|_| "[]".into());
            let manual_json = serde_json::to_string(&manual_tags).unwrap_or_else(|_| "[]".into());
            let attach_json = serde_json::to_string(&attachments).unwrap_or_else(|_| "[]".into());

            conn.execute(
                "UPDATE brain_nodes
                 SET title = ?1, folder_path = ?2, content_md = ?3, excerpt = ?4, tags_json = ?5,
                     manual_tags_json = ?6, attachments_json = ?7, color = ?8, is_pinned = ?9,
                     pinned_x = ?10, pinned_y = ?11, updated_at = ?12
                 WHERE id = ?13",
                params![
                    next_title,
                    next_folder,
                    next_md,
                    excerpt,
                    tags_json,
                    manual_json,
                    attach_json,
                    next_color,
                    if next_pinned { 1 } else { 0 },
                    next_px,
                    next_py,
                    now,
                    node_id
                ],
            )
            .map_err(|e| format!("Failed to update brain node: {}", e))?;

            recompute_brain_graph(&conn, &brain_id)?;
            if patch.mark_agent_activity {
                conn.execute(
                    "UPDATE second_brains SET updated_at = ?1, last_agent_activity_at = ?1 WHERE id = ?2",
                    params![now, brain_id],
                )
                .map_err(|e| e.to_string())?;
            } else {
                conn.execute(
                    "UPDATE second_brains SET updated_at = ?1 WHERE id = ?2",
                    params![now, brain_id],
                )
                .map_err(|e| e.to_string())?;
            }
        }

        self.get_brain_node(node_id)
    }

    pub fn delete_brain_node_internal(
        &self,
        node_id: &str,
        expected_brain_id: Option<&str>,
        mark_agent_activity: bool,
    ) -> Result<String, String> {
        let now = now_iso();
        let conn = self.lock_connection()?;
        let brain_id: String = conn
            .query_row(
                "SELECT brain_id FROM brain_nodes WHERE id = ?1",
                params![node_id],
                |row| row.get(0),
            )
            .map_err(|_| format!("Brain node '{}' not found", node_id))?;

        if let Some(exp) = expected_brain_id {
            if brain_id != exp {
                return Err("Access denied: node belongs to a different Second Brain".into());
            }
        }

        // Remove explicit links targeting this node before deleting it
        conn.execute(
            "DELETE FROM brain_links WHERE brain_id = ?1 AND (source_node_id = ?2 OR target_node_id = ?2)",
            params![brain_id, node_id],
        )
        .map_err(|e| e.to_string())?;

        conn.execute("DELETE FROM brain_nodes WHERE id = ?1", params![node_id])
            .map_err(|e| e.to_string())?;

        recompute_brain_graph(&conn, &brain_id)?;
        if mark_agent_activity {
            conn.execute(
                "UPDATE second_brains SET updated_at = ?1, last_agent_activity_at = ?1 WHERE id = ?2",
                params![now, brain_id],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "UPDATE second_brains SET updated_at = ?1 WHERE id = ?2",
                params![now, brain_id],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(brain_id)
    }

    pub fn connect_brain_nodes_internal(
        &self,
        brain_id: &str,
        source_node_id: &str,
        target_node_id: &str,
        label: Option<&str>,
        link_type: &str,
    ) -> Result<BrainLink, String> {
        if source_node_id == target_node_id {
            return Err("Cannot connect a node to itself".to_string());
        }
        let source = self.get_brain_node(source_node_id)?;
        let target = self.get_brain_node(target_node_id)?;
        if source.brain_id != brain_id || target.brain_id != brain_id {
            return Err("Source and target nodes must belong to the same Second Brain".to_string());
        }

        let clean_label = label
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty());
        let ltype = if link_type == "agent" {
            "agent"
        } else {
            "manual"
        };

        // Append `[[Target]]` to source markdown if not already linked via WikiLink
        let already_referenced = parse_wiki_links(&source.content_md)
            .iter()
            .any(|w| w.eq_ignore_ascii_case(&target.title));
        if !already_referenced {
            let wiki_ref = format!("[[{}]]", target.title);
            let next_md = if source.content_md.trim().is_empty() {
                format!("Related: {}", wiki_ref)
            } else {
                format!("{}\n\nRelated: {}", source.content_md.trim_end(), wiki_ref)
            };
            let _ = self.update_brain_node_internal(
                source_node_id,
                Some(brain_id),
                BrainNodePatch {
                    content_md: Some(next_md),
                    mark_agent_activity: ltype == "agent",
                    ..Default::default()
                },
            )?;
        }

        let now = now_iso();
        let conn = self.lock_connection()?;

        if let Some(existing_id) = conn
            .query_row(
                "SELECT id FROM brain_links WHERE brain_id = ?1 AND source_node_id = ?2 AND target_node_id = ?3 AND link_type != 'wikilink' LIMIT 1",
                params![brain_id, source_node_id, target_node_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
        {
            if clean_label.is_some() {
                conn.execute(
                    "UPDATE brain_links SET label = ?1 WHERE id = ?2",
                    params![clean_label, existing_id],
                )
                .map_err(|e| e.to_string())?;
            }
            recompute_brain_graph(&conn, brain_id)?;
            return conn
                .query_row(
                    &format!("SELECT {} FROM brain_links WHERE id = ?1", LINK_COLUMNS),
                    params![existing_id],
                    map_brain_link_row,
                )
                .map_err(|e| e.to_string());
        }

        let id = Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO brain_links (id, brain_id, source_node_id, target_node_id, target_title, link_type, label, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                id,
                brain_id,
                source_node_id,
                target_node_id,
                target.title,
                ltype,
                clean_label,
                now
            ],
        )
        .map_err(|e| format!("Failed to connect brain nodes: {}", e))?;

        recompute_brain_graph(&conn, brain_id)?;
        if ltype == "agent" {
            conn.execute(
                "UPDATE second_brains SET updated_at = ?1, last_agent_activity_at = ?1 WHERE id = ?2",
                params![now, brain_id],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "UPDATE second_brains SET updated_at = ?1 WHERE id = ?2",
                params![now, brain_id],
            )
            .map_err(|e| e.to_string())?;
        }

        conn.query_row(
            &format!("SELECT {} FROM brain_links WHERE id = ?1", LINK_COLUMNS),
            params![id],
            map_brain_link_row,
        )
        .map_err(|e| e.to_string())
    }

    pub fn disconnect_brain_nodes_internal(
        &self,
        brain_id: &str,
        source_node_id: &str,
        target_node_id_or_title: &str,
        mark_agent_activity: bool,
    ) -> Result<(), String> {
        let source = self.get_brain_node(source_node_id)?;
        if source.brain_id != brain_id {
            return Err("Access denied: source node belongs to a different Second Brain".into());
        }

        let resolved_target = self.resolve_node_in_brain(brain_id, target_node_id_or_title).ok();
        let target_id = resolved_target.as_ref().map(|n| n.id.as_str());
        let target_title = resolved_target
            .as_ref()
            .map(|n| n.title.as_str())
            .unwrap_or(target_node_id_or_title.trim());

        // Replace `[[Target]]` / `[[Target|Alias]]` in source markdown with plain text so wikilink doesn't regenerate
        let cleaned_md = strip_target_wikilink(&source.content_md, target_title);
        if cleaned_md != source.content_md {
            let _ = self.update_brain_node_internal(
                source_node_id,
                Some(brain_id),
                BrainNodePatch {
                    content_md: Some(cleaned_md),
                    mark_agent_activity,
                    ..Default::default()
                },
            )?;
        }

        let now = now_iso();
        let conn = self.lock_connection()?;
        if let Some(tid) = target_id {
            conn.execute(
                "DELETE FROM brain_links WHERE brain_id = ?1 AND source_node_id = ?2 AND (target_node_id = ?3 OR LOWER(TRIM(target_title)) = LOWER(?4))",
                params![brain_id, source_node_id, tid, target_title],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "DELETE FROM brain_links WHERE brain_id = ?1 AND source_node_id = ?2 AND LOWER(TRIM(target_title)) = LOWER(?3)",
                params![brain_id, source_node_id, target_title],
            )
            .map_err(|e| e.to_string())?;
        }

        recompute_brain_graph(&conn, brain_id)?;
        if mark_agent_activity {
            conn.execute(
                "UPDATE second_brains SET updated_at = ?1, last_agent_activity_at = ?1 WHERE id = ?2",
                params![now, brain_id],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "UPDATE second_brains SET updated_at = ?1 WHERE id = ?2",
                params![now, brain_id],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn save_brain_graph_settings(
        &self,
        brain_id: &str,
        settings_json: &str,
    ) -> Result<ObsidianGraphSettings, String> {
        let parsed: ObsidianGraphSettings = serde_json::from_str(settings_json)
            .map_err(|e| format!("Invalid ObsidianGraphSettings JSON: {}", e))?;
        let canonical_json =
            serde_json::to_string(&parsed).map_err(|e| format!("Failed serializing settings: {}", e))?;
        let now = now_iso();

        let conn = self.lock_connection()?;
        let exists: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM second_brains WHERE id = ?1)",
                params![brain_id],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        if !exists {
            return Err(format!("Second Brain '{}' not found", brain_id));
        }

        conn.execute(
            "INSERT INTO brain_graph_settings (brain_id, settings_json, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(brain_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at",
            params![brain_id, canonical_json, now],
        )
        .map_err(|e| format!("Failed saving graph settings: {}", e))?;

        Ok(parsed)
    }

    // --- MCP Brain Query & Batch Helpers ---

    pub fn read_node_bundle(
        &self,
        brain_id: &str,
        id_or_title: &str,
    ) -> Result<NodeReadBundle, String> {
        let node = self.resolve_node_in_brain(brain_id, id_or_title)?;
        let snapshot = self.get_second_brain_snapshot(brain_id)?;
        let nodes_by_id: HashMap<&str, &BrainNode> =
            snapshot.nodes.iter().map(|n| (n.id.as_str(), n)).collect();

        let outgoing_links = snapshot
            .links
            .iter()
            .filter(|l| l.source_node_id == node.id)
            .map(|l| OutgoingLinkHit {
                resolved: l.target_node_id.is_some(),
                target_node_id: l.target_node_id.clone(),
                target_title: l.target_title.clone(),
                link_type: l.link_type.clone(),
                label: l.label.clone(),
            })
            .collect();

        let incoming_backlinks = snapshot
            .links
            .iter()
            .filter(|l| {
                l.source_node_id != node.id
                    && (l.target_node_id.as_deref() == Some(node.id.as_str())
                        || l.target_title.eq_ignore_ascii_case(&node.title))
            })
            .filter_map(|l| {
                let src = nodes_by_id.get(l.source_node_id.as_str())?;
                Some(BacklinkHit {
                    source_node_id: src.id.clone(),
                    source_title: src.title.clone(),
                    source_folder_path: src.folder_path.clone(),
                    link_type: l.link_type.clone(),
                    label: l.label.clone(),
                    snippet: make_context_snippet(&src.content_md, &node.title),
                })
            })
            .collect();

        Ok(NodeReadBundle {
            node,
            outgoing_links,
            incoming_backlinks,
        })
    }

    pub fn search_brain_nodes(
        &self,
        brain_id: &str,
        query: &str,
        limit: usize,
    ) -> Result<Vec<BrainSearchHit>, String> {
        let snapshot = self.get_second_brain_snapshot(brain_id)?;
        let q = query.trim();
        let tokens: Vec<String> = q.split_whitespace().map(|s| s.to_lowercase()).collect();

        let nodes_by_id: HashMap<&str, &BrainNode> =
            snapshot.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
        let mut neighbors_by_id: HashMap<&str, HashSet<String>> = HashMap::new();
        for link in &snapshot.links {
            if let Some(ref tid) = link.target_node_id {
                if let (Some(s), Some(t)) = (
                    nodes_by_id.get(link.source_node_id.as_str()),
                    nodes_by_id.get(tid.as_str()),
                ) {
                    neighbors_by_id
                        .entry(s.id.as_str())
                        .or_default()
                        .insert(t.title.clone());
                    neighbors_by_id
                        .entry(t.id.as_str())
                        .or_default()
                        .insert(s.title.clone());
                }
            } else {
                neighbors_by_id
                    .entry(link.source_node_id.as_str())
                    .or_default()
                    .insert(link.target_title.clone());
            }
        }

        let mut hits = Vec::new();
        for node in &snapshot.nodes {
            let mut score: i64 = 0;
            let title_lower = node.title.to_lowercase();
            let folder_lower = node.folder_path.to_lowercase();
            let md_lower = node.content_md.to_lowercase();

            if tokens.is_empty() {
                score = 1;
            } else {
                let mut all_matched = true;
                for tok in &tokens {
                    if let Some(tag_q) = tok.strip_prefix("tag:").or_else(|| tok.strip_prefix('#')) {
                        let clean = tag_q.trim_start_matches('#');
                        if node
                            .tags
                            .iter()
                            .any(|t| t == clean || t.starts_with(&format!("{}/", clean)))
                        {
                            score += 25;
                        } else {
                            all_matched = false;
                            break;
                        }
                    } else if let Some(path_q) = tok.strip_prefix("path:") {
                        if folder_lower.contains(path_q) {
                            score += 20;
                        } else {
                            all_matched = false;
                            break;
                        }
                    } else if let Some(file_q) = tok.strip_prefix("file:") {
                        if title_lower.contains(file_q) {
                            score += 30;
                        } else {
                            all_matched = false;
                            break;
                        }
                    } else {
                        let mut tok_score = 0;
                        if title_lower == *tok {
                            tok_score += 50;
                        } else if title_lower.contains(tok) {
                            tok_score += 30;
                        }
                        if node.tags.iter().any(|t| t.contains(tok)) {
                            tok_score += 20;
                        }
                        if folder_lower.contains(tok) {
                            tok_score += 12;
                        }
                        if md_lower.contains(tok) {
                            tok_score += 10;
                        }
                        if tok_score == 0 {
                            all_matched = false;
                            break;
                        }
                        score += tok_score;
                    }
                }
                if !all_matched {
                    score = 0;
                }
            }

            if score > 0 {
                let mut neighbor_titles: Vec<String> = neighbors_by_id
                    .get(node.id.as_str())
                    .map(|set| set.iter().cloned().collect())
                    .unwrap_or_default();
                neighbor_titles.sort();
                let needle = tokens
                    .iter()
                    .find(|t| !t.contains(':') && !t.starts_with('#'))
                    .map(|s| s.as_str())
                    .unwrap_or(q);
                hits.push(BrainSearchHit {
                    node_id: node.id.clone(),
                    title: node.title.clone(),
                    folder_path: node.folder_path.clone(),
                    tags: node.tags.clone(),
                    snippet: make_context_snippet(&node.content_md, needle),
                    neighbor_titles,
                    score,
                    updated_at: node.updated_at.clone(),
                });
            }
        }

        hits.sort_by(|a, b| {
            b.score
                .cmp(&a.score)
                .then_with(|| b.updated_at.cmp(&a.updated_at))
        });
        hits.truncate(limit.max(1));
        Ok(hits)
    }

    pub fn batch_populate_brain(
        &self,
        brain_id: &str,
        nodes_input: &[BatchNodeInput],
        links_input: &[BatchLinkInput],
    ) -> Result<BatchPopulateResult, String> {
        let _ = self.get_second_brain(brain_id)?;
        let mut nodes_created = 0usize;
        let mut nodes_updated = 0usize;

        for item in nodes_input {
            let clean_title = item.title.trim();
            if clean_title.is_empty() {
                continue;
            }
            if let Ok(existing) = self.resolve_node_in_brain(brain_id, clean_title) {
                let color_patch = match &item.color {
                    Some(c) => Patch::Value(c.clone()),
                    None => Patch::Missing,
                };
                self.update_brain_node_internal(
                    &existing.id,
                    Some(brain_id),
                    BrainNodePatch {
                        folder_path: item.folder_path.clone(),
                        content_md: item.content_md.clone(),
                        tags: item.tags.clone(),
                        color: color_patch,
                        mark_agent_activity: true,
                        ..Default::default()
                    },
                )?;
                nodes_updated += 1;
            } else {
                self.create_brain_node_internal(
                    brain_id,
                    clean_title,
                    item.folder_path.as_deref().unwrap_or(""),
                    item.content_md.as_deref().unwrap_or(""),
                    item.tags.as_deref(),
                    item.color.as_deref(),
                    None,
                    None,
                    "agent",
                )?;
                nodes_created += 1;
            }
        }

        let mut links_connected = 0usize;
        for link in links_input {
            let Ok(src) = self.resolve_node_in_brain(brain_id, &link.source_title) else {
                continue;
            };
            let Ok(dst) = self.resolve_node_in_brain(brain_id, &link.target_title) else {
                continue;
            };
            if src.id == dst.id {
                continue;
            }
            let _ = self.connect_brain_nodes_internal(
                brain_id,
                &src.id,
                &dst.id,
                link.label.as_deref(),
                "agent",
            )?;
            links_connected += 1;
        }

        let now = now_iso();
        {
            let conn = self.lock_connection()?;
            recompute_brain_graph(&conn, brain_id)?;
            conn.execute(
                "UPDATE second_brains SET updated_at = ?1, last_agent_activity_at = ?1 WHERE id = ?2",
                params![now, brain_id],
            )
            .map_err(|e| e.to_string())?;
        }

        let updated_brain = self.get_second_brain(brain_id)?;
        Ok(BatchPopulateResult {
            brain_id: brain_id.to_string(),
            nodes_created,
            nodes_updated,
            links_connected,
            total_nodes: updated_brain.node_count,
            total_links: updated_brain.link_count,
            total_tags: updated_brain.tag_count,
        })
    }

    // --- MCP Server Config Persistence ---

    pub fn brain_mod_enabled(&self) -> Result<bool, String> {
        self.lock_connection()?.query_row("SELECT enabled FROM second_brain_mod WHERE id=1", [], |row| row.get(0)).map_err(|e| e.to_string())
    }

    pub fn save_brain_mod_enabled(&self, enabled: bool) -> Result<(), String> {
        self.lock_connection()?.execute("UPDATE second_brain_mod SET enabled=?1 WHERE id=1", [enabled]).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_mcp_config(&self) -> Result<McpConfigRow, String> {
        let conn = self.lock_connection()?;
        conn.query_row(
            "SELECT enabled, port, explicit_port, total_requests, last_request_at, last_client_name
             FROM mcp_server_config WHERE id = 1",
            [],
            |row| {
                let enabled_int: i64 = row.get(0)?;
                let port_int: i64 = row.get(1)?;
                let explicit_int: i64 = row.get(2)?;
                let total_int: i64 = row.get(3)?;
                Ok(McpConfigRow {
                    enabled: enabled_int != 0,
                    port: u16::try_from(port_int).unwrap_or(38475),
                    explicit_port: explicit_int != 0,
                    total_requests: u64::try_from(total_int.max(0)).unwrap_or(0),
                    last_request_at: row.get(4)?,
                    last_client_name: row.get(5)?,
                })
            },
        )
        .map_err(|e| format!("Failed reading mcp_server_config: {}", e))
    }

    pub fn set_mcp_enabled_db(&self, enabled: bool) -> Result<(), String> {
        let conn = self.lock_connection()?;
        conn.execute(
            "UPDATE mcp_server_config SET enabled = ?1, updated_at = ?2 WHERE id = 1",
            params![if enabled { 1 } else { 0 }, now_iso()],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn set_mcp_port_db(&self, port: u16, explicit: bool) -> Result<(), String> {
        let conn = self.lock_connection()?;
        conn.execute(
            "UPDATE mcp_server_config SET port = ?1, explicit_port = ?2, updated_at = ?3 WHERE id = 1",
            params![i64::from(port), if explicit { 1 } else { 0 }, now_iso()],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn record_mcp_request(&self, client_name: Option<&str>) -> Result<(), String> {
        let now = now_iso();
        let conn = self.lock_connection()?;
        if let Some(name) = client_name.map(|s| s.trim()).filter(|s| !s.is_empty()) {
            conn.execute(
                "UPDATE mcp_server_config SET total_requests = total_requests + 1, last_request_at = ?1, last_client_name = ?2, updated_at = ?1 WHERE id = 1",
                params![now, name],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "UPDATE mcp_server_config SET total_requests = total_requests + 1, last_request_at = ?1, updated_at = ?1 WHERE id = 1",
                params![now],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}

fn strip_target_wikilink(md: &str, target_title: &str) -> String {
    let target_trim = target_title.trim();
    if target_trim.is_empty() {
        return md.to_string();
    }
    let mut out = String::with_capacity(md.len());
    let chars: Vec<char> = md.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        if i + 3 < chars.len()
            && chars[i] == '['
            && chars[i + 1] == '['
            && !(i > 0 && chars[i - 1] == '!')
        {
            let mut j = i + 2;
            let mut close = None;
            while j + 1 < chars.len() && chars[j] != '\n' {
                if chars[j] == ']' && chars[j + 1] == ']' {
                    close = Some(j);
                    break;
                }
                j += 1;
            }
            if let Some(end_idx) = close {
                let inner: String = chars[i + 2..end_idx].iter().collect();
                let (left, alias_opt) = match inner.split_once('|') {
                    Some((l, r)) => (l, Some(r.trim())),
                    None => (inner.as_str(), None),
                };
                let base_title = left.split('#').next().unwrap_or(left).trim();
                if base_title.eq_ignore_ascii_case(target_trim) {
                    let replacement = alias_opt.filter(|a| !a.is_empty()).unwrap_or(base_title);
                    out.push_str(replacement);
                    i = end_idx + 2;
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }

    out
}

// --- Vault Mirror & ZIP Export (`<vault_dir>/_second_brains/<sanitized_brain_name>/...`) ---

fn yaml_escape(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', " ")
        .replace('\r', "")
}

pub fn format_brain_node_markdown(brain_name: &str, node: &BrainNode) -> String {
    let tags_yaml = if node.tags.is_empty() {
        "[]".to_string()
    } else {
        let items: Vec<String> = node
            .tags
            .iter()
            .map(|t| format!("\"{}\"", yaml_escape(t)))
            .collect();
        format!("[{}]", items.join(", "))
    };

    format!(
        "---\nid: \"{}\"\ntitle: \"{}\"\nbrain: \"{}\"\nfolder: \"{}\"\ntags: {}\ncreated_by: \"{}\"\ncreated_at: \"{}\"\nupdated_at: \"{}\"\n---\n\n{}\n",
        yaml_escape(&node.id),
        yaml_escape(&node.title),
        yaml_escape(brain_name),
        yaml_escape(&node.folder_path),
        tags_yaml,
        yaml_escape(&node.created_by),
        yaml_escape(&node.created_at),
        yaml_escape(&node.updated_at),
        node.content_md.trim_end()
    )
}

fn brain_folder_names(brains: &[SecondBrain]) -> BTreeMap<String, String> {
    let mut used = HashSet::new();
    let mut map = BTreeMap::new();
    for b in brains {
        let base = sanitize_segment(&b.name, "Second-Brain");
        let dir_name = if used.insert(base.to_lowercase()) {
            base
        } else {
            let short: String = b.id.chars().filter(|c| c.is_ascii_alphanumeric()).take(8).collect();
            let disambiguated = format!("{}-{}", base, short);
            used.insert(disambiguated.to_lowercase());
            disambiguated
        };
        map.insert(b.id.clone(), dir_name);
    }
    map
}

fn write_single_brain_tree(
    brain_root: &Path,
    brain: &SecondBrain,
    nodes: &[BrainNode],
) -> Result<(), String> {
    if brain_root.exists() {
        let _ = fs::remove_dir_all(brain_root);
    }
    fs::create_dir_all(brain_root)
        .map_err(|e| format!("Failed creating brain vault directory: {}", e))?;

    let mut used_paths = HashSet::new();
    for node in nodes {
        let mut dir = brain_root.to_path_buf();
        if !node.folder_path.trim().is_empty() {
            for seg in node.folder_path.split('/') {
                let clean = sanitize_segment(seg, "Folder");
                dir = dir.join(clean);
            }
        }
        fs::create_dir_all(&dir)
            .map_err(|e| format!("Failed creating brain subfolder: {}", e))?;

        let base_title = sanitize_segment(&node.title, "Untitled");
        let candidate_rel = format!(
            "{}/{}",
            node.folder_path.to_lowercase(),
            base_title.to_lowercase()
        );
        let filename = if used_paths.insert(candidate_rel) {
            format!("{}.md", base_title)
        } else {
            let short: String = node
                .id
                .chars()
                .filter(|c| c.is_ascii_alphanumeric())
                .take(8)
                .collect();
            format!("{}-{}.md", base_title, short)
        };

        let target = dir.join(filename);
        let formatted = format_brain_node_markdown(&brain.name, node);
        fs::write(&target, formatted)
            .map_err(|e| format!("Failed writing mirrored brain note: {}", e))?;
    }

    Ok(())
}

pub fn sync_all_second_brains_vault(db: &Database, vault_dir: &Path) -> Result<(), String> {
    let root = vault_dir.join("_second_brains");
    let brains = db.list_second_brains()?;
    if brains.is_empty() {
        if root.exists() {
            let _ = fs::remove_dir_all(&root);
        }
        return Ok(());
    }

    if root.exists() {
        let _ = fs::remove_dir_all(&root);
    }
    fs::create_dir_all(&root)
        .map_err(|e| format!("Failed creating _second_brains directory: {}", e))?;

    let dir_names = brain_folder_names(&brains);
    for brain in &brains {
        let snapshot = db.get_second_brain_snapshot(&brain.id)?;
        if let Some(dir_name) = dir_names.get(&brain.id) {
            write_single_brain_tree(&root.join(dir_name), &snapshot.brain, &snapshot.nodes)?;
        }
    }
    Ok(())
}

pub fn sync_brain_vault(db: &Database, vault_dir: &Path, brain_id: &str) -> Result<(), String> {
    let brains = db.list_second_brains()?;
    let dir_names = brain_folder_names(&brains);
    let Some(dir_name) = dir_names.get(brain_id) else {
        return sync_all_second_brains_vault(db, vault_dir);
    };
    let root = vault_dir.join("_second_brains");
    fs::create_dir_all(&root)
        .map_err(|e| format!("Failed creating _second_brains directory: {}", e))?;
    let snapshot = db.get_second_brain_snapshot(brain_id)?;
    write_single_brain_tree(&root.join(dir_name), &snapshot.brain, &snapshot.nodes)
}

fn extract_brain_media_filenames(text: &str, out: &mut HashSet<String>) {
    for marker in [
        "folio-media.localhost/",
        "folio-media://localhost/",
        "folio-media://",
    ] {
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
            let candidate = rest[..end].trim_start_matches('/');
            if !candidate.is_empty() && !candidate.contains("..") && !candidate.contains('/') {
                out.insert(candidate.to_string());
            }
            idx = start + end;
        }
    }
}

pub fn export_second_brain_to_zip(
    db: &Database,
    brain_id: &str,
    media_dir: &Path,
    dest_path: &Path,
) -> Result<String, String> {
    let snapshot = db.get_second_brain_snapshot(brain_id)?;
    if let Some(parent) = dest_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create export directory: {}", e))?;
        }
    }

    let file = File::create(dest_path)
        .map_err(|e| format!("Failed to create Second Brain ZIP: {}", e))?;
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let mut referenced_media = HashSet::new();
    let mut used_entries = HashSet::new();

    for node in &snapshot.nodes {
        let folder_prefix = if node.folder_path.trim().is_empty() {
            String::new()
        } else {
            let parts: Vec<String> = node
                .folder_path
                .split('/')
                .map(|seg| sanitize_segment(seg, "Folder"))
                .collect();
            format!("{}/", parts.join("/"))
        };
        let base_title = sanitize_segment(&node.title, "Untitled");
        let base_entry = format!("{}{}.md", folder_prefix, base_title);
        let entry_name = if used_entries.insert(base_entry.to_lowercase()) {
            base_entry
        } else {
            let short: String = node
                .id
                .chars()
                .filter(|c| c.is_ascii_alphanumeric())
                .take(8)
                .collect();
            format!("{}{}-{}.md", folder_prefix, base_title, short)
        };

        let md = format_brain_node_markdown(&snapshot.brain.name, node);
        zip.start_file(&entry_name, options)
            .map_err(|e| format!("Failed adding brain note to zip: {}", e))?;
        zip.write_all(md.as_bytes())
            .map_err(|e| format!("Failed writing brain note to zip: {}", e))?;

        extract_brain_media_filenames(&node.content_md, &mut referenced_media);
        for att in &node.attachments {
            extract_brain_media_filenames(att, &mut referenced_media);
        }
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

    let manifest_json = serde_json::to_string_pretty(&snapshot)
        .map_err(|e| format!("Failed serializing brain snapshot manifest: {}", e))?;
    zip.start_file("_second_brain_snapshot.json", options)
        .map_err(|e| format!("Failed adding snapshot manifest to zip: {}", e))?;
    zip.write_all(manifest_json.as_bytes())
        .map_err(|e| format!("Failed writing snapshot manifest to zip: {}", e))?;

    zip.finish()
        .map_err(|e| format!("Failed finalizing Second Brain zip: {}", e))?;
    Ok(dest_path.to_string_lossy().into_owned())
}

// --- Tauri Commands (matching src/second-brain/api.ts) ---

#[tauri::command]
pub fn list_second_brains(ctx: State<'_, AppContext>) -> Result<Vec<SecondBrain>, String> {
    ctx.db.list_second_brains()
}

#[tauri::command]
pub fn create_second_brain(
    app: tauri::AppHandle,
    ctx: State<'_, AppContext>,
    name: String,
    description: Option<String>,
    accent_color: Option<String>,
    ai_access_enabled: Option<bool>,
) -> Result<SecondBrain, String> {
    let created = ctx.db.create_second_brain(
        &name,
        description.as_deref().unwrap_or(""),
        accent_color.as_deref().unwrap_or("#e6c894"),
        ai_access_enabled.unwrap_or(true),
    )?;
    let _ = sync_brain_vault(&ctx.db, &ctx.vault_dir, &created.id);
    emit_brain_changed(Some(&app), &created.id, "user", "create_brain");
    Ok(created)
}

#[tauri::command]
pub fn update_second_brain(
    app: tauri::AppHandle,
    ctx: State<'_, AppContext>,
    id: String,
    name: Option<String>,
    description: Option<String>,
    accent_color: Option<String>,
) -> Result<SecondBrain, String> {
    let updated = ctx.db.update_second_brain(
        &id,
        name.as_deref(),
        description.as_deref(),
        accent_color.as_deref(),
    )?;
    let _ = sync_all_second_brains_vault(&ctx.db, &ctx.vault_dir);
    emit_brain_changed(Some(&app), &updated.id, "user", "update_brain");
    Ok(updated)
}

#[tauri::command]
pub fn set_second_brain_ai_access(
    app: tauri::AppHandle,
    ctx: State<'_, AppContext>,
    brain_id: String,
    enabled: bool,
) -> Result<SecondBrain, String> {
    let updated = ctx.db.set_second_brain_ai_access(&brain_id, enabled)?;
    emit_brain_changed(Some(&app), &brain_id, "user", "set_ai_access");
    Ok(updated)
}

#[tauri::command]
pub fn delete_second_brain(
    app: tauri::AppHandle,
    ctx: State<'_, AppContext>,
    brain_id: String,
) -> Result<(), String> {
    ctx.db.delete_second_brain(&brain_id)?;
    let _ = sync_all_second_brains_vault(&ctx.db, &ctx.vault_dir);
    emit_brain_changed(Some(&app), &brain_id, "user", "delete_brain");
    Ok(())
}

#[tauri::command]
pub fn get_second_brain_snapshot(
    ctx: State<'_, AppContext>,
    brain_id: String,
) -> Result<SecondBrainSnapshot, String> {
    ctx.db.get_second_brain_snapshot(&brain_id)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn create_brain_node(
    app: tauri::AppHandle,
    ctx: State<'_, AppContext>,
    brain_id: String,
    title: String,
    folder_path: Option<String>,
    content_md: Option<String>,
    tags: Option<Vec<String>>,
    color: Option<String>,
    pinned_x: Option<f64>,
    pinned_y: Option<f64>,
) -> Result<BrainNode, String> {
    let node = ctx.db.create_brain_node_internal(
        &brain_id,
        &title,
        folder_path.as_deref().unwrap_or(""),
        content_md.as_deref().unwrap_or(""),
        tags.as_deref(),
        color.as_deref(),
        pinned_x,
        pinned_y,
        "user",
    )?;
    let _ = sync_brain_vault(&ctx.db, &ctx.vault_dir, &brain_id);
    emit_brain_changed(Some(&app), &brain_id, "user", "create_node");
    Ok(node)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn update_brain_node(
    app: tauri::AppHandle,
    ctx: State<'_, AppContext>,
    id: String,
    title: Option<String>,
    folder_path: Option<String>,
    content_md: Option<String>,
    tags: Option<Vec<String>>,
    color: Option<String>,
    is_pinned: Option<bool>,
    pinned_x: Option<f64>,
    pinned_y: Option<f64>,
) -> Result<BrainNode, String> {
    let color_patch = match color {
        Some(ref c) if c.trim().is_empty() || c.eq_ignore_ascii_case("none") || c.eq_ignore_ascii_case("null") => {
            Patch::Null
        }
        Some(c) => Patch::Value(c),
        None => Patch::Missing,
    };
    let px_patch = if is_pinned == Some(false) {
        Patch::Null
    } else {
        pinned_x.map_or(Patch::Missing, Patch::Value)
    };
    let py_patch = if is_pinned == Some(false) {
        Patch::Null
    } else {
        pinned_y.map_or(Patch::Missing, Patch::Value)
    };

    let updated = ctx.db.update_brain_node_internal(
        &id,
        None,
        BrainNodePatch {
            title,
            folder_path,
            content_md,
            append_md: None,
            tags,
            color: color_patch,
            is_pinned,
            pinned_x: px_patch,
            pinned_y: py_patch,
            mark_agent_activity: false,
        },
    )?;
    let _ = sync_brain_vault(&ctx.db, &ctx.vault_dir, &updated.brain_id);
    emit_brain_changed(Some(&app), &updated.brain_id, "user", "update_node");
    Ok(updated)
}

#[tauri::command]
pub fn delete_brain_node(
    app: tauri::AppHandle,
    ctx: State<'_, AppContext>,
    node_id: String,
) -> Result<(), String> {
    let brain_id = ctx.db.delete_brain_node_internal(&node_id, None, false)?;
    let _ = sync_brain_vault(&ctx.db, &ctx.vault_dir, &brain_id);
    emit_brain_changed(Some(&app), &brain_id, "user", "delete_node");
    Ok(())
}

#[tauri::command]
pub fn connect_brain_nodes(
    app: tauri::AppHandle,
    ctx: State<'_, AppContext>,
    brain_id: String,
    source_node_id: String,
    target_node_id: String,
    label: Option<String>,
) -> Result<BrainLink, String> {
    let link = ctx.db.connect_brain_nodes_internal(
        &brain_id,
        &source_node_id,
        &target_node_id,
        label.as_deref(),
        "manual",
    )?;
    let _ = sync_brain_vault(&ctx.db, &ctx.vault_dir, &brain_id);
    emit_brain_changed(Some(&app), &brain_id, "user", "connect_nodes");
    Ok(link)
}

#[tauri::command]
pub fn disconnect_brain_nodes(
    app: tauri::AppHandle,
    ctx: State<'_, AppContext>,
    brain_id: String,
    source_node_id: String,
    target_node_id_or_title: String,
) -> Result<(), String> {
    ctx.db.disconnect_brain_nodes_internal(
        &brain_id,
        &source_node_id,
        &target_node_id_or_title,
        false,
    )?;
    let _ = sync_brain_vault(&ctx.db, &ctx.vault_dir, &brain_id);
    emit_brain_changed(Some(&app), &brain_id, "user", "disconnect_nodes");
    Ok(())
}

#[tauri::command]
pub fn save_brain_graph_settings(
    ctx: State<'_, AppContext>,
    brain_id: String,
    settings_json: String,
) -> Result<ObsidianGraphSettings, String> {
    ctx.db.save_brain_graph_settings(&brain_id, &settings_json)
}

#[tauri::command]
pub fn export_second_brain_zip(
    ctx: State<'_, AppContext>,
    brain_id: String,
    dest_path: String,
) -> Result<String, String> {
    export_second_brain_to_zip(&ctx.db, &brain_id, &ctx.media_dir, &PathBuf::from(dest_path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::ZipArchive;

    #[test]
    fn parses_wikilinks_tags_and_attachments_ignoring_code_blocks() {
        let md = r#"---
title: "Systems MOC"
---
Overview of [[Feedback Loops]] and [[Cybernetics|Control Theory]] plus [[Feedback Loops#Delay]].

```rust
let ignored = "[[Fake Code Link]] #fake_code_tag";
```

Inline `[[Inline Ignored]] #inline_tag` should be skipped, while #moc and #systems/dynamics are kept!
Link with anchor [docs](https://example.com/page#not-a-tag) and image ![diagram](http://folio-media.localhost/abc.png).
"#;

        let links = parse_wiki_links(md);
        assert_eq!(links, vec!["Feedback Loops", "Cybernetics"]);

        let tags = parse_inline_tags(md);
        assert_eq!(tags, vec!["moc", "systems/dynamics"]);

        let attachments = parse_attachments(md);
        assert_eq!(attachments, vec!["http://folio-media.localhost/abc.png"]);
    }

    #[test]
    fn phantom_wikilinks_resolve_automatically_when_target_node_is_created() {
        let db = Database::open_in_memory().unwrap();
        let brain = db
            .create_second_brain("Systems Lab", "Complex systems research", "#e6c894", true)
            .unwrap();

        let moc = db
            .create_brain_node_internal(
                &brain.id,
                "Systems MOC",
                "MOCs",
                "Core concepts: [[Emergence]] and [[Feedback Loops|Loops]]. #moc",
                None,
                None,
                None,
                None,
                "user",
            )
            .unwrap();

        let snap1 = db.get_second_brain_snapshot(&brain.id).unwrap();
        assert_eq!(snap1.brain.node_count, 1);
        assert_eq!(snap1.brain.link_count, 2);
        assert_eq!(snap1.brain.tag_count, 1);
        assert!(snap1.links.iter().all(|l| l.target_node_id.is_none()));

        // Now create "Emergence" -> phantom link resolves automatically!
        let emergence = db
            .create_brain_node_internal(
                &brain.id,
                "Emergence",
                "Concepts",
                "Higher-order behavior arising from local rules. #concept",
                None,
                None,
                None,
                None,
                "agent",
            )
            .unwrap();

        let snap2 = db.get_second_brain_snapshot(&brain.id).unwrap();
        assert_eq!(snap2.brain.node_count, 2);
        assert_eq!(snap2.brain.link_count, 2);
        assert_eq!(snap2.brain.tag_count, 2);

        let emergence_link = snap2
            .links
            .iter()
            .find(|l| l.target_title == "Emergence")
            .expect("Emergence link exists");
        assert_eq!(emergence_link.source_node_id, moc.id);
        assert_eq!(
            emergence_link.target_node_id.as_deref(),
            Some(emergence.id.as_str())
        );

        let unresolved = snap2
            .links
            .iter()
            .find(|l| l.target_title == "Feedback Loops")
            .expect("Unresolved link still tracked");
        assert!(unresolved.target_node_id.is_none());

        // Read bundle returns incoming backlink on Emergence!
        let bundle = db.read_node_bundle(&brain.id, "Emergence").unwrap();
        assert_eq!(bundle.incoming_backlinks.len(), 1);
        assert_eq!(bundle.incoming_backlinks[0].source_title, "Systems MOC");
    }

    #[test]
    fn isolates_brains_and_never_touches_regular_spaces_or_notes() {
        let db = Database::open_in_memory().unwrap();
        let regular_spaces_before = db.list_spaces().unwrap();
        let regular_notes_before = db.list_all_notes().unwrap();

        let brain_a = db
            .create_second_brain("Brain A", "Alpha", "#e6c894", true)
            .unwrap();
        let brain_b = db
            .create_second_brain("Brain B", "Beta", "#7aa2f7", false)
            .unwrap();
        assert!(!brain_b.ai_access_enabled);

        let node_a = db
            .create_brain_node_internal(
                &brain_a.id,
                "Shared Name",
                "Research",
                "Links to [[Only In B]]",
                Some(&["alpha".to_string()]),
                None,
                None,
                None,
                "agent",
            )
            .unwrap();

        let _node_b = db
            .create_brain_node_internal(
                &brain_b.id,
                "Only In B",
                "Private",
                "Secret content in Brain B",
                Some(&["beta".to_string()]),
                None,
                None,
                None,
                "user",
            )
            .unwrap();

        // Brain A's [[Only In B]] MUST remain unresolved because "Only In B" lives in Brain B!
        let snap_a = db.get_second_brain_snapshot(&brain_a.id).unwrap();
        assert_eq!(snap_a.nodes.len(), 1);
        assert_eq!(snap_a.links.len(), 1);
        assert!(snap_a.links[0].target_node_id.is_none());

        // Cross-brain node resolution or mutation MUST fail!
        assert!(db.resolve_node_in_brain(&brain_a.id, "Only In B").is_err());
        assert!(db
            .delete_brain_node_internal(&node_a.id, Some(&brain_b.id), true)
            .is_err());

        // Regular FolioNotes spaces & notes are completely untouched!
        assert_eq!(db.list_spaces().unwrap().len(), regular_spaces_before.len());
        assert_eq!(
            db.list_all_notes().unwrap().len(),
            regular_notes_before.len()
        );
    }

    #[test]
    fn mirrors_vault_markdown_and_exports_zip_with_referenced_media() {
        let temp = tempfile::tempdir().unwrap();
        let vault_dir = temp.path().join("vault");
        let media_dir = temp.path().join("media");
        fs::create_dir_all(&media_dir).unwrap();
        fs::write(media_dir.join("chart-1.png"), b"PNGDATA").unwrap();

        let db = Database::open_in_memory().unwrap();
        let brain = db
            .create_second_brain("Neuro Architecture", "", "#8bd5ca", true)
            .unwrap();
        db.create_brain_node_internal(
            &brain.id,
            "Cortical Columns",
            "Neuroscience/Cortex",
            "Diagram:\n![column](http://folio-media.localhost/chart-1.png)\n#cortex",
            None,
            None,
            None,
            None,
            "agent",
        )
        .unwrap();

        sync_brain_vault(&db, &vault_dir, &brain.id).unwrap();
        let mirrored = vault_dir
            .join("_second_brains")
            .join("Neuro Architecture")
            .join("Neuroscience")
            .join("Cortex")
            .join("Cortical Columns.md");
        assert!(mirrored.exists());

        let zip_path = temp.path().join("export.zip");
        export_second_brain_to_zip(&db, &brain.id, &media_dir, &zip_path).unwrap();

        let mut archive = ZipArchive::new(File::open(&zip_path).unwrap()).unwrap();
        assert!(archive
            .by_name("Neuroscience/Cortex/Cortical Columns.md")
            .is_ok());
        assert!(archive.by_name("media/chart-1.png").is_ok());
        assert!(archive.by_name("_second_brain_snapshot.json").is_ok());
    }
}
