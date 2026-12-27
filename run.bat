@echo off
setlocal
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=
if not exist "node_modules\electron\dist\electron.exe" (
  echo [INFO] Installing Electron binary...
  node "node_modules\electron\install.js"
)
start "" "node_modules\electron\dist\electron.exe" .
endlocal
