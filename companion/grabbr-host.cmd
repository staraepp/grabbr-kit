@echo off
setlocal
set "PYTHONUNBUFFERED=1"
set "PYTHONDONTWRITEBYTECODE=1"
"%~dp0..\venv\Scripts\python.exe" "%~dp0grabbr_host.py" %*
exit /b %errorlevel%
