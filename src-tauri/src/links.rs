use serde::{Deserialize, Serialize};
use std::io::Read;
use std::time::Duration;
use url::Url;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LinkMetadata {
    pub url: String,
    pub title: String,
    pub description: String,
    pub site_name: String,
    pub favicon_url: Option<String>,
    pub image_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LinkPreview {
    pub url: String,
    pub title: String,
    pub description: String,
    pub site_name: String,
    pub favicon_url: Option<String>,
    pub blocks_iframe: bool,
    pub reader_paragraphs: Vec<String>,
}

fn parse_http_url(raw: &str) -> Result<Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("URL cannot be empty".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|e| format!("Invalid URL: {}", e))?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed),
        other => Err(format!("Unsupported URL scheme: {}", other)),
    }
}

fn fallback_host(url: &Url) -> String {
    url.host_str()
        .map(|h| h.trim_start_matches("www.").to_string())
        .filter(|h| !h.is_empty())
        .unwrap_or_else(|| url.as_str().to_string())
}

fn fallback_metadata(url: &Url) -> LinkMetadata {
    let host = fallback_host(url);
    let favicon_url = url.join("/favicon.ico").ok().map(|u| u.to_string());
    LinkMetadata {
        url: url.to_string(),
        title: host.clone(),
        description: String::new(),
        site_name: host,
        favicon_url,
        image_url: None,
    }
}

