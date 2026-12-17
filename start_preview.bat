@echo off
rem ARK-9 preview launcher (pure frontend, no backend): builds web\dist if needed, starts Vite preview server and opens browser
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start_preview.ps1"
