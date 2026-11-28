use quick_xml::{escape::resolve_predefined_entity, events::Event, Reader, XmlVersion};
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek};
use zip::ZipArchive;

const MAX_XML: u64 = 2 * 1024 * 1024;
const MAX_COVER: u64 = 10 * 1024 * 1024;

struct Element {
    name: String,
    parent: Option<usize>,
    attributes: Vec<(String, String)>,
    text: String,
}

impl Element {
    fn attr(&self, key: &str) -> &str {
        self.attributes
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
            .unwrap_or("")
    }
}

// Read only local archive members. No XML entity resolver or network access is used.
fn member(zip: &mut ZipArchive<&mut File>, path: &str, limit: u64) -> Option<Vec<u8>> {
    let entry = zip.by_name(path).ok()?;
    if entry.size() > limit {
        return None;
    }
    let mut bytes = Vec::new();
    entry.take(limit + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 <= limit).then_some(bytes)
}

fn xml(bytes: &[u8]) -> Option<Vec<Element>> {
    let utf16;
    let text = if bytes.starts_with(&[0xff, 0xfe]) || bytes.starts_with(&[0xfe, 0xff]) {
        let little = bytes[0] == 0xff;
        let pairs = bytes[2..].chunks_exact(2);
        if !pairs.remainder().is_empty() {
            return None;
        }
        let units: Vec<_> = pairs
            .map(|b| {
                if little {
                    u16::from_le_bytes([b[0], b[1]])
                } else {
                    u16::from_be_bytes([b[0], b[1]])
                }
            })
            .collect();
        utf16 = String::from_utf16(&units).ok()?;
        &utf16
    } else {
        std::str::from_utf8(bytes)
            .ok()?
            .trim_start_matches('\u{feff}')
    };
    let mut reader = Reader::from_str(text);
    reader.config_mut().expand_empty_elements = true;
    let mut nodes: Vec<Element> = Vec::new();
    let mut stack: Vec<usize> = Vec::new();
    loop {
        match reader.read_event().ok()? {
            Event::Start(start) => {
                if nodes.len() >= 32_768 || stack.len() >= 128 {
                    return None;
                }
                let mut attributes = Vec::new();
                for attribute in start.attributes() {
                    let attribute = attribute.ok()?;
                    attributes.push((
                        attribute.key.local_name().as_ref().to_owned(),
                        attribute
                            .normalized_value(XmlVersion::Implicit1_0)
                            .ok()?
                            .into_owned(),
                    ));
                }
                let parent = stack.last().copied();
                stack.push(nodes.len());
                nodes.push(Element {
                    name: start.local_name().as_ref().to_owned(),
                    parent,
                    attributes,
                    text: String::new(),
                });
            }
            Event::End(_) => {
                stack.pop()?;
            }
            Event::Text(t) => {
                if let Some(&id) = stack.last() {
                    nodes[id].text.push_str(&t);
                }
            }
            Event::CData(t) => {
                if let Some(&id) = stack.last() {
                    nodes[id].text.push_str(&t);
                }
            }
            Event::GeneralRef(entity) => {
                if let Some(&id) = stack.last() {
                    if let Some(ch) = entity.resolve_char_ref().ok()? {
                        nodes[id].text.push(ch);
                    } else if let Some(value) = resolve_predefined_entity(&entity) {
                        nodes[id].text.push_str(value);
                    }
                }
            }
            Event::Eof => return stack.is_empty().then_some(nodes),
            _ => {}
        }
    }
}

fn children<'a>(
    nodes: &'a [Element],
    parent: &'a str,
    name: &'a str,
) -> impl Iterator<Item = &'a Element> {
    nodes.iter().filter(move |node| {
        node.name == name && node.parent.is_some_and(|id| nodes[id].name == parent)
    })
}

