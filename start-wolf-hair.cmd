@echo off
setlocal
cd /d "%~dp0"
set "PY=wolf-warp\.venv\Scripts\python.exe"
if not exist "%PY%" (
  echo Run start-wolf-warp.cmd first to create the Python environment.
  pause
  exit /b 1
)
"%PY%" "wolf-hair\author.py"
if errorlevel 1 echo Hair generation failed. See the error above.
pause
