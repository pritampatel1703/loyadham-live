// ── WebRTC ICE Configuration, Adaptive Bitrate & shared media helpers ──
// Fetches short-lived TURN credentials dynamically from the authenticated backend.
// Never falls back to untrusted hardcoded third-party TURN credentials.

const API_URL = import.meta.env.VITE_API_URL || '';

// Minimal STUN-only fallback (works on same network / permissive NAT)
const FALLBACK_ICE = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
  iceCandidatePoolSize: 10,
};

// Streaming quality profiles (mobile-first, prioritizing stability over max pixels)
export const STREAM_PROFILES = {
  '360p': {
    id: '360p',
    label: '360p · Low',
    desc: 'Weak 4G / data saver',
    width: 640,
    height: 360,
    startBitrate: 600_000,
    minBitrate: 220_000,
    maxBitrate: 950_000,
    maxFps: 30,
    sdpKbps: 1000,
  },
  '480p': {
    id: '480p',
    label: '480p · Standard',
    desc: 'Balanced 4G mobile',
    width: 854,
    height: 480,
    startBitrate: 1_200_000,
    minBitrate: 400_000,
    maxBitrate: 2_000_000,
    maxFps: 30,
    sdpKbps: 2200,
  },
  '720p': {
    id: '720p',
    label: '720p · High',
    desc: 'Recommended for 4G / 5G',
    width: 1280,
    height: 720,
    startBitrate: 2_500_000,
    minBitrate: 700_000,
    maxBitrate: 4_000_000,
    maxFps: 30,
    sdpKbps: 4200,
  },
  '1080p': {
    id: '1080p',
    label: '1080p · Full HD',
    desc: 'Optional · strong 5G / Wi-Fi',
    width: 1920,
    height: 1080,
    startBitrate: 4_000_000,
    minBitrate: 1_100_000,
    maxBitrate: 6_500_000,
    maxFps: 30,
    sdpKbps: 7000,
  },
  '2160p': {
    id: '2160p',
    label: '4K · Studio',
    desc: 'Capture card / Wi-Fi only',
    width: 3840,
    height: 2160,
    startBitrate: 10_000_000,
    minBitrate: 3_000_000,
    maxBitrate: 16_000_000,
    maxFps: 30,
    sdpKbps: 16500,
  },
};

// Cache keyed by bearer token to avoid cross-session leakage
let cachedConfig = null;
let cachedKey = '';
let cacheExpiry = 0;
let lastTurnMeta = { provider: 'unknown', hasRelay: false, warning: '' };
const pendingRequests = new Map();

export function getLastTurnInfo() {
  return { ...lastTurnMeta };
}

function getDefaultAuthToken() {
  try {
    return localStorage.getItem('ag_token') || '';
  } catch (_) {
    return '';
  }
}

/**
 * Fetches fresh ICE server configuration from the authenticated /api/turn endpoint.
 * Accepts optional { token, forceRefresh, iceTransportPolicy }.
 */
