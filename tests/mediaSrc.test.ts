// Pictures are stored under one portable address and must load on every system.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mediaHtml, mediaSrc } from "../src/lib/mediaSrc.ts";

// What Tauri's own converter returns on each system.
const linux = (file: string, protocol: string) => `${protocol}://localhost/${encodeURIComponent(file)}`;
const windows = (file: string, protocol: string) => `http://${protocol}.localhost/${encodeURIComponent(file)}`;

test("a stored picture gets the Linux address on Linux", () => {
  assert.equal(mediaSrc("http://folio-media.localhost/ab12.png", linux), "folio-media://localhost/ab12.png");
});

test("a stored picture keeps working on Windows", () => {
  assert.equal(mediaSrc("http://folio-media.localhost/ab12.png", windows), "http://folio-media.localhost/ab12.png");
});

test("an address written by the AI connection also loads on Windows", () => {
  assert.equal(mediaSrc("folio-media://localhost/ab12.jpg", windows), "http://folio-media.localhost/ab12.jpg");
});

test("web pictures, embedded pictures and empty values are left alone", () => {
  for (const src of ["https://example.com/a.png", "data:image/png;base64,AAAA", "blob:abc", ""]) {
    assert.equal(mediaSrc(src, linux), src);
  }
});

test("pictures inside ready-made HTML are converted, and plain text is not", () => {
  const html = '<p>see http://folio-media.localhost/x.png</p><img alt="a" src="http://folio-media.localhost/x.png" width="20">';
  assert.equal(
    mediaHtml(html, linux),
    '<p>see http://folio-media.localhost/x.png</p><img alt="a" src="folio-media://localhost/x.png" width="20">',
  );
});
