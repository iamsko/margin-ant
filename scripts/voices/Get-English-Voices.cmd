@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Get-English-Voices.ps1"
set "result=%errorlevel%"
pause
exit /b %result%
