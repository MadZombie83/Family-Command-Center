param(
  [Parameter(Mandatory = $true)][string]$AppDir,
  [Parameter(Mandatory = $true)][string]$DataDir,
  [int]$ControlPort = 8124
)

# A small notification-area companion for the Windows installer. The Node
# supervisor owns the server; this script only presents the same controls as
# the Linux tray and the browser's Server setup page.
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$mutex = New-Object System.Threading.Mutex($false, "FamilyCommandCenterTray")
if (-not $mutex.WaitOne(0)) { exit 0 }

$tokenFile = Join-Path $DataDir "control.token"
$iconFile = Join-Path $AppDir "family-command-center.ico"
$appUrl = "http://localhost:8123"

function Get-Token {
  if (Test-Path $tokenFile) { return (Get-Content $tokenFile -Raw).Trim() }
  return ""
}

function Invoke-Control([string]$Action) {
  $token = Get-Token
  if (-not $token) { throw "The server manager is not ready yet." }
  return Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$ControlPort/$Action" -Headers @{ "x-fcc-control-token" = $token } -TimeoutSec 35
}

function Get-ServerStatus {
  $token = Get-Token
  if (-not $token) { return $null }
  try {
    return Invoke-RestMethod -Method Get -Uri "http://127.0.0.1:$ControlPort/status" -Headers @{ "x-fcc-control-token" = $token } -TimeoutSec 2
  } catch {
    return $null
  }
}

$notify = New-Object System.Windows.Forms.NotifyIcon
if (Test-Path $iconFile) {
  $notify.Icon = New-Object -TypeName System.Drawing.Icon -ArgumentList $iconFile
} else {
  $notify.Icon = [System.Drawing.SystemIcons]::Application
}
$notify.Text = "Family Command Center"
$notify.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$openItem = $menu.Items.Add("Open Family Command Center")
$settingsItem = $menu.Items.Add("Server && Caddy settings...")
$menu.Items.Add("-") | Out-Null
$statusItem = $menu.Items.Add("Checking server...")
$statusItem.Enabled = $false
$startItem = $menu.Items.Add("Start server")
$stopItem = $menu.Items.Add("Stop server")
$restartItem = $menu.Items.Add("Restart server")
$menu.Items.Add("-") | Out-Null
$exitItem = $menu.Items.Add("Close tray (server keeps running)")
$stopExitItem = $menu.Items.Add("Stop server and close tray")

function Open-App([string]$Path = "") {
  Start-Process ($appUrl + $Path) | Out-Null
}

$openItem.Add_Click({ Open-App })
$settingsItem.Add_Click({ Open-App "/settings/network" })
$startItem.Add_Click({
  try { Invoke-Control "start" | Out-Null } catch { [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, "Family Command Center") | Out-Null }
  Refresh-Tray
})
$stopItem.Add_Click({
  try { Invoke-Control "stop" | Out-Null } catch { [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, "Family Command Center") | Out-Null }
  Refresh-Tray
})
$restartItem.Add_Click({
  try { Invoke-Control "restart" | Out-Null } catch { [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, "Family Command Center") | Out-Null }
  Refresh-Tray
})
$exitItem.Add_Click({
  $notify.Visible = $false
  $notify.Dispose()
  [System.Windows.Forms.Application]::Exit()
})
$stopExitItem.Add_Click({
  try { Invoke-Control "stop" | Out-Null } catch { }
  $notify.Visible = $false
  $notify.Dispose()
  [System.Windows.Forms.Application]::Exit()
})
$notify.ContextMenuStrip = $menu
$notify.add_DoubleClick({ Open-App })

function Refresh-Tray {
  $state = Get-ServerStatus
  if ($null -eq $state) {
    $statusItem.Text = "Server manager: starting..."
    $startItem.Enabled = $false
    $stopItem.Enabled = $false
    $restartItem.Enabled = $false
    return
  }
  $running = [bool]$state.health
  $statusItem.Text = if ($running) { "Server: running" } else { "Server: $($state.state)" }
  $startItem.Enabled = -not $running
  $stopItem.Enabled = $running
  $restartItem.Enabled = $running
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 5000
$timer.Add_Tick({ Refresh-Tray })
$timer.Start()
Refresh-Tray

[System.Windows.Forms.Application]::Run()
$timer.Stop()
$notify.Visible = $false
$notify.Dispose()
$mutex.ReleaseMutex()
