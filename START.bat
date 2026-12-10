@echo off
chcp 65001 >nul
cd /d "%~dp0"
title YouTube Manager
set "PATH=C:\Program Files\nodejs;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo Khong tim thay Node.js. Cai Node.js 18 tro len roi chay lai.
  pause
  exit /b 1
)
node server.js --open
pause
