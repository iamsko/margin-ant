@echo off
title Margin Ant - update my app
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Push-Screens.ps1"
if errorlevel 1 (echo. & echo It did not work. Send Claude the red text above.) else (echo. & echo Done. Press Ctrl+R in Margin Ant.)
pause