fn archive_path(base: &str, href: &str) -> Option<String> {
    let path = href.split(['?', '#']).next()?;
    if path.is_empty() || path.starts_with('/') || path.contains(':') {
        return None;
    }
    let mut bytes = path.bytes();
    let mut decoded = Vec::new();
    while let Some(byte) = bytes.next() {
        decoded.push(if byte == b'%' {
            let high = (bytes.next()? as char).to_digit(16)?;
            let low = (bytes.next()? as char).to_digit(16)?;
            (high * 16 + low) as u8
        } else {
            byte
        });
    }
    let decoded = std::str::from_utf8(&decoded).ok()?;
    if decoded.contains(['\\', '\0']) || decoded.starts_with('/') {
        return None;
    }
    let mut parts = base.split('/').collect::<Vec<_>>();
    parts.pop();
    for part in decoded.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            name => parts.push(name),
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

fn package(zip: &mut ZipArchive<&mut File>) -> Option<(String, Vec<Element>)> {
    let container = xml(&member(zip, "META-INF/container.xml", MAX_XML)?)?;
    let root = children(&container, "rootfiles", "rootfile")
        .find(|e| e.attr("media-type") == "application/oebps-package+xml")
        .or_else(|| children(&container, "rootfiles", "rootfile").next())?;
    let raw = root.attr("full-path");
    let path = if zip.index_for_name(raw).is_some() {
        raw.to_owned()
    } else {
        archive_path("", raw)?
    };
    let document = xml(&member(zip, &path, MAX_XML)?)?;
    Some((path, document))
}

fn clean(text: &str, limit: usize) -> Option<String> {
    let value = text.split_whitespace().collect::<Vec<_>>().join(" ");
    (!value.is_empty() && value.len() <= limit).then_some(value)
}

pub fn details(file: &mut File) -> (Option<String>, Option<String>) {
    let found = (|| {
        file.rewind().ok()?;
        let mut zip = ZipArchive::new(file).ok()?;
        let (_, opf) = package(&mut zip)?;
        let refinements: HashMap<_, _> = children(&opf, "metadata", "meta")
            .filter_map(|m| {
                Some((
                    (m.attr("refines").strip_prefix('#')?, m.attr("property")),
                    m.text.trim(),
                ))
            })
            .collect();
        let meta = |entry: &Element, property: &str| {
            refinements.get(&(entry.attr("id"), property)).copied()
        };
        let mut titles = children(&opf, "metadata", "title");
        let first = titles.next();
        let title = first
            .filter(|t| meta(t, "title-type") == Some("main"))
            .or_else(|| titles.find(|t| meta(t, "title-type") == Some("main")))
            .or(first)
            .and_then(|t| clean(&t.text, 2048));
        let authors: Vec<_> = children(&opf, "metadata", "creator")
            .filter_map(|e| {
                let role = meta(e, "role").unwrap_or(e.attr("role"));
                if role.is_empty() || role == "aut" || role.eq_ignore_ascii_case("author") {
                    clean(&e.text, 4096)
                } else {
                    None
                }
            })
            .collect();
        Some((title, clean(&authors.join(", "), 4096)))
    })();
    found.unwrap_or_default()
}

fn raster(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") && bytes.get(12..16) == Some(b"IHDR") {
        Some("image/png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.len() >= 13 && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        Some("image/gif")
    } else if bytes.starts_with(b"RIFF")
        && bytes.get(8..12) == Some(b"WEBP")
        && bytes.get(12..15) == Some(b"VP8")
    {
        Some("image/webp")
    } else {
        None
    }
}

fn image_at(zip: &mut ZipArchive<&mut File>, path: &str) -> Option<(&'static str, Vec<u8>)> {
    let bytes = member(zip, path, MAX_COVER)?;
    if let Some(mime) = raster(&bytes) {
        return Some((mime, bytes));
    }
    // Some EPUB 2 covers are XHTML or SVG pages pointing to a separate raster.
    if bytes.len() as u64 > MAX_XML {
        return None;
    }
    let page = xml(&bytes)?;
    let src = page.iter().find_map(|e| match e.name.as_str() {
        "img" => Some(e.attr("src")),
        "image" => Some(e.attr("href")),
        _ => None,
    })?;
    let image = member(zip, &archive_path(path, src)?, MAX_COVER)?;
    Some((raster(&image)?, image))
}

pub fn cover(file: &mut File) -> Option<(&'static str, Vec<u8>)> {
    file.rewind().ok()?;
    let mut zip = ZipArchive::new(file).ok()?;
    let (path, opf) = package(&mut zip)?;
    let named = children(&opf, "metadata", "meta")
        .find(|m| m.attr("name").eq_ignore_ascii_case("cover"))
        .map(|m| m.attr("content"));
    let modern = children(&opf, "manifest", "item").find(|item| {
        item.attr("properties")
            .split_whitespace()
            .any(|p| p == "cover-image")
    });
    let legacy = children(&opf, "manifest", "item").find(|item| Some(item.attr("id")) == named);
    let guide = children(&opf, "guide", "reference").find(|r| r.attr("type") == "cover");
    let cover = [modern, legacy, guide]
        .into_iter()
        .flatten()
        .find_map(|item| image_at(&mut zip, &archive_path(&path, item.attr("href"))?));
    cover
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::{write::SimpleFileOptions, ZipWriter};

    const GIF: &[u8] = b"GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff!\xf9\x04\x01\0\0\0\0,\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;";

    fn fixture(package: &str, assets: &[(&str, &[u8])]) -> File {
        let mut zip = ZipWriter::new(tempfile::tempfile().unwrap());
        let container = br#"<container><rootfiles><rootfile media-type="application/oebps-package+xml" full-path="OPS/book.opf"/></rootfiles></container>"#;
        for (path, bytes) in [
            ("META-INF/container.xml", container.as_slice()),
            ("OPS/book.opf", package.as_bytes()),
        ]
        .into_iter()
        .chain(assets.iter().copied())
        {
            zip.start_file(path, SimpleFileOptions::default()).unwrap();
            zip.write_all(bytes).unwrap();
        }
        zip.finish().unwrap()
    }

    #[test]
    fn epub3_imports_main_title_authors_and_embedded_cover() {
        let package = r##"<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata>
            <dc:title>Series title</dc:title><dc:title id="main">Sea &amp; Sky</dc:title>
            <meta property="title-type" refines="#main">main</meta>
            <dc:creator id="a">Ana   Pérez</dc:creator><meta refines="#a" property="role">aut</meta>
            <dc:creator id="e">Editor</dc:creator><meta refines="#e" property="role">edt</meta>
            <dc:creator>村上</dc:creator></metadata>
            <manifest><item id="art" href="images/front%20cover.gif" properties="cover-image"/></manifest></package>"##;
        let mut file = fixture(package, &[("OPS/images/front cover.gif", GIF)]);
        assert_eq!(
            details(&mut file),
            (Some("Sea & Sky".into()), Some("Ana Pérez, 村上".into()))
        );
        assert_eq!(cover(&mut file), Some(("image/gif", GIF.to_vec())));
    }

    #[test]
    fn epub2_reads_the_local_raster_referenced_by_a_cover_page() {
        let package = r#"<package><metadata><meta name="cover" content="page"/></metadata><manifest><item id="page" href="text/front.xhtml" media-type="application/xhtml+xml"/></manifest></package>"#;
        let page = br#"<html><body><svg xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="../images/front.gif"/></svg></body></html>"#;
        let mut file = fixture(
            package,
            &[
                ("OPS/text/front.xhtml", page),
                ("OPS/images/front.gif", GIF),
            ],
        );
        assert_eq!(details(&mut file), (None, None));
        assert_eq!(cover(&mut file), Some(("image/gif", GIF.to_vec())));
    }

    #[test]
    fn cover_falls_back_for_markup_or_missing_assets() {
        let package = r#"<package><manifest><item href="fake.png" media-type="image/png" properties="cover-image"/></manifest></package>"#;
        assert_eq!(
            cover(&mut fixture(
                package,
                &[("OPS/fake.png", b"<svg><path/></svg>")]
            )),
            None
        );
        assert_eq!(cover(&mut fixture(package, &[])), None);
        assert_eq!(archive_path("OPS/cover.svg", "../../outside.png"), None);
        assert_eq!(
            archive_path("OPS/cover.svg", "https://example.org/outside.png"),
            None
        );
    }
}
