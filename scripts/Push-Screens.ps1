# Puts the app's screens (everything under src) into the installed Margin Ant in about 15 seconds,
# without rebuilding the Rust core or reinstalling. The open app shows "The app was updated. Reload".
#
#   powershell -ExecutionPolicy Bypass -File scripts\Push-Screens.ps1          build and push
#   powershell -ExecutionPolicy Bypass -File scripts\Push-Screens.ps1 -NoBuild push the last build
#   powershell -ExecutionPolicy Bypass -File scripts\Push-Screens.ps1 -Off     go back to the built-in screens
#
# Changes to src-tauri (the core) still need scripts\Update-MarginAnt.ps1.
param([switch]$NoBuild, [switch]$Off)

$ErrorActionPreference = "Stop"
& (Join-Path $PSScriptRoot "Assert-RealAppData.ps1")
$project = Split-Path -Parent $PSScriptRoot
$live = Join-Path $env:APPDATA "MarginAnt\live-ui"

if ($Off) {
  if (Test-Path $live) { Remove-Item -Recurse -Force $live }
  Write-Host "Live screens removed. Restart Margin Ant to use the screens built into it."
  exit 0
}

# The core only uses screens made for its own version.
$cargo = Get-Content (Join-Path $project "src-tauri\Cargo.toml") -Raw
if ($cargo -notmatch '(?m)^version\s*=\s*"([^"]+)"') { throw "Couldn't read the app version from src-tauri\Cargo.toml." }
$core = $Matches[1]

if (-not $NoBuild) {
  Write-Host "Building the screens..."
  Push-Location $project
  try { npm run build; if ($LASTEXITCODE -ne 0) { throw "The build failed. Nothing was changed in the app." } } finally { Pop-Location }
}
$dist = Join-Path $project "dist"
if (-not (Test-Path (Join-Path $dist "index.html"))) { throw "No build found in dist. Run without -NoBuild." }

# Older script files are kept, so a window that is still open can finish loading what it started.
# index.html and ui.json go last, so the app never sees a half-copied set.
# The big PDF and Writer engines go to their own folder, and only when they changed.
$documents = Join-Path $dist "documents"
if (Test-Path $documents) {
  & robocopy $documents (Join-Path $env:APPDATA "MarginAnt\engines\documents") /MIR /NJH /NJS /NDL /NFL /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Couldn't copy the document engines." }
  $global:LASTEXITCODE = 0
}
New-Item -ItemType Directory -Force $live | Out-Null
$oldDocuments = Join-Path $live "documents"
if (Test-Path $oldDocuments) { Remove-Item -Recurse -Force $oldDocuments }
Get-ChildItem $dist -Force | Where-Object { $_.Name -notin @("index.html", "documents") } | ForEach-Object {
  Copy-Item $_.FullName -Destination $live -Recurse -Force
}
Copy-Item (Join-Path $dist "index.html") (Join-Path $live "index.html.new") -Force
Move-Item (Join-Path $live "index.html.new") (Join-Path $live "index.html") -Force
$stamp = @{ core = $core; built = (Get-Date).ToString("o") } | ConvertTo-Json -Compress
[IO.File]::WriteAllText((Join-Path $live "ui.json.new"), $stamp)
Move-Item (Join-Path $live "ui.json.new") (Join-Path $live "ui.json") -Force

# Script files from builds more than a week old are no longer needed.
$assets = Join-Path $live "assets"
if (Test-Path $assets) {
  Get-ChildItem $assets -File | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-7) } | Remove-Item -Force -ErrorAction SilentlyContinue
}
Write-Host "Screens pushed for Margin Ant $core. In the app, click Reload (or press Ctrl+R)."
