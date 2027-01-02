import { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import {
  STREAM_PROFILES,
  getProfile,
  getProfileBitrates,
  getIceConfig,
  getLastTurnInfo,
  getTargetBitrateBps,
  preferVideoCodec,
  forceSdpBandwidth,
  applyVideoSenderQuality,
  applyReceiverQuality,
  collectPeerStats,
  computeAdaptiveBitrate,
  attachStreamToVideo,
  closePeer,
  stopMediaStream,
} from '../webrtc';

const URL = import.meta.env.VITE_API_URL || '';

const MOBILE_PROFILE_ORDER = ['360p', '480p', '720p', '1080p', '2160p'];
const isLikelyMobile = () =>
  typeof navigator !== 'undefined' && (/Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth < 900);

const resMap = {
  '360p': { width: STREAM_PROFILES['360p'].width, height: STREAM_PROFILES['360p'].height },
  '480p': { width: STREAM_PROFILES['480p'].width, height: STREAM_PROFILES['480p'].height },
  '720p': { width: STREAM_PROFILES['720p'].width, height: STREAM_PROFILES['720p'].height },
  '1080p': { width: STREAM_PROFILES['1080p'].width, height: STREAM_PROFILES['1080p'].height },
  '2160p': { width: STREAM_PROFILES['2160p'].width, height: STREAM_PROFILES['2160p'].height },
};

// Per-resolution/FPS sender bitrate ceilings live in webrtc.js (getTargetBitrateBps)
// so 1080p/4K/60fps stay crisp without choking Wi-Fi/4G/TURN or spiking latency.

const SOCKET_OPTS = {
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 500,
  reconnectionDelayMax: 5000,
  randomizationFactor: 0.5,
  timeout: 20000,
};

const brandInfo = {
  dji: { name: 'DJI Pocket 3', icon: '🎬', color: '#00c3ff' },
  gopro: { name: 'GoPro', icon: '📹', color: '#00bceb' },
  capture_card: { name: 'Capture Card', icon: '🔌', color: '#a855f7' },
};

function detectCameraBrand(label) {
  const l = String(label || '').toLowerCase();
  if (!l) return null;
  if (l.includes('dji') || l.includes('uvc camera') || l.includes('pocket')) return 'dji';
  if (l.includes('gopro')) return 'gopro';
  if (l.includes('cam link') || l.includes('capture') || l.includes('elgato') || l.includes('avermedia') || l.includes('magewell')) return 'capture_card';
  return null;
}

function findSenderByKind(pc, kind) {
  if (!pc || typeof pc.getSenders !== 'function') return null;
  try {
    return pc.getSenders().find((s) => (s.track?.kind || s.__kind) === kind) || null;
  } catch (_) {
    return null;
  }
}

/**
 * Tune the outgoing video encoder for smooth, low-latency broadcast video:
 * - contentHint='motion' (live camera feed, NOT static screenshare text)
 * - degradationPreference='balanced' (protects 30/60fps under congestion)
 * - realistic bitrate ceiling matching selected resolution & frame rate
 */
function applyVideoEncoderParams(sender, opts = {}) {
  if (!sender) return;
  const br = getProfileBitrates(opts.resolution, opts.fps);
  applyVideoSenderQuality(sender, {
    maxBitrate: opts.maxBitrate || br.maxBitrate,
    maxFramerate: opts.fps && opts.fps >= 15 && opts.fps <= 120 ? opts.fps : null,
    scaleResolutionDownBy: opts.scaleResolutionDownBy || 1.0,
    degradationPreference: opts.degradationPreference || 'balanced',
    contentHint: 'motion',
  });
}

function forceTargetBitrateSDP(sdp, resolution, fps) {
  const br = getProfileBitrates(resolution, fps);
  return forceSdpBandwidth(sdp, br.maxKbps, {
    minKbps: br.minKbps,
    startKbps: br.startKbps,
    maxKbps: br.maxKbps,
  });
}

export default function Camera() {
  const [params, setParams] = useSearchParams();
  const urlToken = (params.get('token') || '').trim();
  const [manualToken, setManualToken] = useState('');
  const [token, setToken] = useState(urlToken);
  const [status, setStatus] = useState(urlToken ? 'pairing' : 'no-token');
  const [errorDetail, setErrorDetail] = useState('');
  const [micWarning, setMicWarning] = useState('');
  const [deviceName, setDeviceName] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const deviceIdRef = useRef('');
  const [facingMode, setFacingMode] = useState('environment');
  const [isMuted, setIsMuted] = useState(false);
  const [isTorch, setIsTorch] = useState(false);
  const [resolution, setResolution] = useState(() => (isLikelyMobile() ? '720p' : '1080p'));
  const [adaptiveBitrate, setAdaptiveBitrate] = useState(true);
  const [forceRelay, setForceRelay] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [streamPhase, setStreamPhase] = useState('standby'); // standby | waiting | connecting | live | reconnecting | error
  const [liveStats, setLiveStats] = useState({
    bitrateKbps: 0,
    targetKbps: 0,
    fps: 0,
    rttMs: 0,
    packetLossPct: 0,
    transportLabel: '',
    transportKey: '',
    bytesSent: 0,
    width: 0,
    height: 0,
    hasRelay: null,
    turnProvider: '',
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  });
  const [battery, setBattery] = useState(-1);
  const [signal, setSignal] = useState(-1);
  const [elapsed, setElapsed] = useState(0);
  const [viewers, setViewers] = useState(0);
  const [streaming, setStreaming] = useState(false);
  const [tally, setTally] = useState('off');
  const [detectedBrand, setDetectedBrand] = useState(null); // 'dji' | 'gopro' | 'capture_card' | null
  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [detectedOrientation, setDetectedOrientation] = useState(() =>
    typeof window !== 'undefined' && window.innerHeight > window.innerWidth ? 'portrait' : 'landscape'
  );

  // Settings States
  const [showSettings, setShowSettings] = useState(false);
  const [frameRate, setFrameRate] = useState(30);
  const [cameras, setCameras] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [orientation, setOrientation] = useState('landscape');
  const [stabilization, setStabilization] = useState('auto');
  const [blur, setBlur] = useState(false);

  // Fullscreen & Zoom
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [zoomRange, setZoomRange] = useState({ min: 1, max: 1, step: 0.1 });
  const [gyroSteady, setGyroSteady] = useState(false);

  // Pro Manual Controls
  const [showProControls, setShowProControls] = useState(false);
  const [proCaps, setProCaps] = useState(null); // { iso, exposureCompensation, focusDistance, colorTemperature, exposureTime, brightness }
  const [proValues, setProValues] = useState({
    iso: null,
    exposureCompensation: null,
    focusDistance: null,
    colorTemperature: null,
    exposureTime: null,
    brightness: null,
  });
  const [proModes, setProModes] = useState({
    exposureMode: 'continuous',
    focusMode: 'continuous',
    whiteBalanceMode: 'continuous',
  });
  const [canvasProcessing, setCanvasProcessing] = useState(false);
  const softFiltersRef = useRef({ brightness: 1, contrast: 1, saturate: 1, warmth: 0 });
  const [softDisplay, setSoftDisplay] = useState({ brightness: 1, contrast: 1, saturate: 1, warmth: 0 });

  const videoRef = useRef(null);
  const audioRef = useRef(null);
  const streamRef = useRef(null);
  const rawStreamRef = useRef(null);
  const rawTrackRef = useRef(null);
  const rawVideoRef = useRef(null);
  const canvasRef = useRef(null);
  const renderLoopRef = useRef(null);
  const deviceSocketRef = useRef(null);
  const sigSocketRef = useRef(null);
  const heartbeatRef = useRef(null);
  const timerRef = useRef(null);
  const trackRef = useRef(null);
  const zoomTimeoutRef = useRef(null);
  const lastZoomTimeRef = useRef(0);
  const gyroOffset = useRef({ x: 0, y: 0 });
  const orientationData = useRef({ pitch: null, yaw: null });
  const targetOrientation = useRef({ pitch: null, yaw: null });
  const peersRef = useRef(new Map()); // peerId -> RTCPeerConnection
  const iceQueuesRef = useRef(new Map()); // peerId -> RTCIceCandidateInit[]

  const sessionTokenRef = useRef('');
  const sessionExpiryRef = useRef(0);
  const maxPeersRef = useRef(3);
  const isPublishingRef = useRef(false);
  isPublishingRef.current = isPublishing;
  const adaptiveBitrateRef = useRef(true);
  adaptiveBitrateRef.current = adaptiveBitrate;
  const forceRelayRef = useRef(false);
  forceRelayRef.current = forceRelay;
  const peerStatsPrevRef = useRef(new Map()); // peerId -> prev stats snapshot
  const abrStateRef = useRef(new Map()); // peerId -> { badStreak, goodStreak, scaleDown, fpsCap }
  const abrBitrateRef = useRef(new Map()); // peerId -> current bitrate bps
  const relayFallbackUsedRef = useRef(new Set()); // peerId that already auto-retried in relay mode
  const statsTimerRef = useRef(null);
  const tokenRefreshTimerRef = useRef(null);
  const wakeLockRef = useRef(null);
  const latestTelemetryRef = useRef({ bitrateKbps: 0, fps: 0, rttMs: 0, packetLossPct: 0, transportKey: '', bytesSent: 0, connected: false });

  // Sync URL token changes
  useEffect(() => {
    if (urlToken && urlToken !== token) setToken(urlToken);
  }, [urlToken, token]);

  // Keep orientation badge responsive to physical rotation on iOS & Android
  useEffect(() => {
    const onResize = () => {
      setDetectedOrientation(window.innerHeight > window.innerWidth ? 'portrait' : 'landscape');
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  // Wake Lock helper keeps the phone screen alive while actively streaming
  const requestWakeLock = useCallback(async () => {
    try {
      if (typeof navigator !== 'undefined' && 'wakeLock' in navigator && !wakeLockRef.current && document.visibilityState === 'visible') {
        const wl = await navigator.wakeLock.request('screen');
        wakeLockRef.current = wl;
        wl.addEventListener?.('release', () => {
          if (wakeLockRef.current === wl) wakeLockRef.current = null;
        });
      }
    } catch (_) {}
  }, []);

  const releaseWakeLock = useCallback(async () => {
    const wl = wakeLockRef.current;
    wakeLockRef.current = null;
    if (wl) {
      try { await wl.release(); } catch (_) {}
    }
  }, []);

  // Reliability internals
  const mountedRef = useRef(true);
  const statusRef = useRef(status);
  statusRef.current = status;
  const startSeqRef = useRef(0);
  const pendingPeersRef = useRef(new Set()); // viewers waiting for camera/media
  const offerInFlightRef = useRef(new Map()); // peerId -> timestamp
  const lastOfferSentRef = useRef(new Map()); // peerId -> timestamp
  const remoteAudioTracksRef = useRef(new Map()); // peerId -> audio track (talkback)
  const handlePeerJoinedRef = useRef(null);
  const restartTimerRef = useRef(null);
  const selectedCameraRef = useRef(selectedCameraId);
  selectedCameraRef.current = selectedCameraId;
  const mutedRef = useRef(isMuted);
  mutedRef.current = isMuted;

  // Latest capture settings, readable from stable callbacks without stale closures
  const settingsRef = useRef(null);
  const settingsKey = `${resolution}|${frameRate}|${selectedCameraId}|${facingMode}|${stabilization}|${blur}|${gyroSteady}|${canvasProcessing}`;
  const settingsKeyRef = useRef(settingsKey);
  settingsKeyRef.current = settingsKey;
  const lastAppliedSettingsKeyRef = useRef('');
  settingsRef.current = {
    resolution,
    frameRate,
    stabilization,
    blur,
    selectedCameraId,
    facingMode,
    gyroSteady,
    canvasProcessing,
    zoom,
  };

  // ── Enumerate cameras (with auto-detect for external cameras) ──
  const refreshCameras = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoDevs = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
      setCameras(videoDevs);
      const selected = selectedCameraRef.current;
      const labeled = videoDevs.filter((d) => d.label);
      const selectedDev = selected ? videoDevs.find((d) => d.deviceId === selected) : null;
      const externalCam = labeled.find((d) => detectCameraBrand(d.label));

      if (selectedDev && detectCameraBrand(selectedDev.label)) {
        setDetectedBrand(detectCameraBrand(selectedDev.label));
      } else if (externalCam) {
        setDetectedBrand(detectCameraBrand(externalCam.label));
      } else if (labeled.length > 0) {
        setDetectedBrand(null);
      }

      // If the selected camera disappeared, fall back to auto selection
      if (selected && videoDevs.length > 0 && !selectedDev) {
        selectedCameraRef.current = '';
        setSelectedCameraId('');
      }

      if (!selected && labeled.length > 0) {
        if (externalCam) {
          selectedCameraRef.current = externalCam.deviceId;
          setSelectedCameraId(externalCam.deviceId);
        } else {
          const back = labeled.find((d) => /back|environment|rear/i.test(d.label));
          const pick = (back || labeled[0]).deviceId;
          selectedCameraRef.current = pick;
          setSelectedCameraId(pick);
        }
      }
    } catch (e) {
      console.warn('[Camera] Enumerate error:', e);
    }
  }, []);

  useEffect(() => {
    refreshCameras();
    const md = navigator.mediaDevices;
    if (md?.addEventListener) md.addEventListener('devicechange', refreshCameras);
    return () => {
      if (md?.removeEventListener) md.removeEventListener('devicechange', refreshCameras);
    };
  }, [refreshCameras]);

  // Handle Orientation
  const handleOrientation = async (val) => {
    setOrientation(val);
    try {
      if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
      if (screen.orientation && screen.orientation.lock) {
        await screen.orientation.lock(val);
      }
    } catch (e) {
      console.warn('Orientation lock failed:', e);
    }
  };

  // ── Gyroscope UI Toggle ──
  const enableGyroSteady = async () => {
    if (gyroSteady) {
      setGyroSteady(false);
      return;
    }
    // Request permission for iOS
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      try {
        const perm = await DeviceOrientationEvent.requestPermission();
        if (perm === 'granted') setGyroSteady(true);
        else alert('Gyroscope permission denied. Please allow it in settings.');
      } catch (e) { console.error('Gyro error', e); }
    } else {
      setGyroSteady(true); // Non-iOS or older
    }
  };

  // ── Gyroscope Tracking ──
  useEffect(() => {
    if (!gyroSteady) return;

    orientationData.current = { pitch: null, yaw: null };
    targetOrientation.current = { pitch: null, yaw: null };
    gyroOffset.current = { x: 0, y: 0 };

    const handleOrientationEvent = (e) => {
      if (e.beta === null || e.gamma === null) return;

      let pitch = e.beta;
      let yaw = e.gamma;

      const angle = window.screen?.orientation?.angle || 0;
      if (angle === 90) { pitch = -e.gamma; yaw = e.beta; }
      else if (angle === -90 || angle === 270) { pitch = e.gamma; yaw = -e.beta; }
      else if (angle === 180) { pitch = -e.beta; yaw = -e.gamma; }

      if (orientationData.current.pitch === null) {
        orientationData.current = { pitch, yaw };
        targetOrientation.current = { pitch, yaw };
        return;
      }

      // Smooth follow (Low-pass filter for the "intended" direction)
      targetOrientation.current.pitch += (pitch - targetOrientation.current.pitch) * 0.05;
      targetOrientation.current.yaw += (yaw - targetOrientation.current.yaw) * 0.05;

      const shakePitch = pitch - targetOrientation.current.pitch;
      const shakeYaw = yaw - targetOrientation.current.yaw;

      // 30 px per degree is an estimate at 1x. Scales up heavily when zoomed in!
      const ppx = 30 * zoom;

      gyroOffset.current.y = shakePitch * ppx;
      gyroOffset.current.x = shakeYaw * ppx;
    };

    window.addEventListener('deviceorientation', handleOrientationEvent);
    return () => window.removeEventListener('deviceorientation', handleOrientationEvent);
  }, [gyroSteady, zoom]);

  // ── Start camera (serialized, quality-preserving, fallback-friendly) ──
  const startCamera = useCallback(async () => {
    const seq = ++startSeqRef.current;

    if (!navigator.mediaDevices?.getUserMedia) {
      console.error('[Camera] getUserMedia is not available (HTTPS is required on mobile).');
      setErrorDetail(window.isSecureContext
        ? 'This browser does not expose camera access (navigator.mediaDevices.getUserMedia missing).'
        : 'Camera access requires HTTPS on mobile browsers. Open the secure Tailscale / Cloudflare HTTPS link.');
      if (seq === startSeqRef.current && !streamRef.current) setStatus('camera-error');
      return null;
    }

    try {
      const s = settingsRef.current;
      const r = resMap[s.resolution] || resMap['720p'];
      const fps = s.frameRate || 30;

      const videoConstraints = {
        width: { ideal: r.width },
        height: { ideal: r.height },
        frameRate: { ideal: fps, max: fps },
      };
      if (s.selectedCameraId) videoConstraints.deviceId = { ideal: s.selectedCameraId };
      else if (s.facingMode) videoConstraints.facingMode = { ideal: s.facingMode };
      if (s.stabilization && s.stabilization !== 'off') {
        videoConstraints.videoStabilizationMode = { ideal: s.gyroSteady ? 'cinematic' : s.stabilization };
      }
      if (s.blur) videoConstraints.backgroundBlur = true;

      const audioConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      const getUM = (constraints) => navigator.mediaDevices.getUserMedia(constraints);

      // Acquire the new stream BEFORE stopping the old one so a failed
      // settings change never kills an already-working feed.
      let rawStream = null;
      let audioDeniedWarning = '';
      try {
        rawStream = await getUM({ video: videoConstraints, audio: audioConstraints });
      } catch (err1) {
        // Retry with lighter video + audio first before dropping audio
        const lightVideo = {
          width: { ideal: r.width },
          height: { ideal: r.height },
          frameRate: { ideal: fps, max: fps },
        };
        if (s.selectedCameraId) lightVideo.deviceId = { ideal: s.selectedCameraId };
        else if (s.facingMode) lightVideo.facingMode = { ideal: s.facingMode };
        try {
          rawStream = await getUM({ video: lightVideo, audio: true });
        } catch (errAudio) {
          try {
            rawStream = await getUM({ video: lightVideo, audio: false });
            audioDeniedWarning = 'Microphone unavailable or denied — streaming video only. Enable microphone permission in browser settings for audio.';
          } catch (err2) {
            try {
              rawStream = await getUM({ video: true, audio: false });
              audioDeniedWarning = 'Using default camera (video only).';
            } catch (err3) {
              console.error('[Camera] getUserMedia failed:', err1?.name, err1?.message, '| retry:', err2?.name, err2?.message);
              const errName = err1?.name || err2?.name || err3?.name || '';
              if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
                setErrorDetail('Camera permission was denied. Tap the lock/settings icon in your browser address bar, allow Camera & Microphone, then tap Retry.');
              } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
                setErrorDetail('No camera was found on this device.');
              } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
                setErrorDetail('Your camera is currently busy in another app. Close other camera apps and tap Retry.');
              } else {
                setErrorDetail(err1?.message || 'Could not start camera.');
              }
              throw err1 || err2 || err3;
            }
          }
        }
      }
      setMicWarning(audioDeniedWarning);
      setErrorDetail('');

      // A newer startCamera() call superseded this one while we waited
      if (seq !== startSeqRef.current) {
        stopMediaStream(rawStream);
        return null;
      }

      // Stop old tracks only after the replacement is in hand
      const oldRaw = rawStreamRef.current;
      const oldFinal = streamRef.current;
      if (oldRaw) stopMediaStream(oldRaw);
      if (oldFinal && oldFinal !== oldRaw) stopMediaStream(oldFinal);

      rawStreamRef.current = rawStream;
      const rawTrack = rawStream.getVideoTracks()[0] || null;
      rawTrackRef.current = rawTrack;
      if (!rawTrack) {
        stopMediaStream(rawStream);
        rawStreamRef.current = null;
        if (seq === startSeqRef.current && !streamRef.current) setStatus('camera-error');
        return null;
      }
      try { rawTrack.contentHint = 'motion'; } catch (_) {}

      // Check zoom capabilities on raw hardware track
      const caps = typeof rawTrack.getCapabilities === 'function' ? rawTrack.getCapabilities() : {};
      if (caps.zoom && typeof caps.zoom.max === 'number') {
        setZoomRange({ min: caps.zoom.min || 1, max: caps.zoom.max || 1, step: 0.01 });
      } else {
        setZoomRange({ min: 1, max: 1, step: 0.01 });
      }

      // Detect Pro Control capabilities
      const detectedCaps = {};
      const rawSettings = typeof rawTrack.getSettings === 'function' ? rawTrack.getSettings() : {};
      const proProps = ['iso', 'exposureCompensation', 'focusDistance', 'colorTemperature', 'exposureTime', 'brightness'];
      proProps.forEach((prop) => {
        if (caps[prop] && typeof caps[prop].min === 'number') {
          detectedCaps[prop] = { min: caps[prop].min, max: caps[prop].max, step: caps[prop].step || 1 };
        }
      });
      if (Object.keys(detectedCaps).length > 0) {
        setProCaps(detectedCaps);
        const initVals = {};
        proProps.forEach((prop) => {
          initVals[prop] = rawSettings[prop] ?? detectedCaps[prop]?.min ?? null;
        });
        setProValues((prev) => ({ ...prev, ...initVals }));
        setProModes({
          exposureMode: rawSettings.exposureMode || 'continuous',
          focusMode: rawSettings.focusMode || 'continuous',
          whiteBalanceMode: rawSettings.whiteBalanceMode || 'continuous',
        });
      } else {
        setProCaps(null);
      }

      // Hardware zoom (if previously zoomed)
      if (s.zoom > 1 && caps.zoom) {
        try { await rawTrack.applyConstraints({ advanced: [{ zoom: s.zoom }] }); } catch (_) {}
      }

      const maxBitrate = getProfileBitrates(s.resolution, fps).maxBitrate;
      let finalStream = rawStream;

      // Canvas pipeline only when software processing is actually active.
      // Canvas uses the camera's native frame size (no upscaling) to preserve quality.
      const useCanvas = Boolean(s.gyroSteady || s.canvasProcessing);
      if (useCanvas) {
        const canvas = canvasRef.current || document.createElement('canvas');
        canvasRef.current = canvas;
        const canvasSupported = canvas && typeof canvas.captureStream === 'function';
        if (canvasSupported) {
          if (!rawVideoRef.current) {
            rawVideoRef.current = document.createElement('video');
            rawVideoRef.current.autoplay = true;
            rawVideoRef.current.playsInline = true;
            rawVideoRef.current.muted = true;
          }
          rawVideoRef.current.srcObject = rawStream;
          try { await rawVideoRef.current.play(); } catch (_) {}

          const cw = rawSettings.width || r.width;
          const ch = rawSettings.height || r.height;
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d');

          const render = () => {
            if (!mountedRef.current || !renderLoopRef.current) return;
            const rv = rawVideoRef.current;
            if (rv && rv.readyState >= 2 && ctx) {
              const sf = softFiltersRef.current;
              const hasFilter = sf.brightness !== 1 || sf.contrast !== 1 || sf.saturate !== 1;
              ctx.filter = hasFilter ? `brightness(${sf.brightness}) contrast(${sf.contrast}) saturate(${sf.saturate})` : 'none';
              if (s.gyroSteady) {
                ctx.fillStyle = '#000';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                // Scale up by 20% to create a moving margin for gyro
                const scale = 1.2;
                const w = canvas.width * scale;
                const h = canvas.height * scale;
                const ccx = canvas.width / 2;
                const ccy = canvas.height / 2;
                const marginX = canvas.width * ((scale - 1) / 2);
                const marginY = canvas.height * ((scale - 1) / 2);
                const offX = Math.max(-marginX, Math.min(marginX, gyroOffset.current.x));
                const offY = Math.max(-marginY, Math.min(marginY, gyroOffset.current.y));
                ctx.drawImage(rv, ccx - w / 2 - offX, ccy - h / 2 - offY, w, h);
              } else {
                ctx.drawImage(rv, 0, 0, canvas.width, canvas.height);
              }

              if (sf.warmth !== 0) {
                ctx.filter = 'none';
                ctx.globalCompositeOperation = 'soft-light';
                const alpha = Math.abs(sf.warmth) * 0.45;
                ctx.fillStyle = sf.warmth > 0 ? `rgba(255, 147, 41, ${alpha})` : `rgba(70, 130, 240, ${alpha})`;
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.globalCompositeOperation = 'source-over';
              }
              if (hasFilter) ctx.filter = 'none';
            }
            // Drive processing only when a new video frame arrives (avoids redundant 4K draws on 120Hz screens)
            if (rv && typeof rv.requestVideoFrameCallback === 'function') {
              renderLoopRef.current = { type: 'rvfc', id: rv.requestVideoFrameCallback(render), el: rv };
            } else {
              renderLoopRef.current = { type: 'raf', id: requestAnimationFrame(render) };
            }
          };
          const cancelRenderLoop = (handle) => {
            if (!handle) return;
            if (typeof handle === 'number') {
              cancelAnimationFrame(handle);
            } else if (handle.type === 'rvfc' && handle.el?.cancelVideoFrameCallback) {
              try { handle.el.cancelVideoFrameCallback(handle.id); } catch (_) {}
            } else if (handle.type === 'raf') {
              cancelAnimationFrame(handle.id);
            }
          };
          cancelRenderLoop(renderLoopRef.current);
          renderLoopRef.current = { type: 'active', id: 0 };
          render();

          const canvasStream = canvas.captureStream(fps);
          const canvasTrack = canvasStream.getVideoTracks()[0];
          if (canvasTrack) {
            try { canvasTrack.contentHint = 'motion'; } catch (_) {}
            const rawAudio = rawStream.getAudioTracks()[0] || null;
            if (rawAudio) canvasStream.addTrack(rawAudio);
            finalStream = canvasStream;
          } else {
            cancelRenderLoop(renderLoopRef.current);
            renderLoopRef.current = null;
          }
        }
      } else if (renderLoopRef.current) {
        if (typeof renderLoopRef.current === 'number') cancelAnimationFrame(renderLoopRef.current);
        else if (renderLoopRef.current.type === 'rvfc' && renderLoopRef.current.el?.cancelVideoFrameCallback) {
          try { renderLoopRef.current.el.cancelVideoFrameCallback(renderLoopRef.current.id); } catch (_) {}
        } else if (renderLoopRef.current.type === 'raf') {
          cancelAnimationFrame(renderLoopRef.current.id);
        }
        renderLoopRef.current = null;
        if (rawVideoRef.current) {
          try { rawVideoRef.current.pause(); } catch (_) {}
        }
      }

      // Respect the mute toggle across camera restarts
      finalStream.getTracks().forEach((t) => {
        try {
          if (t.kind === 'audio') t.enabled = !mutedRef.current;
          else t.enabled = true;
        } catch (_) {}
      });

      streamRef.current = finalStream;
      trackRef.current = finalStream.getVideoTracks()[0] || null;

      if (videoRef.current) {
        attachStreamToVideo(videoRef.current, finalStream, { muted: true });
      }

      // Refresh camera list now that permission is granted (labels/ids are final)
      refreshCameras();

      // Swap tracks on every open viewer connection without renegotiation
      const liveVideo = finalStream.getVideoTracks().find((t) => t.readyState === 'live') || finalStream.getVideoTracks()[0] || null;
      const liveAudio = finalStream.getAudioTracks().find((t) => t.readyState === 'live') || null;
      for (const [pid, pc] of peersRef.current) {
        if (!pc || typeof pc !== 'object' || pc.connectionState === 'closed') continue;
        const videoSender = findSenderByKind(pc, 'video');
        if (videoSender && liveVideo) {
          try {
            await videoSender.replaceTrack(liveVideo);
            abrBitrateRef.current.set(pid, maxBitrate);
            abrStateRef.current.delete(pid);
            applyVideoEncoderParams(videoSender, { resolution: s.resolution, fps, maxBitrate });
          } catch (err) {
            console.warn('[Camera] sender.replaceTrack(video) failed:', err?.message || err);
          }
        }
        const audioSender = findSenderByKind(pc, 'audio');
        if (audioSender) {
          try { await audioSender.replaceTrack(liveAudio); } catch (_) {}
        }
      }

      lastAppliedSettingsKeyRef.current = settingsKeyRef.current;

      if (!mountedRef.current) return finalStream;

      // Flush viewers only when the operator has explicitly started streaming
      if (isPublishingRef.current && pendingPeersRef.current.size > 0) {
        const queued = [...pendingPeersRef.current];
        pendingPeersRef.current.clear();
        queued.forEach((peerId) => handlePeerJoinedRef.current?.({ peerId }));
      }

      return finalStream;
    } catch (err) {
      console.error('[Camera] startCamera error:', err);
      if (seq === startSeqRef.current) {
        const current = streamRef.current;
        const stillLive = current && current.getVideoTracks().some((t) => t.readyState === 'live');
        // Don't kill an existing healthy feed because a settings change failed
        if (!stillLive) setStatus('camera-error');
      }
      return null;
    }
  }, [refreshCameras]);

  // Restart camera when capture settings change (debounced + serialized)
  useEffect(() => {
    if (statusRef.current !== 'ready' || lastAppliedSettingsKeyRef.current === settingsKey) {
      return undefined;
    }
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
    restartTimerRef.current = setTimeout(() => {
      restartTimerRef.current = null;
      if (mountedRef.current && statusRef.current === 'ready') startCamera();
    }, 120);
    return () => {
      if (restartTimerRef.current) {
        clearTimeout(restartTimerRef.current);
        restartTimerRef.current = null;
      }
    };
  }, [settingsKey, startCamera, status]);

  // ── Viewer / WebRTC peer management ──
  const updateViewerState = useCallback(() => {
    const count = peersRef.current.size;
    setViewers(count);
    if (!isPublishingRef.current) {
      setStreaming(false);
      setStreamPhase('standby');
      return;
    }
    if (count === 0) {
      setStreaming(false);
      setStreamPhase('waiting');
      return;
    }
    // Never claim 'live' until at least one peer is connected AND bytes are actively sent
    const anyConnected = [...peersRef.current.values()].some((pc) => pc?.connectionState === 'connected');
    if (anyConnected && latestTelemetryRef.current.bytesSent > 0) {
      setStreaming(true);
      setStreamPhase('live');
    } else if (anyConnected) {
      setStreaming(false);
      setStreamPhase('connecting');
    } else {
      const anyDisconnected = [...peersRef.current.values()].some((pc) => pc?.connectionState === 'disconnected');
      setStreaming(false);
      setStreamPhase(anyDisconnected ? 'reconnecting' : 'connecting');
    }
  }, []);

  const cleanupPeer = useCallback((peerId, pc) => {
    const current = peersRef.current.get(peerId);
    if (current !== pc) return;
    peersRef.current.delete(peerId);
    peerStatsPrevRef.current.delete(peerId);
    abrStateRef.current.delete(peerId);
    abrBitrateRef.current.delete(peerId);
    if (pc.__disconnectTimer) { clearTimeout(pc.__disconnectTimer); pc.__disconnectTimer = null; }
    closePeer(pc);
    iceQueuesRef.current.delete(peerId);
    const audioTrack = remoteAudioTracksRef.current.get(peerId);
    if (audioTrack) {
      remoteAudioTracksRef.current.delete(peerId);
      try {
        const audioStream = audioRef.current?.srcObject;
        if (audioStream && typeof audioStream.removeTrack === 'function') {
          audioStream.removeTrack(audioTrack);
          if (audioStream.getTracks().length === 0 && audioRef.current) audioRef.current.srcObject = null;
        }
      } catch (_) {}
    }
    updateViewerState();
  }, [updateViewerState]);

  const sendIceRestartOffer = useCallback(async (peerId, pc) => {
    if (!pc || pc.connectionState === 'closed' || !sigSocketRef.current?.connected) return;
    try {
      pc.restartIce?.();
      const offer = await pc.createOffer({ iceRestart: true });
      offer.sdp = forceTargetBitrateSDP(offer.sdp, settingsRef.current.resolution, settingsRef.current.frameRate);
      await pc.setLocalDescription(offer);
      if (peersRef.current.get(peerId) !== pc || !sigSocketRef.current?.connected) return;
      sigSocketRef.current.emit('offer', {
        targetId: peerId,
        sdp: pc.localDescription,
        streamId: deviceIdRef.current,
      });
      lastOfferSentRef.current.set(peerId, Date.now());
      console.log('[Camera] Sent ICE restart offer to', peerId);
    } catch (err) {
      console.warn('[Camera] ICE restart failed for', peerId, err?.message || err);
    }
  }, []);

  const createPeerConnection = useCallback(async (peerId, { useRelayOnly = false } = {}) => {
    const existing = peersRef.current.get(peerId);
    if (existing) {
      peersRef.current.delete(peerId);
      peerStatsPrevRef.current.delete(peerId);
      abrStateRef.current.delete(peerId);
      abrBitrateRef.current.delete(peerId);
      if (existing.__disconnectTimer) clearTimeout(existing.__disconnectTimer);
      closePeer(existing);
      iceQueuesRef.current.delete(peerId);
      const oldTrack = remoteAudioTracksRef.current.get(peerId);
      if (oldTrack) {
        remoteAudioTracksRef.current.delete(peerId);
        try { audioRef.current?.srcObject?.removeTrack?.(oldTrack); } catch (_) {}
      }
    }

    const sourceStream = streamRef.current;
    const videoTrack = sourceStream?.getVideoTracks().find((t) => t.readyState === 'live') || null;
    if (!sourceStream || !videoTrack) return null;

    const relayPolicy = (useRelayOnly || forceRelayRef.current) ? 'relay' : 'all';
    const iceConfig = await getIceConfig({
      token: sessionTokenRef.current,
      iceTransportPolicy: relayPolicy,
    });
    const turnMeta = getLastTurnInfo();
    setLiveStats((prev) => ({ ...prev, hasRelay: turnMeta.hasRelay, turnProvider: turnMeta.provider }));

    // Bail if another setup replaced our intent while awaiting ICE config
    if (!isPublishingRef.current) return null;
    if (streamRef.current !== sourceStream) {
      const stillLive = streamRef.current?.getVideoTracks().some((t) => t.readyState === 'live');
      if (!stillLive) return null;
    }

    const pc = new RTCPeerConnection(iceConfig);
    pc.__useRelayOnly = relayPolicy === 'relay';
    peersRef.current.set(peerId, pc);

    const br = getProfileBitrates(settingsRef.current.resolution, settingsRef.current.frameRate);
    abrBitrateRef.current.set(peerId, br.maxBitrate);
    abrStateRef.current.set(peerId, { badStreak: 0, severeStreak: 0, goodStreak: 0, scaleDown: 1.0, fpsCap: settingsRef.current.frameRate || 30 });

    const activeVideo = streamRef.current?.getVideoTracks().find((t) => t.readyState === 'live') || null;
    const activeAudio = streamRef.current?.getAudioTracks().find((t) => t.readyState === 'live') || null;

    if (activeVideo) {
      const sender = pc.addTrack(activeVideo, streamRef.current);
      sender.__kind = 'video';
      preferVideoCodec(pc, 'sender');
      applyVideoEncoderParams(sender, {
        resolution: settingsRef.current.resolution,
        fps: settingsRef.current.frameRate,
        maxBitrate: br.maxBitrate,
      });
    } else {
      closePeer(pc);
      peersRef.current.delete(peerId);
      return null;
    }
    if (activeAudio) {
      const audioSender = pc.addTrack(activeAudio, streamRef.current);
      audioSender.__kind = 'audio';
    } else {
      // Still offer a receive-only audio m-line so Production talkback can reach us
      try { pc.addTransceiver('audio', { direction: 'recvonly' }); } catch (_) {}
    }

    pc.ontrack = (e) => {
      if (peersRef.current.get(peerId) !== pc) return;
      if (e.track.kind === 'audio') {
        remoteAudioTracksRef.current.set(peerId, e.track);
        try { e.track.enabled = true; } catch (_) {}
        let talkbackStream = audioRef.current?.srcObject;
        if (!talkbackStream || typeof talkbackStream.addTrack !== 'function') {
          talkbackStream = new MediaStream();
          if (audioRef.current) audioRef.current.srcObject = talkbackStream;
        }
        if (!talkbackStream.getTracks().includes(e.track)) talkbackStream.addTrack(e.track);
        if (audioRef.current) {
          audioRef.current.muted = false;
          audioRef.current.play().catch((err) => console.warn('[Camera] Talkback playback failed:', err?.message || err));
        }
      }
    };

    pc.onicecandidate = (e) => {
      if (e.candidate && sigSocketRef.current?.connected) {
        sigSocketRef.current.emit('ice-candidate', {
          targetId: peerId,
          candidate: e.candidate,
          streamId: deviceIdRef.current,
        });
      }
    };

    pc.onicecandidateerror = (e) => {
      if (e.errorCode !== 701) {
        console.warn('[Camera] ICE candidate error:', e.errorCode, e.errorText, e.url);
      }
    };

    pc.onconnectionstatechange = () => {
      if (peersRef.current.get(peerId) !== pc) return;
      const state = pc.connectionState;
      console.log('[Camera] Connection state:', peerId, state);
      if (state === 'connected') {
        if (pc.__disconnectTimer) { clearTimeout(pc.__disconnectTimer); pc.__disconnectTimer = null; }
        relayFallbackUsedRef.current.delete(peerId);
        const curBps = abrBitrateRef.current.get(peerId) || br.maxBitrate;
        applyVideoEncoderParams(findSenderByKind(pc, 'video'), {
          resolution: settingsRef.current.resolution,
          fps: settingsRef.current.frameRate,
          maxBitrate: curBps,
        });
        applyReceiverQuality(pc);
        updateViewerState();
      } else if (state === 'failed') {
        // Automatic TURN relay-only fallback on strict 4G/5G CGNAT networks
        if (
          isPublishingRef.current &&
          !pc.__useRelayOnly &&
          !relayFallbackUsedRef.current.has(peerId) &&
          getLastTurnInfo().hasRelay
        ) {
          relayFallbackUsedRef.current.add(peerId);
          console.warn('[Camera] Direct ICE failed — retrying via TURN relay-only for', peerId);
          cleanupPeer(peerId, pc);
          setStreamPhase('reconnecting');
          handlePeerJoinedRef.current?.({ peerId, useRelayOnly: true, bypassDebounce: true });
        } else {
          cleanupPeer(peerId, pc);
        }
      } else if (state === 'disconnected') {
        setStreamPhase('reconnecting');
        if (pc.__disconnectTimer) clearTimeout(pc.__disconnectTimer);
        // Attempt ICE restart quickly before tearing down (survives Wi-Fi <-> 4G handoff)
        sendIceRestartOffer(peerId, pc);
        pc.__disconnectTimer = setTimeout(() => {
          if (peersRef.current.get(peerId) === pc && pc.connectionState !== 'connected') {
            if (!pc.__useRelayOnly && !relayFallbackUsedRef.current.has(peerId) && getLastTurnInfo().hasRelay) {
              relayFallbackUsedRef.current.add(peerId);
              cleanupPeer(peerId, pc);
              handlePeerJoinedRef.current?.({ peerId, useRelayOnly: true, bypassDebounce: true });
            } else {
              cleanupPeer(peerId, pc);
            }
          }
        }, 7000);
      } else if (state === 'closed') {
        if (peersRef.current.get(peerId) === pc) cleanupPeer(peerId, pc);
      }
    };

    return pc;
  }, [cleanupPeer, sendIceRestartOffer, updateViewerState]);

  // When a production viewer joins our room, send them a fresh offer
  const handlePeerJoined = useCallback(async ({ peerId, useRelayOnly = false, bypassDebounce = false } = {}) => {
    if (!peerId || !isPublishingRef.current) return;
    if (!sigSocketRef.current?.connected) return;

    // Protect mobile phone CPU & uplink from unbounded direct viewer fan-out
    if (!peersRef.current.has(peerId) && peersRef.current.size >= maxPeersRef.current) {
      sigSocketRef.current.emit('peer-rejected', {
        targetId: peerId,
        reason: `Camera viewer limit (${maxPeersRef.current}) reached. Use /output/pgm relay for extra viewers.`,
        streamId: deviceIdRef.current,
      });
      return;
    }

    const now = Date.now();
    if (!bypassDebounce && offerInFlightRef.current.has(peerId)) return;
    if (!bypassDebounce && now - (lastOfferSentRef.current.get(peerId) || 0) < 1200) return;

    const currentStream = streamRef.current;
    const hasLiveVideo = currentStream && currentStream.getVideoTracks().some((t) => t.readyState === 'live');
    if (!hasLiveVideo) {
      pendingPeersRef.current.add(peerId);
      return;
    }

    pendingPeersRef.current.delete(peerId);
    offerInFlightRef.current.set(peerId, now);
    let pc = null;
    try {
      pc = await createPeerConnection(peerId, { useRelayOnly });
      if (!pc) {
        if (isPublishingRef.current) pendingPeersRef.current.add(peerId);
        return;
      }
      const offer = await pc.createOffer();
      offer.sdp = forceTargetBitrateSDP(offer.sdp, settingsRef.current.resolution, settingsRef.current.frameRate);
      await pc.setLocalDescription(offer);
      if (peersRef.current.get(peerId) !== pc) return;
      if (!sigSocketRef.current?.connected || !isPublishingRef.current) {
        if (isPublishingRef.current) pendingPeersRef.current.add(peerId);
        cleanupPeer(peerId, pc);
        return;
      }
      sigSocketRef.current.emit('offer', {
        targetId: peerId,
        sdp: pc.localDescription,
        streamId: deviceIdRef.current,
      });
      lastOfferSentRef.current.set(peerId, Date.now());
      applyVideoEncoderParams(findSenderByKind(pc, 'video'), {
        resolution: settingsRef.current.resolution,
        fps: settingsRef.current.frameRate,
        maxBitrate: abrBitrateRef.current.get(peerId) || getProfileBitrates(settingsRef.current.resolution, settingsRef.current.frameRate).maxBitrate,
      });
      updateViewerState();
    } catch (err) {
      console.warn('[Camera] Failed to send offer to', peerId, err);
      if (pc) cleanupPeer(peerId, pc);
      pendingPeersRef.current.delete(peerId);
    } finally {
      offerInFlightRef.current.delete(peerId);
    }
  }, [createPeerConnection, cleanupPeer, updateViewerState]);
  handlePeerJoinedRef.current = handlePeerJoined;

  // Handle answer from production viewer
  const handleAnswer = useCallback(async ({ fromId, sdp } = {}) => {
    if (!fromId || !sdp) return;
    const pc = peersRef.current.get(fromId);
    if (!pc || pc.signalingState !== 'have-local-offer' || pc.__answering) return;
    pc.__answering = true;
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      const queue = iceQueuesRef.current.get(fromId);
      if (queue && queue.length > 0) {
        iceQueuesRef.current.delete(fromId);
        for (const c of queue) {
          try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch (_) {}
        }
      }
      applyVideoEncoderParams(findSenderByKind(pc, 'video'), {
        resolution: settingsRef.current.resolution,
        fps: settingsRef.current.frameRate,
        maxBitrate: abrBitrateRef.current.get(fromId) || getProfileBitrates(settingsRef.current.resolution, settingsRef.current.frameRate).maxBitrate,
      });
      applyReceiverQuality(pc);
    } catch (err) {
      console.warn('[Camera] Failed to apply answer from', fromId, err?.message || err);
      // Bad/corrupt answer — drop this peer connection so Production's retry
      // (request-offer → need-offer) negotiates a clean one.
      cleanupPeer(fromId, pc);
    } finally {
      pc.__answering = false;
    }
  }, [cleanupPeer]);

  // Handle ICE candidate from production viewer
  const handleIceCandidate = useCallback(async ({ fromId, candidate } = {}) => {
    if (!fromId || !candidate) return;
    const pc = peersRef.current.get(fromId);
    if (!pc) return;
    if (pc.remoteDescription) {
      try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch (_) {}
    } else {
      if (!iceQueuesRef.current.has(fromId)) iceQueuesRef.current.set(fromId, []);
      iceQueuesRef.current.get(fromId).push(candidate);
    }
  }, []);

  // When production viewer leaves / signaling disconnects
  const handlePeerLeft = useCallback(({ peerId } = {}) => {
    if (!peerId) return;
    pendingPeersRef.current.delete(peerId);
    lastOfferSentRef.current.delete(peerId);
    offerInFlightRef.current.delete(peerId);
    iceQueuesRef.current.delete(peerId);
    const pc = peersRef.current.get(peerId);
    if (pc) cleanupPeer(peerId, pc);
  }, [cleanupPeer]);

  // ── Flip camera ──
  const flipCamera = async () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    selectedCameraRef.current = '';
    setSelectedCameraId(''); // clear specific lens when flipping to front
  };

  // ── Toggle torch ──
  const toggleTorch = async () => {
    const targetTrack = rawTrackRef.current || trackRef.current;
    if (!targetTrack) return;
    try {
      const caps = typeof targetTrack.getCapabilities === 'function' ? targetTrack.getCapabilities() : {};
      if (caps.torch) {
        const next = !isTorch;
        await targetTrack.applyConstraints({ advanced: [{ torch: next }] });
        setIsTorch(next);
      }
    } catch (e) { console.error('Torch error:', e); }
  };

  // ── Toggle mute ──
  const toggleMute = () => {
    const next = !isMuted;
    mutedRef.current = next;
    setIsMuted(next);
    const streams = [rawStreamRef.current, streamRef.current];
    streams.forEach((stream) => {
      if (!stream) return;
      stream.getAudioTracks().forEach((t) => { t.enabled = !next; });
    });
  };

  // ── Zoom Handler (Smoothed & Throttled) ──
  const handleZoom = async (e) => {
    const val = parseFloat(e.target.value);
    setZoom(val); // Instant UI update for smooth slider dragging

    const targetTrack = rawTrackRef.current || trackRef.current;
    if (targetTrack) {
      const now = Date.now();

      // Throttle hardware API calls to max 20 times per second (every 50ms)
      if (now - lastZoomTimeRef.current > 50) {
        lastZoomTimeRef.current = now;
        try {
          await targetTrack.applyConstraints({ advanced: [{ zoom: val }] });
        } catch (err) {}
      } else {
        // Guarantee the very last frame of zoom is applied when the user stops dragging
        if (zoomTimeoutRef.current) clearTimeout(zoomTimeoutRef.current);
        zoomTimeoutRef.current = setTimeout(async () => {
          lastZoomTimeRef.current = Date.now();
          try {
            await targetTrack.applyConstraints({ advanced: [{ zoom: val }] });
          } catch (err) {}
        }, 50);
      }
    }
  };

  // ── Pro Manual Control Handler ──
  const applyProConstraint = async (setting, value) => {
    const targetTrack = rawTrackRef.current || trackRef.current;
    if (!targetTrack) return;

    // Update local state immediately for smooth slider
    setProValues((prev) => ({ ...prev, [setting]: value }));

    try {
      // When user drags a manual slider, switch the corresponding mode to manual
      const modeUpdates = {};
      if (setting === 'iso' || setting === 'exposureCompensation' || setting === 'exposureTime') {
        if (proModes.exposureMode !== 'manual') {
          modeUpdates.exposureMode = 'manual';
          setProModes((prev) => ({ ...prev, exposureMode: 'manual' }));
        }
      }
      if (setting === 'focusDistance') {
        if (proModes.focusMode !== 'manual') {
          modeUpdates.focusMode = 'manual';
          setProModes((prev) => ({ ...prev, focusMode: 'manual' }));
        }
      }
      if (setting === 'colorTemperature') {
        if (proModes.whiteBalanceMode !== 'manual') {
          modeUpdates.whiteBalanceMode = 'manual';
          setProModes((prev) => ({ ...prev, whiteBalanceMode: 'manual' }));
        }
      }

      await targetTrack.applyConstraints({ advanced: [{ ...modeUpdates, [setting]: value }] });
    } catch (err) {
      console.warn('Pro control error:', setting, err);
    }
  };

  // ── Reset a pro mode back to Auto ──
  const resetProModeToAuto = async (mode) => {
    const targetTrack = rawTrackRef.current || trackRef.current;
    if (!targetTrack) return;
    try {
      await targetTrack.applyConstraints({ advanced: [{ [mode]: 'continuous' }] });
      setProModes((prev) => ({ ...prev, [mode]: 'continuous' }));
    } catch (err) {
      console.warn('Pro auto reset error:', mode, err);
    }
  };

  // ── Software Filter Handler (Canvas-based) ──
  const handleSoftControl = (key, value) => {
    softFiltersRef.current = { ...softFiltersRef.current, [key]: value };
    setSoftDisplay((prev) => ({ ...prev, [key]: value }));
    // Activate canvas pipeline on first software adjustment
    if (!canvasProcessing) {
      setCanvasProcessing(true);
    }
  };

  const resetSoftFilters = () => {
    const defaults = { brightness: 1, contrast: 1, saturate: 1, warmth: 0 };
    softFiltersRef.current = defaults;
    setSoftDisplay(defaults);
  };

  // ── Fullscreen Toggle ──
  const toggleFullscreen = async () => {
    try {
      const doc = document.documentElement;
      if (!document.fullscreenElement) {
        if (doc.requestFullscreen) await doc.requestFullscreen();
        else if (doc.webkitRequestFullscreen) await doc.webkitRequestFullscreen();
        setIsFullscreen(true);
      } else {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) await document.webkitExitFullscreen();
        setIsFullscreen(false);
      }
    } catch (err) { console.warn('FS error:', err); }
  };

  // ── Remote Commands Listener ──
  useEffect(() => {
    if (!deviceId) return undefined;
    const devSock = deviceSocketRef.current;
    if (!devSock) return undefined;

    const cmdHandler = ({ cmd, payload, deviceId: targetDeviceId } = {}) => {
      if (targetDeviceId && targetDeviceId !== deviceIdRef.current) return;
      console.log('[Camera] Remote command:', cmd, payload);
      if (cmd === 'flip') {
        flipCamera();
      } else if (cmd === 'torch') {
        toggleTorch();
      } else if (cmd === 'mute') {
        toggleMute();
      } else if (cmd === 'ptz-zoom' && payload && payload.zoom !== undefined) {
        const min = zoomRange.min || 1;
        const max = zoomRange.max > 1 ? zoomRange.max : 3;
        const targetZoom = min + (payload.zoom / 100) * (max - min);
        setZoom(targetZoom);
        const targetTrack = rawTrackRef.current || trackRef.current;
        if (targetTrack) {
          targetTrack.applyConstraints({ advanced: [{ zoom: targetZoom }] }).catch(() => {});
        }
      }
    };

    devSock.on('camera-cmd', cmdHandler);
    return () => devSock.off('camera-cmd', cmdHandler);
  }, [deviceId, zoomRange]);

  // ── Battery & Network info & Mobile setup ──
  useEffect(() => {
    // Block mobile pull-to-refresh
    document.body.style.overscrollBehaviorY = 'none';

    let batteryObj = null;
    const onBattery = () => { if (batteryObj) setBattery(Math.round(batteryObj.level * 100)); };
    if ('getBattery' in navigator) {
      navigator.getBattery().then((b) => {
        batteryObj = b;
        onBattery();
        b.addEventListener?.('levelchange', onBattery);
      }).catch(() => {});
    }
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    const onConn = () => {
      if (!conn) return;
      setSignal(conn.downlink ? Math.min(100, Math.round(conn.downlink * 10)) : -1);
    };
    if (conn) {
      onConn();
      conn.addEventListener?.('change', onConn);
    }

    return () => {
      document.body.style.overscrollBehaviorY = 'auto';
      try { batteryObj?.removeEventListener?.('levelchange', onBattery); } catch (_) {}
      try { conn?.removeEventListener?.('change', onConn); } catch (_) {}
    };
  }, []);

  // ── Start / Stop Streaming (explicit user action after preview) ──
  const startStreaming = useCallback(async () => {
    const devId = deviceIdRef.current;
    if (!devId) return;
    if (!streamRef.current || !streamRef.current.getVideoTracks().some((t) => t.readyState === 'live')) {
      const s = await startCamera();
      if (!s) return;
    }

    setErrorDetail('');
    isPublishingRef.current = true;
    setIsPublishing(true);
    setStreamPhase('waiting');
    setElapsed(0);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => setElapsed((s) => s + 1), 1000);

    requestWakeLock();
    // Pre-fetch TURN credentials with the short-lived session JWT so relay is ready immediately
    getIceConfig({ token: sessionTokenRef.current, forceRefresh: false }).then(() => {
      const meta = getLastTurnInfo();
      setLiveStats((prev) => ({ ...prev, hasRelay: meta.hasRelay, turnProvider: meta.provider }));
    }).catch(() => {});

    const devSock = deviceSocketRef.current;
    const outSettings = typeof trackRef.current?.getSettings === 'function' ? trackRef.current.getSettings() : {};
    const profile = getProfile(settingsRef.current.resolution);
    if (devSock?.connected) {
      devSock.emit('stream:start', {
        resolution: outSettings.width && outSettings.height ? `${outSettings.width}x${outSettings.height}` : `${profile.width}x${profile.height}`,
        fps: Math.round(outSettings.frameRate || settingsRef.current.frameRate || 30),
        bitrate: Math.round(profile.startBitrate / 1000),
        codec: 'H264',
      });
    }

    const sigSock = sigSocketRef.current;
    if (sigSock?.connected) {
      sigSock.emit('join-room', { roomId: `camera-${devId}` });
    }
  }, [startCamera, requestWakeLock]);

  const stopStreaming = useCallback(() => {
    isPublishingRef.current = false;
    setIsPublishing(false);
    setStreaming(false);
    setStreamPhase('standby');
    setViewers(0);
    latestTelemetryRef.current = { bitrateKbps: 0, fps: 0, rttMs: 0, packetLossPct: 0, transportKey: '', bytesSent: 0, connected: false };
    setLiveStats((prev) => ({
      ...prev,
      bitrateKbps: 0,
      targetKbps: 0,
      fps: 0,
      rttMs: 0,
      packetLossPct: 0,
      transportLabel: '',
      transportKey: '',
      bytesSent: 0,
    }));

    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    setElapsed(0);
    releaseWakeLock();

    const devId = deviceIdRef.current;
    const sigSock = sigSocketRef.current;
    if (sigSock?.connected && devId) {
      sigSock.emit('leave-room', { roomId: `camera-${devId}` });
    }

    const devSock = deviceSocketRef.current;
    if (devSock?.connected) {
      devSock.emit('stream:stop');
    }

    pendingPeersRef.current.clear();
    offerInFlightRef.current.clear();
    lastOfferSentRef.current.clear();
    relayFallbackUsedRef.current.clear();
    peersRef.current.forEach((pc) => {
      if (pc.__disconnectTimer) clearTimeout(pc.__disconnectTimer);
      try { closePeer(pc); } catch (_) {}
    });
    peersRef.current.clear();
    peerStatsPrevRef.current.clear();
    abrStateRef.current.clear();
    abrBitrateRef.current.clear();
    iceQueuesRef.current.clear();
    remoteAudioTracksRef.current.clear();
    if (audioRef.current) audioRef.current.srcObject = null;
  }, [releaseWakeLock]);

  // ── Connect to server (pair -> short-lived JWT -> device + signaling sockets) ──
  useEffect(() => {
    if (!token) {
      setStatus('no-token');
      return undefined;
    }

    mountedRef.current = true;
    let cancelled = false;
    let devSock = null;
    let sigSock = null;

    const cleanupSession = () => {
      cancelled = true;
      isPublishingRef.current = false;
      setIsPublishing(false);
      startSeqRef.current += 1;
      if (restartTimerRef.current) { clearTimeout(restartTimerRef.current); restartTimerRef.current = null; }
      if (tokenRefreshTimerRef.current) { clearTimeout(tokenRefreshTimerRef.current); tokenRefreshTimerRef.current = null; }
      if (statsTimerRef.current) { clearInterval(statsTimerRef.current); statsTimerRef.current = null; }
      if (heartbeatRef.current) { clearInterval(heartbeatRef.current); heartbeatRef.current = null; }
      if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
      releaseWakeLock();

      if (devSock) {
        try { if (devSock.connected) devSock.emit('stream:stop'); } catch (_) {}
        devSock.removeAllListeners();
        devSock.disconnect();
      }
      if (sigSock) {
        sigSock.removeAllListeners();
        sigSock.disconnect();
      }
      deviceSocketRef.current = null;
      sigSocketRef.current = null;
      sessionTokenRef.current = '';

      if (renderLoopRef.current) {
        if (typeof renderLoopRef.current === 'number') cancelAnimationFrame(renderLoopRef.current);
        else if (renderLoopRef.current.type === 'rvfc' && renderLoopRef.current.el?.cancelVideoFrameCallback) {
          try { renderLoopRef.current.el.cancelVideoFrameCallback(renderLoopRef.current.id); } catch (_) {}
        } else if (renderLoopRef.current.type === 'raf') {
          cancelAnimationFrame(renderLoopRef.current.id);
        }
        renderLoopRef.current = null;
      }
      peersRef.current.forEach((pc) => {
        if (pc.__disconnectTimer) clearTimeout(pc.__disconnectTimer);
        try { closePeer(pc); } catch (_) {}
      });
      peersRef.current.clear();
      peerStatsPrevRef.current.clear();
      abrStateRef.current.clear();
      abrBitrateRef.current.clear();
      iceQueuesRef.current.clear();
      pendingPeersRef.current.clear();
      offerInFlightRef.current.clear();
      lastOfferSentRef.current.clear();
      relayFallbackUsedRef.current.clear();
      remoteAudioTracksRef.current.clear();
      stopMediaStream(rawStreamRef.current);
      if (streamRef.current && streamRef.current !== rawStreamRef.current) stopMediaStream(streamRef.current);
      rawStreamRef.current = null;
      streamRef.current = null;
      rawTrackRef.current = null;
      trackRef.current = null;
      if (rawVideoRef.current) {
        try { rawVideoRef.current.pause(); rawVideoRef.current.srcObject = null; } catch (_) {}
      }
      if (audioRef.current) audioRef.current.srcObject = null;
    };

    const scheduleTokenRefresh = (expiresAt) => {
      if (tokenRefreshTimerRef.current) clearTimeout(tokenRefreshTimerRef.current);
      const msUntilRefresh = Math.max(60_000, (expiresAt - Date.now()) - 5 * 60_000);
      tokenRefreshTimerRef.current = setTimeout(async () => {
        if (cancelled || !sessionTokenRef.current) return;
        try {
          const r = await fetch(`${URL}/api/devices/pair/refresh`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${sessionTokenRef.current}` },
          });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const data = await r.json();
          if (cancelled || !data?.session_token) return;
          sessionTokenRef.current = data.session_token;
          sessionExpiryRef.current = data.expires_at || (Date.now() + 3600_000);
          if (devSock) devSock.auth = { token: data.session_token };
          if (sigSock) sigSock.auth = { token: data.session_token };
          scheduleTokenRefresh(sessionExpiryRef.current);
        } catch (err) {
          console.warn('[Camera] Session refresh warning:', err?.message || err);
        }
      }, msUntilRefresh);
    };

    const bootstrap = async () => {
      setStatus('pairing');
      setErrorDetail('');
      try {
        const res = await fetch(`${URL}/api/devices/pair`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });
        const pairData = await res.json().catch(() => ({}));
        if (!res.ok || !pairData.session_token) {
          if (!cancelled) {
            setErrorDetail(pairData.error || `Pairing failed (HTTP ${res.status})`);
            setStatus('error');
          }
          return;
        }
        if (cancelled) return;

        sessionTokenRef.current = pairData.session_token;
        sessionExpiryRef.current = pairData.expires_at || (Date.now() + 3600_000);
        maxPeersRef.current = pairData.max_peers || 3;
        deviceIdRef.current = pairData.device_id;
        setDeviceId(pairData.device_id);
        setDeviceName(pairData.device_name || '');
        scheduleTokenRefresh(sessionExpiryRef.current);

        // Pre-warm camera preview immediately (does NOT start transmitting yet)
        startCamera();

        const authOpts = {
          ...SOCKET_OPTS,
          auth: (cb) => cb({ token: sessionTokenRef.current }),
        };
        devSock = io(`${URL}/devices`, authOpts);
        sigSock = io(`${URL}/signaling`, authOpts);
        deviceSocketRef.current = devSock;
        sigSocketRef.current = sigSock;

        const joinCameraRoomIfPublishing = () => {
          const did = deviceIdRef.current;
          if (!did || !sigSock.connected || !isPublishingRef.current) return;
          sigSock.emit('join-room', { roomId: `camera-${did}` });
        };

        devSock.on('connect', () => {
          setStatus((s) => (s === 'camera-error' ? s : 'registering'));
          devSock.emit('device:register', {});
        });

        devSock.on('connect_error', (err) => {
          console.warn('[Camera] Device socket error:', err?.message);
          if (/expired|invalid|revoked/i.test(err?.message || '')) {
            setErrorDetail(err.message);
            setStatus('error');
          } else if (statusRef.current === 'ready') {
            setStatus('reconnecting');
          }
        });

        devSock.on('device:registered', async ({ device_id, device_name, max_peers } = {}) => {
          if (!device_id || cancelled) return;
          deviceIdRef.current = device_id;
          setDeviceId(device_id);
          if (device_name) setDeviceName(device_name);
          if (max_peers) maxPeersRef.current = max_peers;
          setStatus((s) => (s === 'camera-error' ? s : 'ready'));
          if (statusRef.current !== 'camera-error') statusRef.current = 'ready';
          refreshCameras();

          // If we reconnected after a network drop while actively streaming, re-announce & rejoin
          if (isPublishingRef.current) {
            const outSettings = typeof trackRef.current?.getSettings === 'function' ? trackRef.current.getSettings() : {};
            const profile = getProfile(settingsRef.current.resolution);
            devSock.emit('stream:start', {
              resolution: outSettings.width && outSettings.height ? `${outSettings.width}x${outSettings.height}` : `${profile.width}x${profile.height}`,
              fps: Math.round(outSettings.frameRate || settingsRef.current.frameRate || 30),
              bitrate: Math.round(profile.startBitrate / 1000),
              codec: 'H264',
            });
            joinCameraRoomIfPublishing();
          }
        });

        devSock.on('device:error', ({ message } = {}) => {
          setErrorDetail(message || 'Device registration failed');
          setStatus('error');
          console.error('[Camera] Device error:', message);
        });

        devSock.on('tally-update', ({ pgmId, pvwId } = {}) => {
          if (pgmId && pgmId === deviceIdRef.current) setTally('pgm');
          else if (pvwId && pvwId === deviceIdRef.current) setTally('pvw');
          else setTally('off');
        });

        devSock.on('disconnect', (reason) => {
          console.warn('[Camera] Device socket disconnected:', reason);
          if (statusRef.current === 'ready') setStatus('reconnecting');
          if (isPublishingRef.current) setStreamPhase('reconnecting');
        });

        sigSock.on('connect', () => {
          console.log('[Camera] Signaling connected:', deviceIdRef.current);
          joinCameraRoomIfPublishing();
        });
        sigSock.on('peer-joined', ({ peerId } = {}) => { if (peerId && isPublishingRef.current) handlePeerJoined({ peerId }); });
        sigSock.on('need-offer', ({ fromId } = {}) => { if (fromId && isPublishingRef.current) handlePeerJoined({ peerId: fromId }); });
        sigSock.on('room-peers', ({ peers } = {}) => {
          if (Array.isArray(peers) && isPublishingRef.current) peers.forEach((peerId) => handlePeerJoined({ peerId }));
        });
        sigSock.on('answer', handleAnswer);
        sigSock.on('ice-candidate', handleIceCandidate);
        sigSock.on('peer-left', handlePeerLeft);
        sigSock.on('signaling:error', ({ message } = {}) => {
          console.warn('[Camera] Signaling error:', message);
          setErrorDetail(message || 'Signaling authorization error');
        });
        sigSock.on('disconnect', (reason) => {
          console.warn('[Camera] Signaling disconnected, reconnecting:', reason);
          if (isPublishingRef.current) setStreamPhase('reconnecting');
        });
        sigSock.on('connect_error', (err) => console.warn('[Camera] Signaling socket error:', err?.message));
      } catch (err) {
        if (!cancelled) {
          setErrorDetail(err?.message || 'Unable to reach studio server');
          setStatus('error');
        }
      }
    };

    bootstrap();
    return cleanupSession;
  }, [token, startCamera, handlePeerJoined, handleAnswer, handleIceCandidate, handlePeerLeft, refreshCameras, releaseWakeLock]);

  // ── Network switch (Wi-Fi <-> 4G/5G), visibility & unload lifecycle ──
  useEffect(() => {
    const triggerNetworkRecovery = () => {
      if (!isPublishingRef.current) return;
      console.log('[Camera] Network change detected — restarting ICE and refreshing signaling');
      setStreamPhase('reconnecting');
      getIceConfig({ token: sessionTokenRef.current, forceRefresh: true }).catch(() => {});
      if (sigSocketRef.current && !sigSocketRef.current.connected) {
        try { sigSocketRef.current.connect(); } catch (_) {}
      }
      if (deviceSocketRef.current && !deviceSocketRef.current.connected) {
        try { deviceSocketRef.current.connect(); } catch (_) {}
      }
      peersRef.current.forEach((pc, peerId) => {
        if (pc && pc.connectionState !== 'closed') {
          sendIceRestartOffer(peerId, pc);
        }
      });
    };

    const onOnline = () => {
      setLiveStats((prev) => ({ ...prev, isOnline: true }));
      triggerNetworkRecovery();
    };
    const onOffline = () => {
      setLiveStats((prev) => ({ ...prev, isOnline: false }));
      if (isPublishingRef.current) setStreamPhase('reconnecting');
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && isPublishingRef.current) {
        requestWakeLock();
      }
    };
    const onPageHide = () => {
      try {
        if (deviceSocketRef.current?.connected) deviceSocketRef.current.emit('stream:stop');
      } catch (_) {}
      releaseWakeLock();
    };

    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    conn?.addEventListener?.('change', triggerNetworkRecovery);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      conn?.removeEventListener?.('change', triggerNetworkRecovery);
    };
  }, [sendIceRestartOffer, requestWakeLock, releaseWakeLock]);

  // ── WebRTC getStats() Telemetry & Adaptive Bitrate Loop (every 2s) ──
  useEffect(() => {
    if (!isPublishing) {
      if (statsTimerRef.current) { clearInterval(statsTimerRef.current); statsTimerRef.current = null; }
      return undefined;
    }

    const tick = async () => {
      if (!mountedRef.current || !isPublishingRef.current) return;
      const peers = [...peersRef.current.entries()];
      if (peers.length === 0) {
        latestTelemetryRef.current = { bitrateKbps: 0, fps: 0, rttMs: 0, packetLossPct: 0, transportKey: '', bytesSent: 0, connected: false };
        setStreaming(false);
        setStreamPhase('waiting');
        return;
      }

      const br = getProfileBitrates(settingsRef.current.resolution, settingsRef.current.frameRate);
      const profile = {
        ...getProfile(settingsRef.current.resolution),
        maxBitrate: br.maxBitrate,
        minBitrate: br.minBitrate,
        maxFps: settingsRef.current.frameRate || 30,
      };
      let totalBitrateKbps = 0;
      let totalBytesSent = 0;
      let bestFps = 0;
      let worstRttMs = 0;
      let worstLossPct = 0;
      let anyConnected = false;
      let anyRelay = false;
      let transportLabel = '';
      let transportKey = '';
      let outW = 0;
      let outH = 0;
      let targetKbps = br.maxKbps;

      for (const [peerId, pc] of peers) {
        if (!pc || pc.connectionState === 'closed') continue;
        if (pc.connectionState === 'connected') anyConnected = true;
        try {
          const prev = peerStatsPrevRef.current.get(peerId) || null;
          const st = await collectPeerStats(pc, prev);
          if (!st) continue;
          peerStatsPrevRef.current.set(peerId, st.nextPrevState);

          totalBitrateKbps += st.bitrateKbps;
          totalBytesSent += st.bytesSent;
          bestFps = Math.max(bestFps, st.fps);
          worstRttMs = Math.max(worstRttMs, st.rttMs);
          worstLossPct = Math.max(worstLossPct, st.packetLossPct);
          if (st.isRelay) anyRelay = true;
          if (!transportLabel || st.isRelay) {
            transportLabel = st.transportLabel;
            transportKey = st.transportKey;
          }
          if (st.frameWidth > 0) { outW = st.frameWidth; outH = st.frameHeight; }

          const curBps = abrBitrateRef.current.get(peerId) || br.maxBitrate;
          if (adaptiveBitrateRef.current && pc.connectionState === 'connected') {
            const decision = computeAdaptiveBitrate(
              profile,
              curBps,
              st,
              abrStateRef.current.get(peerId)
            );
            abrStateRef.current.set(peerId, decision.nextState);
            if (decision.changed) {
              abrBitrateRef.current.set(peerId, decision.bitrateBps);
              applyVideoEncoderParams(findSenderByKind(pc, 'video'), {
                resolution: settingsRef.current.resolution,
                fps: decision.maxFramerate,
                maxBitrate: decision.bitrateBps,
                scaleResolutionDownBy: decision.scaleResolutionDownBy,
              });
            }
            targetKbps = Math.round(decision.bitrateBps / 1000);
          } else {
            targetKbps = Math.round(curBps / 1000);
          }
        } catch (_) {}
      }

      const confirmedLive = anyConnected && totalBytesSent > 0;
      const nextPhase = confirmedLive ? 'live' : (anyConnected ? 'connecting' : 'reconnecting');
      setStreaming(confirmedLive);
      setStreamPhase(nextPhase);
      latestTelemetryRef.current = {
        bitrateKbps: totalBitrateKbps,
        fps: bestFps,
        rttMs: worstRttMs,
        packetLossPct: worstLossPct,
        transportKey,
        bytesSent: totalBytesSent,
        connected: anyConnected,
      };
      setLiveStats((prev) => ({
        ...prev,
        bitrateKbps: totalBitrateKbps,
        targetKbps,
        fps: bestFps,
        rttMs: worstRttMs,
        packetLossPct: worstLossPct,
        transportLabel: transportLabel || (anyRelay ? 'TURN Relay' : ''),
        transportKey,
        bytesSent: totalBytesSent,
        width: outW || prev.width,
        height: outH || prev.height,
      }));

      const devSock = deviceSocketRef.current;
      if (devSock?.connected) {
        devSock.emit('stream:status', {
          connected: anyConnected,
          bytesSent: totalBytesSent,
          status: nextPhase,
          bitrate: totalBitrateKbps,
          fps: bestFps,
          latency_ms: worstRttMs,
          packet_loss: worstLossPct,
          transport: transportKey || (anyRelay ? 'relay' : ''),
          resolution: outW && outH ? `${outW}x${outH}` : '',
          viewers: peers.length,
        });
      }
    };

    statsTimerRef.current = setInterval(tick, 2000);
    tick();
    return () => {
      if (statsTimerRef.current) { clearInterval(statsTimerRef.current); statsTimerRef.current = null; }
    };
  }, [isPublishing]);

  // ── Heartbeat every 5s (reports real measured WebRTC stats) ──
  useEffect(() => {
    if (status !== 'ready') return undefined;
    const send = () => {
      const sock = deviceSocketRef.current;
      if (!sock || !sock.connected) return;
      const rawSettings = typeof rawTrackRef.current?.getSettings === 'function' ? rawTrackRef.current.getSettings() : {};
      const outSettings = typeof trackRef.current?.getSettings === 'function' ? trackRef.current.getSettings() : {};
      const t = latestTelemetryRef.current;
      const w = rawSettings.width || outSettings.width;
      const h = rawSettings.height || outSettings.height;
      const fpsVal = t.fps || rawSettings.frameRate || outSettings.frameRate || 0;
      sock.emit('device:heartbeat', {
        battery,
        signal,
        temperature: -1,
        resolution: w && h ? `${w}x${h}` : '',
        fps: fpsVal ? Math.round(fpsVal) : 0,
        bitrate: t.bitrateKbps || 0,
        latency_ms: t.rttMs || 0,
        packet_loss: t.packetLossPct || 0,
        transport: t.transportKey || '',
        streaming: isPublishingRef.current && t.connected,
        bytesSent: t.bytesSent || 0,
        network_type: (navigator.connection?.effectiveType || '').toUpperCase(),
        ip_address: '',
      });
    };
    send();
    heartbeatRef.current = setInterval(send, 5000);
    return () => {
      if (heartbeatRef.current) { clearInterval(heartbeatRef.current); heartbeatRef.current = null; }
    };
  }, [status, battery, signal]);

  const fmtTime = (s) => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  };

  // ── RENDER ──

  const submitManualToken = (e) => {
    e.preventDefault();
    const cleaned = manualToken.trim().toUpperCase();
    if (!cleaned) return;
    setParams({ token: cleaned }, { replace: true });
    setToken(cleaned);
  };

  if (status === 'no-token') return (
    <div style={styles.errorPage}>
      <div style={styles.errorIcon}>📱</div>
      <h2 style={styles.errorTitle}>Mobile Live Camera</h2>
      <p style={styles.errorText}>
        Stream directly from Chrome or Safari over 4G/5G — no app installation required. Enter the pairing code from Devices or scan the QR code.
      </p>
      {!window.isSecureContext && (
        <div style={{ marginTop: 14, padding: '10px 14px', borderRadius: 10, background: 'rgba(245,158,11,0.14)', border: '1px solid rgba(245,158,11,0.45)', color: '#fcd34d', fontSize: '.8rem', maxWidth: 340, textAlign: 'center', lineHeight: 1.45 }}>
          HTTPS is required on mobile browsers for camera and microphone access. Open the secure HTTPS studio link.
        </div>
      )}
      <form onSubmit={submitManualToken} style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 18, width: '100%', maxWidth: 320 }}>
        <input
          type="text"
          value={manualToken}
          onChange={(e) => setManualToken(e.target.value.toUpperCase())}
          placeholder="Enter pairing code"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          style={{ padding: '12px 14px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(255,255,255,0.06)', color: '#fff', fontSize: '1rem', fontFamily: 'Consolas, monospace', letterSpacing: 2, textAlign: 'center' }}
        />
        <button
          type="submit"
          style={{ padding: '13px 22px', borderRadius: 12, border: 'none', background: '#0ea5e9', color: '#fff', fontWeight: 700, fontSize: '.95rem', cursor: 'pointer' }}
        >
          Connect Camera
        </button>
      </form>
    </div>
  );

  if (status === 'error') return (
    <div style={styles.errorPage}>
      <div style={styles.errorIcon}>❌</div>
      <h2 style={styles.errorTitle}>Pairing Failed</h2>
      <p style={styles.errorText}>{errorDetail || 'Invalid or expired token. Generate a new QR code from the Devices tab.'}</p>
      <button
        type="button"
        onClick={() => { setToken(''); setParams({}, { replace: true }); setStatus('no-token'); }}
        style={{ marginTop: 18, padding: '12px 22px', borderRadius: 12, border: '1px solid rgba(255,255,255,.25)', background: 'rgba(255,255,255,.08)', color: '#f8fafc', fontWeight: 700, fontSize: '.9rem', cursor: 'pointer' }}
      >
        Enter another code
      </button>
    </div>
  );

  if (status === 'camera-error') return (
    <div style={styles.errorPage}>
      <div style={styles.errorIcon}>📷</div>
      <h2 style={styles.errorTitle}>Camera Access Required</h2>
      <p style={styles.errorText}>
        {errorDetail || (window.isSecureContext
          ? 'Please allow camera and microphone permissions, then retry.'
          : 'Camera access needs HTTPS on phones. Open the secure HTTPS link from the QR code.')}
      </p>
      <button
        type="button"
        onClick={() => {
          setStatus(deviceIdRef.current ? 'ready' : 'registering');
          statusRef.current = deviceIdRef.current ? 'ready' : 'registering';
          lastAppliedSettingsKeyRef.current = '';
          startCamera();
        }}
        style={{ marginTop: 18, padding: '12px 22px', borderRadius: 12, border: '1px solid rgba(59,130,246,.6)', background: 'rgba(59,130,246,.2)', color: '#93c5fd', fontWeight: 700, fontSize: '.9rem', cursor: 'pointer' }}
      >
        Retry camera
      </button>
    </div>
  );

  const tallyBorder = tally === 'pgm' ? '6px solid #ef4444' : tally === 'pvw' ? '6px solid #22c55e' : 'none';
  const phaseConfig = {
    standby: { label: 'PREVIEW READY', bg: 'rgba(15,23,42,.75)', dot: '#38bdf8', border: 'rgba(56,189,248,.4)' },
    waiting: { label: 'WAITING FOR STUDIO', bg: 'rgba(180,83,9,.6)', dot: '#fbbf24', border: 'rgba(251,191,36,.45)' },
    connecting: { label: 'CONNECTING…', bg: 'rgba(30,64,175,.65)', dot: '#60a5fa', border: 'rgba(96,165,250,.45)' },
    live: { label: liveStats.transportLabel ? `LIVE · ${liveStats.transportLabel}` : 'LIVE', bg: 'rgba(220,38,38,.78)', dot: '#fff', border: 'rgba(248,113,113,.6)' },
    reconnecting: { label: 'RECONNECTING…', bg: 'rgba(180,83,9,.75)', dot: '#fde047', border: 'rgba(250,204,21,.5)' },
    error: { label: 'STREAM ERROR', bg: 'rgba(153,27,27,.8)', dot: '#fca5a5', border: 'rgba(248,113,113,.5)' },
  }[streamPhase] || { label: 'PREVIEW', bg: 'rgba(0,0,0,.6)', dot: '#94a3b8', border: 'rgba(255,255,255,.15)' };

  return (
    <div style={{ ...styles.container, border: tallyBorder, boxSizing: 'border-box' }}>
      {/* Tally Overlay Label */}
      {tally !== 'off' && (
        <div style={{ position: 'absolute', top: 16, left: '50%', transform: 'translateX(-50%)', background: tally === 'pgm' ? '#ef4444' : '#22c55e', color: '#fff', padding: '6px 20px', borderRadius: 8, fontWeight: 'bold', fontSize: '1.2rem', letterSpacing: 2, zIndex: 50, boxShadow: '0 4px 12px rgba(0,0,0,0.5)' }}>
          {tally === 'pgm' ? 'LIVE' : 'PREVIEW'}
        </div>
      )}

      {/* Camera Feed */}
      <video ref={videoRef} autoPlay playsInline muted style={styles.video} />
      <audio ref={audioRef} autoPlay style={{ display: 'none' }} />

      {/* Grid Overlay */}
      {showGrid && (
        <div style={{ 
          position: 'absolute', 
          top: '50%', 
          left: '50%', 
          transform: 'translate(-50%, -50%)',
          width: '100%',
          height: '100%',
          maxWidth: orientation === 'landscape' ? '100%' : 'calc(100vh * (9/16))',
          maxHeight: orientation === 'landscape' ? 'calc(100vw * (9/16))' : '100%',
          aspectRatio: orientation === 'landscape' ? '16/9' : '9/16',
          pointerEvents: 'none', 
          zIndex: 5 
        }}>
          <div style={{ position: 'absolute', top: '33.33%', left: 0, right: 0, height: 1, background: 'rgba(255,255,255,0.2)', boxShadow: '0 0 1px rgba(0,0,0,0.5)' }}></div>
          <div style={{ position: 'absolute', top: '66.66%', left: 0, right: 0, height: 1, background: 'rgba(255,255,255,0.2)', boxShadow: '0 0 1px rgba(0,0,0,0.5)' }}></div>
          <div style={{ position: 'absolute', left: '33.33%', top: 0, bottom: 0, width: 1, background: 'rgba(255,255,255,0.2)', boxShadow: '0 0 1px rgba(0,0,0,0.5)' }}></div>
          <div style={{ position: 'absolute', left: '66.66%', top: 0, bottom: 0, width: 1, background: 'rgba(255,255,255,0.2)', boxShadow: '0 0 1px rgba(0,0,0,0.5)' }}></div>
        </div>
      )}

      {/* Top HUD */}
      <div style={styles.topHud}>
        <div style={{ ...styles.statusBadge, background: phaseConfig.bg, border: `1px solid ${phaseConfig.border}` }}>
          <div style={{ width: 8, height: 8, borderRadius: '50%', background: phaseConfig.dot }}></div>
          <span>{phaseConfig.label}</span>
        </div>
        {deviceName && <span style={styles.deviceLabel}>{deviceName}</span>}
        {streaming && (
          <span style={{ ...styles.statusBadge, background: 'rgba(0,0,0,.55)', border: '1px solid rgba(255,255,255,.15)' }}>
            {viewers} viewer{viewers !== 1 ? 's' : ''}
          </span>
        )}
        {!liveStats.isOnline && (
          <span style={{ ...styles.statusBadge, background: 'rgba(180,83,9,.85)', border: '1px solid rgba(251,191,36,.6)', color: '#fef3c7' }}>
            OFFLINE
          </span>
        )}
        {detectedBrand && brandInfo[detectedBrand] && (
          <span style={{ ...styles.statusBadge, background: `${brandInfo[detectedBrand].color}33`, border: `1px solid ${brandInfo[detectedBrand].color}66`, color: brandInfo[detectedBrand].color }}>
            {brandInfo[detectedBrand].icon} {brandInfo[detectedBrand].name}
          </span>
        )}

        <div style={{ marginLeft: 'auto', display: 'flex', gap: 10, alignItems: 'center' }}>
          {isPublishing && <span style={styles.timer}>{fmtTime(elapsed)}</span>}
        </div>
      </div>

      {/* Stats Bar */}
      {(status === 'ready' || status === 'reconnecting') && (
        <div style={styles.statsBar}>
          <span>{resolution}{liveStats.fps > 0 ? ` · ${liveStats.fps} fps` : ''}</span>
          {isPublishing && <span>{liveStats.bitrateKbps} kbps{adaptiveBitrate && liveStats.targetKbps ? ` / ${liveStats.targetKbps}` : ''}</span>}
          {isPublishing && liveStats.rttMs > 0 && <span>RTT {liveStats.rttMs}ms</span>}
          {isPublishing && <span>Loss {liveStats.packetLossPct}%</span>}
          <span>{detectedOrientation === 'portrait' ? 'Portrait' : 'Landscape'}</span>
          <span>{battery >= 0 ? `🔋 ${battery}%` : ''}</span>
          <span>{(navigator.connection?.effectiveType || '').toUpperCase()}</span>
          {liveStats.hasRelay === false && isPublishing && <span style={{ color: '#fbbf24' }}>STUN only</span>}
        </div>
      )}

      {/* Non-fatal warnings (mic denied, transient signaling error) */}
      {(micWarning || errorDetail) && (
        <div style={{ position: 'absolute', top: 82, left: 16, right: 16, zIndex: 15, display: 'flex', flexDirection: 'column', gap: 6, pointerEvents: 'none' }}>
          {micWarning && (
            <div style={{ background: 'rgba(180,83,9,0.85)', color: '#fef3c7', padding: '8px 12px', borderRadius: 10, fontSize: '.76rem', fontFamily: 'system-ui, sans-serif', border: '1px solid rgba(251,191,36,0.4)' }}>
              {micWarning}
            </div>
          )}
          {errorDetail && (
            <div style={{ background: 'rgba(153,27,27,0.88)', color: '#fee2e2', padding: '8px 12px', borderRadius: 10, fontSize: '.76rem', fontFamily: 'system-ui, sans-serif', border: '1px solid rgba(248,113,113,0.45)' }}>
              {errorDetail}
            </div>
          )}
        </div>
      )}

      {/* Vertical Zoom Slider (Right Edge) */}
      {zoomRange.max > 1 && (status === 'ready' || status === 'reconnecting') && (
        <div style={styles.verticalZoomContainer}>
          <span style={styles.verticalZoomLabel}>{zoom.toFixed(1)}x</span>
          <input 
            type="range" 
            min={zoomRange.min} 
            max={zoomRange.max} 
            step={zoomRange.step} 
            value={zoom} 
            onChange={handleZoom} 
            style={styles.verticalZoomSlider}
            orient="vertical"
          />
          <span style={styles.verticalZoomLabel}>1.0x</span>
        </div>
      )}

      {/* Bottom Controls */}
      <div style={styles.controlsArea}>
        {/* Primary Start / Stop Streaming Action */}
        <div style={{ display: 'flex', justifyContent: 'center', padding: '0 16px 8px' }}>
          <button
            type="button"
            onClick={isPublishing ? stopStreaming : startStreaming}
            disabled={status === 'pairing' || status === 'registering' || !deviceId}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              minWidth: 220,
              padding: '13px 26px',
              borderRadius: 999,
              border: isPublishing ? '2px solid rgba(248,113,113,.85)' : '2px solid rgba(56,189,248,.6)',
              background: isPublishing ? '#dc2626' : '#0ea5e9',
              color: '#fff',
              fontSize: '.95rem',
              fontWeight: 800,
              letterSpacing: 0.6,
              fontFamily: 'system-ui, sans-serif',
              cursor: (!deviceId || status === 'pairing' || status === 'registering') ? 'not-allowed' : 'pointer',
              opacity: (!deviceId || status === 'pairing' || status === 'registering') ? 0.6 : 1,
              boxShadow: isPublishing ? '0 8px 24px rgba(220,38,38,.45)' : '0 8px 24px rgba(14,165,233,.35)',
            }}
          >
            <span style={{ width: 10, height: 10, borderRadius: isPublishing ? 2 : '50%', background: '#fff' }} />
            {isPublishing ? 'STOP STREAMING' : 'START STREAMING'}
          </button>
        </div>

        <div style={styles.controls}>
          <button style={styles.controlBtn} onClick={toggleFullscreen}>
            <span style={{ fontSize: '1.5rem' }}>{isFullscreen ? '↙️' : '⛶'}</span>
            <span style={styles.controlLabel}>{isFullscreen ? 'Exit FS' : 'Fullscreen'}</span>
          </button>

          <button style={styles.controlBtn} onClick={() => setShowGrid(!showGrid)}>
            <span style={{ fontSize: '1.5rem' }}>{showGrid ? '▦' : '⧉'}</span>
            <span style={styles.controlLabel}>{showGrid ? 'Hide Grid' : 'Show Grid'}</span>
          </button>

          <button style={{ ...styles.controlBtn, background: isMuted ? 'rgba(239,68,68,.2)' : 'rgba(255,255,255,.1)', borderColor: isMuted ? 'rgba(239,68,68,.5)' : 'rgba(255,255,255,.15)' }} onClick={toggleMute}>
            <span style={{ fontSize: '1.5rem' }}>{isMuted ? '🔇' : '🎙️'}</span>
            <span style={styles.controlLabel}>{isMuted ? 'Unmute' : 'Mute'}</span>
          </button>

          <button style={styles.controlBtn} onClick={toggleTorch}>
            <span style={{ fontSize: '1.5rem' }}>{isTorch ? '🔦' : '💡'}</span>
            <span style={styles.controlLabel}>{isTorch ? 'Torch Off' : 'Torch'}</span>
          </button>

          <button style={{ ...styles.controlBtn, background: gyroSteady ? 'rgba(34, 197, 94, .2)' : 'rgba(255,255,255,.1)', borderColor: gyroSteady ? 'rgba(34, 197, 94, .5)' : 'rgba(255,255,255,.15)' }} onClick={enableGyroSteady}>
            <span style={{ fontSize: '1.5rem' }}>{gyroSteady ? '🛸' : '🚁'}</span>
            <span style={{ ...styles.controlLabel, color: gyroSteady ? '#4ade80' : '#fff' }}>{gyroSteady ? 'Super Steady' : 'Steady Off'}</span>
          </button>

          <button style={styles.controlBtn} onClick={flipCamera}>
            <span style={{ fontSize: '1.5rem' }}>🔄</span>
            <span style={styles.controlLabel}>Flip</span>
          </button>

        <button style={styles.controlBtn} onClick={() => setShowSettings(true)}>
          <span style={{ fontSize: '1.5rem' }}>⚙️</span>
          <span style={styles.controlLabel}>Settings</span>
        </button>

        <button style={{ ...styles.controlBtn, background: showProControls ? 'rgba(168, 85, 247, .2)' : 'rgba(255,255,255,.1)', borderColor: showProControls ? 'rgba(168, 85, 247, .5)' : 'rgba(255,255,255,.15)' }} onClick={() => setShowProControls(!showProControls)}>
          <span style={{ fontSize: '1.5rem' }}>🎛️</span>
          <span style={{ ...styles.controlLabel, color: showProControls ? '#c084fc' : '#fff' }}>Pro</span>
        </button>
      </div>
      </div>

      {/* Settings Overlay */}
      {showSettings && (
        <div style={styles.settingsOverlay} onClick={() => setShowSettings(false)}>
          <div style={styles.settingsModal} onClick={e => e.stopPropagation()}>
            <div style={styles.settingsHeader}>
              <button style={styles.backBtn} onClick={() => setShowSettings(false)}>❮</button>
              <h3 style={styles.settingsTitle}>Camera Settings</h3>
              <div style={{width: 32}}></div>
            </div>

            <div style={styles.settingsBody}>
              {/* Orientation */}
              <div style={styles.settingGroup}>
                <div style={styles.settingLabel}>Orientation</div>
                {['landscape', 'portrait'].map(o => (
                  <div key={o} style={styles.settingRow} onClick={() => handleOrientation(o)}>
                    <span>{o.charAt(0).toUpperCase() + o.slice(1)}</span>
                    {orientation === o && <span style={styles.checkIcon}>✓</span>}
                  </div>
                ))}
              </div>

              {/* Resolution / Quality Profile */}
              <div style={styles.settingGroup}>
                <div style={styles.settingLabel}>Quality Profile</div>
                {MOBILE_PROFILE_ORDER.map((r) => {
                  const prof = STREAM_PROFILES[r];
                  return (
                    <div key={r} style={styles.settingRow} onClick={() => setResolution(r)}>
                      <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <span>{prof.label} ({prof.width}×{prof.height})</span>
                        <span style={{ fontSize: '.75rem', color: '#94a3b8' }}>{prof.desc}</span>
                      </span>
                      {resolution === r && <span style={styles.checkIcon}>✓</span>}
                    </div>
                  );
                })}
              </div>

              {/* Network Reliability */}
              <div style={styles.settingGroup}>
                <div style={styles.settingLabel}>Mobile Network Reliability</div>
                <div style={styles.settingRow} onClick={() => setAdaptiveBitrate((v) => !v)}>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span>Adaptive Bitrate</span>
                    <span style={{ fontSize: '.75rem', color: '#94a3b8' }}>Automatically lowers bitrate on packet loss or weak 4G/5G</span>
                  </span>
                  {adaptiveBitrate && <span style={styles.checkIcon}>✓</span>}
                </div>
                <div style={styles.settingRow} onClick={() => {
                  const next = !forceRelay;
                  setForceRelay(next);
                  forceRelayRef.current = next;
                  if (isPublishingRef.current && sigSocketRef.current?.connected) {
                    const peers = [...peersRef.current.keys()];
                    peers.forEach((pid) => {
                      const pc = peersRef.current.get(pid);
                      if (pc) cleanupPeer(pid, pc);
                      relayFallbackUsedRef.current.delete(pid);
                      handlePeerJoinedRef.current?.({ peerId: pid, useRelayOnly: next, bypassDebounce: true });
                    });
                  }
                }}>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span>Force TURN Relay (TCP/TLS 443)</span>
                    <span style={{ fontSize: '.75rem', color: '#94a3b8' }}>Use when carrier CGNAT blocks direct P2P video</span>
                  </span>
                  {forceRelay && <span style={styles.checkIcon}>✓</span>}
                </div>
              </div>

              {/* Frame Rate */}
              <div style={styles.settingGroup}>
                <div style={styles.settingLabel}>Frame rate</div>
                {[15, 24, 25, 30, 50, 60].map(fps => (
                  <div key={fps} style={styles.settingRow} onClick={() => setFrameRate(fps)}>
                    <span>{fps} fps</span>
                    {frameRate === fps && <span style={styles.checkIcon}>✓</span>}
                  </div>
                ))}
              </div>

              {/* Stabilization */}
              <div style={styles.settingGroup}>
                <div style={styles.settingLabel}>Stabilization</div>
                {['off', 'auto', 'standard', 'cinematic'].map(mode => (
                  <div key={mode} style={styles.settingRow} onClick={() => setStabilization(mode)}>
                    <span>{mode.charAt(0).toUpperCase() + mode.slice(1)}</span>
                    {stabilization === mode && <span style={styles.checkIcon}>✓</span>}
                  </div>
                ))}
              </div>

              {/* Background Blur */}
              <div style={styles.settingGroup}>
                <div style={styles.settingLabel}>Background Blur (If Supported)</div>
                <div style={styles.settingRow} onClick={() => {
                  setBlur(!blur);
                  // Alert iOS users since iOS blocks this API
                  if (!blur && /iPad|iPhone|iPod/.test(navigator.userAgent)) {
                    alert('Note: Apple blocks this feature in browsers. To blur the background on an iPhone, open your Control Center and tap "Video Effects ➝ Portrait".');
                  }
                }}>
                  <span>Portrait Mode (Blur)</span>
                  {blur && <span style={styles.checkIcon}>✓</span>}
                </div>
              </div>

              {/* Camera Lens */}
              {cameras.length > 0 && (
                <div style={styles.settingGroup}>
                  <div style={styles.settingLabel}>Camera lens</div>
                  {cameras.map((cam, idx) => {
                    const brand = detectCameraBrand(cam.label);
                    const info = brand ? brandInfo[brand] : null;
                    return (
                      <div key={cam.deviceId} style={styles.settingRow} onClick={() => setSelectedCameraId(cam.deviceId)}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {cam.label || `Camera ${idx + 1}`}
                          {info && <span style={{ fontSize: '.65rem', padding: '2px 8px', borderRadius: 10, background: `${info.color}22`, color: info.color, fontWeight: 700 }}>{info.icon} {info.name}</span>}
                        </span>
                        {selectedCameraId === cam.deviceId && <span style={styles.checkIcon}>✓</span>}
                      </div>
                    );
                  })}
                  <div style={styles.settingRow} onClick={() => setSelectedCameraId('')}>
                    <span>Auto (Default)</span>
                    {!selectedCameraId && <span style={styles.checkIcon}>✓</span>}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Pro Manual Controls Overlay */}
      {showProControls && (
        <div style={styles.proOverlay}>
          <div style={styles.proHeader}>
            <span style={styles.proTitle}>🎛️ Manual Controls</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button style={styles.proSetupBtn} onClick={() => { setShowProControls(false); setShowSetupGuide(true); }}>📷 Setup Guide</button>
              <button style={styles.proCloseBtn} onClick={() => setShowProControls(false)}>✕</button>
            </div>
          </div>

          <div style={styles.proBody}>
              {/* ── HARDWARE CONTROLS (only shown when device supports them) ── */}
              {proCaps && proCaps.iso && (
                <div style={styles.proGroup}>
                  <div style={styles.proGroupHeader}>
                    <span style={styles.proLabel}>ISO <span style={styles.hwBadge}>HW</span></span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={styles.proValue}>{Math.round(proValues.iso ?? proCaps.iso.min)}</span>
                      {proModes.exposureMode === 'manual' && (
                        <button style={styles.proAutoBtn} onClick={() => resetProModeToAuto('exposureMode')}>AUTO</button>
                      )}
                    </div>
                  </div>
                  <input type="range" min={proCaps.iso.min} max={proCaps.iso.max} step={proCaps.iso.step || 1}
                    value={proValues.iso ?? proCaps.iso.min}
                    onChange={e => applyProConstraint('iso', parseFloat(e.target.value))}
                    style={styles.proSlider} />
                  <div style={styles.proRange}>
                    <span>{proCaps.iso.min}</span><span>{proCaps.iso.max}</span>
                  </div>
                </div>
              )}

              {proCaps && proCaps.exposureCompensation && (
                <div style={styles.proGroup}>
                  <div style={styles.proGroupHeader}>
                    <span style={styles.proLabel}>EV ± <span style={styles.hwBadge}>HW</span></span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={styles.proValue}>{(proValues.exposureCompensation ?? 0).toFixed(1)}</span>
                      {proModes.exposureMode === 'manual' && (
                        <button style={styles.proAutoBtn} onClick={() => resetProModeToAuto('exposureMode')}>AUTO</button>
                      )}
                    </div>
                  </div>
                  <input type="range" min={proCaps.exposureCompensation.min} max={proCaps.exposureCompensation.max} step={proCaps.exposureCompensation.step || 0.1}
                    value={proValues.exposureCompensation ?? 0}
                    onChange={e => applyProConstraint('exposureCompensation', parseFloat(e.target.value))}
                    style={styles.proSlider} />
                  <div style={styles.proRange}>
                    <span>{proCaps.exposureCompensation.min}</span><span>0</span><span>+{proCaps.exposureCompensation.max}</span>
                  </div>
                </div>
              )}

              {proCaps && proCaps.exposureTime && (
                <div style={styles.proGroup}>
                  <div style={styles.proGroupHeader}>
                    <span style={styles.proLabel}>Shutter <span style={styles.hwBadge}>HW</span></span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={styles.proValue}>1/{Math.round(1 / ((proValues.exposureTime ?? proCaps.exposureTime.min) / 1000)) || '∞'}</span>
                      {proModes.exposureMode === 'manual' && (
                        <button style={styles.proAutoBtn} onClick={() => resetProModeToAuto('exposureMode')}>AUTO</button>
                      )}
                    </div>
                  </div>
                  <input type="range" min={proCaps.exposureTime.min} max={proCaps.exposureTime.max} step={proCaps.exposureTime.step || 1}
                    value={proValues.exposureTime ?? proCaps.exposureTime.min}
                    onChange={e => applyProConstraint('exposureTime', parseFloat(e.target.value))}
                    style={styles.proSlider} />
                  <div style={styles.proRange}>
                    <span>Fast</span><span>Slow</span>
                  </div>
                </div>
              )}

              {proCaps && proCaps.focusDistance && (
                <div style={styles.proGroup}>
                  <div style={styles.proGroupHeader}>
                    <span style={styles.proLabel}>Focus <span style={styles.hwBadge}>HW</span></span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={styles.proValue}>{(proValues.focusDistance ?? proCaps.focusDistance.min).toFixed(1)}m</span>
                      {proModes.focusMode === 'manual' && (
                        <button style={styles.proAutoBtn} onClick={() => resetProModeToAuto('focusMode')}>AF</button>
                      )}
                    </div>
                  </div>
                  <input type="range" min={proCaps.focusDistance.min} max={proCaps.focusDistance.max} step={proCaps.focusDistance.step || 0.01}
                    value={proValues.focusDistance ?? proCaps.focusDistance.min}
                    onChange={e => applyProConstraint('focusDistance', parseFloat(e.target.value))}
                    style={styles.proSlider} />
                  <div style={styles.proRange}>
                    <span>Near</span><span>Far</span>
                  </div>
                </div>
              )}

              {proCaps && proCaps.colorTemperature && (
                <div style={styles.proGroup}>
                  <div style={styles.proGroupHeader}>
                    <span style={styles.proLabel}>WB / Kelvin <span style={styles.hwBadge}>HW</span></span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={styles.proValue}>{Math.round(proValues.colorTemperature ?? proCaps.colorTemperature.min)}K</span>
                      {proModes.whiteBalanceMode === 'manual' && (
                        <button style={styles.proAutoBtn} onClick={() => resetProModeToAuto('whiteBalanceMode')}>AWB</button>
                      )}
                    </div>
                  </div>
                  <input type="range" min={proCaps.colorTemperature.min} max={proCaps.colorTemperature.max} step={proCaps.colorTemperature.step || 50}
                    value={proValues.colorTemperature ?? proCaps.colorTemperature.min}
                    onChange={e => applyProConstraint('colorTemperature', parseFloat(e.target.value))}
                    style={{ ...styles.proSlider, background: 'linear-gradient(to right, #ff8c00, #fff, #87ceeb)' }} />
                  <div style={styles.proRange}>
                    <span>🔥 Warm</span><span>❄️ Cool</span>
                  </div>
                </div>
              )}

              {proCaps && proCaps.brightness && (
                <div style={styles.proGroup}>
                  <div style={styles.proGroupHeader}>
                    <span style={styles.proLabel}>Brightness <span style={styles.hwBadge}>HW</span></span>
                    <span style={styles.proValue}>{Math.round(proValues.brightness ?? proCaps.brightness.min)}</span>
                  </div>
                  <input type="range" min={proCaps.brightness.min} max={proCaps.brightness.max} step={proCaps.brightness.step || 1}
                    value={proValues.brightness ?? proCaps.brightness.min}
                    onChange={e => applyProConstraint('brightness', parseFloat(e.target.value))}
                    style={styles.proSlider} />
                  <div style={styles.proRange}>
                    <span>{proCaps.brightness.min}</span><span>{proCaps.brightness.max}</span>
                  </div>
                </div>
              )}

              {/* ── DIVIDER ── */}
              <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', margin: '4px 0', position: 'relative' }}>
                <span style={{ position: 'absolute', top: -8, left: '50%', transform: 'translateX(-50%)', background: 'rgba(0,0,0,0.85)', padding: '0 10px', fontSize: '.6rem', color: '#64748b', fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', fontFamily: 'system-ui, sans-serif' }}>Software Processing</span>
              </div>

              {/* ── SOFTWARE CONTROLS (always available) ── */}
              {/* SW Brightness */}
              <div style={styles.proGroup}>
                <div style={styles.proGroupHeader}>
                  <span style={styles.proLabel}>Brightness <span style={styles.swBadge}>SW</span></span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={styles.proValue}>{softDisplay.brightness.toFixed(1)}</span>
                    {softDisplay.brightness !== 1 && <button style={styles.proAutoBtn} onClick={() => handleSoftControl('brightness', 1)}>RESET</button>}
                  </div>
                </div>
                <input type="range" min={0.2} max={3.0} step={0.05}
                  value={softDisplay.brightness}
                  onChange={e => handleSoftControl('brightness', parseFloat(e.target.value))}
                  style={styles.proSlider} />
                <div style={styles.proRange}>
                  <span>Dark</span><span>1.0</span><span>Bright</span>
                </div>
              </div>

              {/* SW Contrast */}
              <div style={styles.proGroup}>
                <div style={styles.proGroupHeader}>
                  <span style={styles.proLabel}>Contrast <span style={styles.swBadge}>SW</span></span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={styles.proValue}>{softDisplay.contrast.toFixed(1)}</span>
                    {softDisplay.contrast !== 1 && <button style={styles.proAutoBtn} onClick={() => handleSoftControl('contrast', 1)}>RESET</button>}
                  </div>
                </div>
                <input type="range" min={0.2} max={3.0} step={0.05}
                  value={softDisplay.contrast}
                  onChange={e => handleSoftControl('contrast', parseFloat(e.target.value))}
                  style={styles.proSlider} />
                <div style={styles.proRange}>
                  <span>Flat</span><span>1.0</span><span>Punchy</span>
                </div>
              </div>

              {/* SW Saturation */}
              <div style={styles.proGroup}>
                <div style={styles.proGroupHeader}>
                  <span style={styles.proLabel}>Saturation <span style={styles.swBadge}>SW</span></span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={styles.proValue}>{softDisplay.saturate.toFixed(1)}</span>
                    {softDisplay.saturate !== 1 && <button style={styles.proAutoBtn} onClick={() => handleSoftControl('saturate', 1)}>RESET</button>}
                  </div>
                </div>
                <input type="range" min={0} max={3.0} step={0.05}
                  value={softDisplay.saturate}
                  onChange={e => handleSoftControl('saturate', parseFloat(e.target.value))}
                  style={styles.proSlider} />
                <div style={styles.proRange}>
                  <span>B&W</span><span>1.0</span><span>Vivid</span>
                </div>
              </div>

              {/* SW Warmth (Color Temperature) */}
              <div style={styles.proGroup}>
                <div style={styles.proGroupHeader}>
                  <span style={styles.proLabel}>Warmth <span style={styles.swBadge}>SW</span></span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={styles.proValue}>{softDisplay.warmth > 0 ? '+' : ''}{softDisplay.warmth.toFixed(1)}</span>
                    {softDisplay.warmth !== 0 && <button style={styles.proAutoBtn} onClick={() => handleSoftControl('warmth', 0)}>RESET</button>}
                  </div>
                </div>
                <input type="range" min={-1} max={1} step={0.05}
                  value={softDisplay.warmth}
                  onChange={e => handleSoftControl('warmth', parseFloat(e.target.value))}
                  style={{ ...styles.proSlider, background: 'linear-gradient(to right, #4682f0, #e8e8e8, #ff8c00)' }} />
                <div style={styles.proRange}>
                  <span>❄️ Cool</span><span>0</span><span>🔥 Warm</span>
                </div>
              </div>

              {/* Reset All Button */}
              <button onClick={resetSoftFilters} style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', color: '#f87171', padding: '10px', borderRadius: 12, cursor: 'pointer', fontSize: '.8rem', fontWeight: 600, fontFamily: 'system-ui, sans-serif', marginTop: 4 }}>
                ↺ Reset All Software Filters
              </button>
            </div>
        </div>
      )}

      {/* External Camera Setup Guide */}
      {showSetupGuide && (
        <div style={styles.settingsOverlay} onClick={() => setShowSetupGuide(false)}>
          <div style={{ ...styles.settingsModal, maxHeight: '90vh' }} onClick={e => e.stopPropagation()}>
            <div style={styles.settingsHeader}>
              <button style={styles.backBtn} onClick={() => setShowSetupGuide(false)}>❮</button>
              <h3 style={styles.settingsTitle}>External Camera Setup</h3>
              <div style={{width: 32}}></div>
            </div>

            <div style={styles.settingsBody}>
              {/* DJI Pocket 3 */}
              <div style={styles.settingGroup}>
                <div style={{ ...styles.settingLabel, color: '#00c3ff', display: 'flex', alignItems: 'center', gap: 8 }}>
                  🎬 DJI Pocket 3 (USB Webcam)
                </div>
                <div style={{ ...styles.settingRow, flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
                  <span style={{ fontWeight: 600 }}>Steps:</span>
                  <span style={{ fontSize: '.9rem', color: '#aaa', lineHeight: 1.6 }}>
                    1. Connect DJI Pocket 3 to laptop via <b>USB-C</b> cable{'\n'}
                    2. Power ON the camera{'\n'}
                    3. On camera screen, select <b>"Webcam"</b> mode{'\n'}
                    4. Open this Camera page on your <b>laptop browser</b>{'\n'}
                    5. Go to Settings → Camera Lens → Select <b>"UVC Camera"</b>{'\n'}
                    6. Stream starts automatically!
                  </span>
                  <span style={{ fontSize: '.75rem', color: '#666', marginTop: 4 }}>
                    ✅ Face tracking works in webcam mode • Max 1080p
                  </span>
                </div>
              </div>

              {/* GoPro */}
              <div style={styles.settingGroup}>
                <div style={{ ...styles.settingLabel, color: '#00bceb', display: 'flex', alignItems: 'center', gap: 8 }}>
                  📹 GoPro Hero (USB Webcam)
                </div>
                <div style={{ ...styles.settingRow, flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
                  <span style={{ fontWeight: 600 }}>Steps:</span>
                  <span style={{ fontSize: '.9rem', color: '#aaa', lineHeight: 1.6 }}>
                    1. Install <b>GoPro Webcam Utility</b> on your laptop{'\n'}
                    2. Connect GoPro to laptop via <b>USB-C</b> cable{'\n'}
                    3. Power ON the camera — it enters webcam mode automatically{'\n'}
                    4. Check system tray for GoPro icon (confirms detection){'\n'}
                    5. Open this Camera page on your <b>laptop browser</b>{'\n'}
                    6. Go to Settings → Camera Lens → Select <b>"GoPro"</b>
                  </span>
                  <span style={{ fontSize: '.75rem', color: '#666', marginTop: 4 }}>
                    ⚠️ Requires GoPro Webcam Desktop Utility • HERO8 Black and newer
                  </span>
                </div>
              </div>

              {/* HDMI Capture Card */}
              <div style={styles.settingGroup}>
                <div style={{ ...styles.settingLabel, color: '#a855f7', display: 'flex', alignItems: 'center', gap: 8 }}>
                  🔌 Any Camera via Capture Card
                </div>
                <div style={{ ...styles.settingRow, flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
                  <span style={{ fontWeight: 600 }}>Steps:</span>
                  <span style={{ fontSize: '.9rem', color: '#aaa', lineHeight: 1.6 }}>
                    1. Connect camera's <b>HDMI output</b> to a capture card{'\n'}
                    2. Plug capture card (Elgato/AVerMedia) into <b>laptop USB</b>{'\n'}
                    3. Open this Camera page on your <b>laptop browser</b>{'\n'}
                    4. Go to Settings → Camera Lens → Select the capture device{'\n'}
                    5. Works with ANY camera that has HDMI output!
                  </span>
                  <span style={{ fontSize: '.75rem', color: '#666', marginTop: 4 }}>
                    ✅ Best quality • No special software needed • Works with DSLRs, mirrorless, etc.
                  </span>
                </div>
              </div>

              {/* RTMP Wireless (Event Mode) */}
              <div style={styles.settingGroup}>
                <div style={{ ...styles.settingLabel, color: '#22c55e', display: 'flex', alignItems: 'center', gap: 8 }}>
                  📡 Wireless RTMP (Event Mode — No Cables!)
                </div>
                <div style={{ ...styles.settingRow, flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
                  <span style={{ fontWeight: 600 }}>For DJI Pocket 3:</span>
                  <span style={{ fontSize: '.9rem', color: '#aaa', lineHeight: 1.6 }}>
                    1. Connect DJI Pocket 3 to the <b>event Wi-Fi</b> via DJI Mimo app{'\n'}
                    2. Open Mimo → Live Streaming → Select <b>RTMP</b>{'\n'}
                    3. Enter RTMP URL: <b>rtmp://&lt;server-ip&gt;:1935/live/dji1</b>{'\n'}
                    4. Tap Start — feed appears in Production dashboard!
                  </span>
                  <span style={{ fontWeight: 600, marginTop: 8 }}>For GoPro:</span>
                  <span style={{ fontSize: '.9rem', color: '#aaa', lineHeight: 1.6 }}>
                    1. Open GoPro Quik app → Go Live → Select <b>RTMP</b>{'\n'}
                    2. Connect GoPro to event Wi-Fi or phone hotspot{'\n'}
                    3. Enter RTMP URL: <b>rtmp://&lt;server-ip&gt;:1935/live/gopro1</b>{'\n'}
                    4. Tap Go Live — feed appears in Production dashboard!
                  </span>
                  <span style={{ fontSize: '.75rem', color: '#666', marginTop: 4 }}>
                    ⚡ Requires running the server locally with ENABLE_RTMP=true during events
                  </span>
                </div>
              </div>

              {/* General tip */}
              <div style={{ padding: '12px 16px', background: '#1a2332', borderRadius: 12, borderLeft: '3px solid #3b82f6' }}>
                <span style={{ fontSize: '.85rem', color: '#94a3b8', lineHeight: 1.6 }}>
                  <b style={{ color: '#3b82f6' }}>💡 Event Setup:</b> Run the server locally on the production laptop (<code>ENABLE_RTMP=true npm start</code>). Connect all cameras to the same Wi-Fi. DJI/GoPro push RTMP wirelessly → Production dashboard shows all feeds in real-time. No cables needed!
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const styles = {
  container: { position: 'fixed', inset: 0, height: '100dvh', background: '#000', display: 'flex', flexDirection: 'column' },
  video: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', backgroundColor: '#000' },
  topHud: { position: 'absolute', top: 0, left: 0, right: 0, padding: 'calc(10px + env(safe-area-inset-top, 0px)) 14px 10px', display: 'flex', alignItems: 'center', gap: 8, background: 'linear-gradient(180deg, rgba(0,0,0,.75), transparent)', zIndex: 10, flexWrap: 'wrap' },
  statusBadge: { display: 'flex', alignItems: 'center', gap: 6, background: 'rgba(0,0,0,.6)', padding: '4px 12px', borderRadius: 20, fontSize: '.72rem', fontWeight: 700, color: '#f8fafc', fontFamily: 'system-ui, sans-serif', border: '1px solid rgba(255,255,255,.1)' },
  deviceLabel: { color: '#f8fafc', fontSize: '.85rem', fontWeight: 600, fontFamily: 'system-ui, sans-serif' },
  timer: { color: '#ef4444', fontSize: '.82rem', fontWeight: 700, fontFamily: 'Consolas, monospace', background: 'rgba(0,0,0,.65)', padding: '4px 10px', borderRadius: 20, border: '1px solid rgba(239,68,68,.35)' },
  fsBtn: { background: 'rgba(0,0,0,.6)', border: '1px solid rgba(255,255,255,.2)', color: '#fff', borderRadius: 8, padding: '4px 8px', cursor: 'pointer', fontSize: '1rem' },
  statsBar: { position: 'absolute', top: 'calc(48px + env(safe-area-inset-top, 0px))', left: 0, right: 0, padding: '4px 14px', display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: '.7rem', color: '#cbd5e1', fontFamily: 'Consolas, monospace', zIndex: 10, textShadow: '0 1px 3px rgba(0,0,0,.9)' },

  controlsArea: { position: 'absolute', bottom: 0, left: 0, right: 0, display: 'flex', flexDirection: 'column', background: 'linear-gradient(0deg, rgba(0,0,0,.88), transparent)', zIndex: 10, paddingBottom: 'calc(12px + env(safe-area-inset-bottom, 0px))', paddingTop: 12 },
  
  verticalZoomContainer: { position: 'absolute', right: 16, top: '50%', transform: 'translateY(-50%)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, background: 'rgba(0,0,0,0.5)', padding: '20px 10px', borderRadius: 30, zIndex: 20, backdropFilter: 'blur(8px)', border: '1px solid rgba(255,255,255,0.1)' },
  verticalZoomLabel: { color: '#fff', fontSize: '.75rem', fontWeight: 700, fontFamily: 'system-ui, sans-serif', textShadow: '0 1px 2px rgba(0,0,0,0.8)' },
  verticalZoomSlider: { WebkitAppearance: 'slider-vertical', height: 160, width: 8, accentColor: '#3b82f6', cursor: 'pointer' },
  
  controls: { display: 'flex', alignItems: 'center', width: '100%', padding: '0 12px', boxSizing: 'border-box', marginTop: 8, overflowX: 'auto', gap: 8, WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none', msOverflowStyle: 'none' },
  controlBtn: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, background: 'rgba(255,255,255,.1)', border: '1px solid rgba(255,255,255,.15)', borderRadius: 14, padding: '10px 14px', cursor: 'pointer', WebkitTapHighlightColor: 'transparent', backdropFilter: 'blur(8px)', minWidth: 56, flexShrink: 0 },
  controlLabel: { fontSize: '.6rem', color: '#cbd5e1', fontWeight: 600, fontFamily: 'system-ui, sans-serif', whiteSpace: 'nowrap' },

  errorPage: { position: 'fixed', inset: 0, background: '#0f172a', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 32, fontFamily: 'system-ui, sans-serif' },
  errorIcon: { fontSize: '4rem', marginBottom: 16 },
  errorTitle: { color: '#f8fafc', fontSize: '1.5rem', margin: '0 0 8px', textAlign: 'center' },
  errorText: { color: '#94a3b8', fontSize: '.9rem', textAlign: 'center', maxWidth: 320, lineHeight: 1.5 },
  
  // Settings UI
  settingsOverlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)', zIndex: 50, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', backdropFilter: 'blur(4px)' },
  settingsModal: { background: '#111', width: '100%', maxHeight: '100vh', height: '100%', borderTopLeftRadius: 0, borderTopRightRadius: 0, display: 'flex', flexDirection: 'column', color: '#fff', fontFamily: 'system-ui, sans-serif' },
  settingsHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', borderBottom: '1px solid #222', flexShrink: 0, position: 'sticky', top: 0, background: '#111', zIndex: 2 },
  backBtn: { background: '#333', border: 'none', color: '#fff', width: 36, height: 36, borderRadius: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '1.2rem', flexShrink: 0 },
  settingsTitle: { margin: 0, fontSize: '1.1rem', fontWeight: 600 },
  settingsBody: { padding: '16px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 24, flex: 1 },
  settingGroup: { display: 'flex', flexDirection: 'column', gap: 8 },
  settingLabel: { fontSize: '.8rem', color: '#888', textTransform: 'uppercase', letterSpacing: 1, paddingLeft: 8, fontWeight: 600 },
  settingRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px', background: '#1c1c1e', borderRadius: 12, cursor: 'pointer', fontSize: '1rem' },
  checkIcon: { color: '#3b82f6', fontWeight: 'bold', fontSize: '1.2rem' },

  // Pro Controls
  proOverlay: { position: 'absolute', left: 0, right: 0, bottom: 110, maxHeight: '55vh', zIndex: 30, background: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(16px)', borderTopLeftRadius: 20, borderTopRightRadius: 20, display: 'flex', flexDirection: 'column', border: '1px solid rgba(168,85,247,0.2)', borderBottom: 'none' },
  proHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', borderBottom: '1px solid rgba(255,255,255,0.08)' },
  proTitle: { color: '#c084fc', fontSize: '.9rem', fontWeight: 700, fontFamily: 'system-ui, sans-serif', letterSpacing: 0.5 },
  proCloseBtn: { background: 'rgba(255,255,255,0.1)', border: 'none', color: '#fff', width: 28, height: 28, borderRadius: 14, cursor: 'pointer', fontSize: '.9rem', display: 'flex', alignItems: 'center', justifyContent: 'center' },
  proSetupBtn: { background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', color: '#94a3b8', padding: '4px 10px', borderRadius: 12, cursor: 'pointer', fontSize: '.7rem', fontWeight: 600, fontFamily: 'system-ui, sans-serif' },
  proBody: { padding: '12px 16px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 },
  proEmpty: { padding: '32px 16px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, fontFamily: 'system-ui, sans-serif' },
  proGroup: { display: 'flex', flexDirection: 'column', gap: 4 },
  proGroupHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  proLabel: { fontSize: '.75rem', color: '#a78bfa', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, fontFamily: 'system-ui, sans-serif' },
  proValue: { fontSize: '.8rem', color: '#e2e8f0', fontWeight: 600, fontFamily: 'Consolas, monospace', background: 'rgba(255,255,255,0.06)', padding: '2px 8px', borderRadius: 8 },
  proSlider: { width: '100%', height: 6, accentColor: '#a855f7', cursor: 'pointer', borderRadius: 3 },
  proRange: { display: 'flex', justifyContent: 'space-between', fontSize: '.65rem', color: '#64748b', fontFamily: 'system-ui, sans-serif' },
  proAutoBtn: { background: 'rgba(34,197,94,0.15)', border: '1px solid rgba(34,197,94,0.4)', color: '#4ade80', padding: '2px 8px', borderRadius: 8, cursor: 'pointer', fontSize: '.65rem', fontWeight: 700, fontFamily: 'system-ui, sans-serif' },
  hwBadge: { display: 'inline-block', fontSize: '.55rem', padding: '1px 5px', borderRadius: 4, background: 'rgba(34,197,94,0.15)', color: '#4ade80', fontWeight: 800, letterSpacing: 0.5, marginLeft: 6, verticalAlign: 'middle' },
  swBadge: { display: 'inline-block', fontSize: '.55rem', padding: '1px 5px', borderRadius: 4, background: 'rgba(168,85,247,0.15)', color: '#c084fc', fontWeight: 800, letterSpacing: 0.5, marginLeft: 6, verticalAlign: 'middle' },
};
