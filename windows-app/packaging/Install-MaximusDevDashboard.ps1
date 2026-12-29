# Install / update Maximus Core (Windows client, a Maximus Dev product).
# UpdateOnly: wait for old app to exit, wipe install dir, copy new files, relaunch.
param(
  [switch]$UpdateOnly,
  [int]$WaitForPid = 0
)

$ErrorActionPreference = 'Stop'
$AppVersion = '1.2.1' # PUBLISH_STAMP: rewritten by publish-client-update.sh from package.json
$AppName = 'Maximus Core'
$Publisher = 'Maximus Dev'
$AppId = 'MaximusDevDashboard' # stable upgrade ID — never rename (keeps Apps & Features entry + updates working)
$LogPath = Join-Path $env:TEMP 'maximus-client-update.log'

function Write-Log([string]$Message) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'o'), $Message
  try { Add-Content -LiteralPath $LogPath -Value $line -Encoding UTF8 } catch {}
  Write-Host $line
}

function Wait-ProcessGone([int]$ProcessId, [int]$TimeoutSec = 90) {
  if ($ProcessId -le 0) { return $true }
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    $p = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if (-not $p) { return $true }
    Start-Sleep -Milliseconds 400
  }
  return $false
}

function Stop-MaximusClient {
  # Main exe process names (without .exe) — new name first, then pre-rebrand name
  $names = @('Maximus Core', 'Maximus Dev Dashboard')
  for ($i = 0; $i -lt 40; $i++) {
    $procs = @($names | ForEach-Object { Get-Process -Name $_ -ErrorAction SilentlyContinue } | Where-Object { $_ })
    if (-not $procs -or $procs.Count -eq 0) { return }
    foreach ($p in $procs) {
      try { $p.CloseMainWindow() | Out-Null } catch {}
    }
    Start-Sleep -Milliseconds 300
    foreach ($p in $procs) {
      try {
        if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
      } catch {}
    }
    Start-Sleep -Milliseconds 400
  }
}

function Remove-TreeForce([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return $true }
  for ($retry = 0; $retry -lt 12; $retry++) {
    try {
      # Clear read-only bits that block deletes
      Get-ChildItem -LiteralPath $Path -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object {
        try { $_.Attributes = 'Normal' } catch {}
      }
      Remove-Item -LiteralPath $Path -Recurse -Force -ErrorAction Stop
      if (-not (Test-Path -LiteralPath $Path)) { return $true }
    } catch {
      Write-Log "Remove retry $($retry + 1): $($_.Exception.Message)"
      Start-Sleep -Milliseconds 800
    }
  }
  return -not (Test-Path -LiteralPath $Path)
}

function Clear-OldUpdateJunk {
  # Temp extract folders from previous update attempts
  Get-ChildItem -LiteralPath $env:TEMP -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like 'maximus-update-*' -or $_.Name -eq 'MaximusClientUpdate' -or $_.Name -like "*maximus*dashboard*install*" } |
    ForEach-Object {
      # Don't delete our own ScriptDir while running from it
      if ($ScriptDir -and $_.FullName -eq $ScriptDir) { return }
      if ($ScriptDir -and ($ScriptDir.StartsWith($_.FullName, [System.StringComparison]::OrdinalIgnoreCase))) { return }
      Write-Log "Cleaning old temp: $($_.FullName)"
      [void](Remove-TreeForce $_.FullName)
    }

  # Legacy / mistaken install locations (keep only the official install root)
  # Pre-rebrand default kept so old installs are detected, not orphaned.
  $legacy = @(
    (Join-Path $env:LOCALAPPDATA 'Maximus Dev Dashboard'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Maximus Dev Dashboard'),
    (Join-Path $env:LOCALAPPDATA 'Programs\maximus-dev-dashboard'),
    (Join-Path $env:LOCALAPPDATA 'Programs\MaximusDevDashboard')
  )
  foreach ($p in $legacy) {
    if ($InstallRoot -and ($p -eq $InstallRoot)) { continue }
    if (Test-Path -LiteralPath $p) {
      Write-Log "Removing legacy install: $p"
      [void](Remove-TreeForce $p)
    }
  }

  # Stale Start Menu folder from NSIS multi-shortcut installs (recreated below)
  $smFolder = Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs\Maximus Dev'
  if (Test-Path -LiteralPath $smFolder) {
    Write-Log "Removing stale Start Menu folder: $smFolder"
    [void](Remove-TreeForce $smFolder)
  }
}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$SourceDir = Join-Path $ScriptDir 'MaximusDevDashboard'
$ExeName = 'Maximus Core.exe'
$LegacyExeName = 'Maximus Dev Dashboard.exe'

