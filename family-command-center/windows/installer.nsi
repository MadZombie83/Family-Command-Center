Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!include "nsDialogs.nsh"

!ifndef PAYLOAD
  !error "PAYLOAD is required"
!endif
!ifndef NODE_EXE
  !error "NODE_EXE is required"
!endif
!ifndef PROJECT
  !error "PROJECT is required"
!endif
!ifndef OUTPUT
  !error "OUTPUT is required"
!endif
!ifndef VERSION
  !define VERSION "1.0.0"
!endif

Name "Family Command Center"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Family Command Center\app"
InstallDirRegKey HKCU "Software\FamilyCommandCenter" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64
Icon "${PROJECT}\windows\family-command-center.ico"
UninstallIcon "${PROJECT}\windows\family-command-center.ico"
ShowInstDetails show
ShowUninstDetails show
BrandingText "Family Command Center"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Family Command Center"
VIAddVersionKey "FileDescription" "Family Command Center installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "CompanyName" "Family Command Center"
VIAddVersionKey "LegalCopyright" "Family Command Center contributors"

!define MUI_ICON "${PROJECT}\windows\family-command-center.ico"
!define MUI_UNICON "${PROJECT}\windows\family-command-center.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Install Family Command Center"
!define MUI_WELCOMEPAGE_TEXT "This installs the complete household server and its private Node runtime. No Node.js, PowerShell or command prompt is needed. Windows 10 or 11 is required. Running it over an existing install upgrades in place and keeps your household data."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
Page custom HttpsPageCreate HttpsPageLeave
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "Family Command Center is installed"
!define MUI_FINISHPAGE_TEXT "The server starts automatically when you sign in. Use the Family Command Center shortcut on the desktop or Start menu to open it."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Open Family Command Center"
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchApp
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Var WasInstalled
Var HadExisting

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Family Command Center requires 64-bit Windows 10 or 11."
    Abort
  ${EndIf}
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "Family Command Center requires Windows 10 or later."
    Abort
  ${EndIf}

  ; Re-running the installer is the supported upgrade path. Read the existing
  ; version so the user knows this is an upgrade, not a second installation.
  StrCpy $HadExisting "0"
  ReadRegStr $WasInstalled HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\FamilyCommandCenter" "DisplayVersion"
  ${If} $WasInstalled != ""
    StrCpy $HadExisting "1"
  ${ElseIf} ${FileExists} "$INSTDIR\launcher.vbs"
    ; A previous install whose uninstall entry was removed still needs an
    ; in-place upgrade rather than an overwrite of running files.
    StrCpy $HadExisting "1"
  ${EndIf}
  ${If} $HadExisting == "1"
    ${If} $WasInstalled != ""
      StrCpy $0 "Family Command Center $WasInstalled is already installed. This will upgrade it to ${VERSION} and keep your household data. There is no need to uninstall the old version first."
    ${Else}
      StrCpy $0 "An existing Family Command Center installation was found. This will upgrade it to ${VERSION} and keep your household data."
    ${EndIf}
    IfSilent +2
    MessageBox MB_OK|MB_ICONINFORMATION "$0"
  ${EndIf}
FunctionEnd

Function LaunchApp
  Exec '"$SYSDIR\wscript.exe" //B //NoLogo "$INSTDIR\launcher.vbs"'
FunctionEnd

Var HttpsDomain
Var HttpsEmail
Var HttpsDomainField
Var HttpsEmailField

Function HttpsPageCreate
  !insertmacro MUI_HEADER_TEXT "Public HTTPS (optional)" "Use a domain name for trusted HTTPS on phones and TVs"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 28u "Family Command Center can obtain and renew a free certificate automatically. Enter a public DNS name that points to this PC. On a new install, leaving this blank keeps the simple HTTP setup. On an upgrade, leaving it blank keeps the existing domain. Caddy is included; no proxy configuration is needed."
  Pop $0
  ${NSD_CreateLabel} 0 38u 100% 12u "Domain name (for example family.example.com):"
  Pop $0
  ${NSD_CreateText} 0 50u 100% 14u "$HttpsDomain"
  Pop $HttpsDomainField
  ${NSD_CreateLabel} 0 74u 100% 12u "Certificate email (optional, used by Let's Encrypt):"
  Pop $0
  ${NSD_CreateText} 0 86u 100% 14u "$HttpsEmail"
  Pop $HttpsEmailField
  ${NSD_CreateLabel} 0 108u 100% 34u "Forward external TCP 80 to this PC's port 8080 and external TCP 443 to port 8443. On the home network use https://your-domain:8443."
  Pop $0
  nsDialogs::Show
