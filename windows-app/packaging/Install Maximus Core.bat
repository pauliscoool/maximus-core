@echo off
setlocal EnableExtensions
cd /d "%~dp0"

title Install Maximus Core

echo.
echo  Maximus Core CLIENT — Official Install (a Maximus Dev product)
echo  =============================================================
echo.
echo  This registers the app in Windows Apps ^& Features,
echo  creates Desktop + Start Menu shortcuts, and unblocks
echo  downloaded files so you should not need "Run anyway".
echo.
echo  Do NOT double-click the .exe in the zip.
echo  Use this installer instead.
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-MaximusDevDashboard.ps1"
set "ERR=%ERRORLEVEL%"

echo.
if "%ERR%"=="0" (
  echo  Install finished. Use the Desktop shortcut from now on.
) else (
  echo  Install failed with code %ERR%.
)
echo.
pause
exit /b %ERR%
