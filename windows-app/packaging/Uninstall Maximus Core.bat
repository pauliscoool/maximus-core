@echo off
setlocal
title Uninstall Maximus Core
echo.
echo This removes the installed app and Desktop / Start Menu shortcuts.
echo.
set /p CONFIRM=Type YES to uninstall: 
if /I not "%CONFIRM%"=="YES" (
  echo Cancelled.
  pause
  exit /b 0
)

set "INST=%LOCALAPPDATA%\Programs\Maximus Core"
if exist "%INST%\Uninstall-MaximusDevDashboard.ps1" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%INST%\Uninstall-MaximusDevDashboard.ps1"
  goto :done
)
set "INST=%LOCALAPPDATA%\Programs\Maximus Dev Dashboard"
if exist "%INST%\Uninstall-MaximusDevDashboard.ps1" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%INST%\Uninstall-MaximusDevDashboard.ps1"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "$d=[Environment]::GetFolderPath('Desktop'); $s=Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs';" ^
    "Remove-Item -LiteralPath (Join-Path $d 'Maximus Core.lnk') -Force -ErrorAction SilentlyContinue;" ^
    "Remove-Item -LiteralPath (Join-Path $d 'Maximus Dev Dashboard.lnk') -Force -ErrorAction SilentlyContinue;" ^
    "Remove-Item -LiteralPath (Join-Path $s 'Maximus Core.lnk') -Force -ErrorAction SilentlyContinue;" ^
    "Remove-Item -LiteralPath (Join-Path $s 'Maximus Dev Dashboard.lnk') -Force -ErrorAction SilentlyContinue;" ^
    "Remove-Item -LiteralPath $env:LOCALAPPDATA\Programs\Maximus Core -Recurse -Force -ErrorAction SilentlyContinue;" ^
    "Remove-Item -LiteralPath $env:LOCALAPPDATA\Programs\Maximus Dev Dashboard -Recurse -Force -ErrorAction SilentlyContinue;" ^
    "Write-Host 'Removed.'"
)
:done

echo.
pause
