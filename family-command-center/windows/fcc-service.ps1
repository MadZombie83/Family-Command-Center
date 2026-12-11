param(
  [string]$AppDir = $PSScriptRoot,
  [int]$MaxBackoffSeconds = 60
)

# Supervised background service for the Windows install.
#
# The installer registers this at sign-in as a scheduled task (StartWhenAvailable,
# no execution time limit, restart on failure). It owns the node supervisor:
# while the server is healthy it idles, and if the supervisor exits it starts it
# again with a capped backoff. It never opens a window and never opens a browser,
# so it is safe to run alongside the tray and the launcher; a second copy exits
# immediately through the mutex.
$ErrorActionPreference = 'Continue'

$dataDir = Join-Path (Split-Path -Parent $AppDir) 'data'
$logsDir = Join-Path $dataDir 'logs'
New-Item -ItemType Directory -Force -Path $logsDir | Out-Null
$serviceLog = Join-Path $logsDir 'service.log'
$node = Join-Path $AppDir 'node.exe'
$supervisor = Join-Path $AppDir 'dist\server\supervisor.js'

$env:FCC_ROOT = $AppDir
$env:FCC_DATA_DIR = $dataDir
$env:FCC_PORT = '8123'
$env:FCC_CONTROL_PORT = '8124'

function Write-ServiceLog([string]$message) {
  $line = "[{0}] {1}" -f (Get-Date).ToString('o'), $message
  Add-Content -Path $serviceLog -Value $line -ErrorAction SilentlyContinue
}

function Test-Health {
  try {
    return [bool](Invoke-RestMethod 'http://127.0.0.1:8123/api/health' -TimeoutSec 2).ok
  } catch {
    return $false
  }
}

$mutex = New-Object System.Threading.Mutex($false, 'FamilyCommandCenterService')
if (-not $mutex.WaitOne(0)) {
  Write-ServiceLog 'another service instance is already running; exiting'
  exit 0
}

Write-ServiceLog "service started (root $AppDir)"
$delay = 5

while ($true) {
  if (-not (Test-Path $node) -or -not (Test-Path $supervisor)) {
    Write-ServiceLog "missing node.exe or supervisor.js; waiting"
    Start-Sleep -Seconds 60
    continue
  }
  if (Test-Health) {
    # The tray, the launcher or a leftover process owns the server. Idle instead
    # of starting a second supervisor on the same control port.
    Start-Sleep -Seconds 20
    continue
  }
  Write-ServiceLog 'starting supervisor'
  $startedAt = Get-Date
  try {
    $process = Start-Process -FilePath $node -ArgumentList ('"' + $supervisor + '"') -WorkingDirectory $AppDir -WindowStyle Hidden -PassThru
    $process.WaitForExit()
    $ranFor = ((Get-Date) - $startedAt).TotalSeconds
    Write-ServiceLog ("supervisor exited after {0:N0}s (code {1})" -f $ranFor, $process.ExitCode)
    if ($ranFor -gt 60) { $delay = 5 } else { $delay = [Math]::Min($MaxBackoffSeconds, $delay * 2) }
  } catch {
    Write-ServiceLog ('failed to start supervisor: ' + $_.Exception.Message)
    $delay = [Math]::Min($MaxBackoffSeconds, $delay * 2)
  }
  Start-Sleep -Seconds $delay
}
