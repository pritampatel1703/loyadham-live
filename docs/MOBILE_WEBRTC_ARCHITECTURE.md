# Browser-Based Mobile Live Video Streaming — Architecture Decision

**Branch:** `feat/mobile-browser-webrtc-streaming` (branched from read-only `main` @ `05e566b`)
**Status:** Approved for implementation (prior to code changes)

---

## 1. Existing Infrastructure Summary

| Layer | Current State | Key Findings |
|---|---|---|
| **Frontend** | React 19 + Vite 5 (`client/`) | Has `/camera`, `/production`, `/devices`, `/streaming`, `/output/pgm`, `/output/:id`. `Camera.jsx` auto-publishes immediately on load without Start/Stop streaming buttons, has no `360p` profile, no adaptive bitrate loop, no `restartIce()` on network switch, no Wake Lock, and marks streaming active before bytes flow. |
| **Backend** | Node.js v24 + Express 4 + Socket.IO 4.7 (`server/`) | Runs on port `3001` (proxied behind Vite `:5173`). PostgreSQL with in-memory fallback (`server/db/database.js` — note: `mockDbRun` did not persist `streams` rows!). |
| **Public HTTPS Access** | Tailscale Funnel (`https://smita-pc.tailc4bdc8.ts.net` -> `127.0.0.1:5173`) + Cloudflare Quick Tunnel fallback | HTTP/HTTPS + WebSocket signaling only. **Does not forward raw UDP ports** for WebRTC ICE or SRT. |
| **TURN / NAT Traversal** | Twilio NTS credentials already present in `server/.env` | Verified live (`HTTP 201`, accepts `Ttl=3600`, returns STUN + TURN UDP:3478 + TURN TCP:3478 + TURN TCP:443). `global.turn.twilio.com:443` verified TLS 1.3 with valid cert. |
| **Media Server / Tools** | `ffmpeg` 9.1 installed; `mediamtx` & `docker` NOT installed | `node-media-server` v4 handles local Wi-Fi RTMP (`:1935`) -> HTTP-FLV (`:8009`). |
| **OBS / vMix Integration** | `obs-service.js` + `vmix-service.js` + Browser Source links | `Devices.jsx` copies `/output/:id` as a "vMix link", but `ProgramOutput.jsx` previously ignored `:id` and only accepted `pgm-master` relay from `Production.jsx`. |
| **Security Gaps Found** | Local-mode bypasses | `authenticate()` bypassed auth globally; hardcoded `JWT_SECRET` fallback; `/api/turn`, `/signaling`, `/devices`, `/production`, and `PUT /api/streams/:id/metrics` accepted anonymous requests; `GET /api/devices` & `devices:state` leaked `pairing_token`; `/api/turn` fell back to hardcoded public `openrelayproject`; CORS defaulted to `*`. |

---

## 2. Technology Evaluation

| Option | Latency | 4G/5G CGNAT | Infra Cost | Complexity | Fits Current Windows + Tunnel Setup? | Decision |
|---|---|---|---|---|---|---|
| **A. Enhanced Direct WebRTC + Socket.IO + Twilio TURN** | ~150–400 ms | Excellent (TURN UDP/TCP 3478 + TCP/TLS 443) | Twilio TURN egress only when relayed (already provisioned) | Lowest — reuses existing codebase | **YES** — zero new servers, zero UDP port forwarding, works behind Tailscale Funnel / Cloudflare Tunnel | **SELECTED (Primary)** |
| **B. WHIP (generic protocol)** | ~150–500 ms | Depends on target SFU/server | Server cost | Medium | Only useful when paired with a reachable media server (MediaMTX or Cloudflare) | Not standalone |
| **C. MediaMTX (self-hosted Go binary)** | ~200–600 ms | Requires public IP + open UDP `8189`/`8890` OR TURN configured inside MediaMTX | Free software + VPS hosting cost | High (new binary, config, firewall, Opus→AAC transcode via FFmpeg for RTMP) | **NO on local NAT laptop** — Tailscale Funnel / TryCloudflare cannot carry raw UDP ICE (`8189`) or SRT (`8890`). Works best on a cloud VPS. | **Deferred (Optional future bridge)** |
| **D. Cloudflare Realtime (SFU + TURN)** | ~200–500 ms | Excellent (global anycast TURN + SFU) | 1,000 GB/mo free egress shared, then $0.05/GB; free ingest; TURN free with SFU | Medium–High (new CF account, App ID + API Token, new SFU session API, still needs OBS/vMix viewer bridge) | Needs new external account/secrets not currently configured | **Deferred (Recommended scale-out for 5+ viewers/cam)** |

---

## 3. Selected Architecture

