# Stops a script that would write to a private copy of %APPDATA%.
#
# Windows gives programs from the Store (the Claude desktop app is one) their own copy of new
# folders in %APPDATA%. A script started from inside such a program seems to work, but the
# installed Margin Ant never sees the files. This writes a small test file and looks for it in
# those private copies.
$folder = Join-Path $env:APPDATA "MarginAnt"
New-Item -ItemType Directory -Force $folder | Out-Null
$name = ".write-test-" + [guid]::NewGuid().ToString("N")
$test = Join-Path $folder $name
[IO.File]::WriteAllText($test, "")
try {
  $private = Get-ChildItem (Join-Path $env:LOCALAPPDATA "Packages") -Directory -ErrorAction SilentlyContinue |
    Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName "LocalCache\Roaming\MarginAnt\$name") } |
    Select-Object -First 1
} finally {
  Remove-Item -LiteralPath $test -Force -ErrorAction SilentlyContinue
}
if ($private) {
  throw "This was started from inside $($private.Name), so Margin Ant would not see the files. Run it from a normal PowerShell window (in Claude: the Terminal panel)."
}