export async function getIceConfig(options = {}) {
  const {
    token = '',
    forceRefresh = false,
    iceTransportPolicy = 'all',
  } = typeof options === 'object' && options ? options : {};

  const bearer = token || getDefaultAuthToken();
  const key = bearer ? `tok:${bearer.slice(-16)}` : 'local';
  const now = Date.now();

  if (!forceRefresh && cachedConfig && cachedKey === key && now < cacheExpiry - 60_000) {
    return iceTransportPolicy === 'relay'
      ? { ...cachedConfig, iceTransportPolicy: 'relay' }
      : { ...cachedConfig };
  }

  if (!forceRefresh && pendingRequests.has(key)) {
    const base = await pendingRequests.get(key);
    return iceTransportPolicy === 'relay'
      ? { ...base, iceTransportPolicy: 'relay' }
      : { ...base };
  }

  const reqPromise = (async () => {
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeout = controller ? setTimeout(() => controller.abort(), 7000) : null;
      const headers = {};
      if (bearer) headers.Authorization = `Bearer ${bearer}`;
      let res;
      try {
        res = await fetch(`${API_URL}/api/turn`, {
          headers,
          cache: 'no-store',
          ...(controller ? { signal: controller.signal } : {}),
        });
      } finally {
        if (timeout) clearTimeout(timeout);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
        const hasRelay = Boolean(
          data.hasRelay ??
          data.iceServers.some((s) => /turns?:/i.test(Array.isArray(s.urls) ? s.urls.join(',') : String(s.urls || s.url || '')))
        );
        lastTurnMeta = {
          provider: data.provider || (hasRelay ? 'turn' : 'stun-only'),
          hasRelay,
          warning: data.warning || '',
        };
        const cfg = {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            ...data.iceServers,
          ],
          iceCandidatePoolSize: 10,
          bundlePolicy: 'max-bundle',
          rtcpMuxPolicy: 'require',
        };
        // Cache only if relay is present; otherwise retry soon so transient provider hiccups recover.
        const ttlSec = hasRelay ? Math.max(120, Math.min(Number(data.ttl) || 3600, 43200)) : 60;
        cachedConfig = cfg;
        cachedKey = key;
        cacheExpiry = now + Math.max(60_000, ttlSec * 1000 - 300_000);
        console.log(`[WebRTC] ICE ready (${lastTurnMeta.provider}, relay=${hasRelay}, ttl=${ttlSec}s)`);
        return cfg;
      }
    } catch (err) {
      lastTurnMeta = { provider: 'fallback-stun', hasRelay: false, warning: err.message || 'TURN fetch failed' };
      console.warn('[WebRTC] Could not fetch TURN credentials, using STUN-only fallback:', err.message);
    } finally {
      pendingRequests.delete(key);
    }

    return { ...FALLBACK_ICE };
  })();

  pendingRequests.set(key, reqPromise);
  const result = await reqPromise;
  return iceTransportPolicy === 'relay'
    ? { ...result, iceTransportPolicy: 'relay' }
    : { ...result };
}

// ── Shared SDP / sender / receiver helpers ──

export function getProfile(resolution = '720p') {
  return STREAM_PROFILES[resolution] || STREAM_PROFILES['720p'];
}

export function getTargetBitrateBps(resolution = '720p', fps = 30) {
  const profile = getProfile(resolution);
  const highFps = Number(fps) >= 45;
  return highFps ? Math.round(profile.maxBitrate * 1.35) : profile.maxBitrate;
}

/**
 * Prefer hardware-accelerated H.264 on video transceivers while keeping
 * VP8/VP9/AV1 fallbacks so negotiation works across Android Chrome and iOS Safari.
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
export function forceSdpBandwidth(sdp, kbps = 4200) {
  if (typeof sdp !== 'string' || !sdp) return sdp;
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n';
  const lines = sdp
    .split(eol)
    .filter((line) => !/^b=(AS|TIAS):/i.test(line.trim()));
  const out = [];
  for (const line of lines) {
    out.push(line);
    if (line.startsWith('m=video')) {
      out.push(`b=AS:${Math.max(250, Math.round(kbps))}`);
    }
  }
  return out.join(eol);
}

/**
 * Apply encoding parameters to every video sender on a peer connection (or single sender).
 */
export function applyVideoSenderQuality(target, options = {}) {
  const {
    maxBitrate = 4_000_000,
    maxFramerate = null,
    scaleResolutionDownBy = 1.0,
    degradationPreference = 'balanced',
    contentHint = 'motion',
  } = options;

  const senders = [];
  if (!target) return;
  if (typeof target.getSenders === 'function') {
    target.getSenders().forEach((s) => {
      if (s?.track?.kind === 'video') senders.push(s);
    });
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
      enc.maxBitrate = Math.max(150_000, Math.round(maxBitrate));
      enc.scaleResolutionDownBy = Math.max(1.0, scaleResolutionDownBy || 1.0);
      enc.networkPriority = 'high';
      enc.priority = 'high';
      if (maxFramerate) enc.maxFramerate = maxFramerate;
      else delete enc.maxFramerate;
      params.degradationPreference = degradationPreference;
      const result = sender.setParameters(params);
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch (_) {}
  }
}

