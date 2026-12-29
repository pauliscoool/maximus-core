@echo off
rem Double-click this file to set up Maximus Core on Windows.
if exist "%~dp0install.ps1" goto setup
echo Extract the ZIP first: right-click it, choose Extract All, then double-click Install.cmd in the new folder.
pause
exit /b 1
:setup
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
pause