FunctionEnd

Function HttpsPageLeave
  ${NSD_GetText} $HttpsDomainField $HttpsDomain
  ${NSD_GetText} $HttpsEmailField $HttpsEmail
FunctionEnd

Section "Family Command Center" SEC_MAIN
  SectionIn RO

  ; Stop the old server before replacing node.exe or its loaded files. The
  ; household database lives beside the app folder, not inside it, so it is
  ; deliberately left untouched. Use a helper from the installer's temporary
  ; folder so an older stop.vbs or a missing registry entry cannot leave Caddy
  ; holding port 8443 or a locked caddy.exe behind.
  ${If} $HadExisting == "1"
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File /oname=stop-install.vbs "${PROJECT}\windows\stop-install.vbs"
    ExecWait '"$SYSDIR\wscript.exe" //B //NoLogo "$PLUGINSDIR\stop-install.vbs" "$INSTDIR"'
    Sleep 1500
  ${EndIf}

  SetOutPath "$INSTDIR"
  SetOverwrite on
  File /r "${PAYLOAD}\*.*"
  File "${NODE_EXE}"
  File "${PROJECT}\windows\launcher.vbs"
  File "${PROJECT}\windows\fcc-tray.ps1"
  File "${PROJECT}\windows\stop.vbs"
  File "${PROJECT}\windows\fcc-service.ps1"
  File "${PROJECT}\windows\fcc-task.ps1"
  File "${PROJECT}\windows\family-command-center.ico"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  !ifdef CADDY_EXE
    CreateDirectory "$INSTDIR\caddy"
    File /oname=caddy\caddy.exe "${CADDY_EXE}"
  !endif

  ; The launcher reads this file on every start. Keeping it in data means a
  ; reinstall does not lose the chosen domain or the Caddy certificate store.
  ${If} $HttpsDomain != ""
    CreateDirectory "$INSTDIR\..\data"
    FileOpen $0 "$INSTDIR\..\data\https.env" w
    FileWrite $0 "FCC_HTTPS_DOMAIN=$HttpsDomain$\r$\n"
    ${If} $HttpsEmail != ""
      FileWrite $0 "FCC_HTTPS_EMAIL=$HttpsEmail$\r$\n"
    ${EndIf}
    FileWrite $0 "FCC_HTTPS_PORT=8443$\r$\n"
    FileWrite $0 "FCC_HTTP_PORT=8080$\r$\n"
    FileWrite $0 "FCC_TRUST_PROXY=1$\r$\n"
    FileClose $0
  ${EndIf}

  CreateDirectory "$SMPROGRAMS\Family Command Center"
  CreateShortCut "$SMPROGRAMS\Family Command Center\Family Command Center.lnk" "$SYSDIR\wscript.exe" '//B //NoLogo "$INSTDIR\launcher.vbs"' "$INSTDIR\family-command-center.ico"
  CreateShortCut "$SMPROGRAMS\Family Command Center\Open in browser.lnk" "$SYSDIR\wscript.exe" '//B //NoLogo "$INSTDIR\launcher.vbs"' "$INSTDIR\family-command-center.ico"
  CreateShortCut "$SMPROGRAMS\Family Command Center\Server setup (HTTPS & Caddy).lnk" "$SYSDIR\wscript.exe" '//B //NoLogo "$INSTDIR\launcher.vbs" --settings' "$INSTDIR\family-command-center.ico"
  CreateShortCut "$SMPROGRAMS\Family Command Center\Uninstall Family Command Center.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\family-command-center.ico"
  CreateShortCut "$DESKTOP\Family Command Center.lnk" "$SYSDIR\wscript.exe" '//B //NoLogo "$INSTDIR\launcher.vbs"' "$INSTDIR\family-command-center.ico"
  CreateShortCut "$SMSTARTUP\Family Command Center.lnk" "$SYSDIR\wscript.exe" '//B //NoLogo "$INSTDIR\launcher.vbs"' "$INSTDIR\family-command-center.ico"

  ; The Startup shortcut above is only a fallback: Windows can silently disable
  ; Startup entries after an unclean shutdown. The scheduled task starts the
  ; supervised service at sign-in, runs even after a missed start, has no time
  ; limit, restarts on failure and keeps the server up for the whole session.
  DetailPrint "Registering the Family Command Center logon task"
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\fcc-task.ps1"'
  Pop $0
  ${If} $0 != "0"
    DetailPrint "The logon task could not be registered ($0); the Startup shortcut will start the server instead."
  ${EndIf}

  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\FamilyCommandCenter" "DisplayName" "Family Command Center"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\FamilyCommandCenter" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\FamilyCommandCenter" "InstallVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\FamilyCommandCenter" "Publisher" "Family Command Center"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\FamilyCommandCenter" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\FamilyCommandCenter" "DisplayIcon" "$INSTDIR\family-command-center.ico"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\FamilyCommandCenter" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\FamilyCommandCenter" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\FamilyCommandCenter" "NoRepair" 1
  WriteRegStr HKCU "Software\FamilyCommandCenter" "InstallDir" "$INSTDIR"

  ; An upgrade should leave the household server running, even when the
  ; installer was started silently. The launcher detects an existing server
  ; and opens the browser rather than starting a duplicate.
  ${If} $HadExisting == "1"
    ; Start the upgraded server now, but let the Finish page open the browser.
    ; This also makes silent upgrades restart the server without a browser tab.
    Exec '"$SYSDIR\wscript.exe" //B //NoLogo "$INSTDIR\launcher.vbs" --no-browser'
  ${EndIf}