try {
  Write-Log "=== Install start v$AppVersion UpdateOnly=$UpdateOnly WaitForPid=$WaitForPid ==="
  Write-Log "ScriptDir=$ScriptDir"

  # Give the old Electron process a moment to finish quitting when launched from an older client
  if ($UpdateOnly) {
    Start-Sleep -Seconds 1
  }

  if (-not (Test-Path -LiteralPath (Join-Path $SourceDir $ExeName))) {
    if (Test-Path -LiteralPath (Join-Path $SourceDir $LegacyExeName)) {
      $ExeName = $LegacyExeName
      Write-Log "Using pre-rebrand exe name: $ExeName"
    }
  }
  if (-not (Test-Path -LiteralPath (Join-Path $SourceDir $ExeName))) {
    $found = Get-ChildItem -LiteralPath $SourceDir -Filter '*.exe' -File -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -notmatch '(?i)uninstall' } |
      Select-Object -First 1
    if (-not $found) {
      Write-Log "ERROR: Could not find '$ExeName' in: $SourceDir"
      Write-Log "Recovery: reinstall from Private Downloads Maximus-Core-Setup-*.exe"
      exit 1
    }
    $ExeName = $found.Name
  }

  # Upgrade in place: follow the registered install dir (or the pre-rebrand
  # folder) so existing installs are updated, never orphaned.
  $InstallRoot = $null
  try {
    $regDir = (Get-ItemProperty -LiteralPath 'HKCU:\Software\MaximusDev\Client' -Name InstallDir -ErrorAction SilentlyContinue).InstallDir
    if ($regDir) { $InstallRoot = $regDir }
  } catch {}
  if (-not $InstallRoot) {
    $newDefault = Join-Path $env:LOCALAPPDATA 'Programs\Maximus Core'
    $oldDefault = Join-Path $env:LOCALAPPDATA 'Programs\Maximus Dev Dashboard'
    if ((Test-Path -LiteralPath $oldDefault) -and -not (Test-Path -LiteralPath $newDefault)) { $InstallRoot = $oldDefault }
    else { $InstallRoot = $newDefault }
  }
  $TargetExe = Join-Path $InstallRoot $ExeName

  Write-Log "Source=$SourceDir"
  Write-Log "InstallRoot=$InstallRoot"

  # Abort before wiping if source payload looks incomplete
  $sourceExe = Join-Path $SourceDir $ExeName
  if (-not (Test-Path -LiteralPath $sourceExe)) {
    Write-Log "ERROR: Source exe missing at $sourceExe — refusing to wipe install"
    Write-Log "Recovery: reinstall from Private Downloads Maximus-Core-Setup-*.exe"
    exit 1
  }

  Write-Log 'Unblocking package files...'
  Get-ChildItem -LiteralPath $ScriptDir -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object {
    try { Unblock-File -LiteralPath $_.FullName -ErrorAction SilentlyContinue } catch {}
  }

  if ($WaitForPid -gt 0) {
    Write-Log "Waiting for parent PID $WaitForPid to exit..."
    if (-not (Wait-ProcessGone -ProcessId $WaitForPid -TimeoutSec 25)) {
      Write-Log "Parent still running — forcing stop of Maximus processes"
    }
  }

  Write-Log 'Stopping running Maximus client processes...'
  Stop-MaximusClient
  Start-Sleep -Seconds 1

  Write-Log 'Cleaning old update temps / legacy install leftovers...'
  Clear-OldUpdateJunk

  if (Test-Path -LiteralPath $InstallRoot) {
    Write-Log "Wiping install directory: $InstallRoot"
    if (-not (Remove-TreeForce $InstallRoot)) {
      Write-Log 'ERROR: Could not fully remove install directory (files locked).'
      Write-Log "Recovery: reinstall from Private Downloads Maximus-Core-Setup-*.exe"
      exit 2
    }
  }

  New-Item -ItemType Directory -Path $InstallRoot -Force | Out-Null
  Write-Log 'Copying application files...'
  # IMPORTANT: do not use -LiteralPath with '*" — LiteralPath does not expand wildcards
  Get-ChildItem -LiteralPath $SourceDir -Force | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination $InstallRoot -Recurse -Force
  }

  if (-not (Test-Path -LiteralPath $TargetExe)) {
    Write-Log "ERROR: Install copy failed — exe missing at $TargetExe"
    Write-Log "Recovery: reinstall from Private Downloads Maximus-Core-Setup-*.exe"
    exit 1
  }

  Get-ChildItem -LiteralPath $InstallRoot -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object {
    try { Unblock-File -LiteralPath $_.FullName -ErrorAction SilentlyContinue } catch {}
  }

  @"
$AppName CLIENT — v$AppVersion
Installed: $(Get-Date -Format o)
InstallRoot: $InstallRoot
"@ | Set-Content -LiteralPath (Join-Path $InstallRoot 'VERSION.txt') -Encoding UTF8

  $UninstallPs1 = Join-Path $InstallRoot 'Uninstall-MaximusDevDashboard.ps1'
  @'
