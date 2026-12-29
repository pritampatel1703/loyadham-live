// ── WebRTC ICE Configuration & shared media helpers ──
// Fetches TURN credentials dynamically from the backend (Twilio NTS).
// Falls back to free STUN/TURN relays if the backend is unreachable.

const API_URL = import.meta.env.VITE_API_URL || '';

// Minimal fallback (works on same network, no TURN credentials needed)
const FALLBACK_ICE = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
  iceCandidatePoolSize: 10,
};

// Cache so we don't hit the API on every peer connection
let cachedConfig = null;
let cacheExpiry = 0;
let pendingConfigRequest = null;

/**
 * Fetches fresh ICE server configuration.
 * Twilio tokens are short-lived (~24h), so we re-fetch when expired.
 * Returns a full RTCConfiguration object.
 */
export async function getIceConfig() {
  const now = Date.now();

  // Return cached config if still valid (refresh 5 min before expiry)
  if (cachedConfig && now < cacheExpiry - 300000) {
    return cachedConfig;
  }

  // Deduplicate concurrent calls (several peers connecting at once)
  if (pendingConfigRequest) return pendingConfigRequest;

  pendingConfigRequest = (async () => {
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeout = controller ? setTimeout(() => controller.abort(), 6000) : null;
      let res;
      try {
        res = await fetch(`${API_URL}/api/turn`, controller ? { signal: controller.signal } : undefined);
      } finally {
        if (timeout) clearTimeout(timeout);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      if (data.iceServers && data.iceServers.length > 0) {
        cachedConfig = {
          iceServers: [
            // Always include Google STUN for fast P2P on same network
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            ...data.iceServers,
          ],
          iceCandidatePoolSize: 10,
          bundlePolicy: 'max-bundle',
          rtcpMuxPolicy: 'require',
        };
        // Twilio tokens last ~24h; cache for 12h to be safe
        cacheExpiry = now + 12 * 60 * 60 * 1000;
        console.log('[WebRTC] Got fresh TURN credentials');
        return cachedConfig;
      }
    } catch (err) {
      console.warn('[WebRTC] Could not fetch TURN credentials, using STUN-only fallback:', err.message);
    } finally {
      pendingConfigRequest = null;
    }

    // Fallback: STUN-only (retry the API on the next peer connection)
    return FALLBACK_ICE;
  })();

  return pendingConfigRequest;
}

// ── Shared SDP / sender / receiver helpers ──

/**
 * Return a realistic real-time WebRTC bitrate ceiling (bps) for a given
 * resolution and target frame rate. Keeps 1080p/4K sharp without choking
 * Wi-Fi/4G/TURN links or building encoder/jitter-buffer lag.
 */
export function getTargetBitrateBps(resolution = '1080p', fps = 30) {
  const highFps = Number(fps) >= 45;
  switch (resolution) {
    case '480p':
      return highFps ? 3_500_000 : 2_500_000;
    case '720p':
      return highFps ? 7_500_000 : 5_000_000;
    case '2160p':
      return highFps ? 24_000_000 : 16_000_000;
    case '1080p':
    default:
      return highFps ? 12_000_000 : 8_000_000;
  }
}

/**
 * Prefer hardware-accelerated H.264 on video transceivers while keeping
 * VP8/VP9/AV1 fallbacks so negotiation never fails on older browsers.
 * Mobile phones and laptops decode/encode H.264 in silicon at 1080p60/4K
 * with drastically lower CPU usage, heat, and latency than software VP8/VP9.
 */
export function preferVideoCodec(pc, mode = 'sender') {
  if (!pc || typeof pc.getTransceivers !== 'function') return;
  try {
    const capSource = mode === 'receiver' && typeof RTCRtpReceiver !== 'undefined' && RTCRtpReceiver.getCapabilities
      ? RTCRtpReceiver.getCapabilities('video')
      : (typeof RTCRtpSender !== 'undefined' && RTCRtpSender.getCapabilities
        ? RTCRtpSender.getCapabilities('video')
        : null);
    const codecs = capSource?.codecs;
    if (!Array.isArray(codecs) || codecs.length === 0) return;

    const score = (c) => {
      const mime = String(c.mimeType || '').toLowerCase();
      const fmtp = String(c.sdpFmtpLine || '').toLowerCase();
      if (mime === 'video/h264') {
        // Put packetization-mode=1 baseline/constrained-baseline first for broad HW support,
        // while keeping high profile immediately after for 1080p60/4K efficiency.
        if (fmtp.includes('packetization-mode=1')) {
          if (fmtp.includes('profile-level-id=42e0') || fmtp.includes('profile-level-id=4200')) return 0;
          if (fmtp.includes('profile-level-id=6400') || fmtp.includes('profile-level-id=4d00')) return 1;
          return 2;
        }
        return 3;
      }
      if (mime === 'video/vp8') return 4;
      if (mime === 'video/vp9') return 5;
      if (mime === 'video/av1') return 6;
      // Keep RTX/RED/ULPFEC close to end or preserved as-is
      if (mime === 'video/rtx' || mime === 'video/red' || mime === 'video/ulpfec') return 7;
      return 8;
    };

    const sorted = [...codecs].sort((a, b) => score(a) - score(b));
    pc.getTransceivers().forEach((tc) => {
      if (!tc || typeof tc.setCodecPreferences !== 'function') return;
      const kind = tc.sender?.track?.kind || tc.receiver?.track?.kind || tc.sender?.__kind;
      if (kind !== 'video') return;
      try { tc.setCodecPreferences(sorted); } catch (_) {}
    });
  } catch (_) {}
}