fn decode_html_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '&' {
            let mut entity = String::new();
            let mut closed = false;
            while let Some(&nc) = chars.peek() {
                if nc == ';' {
                    chars.next();
                    closed = true;
                    break;
                }
                if entity.len() > 10 || nc.is_whitespace() || nc == '&' {
                    break;
                }
                entity.push(nc);
                chars.next();
            }
            if closed {
                match entity.as_str() {
                    "amp" => out.push('&'),
                    "lt" => out.push('<'),
                    "gt" => out.push('>'),
                    "quot" => out.push('"'),
                    "apos" | "#39" | "#x27" => out.push('\''),
                    "nbsp" => out.push(' '),
                    "mdash" => out.push('—'),
                    "ndash" => out.push('–'),
                    "hellip" => out.push('…'),
                    "rsquo" => out.push('’'),
                    "lsquo" => out.push('‘'),
                    "rdquo" => out.push('”'),
                    "ldquo" => out.push('“'),
                    s if s.starts_with("#x") || s.starts_with("#X") => {
                        if let Ok(code) = u32::from_str_radix(&s[2..], 16) {
                            if let Some(ch) = char::from_u32(code) {
                                out.push(ch);
                            }
                        }
                    }
                    s if s.starts_with('#') => {
                        if let Ok(code) = s[1..].parse::<u32>() {
                            if let Some(ch) = char::from_u32(code) {
                                out.push(ch);
                            }
                        }
                    }
                    _ => {
                        out.push('&');
                        out.push_str(&entity);
                        out.push(';');
                    }
                }
            } else {
                out.push('&');
                out.push_str(&entity);
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn collapse_whitespace(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn extract_attr(tag: &str, attr_name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let needle = attr_name.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let mut idx = 0;

    while let Some(pos) = lower[idx..].find(&needle) {
        let start = idx + pos;
        let before_ok = start == 0
            || bytes[start - 1].is_ascii_whitespace()
            || bytes[start - 1] == b'<';
        let after = start + needle.len();
        if before_ok && after < bytes.len() {
            let rest = &tag[after..];
            let trimmed = rest.trim_start();
            if let Some(after_eq) = trimmed.strip_prefix('=') {
                let val_start = after_eq.trim_start();
                if let Some(stripped) = val_start.strip_prefix('"') {
                    if let Some(end) = stripped.find('"') {
                        return Some(decode_html_entities(&stripped[..end]).trim().to_string());
                    }
                } else if let Some(stripped) = val_start.strip_prefix('\'') {
                    if let Some(end) = stripped.find('\'') {
                        return Some(decode_html_entities(&stripped[..end]).trim().to_string());
                    }
                } else {
                    let end = val_start
                        .find(|c: char| c.is_whitespace() || c == '>' || c == '/')
                        .unwrap_or(val_start.len());
                    return Some(decode_html_entities(&val_start[..end]).trim().to_string());
                }
            }
        }
        idx = after;
    }
    None
}

fn extract_tag_inner_text(html: &str, tag_name: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let open_prefix = format!("<{}", tag_name);
    let close_tag = format!("</{}>", tag_name);
    let start = lower.find(&open_prefix)?;
    let open_end = lower[start..].find('>')? + start + 1;
    let end = lower[open_end..].find(&close_tag)? + open_end;
    let raw = &html[open_end..end];
    let text = collapse_whitespace(&decode_html_entities(&strip_html_tags(raw)));
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

fn strip_html_tags(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    for ch in html.chars() {
        match ch {
            '<' => {
                in_tag = true;
                out.push(' ');
            }
            '>' => {
                in_tag = false;
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out
}

fn remove_block_tags(html: &str, tag_name: &str) -> String {
    let mut result = html.to_string();
    let open_pat = format!("<{}", tag_name);
    let close_pat = format!("</{}>", tag_name);

    loop {
        let lower = result.to_ascii_lowercase();
        let Some(start) = lower.find(&open_pat) else {
            break;
        };
        let end = match lower[start..].find(&close_pat) {
            Some(rel_end) => start + rel_end + close_pat.len(),
            None => match lower[start..].find('>') {
                Some(rel_gt) => start + rel_gt + 1,
                None => break,
            },
        };
        result.replace_range(start..end, " ");
    }
    result
}

fn extract_meta_and_links(html: &str, base_url: &Url) -> LinkMetadata {
    let mut og_title: Option<String> = None;
    let mut twitter_title: Option<String> = None;
    let mut og_desc: Option<String> = None;
    let mut meta_desc: Option<String> = None;
    let mut og_site: Option<String> = None;
    let mut og_image: Option<String> = None;
    let mut favicon: Option<String> = None;

    let mut idx = 0;
    while let Some(rel_lt) = html[idx..].find('<') {
        let start = idx + rel_lt;
        let Some(rel_gt) = html[start..].find('>') else {
            break;
        };
        let end = start + rel_gt + 1;
        let tag = &html[start..end];
        let lower_tag = tag.to_ascii_lowercase();

        if lower_tag.starts_with("<meta ") || lower_tag.starts_with("<meta\t") || lower_tag.starts_with("<meta\n") {
            let prop = extract_attr(tag, "property").map(|s| s.to_ascii_lowercase());
            let name = extract_attr(tag, "name").map(|s| s.to_ascii_lowercase());
            let content = extract_attr(tag, "content").filter(|s| !s.is_empty());

            if let Some(val) = content {
                match prop.as_deref().or(name.as_deref()) {
                    Some("og:title") if og_title.is_none() => og_title = Some(val),
                    Some("twitter:title") if twitter_title.is_none() => twitter_title = Some(val),
                    Some("og:description") if og_desc.is_none() => og_desc = Some(val),
                    Some("description") if meta_desc.is_none() => meta_desc = Some(val),
                    Some("og:site_name") if og_site.is_none() => og_site = Some(val),
                    Some("og:image") if og_image.is_none() => {
                        og_image = base_url.join(&val).ok().map(|u| u.to_string());
                    }
                    _ => {}
                }
            }
        } else if lower_tag.starts_with("<link ") || lower_tag.starts_with("<link\t") || lower_tag.starts_with("<link\n") {
            if favicon.is_none() {
                if let Some(rel) = extract_attr(tag, "rel") {
                    let rel_lower = rel.to_ascii_lowercase();
                    if rel_lower.contains("icon") {
                        if let Some(href) = extract_attr(tag, "href").filter(|s| !s.is_empty()) {
                            favicon = base_url.join(&href).ok().map(|u| u.to_string());
                        }
                    }
                }
            }
        }

        idx = end;
    }

    let html_title = extract_tag_inner_text(html, "title");
    let host = fallback_host(base_url);
    let title = og_title
        .or(twitter_title)
        .or(html_title)
        .unwrap_or_else(|| host.clone());
    let description = og_desc.or(meta_desc).unwrap_or_default();
    let site_name = og_site.unwrap_or(host);
    let favicon_url = favicon.or_else(|| base_url.join("/favicon.ico").ok().map(|u| u.to_string()));

    LinkMetadata {
        url: base_url.to_string(),
        title,
        description,
        site_name,
        favicon_url,
        image_url: og_image,
    }
}

fn extract_reader_paragraphs(html: &str) -> Vec<String> {
    let mut cleaned = html.to_string();
    for tag in ["script", "style", "noscript", "svg", "nav", "footer", "aside"] {
        cleaned = remove_block_tags(&cleaned, tag);
    }

    let lower = cleaned.to_ascii_lowercase();
    let scope: &str = if let Some(start) = lower.find("<article") {
        if let Some(end) = lower[start..].find("</article>") {
            &cleaned[start..start + end]
        } else {
            &cleaned[start..]
        }
    } else if let Some(start) = lower.find("<main") {
        if let Some(end) = lower[start..].find("</main>") {
            &cleaned[start..start + end]
        } else {
            &cleaned[start..]
        }
    } else {
        &cleaned
    };

    let scope_lower = scope.to_ascii_lowercase();
    let mut paragraphs = Vec::new();
    let mut idx = 0;

    while let Some(rel_p) = scope_lower[idx..].find("<p") {
        let start = idx + rel_p;
        let next_char = scope_lower.as_bytes().get(start + 2).copied();
        if !matches!(next_char, Some(b'>') | Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r')) {
            idx = start + 2;
            continue;
        }
        let Some(rel_gt) = scope_lower[start..].find('>') else {
            break;
        };
        let content_start = start + rel_gt + 1;
        let content_end = match scope_lower[content_start..].find("</p>") {
            Some(rel_end) => content_start + rel_end,
            None => break,
        };
        let text = collapse_whitespace(&decode_html_entities(&strip_html_tags(
            &scope[content_start..content_end],
        )));
        if text.len() >= 24 {
            paragraphs.push(text);
            if paragraphs.len() >= 40 {
                break;
            }
        }
        idx = content_end + 4;
    }

    paragraphs
}

fn response_blocks_iframe(x_frame_options: Option<&str>, csp: Option<&str>) -> bool {
    if let Some(xfo) = x_frame_options {
        let upper = xfo.trim().to_ascii_uppercase();
        if upper.contains("DENY") || upper.contains("SAMEORIGIN") {
            return true;
        }
    }
    if let Some(policy) = csp {
        let lower = policy.to_ascii_lowercase();
        if let Some(pos) = lower.find("frame-ancestors") {
            let directive = lower[pos..]
                .split(';')
                .next()
                .unwrap_or("")
                .trim();
            // Unless frame-ancestors explicitly allows * or everything, embedded WebView2 origin is blocked
            if !directive.contains('*') {
                return true;
            }
        }
    }
    false
}

struct FetchedPage {
    final_url: Url,
    html: String,
    blocks_iframe: bool,
}

fn fetch_page(url: &Url) -> Result<FetchedPage, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(5))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) FolioNotes/0.2")
        .build();

    let response = agent
        .get(url.as_str())
        .set("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8")
        .call()
        .map_err(|e| format!("Request failed: {}", e))?;

    let final_url = Url::parse(response.get_url()).unwrap_or_else(|_| url.clone());
    let xfo = response.header("x-frame-options").map(|s| s.to_string());
    let csp = response
        .header("content-security-policy")
        .map(|s| s.to_string());
    let blocks_iframe = response_blocks_iframe(xfo.as_deref(), csp.as_deref());

    let content_type = response
        .header("content-type")
        .unwrap_or("")
        .to_ascii_lowercase();
    if !content_type.is_empty()
        && !content_type.contains("text/html")
        && !content_type.contains("application/xhtml")
    {
        return Ok(FetchedPage {
            final_url,
            html: String::new(),
            blocks_iframe,
        });
    }

    // Cap read to 512 KB so huge pages never stall the UI
    let mut buf = Vec::new();
    response
        .into_reader()
        .take(512 * 1024)
        .read_to_end(&mut buf)
        .map_err(|e| format!("Failed reading response body: {}", e))?;

    let html = String::from_utf8_lossy(&buf).into_owned();
    Ok(FetchedPage {
        final_url,
        html,
        blocks_iframe,
    })
}

pub fn fetch_link_metadata(raw_url: &str) -> Result<LinkMetadata, String> {
    let parsed = parse_http_url(raw_url)?;
    match fetch_page(&parsed) {
        Ok(page) if !page.html.is_empty() => Ok(extract_meta_and_links(&page.html, &page.final_url)),
        _ => Ok(fallback_metadata(&parsed)),
    }
}

pub fn fetch_link_preview(raw_url: &str) -> Result<LinkPreview, String> {
    let parsed = parse_http_url(raw_url)?;
    match fetch_page(&parsed) {
        Ok(page) => {
            let meta = if !page.html.is_empty() {
                extract_meta_and_links(&page.html, &page.final_url)
            } else {
                fallback_metadata(&page.final_url)
            };
            let reader_paragraphs = if !page.html.is_empty() {
                extract_reader_paragraphs(&page.html)
            } else {
                Vec::new()
            };
            Ok(LinkPreview {
                url: meta.url,
                title: meta.title,
                description: meta.description,
                site_name: meta.site_name,
                favicon_url: meta.favicon_url,
                blocks_iframe: page.blocks_iframe,
                reader_paragraphs,
            })
        }
        Err(_) => {
            let meta = fallback_metadata(&parsed);
            Ok(LinkPreview {
                url: meta.url,
                title: meta.title,
                description: meta.description,
                site_name: meta.site_name,
                favicon_url: meta.favicon_url,
                blocks_iframe: true,
                reader_paragraphs: Vec::new(),
            })
        }
    }
}

pub fn open_external_url(raw_url: &str) -> Result<(), String> {
    let mut parsed = parse_http_url(raw_url)?;
    if parsed.scheme() == "https" && parsed.host_str() == Some("mail.google.com")
        && parsed.path() == "/mail/" && !parsed.query_pairs().any(|(key, _)| key == "authuser")
    {
        if let Some(account) = crate::studio_inbox::configured_gmail_account() {
            parsed.query_pairs_mut().append_pair("authuser", &account);
        }
    }
    let url_str = parsed.as_str();

    #[cfg(target_os = "windows")]
    {
        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(hwnd: isize, operation: *const u16, file: *const u16,
                parameters: *const u16, directory: *const u16, show: i32) -> isize;
        }
        let address: Vec<u16> = url_str.encode_utf16().chain(Some(0)).collect();
        let null = std::ptr::null();
        // Passing a validated URL directly to the default handler keeps query punctuation literal.
        let result = unsafe { ShellExecuteW(0, null, address.as_ptr(), null, null, 1) };
        if result <= 32 {
            return Err(format!("Could not open the default browser (Windows error {result})."));
        }
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(url_str)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {}", e))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(url_str)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {}", e))?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_metadata_and_reader_paragraphs() {
        let html = r#"
        <html>
          <head>
            <title>Fallback Title</title>
            <meta property="og:title" content="Folio &amp; Editorial Notes" />
            <meta name="description" content="A calm writing workspace." />
            <meta property="og:site_name" content="Folio" />
            <meta property="og:image" content="/hero.png" />
            <link rel="icon" href="/assets/icon.png" />
          </head>
          <body>
            <script>var ignored = "<p>not a paragraph</p>";</script>
            <article>
              <p>This is the first clean reader paragraph with enough length to be kept.</p>
              <p>Short</p>
              <p>Second paragraph explains local-first storage &mdash; fast and private.</p>
            </article>
          </body>
        </html>
        "#;
        let base = Url::parse("https://example.com/posts/intro").unwrap();
        let meta = extract_meta_and_links(html, &base);
        assert_eq!(meta.title, "Folio & Editorial Notes");
        assert_eq!(meta.description, "A calm writing workspace.");
        assert_eq!(meta.site_name, "Folio");
        assert_eq!(
            meta.favicon_url.as_deref(),
            Some("https://example.com/assets/icon.png")
        );
        assert_eq!(
            meta.image_url.as_deref(),
            Some("https://example.com/hero.png")
        );

        let paragraphs = extract_reader_paragraphs(html);
        assert_eq!(paragraphs.len(), 2);
        assert!(paragraphs[0].contains("first clean reader paragraph"));
        assert!(paragraphs[1].contains("—"));
    }

    #[test]
    fn detects_iframe_blocking_headers() {
        assert!(response_blocks_iframe(Some("DENY"), None));
        assert!(response_blocks_iframe(Some("SAMEORIGIN"), None));
        assert!(response_blocks_iframe(
            None,
            Some("default-src 'self'; frame-ancestors 'none'")
        ));
        assert!(response_blocks_iframe(
            None,
            Some("frame-ancestors 'self' https://example.com")
        ));
        assert!(!response_blocks_iframe(None, Some("default-src 'self'")));
        assert!(!response_blocks_iframe(None, None));
    }

    #[test]
    fn rejects_non_http_urls() {
        assert!(parse_http_url("javascript:alert(1)").is_err());
        assert!(parse_http_url("file:///C:/Windows/win.ini").is_err());
        assert!(parse_http_url("https://example.com").is_ok());
    }
}