SectionEnd

Section "Uninstall"
  ; Remove the logon task before stopping the server so it cannot restart it.
  ${If} ${FileExists} "$INSTDIR\fcc-task.ps1"
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\fcc-task.ps1" -Remove'
    Pop $0
  ${EndIf}
  ExecWait '"$SYSDIR\wscript.exe" //B //NoLogo "$INSTDIR\stop.vbs"'
  Sleep 1500

  ; Keep the household database by default, but let the person uninstalling
  ; make a clean removal of the server data too. The launcher stores data next
  ; to the app folder ($INSTDIR\..\data), so this follows a custom install path.
  MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 \
    "Do you also want to permanently delete all Family Command Center data?$\r$\n$\r$\nThis removes the household database, profiles, uploads, backups and logs. It cannot be undone.$\r$\n$\r$\nChoose No to remove the app but keep your data for a future reinstall." \
    /SD IDNO IDNO keepData
  DetailPrint "Deleting Family Command Center household data"
  RMDir /r "$INSTDIR\..\data"
  RMDir "$INSTDIR\.."
keepData:

  Delete "$DESKTOP\Family Command Center.lnk"
  Delete "$SMSTARTUP\Family Command Center.lnk"
  Delete "$SMPROGRAMS\Family Command Center\Family Command Center.lnk"
  Delete "$SMPROGRAMS\Family Command Center\Open in browser.lnk"
  Delete "$SMPROGRAMS\Family Command Center\Server setup (HTTPS & Caddy).lnk"
  Delete "$SMPROGRAMS\Family Command Center\Uninstall Family Command Center.lnk"
  Delete "$INSTDIR\fcc-task.ps1"
  Delete "$INSTDIR\fcc-service.ps1"
  RMDir "$SMPROGRAMS\Family Command Center"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\FamilyCommandCenter"
  DeleteRegKey HKCU "Software\FamilyCommandCenter"
  RMDir /r "$INSTDIR"
  RMDir "$INSTDIR\.."
SectionEnd