```mermaid
flowchart LR
  subgraph Phone["Mobile Browser (Chrome / Safari, 4G/5G)"]
    CAM["/camera\ngetUserMedia + Preview\nStart/Stop + ABR + WakeLock"]
  end

  subgraph Edge["HTTPS Signaling Ingress ONLY\n(Tailscale Funnel / Cloudflare Tunnel)"]
    HTTPS["HTTPS / WSS\nHTML, REST API, Socket.IO"]
  end

  subgraph Host["Loyadham Backend (Node/Express :3001 + Vite :5173)"]
    AUTH["streamAuth.js\nShort-lived JWTs\n(camera_publish / stream_viewer)"]
    SIG["Socket.IO /signaling & /devices\nRoom-isolated, auth-gated"]
    TURNAPI["GET /api/turn\nAuth + rate limit\nTwilio NTS (TTL 3600s)"]
    DB["PostgreSQL / memDB\nStreams + Telemetry"]
  end

  subgraph Relay["Media Traversal (Direct P2P or Twilio NTS)"]
    STUN["STUN :3478"]
    TURN["TURN UDP/TCP :3478\nTURN TCP/TLS :443"]
  end

  subgraph Studio["Broadcast Studio & Outputs"]
    PROD["/production\nMulti-cam Switcher"]
    PGM["/output/pgm?vt=...\nPGM Relay (OBS / vMix Browser Source)"]
    ISO["/output/:deviceId?vt=...\nIsolated Camera Feed (OBS / vMix Browser Source)"]
    STR["/streaming\nLive WebRTC Telemetry & Health"]
  end

  CAM <-->|"HTTPS / WSS signaling only"| HTTPS --> SIG
  CAM -->|"POST /api/devices/pair"| AUTH
  CAM -->|"GET /api/turn (Bearer JWT)"| TURNAPI
  CAM <==>|"WebRTC Media (DTLS-SRTP)\nDirect P2P"| PROD
  CAM <==>|"WebRTC Media fallback"| TURN <==> PROD
  CAM <==>|"Direct / TURN (capped peers)"| ISO
  PROD <==>|"PGM Relay (pgm-master)"| PGM
  SIG --- DB
  STR --- DB
```

### Why this architecture is the smallest reliable solution
1. **Zero mobile app, zero Larix, zero USB, zero Wi-Fi requirement** — works in Chrome (Android) and Safari (iOS) on 4G/5G via HTTPS URL / QR code.
2. **Tunnel is strictly signaling-only** — video/audio travels over WebRTC (DTLS-SRTP) directly P2P or through **Twilio TURN (UDP/TCP 3478, TCP 443, TLS/443)**.
3. **Adaptive bitrate & mobile network resilience** — `360p` / `480p` / `720p` / optional `1080p` profiles with conservative initial bitrates, real `getStats()` packet-loss / RTT monitoring, smooth bitrate step-down & recovery, `restartIce()` on Wi-Fi ↔ cellular switching, and optional **Relay-Only** fallback for restrictive carrier CGNAT.
4. **Honest stream state** — neither the mobile UI nor `/streaming` reports `LIVE` until `connectionState === 'connected'` **and** outbound video bytes/frames are actively flowing.
5. **Independent OBS / vMix integration** — fixes `/output/:deviceId` so it connects directly to that isolated camera room (authenticated with a short-lived `stream_viewer` JWT `?vt=...`), preserving `/output/pgm` as the Production relay. Also documents optional MediaMTX VPS deployment for SRT/RTSP pull when needed.
6. **Production-grade streaming security** — removes hardcoded `JWT_SECRET` fallback, protects `/api/turn`, `/devices`, `/signaling`, and `/api/streams/:id/metrics` with short-lived scoped JWTs, isolates signaling rooms, strips `pairing_token` from list/broadcast payloads, adds pairing & TURN rate limits, adds token rotation/revocation, and restricts CORS origins.
7. **Preserves Local Studio usability** — loopback-only requests from the operator PC (`127.0.0.1` / `::1` without external proxy headers, disabled when `NODE_ENV=production` or `ENABLE_STRICT_AUTH=true`) keep the existing login-free local dashboard working without exposing anything over Tailscale Funnel or Cloudflare Tunnel.

---

## 4. Known Limits & Scale-Out Triggers

- **Direct WebRTC fan-out limit**: Each simultaneous direct viewer (`Production` + separate `/output/:id` browser sources) adds an encoder/uplink stream on the phone. Cap direct viewers per phone (default `MAX_CAMERA_PEERS=3`) and use `Production` -> `pgm-master` relay for additional program outputs.
- **Scale-out path**: If 5+ simultaneous viewers must consume a single mobile phone feed independently, or native SRT/RTSP ingest is required in OBS/vMix without Browser Source, deploy either **Cloudflare Realtime SFU** or **MediaMTX on a public VPS** (with TURN configured and FFmpeg Opus→AAC transcoding if RTMP output is needed).
