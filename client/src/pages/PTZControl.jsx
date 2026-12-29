import { useState, useRef, useCallback, useEffect } from 'react';
import {
  Focus, RefreshCw, Plus, Video, Webcam, Radio, ChevronLeft, ChevronRight, ChevronUp, ChevronDown,
  Smartphone, VideoOff, PlugZap, Trash2, Loader2, ExternalLink, Target, Save, House, ZoomIn, ZoomOut,
  Crosshair, Grid3X3, Frame, Compass, Maximize2, Camera, Volume2, VolumeX, SwitchCamera,
  Flashlight, Mic, Activity, Keyboard, MonitorPlay, Wifi, SlidersHorizontal,
  Aperture, Check, X, ArrowUpLeft, ArrowUpRight, ArrowDownLeft, ArrowDownRight, Info,
} from 'lucide-react';
import { ptzApi } from '../api/client';
import { productionSocket, signalingSocket } from '../socket';
import { getIceConfig, closePeer, stopMediaStream } from '../webrtc';
import { PageHeader, StatusBadge, Kbd } from '../components/ui/kit';
import Modal from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { Reveal } from '../components/ui/motion';

/* ---------------------------------------------------------------------------
   PTZ CONTROL — broadcast camera robotics desk
   Pan / tilt / zoom / focus, live WebRTC & direct HTTP monitoring, tallies,
   telemetry, presets and phone-camera remote commands.
   --------------------------------------------------------------------------- */

const PROTOCOLS = ['VISCA', 'VISCA-over-IP', 'ONVIF', 'CGI', 'NDI'];
const SPEED_PRESETS = [
  { value: 1, label: '1x', hint: 'Slow' },
  { value: 3, label: '3x', hint: 'Norm' },
  { value: 5, label: '5x', hint: 'Fast' },
  { value: 10, label: '10x', hint: 'Max' },
];
const SOURCE_OPTIONS = [
  { id: 'camera', label: 'Live camera', Icon: Video },
  { id: 'pgm', label: 'PGM master', Icon: Radio },
  { id: 'webcam', label: 'PC webcam', Icon: Webcam },
];
const SHORTCUTS = [
  { label: 'Pan / tilt', keys: ['W', 'A', 'S', 'D'] },
  { label: 'Zoom in / out', keys: ['+', '−', 'E', 'Q'] },
  { label: 'Home position', keys: ['H'] },
  { label: 'Recall preset', keys: ['1', '–', '9'] },
  { label: 'Cycle camera', keys: ['[', ']'] },
];
const EMPTY_ADD_FORM = { name: '', model: '', ip: '', port: '80', protocol: 'VISCA', streamUrl: '' };

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const fmtSigned = (n) => `${Number(n) > 0 ? '+' : ''}${Number(n || 0).toFixed(1)}°`;
const fmtDeg = (n) => `${Number(n) > 0 ? '+' : ''}${Math.round(Number(n) || 0)}°`;

/* ── Capsule slider: pointer-draggable, nudge arrows, reset core, keyboard ── */
function CapsuleSlider({
  label, icon: Icon, value = 50, min = 0, max = 100, step = 1,
  onChange, disabled = false, displayValue, unit = '%', onNudge, onReset,
}) {
  const [dragging, setDragging] = useState(false);
  const draggingRef = useRef(false);
  const trackRef = useRef(null);
  const safeVal = typeof value === 'number' && !Number.isNaN(value) ? value : 50;
  const clampedVal = clamp(safeVal, min, max);
  const pct = clamp(((clampedVal - min) / (max - min)) * 100, 0, 100);

  const commit = (next) => {
    if (disabled) return;
    const rounded = Math.round((next - min) / step) * step + min;
    const value_ = clamp(rounded, min, max);
    if (value_ !== clampedVal) onChange?.(value_);
  };

  const valueFromX = (clientX) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const usable = Math.max(1, rect.width - 40);
    const ratio = clamp((clientX - rect.left - 20) / usable, 0, 1);
    commit(min + ratio * (max - min));
  };

  const endDrag = (e) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    try { e.currentTarget.releasePointerCapture?.(e.pointerId); } catch (_) {}
  };

  const handleKey = (e) => {
    if (disabled) return;
    let delta = 0;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') delta = -step;
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') delta = step;
    else if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); onChange?.(min); return; }
    else if (e.key === 'End') { e.preventDefault(); e.stopPropagation(); onChange?.(max); return; }
    else return;
    e.preventDefault();
    e.stopPropagation();
    onChange?.(clamp(Math.round(clampedVal + delta), min, max));
  };

  return (
    <div className={`ptzc-slider ${disabled ? 'is-disabled' : ''}`}>
      <div className="ptzc-slider-head">
        <span className="ptzc-slider-label">{Icon && <Icon size={12} />}{label}</span>
        <span className="ptzc-slider-val">{displayValue !== undefined ? displayValue : `${Math.round(clampedVal)}${unit}`}</span>
      </div>
      <div
        ref={trackRef}
        className={`ptzc-slider-track ${dragging ? 'is-dragging' : ''} ${disabled ? 'is-disabled' : ''}`}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Math.round(clampedVal)}
        aria-disabled={disabled}
        onKeyDown={handleKey}
        onPointerDown={(e) => {
          if (disabled || e.button !== 0) return;
          e.preventDefault();
          draggingRef.current = true;
          setDragging(true);
          e.currentTarget.setPointerCapture?.(e.pointerId);
          valueFromX(e.clientX);
        }}
        onPointerMove={(e) => { if (draggingRef.current) valueFromX(e.clientX); }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={() => { draggingRef.current = false; setDragging(false); }}
      >
        <div className="ptzc-slider-groove">
          <span style={{ width: `calc((100% - 40px) * ${pct / 100})` }} />
        </div>
        <div className="ptzc-slider-detent" aria-hidden="true" />
        <div className="ptzc-slider-thumb" style={{ left: `calc(20px + (100% - 40px) * ${pct / 100})` }}>
          <button
            type="button" tabIndex={-1} className="ptzc-slider-arrow" disabled={disabled}
            aria-label={`Decrease ${label}`} title="Nudge down"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); if (onNudge) onNudge(-5); else commit(clampedVal - 5); }}
          ><ChevronLeft size={11} /></button>
          <button
            type="button" tabIndex={-1} className="ptzc-slider-core" disabled={disabled}
            aria-label={`Reset ${label}`} title={onReset ? 'Reset to default' : label}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); if (onReset) onReset(); }}
          ><ChevronDown size={11} /></button>
          <button
            type="button" tabIndex={-1} className="ptzc-slider-arrow" disabled={disabled}
            aria-label={`Increase ${label}`} title="Nudge up"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); if (onNudge) onNudge(5); else commit(clampedVal + 5); }}
          ><ChevronRight size={11} /></button>
        </div>
      </div>
    </div>
  );
}

