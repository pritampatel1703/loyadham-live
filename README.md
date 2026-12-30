# Loyadham Pixel Perfect — Broadcast Production Platform

Real-time multi-camera broadcast production and event coordination system featuring:
- Live RTMP ingestion from DJI Drones, GoPro, and vMix / OBS.
- WebRTC & RTMP live low-latency preview player.
- Instant Cloudflare Public Tunnel generation with QR Code for mobile camera operators on 4G/5G.
- PTZ camera controls, ATEM switcher integration, and live tally indicators.
- Offline memory mode fallback when PostgreSQL is not present.

---

## 🚀 Running on ANY Windows PC (Zero-Setup)

You can copy this folder or run directly from an external drive on any Windows PC.

### Starting the Event
Simply double-click:
```
start_event.bat
```
- **Auto-Detection & Auto-Install**: If the PC is missing Node.js, dependencies, or Cloudflare Tunnel, `start_event.bat` automatically downloads, installs, and configures everything in the background without needing Administrator privileges.
- Starts the backend API on port `3001` and the dashboard on port `5173`.
- Starts a Cloudflare Quick Tunnel and waits until its hostname resolves and the public dashboard responds before saving the share link or displaying its QR code. Cloudflare can take several minutes to publish a new Quick Tunnel hostname; keep the startup window open while it verifies the same tunnel.
- Quick Tunnel hostnames are temporary and change after a new tunnel is created. Reuse the current link printed by the startup window rather than a link from an earlier run.

### Stopping the Event
To cleanly terminate the server, tunnel, and release network ports (3001, 5173, 8009, 1935):
```
stop_event.bat
```

---

## 📡 Network Ports Used
- `3001`: Backend REST API
- `5173`: Vite Web Dashboard
- `8009`: RTMP-FLV HTTP stream proxy
- `1935`: RTMP Camera ingestion port (DJI, GoPro, vMix)
