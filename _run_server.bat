@echo off
:: Pixel Perfect local server launcher
:: Backend API: 3001
:: Vite dashboard: 5173

if exist "%~dp0bin\nodejs" set "PATH=%~dp0bin\nodejs;%PATH%"
if exist "C:\Program Files\nodejs" set "PATH=C:\Program Files\nodejs;%PATH%"

pushd "%~dp0server"
set ENABLE_RTMP=true
set RTMP_HTTP_PORT=8009
set RTMP_PORT=1935
set PORT=3001
set NODE_ENV=development

echo.
echo ============================================
echo   LOYADHAM PIXEL PERFECT
echo   Backend API: http://localhost:3001
echo   Dashboard:   http://localhost:5173
echo ============================================
echo.

node server.js
pause
popd
