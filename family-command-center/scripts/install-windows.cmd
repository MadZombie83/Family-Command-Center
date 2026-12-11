@echo off
rem Double-click installer for Family Command Center on Windows.
rem Extra options are passed through, e.g.:
rem   install-windows.cmd -Port 9000
rem   install-windows.cmd -Uninstall
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-windows.ps1" %*
if errorlevel 1 (
  echo.
  echo Installation failed. Read the message above.
  pause
)
endlocal
