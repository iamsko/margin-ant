# Rebuilds Margin Ant from this folder and puts it in place as the installed copy.
# Your notes, books and settings are kept in their own data folder, so nothing in them is touched.
# Run it from anywhere:  powershell -ExecutionPolicy Bypass -File scripts\Update-MarginAnt.ps1
param([switch]$NoBuild)

$ErrorActionPreference = "Stop"
& (Join-Path $PSScriptRoot "Assert-RealAppData.ps1")
$project = Split-Path -Parent $PSScriptRoot
$installDir = Join-Path $env:LOCALAPPDATA "Programs\Margin Ant"
$target = Join-Path $installDir "Margin Ant.exe"
$built = Join-Path $project "src-tauri\target\release\folio-notes.exe"

if (-not $NoBuild) {
  Push-Location $project
  $hold = Join-Path $project ".build-hold"
  $held = Join-Path $hold "documents"
  try {
    Write-Host "Building the screens..."
    npm run build; if ($LASTEXITCODE -ne 0) { throw "The screens build failed." }

    # The PDF and Writer engines (about 180 MB) rarely change. They live in their own folder,
    # %APPDATA%\MarginAnt\engines, instead of inside the .exe: packing them in took most of the build.
    $documents = Join-Path $project "dist\documents"
    if (Test-Path $documents) {
      $engines = Join-Path $env:APPDATA "MarginAnt\engines\documents"
      & robocopy $documents $engines /MIR /NJH /NJS /NDL /NFL /NP | Out-Null
      if ($LASTEXITCODE -ge 8) { throw "Couldn't copy the document engines." }
      $global:LASTEXITCODE = 0
      New-Item -ItemType Directory -Force $hold | Out-Null
      if (Test-Path $held) { Remove-Item -Recurse -Force $held }
      Move-Item $documents $held
    }

    # Quick settings for builds on this computer: only what changed is compiled again, in many
    # parallel pieces. Published releases (GitHub) keep the full optimised settings.
    $env:CARGO_PROFILE_RELEASE_INCREMENTAL = "true"
    $env:CARGO_PROFILE_RELEASE_CODEGEN_UNITS = "256"
    $env:CARGO_PROFILE_RELEASE_OPT_LEVEL = "1"
    if (-not $env:CARGO_BUILD_JOBS) { $env:CARGO_BUILD_JOBS = "6" }

    Write-Host "Building the core (the first time after a settings change takes several minutes, later ones much less)..."
    $watch = [Diagnostics.Stopwatch]::StartNew()
    npx tauri build --no-bundle --config src-tauri/tauri.fast.conf.json
    if ($LASTEXITCODE -ne 0) { throw "The build failed." }
    Write-Host ("Core built in {0:m\:ss}." -f $watch.Elapsed)
  } finally {
    if (Test-Path $held) { Move-Item $held (Join-Path $project "dist\documents") -Force }
    Pop-Location
  }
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
# Windows can hold on to the closed app's file for a few seconds.
for ($try = 1; ; $try++) {
  try { Copy-Item $built $target -Force -ErrorAction Stop; break }
  catch { if ($try -ge 20) { throw }; Start-Sleep -Milliseconds 500 }
}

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

# Keep the live screens in step with the core just installed, so later screen changes
# only need scripts\Push-Screens.ps1.
& (Join-Path $PSScriptRoot "Push-Screens.ps1") -NoBuild
