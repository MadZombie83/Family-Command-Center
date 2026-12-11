Option Explicit
' Starts the Family Command Center server and its tray icon, then opens the
' browser. The installer runs this at sign-in and every shortcut calls it again.
' No console window is shown.
'
' Starting has three independent fallbacks, because a launcher that gives up
' silently is indistinguishable from an install that did nothing:
'   1. ask a supervisor that is already running to start the server
'   2. start node.exe with the supervisor directly
'   3. start the supervised logon service (fcc-service.ps1)
' If none of them bring the server up, the last log lines are written to
' data\logs\launcher-error.txt and shown in the error dialog.
Dim shell, shellApp, fso, appDir, dataDir, logsDir, node, supervisor, tray, service
Dim logFile, reportFile, openUrl, settingsOnly, noBrowser, arg, command, started
Dim httpsFile, httpsStream, envLine, equalsAt

Set shell = CreateObject("WScript.Shell")
Set shellApp = CreateObject("Shell.Application")
Set fso = CreateObject("Scripting.FileSystemObject")

settingsOnly = False
noBrowser = False
For Each arg In WScript.Arguments
  If LCase(arg) = "--settings" Then settingsOnly = True
  If LCase(arg) = "--no-browser" Then noBrowser = True
Next

appDir = fso.GetParentFolderName(WScript.ScriptFullName)
dataDir = fso.GetParentFolderName(appDir) & "\data"
logsDir = dataDir & "\logs"
node = appDir & "\node.exe"
supervisor = appDir & "\dist\server\supervisor.js"
tray = appDir & "\fcc-tray.ps1"
service = appDir & "\fcc-service.ps1"
logFile = logsDir & "\server.log"
reportFile = logsDir & "\launcher-error.txt"

If Not fso.FolderExists(dataDir) Then fso.CreateFolder dataDir
If Not fso.FolderExists(logsDir) Then fso.CreateFolder logsDir

If Not fso.FileExists(node) Or Not fso.FileExists(supervisor) Then
  MsgBox "Family Command Center is incomplete. Run the installer again.", vbCritical, "Family Command Center"
  WScript.Quit 1
End If

' Read the current public HTTPS settings for the address we open. The Node
' supervisor independently reads the same file before it starts the server.
shell.Environment("PROCESS")("FCC_ROOT") = appDir
shell.Environment("PROCESS")("FCC_PORT") = "8123"
shell.Environment("PROCESS")("FCC_DATA_DIR") = dataDir
shell.Environment("PROCESS")("FCC_CONTROL_PORT") = "8124"
shell.CurrentDirectory = appDir

httpsFile = dataDir & "\https.env"
If fso.FileExists(httpsFile) Then
  Set httpsStream = fso.OpenTextFile(httpsFile, 1)
  Do Until httpsStream.AtEndOfStream
    envLine = Trim(httpsStream.ReadLine)
    If Len(envLine) > 0 And Left(envLine, 1) <> "#" Then
      equalsAt = InStr(envLine, "=")
      If equalsAt > 1 Then shell.Environment("PROCESS")(Left(envLine, equalsAt - 1)) = Mid(envLine, equalsAt + 1)
    End If
  Loop
  httpsStream.Close
End If

openUrl = "http://localhost:8123"
If settingsOnly Then openUrl = openUrl & "/settings/network"

Function Health()
  Dim request
  Health = False
  On Error Resume Next
  Set request = CreateObject("MSXML2.XMLHTTP")
  request.Open "GET", "http://127.0.0.1:8123/api/health", False
  request.Send
  If Err.Number = 0 And request.Status = 200 Then Health = True
  Err.Clear
  On Error GoTo 0
End Function

Function ControlPost(action)
  Dim token, tokenFile, request, stream
  ControlPost = False
  tokenFile = dataDir & "\control.token"
  If Not fso.FileExists(tokenFile) Then Exit Function
  Set stream = fso.OpenTextFile(tokenFile, 1)
  token = Trim(stream.ReadAll)
  stream.Close
  If token = "" Then Exit Function
  On Error Resume Next
  Set request = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  request.Open "POST", "http://127.0.0.1:8124/" & action, False
  request.setRequestHeader "x-fcc-control-token", token
  request.Send
  If Err.Number = 0 And request.Status >= 200 And request.Status < 300 Then ControlPost = True
  Err.Clear
  On Error GoTo 0
End Function

Function WaitOnline(seconds)
  Dim tries
  WaitOnline = False
  tries = 0
  Do While tries < seconds * 4
    WScript.Sleep 250
    If Health() Then
      WaitOnline = True
      Exit Function
    End If
    tries = tries + 1
  Loop
End Function

Sub StartNode()
  Dim runCommand
  runCommand = Chr(34) & node & Chr(34) & " " & Chr(34) & supervisor & Chr(34)
  On Error Resume Next
  shell.Run runCommand, 0, False
  Err.Clear
  On Error GoTo 0
End Sub

Sub StartService()
  Dim runCommand
  If Not fso.FileExists(service) Then Exit Sub
  runCommand = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File " & Chr(34) & service & Chr(34)
  On Error Resume Next
  shell.Run runCommand, 0, False
  Err.Clear
  On Error GoTo 0
End Sub

Sub StartTray()
  If Not fso.FileExists(tray) Then Exit Sub
  Dim runCommand
  runCommand = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File " & Chr(34) & tray & Chr(34) & _
    " -AppDir " & Chr(34) & appDir & Chr(34) & " -DataDir " & Chr(34) & dataDir & Chr(34)
  shell.Run runCommand, 0, False
End Sub

Sub WriteReport(reason)
  Dim report, tail, stream, file
  On Error Resume Next
  report = "Family Command Center launcher" & vbCrLf & _
    "time: " & Now & vbCrLf & _
    "reason: " & reason & vbCrLf & _
    "app: " & appDir & vbCrLf & _
    "data: " & dataDir & vbCrLf & _
    "control port 8124 reachable: " & ControlPost("status") & vbCrLf & vbCrLf & _
    "last lines of server.log:" & vbCrLf
  tail = ""
  If fso.FileExists(logFile) Then
    Set stream = fso.OpenTextFile(logFile, 1)
    tail = stream.ReadAll
    stream.Close
    If Len(tail) > 4000 Then tail = Right(tail, 4000)
  Else
    tail = "(no server.log was written - the supervisor never ran)"
  End If
  Set file = fso.CreateTextFile(reportFile, True)
  file.Write report & tail & vbCrLf
  file.Close
  Err.Clear
  On Error GoTo 0
End Sub

' Starting sequence. Each step waits for a real health response before the next
' one is skipped, so a supervisor that claims success but is not running (a
' stale control.token makes that possible) cannot leave the server down.
If Not Health() Then
  started = ControlPost("start")
  If Not Health() Then
    StartNode
    If Not WaitOnline(25) Then
      ' A stale manager holding the control port can refuse to start the child;
      ' ask it to restart, then fall back to the supervised service.
      started = ControlPost("restart")
      If Not WaitOnline(15) Then
        StartService
        started = WaitOnline(20)
      End If
    End If
  End If
End If

StartTray

If Not Health() Then
  Call WriteReport("the server did not answer its health check")
  MsgBox "Family Command Center could not start its server." & vbCrLf & vbCrLf & _
    "Details were written to:" & vbCrLf & reportFile & vbCrLf & vbCrLf & _
    "Double-click the Family Command Center shortcut to try again.", vbExclamation, "Family Command Center"
  WScript.Quit 1
End If

If Not noBrowser Then shellApp.ShellExecute openUrl