/**
 * Configure the receiver jitter buffer for smooth playback at low latency.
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
 * Collect outbound media & transport telemetry from an active RTCPeerConnection.
 */
export async function collectPeerStats(pc, prevState = null) {
  if (!pc || typeof pc.getStats !== 'function' || pc.connectionState === 'closed') {
    return null;
  }
  const now = Date.now();
  const report = await pc.getStats();

  let videoOut = null;
  let audioOut = null;
  let videoRemoteIn = null;
  let selectedPair = null;
  const localCandidates = new Map();
  const remoteCandidates = new Map();

  report.forEach((stat) => {
    if (stat.type === 'local-candidate') localCandidates.set(stat.id, stat);
    else if (stat.type === 'remote-candidate') remoteCandidates.set(stat.id, stat);
    else if (stat.type === 'outbound-rtp' && !stat.isRemote) {
      if (stat.kind === 'video' || stat.mediaType === 'video') videoOut = stat;
      else if (stat.kind === 'audio' || stat.mediaType === 'audio') audioOut = stat;
    } else if (stat.type === 'remote-inbound-rtp') {
      if (stat.kind === 'video' || stat.mediaType === 'video') videoRemoteIn = stat;
    } else if (stat.type === 'candidate-pair' && (stat.selected || (stat.nominated && stat.state === 'succeeded'))) {
      if (!selectedPair || stat.selected) selectedPair = stat;
    }
  });

  const bytesSent = (videoOut?.bytesSent || 0) + (audioOut?.bytesSent || 0);
  const videoBytesSent = videoOut?.bytesSent || 0;
  const framesEncoded = videoOut?.framesEncoded || 0;
  const frameWidth = videoOut?.frameWidth || 0;
  const frameHeight = videoOut?.frameHeight || 0;

  let bitrateKbps = 0;
  let fps = 0;
  if (prevState && prevState.ts && now > prevState.ts) {
    const dtSec = (now - prevState.ts) / 1000;
    const dBytes = Math.max(0, bytesSent - (prevState.bytesSent || 0));
    bitrateKbps = Math.round((dBytes * 8) / dtSec / 1000);
    if (framesEncoded >= (prevState.framesEncoded || 0)) {
      fps = Math.round((framesEncoded - (prevState.framesEncoded || 0)) / dtSec);
    } else {
      fps = Math.round(videoOut?.framesPerSecond || 0);
    }
  } else {
    fps = Math.round(videoOut?.framesPerSecond || 0);
  }

  let packetLossPct = 0;
  if (typeof videoRemoteIn?.fractionLost === 'number') {
    packetLossPct = Math.round(videoRemoteIn.fractionLost * 1000) / 10;
  } else if (prevState && videoRemoteIn && typeof videoRemoteIn.packetsLost === 'number' && typeof videoOut?.packetsSent === 'number') {
    const dLost = Math.max(0, videoRemoteIn.packetsLost - (prevState.packetsLost || 0));
    const dSent = Math.max(0, videoOut.packetsSent - (prevState.packetsSent || 0));
    if (dLost + dSent > 0) packetLossPct = Math.round((dLost / (dLost + dSent)) * 1000) / 10;
  }

  const rttSec = videoRemoteIn?.roundTripTime ?? selectedPair?.currentRoundTripTime ?? 0;
  const rttMs = rttSec > 0 ? Math.round(rttSec * 1000) : 0;
  const availableOutgoingBitrate = selectedPair?.availableOutgoingBitrate || 0;

  const localCand = selectedPair ? localCandidates.get(selectedPair.localCandidateId) : null;
  const remoteCand = selectedPair ? remoteCandidates.get(selectedPair.remoteCandidateId) : null;
  const candType = localCand?.candidateType || remoteCand?.candidateType || '';
  const proto = String(localCand?.relayProtocol || localCand?.protocol || '').toUpperCase();
  const port = localCand?.port || 0;
  const isRelay = candType === 'relay';

  let transportLabel = 'Connecting';
  let transportKey = '';
  if (isRelay) {
    transportKey = 'relay';
    const protoDetail = proto ? (port === 443 ? ` (${proto} 443)` : ` (${proto})`) : '';
    transportLabel = `TURN Relay${protoDetail}`;
  } else if (candType === 'srflx' || candType === 'prflx') {
    transportKey = 'srflx';
    transportLabel = 'STUN P2P';
  } else if (candType === 'host') {
    transportKey = 'host';
    transportLabel = 'Direct P2P';
  }

  return {
    ts: now,
    bytesSent,
    videoBytesSent,
    framesEncoded,
    frameWidth,
    frameHeight,
    bitrateKbps,
    fps,
    packetLossPct,
    rttMs,
    availableOutgoingBitrate,
    transportKey,
    transportLabel,
    isRelay,
    qualityLimitationReason: videoOut?.qualityLimitationReason || 'none',
    nextPrevState: {
      ts: now,
      bytesSent,
      framesEncoded,
      packetsLost: videoRemoteIn?.packetsLost || 0,
      packetsSent: videoOut?.packetsSent || 0,
    },
  };
}

