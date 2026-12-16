@echo off
cd /d "%~dp0"
if not defined FASHIONCRAFT_CLI (
  if exist "..\fashioncraft\fashioncraft-cli.exe" set "FASHIONCRAFT_CLI=%~dp0..\fashioncraft\fashioncraft-cli.exe"
)
if not defined FASHIONCRAFT_CLI (
  if exist "..\fashioncraft\FashionCraft\fashioncraft-cli.exe" set "FASHIONCRAFT_CLI=%~dp0..\fashioncraft\FashionCraft\fashioncraft-cli.exe"
)
if not defined FASHIONCRAFT_CLI (
  echo Enter full path to fashioncraft-cli.exe from the portable folder:
  set /p FASHIONCRAFT_CLI="CLI path: "
)
node wolf-cloth\server.mjs
pause
