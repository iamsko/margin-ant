//! The picture or looping video behind the whole app, for the "Your picture" theme.
//!
//! Files are stored exactly as they came: nothing is shrunk or converted. A link may point at the file itself
//! or at a page that shows one, such as a Pinterest pin; the best version the page offers is fetched.

use crate::{commands::AppContext, media::{self, ImportedMedia}};
use base64::Engine;
use std::{fs, io::{Read, Write}, path::Path, time::Duration};
use tauri::{AppHandle, Manager, State};
use url::Url;
use uuid::Uuid;

pub const PREFIX: &str = "backdrop-";
const MAX_BYTES: u64 = 300 * 1024 * 1024;
const MAX_PAGE_BYTES: u64 = 8 * 1024 * 1024;
const UNSUPPORTED: &str = "That file cannot be used here. Use a picture, a GIF, or an MP4, MOV or WebM video.";
const TOO_LARGE: &str = "That file is larger than 300 MB. Choose a shorter video.";
const NOTHING_FOUND: &str = "No picture or video was found at that link. If it is private, save the file and drop it here instead.";
const NO_ANSWER: &str = "That link could not be opened. Check it and your connection, then try again.";
// Sites answer an unknown program with an empty page.
const BROWSER: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

/// The ending a file is stored under. Phone videos (MOV, M4V) hold the same thing as MP4.
fn stored_type(name: &str) -> Result<&'static str, String> {
    let extension = Path::new(name).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    Ok(match extension.as_str() {
        "png" => "png",
        "jpg" | "jpeg" | "jfif" => "jpg",
        "gif" => "gif",
        "webp" => "webp",
        "bmp" => "bmp",
        "avif" => "avif",
        "mp4" | "mov" | "m4v" => "mp4",
        "webm" => "webm",
        _ => return Err(UNSUPPORTED.into()),
    })
}

fn type_of_reply(content_type: &str) -> Option<&'static str> {
    Some(match content_type {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/bmp" => "bmp",
        "image/avif" => "avif",
        "video/mp4" | "video/quicktime" | "video/x-m4v" => "mp4",
        "video/webm" => "webm",
        _ => return None,
    })
}

/// Stores a stream under a new name. A broken or oversized one leaves no file behind.
fn store(media_dir: &Path, extension: &str, source: impl Read) -> Result<ImportedMedia, String> {
    media::ensure_media_dir(media_dir)?;
    let name = format!("{PREFIX}{}.{extension}", Uuid::new_v4());
    let mut file = tempfile::NamedTempFile::new_in(media_dir).map_err(|e| format!("Could not save the file: {e}"))?;
    let size = std::io::copy(&mut source.take(MAX_BYTES + 1), &mut file).map_err(|_| "The file could not be read to the end.".to_string())?;
    if size > MAX_BYTES {
        return Err(TOO_LARGE.into());
    }
    if size == 0 {
        return Err("That file is empty.".into());
    }
    file.flush().map_err(|e| e.to_string())?;
    file.persist(media_dir.join(&name)).map_err(|e| format!("Could not save the file: {e}"))?;
    Ok(ImportedMedia { media_url: media::media_url(&name), media_path: name })
}

pub fn stage_file(media_dir: &Path, source: &str) -> Result<ImportedMedia, String> {
    let extension = stored_type(source)?;
    let facts = fs::metadata(source).ok().filter(|facts| facts.is_file()).ok_or("That file could not be opened.")?;
    if facts.len() > MAX_BYTES {
        return Err(TOO_LARGE.into());
    }
    store(media_dir, extension, fs::File::open(source).map_err(|_| "That file could not be opened.")?)
}

pub fn stage_bytes(media_dir: &Path, file_name: &str, base64_data: &str) -> Result<ImportedMedia, String> {
    let extension = stored_type(file_name)?;
    let data = match base64_data.split_once(',') {
        Some((prefix, rest)) if prefix.starts_with("data:") => rest,
        _ => base64_data,
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.trim())
        .map_err(|_| "The pasted file could not be read.".to_string())?;
    store(media_dir, extension, bytes.as_slice())
}

// ---- links ----

fn is_pinterest(host: &str) -> bool {
    let host = host.trim_start_matches("www.");
    host == "pin.it" || host.split('.').any(|part| part == "pinterest")
}

/// The number of a pin, from /pin/123/ or /pin/some-words--123/.
fn pin_number(url: &Url) -> Option<String> {
    let mut parts = url.path_segments()?;
    parts.find(|part| *part == "pin")?;
    let number = parts.next()?.rsplit("--").next()?;
    (!number.is_empty() && number.chars().all(|c| c.is_ascii_digit())).then(|| number.to_string())
}

