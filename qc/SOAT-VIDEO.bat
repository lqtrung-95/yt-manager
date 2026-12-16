@echo off
chcp 65001 >nul
title QC-VIDEO
where node >nul 2>nul || set "PATH=%PATH%;C:\Program Files\nodejs"
node "%~dp0qc.js" %*
echo.
pause
