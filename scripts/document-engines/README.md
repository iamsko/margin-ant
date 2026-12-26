# PDF and Writer

These rooms use locally compiled WebAssembly builds of the upstream Rust editors. The normal Margin Ant build takes its assets directly from `public/documents/`. Vite copies them to the distribution folder and Tauri embeds them in the executable. Opening a room loads only that room’s module. The separate OCR worker and two recognition models are also local.

The integrated applications use the web targets of [PdfCraft](https://github.com/storytold/pdfcraft/tree/ce2f29043f486ce0cfd6e1a71e189670b100c9a8) and [WordCraft](https://github.com/storytold/wordcraft/tree/d18d9a376b9cac67905a27723d1aa07edbe02f49). The two patches record the local interface and metadata changes. Upstream notices, assets, credits and license texts are in `public/documents/notices.txt`, accessible under Settings → Mods.

## Local files

Each room runs in its own canvas. Its message bridge accepts only that frame on the application origin. A native drop is authorized for that window and can be read once. Saving passes the binary payload directly to the Rust command, which prompts for a destination and replaces the file via a temporary sibling. The upstream bridge supplies a display name, which can be shared by several open files. Always prompt for a destination to avoid silently writing to an unrelated document with the same name.

Main-room navigation uses a state-preserving DOM move on current WebView2. A split pane or detached window gets its own editor. Save documents to disk before closing the app or moving between windows. Each engine implements the capabilities of the web target. Desktop-only integrations and external services are outside these builds.

## Sidekick

The header button belongs to the active pane. Each editor has its own Sidekick instance, with chat and drafts in memory per open document. Board contents persist separately for Writer and PDF. Books can send excerpts to the appropriate board. A configured Notes model and its encrypted key are reused across windows. Write directly, Board and Books work without an AI key.

The same-origin host calls `sidekick.read` with `op: "status"` for tab metadata while the panel is open. A user action can request a snapshot using `op: "read"`. When sending a prompt, the host shares up to 100,000 characters of document text and 20,000 of the current selection with the configured provider. Only complete model replies can propose edits. The host filters those edits by editor and supplies the snapshot token to `sidekick.apply` itself. Tokens must match the open file and current revision before each edit or undo. A request may make multiple edits. Each successful change appears in chat, even if a later edit fails. Save normally to write the result to disk.

Writer supports insertion, appending paragraphs, exact replacement and rewriting a simple body. Protected or structurally complex ranges can reject edits. PDF supports page-specific text boxes, highlighting, comments and text replacement. Scans may need OCR. A replacement must fit its original layout and font.

When refreshing the engines, open a DOCX and a two-page PDF. Test a direct insertion and an AI edit in each, then undo and compare the original text. Try a stale token, two files with the same name, a split, and a detached editor. Verify that displaying the panel alone makes no provider requests.

## Updating the compiled modules

The following step is only for maintainers refreshing the upstream builds. Use Python 3.11+, Git, Rust with the wasm32-unknown-unknown target, and wasm-bindgen CLI 0.2.129. Use a new temporary directory. The first build retrieves the pinned repositories, locked dependencies and any missing models. This is independent of installing or running Margin Ant.

```powershell
python -B scripts/document-engines/build.py (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
npm.cmd test
npm.cmd run build
```

Before changing upstream revisions, review the patches, the generated OpenDocument metadata, attribution files, offline operation, and native save and reopen behavior. The packaged OCR model hashes must agree with the PDF runtime. Use the usual Margin Ant update script after verification.
