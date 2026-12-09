# Rebuilds Margin Ant from this folder and puts it in place as the installed copy.
# Your notes, books and settings are kept in their own data folder, so nothing in them is touched.
# Run it from anywhere:  powershell -ExecutionPolicy Bypass -File scripts\Update-MarginAnt.ps1
param([switch]$NoBuild)

$ErrorActionPreference = "Stop"
$project = Split-Path -Parent $PSScriptRoot
$installDir = Join-Path $env:LOCALAPPDATA "Programs\Margin Ant"
$target = Join-Path $installDir "Margin Ant.exe"
$built = Join-Path $project "src-tauri\target\release\folio-notes.exe"

if (-not $NoBuild) {
  Write-Host "Building (the first time takes a few minutes, later ones about two)..."
  Push-Location $project
  try { npx tauri build --no-bundle; if ($LASTEXITCODE -ne 0) { throw "The build failed." } } finally { Pop-Location }
}

# Close the app politely only now that the build is done, so it is open as long as possible and saves what you were typing.
$running = Get-Process -Name "Margin Ant" -ErrorAction SilentlyContinue
if ($running) {
  Write-Host "Closing Margin Ant..."
  $running | ForEach-Object { [void]$_.CloseMainWindow() }
  $running | Wait-Process -Timeout 15 -ErrorAction SilentlyContinue
  Get-Process -Name "Margin Ant" -ErrorAction SilentlyContinue | Stop-Process -Force
}

New-Item -ItemType Directory -Force $installDir | Out-Null
Copy-Item $built $target -Force

# Shortcuts in the Start menu and on the desktop.
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in @([Environment]::GetFolderPath("Programs"), [Environment]::GetFolderPath("Desktop"))) {
  $link = $shell.CreateShortcut((Join-Path $folder "Margin Ant.lnk"))
  $link.TargetPath = $target
  $link.WorkingDirectory = $installDir
  $link.Description = "Margin Ant"
  $link.Save()
}
Write-Host "Margin Ant is installed at $target"
