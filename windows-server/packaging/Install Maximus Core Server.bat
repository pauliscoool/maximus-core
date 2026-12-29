@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title Install Maximus Core Server
echo.
echo  Maximus Core SERVER — Install (a Maximus Dev product)
echo  =====================================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-MaximusDevDashboardServer.ps1"
set "ERR=%ERRORLEVEL%"
echo.
if "%ERR%"=="0" (echo  Install finished.) else (echo  Install failed with code %ERR%.)
echo.
pause
exit /b %ERR%
