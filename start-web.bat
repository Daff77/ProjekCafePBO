@echo off
title NomCherry Cafe - Web System
echo ========================================================
echo   NOMCHERRY CAFE - SISTEM PEMESANAN DAN KASIR WEB
echo   Source Utama (Git): ProjekCafePBO\nomcherry-web
echo ========================================================
echo.
echo Membuka aplikasi di browser (port default 3000 atau sesuai PORT)...
cd /d "%~dp0nomcherry-web"
set "TARGET_PORT="
for /f "delims=" %%P in ('node -e "require('./src/config/env'); console.log(process.env.PORT || '3000')" 2^>nul') do set "TARGET_PORT=%%P"
if "%TARGET_PORT%"=="" set "TARGET_PORT=3000"
start http://localhost:%TARGET_PORT%
if /I "%~1"=="--demo" (
  call npm run start:demo
) else (
  call npm start
)
pause
