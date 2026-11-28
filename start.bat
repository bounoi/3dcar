@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Starting Block Drift local server...
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Please install Node.js and try again.
  pause
  exit /b 1
)
node serve.cjs
pause
