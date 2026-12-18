@echo off
cd /d "%~dp0"
set "PY=..\wolf-warp\.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=wolf-warp\.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=..\..\wolf-warp\.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=python"
"%PY%" setup.py --undo
pause
