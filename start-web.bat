@echo off
title NomCherry Cafe - Web System
echo ========================================================
echo   NOMCHERRY CAFE - SISTEM PEMESANAN DAN KASIR WEB
echo   Source Utama (Git): ProjekCafePBO\nomcherry-web
echo ========================================================
echo.
echo Membuka aplikasi di browser (http://localhost:3000)...
cd /d "%~dp0nomcherry-web"
start http://localhost:3000
if /I "%~1"=="--demo" (
  call npm run start:demo
) else (
  call npm start
)
pause