export default function PTZControl() {
  const toast = useToast();

  const [cameras, setCameras] = useState([]);
  const [activeCam, setActiveCam] = useState(null);
  const [videoSource, setVideoSource] = useState('camera');
  const [hasLiveVideo, setHasLiveVideo] = useState(false);
  const [directLive, setDirectLive] = useState(false);
  const [directError, setDirectError] = useState(false);
  const [feedRetry, setFeedRetry] = useState(0);
  const [connectingMsg, setConnectingMsg] = useState('Initializing video feed...');
  const [isMuted, setIsMuted] = useState(true);
  const [showCrosshair, setShowCrosshair] = useState(true);
  const [showGrid, setShowGrid] = useState(false);
  const [showSafeAreas, setShowSafeAreas] = useState(false);
  const [showHorizon, setShowHorizon] = useState(true);
  const [digitalPTZ, setDigitalPTZ] = useState(false);
  const [videoFit, setVideoFit] = useState('contain');
  const [presets, setPresets] = useState([]);
  const [storeModeActive, setStoreModeActive] = useState(false);
  const [speed, setSpeed] = useState(5);
  const [autoFocus, setAutoFocus] = useState(true);
  const [joystickActive, setJoystickActive] = useState(false);
  const [joystickPos, setJoystickPos] = useState({ x: 0, y: 0 });
  const [localPTZ, setLocalPTZ] = useState({ pan: 0, tilt: 0, zoom: 50, focus: 50 });
  const [tallyRaw, setTallyRaw] = useState({ pgmId: null, pvwId: null });
  const [telemetry, setTelemetry] = useState({ resolution: '', fps: 0, bitrate: 0, battery: -1, signal: -1 });
  const [isMoving, setIsMoving] = useState(false);
  const [lastAction, setLastAction] = useState('');
  const [shortcutFeedback, setShortcutFeedback] = useState(null);
  const [activeKeyHighlight, setActiveKeyHighlight] = useState(null);
  const [targetReticle, setTargetReticle] = useState(null);
  const [vuLevel, setVuLevel] = useState({ left: 10, right: 10 });
  const [connectionStatus, setConnectionStatus] = useState({});
  const [refreshing, setRefreshing] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState(EMPTY_ADD_FORM);
  const [addError, setAddError] = useState('');
  const [adding, setAdding] = useState(false);
  const [presetModal, setPresetModal] = useState(null);
  const [savingPreset, setSavingPreset] = useState(false);
  const [confirmPreset, setConfirmPreset] = useState(null);
  const [deletingPreset, setDeletingPreset] = useState(false);
  const [confirmCamera, setConfirmCamera] = useState(null);
  const [removingCamera, setRemovingCamera] = useState(false);

  const camerasRef = useRef([]);
  const activeCamRef = useRef(null);
  const videoSourceRef = useRef(videoSource);
  const localPTZRef = useRef(localPTZ);
  const speedRef = useRef(speed);
  const presetsRef = useRef(presets);
  const storeModeRef = useRef(storeModeActive);
  const autoFocusRef = useRef(autoFocus);
  const isMutedRef = useRef(isMuted);
  const modalOpenRef = useRef(false);

  const joystickAreaRef = useRef(null);
  const joystickCleanupRef = useRef(null);
  const viewportRef = useRef(null);
  const videoContainerRef = useRef(null);
  const videoRef = useRef(null);
  const peerConnRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const iceQueueRef = useRef([]);
  const webcamStreamRef = useRef(null);
  const retryTimerRef = useRef(null);
  const moveTimerRef = useRef(null);
  const movingTimerRef = useRef(null);
  const feedbackTimerRef = useRef(null);
  const highlightTimerRef = useRef(null);
  const reticleTimerRef = useRef(null);

  camerasRef.current = cameras;
  activeCamRef.current = activeCam;
  videoSourceRef.current = videoSource;
  speedRef.current = speed;
  presetsRef.current = presets;
  storeModeRef.current = storeModeActive;
  autoFocusRef.current = autoFocus;
  isMutedRef.current = isMuted;
  modalOpenRef.current = addOpen || Boolean(presetModal) || Boolean(confirmPreset) || Boolean(confirmCamera);

  const cam = cameras.find((c) => c.id === activeCam) || null;
  const isPhone = Boolean(cam?.isPhone);
  const isPgmTally = Boolean(cam && tallyRaw.pgmId && (tallyRaw.pgmId === cam.deviceId || tallyRaw.pgmId === cam.id));
  const isPvwTally = Boolean(cam && !isPgmTally && tallyRaw.pvwId && (tallyRaw.pvwId === cam.deviceId || tallyRaw.pvwId === cam.id));
  const tally = isPgmTally ? 'pgm' : isPvwTally ? 'pvw' : 'off';
  const onlineCount = cameras.filter((c) => c.online).length;

  // Direct browser-friendly HTTP camera URLs (MJPEG/JPEG). RTSP/HLS need a gateway.
  const directUrl = (() => {
    if (videoSource !== 'camera' || !cam || cam.isPhone) return '';
    const raw = String(cam.streamUrl || '').trim();
    if (!/^https?:\/\//i.test(raw)) return '';
    if (/\.(mp4|webm|m3u8|rtsp)(\?|#|$)/i.test(raw)) return '';
    return raw;
  })();
  const directMode = Boolean(directUrl);
  const effectiveLive = directMode ? directLive : hasLiveVideo;
  const protocolBadge = videoSource === 'pgm' ? 'PGM MASTER' : videoSource === 'webcam' ? 'LOCAL WEBCAM'
    : directMode ? 'HTTP STREAM' : cam?.isPhone ? 'WEBRTC' : (cam?.protocol || 'WEBRTC');

  const setTransientFlag = useCallback((text, keyType) => {
    setShortcutFeedback(text);
    if (keyType) {
      setActiveKeyHighlight(keyType);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => setActiveKeyHighlight(null), 260);
    }
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setShortcutFeedback(null), 1400);
  }, []);

  const applyCameraList = useCallback((list, preferId = null) => {
    const safeList = Array.isArray(list) ? list : [];
    camerasRef.current = safeList;
    setCameras(safeList);
    setActiveCam((prev) => {
      if (preferId && safeList.some((c) => c.id === preferId)) return preferId;
      if (prev && safeList.some((c) => c.id === prev)) return prev;
      const pick = safeList.find((c) => c.online) || safeList.find((c) => c.isPhone) || safeList[0];
      return pick?.id || null;
    });
  }, []);

  const loadCameras = useCallback(async () => {
    try {
      const res = await ptzApi.cameras();
      const list = res.cameras || [];
      applyCameraList(list);
      return list;
    } catch (err) {
      console.error('[PTZ] Load cameras error:', err);
      return [];
    }
  }, [applyCameraList]);

  const loadPresets = useCallback(async (camId) => {
    if (!camId) { setPresets([]); return; }
    try {
      const res = await ptzApi.presets(camId);
      if (activeCamRef.current === camId) setPresets(res.presets || []);
    } catch (_) {
      if (activeCamRef.current === camId) setPresets([]);
    }
  }, []);

  const cleanupStream = useCallback(() => {
    if (retryTimerRef.current) {
      clearInterval(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (peerConnRef.current) {
      closePeer(peerConnRef.current);
      peerConnRef.current = null;
    }
    if (webcamStreamRef.current) {
      stopMediaStream(webcamStreamRef.current);
      webcamStreamRef.current = null;
    }
    if (videoRef.current) {
      try { videoRef.current.srcObject = null; } catch (_) {}
    }
    remoteStreamRef.current = null;
    iceQueueRef.current = [];
    setHasLiveVideo(false);
  }, []);

  const attachLiveStream = useCallback((stream) => {
    if (!stream) return;
    remoteStreamRef.current = stream;
    const el = videoRef.current;
    if (!el) return;
    try {
      if (el.srcObject !== stream) el.srcObject = stream;
      el.muted = isMutedRef.current;
      const p = el.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          if (!isMutedRef.current) {
            isMutedRef.current = true;
            setIsMuted(true);
            el.muted = true;
          }
          el.play().catch(() => {});
        });
      }
    } catch (_) {}
  }, []);

  useEffect(() => { loadCameras(); }, [loadCameras]);

  // Reset PTZ + telemetry when the selected camera changes (not on list updates).
  useEffect(() => {
    if (!activeCam) { setPresets([]); return; }
    const c = camerasRef.current.find((x) => x.id === activeCam);
    if (!c) return;
    const next = {
      pan: Number(c.pan) || 0,
      tilt: Number(c.tilt) || 0,
      zoom: c.zoom ?? 50,
      focus: c.focus ?? 50,
    };
    localPTZRef.current = next;
    setLocalPTZ(next);
    setTelemetry({
      resolution: c.resolution || '',
      fps: c.fps || 0,
      bitrate: c.bitrate || 0,
      battery: c.battery !== undefined ? c.battery : -1,
      signal: c.signal !== undefined ? c.signal : -1,
    });
    setTargetReticle(null);
    setLastAction(`Source locked · ${c.name}`);
    loadPresets(activeCam);
  }, [activeCam, loadPresets]);

  // Live video transport: local webcam, direct HTTP/MJPEG, or WebRTC (camera / PGM relay).
  useEffect(() => {
    cleanupStream();
    setDirectLive(false);
    setDirectError(false);

    if (videoSource === 'webcam') {
      let cancelled = false;
      setConnectingMsg('Requesting local webcam access...');
      if (!navigator.mediaDevices?.getUserMedia) {
        setConnectingMsg('Webcam access is not available in this browser.');
        return cleanupStream;
      }
      navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: true })
        .then((stream) => {
          if (cancelled) { stopMediaStream(stream); return; }
          webcamStreamRef.current = stream;
          attachLiveStream(stream);
          setConnectingMsg('');
        })
        .catch((err) => {
          if (cancelled) return;
          console.error('[PTZ] Local webcam error:', err);
          setConnectingMsg('Webcam access denied or unavailable.');
        });
      return () => { cancelled = true; cleanupStream(); };
    }

    if (directMode) {
      setConnectingMsg('Opening direct camera stream...');
      return cleanupStream;
    }

    const targetRoom = videoSource === 'pgm' ? 'pgm-master' : (cam?.deviceId ? `camera-${cam.deviceId}` : null);
    const targetStreamId = videoSource === 'pgm' ? 'pgm-master' : cam?.deviceId;

    if (!targetRoom) {
      setConnectingMsg(videoSource === 'camera' && cam
        ? `IP camera at ${cam.ip}:${cam.port} · ${cam.protocol}. Add an HTTP/MJPEG stream URL or link a phone camera for live video.`
        : 'No camera selected. Add an IP camera or open the camera link on a phone.');
      return cleanupStream;
    }

    setConnectingMsg(videoSource === 'pgm' ? 'Joining program master relay...' : `Connecting to ${cam?.name || 'camera'}...`);
    let cancelled = false;
    let joined = false;

    const joinSignaling = () => {
      if (cancelled) return;
      joined = true;
      signalingSocket.emit('join-room', { roomId: targetRoom });
      signalingSocket.emit('request-offer', { roomId: targetRoom });
    };
    const handleConnect = () => { joined = false; joinSignaling(); };
    const handleDisconnect = () => {
      if (cancelled) return;
      setHasLiveVideo(false);
      setConnectingMsg('Signaling interrupted · reconnecting...');
    };

    signalingSocket.on('connect', handleConnect);
    signalingSocket.on('disconnect', handleDisconnect);
    if (signalingSocket.connected) joinSignaling();
    else signalingSocket.connect();

    retryTimerRef.current = setInterval(() => {
      if (cancelled || !signalingSocket.connected) return;
      const live = remoteStreamRef.current?.getVideoTracks?.().some((t) => t.readyState === 'live');
      if (!live) signalingSocket.emit('request-offer', { roomId: targetRoom });
    }, 2500);

    const streamMatches = (streamId) => {
      if (videoSource === 'pgm') return !streamId || streamId === 'pgm-master';
      if (!cam?.deviceId) return false;
      return !streamId || streamId === cam.deviceId || streamId === `camera-${cam.deviceId}`;
    };

    const handleOffer = async ({ fromId, sdp, streamId } = {}) => {
      if (cancelled || !fromId || !sdp || !streamMatches(streamId)) return;
      try {
        if (peerConnRef.current) closePeer(peerConnRef.current);
        peerConnRef.current = null;
        remoteStreamRef.current = null;
        iceQueueRef.current = [];
        setHasLiveVideo(false);

        const iceConfig = await getIceConfig();
        if (cancelled) return;
        const pc = new RTCPeerConnection(iceConfig);
        peerConnRef.current = pc;

        pc.ontrack = (e) => {
          if (peerConnRef.current !== pc) return;
          const stream = e.streams?.[0] || (remoteStreamRef.current || new MediaStream());
          if (!stream.getTracks().includes(e.track)) stream.addTrack(e.track);
          remoteStreamRef.current = stream;
          attachLiveStream(stream);
          if (e.track.kind === 'video') {
            e.track.onunmute = () => {
              if (peerConnRef.current !== pc) return;
              attachLiveStream(stream);
              setHasLiveVideo(true);
            };
            e.track.onended = () => {
              if (peerConnRef.current !== pc) return;
              setHasLiveVideo(false);
              remoteStreamRef.current = null;
              setConnectingMsg('Feed ended · reconnecting...');
            };
          }
        };
        pc.onicecandidate = (e) => {
          if (e.candidate && signalingSocket.connected) {
            signalingSocket.emit('ice-candidate', { targetId: fromId, candidate: e.candidate, streamId: targetStreamId });
          }
        };
        pc.onconnectionstatechange = () => {
          if (peerConnRef.current !== pc) return;
          if (pc.connectionState === 'connected') {
            setConnectingMsg('');
          } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
            setHasLiveVideo(false);
            setConnectingMsg('Feed interrupted · reconnecting...');
            peerConnRef.current = null;
            remoteStreamRef.current = null;
            iceQueueRef.current = [];
            closePeer(pc);
          }
        };

        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (cancelled || peerConnRef.current !== pc) {
          if (peerConnRef.current !== pc) closePeer(pc);
          return;
        }
        signalingSocket.emit('answer', { targetId: fromId, sdp: pc.localDescription });
        const queued = iceQueueRef.current;
        iceQueueRef.current = [];
        for (const c of queued) {
          try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch (_) {}
        }
      } catch (err) {
        console.error('[PTZ] WebRTC setup error:', err);
        if (!cancelled) {
          setHasLiveVideo(false);
          setConnectingMsg('Stream negotiation failed · retrying...');
        }
      }
    };

    const handleIceCandidate = ({ candidate } = {}) => {
      if (cancelled || !candidate) return;
      const pc = peerConnRef.current;
      if (pc && pc.remoteDescription) pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      else iceQueueRef.current.push(candidate);
    };

    const handlePeerJoined = ({ peerId } = {}) => {
      if (!cancelled && peerId && signalingSocket.connected) {
        signalingSocket.emit('request-offer', { targetId: peerId, roomId: targetRoom });
      }
    };

    signalingSocket.on('offer', handleOffer);
    signalingSocket.on('ice-candidate', handleIceCandidate);
    signalingSocket.on('peer-joined', handlePeerJoined);

    return () => {
      cancelled = true;
      signalingSocket.off('connect', handleConnect);
      signalingSocket.off('disconnect', handleDisconnect);
      signalingSocket.off('offer', handleOffer);
      signalingSocket.off('ice-candidate', handleIceCandidate);
      signalingSocket.off('peer-joined', handlePeerJoined);
      if (joined && signalingSocket.connected) signalingSocket.emit('leave-room', { roomId: targetRoom });
      cleanupStream();
    };
  }, [videoSource, cam?.id, cam?.deviceId, directMode, feedRetry, attachLiveStream, cleanupStream]);

  // VU simulation whenever audio is unmuted on a live feed.
  useEffect(() => {
    const iv = setInterval(() => {
      if (!isMuted && effectiveLive) {
        const l = clamp(Math.round(52 + (Math.random() - 0.5) * 38), 15, 96);
        const r = clamp(Math.round(52 + (Math.random() - 0.5) * 38), 15, 96);
        setVuLevel({ left: l, right: r });
      } else {
        setVuLevel((prev) => (prev.left === 8 && prev.right === 8 ? prev : { left: 8, right: 8 }));
      }
    }, 120);
    return () => clearInterval(iv);
  }, [isMuted, effectiveLive]);

  // Production bus: live tally, device heartbeat telemetry and fleet presence.
  useEffect(() => {
    if (productionSocket.connected) productionSocket.disconnect();
    productionSocket.connect();

    const onHeartbeat = (data) => {
      if (!data) return;
      const cur = camerasRef.current.find((c) => c.id === activeCamRef.current);
      if (!cur?.deviceId || data.device_id !== cur.deviceId) return;
      setTelemetry((prev) => ({
        ...prev,
        battery: data.battery !== undefined ? data.battery : prev.battery,
        signal: data.signal !== undefined ? data.signal : prev.signal,
        fps: data.fps || prev.fps,
        bitrate: data.bitrate || prev.bitrate,
        resolution: data.resolution || prev.resolution,
      }));
      setCameras((prev) => prev.map((c) => (c.id === cur.id ? {
        ...c,
        battery: data.battery !== undefined ? data.battery : c.battery,
        signal: data.signal !== undefined ? data.signal : c.signal,
      } : c)));
    };
    const onTallyUpdate = (data) => {
      setTallyRaw({ pgmId: data?.pgmId || null, pvwId: data?.pvwId || null });
    };
    const onDeviceChange = () => { loadCameras(); };

    productionSocket.on('device:heartbeat', onHeartbeat);
    productionSocket.on('tally-update', onTallyUpdate);
    productionSocket.on('device:online', onDeviceChange);
    productionSocket.on('device:offline', onDeviceChange);

    return () => {
      productionSocket.off('device:heartbeat', onHeartbeat);
      productionSocket.off('tally-update', onTallyUpdate);
      productionSocket.off('device:online', onDeviceChange);
      productionSocket.off('device:offline', onDeviceChange);
    };
  }, [loadCameras]);

  // ── PTZ motion & optics ──
  const sendMove = useCallback(async (dpan, dtilt) => {
    const camId = activeCamRef.current;
    if (!camId) return;
    const spd = speedRef.current || 5;
    const current = localPTZRef.current || { pan: 0, tilt: 0, zoom: 50, focus: 50 };
    const newPan = clamp(Math.round((current.pan + dpan * spd) * 10) / 10, -180, 180);
    const newTilt = clamp(Math.round((current.tilt + dtilt * spd) * 10) / 10, -90, 90);
    const next = { ...current, pan: newPan, tilt: newTilt };
    localPTZRef.current = next;
    setLocalPTZ((prev) => ({ ...prev, pan: newPan, tilt: newTilt }));
    setIsMoving(true);
    setLastAction(`Pan ${fmtSigned(newPan)} · tilt ${fmtSigned(newTilt)}`);
    if (movingTimerRef.current) clearTimeout(movingTimerRef.current);
    movingTimerRef.current = setTimeout(() => setIsMoving(false), 260);
    try {
      await ptzApi.move(camId, newPan, newTilt, spd);
    } catch (err) {
      console.error('[PTZ] Move error:', err);
    }
  }, []);

  const microStep = useCallback((dpan, dtilt) => {
    const camId = activeCamRef.current;
    if (!camId) return;
    const current = localPTZRef.current || { pan: 0, tilt: 0, zoom: 50, focus: 50 };
    const newPan = clamp(Math.round((current.pan + dpan) * 10) / 10, -180, 180);
    const newTilt = clamp(Math.round((current.tilt + dtilt) * 10) / 10, -90, 90);
    localPTZRef.current = { ...current, pan: newPan, tilt: newTilt };
    setLocalPTZ((prev) => ({ ...prev, pan: newPan, tilt: newTilt }));
    setLastAction(`Step ${fmtSigned(dpan)} pan · ${fmtSigned(dtilt)} tilt`);
    ptzApi.move(camId, newPan, newTilt, 1).catch(() => {});
  }, []);

  const sendZoom = useCallback(async (newZoom) => {
    const camId = activeCamRef.current;
    if (!camId) return;
    const z = clamp(Math.round(newZoom), 0, 100);
    localPTZRef.current = { ...localPTZRef.current, zoom: z };
    setLocalPTZ((prev) => ({ ...prev, zoom: z }));
    setLastAction(`Zoom racked to ${z}%`);
    setIsMoving(true);
    if (movingTimerRef.current) clearTimeout(movingTimerRef.current);
    movingTimerRef.current = setTimeout(() => setIsMoving(false), 260);
    try { await ptzApi.zoom(camId, z); } catch (err) { console.error('[PTZ] Zoom error:', err); }
  }, []);

  const sendFocus = useCallback(async (newFocus) => {
    const camId = activeCamRef.current;
    if (!camId) return;
    const f = clamp(Math.round(newFocus), 0, 100);
    localPTZRef.current = { ...localPTZRef.current, focus: f };
    setLocalPTZ((prev) => ({ ...prev, focus: f }));
    setLastAction(`Focus pulled to ${f}%`);
    try { await ptzApi.focus(camId, f, autoFocusRef.current); } catch (err) { console.error('[PTZ] Focus error:', err); }
  }, []);

  const goHome = useCallback(async () => {
    const camId = activeCamRef.current;
    if (!camId) return;
    localPTZRef.current = { ...localPTZRef.current, pan: 0, tilt: 0, zoom: 50 };
    setLocalPTZ((prev) => ({ ...prev, pan: 0, tilt: 0, zoom: 50 }));
    setLastAction('Home position recalled');
    setTransientFlag('Home position');
    try { await ptzApi.home(camId); } catch (err) { console.error('[PTZ] Home error:', err); }
  }, [setTransientFlag]);

  const handleVideoClick = useCallback((e) => {
    if (!effectiveLive) return;
    const target = e.target;
    if (target instanceof Element && target.closest('button, a, input, .ptzc-dock, .ptzc-fallback')) return;
    const camId = activeCamRef.current;
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!camId || !rect) return;
    const x = clamp(e.clientX - rect.left, 0, rect.width);
    const y = clamp(e.clientY - rect.top, 0, rect.height);
    setTargetReticle({ x, y });
    if (reticleTimerRef.current) clearTimeout(reticleTimerRef.current);
    reticleTimerRef.current = setTimeout(() => setTargetReticle(null), 1000);
    const dx = x / rect.width - 0.5;
    const dy = y / rect.height - 0.5;
    const current = localPTZRef.current || { pan: 0, tilt: 0, zoom: 50, focus: 50 };
    const newPan = clamp(Math.round((current.pan + dx * 40) * 10) / 10, -180, 180);
    const newTilt = clamp(Math.round((current.tilt - dy * 30) * 10) / 10, -90, 90);
    localPTZRef.current = { ...current, pan: newPan, tilt: newTilt };
    setLocalPTZ((prev) => ({ ...prev, pan: newPan, tilt: newTilt }));
    setLastAction(`Target vector · pan ${fmtSigned(newPan)} · tilt ${fmtSigned(newTilt)}`);
    setTransientFlag(`Target lock · P ${fmtDeg(newPan)} T ${fmtDeg(newTilt)}`);
    ptzApi.move(camId, newPan, newTilt, speedRef.current).catch(() => {});
  }, [effectiveLive, setTransientFlag]);

  const toggleMute = () => {
    const next = !isMuted;
    isMutedRef.current = next;
    setIsMuted(next);
    if (videoRef.current) videoRef.current.muted = next;
    setLastAction(next ? 'Audio muted' : 'Audio live');
  };

  const takeSnapshot = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) {
      toast.error('Snapshot needs a live video frame. Direct image streams cannot be captured.', { title: 'Snapshot unavailable' });
      return;
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      canvas.getContext('2d').drawImage(v, 0, 0, canvas.width, canvas.height);
      const safeName = String(cam?.name || 'camera').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'camera';
      const filename = `ptz-${safeName}-${Date.now()}.png`;
      const link = document.createElement('a');
      link.download = filename;
      link.href = canvas.toDataURL('image/png');
      document.body.appendChild(link);
      link.click();
      link.remove();
      setLastAction(`Frame grab saved · ${filename}`);
      setTransientFlag('Frame grab saved');
      toast.success(filename, { title: 'Snapshot saved' });
    } catch (err) {
      console.warn('[PTZ] Snapshot error:', err);
      toast.error('The browser could not capture this video frame.', { title: 'Snapshot failed' });
    }
  };

  const toggleFullscreen = () => {
    const el = videoContainerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => toast.error('Fullscreen is not available in this browser.', { title: 'Fullscreen blocked' }));
    } else {
      toast.error('Fullscreen is not available in this browser.', { title: 'Fullscreen blocked' });
    }
  };

  const toggleAutoFocus = () => {
    const next = !autoFocusRef.current;
    autoFocusRef.current = next;
    setAutoFocus(next);
    const camId = activeCamRef.current;
    if (camId) ptzApi.focus(camId, localPTZRef.current.focus, next).catch(() => {});
    setLastAction(`Auto focus ${next ? 'on' : 'manual'}`);
    setTransientFlag(`AF ${next ? 'on' : 'manual'}`);
  };

  const onePushAf = () => {
    autoFocusRef.current = true;
    setAutoFocus(true);
    const camId = activeCamRef.current;
    if (camId) ptzApi.focus(camId, localPTZRef.current.focus, true).catch(() => {});
    setLastAction('One-push AF locked');
    setTransientFlag('One-push AF locked');
  };

  // ── Camera fleet actions ──
  const refreshCameras = async () => {
    setRefreshing(true);
    try {
      const res = await ptzApi.cameras();
      const list = res.cameras || [];
      applyCameraList(list);
      toast.success(`${list.length} camera ${list.length === 1 ? 'unit' : 'units'} synced from the fleet.`, { title: 'Fleet refreshed' });
    } catch (err) {
      toast.error(err.message || 'Could not reach the camera fleet API.', { title: 'Refresh failed' });
    } finally {
      setRefreshing(false);
    }
  };

  const selectCamera = (id) => {
    if (!id) return;
    activeCamRef.current = id;
    setActiveCam(id);
    setVideoSource('camera');
  };

  const cycleCamera = useCallback((dir, silent = false) => {
    const list = camerasRef.current;
    if (!list || list.length <= 1) return;
    let idx = list.findIndex((c) => c.id === activeCamRef.current);
    if (idx < 0) idx = 0;
    const next = list[(idx + dir + list.length) % list.length];
    activeCamRef.current = next.id;
    setActiveCam(next.id);
    setVideoSource('camera');
    if (!silent) setTransientFlag(`Switched · ${next.name}`);
  }, [setTransientFlag]);

  const testConnection = async (camId) => {
    const c = camerasRef.current.find((x) => x.id === camId);
    if (!c) return;
    setConnectionStatus((prev) => ({ ...prev, [camId]: 'testing' }));
    setLastAction(`Testing ${c.name}...`);
    try {
      const res = await ptzApi.testCamera(camId);
      const online = Boolean(res.online);
      setConnectionStatus((prev) => ({ ...prev, [camId]: online ? 'online' : 'offline' }));
      setCameras((prev) => prev.map((x) => (x.id === camId ? { ...x, online } : x)));
      setLastAction(online ? `${c.name} answered on ${c.ip}:${c.port}` : `${c.name} did not answer`);
      if (online) toast.success(`${c.name} answered on ${c.ip}:${c.port}.`, { title: 'Camera reachable' });
      else toast.error(`${c.name} did not answer on the control network.`, { title: 'Camera offline' });
    } catch (err) {
      setConnectionStatus((prev) => ({ ...prev, [camId]: 'offline' }));
      setLastAction(`${c.name} probe failed`);
      toast.error(err.message || 'The camera probe did not complete.', { title: 'Probe failed' });
    }
  };

  const sendPhoneCmd = (cmd) => {
    const c = camerasRef.current.find((x) => x.id === activeCamRef.current);
    if (!c?.isPhone || !c.deviceId) return;
    productionSocket.emit('camera-cmd', { deviceId: c.deviceId, cmd });
    const labels = { flip: 'Flip lens', torch: 'Torch toggle', mute: 'Mic toggle' };
    const label = labels[cmd] || cmd;
    setLastAction(`Phone remote · ${label}`);
    setTransientFlag(`Phone · ${label}`);
  };

  const openAddCamera = () => {
    setAddForm(EMPTY_ADD_FORM);
    setAddError('');
    setAddOpen(true);
  };

  const closeAddCamera = () => {
    if (adding) return;
    setAddOpen(false);
    setAddError('');
  };

  const addCamera = async () => {
    if (adding) return;
    const name = addForm.name.trim();
    const ip = addForm.ip.trim();
    if (!name || !ip) { setAddError('Camera name and IP address are required.'); return; }
    const port = Number(addForm.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setAddError('Port must be a whole number between 1 and 65535.');
      return;
    }
    setAdding(true);
    setAddError('');
    try {
      const res = await ptzApi.addCamera({
        name,
        model: addForm.model.trim() || 'IP PTZ Camera',
        ip,
        port,
        protocol: addForm.protocol,
        streamUrl: addForm.streamUrl.trim(),
      });
      const created = res.camera;
      if (!created) throw new Error('The server did not return the new camera.');
      const next = [...camerasRef.current, created];
      camerasRef.current = next;
      setCameras(next);
      activeCamRef.current = created.id;
      setActiveCam(created.id);
      setVideoSource('camera');
      setAddOpen(false);
      setAddForm(EMPTY_ADD_FORM);
      setLastAction(`Added ${created.name} at ${created.ip}:${created.port}`);
      toast.success(`"${created.name}" is registered at ${created.ip}:${created.port}.`, { title: 'Camera added' });
    } catch (err) {
      const msg = err.message || 'Could not add the camera.';
      setAddError(msg);
      toast.error(msg, { title: 'Add camera failed' });
    } finally {
      setAdding(false);
    }
  };

  const removeConfirmedCamera = async () => {
    const target = confirmCamera;
    if (!target || removingCamera) return;
    setRemovingCamera(true);
    try {
      await ptzApi.deleteCamera(target.id);
      const remaining = camerasRef.current.filter((c) => c.id !== target.id);
      camerasRef.current = remaining;
      setCameras(remaining);
      if (activeCamRef.current === target.id) {
        const next = remaining.find((c) => c.online) || remaining.find((c) => c.isPhone) || remaining[0] || null;
        activeCamRef.current = next?.id || null;
        setActiveCam(next?.id || null);
      }
      setConnectionStatus((prev) => {
        const copy = { ...prev };
        delete copy[target.id];
        return copy;
      });
      setConfirmCamera(null);
      setLastAction(`Removed ${target.name} from the fleet`);
      toast.success(`"${target.name}" was removed from the PTZ desk.`, { title: 'Camera removed' });
    } catch (err) {
      toast.error(err.message || 'Could not remove the camera.', { title: 'Remove failed' });
    } finally {
      setRemovingCamera(false);
    }
  };

  // ── Presets / shot matrix ──
  const toggleStoreMode = () => {
    const next = !storeModeRef.current;
    storeModeRef.current = next;
    setStoreModeActive(next);
    setLastAction(next ? 'Store mode armed' : 'Store mode disarmed');
    setTransientFlag(next ? 'Store armed · pick a tile' : 'Store disarmed');
  };

  const openNewPreset = () => {
    setPresetModal({
      mode: 'new',
      index: presetsRef.current.length,
      presetId: null,
      name: `Shot ${presetsRef.current.length + 1}`,
      error: '',
    });
  };

  const handlePresetClick = useCallback((preset, index) => {
    if (!activeCamRef.current) return;
    if (storeModeRef.current) {
      setPresetModal({
        mode: 'store',
        index,
        presetId: preset?.id || null,
        name: preset?.name || `Preset ${index + 1}`,
        error: '',
      });
      return;
    }
    if (!preset) return;
    const cur = localPTZRef.current || { pan: 0, tilt: 0, zoom: 50, focus: 50 };
    const next = {
      ...cur,
      pan: preset.pan || 0,
      tilt: preset.tilt || 0,
      zoom: preset.zoom !== undefined ? preset.zoom : 50,
      focus: preset.focus !== undefined ? preset.focus : 50,
    };
    localPTZRef.current = next;
    setLocalPTZ(next);
    setLastAction(`Recalled preset · ${preset.name}`);
    setTransientFlag(`Preset ${index + 1} · ${preset.name}`);
    ptzApi.recallPreset(activeCamRef.current, preset.id).catch((err) => console.error('[PTZ] Recall preset error:', err));
  }, [setTransientFlag]);

  const savePresetFromModal = async () => {
    const modal = presetModal;
    if (!modal || savingPreset) return;
    const camId = activeCamRef.current;
    if (!camId) return;
    const name = (modal.name || '').trim();
    if (!name) {
      setPresetModal((p) => (p ? { ...p, error: 'Enter a preset name.' } : p));
      return;
    }
    setSavingPreset(true);
    try {
      const cur = localPTZRef.current || { pan: 0, tilt: 0, zoom: 50, focus: 50 };
      const saved = await ptzApi.savePreset(camId, {
        name,
        pan: cur.pan,
        tilt: cur.tilt,
        zoom: cur.zoom,
        focus: cur.focus,
      });
      const wasStore = modal.mode === 'store';
      if (wasStore && modal.presetId && modal.presetId !== saved?.preset?.id) {
        try { await ptzApi.deletePreset(camId, modal.presetId); } catch (_) {}
      }
      await loadPresets(camId);
      setPresetModal(null);
      if (wasStore) {
        storeModeRef.current = false;
        setStoreModeActive(false);
      }
      setLastAction(`${wasStore ? 'Stored' : 'Saved'} preset · ${name}`);
      setTransientFlag(`Preset saved · ${name}`);
      toast.success(
        wasStore ? `Current position stored as "${name}".` : `"${name}" added to the shot matrix.`,
        { title: wasStore ? 'Preset stored' : 'Preset saved' }
      );
    } catch (err) {
      const msg = err.message || 'Could not save the preset.';
      setPresetModal((p) => (p ? { ...p, error: msg } : p));
      toast.error(msg, { title: 'Preset failed' });
    } finally {
      setSavingPreset(false);
    }
  };

  const deleteConfirmedPreset = async () => {
    const target = confirmPreset;
    const camId = activeCamRef.current;
    if (!target || !camId || deletingPreset) return;
    setDeletingPreset(true);
    try {
      await ptzApi.deletePreset(camId, target.id);
      setPresets((prev) => prev.filter((p) => p.id !== target.id));
      setConfirmPreset(null);
      setLastAction(`Deleted preset · ${target.name}`);
      toast.success(`"${target.name}" was removed from the shot matrix.`, { title: 'Preset deleted' });
    } catch (err) {
      toast.error(err.message || 'Could not delete the preset.', { title: 'Delete failed' });
    } finally {
      setDeletingPreset(false);
    }
  };

  // ── Joystick drag ──
  const joystickDraggingRef = useRef(false);
  const joystickLastRef = useRef(0);

  const applyJoystickFromEvent = useCallback((clientX, clientY) => {
    const el = joystickAreaRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const radius = Math.max(1, Math.min(rect.width, rect.height) / 2 - 22);
    const nx = clamp((clientX - (rect.left + rect.width / 2)) / radius, -1, 1);
    const ny = clamp((clientY - (rect.top + rect.height / 2)) / radius, -1, 1);
    setJoystickPos({ x: nx, y: ny });
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - joystickLastRef.current > 85 && (Math.abs(nx) > 0.08 || Math.abs(ny) > 0.08)) {
      joystickLastRef.current = now;
      sendMove(nx * 1.5, -ny * 1.5);
    }
  }, [sendMove]);

  const startJoystick = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    joystickDraggingRef.current = true;
    setJoystickActive(true);
    try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch (_) {}
    applyJoystickFromEvent(e.clientX, e.clientY);
  };
  const moveJoystick = (e) => {
    if (!joystickDraggingRef.current) return;
    applyJoystickFromEvent(e.clientX, e.clientY);
  };
  const endJoystick = (e) => {
    if (!joystickDraggingRef.current) return;
    joystickDraggingRef.current = false;
    setJoystickActive(false);
    setJoystickPos({ x: 0, y: 0 });
    try { e?.currentTarget?.releasePointerCapture?.(e.pointerId); } catch (_) {}
  };

  // Directional nudge from D-pad (fine = 1° micro step, otherwise speed-scaled).
  const nudge = useCallback((dpan, dtilt, fine = false) => {
    if (fine) microStep(dpan, dtilt);
    else sendMove(dpan, dtilt);
  }, [microStep, sendMove]);

  // ── Keyboard shortcuts ──
  useEffect(() => {
    const isTypingTarget = (el) => {
      if (!el || !(el instanceof Element)) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const onKeyDown = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (modalOpenRef.current || isTypingTarget(e.target)) return;
      const code = e.code;
      const key = e.key;
      const list = presetsRef.current || [];
      const digitMatch = /^Digit([1-9])$/.exec(code) || /^Numpad([1-9])$/.exec(code);

      if (digitMatch) {
        if (!activeCamRef.current) return;
        const idx = Number(digitMatch[1]) - 1;
        const preset = list[idx];
        e.preventDefault();
        if (preset) handlePresetClick(preset, idx);
        else setTransientFlag(`Preset ${idx + 1} is empty`);
        return;
      }

      switch (code) {
        case 'ArrowUp': case 'KeyW':
          e.preventDefault(); sendMove(0, 1); setTransientFlag('Tilt up', code); break;
        case 'ArrowDown': case 'KeyS':
          e.preventDefault(); sendMove(0, -1); setTransientFlag('Tilt down', code); break;
        case 'ArrowLeft': case 'KeyA':
          e.preventDefault(); sendMove(-1, 0); setTransientFlag('Pan left', code); break;
        case 'ArrowRight': case 'KeyD':
          e.preventDefault(); sendMove(1, 0); setTransientFlag('Pan right', code); break;
        case 'Equal': case 'NumpadAdd': case 'KeyE':
          e.preventDefault(); sendZoom((localPTZRef.current?.zoom ?? 50) + 5); setTransientFlag('Zoom in', code); break;
        case 'Minus': case 'NumpadSubtract': case 'KeyQ':
          e.preventDefault(); sendZoom((localPTZRef.current?.zoom ?? 50) - 5); setTransientFlag('Zoom out', code); break;
        case 'KeyH': case 'Home':
          e.preventDefault(); goHome(); break;
        case 'BracketLeft':
          e.preventDefault(); cycleCamera(-1); break;
        case 'BracketRight':
          e.preventDefault(); cycleCamera(1); break;
        default:
          if (key === '+' || key === '=') {
            e.preventDefault(); sendZoom((localPTZRef.current?.zoom ?? 50) + 5); setTransientFlag('Zoom in', 'Equal');
          } else if (key === '-' || key === '_') {
            e.preventDefault(); sendZoom((localPTZRef.current?.zoom ?? 50) - 5); setTransientFlag('Zoom out', 'Minus');
          }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sendMove, sendZoom, goHome, cycleCamera, handlePresetClick, setTransientFlag]);

  // ── Unmount cleanup: timers, fleet socket ──
  useEffect(() => () => {
    [movingTimerRef, feedbackTimerRef, highlightTimerRef, reticleTimerRef, moveTimerRef].forEach((ref) => {
      if (ref.current) { clearTimeout(ref.current); ref.current = null; }
    });
    try { productionSocket.disconnect(); } catch (_) {}
  }, []);

  const dpadKey = (...codes) => (codes.includes(activeKeyHighlight) ? 'is-key' : '');
  const zoomScale = clamp(1 + (localPTZ.zoom - 50) / 100, 0.6, 1.6);
  const digitalTransform = digitalPTZ ? {
    transform: `translate(${(localPTZ.pan / 180) * 9}%, ${(-localPTZ.tilt / 90) * 9}%) scale(${1 + (localPTZ.zoom / 100) * 0.45})`,
  } : undefined;
  const showFallback = !effectiveLive;
  const emptyFleet = cameras.length === 0;
  const activeIndex = cameras.findIndex((c) => c.id === activeCam);
  const tallyLabel = tally === 'pgm' ? 'PGM · ON AIR' : tally === 'pvw' ? 'PVW · NEXT' : 'OFF AIR';
  const fpsReadout = telemetry.fps ? `${Math.round(telemetry.fps)} fps` : (effectiveLive ? 'Live' : 'Standby');
  const camIndexLabel = activeIndex >= 0 && cameras.length > 0
    ? `${String(activeIndex + 1).padStart(2, '0')} / ${String(cameras.length).padStart(2, '0')}`
    : '-- / --';

  return (
    <div className="ptzc-page">
      <PageHeader
        icon={Focus}
        title="PTZ"
        accent="control"
        description="Robotics desk for pan, tilt, zoom and focus - live camera transport, tally, presets and phone-camera remotes on one bench."
        meta={
          <>
            <StatusBadge tone={cam ? (cam.online ? 'on' : 'neutral') : 'neutral'} pulse={Boolean(cam?.online)}>
              {cam ? `${cam.online ? 'Online' : 'Offline'} · ${cam.name}` : 'No camera selected'}
            </StatusBadge>
            <StatusBadge tone={tally === 'pgm' ? 'live' : tally === 'pvw' ? 'on' : 'neutral'} pulse={tally === 'pgm'} dot={tally !== 'off'}>
              {tallyLabel}
            </StatusBadge>
            <StatusBadge tone="neutral" dot={false}>{onlineCount} of {cameras.length} reachable</StatusBadge>
            {cam && <StatusBadge tone="accent" dot={false}>{presets.length} {presets.length === 1 ? 'preset' : 'presets'}</StatusBadge>}
          </>
        }
        actions={
          <>
            <button type="button" className="pp-cta pp-cta-ghost" onClick={refreshCameras} disabled={refreshing}>
              {refreshing ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
              {refreshing ? 'Syncing...' : 'Refresh fleet'}
            </button>
            <button type="button" className="pp-cta" onClick={openAddCamera}>
              <Plus size={16} /> Add camera
            </button>
          </>
        }
      />

      {/* Fleet strip */}
      <section className="ptzc-fleet pp-panel" aria-label="PTZ camera fleet">
        <div className="ptzc-fleet-left">
          <span className="ptzc-brand"><Focus size={13} /> PTZ DESK</span>
          <div className="ptzc-chips">
            {cameras.map((c) => {
              const isActive = c.id === activeCam;
              const testing = connectionStatus[c.id] === 'testing';
              return (
                <div key={c.id} className={`ptzc-chip ${isActive ? 'is-active' : ''}`}>
                  <button
                    type="button"
                    className="ptzc-chip-pick"
                    onClick={() => selectCamera(c.id)}
                    aria-pressed={isActive}
                    title={`${c.name} · ${c.isPhone ? 'Phone camera' : `${c.ip || 'IP'}:${c.port || 80} · ${c.protocol || 'IP'}`}`}
                  >
                    <span className={`ptzc-chip-dot ${testing ? 'is-testing' : c.online ? 'is-on' : ''}`} />
                    <span className="ptzc-chip-name">{c.name}</span>
                    <span className="ptzc-chip-kind">{c.isPhone ? 'PHONE' : (c.protocol || 'IP')}</span>
                  </button>
                  {!c.isPhone && (
                    <button
                      type="button"
                      className="ptzc-chip-del"
                      onClick={() => setConfirmCamera(c)}
                      aria-label={`Remove ${c.name}`}
                      title="Remove camera"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              );
            })}
            {emptyFleet && <span className="ptzc-chip-none">No cameras registered yet</span>}
          </div>
        </div>
        <div className="ptzc-fleet-right">
          <span className="ptzc-fleet-count mono">{onlineCount}/{cameras.length} online</span>
        </div>
      </section>

      {emptyFleet ? (
        <Reveal className="ptzc-empty pp-panel" y={8}>
          <span className="ptzc-empty-icon"><Camera size={22} /></span>
          <div>
            <span className="pp-eyebrow">Fleet empty</span>
            <h2>Add your first PTZ camera</h2>
            <p>Register an IP robotics head with its control address, or open the camera link on a phone to bring in a live WebRTC feed.</p>
          </div>
          <div className="ptzc-empty-actions">
            <button type="button" className="pp-cta" onClick={openAddCamera}><Plus size={15} /> Add IP camera</button>
            <a className="pp-cta pp-cta-ghost" href="/camera" target="_blank" rel="noreferrer"><Smartphone size={15} /> Open camera link</a>
          </div>
        </Reveal>
      ) : (
        <div className="ptzc-grid">
          <div className="ptzc-main">
            {/* Live monitor */}
            <Reveal className="ptzc-monitor pp-panel" y={10}>
              <div className="ptzc-mon-head">
                <div className="ptzc-sec-title">
                  <span className="ptzc-sec-icon"><MonitorPlay size={15} /></span>
                  <div>
                    <span className="pp-eyebrow">Optics monitor</span>
                    <h2>Live transport</h2>
                  </div>
                </div>
                <div className="ptzc-mon-tools">
                  <Segmented
                    ariaLabel="Video source"
                    options={SOURCE_OPTIONS.map(({ id, label }) => ({ value: id, label }))}
                    value={videoSource}
                    onChange={(v) => setVideoSource(v)}
                    size="sm"
                  />
                  <div className="ptzc-cycle">
                    <button
                      type="button"
                      className="pp-icon-btn ptzc-mini-icon"
                      onClick={() => cycleCamera(-1)}
                      disabled={cameras.length < 2}
                      aria-label="Previous camera"
                      title="Previous camera ( [ )"
                    ><ChevronLeft size={15} /></button>
                    <span className="ptzc-cycle-label mono">{camIndexLabel}</span>
                    <button
                      type="button"
                      className="pp-icon-btn ptzc-mini-icon"
                      onClick={() => cycleCamera(1)}
                      disabled={cameras.length < 2}
                      aria-label="Next camera"
                      title="Next camera ( ] )"
                    ><ChevronRight size={15} /></button>
                  </div>
                </div>
              </div>

              <div ref={videoContainerRef} className="ptzc-stage">
                <div
                  ref={viewportRef}
                  className={`ptzc-viewport fit-${videoFit} ${tally === 'pgm' ? 'is-pgm' : tally === 'pvw' ? 'is-pvw' : ''}`}
                  onClick={handleVideoClick}
                >
                  <div className="ptzc-media" style={digitalTransform}>
                    {!directMode && (
                      <video ref={videoRef} className="ptzc-video" playsInline autoPlay muted={isMuted} />
                    )}
                    {directMode && !directError && (
                      <img
                        key={`${directUrl}-${feedRetry}`}
                        className="ptzc-video ptzc-direct-img"
                        src={directUrl}
                        alt={`Direct stream from ${cam?.name || 'camera'}`}
                        onLoad={() => { setDirectLive(true); setDirectError(false); setConnectingMsg(''); }}
                        onError={() => {
                          setDirectLive(false);
                          setDirectError(true);
                          setConnectingMsg('Direct HTTP stream unavailable. Check the URL, gateway or MJPEG support.');
                        }}
                      />
                    )}
                  </div>

                  {effectiveLive && showSafeAreas && (
                    <div className="ptzc-safe" aria-hidden="true">
                      <span className="ptzc-safe-90" />
                      <span className="ptzc-safe-80" />
                      <em>90% action · 80% title</em>
                    </div>
                  )}
                  {effectiveLive && showGrid && (
                    <div className="ptzc-gridlines" aria-hidden="true"><i /><i /><i /><i /></div>
                  )}
                  {effectiveLive && showHorizon && (
                    <div className="ptzc-horizon" aria-hidden="true"><i /><span /><i /></div>
                  )}
                  {effectiveLive && showCrosshair && (
                    <div className="ptzc-cross" aria-hidden="true"><i /><i /><b /></div>
                  )}
                  {targetReticle && (
                    <div className="ptzc-reticle" style={{ left: targetReticle.x, top: targetReticle.y }} aria-hidden="true">
                      <Target size={18} />
                    </div>
                  )}

                  <div className="ptzc-hud">
                    <span className={`ptzc-tally ${tally === 'pgm' ? 'is-pgm' : tally === 'pvw' ? 'is-pvw' : ''}`}>
                      <i />{tallyLabel}
                    </span>
                    <span className="ptzc-proto">{protocolBadge}</span>
                    <span className="ptzc-hud-right">
                      {shortcutFeedback && <span className="ptzc-flash">{shortcutFeedback}</span>}
                      <span className={`ptzc-live-chip ${effectiveLive ? 'is-live' : ''}`}>
                        <i />{effectiveLive ? 'LIVE' : (directError ? 'NO SIGNAL' : 'STANDBY')}
                      </span>
                    </span>
                  </div>

                  {!effectiveLive && (
                    <div className="ptzc-fallback">
                      <span className="ptzc-fallback-icon">
                        {videoSource === 'webcam' ? <Webcam size={22} /> : directError ? <VideoOff size={22} /> : <Camera size={22} />}
                      </span>
                      <strong>
                        {videoSource === 'pgm' ? 'Waiting for program master'
                          : directError ? 'Direct stream unreachable'
                            : cam ? (cam.isPhone ? 'Waiting for camera feed' : 'Awaiting live transport')
                              : 'No camera selected'}
                      </strong>
                      <p>{connectingMsg || 'Select a source or add a camera to get started.'}</p>
                      {directMode && (
                        <button
                          type="button"
                          className="pp-cta ptzc-cta-sm"
                          onClick={(e) => { e.stopPropagation(); setFeedRetry((n) => n + 1); }}
                        ><RefreshCw size={13} /> Retry direct stream</button>
                      )}
                      {!directMode && videoSource === 'camera' && cam && !cam.isPhone && !directUrl && (
                        <span className="ptzc-fallback-hint">
                          <PlugZap size={12} /> Add an HTTP / MJPEG stream URL to this camera for an in-browser preview.
                        </span>
                      )}
                      {cam?.isPhone && videoSource === 'camera' && (
                        <a
                          className="pp-cta ptzc-cta-sm"
                          href={`/camera?deviceId=${encodeURIComponent(cam.deviceId)}`}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                        ><ExternalLink size={13} /> Open camera link</a>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="ptzc-mon-bar">
                <div className="ptzc-ov-group" role="group" aria-label="Monitor overlays">
                  <button type="button" className={`ptzc-ov-btn ${showCrosshair ? 'is-on' : ''}`} aria-pressed={showCrosshair} onClick={() => setShowCrosshair((v) => !v)} title="Crosshair overlay">
                    <Crosshair size={13} /> Crosshair
                  </button>
                  <button type="button" className={`ptzc-ov-btn ${showGrid ? 'is-on' : ''}`} aria-pressed={showGrid} onClick={() => setShowGrid((v) => !v)} title="Rule-of-thirds grid">
                    <Grid3X3 size={13} /> Grid
                  </button>
                  <button type="button" className={`ptzc-ov-btn ${showSafeAreas ? 'is-on' : ''}`} aria-pressed={showSafeAreas} onClick={() => setShowSafeAreas((v) => !v)} title="Action and title safe areas">
                    <Frame size={13} /> Safe areas
                  </button>
                  <button type="button" className={`ptzc-ov-btn ${showHorizon ? 'is-on' : ''}`} aria-pressed={showHorizon} onClick={() => setShowHorizon((v) => !v)} title="Horizon level guide">
                    <Compass size={13} /> Horizon
                  </button>
                  <button type="button" className={`ptzc-ov-btn ${digitalPTZ ? 'is-on' : ''}`} aria-pressed={digitalPTZ} onClick={() => setDigitalPTZ((v) => !v)} title="Digital zoom and pan preview">
                    <ZoomIn size={13} /> Digital PTZ
                  </button>
                </div>
                <div className="ptzc-mon-actions">
                  <Segmented
                    ariaLabel="Video fit"
                    options={[{ value: 'contain', label: 'Fit' }, { value: 'cover', label: 'Fill' }]}
                    value={videoFit}
                    onChange={setVideoFit}
                    size="sm"
                  />
                  <button
                    type="button"
                    className={`pp-icon-btn ptzc-mini-icon ${!isMuted ? 'is-active' : ''}`}
                    onClick={toggleMute}
                    aria-label={isMuted ? 'Unmute monitor audio' : 'Mute monitor audio'}
                    title={isMuted ? 'Unmute audio' : 'Mute audio'}
                  >{isMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}</button>
                  <button type="button" className="pp-icon-btn ptzc-mini-icon" onClick={takeSnapshot} aria-label="Save snapshot" title="Save PNG snapshot">
                    <Camera size={15} />
                  </button>
                  <button type="button" className="pp-icon-btn ptzc-mini-icon" onClick={() => setFeedRetry((n) => n + 1)} aria-label="Reconnect video" title="Reconnect video">
                    <RefreshCw size={15} />
                  </button>
                  <button type="button" className="pp-icon-btn ptzc-mini-icon" onClick={toggleFullscreen} aria-label="Fullscreen monitor" title="Fullscreen">
                    <Maximize2 size={15} />
                  </button>
                </div>
              </div>
            </Reveal>

            {/* Robotics deck */}
            <Reveal className="ptzc-deck pp-panel" y={10}>
              <div className="ptzc-deck-head">
                <div className="ptzc-sec-title">
                  <span className="ptzc-sec-icon"><SlidersHorizontal size={15} /></span>
                  <div>
                    <span className="pp-eyebrow">Robotics</span>
                    <h2>Pan · tilt · zoom · focus</h2>
                  </div>
                </div>
                <div className="ptzc-deck-tools">
                  <span className="ptzc-speed-label mono">Speed</span>
                  <Segmented
                    ariaLabel="Motion speed"
                    options={SPEED_PRESETS.map((s) => ({ value: s.value, label: s.label }))}
                    value={speed}
                    onChange={setSpeed}
                    size="sm"
                  />
                  <button
                    type="button"
                    className={`ptzc-af-btn ${autoFocus ? 'is-on' : ''}`}
                    onClick={toggleAutoFocus}
                    aria-pressed={autoFocus}
                    title="Toggle auto focus"
                  ><Aperture size={13} /> AF {autoFocus ? 'on' : 'manual'}</button>
                  <button type="button" className="pp-cta pp-cta-ghost ptzc-cta-sm" onClick={onePushAf} disabled={!cam}>
                    <Target size={13} /> One-push AF
                  </button>
                  <button type="button" className="pp-cta pp-cta-ghost ptzc-cta-sm" onClick={goHome} disabled={!cam}>
                    <House size={13} /> Home
                  </button>
                </div>
              </div>

              <div className="ptzc-deck-grid">
                {/* Joystick */}
                <div className="ptzc-pad-card">
                  <div className="ptzc-pad-head">
                    <span className="pp-eyebrow">Joystick</span>
                    <span className={`ptzc-move-dot ${joystickActive || isMoving ? 'is-moving' : ''}`}>{isMoving ? 'Moving' : 'Idle'}</span>
                  </div>
                  <div
                    ref={joystickAreaRef}
                    className={`ptzc-joy ${joystickActive ? 'is-active' : ''} ${!cam ? 'is-disabled' : ''}`}
                    role="application"
                    aria-label="Pan and tilt joystick - drag to move the camera"
                    onPointerDown={cam ? startJoystick : undefined}
                    onPointerMove={cam ? moveJoystick : undefined}
                    onPointerUp={endJoystick}
                    onPointerCancel={endJoystick}
                    onLostPointerCapture={endJoystick}
                  >
                    <span className="ptzc-joy-axis ptzc-joy-axis-x" aria-hidden="true" />
                    <span className="ptzc-joy-axis ptzc-joy-axis-y" aria-hidden="true" />
                    <span className="ptzc-joy-ring" aria-hidden="true" />
                    <span
                      className="ptzc-joy-knob"
                      style={{ transform: `translate(calc(-50% + ${joystickPos.x * 42}px), calc(-50% + ${joystickPos.y * 42}px))` }}
                      aria-hidden="true"
                    ><Focus size={15} /></span>
                  </div>
                  <div className="ptzc-joy-foot mono">
                    <span>PAN {fmtSigned(localPTZ.pan)}</span>
                    <span>TILT {fmtSigned(localPTZ.tilt)}</span>
                  </div>
                </div>

                {/* D-pad + micro steppers */}
                <div className="ptzc-pad-card">
                  <div className="ptzc-pad-head">
                    <span className="pp-eyebrow">Directional pad</span>
                    <span className="ptzc-pad-hint mono">8-way · 1° micro</span>
                  </div>
                  <div className="ptzc-dpad-grid">
                    <button type="button" className={`ptzc-dpad-btn is-diag ${dpadKey('ArrowUp', 'KeyW')}`} onClick={() => nudge(-0.5, 0.5)} aria-label="Pan left and tilt up" title="Up-left">
                      <ArrowUpLeft size={13} />
                    </button>
                    <button type="button" className={`ptzc-dpad-btn ${dpadKey('ArrowUp', 'KeyW')}`} onClick={() => nudge(0, 1)} aria-label="Tilt up" title="Tilt up (W / ↑)">
                      <ChevronUp size={17} />
                    </button>
                    <button type="button" className={`ptzc-dpad-btn is-diag ${dpadKey('ArrowUp', 'KeyW')}`} onClick={() => nudge(0.5, 0.5)} aria-label="Pan right and tilt up" title="Up-right">
                      <ArrowUpRight size={13} />
                    </button>
                    <button type="button" className={`ptzc-dpad-btn ${dpadKey('ArrowLeft', 'KeyA')}`} onClick={() => nudge(-1, 0)} aria-label="Pan left" title="Pan left (A / ←)">
                      <ChevronLeft size={17} />
                    </button>
                    <button type="button" className="ptzc-dpad-home" onClick={goHome} aria-label="Home position" title="Home position (H)">
                      <House size={15} />
                    </button>
                    <button type="button" className={`ptzc-dpad-btn ${dpadKey('ArrowRight', 'KeyD')}`} onClick={() => nudge(1, 0)} aria-label="Pan right" title="Pan right (D / →)">
                      <ChevronRight size={17} />
                    </button>
                    <button type="button" className={`ptzc-dpad-btn is-diag ${dpadKey('ArrowDown', 'KeyS')}`} onClick={() => nudge(-0.5, -0.5)} aria-label="Pan left and tilt down" title="Down-left">
                      <ArrowDownLeft size={13} />
                    </button>
                    <button type="button" className={`ptzc-dpad-btn ${dpadKey('ArrowDown', 'KeyS')}`} onClick={() => nudge(0, -1)} aria-label="Tilt down" title="Tilt down (S / ↓)">
                      <ChevronDown size={17} />
                    </button>
                    <button type="button" className={`ptzc-dpad-btn is-diag ${dpadKey('ArrowDown', 'KeyS')}`} onClick={() => nudge(0.5, -0.5)} aria-label="Pan right and tilt down" title="Down-right">
                      <ArrowDownRight size={13} />
                    </button>
                  </div>
                  <div className="ptzc-micro" role="group" aria-label="One degree micro steppers">
                    <button type="button" className="ptzc-micro-btn" onClick={() => microStep(-1, 0)} title="Micro step pan left 1°" aria-label="Micro step pan left one degree">
                      <ChevronLeft size={12} /><span>1°</span>
                    </button>
                    <button type="button" className="ptzc-micro-btn" onClick={() => microStep(1, 0)} title="Micro step pan right 1°" aria-label="Micro step pan right one degree">
                      <span>1°</span><ChevronRight size={12} />
                    </button>
                    <button type="button" className="ptzc-micro-btn" onClick={() => microStep(0, 1)} title="Micro step tilt up 1°" aria-label="Micro step tilt up one degree">
                      <ChevronUp size={12} /><span>1°</span>
                    </button>
                    <button type="button" className="ptzc-micro-btn" onClick={() => microStep(0, -1)} title="Micro step tilt down 1°" aria-label="Micro step tilt down one degree">
                      <ChevronDown size={12} /><span>1°</span>
                    </button>
                  </div>
                </div>

                {/* Zoom + focus capsules */}
                <div className="ptzc-pad-card ptzc-optics">
                  <div className="ptzc-pad-head">
                    <span className="pp-eyebrow">Optics</span>
                    <span className="ptzc-pad-hint mono">{autoFocus ? 'AF tracking' : 'Manual focus'}</span>
                  </div>
                  <CapsuleSlider
                    label="Zoom"
                    icon={ZoomIn}
                    value={localPTZ.zoom}
                    min={0}
                    max={100}
                    step={1}
                    displayValue={`${Math.round(localPTZ.zoom)}%`}
                    onChange={sendZoom}
                    onNudge={(d) => sendZoom((localPTZRef.current?.zoom ?? 50) + d)}
                    onReset={() => sendZoom(50)}
                    disabled={!cam}
                  />
                  <CapsuleSlider
                    label="Focus"
                    icon={Focus}
                    value={localPTZ.focus}
                    min={0}
                    max={100}
                    step={1}
                    displayValue={`${Math.round(localPTZ.focus)}%`}
                    onChange={sendFocus}
                    onNudge={(d) => sendFocus((localPTZRef.current?.focus ?? 50) + d)}
                    onReset={() => sendFocus(50)}
                    disabled={!cam}
                  />
                  <div className="ptzc-optics-foot">
                    <span className="mono"><ZoomOut size={12} /> wide</span>
                    <span className="ptzc-optics-bar" aria-hidden="true"><i style={{ width: `${clamp(localPTZ.zoom, 0, 100)}%` }} /></span>
                    <span className="mono">tele <ZoomIn size={12} /></span>
                  </div>
                  <div className="ptzc-optics-keys">
                    <span><Kbd>+</Kbd> in</span>
                    <span><Kbd>−</Kbd> out</span>
                    <span><Kbd>Q</Kbd> / <Kbd>E</Kbd> rack</span>
                  </div>
                </div>
              </div>

              <div className="ptzc-deck-foot">
                <div className="ptzc-readouts">
                  <span className="ptzc-readout"><em>PAN</em><b className="mono">{fmtSigned(localPTZ.pan)}</b></span>
                  <span className="ptzc-readout"><em>TILT</em><b className="mono">{fmtSigned(localPTZ.tilt)}</b></span>
                  <span className="ptzc-readout"><em>ZOOM</em><b className="mono">{Math.round(localPTZ.zoom)}%</b></span>
                  <span className="ptzc-readout"><em>FOCUS</em><b className="mono">{Math.round(localPTZ.focus)}%</b></span>
                </div>
                <span className="ptzc-lastaction"><Activity size={12} /> {lastAction || 'Desk ready'}</span>
              </div>
            </Reveal>

            {/* Shot matrix */}
            <Reveal className="ptzc-presets pp-panel" y={10}>
              <div className="ptzc-sec-head">
                <div className="ptzc-sec-title">
                  <span className="ptzc-sec-icon"><Save size={15} /></span>
                  <div>
                    <span className="pp-eyebrow">Framing library</span>
                    <h2>Shot matrix</h2>
                  </div>
                </div>
                <div className="ptzc-preset-tools">
                  <button
                    type="button"
                    className={`ptzc-arm-btn ${storeModeActive ? 'is-on' : ''}`}
                    aria-pressed={storeModeActive}
                    onClick={toggleStoreMode}
                    disabled={!cam}
                    title="Arm store mode, then pick a slot to overwrite with the current framing"
                  ><Save size={13} /> {storeModeActive ? 'Store armed' : 'Store mode'}</button>
                  <button type="button" className="pp-cta ptzc-cta-sm" onClick={openNewPreset} disabled={!cam}>
                    <Plus size={13} /> Save current shot
                  </button>
                </div>
              </div>
              {storeModeActive && (
                <div className="ptzc-arm-note">
                  <Info size={13} />
                  <span>Store mode armed - pick a slot to capture the current pan, tilt, zoom and focus.</span>
                  <button type="button" onClick={toggleStoreMode}>Disarm</button>
                </div>
              )}
              <div className="ptzc-preset-grid">
                {Array.from({ length: Math.max(9, presets.length) }, (_, i) => {
                  const preset = presets[i] || null;
                  return (
                    <div
                      key={preset?.id || `slot-${i}`}
                      className={`ptzc-preset ${preset ? '' : 'is-empty'} ${storeModeActive ? 'is-arming' : ''}`}
                    >
                      <button
                        type="button"
                        className="ptzc-preset-main"
                        onClick={() => handlePresetClick(preset, i)}
                        disabled={!cam || (!preset && !storeModeActive)}
                        aria-label={preset
                          ? (storeModeActive ? `Overwrite slot ${i + 1} with current framing` : `Recall ${preset.name}`)
                          : `Store current framing in slot ${i + 1}`}
                      >
                        <span className="ptzc-preset-top">
                          <span className="ptzc-preset-slot mono">{String(i + 1).padStart(2, '0')}</span>
                          <span className="ptzc-preset-tag mono">
                            {preset ? (storeModeActive ? 'OVERWRITE' : 'RECALL') : (storeModeActive ? 'STORE' : 'EMPTY')}
                          </span>
                        </span>
                        <span className="ptzc-preset-name">{preset ? preset.name : 'Empty slot'}</span>
                        <span className="ptzc-preset-meta mono">
                          {preset
                            ? `P ${fmtDeg(preset.pan)} · T ${fmtDeg(preset.tilt)} · Z ${Math.round(preset.zoom ?? 50)}`
                            : (storeModeActive ? 'Click to store current framing' : 'Arm store mode to fill')}
                        </span>
                      </button>
                      {preset && (
                        <button
                          type="button"
                          className="ptzc-preset-del"
                          onClick={() => setConfirmPreset(preset)}
                          aria-label={`Delete preset ${preset.name}`}
                          title="Delete preset"
                        ><Trash2 size={12} /></button>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="pp-hint ptzc-preset-hint">
                {storeModeActive
                  ? 'Pick any slot - the current pan, tilt, zoom and focus are written to it.'
                  : 'Click a tile to cue the remembered framing. Keys 1–9 recall the first nine slots.'}
              </p>
            </Reveal>
          </div>

          <aside className="ptzc-side">
            {/* Camera inspector */}
            <Reveal className="ptzc-side-card pp-panel ptzc-inspector" y={10}>
              <div className="ptzc-card-head">
                <div className="ptzc-sec-title">
                  <span className="ptzc-sec-icon"><Camera size={15} /></span>
                  <div>
                    <span className="pp-eyebrow">Inspector</span>
                    <h2>{cam ? cam.name : 'No camera selected'}</h2>
                  </div>
                </div>
                {cam && (
                  <StatusBadge tone={cam.online ? 'on' : 'neutral'} pulse={cam.online}>
                    {cam.online ? 'Online' : 'Offline'}
                  </StatusBadge>
                )}
              </div>

              {cam ? (
                <>
                  <dl className="ptzc-facts">
                    <div>
                      <dt>Model</dt>
                      <dd>{cam.model || (cam.isPhone ? 'Phone / Studio Camera' : 'IP PTZ Camera')}</dd>
                    </div>
                    <div>
                      <dt>Transport</dt>
                      <dd className="mono">
                        {cam.isPhone ? 'WebRTC · phone link' : directMode ? 'HTTP · direct image' : `${cam.protocol || 'VISCA'} · WebRTC`}
                      </dd>
                    </div>
                    {!cam.isPhone && (
                      <div>
                        <dt>Address</dt>
                        <dd className="mono">{cam.ip}:{cam.port}</dd>
                      </div>
                    )}
                    {cam.isPhone && (
                      <div>
                        <dt>Device</dt>
                        <dd className="mono">{cam.deviceId ? `${String(cam.deviceId).slice(0, 8)}…` : '—'}</dd>
                      </div>
                    )}
                    <div>
                      <dt>Tally</dt>
                      <dd>
                        <span className={`ptzc-mini-tally ${tally === 'pgm' ? 'is-pgm' : tally === 'pvw' ? 'is-pvw' : ''}`}>{tallyLabel}</span>
                      </dd>
                    </div>
                  </dl>

                  <div className="ptzc-card-actions">
                    <button
                      type="button"
                      className="pp-cta pp-cta-ghost ptzc-cta-sm"
                      onClick={() => testConnection(cam.id)}
                      disabled={connectionStatus[cam.id] === 'testing'}
                    >
                      {connectionStatus[cam.id] === 'testing'
                        ? <Loader2 size={13} className="spin" />
                        : <PlugZap size={13} />}
                      {connectionStatus[cam.id] === 'testing' ? 'Testing...' : 'Test link'}
                    </button>
                    {cam.isPhone && (
                      <a
                        className="pp-cta pp-cta-ghost ptzc-cta-sm"
                        href={`/camera?deviceId=${encodeURIComponent(cam.deviceId)}`}
                        target="_blank"
                        rel="noreferrer"
                      ><ExternalLink size={13} /> Camera link</a>
                    )}
                    {!cam.isPhone && (
                      <button type="button" className="pp-cta pp-cta-danger ptzc-cta-sm" onClick={() => setConfirmCamera(cam)}>
                        <Trash2 size={13} /> Remove
                      </button>
                    )}
                  </div>

                  {directUrl && (
                    <p className="ptzc-url mono"><Wifi size={12} /><span>{directUrl}</span></p>
                  )}

                  <div className="ptzc-telemetry">
                    <span className="pp-eyebrow">Live telemetry</span>
                    <div className="ptzc-tel-grid">
                      <div><em>Resolution</em><b className="mono">{telemetry.resolution || '—'}</b></div>
                      <div><em>Frame rate</em><b className="mono">{fpsReadout}</b></div>
                      <div><em>Bitrate</em><b className="mono">{telemetry.bitrate ? `${telemetry.bitrate} kbps` : '—'}</b></div>
                      <div><em>Signal</em><b className="mono">{telemetry.signal >= 0 ? `${telemetry.signal}%` : '—'}</b></div>
                      <div><em>Battery</em><b className="mono">{telemetry.battery >= 0 ? `${telemetry.battery}%` : '—'}</b></div>
                      <div><em>Feed</em><b className="mono">{effectiveLive ? 'Streaming' : 'Waiting'}</b></div>
                    </div>
                  </div>

                  {cam.isPhone && (
                    <div className="ptzc-phone">
                      <span className="pp-eyebrow">Phone remote</span>
                      <div className="ptzc-phone-grid">
                        <button type="button" className="ptzc-phone-btn" onClick={() => sendPhoneCmd('flip')}>
                          <SwitchCamera size={14} /> Flip lens
                        </button>
                        <button type="button" className="ptzc-phone-btn" onClick={() => sendPhoneCmd('torch')}>
                          <Flashlight size={14} /> Torch
                        </button>
                        <button type="button" className="ptzc-phone-btn" onClick={() => sendPhoneCmd('mute')}>
                          <Mic size={14} /> Mic toggle
                        </button>
                      </div>
                      <p className="pp-hint">Commands travel over the phone camera&apos;s live device socket.</p>
                    </div>
                  )}

                  <div className="ptzc-vu">
                    <div className="ptzc-vu-head">
                      <span className="pp-eyebrow">Monitor audio</span>
                      <span className={`mono ${isMuted ? '' : 'is-live'}`}>{isMuted ? 'MUTED' : 'LIVE'}</span>
                    </div>
                    <div className="ptzc-vu-row">
                      <span className="mono">L</span>
                      <span className="ptzc-vu-track"><i style={{ width: `${vuLevel.left}%` }} /></span>
                    </div>
                    <div className="ptzc-vu-row">
                      <span className="mono">R</span>
                      <span className="ptzc-vu-track"><i style={{ width: `${vuLevel.right}%` }} /></span>
                    </div>
                  </div>
                </>
              ) : (
                <p className="ptzc-side-empty">Select a camera from the fleet strip or add an IP camera to inspect its telemetry and link status.</p>
              )}
            </Reveal>

            {/* Keyboard shortcuts */}
            <Reveal className="ptzc-side-card pp-panel ptzc-shortcuts" y={12}>
              <div className="ptzc-card-head">
                <div className="ptzc-sec-title">
                  <span className="ptzc-sec-icon"><Keyboard size={15} /></span>
                  <div>
                    <span className="pp-eyebrow">Keyboard</span>
                    <h2>Shortcut guide</h2>
                  </div>
                </div>
              </div>
              <ul className="ptzc-short-list">
                {SHORTCUTS.map((row) => (
                  <li key={row.label}>
                    <span>{row.label}</span>
                    <span className="ptzc-keys">
                      {row.keys.map((k) => <Kbd key={k}>{k}</Kbd>)}
                    </span>
                  </li>
                ))}
                <li>
                  <span>Set target vector</span>
                  <span className="ptzc-keys"><span className="ptzc-key-note">Click the live monitor</span></span>
                </li>
              </ul>
              <p className="pp-hint">Shortcuts pause while typing in a field or when a dialog is open.</p>
            </Reveal>
          </aside>
        </div>
      )}

      {/* Add camera modal */}
      <Modal
        open={addOpen}
        onClose={closeAddCamera}
        eyebrow="PTZ fleet"
        title="Add IP camera"
        footer={
          <>
            <button type="button" className="pp-cta pp-cta-ghost" onClick={closeAddCamera} disabled={adding}>Cancel</button>
            <button type="button" className="pp-cta" onClick={addCamera} disabled={adding}>
              {adding ? <Loader2 size={14} className="spin" /> : <Plus size={15} />}
              {adding ? 'Adding...' : 'Add camera'}
            </button>
          </>
        }
      >
        <div className="ptzc-form">
          {addError && <div className="ptzc-form-error" role="alert"><Info size={13} /><span>{addError}</span></div>}
          <div className="ptzc-form-grid">
            <div className="pp-field">
              <label htmlFor="ptzc-add-name">Camera name</label>
              <input
                id="ptzc-add-name"
                className="pp-input"
                value={addForm.name}
                onChange={(e) => { setAddForm({ ...addForm, name: e.target.value }); if (addError) setAddError(''); }}
                placeholder="Main stage PTZ"
                autoFocus
              />
            </div>
            <div className="pp-field">
              <label htmlFor="ptzc-add-model">Model <span className="ptzc-optional">optional</span></label>
              <input
                id="ptzc-add-model"
                className="pp-input"
                value={addForm.model}
                onChange={(e) => setAddForm({ ...addForm, model: e.target.value })}
                placeholder="PTZ Optics 30x"
              />
            </div>
          </div>
          <div className="ptzc-form-grid ptzc-form-grid-addr">
            <div className="pp-field">
              <label htmlFor="ptzc-add-ip">IP address</label>
              <input
                id="ptzc-add-ip"
                className="pp-input mono"
                value={addForm.ip}
                onChange={(e) => { setAddForm({ ...addForm, ip: e.target.value }); if (addError) setAddError(''); }}
                placeholder="192.168.1.120"
                inputMode="decimal"
              />
            </div>
            <div className="pp-field">
              <label htmlFor="ptzc-add-port">Port</label>
              <input
                id="ptzc-add-port"
                className="pp-input mono"
                value={addForm.port}
                onChange={(e) => { setAddForm({ ...addForm, port: e.target.value }); if (addError) setAddError(''); }}
                placeholder="80"
                inputMode="numeric"
              />
            </div>
            <div className="pp-field">
              <label htmlFor="ptzc-add-protocol">Protocol</label>
              <select
                id="ptzc-add-protocol"
                className="pp-select"
                value={addForm.protocol}
                onChange={(e) => setAddForm({ ...addForm, protocol: e.target.value })}
              >
                {PROTOCOLS.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
          </div>
          <div className="pp-field">
            <label htmlFor="ptzc-add-stream">HTTP stream URL <span className="ptzc-optional">optional</span></label>
            <div className="pp-input-icon">
              <Wifi size={14} />
              <input
                id="ptzc-add-stream"
                className="pp-input mono"
                value={addForm.streamUrl}
                onChange={(e) => setAddForm({ ...addForm, streamUrl: e.target.value })}
                placeholder="http://192.168.1.120/mjpeg"
                onKeyDown={(e) => { if (e.key === 'Enter' && !adding) addCamera(); }}
              />
            </div>
            <span className="pp-hint">HTTP or HTTPS MJPEG / JPEG preview URL. RTSP and HLS feeds need a gateway before they can be shown in the browser.</span>
          </div>
          <div className="ptzc-form-note">
            <PlugZap size={13} />
            <span>Adds the camera to the PTZ desk with its control address. Use <strong>Test link</strong> afterwards to probe reachability.</span>
          </div>
        </div>
      </Modal>

      {/* Save / store preset modal */}
      <Modal
        open={Boolean(presetModal)}
        onClose={() => { if (!savingPreset) setPresetModal(null); }}
        eyebrow={presetModal?.mode === 'store' ? 'Overwrite slot' : 'New preset'}
        title={presetModal?.mode === 'store'
          ? `Store framing in slot ${Number(presetModal?.index || 0) + 1}`
          : 'Save current shot'}
        size="sm"
        footer={
          <>
            <button type="button" className="pp-cta pp-cta-ghost" onClick={() => setPresetModal(null)} disabled={savingPreset}>Cancel</button>
            <button
              type="button"
              className="pp-cta"
              onClick={savePresetFromModal}
              disabled={savingPreset || !String(presetModal?.name || '').trim()}
            >
              {savingPreset ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
              {savingPreset ? 'Saving...' : (presetModal?.mode === 'store' ? 'Store in slot' : 'Save preset')}
            </button>
          </>
        }
      >
        <div className="ptzc-form">
          {presetModal?.error && <div className="ptzc-form-error" role="alert"><Info size={13} /><span>{presetModal.error}</span></div>}
          <div className="pp-field">
            <label htmlFor="ptzc-preset-name">Preset name</label>
            <input
              id="ptzc-preset-name"
              className="pp-input"
              value={presetModal?.name || ''}
              onChange={(e) => setPresetModal((p) => (p ? { ...p, name: e.target.value, error: '' } : p))}
              onKeyDown={(e) => { if (e.key === 'Enter' && !savingPreset) savePresetFromModal(); }}
              placeholder="Podium close-up"
              maxLength={60}
              autoFocus
            />
          </div>
          <div className="ptzc-snap">
            <span className="pp-eyebrow">Framing to capture</span>
            <div className="ptzc-snap-grid">
              <div><em>Pan</em><b className="mono">{fmtSigned(localPTZ.pan)}</b></div>
              <div><em>Tilt</em><b className="mono">{fmtSigned(localPTZ.tilt)}</b></div>
              <div><em>Zoom</em><b className="mono">{Math.round(localPTZ.zoom)}%</b></div>
              <div><em>Focus</em><b className="mono">{Math.round(localPTZ.focus)}%</b></div>
            </div>
          </div>
          {presetModal?.mode === 'store' && (
            <p className="pp-hint">This slot currently holds another framing; storing replaces it with the capture above.</p>
          )}
        </div>
      </Modal>

      {/* Delete preset confirmation */}
      <Modal
        open={Boolean(confirmPreset)}
        onClose={() => { if (!deletingPreset) setConfirmPreset(null); }}
        eyebrow="Shot matrix"
        title="Delete this preset?"
        size="sm"
        footer={
          <>
            <button type="button" className="pp-cta pp-cta-ghost" onClick={() => setConfirmPreset(null)} disabled={deletingPreset}>Cancel</button>
            <button type="button" className="pp-cta pp-cta-danger" onClick={deleteConfirmedPreset} disabled={deletingPreset}>
              {deletingPreset ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
              {deletingPreset ? 'Deleting...' : 'Delete preset'}
            </button>
          </>
        }
      >
        <p className="ptzc-confirm">
          <strong>{confirmPreset?.name}</strong> will be removed from <strong>{cam?.name || 'this camera'}</strong>.
          The framing it remembers is cleared; the camera stays where it is now.
        </p>
      </Modal>

      {/* Remove camera confirmation */}
      <Modal
        open={Boolean(confirmCamera)}
        onClose={() => { if (!removingCamera) setConfirmCamera(null); }}
        eyebrow="PTZ fleet"
        title="Remove this camera?"
        size="sm"
        footer={
          <>
            <button type="button" className="pp-cta pp-cta-ghost" onClick={() => setConfirmCamera(null)} disabled={removingCamera}>Cancel</button>
            <button type="button" className="pp-cta pp-cta-danger" onClick={removeConfirmedCamera} disabled={removingCamera}>
              {removingCamera ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
              {removingCamera ? 'Removing...' : 'Remove camera'}
            </button>
          </>
        }
      >
        <p className="ptzc-confirm">
          <strong>{confirmCamera?.name}</strong> at <code className="mono">{confirmCamera?.ip}:{confirmCamera?.port}</code> will be removed from the PTZ desk.
          This only clears the saved entry on this server; the physical camera is untouched.
        </p>
      </Modal>
    </div>
  );
}
