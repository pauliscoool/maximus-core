@echo off
setlocal
cd /d "%~dp0"
set "EXE=%~dp0tray\Maximus Core Server.exe"
if not exist "%EXE%" set "EXE=%~dp0tray\Maximus Dev Dashboard Server.exe"
if not exist "%EXE%" (
  for %%F in ("%~dp0tray\*.exe") do (
    if /I not "%%~nxF"=="uninstall.exe" set "EXE=%%~fF"
  )
)
if not exist "%EXE%" (
  echo Could not find the server tray app. Run Install first.
  pause
  exit /b 1
)
start "" "%EXE%"
endlocal
