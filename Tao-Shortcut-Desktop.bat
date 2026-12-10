@echo off
chcp 65001 >nul
title Tao Shortcut CineGit tren Desktop
cd /d "%~dp0"

set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ws = New-Object -ComObject WScript.Shell; " ^
  "$desktop = [Environment]::GetFolderPath('Desktop'); " ^
  "$lnkPath = Join-Path $desktop 'CineGit.lnk'; " ^
  "$sc = $ws.CreateShortcut($lnkPath); " ^
  "$sc.TargetPath = Join-Path '%APP_DIR%' 'CineGit.bat'; " ^
  "$sc.WorkingDirectory = '%APP_DIR%'; " ^
  "$sc.IconLocation = \"$env:SystemRoot\System32\imageres.dll,102\"; " ^
  "$sc.Description = 'Mo server xem phim CineGit'; " ^
  "$sc.Save(); " ^
  "Write-Host ('Da tao shortcut thanh cong tai: ' + $lnkPath)"

echo.
pause