$ErrorActionPreference = "Continue"
$InstallRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Get-Process -Name "Maximus Core" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-Process -Name "Maximus Dev Dashboard" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
$Desktop = [Environment]::GetFolderPath("Desktop")
$StartMenu = Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs"
foreach ($lnk in @("Maximus Core.lnk", "Maximus Dev Dashboard.lnk")) {
  Remove-Item -LiteralPath (Join-Path $Desktop $lnk) -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path $StartMenu $lnk) -Force -ErrorAction SilentlyContinue
}
Remove-Item -LiteralPath (Join-Path $StartMenu "Maximus Dev") -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboard" -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $InstallRoot -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "Maximus Core removed."
'@ | Set-Content -LiteralPath $UninstallPs1 -Encoding UTF8

  function New-AppShortcut {
    param(
      [Parameter(Mandatory = $true)][string]$ShortcutPath,
      [Parameter(Mandatory = $true)][string]$TargetPath,
      [Parameter(Mandatory = $true)][string]$WorkingDirectory
    )
    $dir = Split-Path -Parent $ShortcutPath
    if (-not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    $icon = $TargetPath + ',0'
    $icoFile = Join-Path $WorkingDirectory 'icon.ico'
    if (Test-Path -LiteralPath $icoFile) { $icon = $icoFile }
    $wsh = New-Object -ComObject WScript.Shell
    $sc = $wsh.CreateShortcut($ShortcutPath)
    $sc.TargetPath = $TargetPath
    $sc.WorkingDirectory = $WorkingDirectory
    $sc.WindowStyle = 1
    $sc.Description = $AppName
    $sc.IconLocation = $icon
    $sc.Save()
    [System.Runtime.Interopservices.Marshal]::ReleaseComObject($wsh) | Out-Null
  }

  # Refresh shortcuts (delete old then recreate — including pre-rebrand names)
  $Desktop = [Environment]::GetFolderPath('Desktop')
  $StartMenu = Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs'
  foreach ($lnk in @(
      (Join-Path $Desktop "$AppName.lnk"),
      (Join-Path $StartMenu "$AppName.lnk"),
      (Join-Path $Desktop 'Maximus Dev Dashboard.lnk'),
      (Join-Path $StartMenu 'Maximus Dev Dashboard.lnk')
    )) {
    Remove-Item -LiteralPath $lnk -Force -ErrorAction SilentlyContinue
  }
  New-AppShortcut -ShortcutPath (Join-Path $Desktop "$AppName.lnk") -TargetPath $TargetExe -WorkingDirectory $InstallRoot
  New-AppShortcut -ShortcutPath (Join-Path $StartMenu "$AppName.lnk") -TargetPath $TargetExe -WorkingDirectory $InstallRoot

  $uninstallKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$AppId"
  New-Item -Path $uninstallKey -Force | Out-Null
  $displayIcon = $TargetExe
  $icoFile = Join-Path $InstallRoot 'icon.ico'
  if (Test-Path -LiteralPath $icoFile) { $displayIcon = $icoFile }
  New-ItemProperty -Path $uninstallKey -Name 'DisplayName' -Value $AppName -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'DisplayVersion' -Value $AppVersion -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'Publisher' -Value $Publisher -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'InstallLocation' -Value $InstallRoot -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'DisplayIcon' -Value $displayIcon -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'UninstallString' -Value ("powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$UninstallPs1`"") -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'QuietUninstallString' -Value ("powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$UninstallPs1`"") -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'NoModify' -Value 1 -PropertyType DWord -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'NoRepair' -Value 1 -PropertyType DWord -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'EstimatedSize' -Value 180000 -PropertyType DWord -Force | Out-Null
  # Remember the install dir under the stable key so future updates / Setup.exe upgrade in place.
  New-Item -Path 'HKCU:\Software\MaximusDev\Client' -Force | Out-Null
  New-ItemProperty -Path 'HKCU:\Software\MaximusDev\Client' -Name 'InstallDir' -Value $InstallRoot -PropertyType String -Force | Out-Null

  Write-Log "Installed OK at $InstallRoot"

  # Always relaunch after update; prompt on fresh install
  if ($UpdateOnly) {
    Write-Log "Relaunching: $TargetExe"
    try {
      Start-Process -FilePath $TargetExe -WorkingDirectory $InstallRoot -ErrorAction Stop
      Write-Log 'Relaunch issued via Start-Process.'
    } catch {
      Write-Log ("Start-Process failed: " + $_.Exception.Message)
      try {
        cmd.exe /c start "" /d "$InstallRoot" "$TargetExe"
        Write-Log 'Relaunch issued via cmd start fallback.'
      } catch {
        Write-Log ("cmd start fallback failed: " + $_.Exception.Message)
      }
    }
  } else {
    $launch = 'Y'
    try { $launch = Read-Host "Launch $AppName now? (Y/n)" } catch { $launch = 'Y' }
    if ([string]::IsNullOrWhiteSpace($launch) -or $launch -match '^(y|yes)$') {
      Start-Process -FilePath $TargetExe -WorkingDirectory $InstallRoot
    }
  }

  # Clean other temp update folders (not our ScriptDir)
  Get-ChildItem -LiteralPath $env:TEMP -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like 'maximus-update-*' } |
    ForEach-Object {
      if ($ScriptDir.StartsWith($_.FullName, [System.StringComparison]::OrdinalIgnoreCase)) { return }
      [void](Remove-TreeForce $_.FullName)
    }

  Write-Log '=== Install finished ==='
  exit 0
} catch {
  Write-Log "FATAL: $($_.Exception.Message)"
  Write-Log $_.ScriptStackTrace
  exit 1
}
