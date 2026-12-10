@echo off
chcp 65001 >nul
title CineGit — Server Xem Phim
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo [Loi] Chua cai dat Node.js. Vui long tai Node.js 22+ tai https://nodejs.org
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo Dang cai dat thu vien lan dau...
  call npm install --legacy-peer-deps
  if errorlevel 1 (
    echo [Loi] Cai dat thu vien that bai.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo Dang dong goi giao dien lan dau...
  call npm run build
  if errorlevel 1 (
    echo [Loi] Build that bai.
    pause
    exit /b 1
  )
)

echo.
echo Dang khoi dong CineGit tai http://localhost:3000 ...
echo Nhan Ctrl+C trong cua so nay de tat server.
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:3000"
node server.ts
pause
