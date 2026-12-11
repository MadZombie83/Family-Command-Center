# Installs Family Command Center on Windows as a per-user scheduled task.
#
#   powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1 -Port 9000
#   powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1 -Domain family.example.com
#   powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1 -Uninstall
#
# No administrator rights are required: the task runs as you, the data stays in
# .\data, and the server starts when you sign in. Re-running an install is safe.
[CmdletBinding()]
param(
  [int]$Port = 8123,
  [string]$DataDir = "",
  [string]$Domain = "",
  [string]$HttpsEmail = "",
  [int]$HttpsPort = 8443,
  [int]$HttpPort = 8080,
  [switch]$NoStartup,
  [switch]$SkipBuild,
  [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
$TaskName = "Family Command Center"
$Root = Split-Path -Parent $PSScriptRoot
$StartMenu = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
$Shortcut = Join-Path $StartMenu "Family Command Center.lnk"

function Fail($Message) {
  Write-Host "install: $Message" -ForegroundColor Red
  exit 1
}

$Domain = $Domain.Trim().TrimEnd('.').ToLowerInvariant()
if ($Domain -and $Domain -notmatch '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$') {
  Fail "-Domain must be a bare hostname such as family.example.com"
}
if ($HttpsPort -lt 1 -or $HttpsPort -gt 65535 -or $HttpPort -lt 1 -or $HttpPort -gt 65535) {
  Fail "HTTPS and HTTP ports must be between 1 and 65535"
}

function Stop-RunningServer {
  $entry = Join-Path $Root "dist\server\index.js"
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($entry) } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

  # Only the Caddy whose Caddyfile is in this install's data folder.
  $caddyData = if ($DataDir) { Join-Path $DataDir "caddy" } else { Join-Path $Root "data\caddy" }
  Get-CimInstance Win32_Process -Filter "Name = 'caddy.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($caddyData) } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

function Get-NodePath {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { Fail "Node.js 22.5 or newer is required. Install it from https://nodejs.org and run this again." }
  return $node.Source
}

function Get-NodeVersion($Node) {
  try { return [version](& $Node -p "process.versions.node") } catch { Fail "Node.js was found but could not be run." }
}

if ($Uninstall) {
  Write-Host "==> Removing the startup task and shortcut (your data is kept)"
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Stop-RunningServer
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  if (Test-Path $Shortcut) { Remove-Item $Shortcut -Force }
  $launcherDir = Join-Path $env:LOCALAPPDATA "Family Command Center"
  if (Test-Path $launcherDir) { Remove-Item $launcherDir -Recurse -Force }
  Write-Host "Removed. The household database remains in: $(Join-Path $Root 'data')"
  exit 0
}

$Node = Get-NodePath
$NodeVersion = Get-NodeVersion $Node
if ($NodeVersion -lt [version]"22.5.0") {
  Fail "Node.js $NodeVersion is too old; the built-in node:sqlite module needs 22.5 or newer."
}
$Npm = Join-Path (Split-Path -Parent $Node) "npm.cmd"
if (-not (Test-Path $Npm)) { $Npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source }
if (-not $Npm) { Fail "npm was not found next to node.exe." }

$Caddy = Join-Path $Root "caddy\caddy.exe"
if (-not (Test-Path $Caddy)) {
  $caddyCommand = Get-Command caddy.exe -ErrorAction SilentlyContinue
  if ($caddyCommand) { $Caddy = $caddyCommand.Source }
}
if ($Domain -and -not (Test-Path $Caddy)) {
  Fail "Caddy is required for -Domain. Use the packaged Windows installer, or put caddy.exe in $Root\caddy."
}

Push-Location $Root
try {
  $prebuilt = (Test-Path (Join-Path $Root "dist\server\index.js")) -and (Test-Path (Join-Path $Root "node_modules"))
  if ($SkipBuild -or $prebuilt) {
    if (-not (Test-Path (Join-Path $Root "dist\server\index.js"))) {
      Fail "No built server found. Run 'npm install' and 'npm run build' first, or omit -SkipBuild."
    }
    Write-Host "==> Using the built server in dist\ (no rebuild)"
  } else {
    Write-Host "==> Installing dependencies"
    & $Npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { & $Npm install --no-audit --no-fund }
    if ($LASTEXITCODE -ne 0) { Fail "npm could not install dependencies." }

    Write-Host "==> Building the server and web client"
    & $Npm run build
    if ($LASTEXITCODE -ne 0) { Fail "The build failed. See the output above." }
  }
} finally {
  Pop-Location
}

if ($NoStartup) {
  Write-Host "==> Skipping the startup task (-NoStartup)"
} else {
  Write-Host "==> Registering the startup task"

  # A hidden VBScript launcher keeps a console window from sitting on the desktop.
  # It also redirects the server log next to the database for troubleshooting.
  $launcherDir = Join-Path $env:LOCALAPPDATA "Family Command Center"
  New-Item -ItemType Directory -Force -Path $launcherDir | Out-Null
  $launcher = Join-Path $launcherDir "start-hidden.vbs"
  $logDir = if ($DataDir) { Join-Path $DataDir "logs" } else { Join-Path $Root "data\logs" }
  New-Item -ItemType Directory -Force -Path $logDir | Out-Null
  $log = Join-Path $logDir "server.log"
  $vbs = @(
    'Option Explicit',
    'Dim shell, node, script, logFile, fso',
    'Set shell = CreateObject("WScript.Shell")',
    "shell.Environment(""PROCESS"")(""FCC_PORT"") = ""$Port""",
    "shell.CurrentDirectory = ""$Root""",
    "node = ""$Node""",
    "script = ""$(Join-Path $Root 'dist\server\index.js')""",
    "logFile = ""$log""",
    'shell.Run "cmd /c " & Chr(34) & node & Chr(34) & " " & Chr(34) & script & Chr(34) & " >> " & Chr(34) & logFile & Chr(34) & " 2>&1", 0, False'
  )
  if ($DataDir) {
    $vbs = $vbs[0..3] + "shell.Environment(""PROCESS"")(""FCC_DATA_DIR"") = ""$DataDir""" + $vbs[4..($vbs.Count - 1)]
  }
  if ($Domain) {
    $httpsLines = @(
      "shell.Environment(""PROCESS"")(""FCC_TRUST_PROXY"") = ""1""",
      "shell.Environment(""PROCESS"")(""FCC_HTTPS_DOMAIN"") = ""$Domain""",
      "shell.Environment(""PROCESS"")(""FCC_HTTPS_EMAIL"") = ""$HttpsEmail""",
      "shell.Environment(""PROCESS"")(""FCC_HTTPS_PORT"") = ""$HttpsPort""",
      "shell.Environment(""PROCESS"")(""FCC_HTTP_PORT"") = ""$HttpPort""",
      "shell.Environment(""PROCESS"")(""FCC_CADDY_BIN"") = ""$Caddy""",
      "shell.Environment(""PROCESS"")(""FCC_PUBLIC_URL"") = ""https://$Domain""",
      "shell.Environment(""PROCESS"")(""FCC_ALLOWED_ORIGINS"") = ""https://$Domain,https://$Domain`:$HttpsPort"""
    )
    $vbs = $vbs[0..($vbs.Count - 2)] + $httpsLines + $vbs[($vbs.Count - 1)]
  }
  Set-Content -Path $launcher -Value $vbs -Encoding ASCII

  $action = New-ScheduledTaskAction -Execute (Join-Path $env:WINDIR "System32\wscript.exe") -Argument "//B //NoLogo `"$launcher`""
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Stop-RunningServer
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
    -Description "Serves Family Command Center on this PC for the household." | Out-Null
  Start-ScheduledTask -TaskName $TaskName

  Write-Host "==> Creating the Start Menu shortcut"
  New-Item -ItemType Directory -Force -Path $StartMenu | Out-Null
  $shell = New-Object -ComObject WScript.Shell
  $link = $shell.CreateShortcut($Shortcut)
  $link.TargetPath = "http://localhost:$Port"
  $link.Description = "Open Family Command Center"
  $link.Save()
}

# Windows Firewall needs elevation; offer the command rather than failing install.
$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($isAdmin) {
  try {
    if (-not (Get-NetFirewallRule -DisplayName $TaskName -ErrorAction SilentlyContinue)) {
      $ports = if ($Domain) { @($Port, $HttpsPort, $HttpPort) } else { @($Port) }
      New-NetFirewallRule -DisplayName $TaskName -Direction Inbound -Protocol TCP -LocalPort ($ports -join ',') -Action Allow | Out-Null
      Write-Host "==> Allowed ports $($ports -join ', ') through Windows Firewall"
    }
    $discoveryRule = "$TaskName local discovery"
    if (-not (Get-NetFirewallRule -DisplayName $discoveryRule -ErrorAction SilentlyContinue)) {
      New-NetFirewallRule -DisplayName $discoveryRule -Direction Inbound -Protocol UDP -LocalPort 5353 -RemoteAddress LocalSubnet -Profile Private -Action Allow | Out-Null
      Write-Host "==> Allowed local FCC discovery on private networks"
    }
  } catch {
    Write-Host "==> Could not add the firewall rule; add it manually if other devices cannot connect." -ForegroundColor Yellow
  }
} else {
  Write-Host "==> Not running as administrator, so Windows Firewall was not changed."
  Write-Host "    If phones or the TV cannot reach this PC, run this once in an admin PowerShell:"
  $firewallPorts = if ($Domain) { "$Port,$HttpsPort,$HttpPort" } else { "$Port" }
  Write-Host "    New-NetFirewallRule -DisplayName `"$TaskName`" -Direction Inbound -Protocol TCP -LocalPort $firewallPorts -Action Allow"
  Write-Host "    For local discovery on a trusted private home network:"
  Write-Host "    New-NetFirewallRule -DisplayName `"$TaskName local discovery`" -Direction Inbound -Protocol UDP -LocalPort 5353 -RemoteAddress LocalSubnet -Profile Private -Action Allow"
}

# Give the server a moment, then report the real addresses.
$ready = $false
for ($attempt = 0; $attempt -lt 20; $attempt += 1) {
  Start-Sleep -Milliseconds 500
  try {
    $health = Invoke-WebRequest -UseBasicParsing -Uri "http://localhost:$Port/api/health" -TimeoutSec 2
    if ($health.StatusCode -eq 200) { $ready = $true; break }
  } catch { }
}

$lanIp = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" -and $_.PrefixOrigin -ne "WellKnown" } |
  Select-Object -First 1 -ExpandProperty IPAddress)

Write-Host ""
if ($ready) {
  Write-Host "Family Command Center is installed and running." -ForegroundColor Green
} else {
  Write-Host "The task is registered, but the server has not answered yet." -ForegroundColor Yellow
  Write-Host "Check Task Scheduler -> $TaskName, or run: $Node `"$(Join-Path $Root 'dist\server\index.js')`""
}
if ($Domain) {
  Write-Host "  Public: https://$Domain"
  Write-Host "  LAN:    https://${Domain}:$HttpsPort"
  Write-Host "  Internal HTTP: http://localhost:$Port (not exposed)"
  Write-Host "  Forward external TCP 80 to $HttpPort and TCP 443 to $HttpsPort on this PC."
} else {
  Write-Host "  Local: http://localhost:$Port"
  if ($lanIp) { Write-Host "  LAN:   http://${lanIp}:$Port" }
}
Write-Host "  Data:  $(Join-Path $Root 'data')"
Write-Host "  Log:   $(Join-Path $Root 'data\logs\server.log')"
Write-Host "  Stop:  Stop-ScheduledTask -TaskName `"$TaskName`""
Write-Host ""
Write-Host "Open the address on a phone, tablet or TV browser to finish setup."
if (-not $NoStartup) {
  if ($Domain) { Start-Process "https://${Domain}:$HttpsPort" } else { Start-Process "http://localhost:$Port" }
}
