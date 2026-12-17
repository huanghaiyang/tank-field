@echo off
rem ARK-9 preview launcher: starts Rust server (serving web\dist + /api) and opens browser
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start_preview.ps1"