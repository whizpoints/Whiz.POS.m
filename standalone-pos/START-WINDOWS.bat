@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required. Install Node 20 or newer from https://nodejs.org and run this file again.
  pause
  exit /b 1
)

if not exist "node_modules\electron" (
  echo Installing WhizPoint POS dependencies...
  call npm install
  if errorlevel 1 (
    echo Dependency installation failed.
    pause
    exit /b 1
  )
)

echo Starting WhizPoint POS...
call npm start
if errorlevel 1 pause
