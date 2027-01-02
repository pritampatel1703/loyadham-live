# Loyadham Pixel Perfect — Broadcast Production Platform

Real-time multi-camera broadcast production and event coordination system featuring:
- Live RTMP ingestion from DJI Drones, GoPro, and vMix / OBS.
- WebRTC & RTMP live low-latency preview player.
- Instant zero-install public HTTPS tunnel with QR Code for mobile camera operators on 4G/5G (no signup, no installation — uses Windows' built-in SSH, with Cloudflare as fallback).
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
- Starts the backend API on port `3001` (which also serves the built production dashboard to phones) and the Vite dev dashboard on port `5173` for the local browser.
- Opens a public HTTPS tunnel within seconds — zero-install instant tunnels first (`tunnelmole`, then `localhost.run` via the built-in Windows SSH client, then `localtunnel`), with a Cloudflare Quick Tunnel started **in parallel**: whichever gets a usable hostname first becomes the announced link, and if Cloudflare's name resolves fast it takes over with a "FASTER PUBLIC LINK" reprint (it serves the dashboard ~4x faster). If no instant service works, Cloudflare simply becomes the link — `print_info.js` still rolls through a few short-lived Cloudflare tunnels (bounded, with rate-limit backoff) looking for a fast-provisioned `*.z1.trycloudflare.com` name.
- The dashboard served through the tunnel is gzip/brotli-compressed (~2MB bundle → ~450KB) with immutable caching on fingerprinted assets, so phones load it in about a second on the first visit and instantly on later visits.
- The QR code is only printed once the dashboard behind the link is actually answering, so scanning always lands on a page that loads immediately. Phones are served the production build (`client/dist`) — a couple of static files — instead of Vite dev modules, so the dashboard opens fast even on mobile networks.
- Public hostnames are temporary and change when the tunnel reconnects or rotates. Reuse the current link printed by the startup window rather than a link from an earlier run (the window reprints the QR automatically when the address changes).

### Stopping the Event
To cleanly terminate the server, tunnel, and release network ports (3001, 5173, 8009, 1935):
```
stop_event.bat
```

---

## 📡 Network Ports Used
- `3001`: Backend REST API + production dashboard build (served to phones via the public tunnel)
- `5173`: Vite Web Dashboard (local browser, dev mode with hot reload)
- `8009`: RTMP-FLV HTTP stream proxy
- `1935`: RTMP Camera ingestion port (DJI, GoPro, vMix)
