# Maximus Core installer for Windows. Safe to run again: your settings and data are kept.
# Double-click Install.cmd, or paste this into PowerShell:
#   irm https://raw.githubusercontent.com/pauliscoool/maximus-core/main/install.ps1 | iex

# Run straight from the web: download Maximus Core first, then run the installer inside it.
if (-not $PSScriptRoot) {
  & {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = 'Tls12'
    $dir = if ($env:MAXIMUS_DIR) { $env:MAXIMUS_DIR } else { Join-Path $env:USERPROFILE 'maximus-core' }
    if (-not (Test-Path "$dir\scripts\write-env.mjs")) {
      if (Get-ChildItem $dir -Force -ErrorAction SilentlyContinue) { throw "$dir already has other files in it. Move them and run this again." }
      Write-Host "Downloading Maximus Core into $dir"
      New-Item -ItemType Directory -Force $dir | Out-Null
      $zip = Join-Path $env:TEMP 'maximus-core.zip'
      Invoke-WebRequest -UseBasicParsing https://github.com/pauliscoool/maximus-core/archive/refs/heads/main.zip -OutFile $zip
      & "$env:SystemRoot\System32\tar.exe" -xf $zip -C $dir --strip-components=1
      if ($LASTEXITCODE -ne 0) { throw 'could not unpack the download.' }
      Remove-Item $zip
    }
    powershell -ExecutionPolicy Bypass -File "$dir\install.ps1"
  }
  return
}

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$log = Join-Path $PSScriptRoot 'install.log'
Set-Content $log ''

function Step($n, $text) {
  Write-Progress -Activity 'Setting up Maximus Core' -Status $text -PercentComplete ($n * 20)
  Write-Host ("[{0}%] {1}" -f ($n * 20), $text)
}
function Stop-Setup($text) {
  Write-Host "`nSetup stopped: $text`nDetails: $log" -ForegroundColor Red
  exit 1
}
# Only versions with ready-made packages: Windows PCs rarely have the tools to compile them.
function Test-Node {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return $false }
  return [int](node -p "process.versions.node.split('.')[0]") -in 20, 22, 24
}
# Puts Node.js in this folder, so nothing is installed on the PC itself and no administrator is needed.
function Get-Node {
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = 'Tls12'
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
  $base = 'https://nodejs.org/dist/latest-v22.x'
  $sums = (Invoke-WebRequest -UseBasicParsing "$base/SHASUMS256.txt").Content
  if ($sums -notmatch "([0-9a-f]{64})\s+(node-v[\d.]+-win-$arch\.zip)") { Stop-Setup "no Node.js download for Windows $arch." }
  $want = $Matches[1]; $file = $Matches[2]
  New-Item -ItemType Directory -Force runtime\node | Out-Null
  Invoke-WebRequest -UseBasicParsing "$base/$file" -OutFile "runtime\$file"
  if ((Get-FileHash "runtime\$file" -Algorithm SHA256).Hash -ne $want) { Stop-Setup 'the Node.js download is damaged. Run this again.' }
  & "$env:SystemRoot\System32\tar.exe" -xf "runtime\$file" -C runtime\node --strip-components=1
  if ($LASTEXITCODE -ne 0) { Stop-Setup 'could not unpack Node.js.' }
  Remove-Item "runtime\$file"
}
# Windows locks files in use, so an earlier copy (and its open terminals) has to stop before packages are replaced.
function Stop-Earlier {
  $running = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -like "*$PSScriptRoot\server\terminal-daemon.js*" } | ForEach-Object { $_.ProcessId })
  $line = Get-Content .env -ErrorAction SilentlyContinue | Where-Object { $_ -like 'PORT=*' } | Select-Object -Last 1
  if ($line) {
    $port = ($line -split '=')[1]
    try {
      if ($null -ne (Invoke-RestMethod "http://localhost:$port/api/auth/bootstrap" -TimeoutSec 3).hasUsers) {
        $running += Get-NetTCPConnection -LocalPort $port -State Listen | Select-Object -ExpandProperty OwningProcess -Unique
      }
    } catch {}
  }
  $running | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
  if ($running) { Start-Sleep 1 }
}

Step 1 'Checking your computer'
Stop-Earlier

Step 2 'Getting Node.js'
if (Test-Path runtime\node\node.exe) { $env:Path = "$PSScriptRoot\runtime\node;$env:Path" }
if (-not (Test-Node)) {
  Get-Node
  $env:Path = "$PSScriptRoot\runtime\node;$env:Path"
  if (-not (Test-Node)) { Stop-Setup 'Node.js did not start. Antivirus may have blocked it.' }
}

Step 3 'Installing packages (the longest step)'
node scripts\install-packages.mjs
if ($LASTEXITCODE -ne 0) {
  Write-Host '   Trying once more, without the progress line'
  cmd /c "npm ci --omit=dev --no-audit --no-fund >> `"$log`" 2>&1"
}
if ($LASTEXITCODE -ne 0) { Get-Content $log -Tail 20; Stop-Setup 'npm could not install the packages.' }

Step 4 'Writing your settings'
cmd /c "node scripts\write-env.mjs >> `"$log`" 2>&1"
if ($LASTEXITCODE -ne 0) { Stop-Setup 'could not write the settings file.' }
$port = ((Get-Content .env | Where-Object { $_ -like 'PORT=*' } | Select-Object -Last 1) -split '=')[1]

Step 5 'Starting Maximus Core'
$node = (Get-Command node).Source
# A small launcher in your Startup folder keeps it running after you sign in, with no console window.
$launcher = Join-Path ([Environment]::GetFolderPath('Startup', 'Create')) 'Maximus Core.vbs'
@"
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = "$PSScriptRoot"
Set env = shell.Environment("PROCESS")
env("PATH") = "$(Split-Path $node);" & env("PATH")
shell.Run "cmd /c """"$node"" server\index.js > server.log 2>&1""", 0, False
"@ | Set-Content $launcher -Encoding Unicode
wscript.exe $launcher

$state = $null
foreach ($i in 1..60) {
  try { $state = Invoke-RestMethod "http://localhost:$port/api/auth/bootstrap"; break } catch { Start-Sleep 1 }
}
if (-not $state) { Stop-Setup 'the server did not start. See server.log in this folder.' }

$url = "http://localhost:$port/"
if (-not $state.hasUsers) {
  foreach ($i in 1..10) { if (Test-Path setup-code.txt) { break }; Start-Sleep 1 }
  $url = "http://localhost:$port/setup?code=$((Get-Content setup-code.txt).Trim())"
}
Write-Progress -Activity 'Setting up Maximus Core' -Completed
Write-Host "`nDone! Opening:`n`n    $url`n" -ForegroundColor Green
Write-Host "It starts by itself when you sign in. To turn that off, delete:`n    $launcher"
Write-Host "Open it any time at http://localhost:$port/"
if ($env:MAXIMUS_NO_BROWSER -ne '1') { Start-Process $url }
