# Building on Windows

Install Node.js with npm, the Rust MSVC toolchain, Visual Studio Build Tools with the Desktop development with C++ workload, and Microsoft Edge WebView2 Runtime.

From the project folder, run:

```powershell
npm ci
npm run tauri -- build --no-bundle
```

The standalone application is written to `src-tauri/target/release/folio-notes.exe`. The internal binary and data identifiers are retained for compatibility. The downloadable executable is named `sko-Windows-x64.exe`.
