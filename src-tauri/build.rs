// Every command in `generate_handler![...]` in src/lib.rs gets an `allow-<command>` permission.
// lib.rs grants them all to the app's own windows (see `app_commands_capability`), both for the
// screens built into the app and for live editing, where the screens come from the development
// server and Tauri checks every command. Reading the list from lib.rs keeps the two in step.
fn main() {
    println!("cargo:rerun-if-changed=src/lib.rs");
    let source = std::fs::read_to_string("src/lib.rs").expect("read src/lib.rs");
    let commands = handler_commands(&source);
    assert!(commands.len() > 10, "found no commands in generate_handler! in src/lib.rs");

    let out = std::path::PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("app_commands.rs");
    let list = commands.iter().map(|c| format!("{c:?}")).collect::<Vec<_>>().join(", ");
    std::fs::write(out, format!("pub const APP_COMMANDS: &[&str] = &[{list}];\n")).unwrap();

    let leaked: &'static [&'static str] =
        Box::leak(commands.into_iter().map(|c| &*Box::leak(c.into_boxed_str())).collect::<Vec<_>>().into_boxed_slice());
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(leaked)),
    )
    .expect("tauri build step failed");
}

/// The command names inside `generate_handler![ ... ]`: the last part of each path.
fn handler_commands(source: &str) -> Vec<String> {
    let start = source.find("generate_handler![").expect("generate_handler! in src/lib.rs") + "generate_handler![".len();
    let end = start + source[start..].find(']').expect("end of generate_handler!");
    source[start..end]
        .split(',')
        .map(|item| item.trim())
        .filter(|item| !item.is_empty())
        .map(|item| item.rsplit("::").next().unwrap().trim().to_string())
        .collect()
}
