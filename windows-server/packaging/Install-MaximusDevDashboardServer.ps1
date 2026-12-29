# Install Maximus Core Server to LocalAppData, configure .env, npm install, shortcuts.
# (A Maximus Dev product. Script filename kept stable for existing packages.)
# Launches the tray manager (background + system tray), not a bare console window.
$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$SourceRoot = $ScriptDir
$NodeSrc = Join-Path $SourceRoot 'node'
$AppSrc = Join-Path $SourceRoot 'app'
$TraySrc = Join-Path $SourceRoot 'tray'

if (-not (Test-Path -LiteralPath (Join-Path $NodeSrc 'node.exe'))) {
  Write-Host "ERROR: Bundled Node not found at $NodeSrc" -ForegroundColor Red
  exit 1
}
if (-not (Test-Path -LiteralPath (Join-Path $AppSrc 'package.json'))) {
  Write-Host "ERROR: App package not found at $AppSrc" -ForegroundColor Red
  exit 1
}
if (-not (Test-Path -LiteralPath $TraySrc)) {
  Write-Host "ERROR: Tray app folder not found at $TraySrc" -ForegroundColor Red
  exit 1
}

$InstallRoot = Join-Path $env:LOCALAPPDATA 'Programs\Maximus Core Server'
$LegacyInstallRoot = Join-Path $env:LOCALAPPDATA 'Programs\Maximus Dev Dashboard Server'
# Upgrade in place: reuse the pre-rebrand folder when it exists (never orphan an install).
try {
  $regDir = (Get-ItemProperty -LiteralPath 'HKCU:\Software\MaximusDev\Server' -Name InstallDir -ErrorAction SilentlyContinue).InstallDir
  if ($regDir) { $InstallRoot = $regDir }
  elseif ((Test-Path -LiteralPath $LegacyInstallRoot) -and -not (Test-Path -LiteralPath $InstallRoot)) { $InstallRoot = $LegacyInstallRoot }
} catch {}
$TrayExeName = 'Maximus Core Server.exe'
$LegacyTrayExeName = 'Maximus Dev Dashboard Server.exe'
Write-Host "Install to: $InstallRoot"
Write-Host ""

# Stop previous server / tray if running from install dir (new + pre-rebrand names)
Get-Process -Name 'Maximus Core Server' -ErrorAction SilentlyContinue | ForEach-Object {
  try { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue } catch {}
}
Get-Process -Name 'Maximus Dev Dashboard Server' -ErrorAction SilentlyContinue | ForEach-Object {
  try { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue } catch {}
}
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and (($_.CommandLine -like "*$InstallRoot*") -or ($_.CommandLine -like "*$LegacyInstallRoot*")) } |
  ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {} }

if (Test-Path -LiteralPath $InstallRoot) {
  Write-Host "Updating existing install..."
  Remove-Item -LiteralPath $InstallRoot -Recurse -Force
}

New-Item -ItemType Directory -Path $InstallRoot -Force | Out-Null
Write-Host "Copying files..."
Copy-Item -LiteralPath (Join-Path $SourceRoot 'node') -Destination (Join-Path $InstallRoot 'node') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $SourceRoot 'app') -Destination (Join-Path $InstallRoot 'app') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $SourceRoot 'tray') -Destination (Join-Path $InstallRoot 'tray') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $SourceRoot 'assets') -Destination (Join-Path $InstallRoot 'assets') -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item -LiteralPath (Join-Path $SourceRoot 'INSTALL.txt') -Destination (Join-Path $InstallRoot 'INSTALL.txt') -Force -ErrorAction SilentlyContinue
Copy-Item -LiteralPath (Join-Path $SourceRoot 'env.template') -Destination (Join-Path $InstallRoot 'env.template') -Force -ErrorAction SilentlyContinue
Copy-Item -LiteralPath (Join-Path $SourceRoot 'Uninstall Maximus Core Server.bat') -Destination (Join-Path $InstallRoot 'Uninstall Maximus Core Server.bat') -Force -ErrorAction SilentlyContinue

# Unblock MOTW
Get-ChildItem -LiteralPath $InstallRoot -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object {
  try { Unblock-File -LiteralPath $_.FullName -ErrorAction SilentlyContinue } catch {}
}

