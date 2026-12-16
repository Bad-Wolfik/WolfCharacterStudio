@echo off
setlocal
cd /d "%~dp0"
set "PY=wolf-warp\.venv\Scripts\python.exe"
if not exist "%PY%" (
 echo Run start-wolf-warp.cmd first.
 pause
 exit /b 1
)
"%PY%" -m pip install --only-binary=:all: "robust-laplacian>=1,<2"
if errorlevel 1 (
 echo Robust Laplacian unavailable. The tested graph fallback remains available.
) else (
 echo Installed. Restart Wolf Warp.
)
pause
