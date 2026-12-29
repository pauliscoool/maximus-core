@echo off
setlocal
title Uninstall Maximus Core Server
echo.
echo This stops the tray/server and removes the installed app.
echo.
set /p CONFIRM=Type YES to uninstall: 
if /I not "%CONFIRM%"=="YES" (
  echo Cancelled.
  pause
  exit /b 0
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root=Join-Path $env:LOCALAPPDATA 'Programs\Maximus Core Server';" ^
  "$oldRoot=Join-Path $env:LOCALAPPDATA 'Programs\Maximus Dev Dashboard Server';" ^
  "Get-Process -Name 'Maximus Core Server' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue;" ^
  "Get-Process -Name 'Maximus Dev Dashboard Server' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue;" ^
  "Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" -ErrorAction SilentlyContinue | Where-Object { ($_.CommandLine -like ('*'+$root+'*')) -or ($_.CommandLine -like ('*'+$oldRoot+'*')) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue };" ^
  "$d=[Environment]::GetFolderPath('Desktop'); $s=Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs'; $u=[Environment]::GetFolderPath('Startup');" ^
  "Remove-Item -LiteralPath (Join-Path $d 'Maximus Core Server.lnk') -Force -ErrorAction SilentlyContinue;" ^
  "Remove-Item -LiteralPath (Join-Path $d 'Maximus Dev Dashboard Server.lnk') -Force -ErrorAction SilentlyContinue;" ^
  "Remove-Item -LiteralPath (Join-Path $s 'Maximus Core Server.lnk') -Force -ErrorAction SilentlyContinue;" ^
  "Remove-Item -LiteralPath (Join-Path $s 'Maximus Dev Dashboard Server.lnk') -Force -ErrorAction SilentlyContinue;" ^
  "Remove-Item -LiteralPath (Join-Path $u 'Maximus Core Server.lnk') -Force -ErrorAction SilentlyContinue;" ^
  "Remove-Item -LiteralPath (Join-Path $u 'Maximus Dev Dashboard Server.lnk') -Force -ErrorAction SilentlyContinue;" ^
  "Remove-Item -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboardServer' -Recurse -Force -ErrorAction SilentlyContinue;" ^
  "Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue;" ^
  "Remove-Item -LiteralPath $oldRoot -Recurse -Force -ErrorAction SilentlyContinue;" ^
  "Write-Host 'Removed.'"

echo.
pause
