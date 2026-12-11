param(
  [switch]$Remove,
  [string]$AppDir = $PSScriptRoot
)

# Registers (or removes) the per-user logon task that starts the supervised
# service. The installer calls this after copying files; the uninstaller calls it
# with -Remove.
#
# The task definition is written as XML and created with schtasks so that the
# settings the launcher depends on are all present:
#   - trigger: at sign-in for this user (a Startup-folder shortcut is what
#     Windows silently disables after an unclean shutdown, so it cannot be the
#     only path)
#   - StartWhenAvailable: a missed run starts as soon as the PC is up again
#   - no execution time limit: the service runs for the whole session
#   - restart on failure 3x, hidden window, single instance
$ErrorActionPreference = 'Stop'

$taskName = 'Family Command Center'
$service = Join-Path $AppDir 'fcc-service.ps1'

if ($Remove) {
  & schtasks.exe /delete /tn $taskName /f 2>&1 | Out-Null
  exit 0
}

$sid = (New-Object System.Security.Principal.NTAccount($env:USERNAME)).Translate([System.Security.Principal.SecurityIdentifier]).Value
$arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $service + '"'

$xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Keeps the Family Command Center household server running and starts it at sign-in.</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>$sid</UserId>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>$sid</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>3</Count>
    </RestartOnFailure>
    <Enabled>true</Enabled>
    <Hidden>true</Hidden>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>powershell.exe</Command>
      <Arguments>$arguments</Arguments>
      <WorkingDirectory>$AppDir</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
"@

$xmlPath = Join-Path $env:TEMP 'family-command-center-task.xml'
Set-Content -Path $xmlPath -Value $xml -Encoding Unicode
& schtasks.exe /create /tn $taskName /xml $xmlPath /f 2>&1 | Out-Null
$result = $LASTEXITCODE
Remove-Item $xmlPath -Force -ErrorAction SilentlyContinue
exit $result