/// Pinterest shows small copies. The full picture has the same name in its "originals" folder.
fn full_pinterest_picture(address: &str) -> Vec<String> {
    let Some(rest) = address.strip_prefix("https://i.pinimg.com/") else { return Vec::new() };
    let Some((folder, picture)) = rest.split_once('/') else { return Vec::new() };
    if folder == "originals" || folder == "videos" {
        return Vec::new();
    }
    let Some((name, ending)) = picture.rsplit_once('.') else { return Vec::new() };
    let mut endings = vec![ending];
    endings.extend(["jpg", "png", "gif", "webp"].into_iter().filter(|other| *other != ending));
    endings.into_iter().map(|e| format!("https://i.pinimg.com/originals/{name}.{e}")).collect()
}

fn plain(text: &str) -> String {
    text.replace("&amp;", "&").replace("\\/", "/").replace("\\u002F", "/").replace("\\u0026", "&")
}

fn attribute(tag: &str, name: &str) -> Option<String> {
    for quote in ['"', '\''] {
        let opening = format!("{name}={quote}");
        for (at, _) in tag.match_indices(&opening) {
            // A whole attribute name, not the end of another one (data-content=).
            if tag[..at].ends_with(|c: char| c.is_ascii_whitespace()) {
                let value = &tag[at + opening.len()..];
                return value.find(quote).map(|end| plain(&value[..end]));
            }
        }
    }
    None
}

fn meta_tags(html: &str) -> Vec<(String, String)> {
    html.split("<meta")
        .skip(1)
        .filter_map(|rest| {
            let tag = &rest[..rest.find('>')?];
            let name = attribute(tag, "property").or_else(|| attribute(tag, "name"))?;
            Some((name.to_ascii_lowercase(), attribute(tag, "content")?))
        })
        .collect()
}

/// The files a page shows, best first: its video, then its picture.
fn media_in_page(html: &str, page: &Url) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    // Pinterest and many video pages describe the page's own video this way.
    found.extend(
        html.split("\"contentUrl\":\"")
            .skip(1)
            .filter_map(|rest| rest.find('"').map(|end| plain(&rest[..end])))
            .find(|address| !address.is_empty()),
    );
    let tags = meta_tags(html);
    let named = |names: &[&str]| -> Vec<String> {
        names.iter().flat_map(|name| tags.iter().filter(move |(tag, _)| tag == name).map(|(_, content)| content.clone())).collect()
    };
    found.extend(named(&["og:video:secure_url", "og:video:url", "og:video", "twitter:player:stream"]));
    for picture in named(&["og:image:secure_url", "og:image", "og:image:url", "twitter:image"]) {
        found.extend(full_pinterest_picture(&picture));
        found.push(picture);
    }
    let mut unique: Vec<String> = Vec::new();
    for address in found.iter().filter_map(|address| page.join(address).ok()) {
        let address = address.to_string();
        if !unique.contains(&address) {
            unique.push(address);
        }
    }
    unique
}