$AppDir = Join-Path $InstallRoot 'app'
$NpmCmd = Join-Path $InstallRoot 'node\npm.cmd'
$EnvFile = Join-Path $AppDir '.env'
$TrayExe = Join-Path $InstallRoot "tray\$TrayExeName"
if (-not (Test-Path -LiteralPath $TrayExe)) {
  $legacyTray = Join-Path $InstallRoot "tray\$LegacyTrayExeName"
  if (Test-Path -LiteralPath $legacyTray) { $TrayExe = $legacyTray }
}
if (-not (Test-Path -LiteralPath $TrayExe)) {
  $found = Get-ChildItem -LiteralPath (Join-Path $InstallRoot 'tray') -Filter '*.exe' -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -notmatch '(?i)uninstall' } |
    Select-Object -First 1
  if ($found) { $TrayExe = $found.FullName }
}

function Read-Default([string]$Prompt, [string]$Default) {
  $v = Read-Host "$Prompt [$Default]"
  if ([string]::IsNullOrWhiteSpace($v)) { return $Default }
  return $v.Trim()
}

Write-Host ""
Write-Host "=== Server setup ==="
$port = Read-Default 'PORT' '47821'
$session = Read-Default 'SESSION_SECRET' ([guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N'))
$signup = Read-Default 'SIGNUP_CODE (for creating accounts)' 'changeme'
$userName = Read-Default 'USER_NAME' 'User'
$freellmKey = Read-Host 'FREELLM_API_KEY (optional, Enter to skip)'
$freellmUrl = Read-Host 'FREELLM_BASE_URL (optional, e.g. http://YOUR_TAILSCALE_IP:4000/v1)'
$openai = Read-Host 'OPENAI_API_KEY (optional, for dashboard AI / Whisper)'

$envLines = @(
  "PORT=$port",
  "PUBLIC_PORT=8080",
  "SESSION_SECRET=$session",
  "SIGNUP_CODE=$signup",
  "USER_NAME=$userName",
  "FREELLM_API_KEY=$freellmKey",
  "FREELLM_BASE_URL=$freellmUrl",
  "OPENAI_API_KEY=$openai",
  "OPENAI_MODEL=gpt-5.4"
)
Set-Content -LiteralPath $EnvFile -Value ($envLines -join "`r`n") -Encoding UTF8
Write-Host "Wrote $EnvFile"

# Launchers — tray app is the real entrypoint
$startServer = @"
@echo off
setlocal
cd /d "%~dp0"
start "" "$TrayExe"
"@
Set-Content -LiteralPath (Join-Path $InstallRoot 'Start-Server.bat') -Value $startServer -Encoding ASCII

$startHidden = @"
Set sh = CreateObject("WScript.Shell")
sh.Run """$TrayExe""", 0, False
"@
Set-Content -LiteralPath (Join-Path $InstallRoot 'Start-Server-Hidden.vbs') -Value $startHidden -Encoding ASCII

Write-Host ""
Write-Host "Installing npm dependencies (this can take several minutes)..."
Push-Location $AppDir
try {
  & $NpmCmd install --omit=dev
  if ($LASTEXITCODE -ne 0) { throw "npm install failed with code $LASTEXITCODE" }
} finally {
  Pop-Location
}

function New-AppShortcut {
  param([string]$ShortcutPath, [string]$TargetPath, [string]$Arguments, [string]$WorkingDirectory, [string]$IconPath)
  $dir = Split-Path -Parent $ShortcutPath
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $wsh = New-Object -ComObject WScript.Shell
  $sc = $wsh.CreateShortcut($ShortcutPath)
  $sc.TargetPath = $TargetPath
  if ($Arguments) { $sc.Arguments = $Arguments }
  $sc.WorkingDirectory = $WorkingDirectory
  if ($IconPath -and (Test-Path -LiteralPath $IconPath)) { $sc.IconLocation = "$IconPath,0" }
  elseif (Test-Path -LiteralPath $TargetPath) { $sc.IconLocation = "$TargetPath,0" }
  $sc.Description = "Maximus Core Server (a Maximus Dev product)"
  $sc.Save()
  [System.Runtime.Interopservices.Marshal]::ReleaseComObject($wsh) | Out-Null
}

$Desktop = [Environment]::GetFolderPath('Desktop')
$StartMenu = Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs'
$Startup = [Environment]::GetFolderPath('Startup')
$Icon = Join-Path $InstallRoot 'assets\icon-512.png'

# Drop pre-rebrand shortcuts, then create current ones.
foreach ($stale in @('Maximus Dev Dashboard Server.lnk')) {
  Remove-Item -LiteralPath (Join-Path $Desktop $stale) -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path $StartMenu $stale) -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path $Startup $stale) -Force -ErrorAction SilentlyContinue
}
New-AppShortcut -ShortcutPath (Join-Path $Desktop 'Maximus Core Server.lnk') -TargetPath $TrayExe -WorkingDirectory $InstallRoot -IconPath $Icon
New-AppShortcut -ShortcutPath (Join-Path $StartMenu 'Maximus Core Server.lnk') -TargetPath $TrayExe -WorkingDirectory $InstallRoot -IconPath $Icon

