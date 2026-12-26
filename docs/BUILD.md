# Building Margin Ant

## Windows

Install Node.js (22+) with npm, the Rust MSVC toolchain, Visual Studio Build Tools with the **Desktop development with C++** workload, and Microsoft Edge WebView2 Runtime.

From the project folder, run:

```powershell
npm ci
npx tauri build --no-bundle
```

The standalone application is written to `src-tauri/target/release/folio-notes.exe`. The internal binary and data identifiers are retained for vault compatibility. The downloadable release executable is named `Margin-Ant-Windows-x64.exe`.

## Linux (Ubuntu / Debian)

Install Node.js (22+) with npm, the Rust stable toolchain, and the required WebKitGTK, audio, and OCR development packages (Ubuntu 22.04 LTS or newer is recommended for broad `glibc` compatibility):

```bash
sudo apt update && sudo apt install -y \
  libwebkit2gtk-4.1-dev \
  build-essential \
  curl \
  wget \
  file \
  libxdo-dev \
  libssl-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  patchelf \
  espeak-ng \
  tesseract-ocr \
  libasound2-dev
```

From the project folder, install dependencies, run the Rust unit tests, and build the Linux bundles:

```bash
npm ci
cargo test --manifest-path src-tauri/Cargo.toml --lib
NO_STRIP=true npx tauri build --bundles deb,appimage
```

The packaged Linux builds are written under `src-tauri/target/release/bundle/appimage/` and `src-tauri/target/release/bundle/deb/` (distributed in releases as `Margin-Ant-Linux-x64.AppImage` and `Margin-Ant-Linux-x64.deb`). Setting `NO_STRIP=true` prevents `linuxdeploy` from failing on modern `.relr.dyn` ELF sections when packaging the AppImage.
