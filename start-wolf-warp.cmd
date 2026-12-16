@echo off
setlocal
cd /d "%~dp0"
set "VENV=wolf-warp\.venv\Scripts\python.exe"
if exist "%VENV%" goto deps
python -c "import sys; assert (3,11) <= sys.version_info[:2] <= (3,13)" >nul 2>nul
if not errorlevel 1 goto python_found
py -3.12 -c "import sys" >nul 2>nul
if not errorlevel 1 goto py312
py -3.11 -c "import sys" >nul 2>nul
if not errorlevel 1 goto py311
echo Python 3.11, 3.12 or 3.13 not found.
goto failed
:python_found
python -m venv "wolf-warp\.venv"
goto created
:py312
py -3.12 -m venv "wolf-warp\.venv"
goto created
:py311
py -3.11 -m venv "wolf-warp\.venv"
:created
if errorlevel 1 goto failed
:deps
"%VENV%" --version
if errorlevel 1 goto failed
"%VENV%" -c "import numpy, scipy, tqdm" >nul 2>nul
if not errorlevel 1 goto run
echo Installing NumPy, SciPy and tqdm...
"%VENV%" -m pip install --only-binary=:all: -r "wolf-warp\requirements.txt"
if errorlevel 1 goto failed
:run
"%VENV%" "wolf-warp\server.py"
if errorlevel 1 goto failed
exit /b 0
:failed
echo Wolf Warp startup failed. See the error above.
pause
exit /b 1
