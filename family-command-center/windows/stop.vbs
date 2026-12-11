Option Explicit
' Stops only the Family Command Center node.exe, never unrelated Node processes.
Dim fso, shell, appDir, dataDir, scriptPath, service, processes, process
Dim tokenFile, tokenStream, token, request
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

appDir = fso.GetParentFolderName(WScript.ScriptFullName)
dataDir = fso.GetParentFolderName(appDir) & "\data"
scriptPath = LCase(appDir & "\dist\server\index.js")

' Ask the supervisor to stop its child gracefully first; otherwise it would
' restart the server while the installer or uninstaller is working.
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

Set processes = service.ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name='powershell.exe'")
For Each process In processes
  If Not IsNull(process.CommandLine) Then
    If InStr(LCase(process.CommandLine), LCase(appDir & "\fcc-tray.ps1")) > 0 Then process.Terminate
  End If
Next

' Caddy is a child of the node process. Terminate only the copy whose config
' lives under this app's data directory, never a system-wide Caddy.
Set processes = service.ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name='caddy.exe'")
For Each process In processes
  If Not IsNull(process.CommandLine) Then
    If InStr(LCase(process.CommandLine), LCase(dataDir & "\caddy")) > 0 Then
      process.Terminate
    End If
  End If
Next
On Error GoTo 0