/**
 * Adaptive bitrate controller for mobile 4G/5G networks.
 * Steps down promptly on packet loss / high RTT / BWE drop, and ramps back up slowly.
 */
export function computeAdaptiveBitrate(profile, current, stats, state) {
  const s = state || { badStreak: 0, goodStreak: 0, scaleDown: 1.0, fpsCap: profile.maxFps };
  const targetBps = current || profile.startBitrate;
  let nextBps = targetBps;
  let scaleDown = s.scaleDown || 1.0;
  let fpsCap = s.fpsCap || profile.maxFps;
  let action = 'hold';

  const loss = stats.packetLossPct || 0;
  const rtt = stats.rttMs || 0;
  const avail = stats.availableOutgoingBitrate || 0;

  const severe = loss >= 8 || rtt >= 550 || (avail > 0 && avail < targetBps * 0.65);
  const moderate = loss >= 4 || rtt >= 360 || (avail > 0 && avail < targetBps * 0.85);
  const healthy = loss < 1.5 && (rtt === 0 || rtt < 220) && (avail === 0 || avail > targetBps * 1.15);

  if (severe || moderate) {
    s.badStreak = (s.badStreak || 0) + 1;
    s.goodStreak = 0;
    const factor = severe ? 0.68 : 0.82;
    nextBps = Math.max(profile.minBitrate, Math.round(targetBps * factor));
    if (avail > 0 && avail < nextBps) {
      nextBps = Math.max(profile.minBitrate, Math.round(avail * 0.85));
    }
    action = 'down';
    if (nextBps <= profile.minBitrate * 1.1 && s.badStreak >= 3) {
      scaleDown = Math.min(2.0, scaleDown < 1.5 ? 1.5 : 2.0);
      fpsCap = Math.min(fpsCap, 20);
    }
  } else if (healthy) {
    s.goodStreak = (s.goodStreak || 0) + 1;
    s.badStreak = 0;
    if (s.goodStreak >= 3) {
      s.goodStreak = 0;
      if (scaleDown > 1.0) {
        scaleDown = scaleDown > 1.5 ? 1.5 : 1.0;
        action = 'up';
      } else if (fpsCap < profile.maxFps) {
        fpsCap = profile.maxFps;
        action = 'up';
      } else if (targetBps < profile.maxBitrate) {
        nextBps = Math.min(profile.maxBitrate, Math.round(targetBps * 1.15));
        action = 'up';
      }
    }
  } else {
    s.badStreak = Math.max(0, (s.badStreak || 0) - 1);
  }

  s.scaleDown = scaleDown;
  s.fpsCap = fpsCap;
  return {
    bitrateBps: nextBps,
    scaleResolutionDownBy: scaleDown,
    maxFramerate: fpsCap,
    action,
    changed: nextBps !== targetBps || scaleDown !== (state?.scaleDown || 1.0) || fpsCap !== (state?.fpsCap || profile.maxFps),
    nextState: s,
  };
}

/**
 * Attach a MediaStream to a video element and reliably start playback.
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
