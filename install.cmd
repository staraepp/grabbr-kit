@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install-windows.ps1" %*
if errorlevel 1 (
  echo GRABBR setup failed. See the error above.
  pause
  exit /b 1
)
pause
