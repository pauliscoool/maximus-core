@echo off
setlocal
cd /d "%~dp0"

set "APPDIR=%~dp0MaximusDevDashboard"
set "EXE="

for %%F in ("%APPDIR%\Maximus Core.exe") do set "EXE=%%~fF"
if not exist "%EXE%" (
  for %%F in ("%APPDIR%\Maximus Dev Dashboard.exe") do set "EXE=%%~fF"
)
if not exist "%EXE%" (
  for %%F in ("%APPDIR%\*.exe") do (
    if /I not "%%~nxF"=="uninstall.exe" if not defined EXE set "EXE=%%~fF"
  )
)

if not defined EXE (
  echo Could not find Maximus Core.exe
  echo Expected folder: "%APPDIR%"
  echo.
  pause
  exit /b 1
)

start "" "%EXE%"
endlocal