# Apps & Features entry (key name kept stable so upgrades don't duplicate the entry)
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboardServer'
New-Item -Path $uninstallKey -Force | Out-Null
New-ItemProperty -Path $uninstallKey -Name 'DisplayName' -Value 'Maximus Core Server' -PropertyType String -Force | Out-Null
New-ItemProperty -Path $uninstallKey -Name 'DisplayVersion' -Value '1.0.0' -PropertyType String -Force | Out-Null
New-ItemProperty -Path $uninstallKey -Name 'Publisher' -Value 'Maximus Dev' -PropertyType String -Force | Out-Null
New-ItemProperty -Path $uninstallKey -Name 'InstallLocation' -Value $InstallRoot -PropertyType String -Force | Out-Null
New-ItemProperty -Path $uninstallKey -Name 'DisplayIcon' -Value $TrayExe -PropertyType String -Force | Out-Null
$uninstallBat = Join-Path $InstallRoot 'Uninstall Maximus Core Server.bat'
New-ItemProperty -Path $uninstallKey -Name 'UninstallString' -Value $uninstallBat -PropertyType String -Force | Out-Null
New-ItemProperty -Path $uninstallKey -Name 'NoModify' -Value 1 -PropertyType DWord -Force | Out-Null
New-ItemProperty -Path $uninstallKey -Name 'NoRepair' -Value 1 -PropertyType DWord -Force | Out-Null
# Remember the install dir under the stable key so future updates / Setup.exe upgrade in place.
New-Item -Path 'HKCU:\Software\MaximusDev\Server' -Force | Out-Null
New-ItemProperty -Path 'HKCU:\Software\MaximusDev\Server' -Name 'InstallDir' -Value $InstallRoot -PropertyType String -Force | Out-Null

$addStartup = Read-Host 'Start server automatically at Windows login? (Y/n)'
if ([string]::IsNullOrWhiteSpace($addStartup) -or $addStartup -match '^(y|yes)$') {
  New-AppShortcut -ShortcutPath (Join-Path $Startup 'Maximus Core Server.lnk') -TargetPath $TrayExe -WorkingDirectory $InstallRoot -IconPath $Icon
  Write-Host "Added Startup shortcut (tray + background server)."
}

Write-Host ""
Write-Host "=== Add this system in the CLIENT app ===" -ForegroundColor Green
$hostname = $env:COMPUTERNAME
Write-Host "Name suggestion: $hostname"
Write-Host "Local URL:     http://127.0.0.1:$port"
try {
  $ip = Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.PrefixOrigin -ne 'WellKnown' } | Select-Object -First 1 -ExpandProperty IPAddress
  if ($ip) { Write-Host "LAN URL:       http://${ip}:$port" }
} catch {}
Write-Host "Tailscale URL: http://<this-pc-tailscale-ip>:$port"
Write-Host ""
Write-Host "Closing the window keeps the server in the tray (bottom-right)." -ForegroundColor Cyan
Write-Host ""

$launch = Read-Host 'Start the server now? (Y/n)'
if ([string]::IsNullOrWhiteSpace($launch) -or $launch -match '^(y|yes)$') {
  Start-Process -FilePath $TrayExe -WorkingDirectory $InstallRoot
  Write-Host "Server tray starting. Use the CLIENT to add this system."
}

Write-Host "Done."
exit 0
