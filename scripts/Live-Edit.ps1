# Live editing. While this window is open, Margin Ant shows its screens straight from this project:
# save a file under src and the open app changes within about a second, with nothing to build or
# restart. Loose-file mods under mods\ are rebuilt and swapped in the same way.
# Close this window (or press Ctrl+C) and the app goes back to its own screens by itself.
#
# Changes to src-tauri (the core) still need scripts\Update-MarginAnt.ps1.
$ErrorActionPreference = "Stop"
& (Join-Path $PSScriptRoot "Assert-RealAppData.ps1")
$project = Split-Path -Parent $PSScriptRoot
$flag = Join-Path $env:APPDATA "MarginAnt\live-edit.json"
New-Item -ItemType Directory -Force (Split-Path $flag) | Out-Null

function Test-Server {
  foreach ($address in @("127.0.0.1", "::1")) {
    $client = New-Object Net.Sockets.TcpClient
    try { if ($client.ConnectAsync($address, 1420).Wait(300)) { return $true } } catch {} finally { $client.Dispose() }
  }
  return $false
}

Push-Location $project
$mods = $null
$vite = $null
try {
  if (-not (Test-Path "node_modules")) { npm install; if ($LASTEXITCODE -ne 0) { throw "npm install failed." } }
  $mods = Start-Process node -ArgumentList "scripts/mods.mjs", "watch" -NoNewWindow -PassThru
  if (Test-Server) {
    Write-Host "A development server is already running on port 1420. Using it."
  } else {
    $vite = Start-Process npx.cmd -ArgumentList "vite", "--port", "1420", "--strictPort" -NoNewWindow -PassThru
    $waited = 0
    while (-not (Test-Server)) {
      Start-Sleep -Milliseconds 300; $waited += 300
      if ($vite.HasExited) { throw "The development server stopped. See the message above." }
      if ($waited -gt 60000) { throw "The development server did not start within a minute." }
    }
  }
  [IO.File]::WriteAllText($flag, '{"url":"http://localhost:1420/"}')
  Write-Host ""
  Write-Host "Live editing is on. Margin Ant switches over in a moment (start it if it is closed)."
  Write-Host "Save any file under src or mods and watch the app change. Close this window to stop."
  Write-Host ""
  while ($true) {
    Start-Sleep -Seconds 2
    if ($vite -and $vite.HasExited) { throw "The development server stopped." }
    if (-not $vite -and -not (Test-Server)) { throw "The development server on port 1420 stopped." }
  }
} finally {
  Remove-Item $flag -Force -ErrorAction SilentlyContinue
  foreach ($process in @($mods, $vite)) {
    if ($process -and -not $process.HasExited) { & taskkill /PID $process.Id /T /F 2>$null | Out-Null }
  }
  Pop-Location
  Write-Host "Live editing is off. Margin Ant goes back to its own screens."
}