/**
 * Strip existing AS/TIAS bandwidth limits and embed a realistic bandwidth hint
 * inside every video media section. Handles both CRLF and LF SDP.
 */
export function forceSdpBandwidth(sdp, kbps = 12000) {
  if (typeof sdp !== 'string' || !sdp) return sdp;
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n';
  const lines = sdp
    .split(eol)
    .filter((line) => !/^b=(AS|TIAS):/i.test(line.trim()));
  const out = [];
  for (const line of lines) {
    out.push(line);
    if (line.startsWith('m=video')) {
      out.push(`b=AS:${kbps}`);
    }
  }
  return out.join(eol);
}

/**
 * Apply smooth, high-FPS encoding parameters to every video sender on a peer
 * connection (or to a single sender if provided).
 * Uses contentHint='motion' and degradationPreference='balanced' so live
 * 1080p/4K cameras do not collapse to a 1-5 fps slideshow under congestion.
 */
export function applyVideoSenderQuality(target, options = {}) {
  const {
    maxBitrate = 12_000_000,
    maxFramerate = null,
    degradationPreference = 'balanced',
    contentHint = 'motion',
  } = options;

  const senders = [];
  if (!target) return;
  if (typeof target.getSenders === 'function') {
    target.getSenders().forEach((s) => {
      if (!s) return;
      if (s.track?.kind === 'video') senders.push(s);
    });
    // Include video transceivers whose sender has no local track yet
    if (typeof target.getTransceivers === 'function') {
      target.getTransceivers().forEach((tc) => {
        if (!tc?.sender || tc.sender.track) return;
        const kind = tc.receiver?.track?.kind || tc.sender.track?.kind;
        if (kind === 'video' && !senders.includes(tc.sender)) senders.push(tc.sender);
      });
    }
  } else if (typeof target.getParameters === 'function') {
    senders.push(target);
  }

  for (const sender of senders) {
    try {
      if (sender.track && contentHint) {
        try { sender.track.contentHint = contentHint; } catch (_) {}
      }
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
      const enc = params.encodings[0];
      enc.maxBitrate = maxBitrate;
      enc.scaleResolutionDownBy = 1.0;
      enc.networkPriority = 'high';
      enc.priority = 'high';
      if (maxFramerate) enc.maxFramerate = maxFramerate;
      else delete enc.maxFramerate;
      // degradationPreference is part of RTCRtpSendParameters in Chromium/Safari
      params.degradationPreference = degradationPreference;
      const result = sender.setParameters(params);
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch (_) {
      // Older browsers don't support all parameters — ignore individually
    }
  }
}

/**
 * Configure the receiver jitter buffer for smooth 1080p60/4K playback at low
 * latency. A tiny 80ms buffer prevents packet-reordering drops when large
 * keyframes burst across 10-40+ UDP packets on Wi-Fi or 5G.
 */
export function applyReceiverQuality(pc, targetMs = 80) {
  if (!pc || typeof pc.getReceivers !== 'function') return;
  try {
    const targetSec = targetMs / 1000;
    pc.getReceivers().forEach((receiver) => {
      if (receiver.track?.kind === 'video') {
        try { receiver.track.contentHint = 'motion'; } catch (_) {}
        try { receiver.playoutDelayHint = targetSec; } catch (_) {}
        try {
          if ('jitterBufferTarget' in receiver) {
            receiver.jitterBufferTarget = targetMs;
          }
        } catch (_) {}
      }
    });
  } catch (_) {}
}

/**
 * Attach a MediaStream to a video element and reliably start playback.
 * Handles autoplay rejections, backgrounded tabs and previously attached streams.
 */
export function attachStreamToVideo(el, stream, { muted = null } = {}) {
  if (!el || !stream) return;
  try { el.playsInline = true; } catch (_) {}
  if (muted !== null) el.muted = muted;
  if (el.srcObject !== stream) {
    el.srcObject = stream;
  }
  const tryPlay = () => {
    try {
      const p = el.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // Autoplay was blocked or interrupted — retry muted once, then on metadata
          if (!el.muted) {
            el.muted = true;
            el.play().catch(() => {});
          } else {
            const retry = () => { el.play().catch(() => {}); };
            el.addEventListener('loadedmetadata', retry, { once: true });
            el.addEventListener('canplay', retry, { once: true });
          }
        });
      }
    } catch (_) {}
  };
  tryPlay();
}

/** Close an RTCPeerConnection without throwing. */
export function closePeer(pc) {
  if (!pc || typeof pc !== 'object') return;
  try { pc.onicecandidate = null; } catch (_) {}
  try { pc.ontrack = null; } catch (_) {}
  try { pc.onconnectionstatechange = null; } catch (_) {}
  try { pc.oniceconnectionstatechange = null; } catch (_) {}
  try { pc.close(); } catch (_) {}
}

/** Stop every track on a stream without throwing. */
export function stopMediaStream(stream) {
  if (!stream || typeof stream.getTracks !== 'function') return;
  try { stream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} }); } catch (_) {}
}

// ── Legacy exports for backward compatibility ──
export const ICE_SERVERS = FALLBACK_ICE;
export const ICE_SERVERS_RELAY = FALLBACK_ICE;