struct Web { https_only: bool }
enum Answer { Media(&'static str, Box<dyn Read + Send + Sync>), Page(String, Url), Other }

impl Web {
    fn get(&self, address: &str) -> Result<Answer, String> {
        let response = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(15))
            .timeout_read(Duration::from_secs(60))
            .https_only(self.https_only)
            .redirects(8)
            .build()
            .get(address)
            .set("User-Agent", BROWSER)
            .set("Accept", "text/html,image/*,video/*,*/*;q=0.8")
            .call()
            .map_err(|_| NO_ANSWER.to_string())?;
        if let Some(extension) = type_of_reply(response.content_type()) {
            return Ok(Answer::Media(extension, response.into_reader()));
        }
        if response.content_type() != "text/html" {
            return Ok(Answer::Other);
        }
        let page = Url::parse(response.get_url()).map_err(|_| NO_ANSWER.to_string())?;
        let mut bytes = Vec::new();
        response.into_reader().take(MAX_PAGE_BYTES).read_to_end(&mut bytes).map_err(|_| NO_ANSWER.to_string())?;
        Ok(Answer::Page(String::from_utf8_lossy(&bytes).into_owned(), page))
    }

    fn stage(&self, media_dir: &Path, address: &str) -> Result<ImportedMedia, String> {
        for better in full_pinterest_picture(address) {
            if let Ok(Answer::Media(extension, body)) = self.get(&better) {
                return store(media_dir, extension, body);
            }
        }
        let (mut html, mut page) = match self.get(address)? {
            Answer::Media(extension, body) => return store(media_dir, extension, body),
            Answer::Page(html, page) => (html, page),
            Answer::Other => return Err(NOTHING_FOUND.into()),
        };
        // A shared short link lands on a "sent to you" page. The pin's own page has the full details.
        if page.host_str().is_some_and(is_pinterest) {
            if let Some(number) = pin_number(&page) {
                let pin = format!("https://www.pinterest.com/pin/{number}/");
                if page.as_str() != pin {
                    if let Ok(Answer::Page(better, at)) = self.get(&pin) {
                        (html, page) = (better, at);
                    }
                }
            }
        }
        let mut problem = NOTHING_FOUND.to_string();
        for file in media_in_page(&html, &page) {
            match self.get(&file) {
                Ok(Answer::Media(extension, body)) => match store(media_dir, extension, body) {
                    Ok(stored) => return Ok(stored),
                    Err(error) => problem = error,
                },
                _ => continue,
            }
        }
        Err(problem)
    }
}

/// Fetches what a link shows.
pub fn stage_address(media_dir: &Path, address: &str) -> Result<ImportedMedia, String> {
    let address = address.trim();
    let whole = if address.contains("://") { address.to_string() } else { format!("https://{address}") };
    let url = Url::parse(&whole).map_err(|_| "That is not a link.".to_string())?;
    if url.scheme() != "https" {
        return Err("Only https links can be used.".into());
    }
    Web { https_only: true }.stage(media_dir, url.as_str())
}

pub fn discard(media_dir: &Path, name: &str) {
    let own = name.starts_with(PREFIX) && Path::new(name).file_name().and_then(|n| n.to_str()) == Some(name) && stored_type(name).is_ok();
    if own {
        let _ = fs::remove_file(media_dir.join(name));
    }
}

#[tauri::command]
pub async fn stage_backdrop_file(app: AppHandle, source_path: String) -> Result<ImportedMedia, String> {
    in_background(app, move |media_dir| stage_file(media_dir, &source_path)).await
}

#[tauri::command]
pub async fn stage_backdrop_data(app: AppHandle, file_name: String, base64_data: String) -> Result<ImportedMedia, String> {
    in_background(app, move |media_dir| stage_bytes(media_dir, &file_name, &base64_data)).await
}

#[tauri::command]
pub async fn stage_backdrop_address(app: AppHandle, address: String) -> Result<ImportedMedia, String> {
    in_background(app, move |media_dir| stage_address(media_dir, &address)).await
}

#[tauri::command]
pub fn discard_backdrop(ctx: State<'_, AppContext>, media_path: String) {
    discard(&ctx.media_dir, &media_path);
}

// Copying and downloading a large video must not freeze the window.
async fn in_background(
    app: AppHandle,
    work: impl FnOnce(&Path) -> Result<ImportedMedia, String> + Send + 'static,
) -> Result<ImportedMedia, String> {
    tauri::async_runtime::spawn_blocking(move || work(&app.state::<AppContext>().media_dir))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    fn pin(address: &str) -> Option<String> { pin_number(&Url::parse(address).unwrap()) }

    #[test]
    fn a_pin_is_recognised_however_its_link_is_written() {
        assert_eq!(pin("https://www.pinterest.com/pin/986429124620330466/").as_deref(), Some("986429124620330466"));
        assert_eq!(pin("https://in.pinterest.com/pin/rain-in-the-city--996632592580916037/").as_deref(), Some("996632592580916037"));
        assert_eq!(pin("https://www.pinterest.com/pin/123456/sent/?invite_code=ab").as_deref(), Some("123456"));
        assert_eq!(pin("https://www.pinterest.com/ideas/rain/957162999853/"), None);
        assert!(is_pinterest("pin.it") && is_pinterest("ca.pinterest.com") && is_pinterest("www.pinterest.co.uk"));
        assert!(!is_pinterest("notpinterest.com"));
    }

    #[test]
    fn a_pins_video_comes_first_and_its_picture_is_asked_for_in_full_size() {
        let page = Url::parse("https://www.pinterest.com/pin/1/").unwrap();
        let picture = r#"<meta content="https://i.pinimg.com/736x/fc/48/db/abc.jpg" name="og:image" property="og:image"/>"#;
        let found = media_in_page(picture, &page);
        assert_eq!(found[0], "https://i.pinimg.com/originals/fc/48/db/abc.jpg");
        assert!(found.contains(&"https://i.pinimg.com/originals/fc/48/db/abc.png".to_string()));
        assert_eq!(found.last().unwrap(), "https://i.pinimg.com/736x/fc/48/db/abc.jpg");
        let video = format!(r#"{picture}<script>{{"contentUrl":""}}{{"contentUrl":"https:\/\/v1.pinimg.com\/videos\/mc\/720p\/a.mp4"}}</script>"#);
        assert_eq!(media_in_page(&video, &page)[0], "https://v1.pinimg.com/videos/mc/720p/a.mp4");
    }

    #[test]
    fn an_ordinary_page_offers_its_shared_picture() {
        let page = Url::parse("https://example.com/post/1").unwrap();
        let html = r#"<meta data-content="no" property="og:image" content="/big.png?a=1&amp;b=2">"#;
        assert_eq!(media_in_page(html, &page), vec!["https://example.com/big.png?a=1&b=2"]);
        assert!(media_in_page("<html><body>words</body></html>", &page).is_empty());
    }

    fn host(replies: Vec<(&'static str, String)>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for (content_type, body) in replies {
                let (mut stream, _) = listener.accept().unwrap();
                let _ = stream.read(&mut [0u8; 4096]);
                let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            }
        });
        address
    }

