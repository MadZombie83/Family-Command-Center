Option Explicit
' Stops this installation's Node server and Caddy before an in-place upgrade.
' The installer extracts this helper to its temporary folder and passes the app
' directory explicitly, so it also works when the previous version's stop.vbs
' had a different Caddy path or the uninstall registry entry is missing.
Dim fso, shell, appDir, dataDir, scriptPath, service, processes, process
Dim tokenFile, tokenStream, token, request

If WScript.Arguments.Count < 1 Then WScript.Quit 1
appDir = WScript.Arguments(0)
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

dataDir = fso.GetParentFolderName(appDir) & "\data"
scriptPath = LCase(appDir & "\dist\server\index.js")

' Ask the supervisor to stop its child gracefully first. Killing only node.exe
' would make the supervisor restart it while the installer is replacing files.
On Error Resume Next
If fso.FileExists(dataDir & "\control.token") Then
  Set tokenStream = fso.OpenTextFile(dataDir & "\control.token", 1)
  token = Trim(tokenStream.ReadAll)
  tokenStream.Close
  If token <> "" Then
    Set request = CreateObject("MSXML2.ServerXMLHTTP.6.0")
    request.Open "POST", "http://127.0.0.1:8124/shutdown", False
    request.setRequestHeader "x-fcc-control-token", token
    request.Send
    WScript.Sleep 1200
  End If
End If
Err.Clear

Set service = GetObject("winmgmts:\\.\root\cimv2")
Set processes = service.ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name='node.exe'")
For Each process In processes
  If Not IsNull(process.CommandLine) Then
    If InStr(LCase(process.CommandLine), scriptPath) > 0 Or InStr(LCase(process.CommandLine), LCase(appDir & "\dist\server\supervisor.js")) > 0 Then
      process.Terminate
    End If
  End If
Next

' Remove the notification-area companion too; it would hold an icon for an
' installation that is about to be replaced.
Set processes = service.ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name='powershell.exe'")
For Each process In processes
  If Not IsNull(process.CommandLine) Then
    If InStr(LCase(process.CommandLine), LCase(appDir & "\fcc-tray.ps1")) > 0 Then process.Terminate
  End If
Next

' Caddy runs as a child of Node, but terminating Node does not necessarily
' terminate Caddy on Windows. Match only the copy using this app's data folder.
Set processes = service.ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name='caddy.exe'")
For Each process In processes
  If Not IsNull(process.CommandLine) Then
    If InStr(LCase(process.CommandLine), LCase(dataDir & "\caddy")) > 0 Then
      process.Terminate
    End If
  End If
Next
On Error GoTo 0
