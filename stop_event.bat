@echo off
color 0c
echo ===================================================
echo     LOYADHAM PIXEL PERFECT - STOPPING EVENT
echo ===================================================
echo.

echo [1/3] Stopping public tunnels (Tailscale Funnel / Cloudflare)...
if exist "C:\Program Files\Tailscale\tailscale.exe" (
    "C:\Program Files\Tailscale\tailscale.exe" funnel --https=443 off >nul 2>&1
) else (
    where tailscale.exe >nul 2>&1 && tailscale.exe funnel --https=443 off >nul 2>&1
)
taskkill /F /IM cloudflared.exe >nul 2>&1

echo [2/3] Stopping Vite and Node Servers...
taskkill /F /IM node.exe >nul 2>&1

echo [3/3] Clearing ports 3001, 5173, 8009, 1935...
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 3001,5173,8009,1935 -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }" >nul 2>&1

echo.
echo All event processes and servers have been stopped.
pause