    #[test]
    fn a_link_to_a_page_brings_in_the_video_it_shows_unchanged() {
        let dir = tempfile::tempdir().unwrap();
        let page = r#"<meta property="og:video" content="/clip.mp4"><meta property="og:image" content="/still.jpg">"#;
        let web = Web { https_only: false };
        let stored = web.stage(dir.path(), &host(vec![("text/html; charset=utf-8", page.into()), ("video/mp4", "the clip".into())])).unwrap();
        assert!(stored.media_path.starts_with("backdrop-") && stored.media_path.ends_with(".mp4"));
        assert_eq!(fs::read(dir.path().join(&stored.media_path)).unwrap(), b"the clip");
        let refused = web.stage(dir.path(), &host(vec![("text/html", "<p>words</p>".into())])).unwrap_err();
        assert!(refused.contains("No picture or video"), "{refused}");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn files_are_copied_byte_for_byte_and_others_refused() {
        let dir = tempfile::tempdir().unwrap();
        let media = dir.path().join("media");
        for (name, ending) in [("Photo.JPEG", ".jpg"), ("phone.MOV", ".mp4"), ("sea.webm", ".webm")] {
            let source = dir.path().join(name);
            fs::write(&source, name).unwrap();
            let stored = stage_file(&media, source.to_str().unwrap()).unwrap();
            assert!(stored.media_path.ends_with(ending), "{}", stored.media_path);
            assert_eq!(fs::read(media.join(&stored.media_path)).unwrap(), name.as_bytes());
        }
        let paper = dir.path().join("report.pdf");
        fs::write(&paper, b"%PDF").unwrap();
        assert!(stage_file(&media, paper.to_str().unwrap()).is_err());
        let huge = dir.path().join("huge.mp4");
        fs::File::create(&huge).unwrap().set_len(MAX_BYTES + 1).unwrap();
        assert!(stage_file(&media, huge.to_str().unwrap()).unwrap_err().contains("300 MB"));
        assert!(stage_address(&media, "http://example.com/a.png").unwrap_err().contains("https"));
        assert_eq!(fs::read_dir(&media).unwrap().count(), 3);
    }

    #[test]
    fn only_its_own_files_can_be_thrown_away() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["backdrop-a.mp4", "cover-a.png", "note.png"] {
            fs::write(dir.path().join(name), b"x").unwrap();
            discard(dir.path(), name);
        }
        discard(dir.path(), "../backdrop-a.mp4");
        assert!(!dir.path().join("backdrop-a.mp4").exists());
        assert!(dir.path().join("cover-a.png").exists() && dir.path().join("note.png").exists());
    }

    /// Needs the internet, so it only runs when asked for: cargo test real_pins -- --ignored
    #[test]
    #[ignore]
    fn real_pins_are_fetched() {
        let dir = tempfile::tempdir().unwrap();
        let clip = stage_address(dir.path(), "https://in.pinterest.com/pin/rain-in-the-city-anime-live-wallpaper--996632592580916037/").unwrap();
        assert!(clip.media_path.ends_with(".mp4"), "{}", clip.media_path);
        let photo = stage_address(dir.path(), "pinterest.com/pin/99360735500167749").unwrap();
        println!("{} {}", photo.media_path, fs::metadata(dir.path().join(&photo.media_path)).unwrap().len());
        assert!(!photo.media_path.ends_with(".mp4"));
    }
}
