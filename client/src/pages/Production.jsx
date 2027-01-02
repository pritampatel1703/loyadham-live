import { useState, useEffect, useRef, useCallback, memo } from 'react';
import { createPortal } from 'react-dom';
import { devicesApi, analyticsApi, streamsApi, vmixApi, rtmpApi, atemApi } from '../api/client';
import { productionSocket, signalingSocket } from '../socket';
import {
  getIceConfig,
  preferVideoCodec,
  forceSdpBandwidth,
  applyVideoSenderQuality,
  applyReceiverQuality,
  attachStreamToVideo,
  closePeer,
} from '../webrtc';
import { createLowLatencyFlvPlayer } from '../media/flvPlayer';
import {
  RadioTower, Clapperboard, MonitorPlay, Link2, Maximize2, Mic, MicOff, Pause, Play,
  Settings, Layers, Volume2, Plus, QrCode, X, FlipHorizontal2, Flashlight, VolumeX,
  Scissors, Blend, Zap, Square, Circle, ExternalLink, VideoOff, Video, Image as ImageIcon,
  Film, Cable, Radio, SlidersHorizontal, Eye, EyeOff,
} from 'lucide-react';
import Modal from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

// Dedicated video-only MediaStream wrapper per <video> element so detaching or
// re-rendering one element never interrupts another consumer of the camera track.
const CameraVideo = memo(function CameraVideo({ track, videoRefCb, style, className, muted = true }) {
  const elRef = useRef(null);
  const streamRef = useRef({ track: null, stream: null });

  const setRef = useCallback((el) => {
    elRef.current = el;
    if (typeof videoRefCb === 'function') videoRefCb(el);
  }, [videoRefCb]);

  useEffect(() => {
    const el = elRef.current;
    if (!el || !track) {
      if (el && el.srcObject) {
        try { el.pause(); el.srcObject = null; } catch (_) {}
      }
      streamRef.current = { track: null, stream: null };
      return undefined;
    }

    if (streamRef.current.track !== track) {
      streamRef.current = { track, stream: new MediaStream([track]) };
    }
    const wrapped = streamRef.current.stream;
    if (el.srcObject !== wrapped) {
      attachStreamToVideo(el, wrapped, { muted });
    } else if (el.paused) {
      el.play().catch(() => {});
    }

    const onUnmute = () => {
      if (elRef.current && elRef.current.srcObject === wrapped) {
        elRef.current.play().catch(() => {});
      }
    };
    track.addEventListener?.('unmute', onUnmute);
    return () => {
      track.removeEventListener?.('unmute', onUnmute);
    };
  }, [track, muted]);

  useEffect(() => () => {
    const el = elRef.current;
    if (el) {
      try { el.pause(); } catch (_) {}
      try { el.srcObject = null; } catch (_) {}
    }
    streamRef.current = { track: null, stream: null };
  }, []);

  return (
    <video
      ref={setRef}
      autoPlay
      playsInline
      muted={muted}
      disablePictureInPicture
      disableRemotePlayback
      className={className}
      style={style}
    />
  );
});

export default function Production() {
  const toast = useToast();
  const [devices, setDevices] = useState([]);
  const [logs, setLogs] = useState([]);
  const [pgm, setPgm] = useState(null);
  const pgmRef = useRef(null);
  const [pvw, setPvw] = useState(null);
  const pvwRef = useRef(null);
  const [elapsed, setElapsed] = useState(0);
  const [isLive, setIsLive] = useState(false);
  const [vmixConns, setVmixConns] = useState([]);
  const [vmixActive, setVmixActive] = useState(null);
  const [vmixStatus, setVmixStatus] = useState(null);
  const [atemStatus, setAtemStatus] = useState(null);
  const [fullscreen, setFullscreen] = useState(null);
  const [showAddInput, setShowAddInput] = useState(false);
  const [addForm, setAddForm] = useState({ name: '', label: '', group_name: 'Default' });
  const [isRecording, setIsRecording] = useState(false);
  const [recElapsed, setRecElapsed] = useState(0);
  const [isFTB, setIsFTB] = useState(false);
  const [paused, setPaused] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showOverlayMixer, setShowOverlayMixer] = useState(false);
  const [overlayData, setOverlayData] = useState({ active: false, title: 'Loyadham Live', subtitle: 'Global Broadcast' });
  const [transSpeed, setTransSpeed] = useState(1);
  const [talkbackOn, setTalkbackOn] = useState(false);
  const talkbackStreamRef = useRef(null);
  const timerRef = useRef(null);
  const recTimerRef = useRef(null);
  const containerRef = useRef(null);
  const videoRefs = useRef({});  // deviceId -> input thumbnail video element
  const pgmVideoRefs = useRef({}); // deviceId -> persistent PGM video element
  const pvwRtmpVideoRef = useRef(null);
  const pgmRtmpVideoRef = useRef(null);
  const pgmBcRef = useRef(null);
  const fadeTimerRef = useRef(null);
  const fadeRafRef = useRef({ first: 0, second: 0 });
  const pgmContainerRef = useRef(null);
  const iceQueues = useRef({});
  const peerConns = useRef({});  // deviceId -> RTCPeerConnection
  const remoteStreams = useRef({}); // deviceId -> MediaStream
  const pgmRelayPeers = useRef(new Map()); // peerId -> RTCPeerConnection for PGM feed
  const pendingPgmViewers = useRef(new Set()); // viewers waiting for PGM stream
  const sendPgmOfferRef = useRef(null);
  const [updateTrigger, setUpdateTrigger] = useState(0);
  const [isFading, setIsFading] = useState(false);
  const [fadeTransition, setFadeTransition] = useState(null); // { fromId, toId, durationMs, active }
  const [showAudioMixer, setShowAudioMixer] = useState(false);
  const [rtmpStreams, setRtmpStreams] = useState([]);   // active RTMP streams
  const [rtmpStatus, setRtmpStatus] = useState(null);   // RTMP server status
  const [mediaFiles, setMediaFiles] = useState([]);
  const [qrData, setQrData] = useState(null);
  const rtmpPlayersRef = useRef({});  // refKey / streamKey -> { player, destroy }
  const rtmpInputElsRef = useRef({}); // streamKey -> Input card <video> element
  const rtmpInputStreamsRef = useRef({}); // streamKey -> captured MediaStream (reused by PVW/PGM)
  const [rtmpStreamRev, setRtmpStreamRev] = useState(0);



  const load = async () => {
    try {
      const [d, l, v, a, media] = await Promise.all([
        devicesApi.list(),
        analyticsApi.logs('', 30),
        vmixApi.connections(),
        atemApi.connections().catch(() => ({ connections: [] })),
        fetch('/api/media?sort=name').then(r => r.ok ? r.json() : { files: [] }).catch(() => ({ files: [] }))
      ]);
      const devs = d.devices || [];
      setDevices(devs.length > 0 ? devs : []);
      setLogs(l.logs || []);
      setVmixConns(v.connections || []);
      setMediaFiles(media.files || []);
      if (!vmixActive && v.connections?.[0]) setVmixActive(v.connections[0].id);
      if (a.connections?.[0]) {
        atemApi.status(a.connections[0].id).then(st => st?.success && setAtemStatus(st.status)).catch(() => {});
      }
    } catch (e) { console.error(e); }
  };

  useEffect(() => {
    // Grab mic for Talkback early so it's ready when cameras connect
    const md = navigator.mediaDevices;
    if (md?.getUserMedia) {
      md.getUserMedia({ audio: true }).then(stream => {
        stream.getAudioTracks().forEach(t => { t.enabled = false; }); // Muted by default
        talkbackStreamRef.current = stream;
        // Attach talkback to any camera PCs that were negotiated before the mic resolved
        const track = stream.getAudioTracks()[0];
        if (track) {
          Object.values(peerConns.current).forEach((pc) => {
            if (!pc || typeof pc !== 'object' || typeof pc.getTransceivers !== 'function') return;
            const tc = pc.getTransceivers().find((t) => t.receiver?.track?.kind === 'audio' || t.sender?.track?.kind === 'audio');
            if (!tc) return;
            try {
              tc.sender.replaceTrack(track).catch(() => {});
              if (tc.direction === 'recvonly') tc.direction = 'sendrecv';
            } catch (_) {}
          });
        }
      }).catch(err => console.warn('Talkback mic access denied:', err));
    } else {
      console.warn('[Production] getUserMedia unavailable — talkback disabled');
    }

    load();
    productionSocket.connect();
    productionSocket.on('device:heartbeat', (data) => {
      setDevices(prev => prev.map(d => d.id === data.device_id ? {
        ...d,
        battery_percent: data.battery,
        signal_quality: data.signal,
        stream_fps: data.fps,
        stream_bitrate: data.bitrate,
        stream_resolution: data.resolution,
        network_type: data.network_type ?? d.network_type,
        latency_ms: data.latency_ms ?? d.latency_ms,
        packet_loss: data.packet_loss ?? d.packet_loss,
        transport_type: data.transport ?? d.transport_type,
        is_streaming: data.is_streaming ?? d.is_streaming,
        stream_state: data.stream_state ?? d.stream_state,
      } : d));
    });
    productionSocket.on('device:streaming', (data) => {
      setDevices(prev => prev.map(d => d.id === data.device_id ? {
        ...d,
        is_streaming: Boolean(data.live),
        stream_state: data.status || 'connecting',
        transport_type: data.transport ?? d.transport_type,
        latency_ms: data.latency_ms ?? d.latency_ms,
        packet_loss: data.packet_loss ?? d.packet_loss,
        stream_bitrate: data.bitrate ?? d.stream_bitrate,
        stream_fps: data.fps ?? d.stream_fps,
      } : d));
    });
    productionSocket.on('device:streaming-stopped', (data) => {
      setDevices(prev => prev.map(d => d.id === data.device_id ? { ...d, is_streaming: false, stream_state: 'standby' } : d));
    });
    productionSocket.on('device:online', load);
    productionSocket.on('device:offline', load);
    productionSocket.on('device:created', load);
    productionSocket.on('device:deleted', load);
    productionSocket.on('overlay-update', setOverlayData);
    productionSocket.on('log:new', (log) => setLogs(prev => [log, ...prev].slice(0, 50)));

    // Blackmagic ATEM real-time state & hardware tally sync
    productionSocket.on('atem:state', setAtemStatus);
    productionSocket.on('atem:tally', (data) => {
      const devList = devicesRef.current;
      if (data.pgmInput) {
        const matching = devList[data.pgmInput - 1];
        if (matching) {
          pgmRef.current = matching.id;
          setPgm(matching.id);
        }
      }
      if (data.pvwInput) {
        const matching = devList[data.pvwInput - 1];
        if (matching) {
          pvwRef.current = matching.id;
          setPvw(matching.id);
        }
      }
    });

    // RTMP stream events (DJI Pocket 3, GoPro, etc.)
    productionSocket.on('rtmp:stream-start', (data) => {
      setRtmpStreams(prev => {
        if (prev.find(s => s.streamKey === data.streamKey)) return prev;
        return [...prev, { streamKey: data.streamKey, streamPath: data.streamPath, flvUrl: data.flvUrl, startTime: Date.now() }];
      });
    });
    productionSocket.on('rtmp:stream-end', (data) => {
      if (rtmpPlayersRef.current[data.streamKey]) {
        try { rtmpPlayersRef.current[data.streamKey].destroy(); } catch (_) {}
        delete rtmpPlayersRef.current[data.streamKey];
      }
      delete rtmpInputElsRef.current[data.streamKey];
      delete rtmpInputStreamsRef.current[data.streamKey];
      setRtmpStreams(prev => prev.filter(s => s.streamKey !== data.streamKey));
    });

    // Fetch RTMP server status
    rtmpApi.status().then(setRtmpStatus).catch(() => {});
    rtmpApi.streams().then(r => {
      if (r.streams?.length > 0) {
        setRtmpStreams(r.streams.map(s => ({
          streamKey: s.streamKey,
          streamPath: s.streamPath,
          flvUrl: `/rtmp-flv${s.streamPath}.flv`,
          startTime: Date.now() - (s.uptime * 1000),
        })));
      }
    }).catch(() => {});

    const id = setInterval(load, 20000);
    return () => {
      clearInterval(id);
      if (timerRef.current) clearInterval(timerRef.current);
      if (recTimerRef.current) clearInterval(recTimerRef.current);
      if (talkbackStreamRef.current) {
        talkbackStreamRef.current.getTracks().forEach(track => track.stop());
      }
      Object.values(rtmpPlayersRef.current).forEach(entry => { try { entry?.destroy?.(); } catch (_) {} });
      rtmpPlayersRef.current = {};
      rtmpInputElsRef.current = {};
      rtmpInputStreamsRef.current = {};
      ['device:heartbeat','device:streaming','device:streaming-stopped','device:online','device:offline','device:created','device:deleted','overlay-update','log:new','atem:state','atem:tally','rtmp:stream-start','rtmp:stream-end'].forEach(event => productionSocket.off(event));
      productionSocket.disconnect();
    };
  }, []);

  // ── WebRTC: camera feeds (camera → Production) & PGM relay (Production → /output/pgm) ──
  const devicesRef = useRef(devices);
  devicesRef.current = devices;
  const cameraRetryRef = useRef({}); // deviceId -> pending retry/Watchdog timer
  const cameraPeerIdsRef = useRef({}); // deviceId -> camera signaling socket id
  const cameraIceQueuesRef = useRef({}); // deviceId -> queued candidates [{candidate, fromId}]
  const cameraOfferChainsRef = useRef({}); // deviceId -> serialized offer processing chain
  const relayMetaRef = useRef(new Map()); // viewer signal id -> { inFlight, offerAt }
  const relayRetryRef = useRef(new Map()); // viewer signal id -> retry timer
  const relayWatchdogRef = useRef(new Map()); // viewer signal id -> answer timeout timer
  const relayLastTriggerRef = useRef(new Map()); // viewer signal id -> last offer trigger time
  const relayAttemptsRef = useRef(new Map()); // viewer signal id -> consecutive unanswered offer attempts
  const schedulePendingRetryRef = useRef(null);

  // ── Broadcast relay helpers ──
  const findSenderByKind = (pc, kind) => {
    if (!pc || typeof pc.getSenders !== 'function') return null;
    try {
      return pc.getSenders().find((s) => (s.track?.kind || s.__kind) === kind) || null;
    } catch (_) {
      return null;
    }
  };

  const applyRelaySenderQuality = (pc) => {
    // Smooth high-FPS ceiling with H.264 HW acceleration and balanced adaptation
    applyVideoSenderQuality(pc, {
      maxBitrate: 14_000_000,
      degradationPreference: 'balanced',
      contentHint: 'motion',
    });
  };

  const clearCameraRetry = useCallback((deviceId) => {
    const t = cameraRetryRef.current[deviceId];
    if (t) {
      clearTimeout(t);
      delete cameraRetryRef.current[deviceId];
    }
  }, []);

  const attachStream = useCallback((deviceId) => {
    const apply = (el) => {
      if (el && el.srcObject && el.paused) {
        el.play().catch(() => {});
      }
    };
    const el = videoRefs.current[deviceId];
    if (el) apply(el);
    else requestAnimationFrame(() => apply(videoRefs.current[deviceId]));
  }, []);

  // Re-ask the camera for a fresh offer. Works even when we are already in the
  // room (server join-room is idempotent, request-offer triggers need-offer).
  const requestCameraOffer = useCallback((deviceId) => {
    if (!deviceId || !signalingSocket.connected) return;
    signalingSocket.emit('join-room', { roomId: `camera-${deviceId}` });
    signalingSocket.emit('request-offer', { roomId: `camera-${deviceId}` });
  }, []);

  // While a camera PC is pending (no offer yet), nudge the camera periodically.
  const schedulePendingRetry = useCallback((deviceId) => {
    if (!deviceId || cameraRetryRef.current[deviceId]) return;
    cameraRetryRef.current[deviceId] = setTimeout(() => {
      delete cameraRetryRef.current[deviceId];
      if (peerConns.current[deviceId] !== 'pending') return;
      const dev = devicesRef.current.find((d) => d.id === deviceId);
      if (dev && !dev.is_online) return;
      if (signalingSocket.connected) {
        signalingSocket.emit('join-room', { roomId: `camera-${deviceId}` });
        signalingSocket.emit('request-offer', { roomId: `camera-${deviceId}` });
      }
      schedulePendingRetryRef.current?.(deviceId);
    }, 4000);
  }, []);
  schedulePendingRetryRef.current = schedulePendingRetry;

  const connectToCamera = useCallback((deviceId) => {
    if (!deviceId) return;
    const existing = peerConns.current[deviceId];

    if (existing === 'pending') {
      if (signalingSocket.connected) {
        signalingSocket.emit('join-room', { roomId: `camera-${deviceId}` });
        signalingSocket.emit('request-offer', { roomId: `camera-${deviceId}` });
      }
      schedulePendingRetryRef.current?.(deviceId);
      return;
    }
    if (existing && typeof existing === 'object' && existing.connectionState !== 'failed' && existing.connectionState !== 'closed') {
      return; // already connected or negotiating
    }
    if (existing && typeof existing === 'object') {
      delete peerConns.current[deviceId];
      delete remoteStreams.current[deviceId];
      delete cameraPeerIdsRef.current[deviceId];
      closePeer(existing);
      setUpdateTrigger((t) => t + 1);
    }

    peerConns.current[deviceId] = 'pending';
    schedulePendingRetryRef.current?.(deviceId);
    if (signalingSocket.connected) {
      signalingSocket.emit('join-room', { roomId: `camera-${deviceId}` });
      signalingSocket.emit('request-offer', { roomId: `camera-${deviceId}` });
    }
  }, []);

  // Tear down a camera peer connection (identity-safe so old PCs never delete new ones)
  const teardownCameraPc = useCallback((deviceId, pc, { retry = true, delay = 800 } = {}) => {
    if (pc && peerConns.current[deviceId] !== pc) {
      closePeer(pc);
      return;
    }
    if (peerConns.current[deviceId] === pc) {
      delete peerConns.current[deviceId];
      delete remoteStreams.current[deviceId];
      delete cameraPeerIdsRef.current[deviceId];
      cameraIceQueuesRef.current[deviceId] = [];
      closePeer(pc);
      setUpdateTrigger((t) => t + 1);
    }
    if (!retry) return;
    clearCameraRetry(deviceId);
    cameraRetryRef.current[deviceId] = setTimeout(() => {
      delete cameraRetryRef.current[deviceId];
      if (peerConns.current[deviceId] && peerConns.current[deviceId] !== 'pending') return;
      const dev = devicesRef.current.find((d) => d.id === deviceId);
      if (dev && !dev.is_online) return;
      connectToCamera(deviceId);
    }, delay);
  }, [clearCameraRetry, connectToCamera]);

  // Process one offer from a camera (serialized per device)
  const processCameraOffer = useCallback(async ({ fromId, sdp, streamId } = {}) => {
    if (!fromId || !sdp || !streamId) return;
    // PGM relay offers are addressed to viewers, never to a Production instance
    if (streamId === 'pgm-master') return;
    const offerSdp = typeof sdp === 'string' ? { type: 'offer', sdp } : sdp;
    if (!offerSdp || typeof offerSdp.sdp !== 'string') return;

    const existing = peerConns.current[streamId];
    // Idempotent duplicate offer: simply re-send our cached answer
    if (existing && typeof existing === 'object' && existing.__offerSdp === offerSdp.sdp &&
        existing.localDescription && existing.__fromId === fromId) {
      if (signalingSocket.connected) {
        signalingSocket.emit('answer', { targetId: fromId, sdp: existing.localDescription, streamId });
      }
      return;
    }

    clearCameraRetry(streamId);
    if (existing && typeof existing === 'object') {
      delete peerConns.current[streamId];
      delete remoteStreams.current[streamId];
      cameraIceQueuesRef.current[streamId] = [];
      closePeer(existing);
      setUpdateTrigger((t) => t + 1);
    }

    cameraPeerIdsRef.current[streamId] = fromId;

    let iceConfig;
    try {
      iceConfig = await getIceConfig();
    } catch (_) {
      iceConfig = undefined;
    }
    const pc = new RTCPeerConnection(iceConfig);
    // If a newer offer superseded ours while awaiting config, discard this one
    const during = peerConns.current[streamId];
    if (during && typeof during === 'object' && during !== existing) {
      closePeer(pc);
      return;
    }
    peerConns.current[streamId] = pc;
    pc.__offerSdp = offerSdp.sdp;
    pc.__fromId = fromId;

    pc.__negotiationTimer = setTimeout(() => {
      if (peerConns.current[streamId] === pc && pc.connectionState !== 'connected') {
        console.warn('[Production] Camera negotiation timed out:', streamId);
        teardownCameraPc(streamId, pc, { retry: true, delay: 300 });
      }
    }, 10000);

    pc.ontrack = (e) => {
      if (peerConns.current[streamId] !== pc) return;
      let stream = e.streams[0];
      if (!stream) {
        stream = remoteStreams.current[streamId] || new MediaStream();
        if (!stream.getTracks().includes(e.track)) stream.addTrack(e.track);
      }
      if (!stream.getTracks().includes(e.track)) stream.addTrack(e.track);
      remoteStreams.current[streamId] = stream;
      try { e.track.enabled = true; } catch (_) {}
      if (e.track.kind === 'video') {
        try { e.track.contentHint = 'motion'; } catch (_) {}
        e.track.onunmute = () => {
          if (peerConns.current[streamId] !== pc) return;
          attachStream(streamId, remoteStreams.current[streamId] || stream);
          setUpdateTrigger((t) => t + 1);
        };
        e.track.onended = () => {
          if (peerConns.current[streamId] !== pc) return;
          teardownCameraPc(streamId, pc, { retry: true, delay: 500 });
        };
      }
      attachStream(streamId, stream);
      setUpdateTrigger((t) => t + 1);
    };

    pc.onicecandidate = (e) => {
      if (e.candidate && signalingSocket.connected) {
        signalingSocket.emit('ice-candidate', {
          targetId: fromId,
          candidate: e.candidate,
          streamId,
          deviceId: streamId,
        });
      }
    };

    pc.onicecandidateerror = (e) => {
      if (e.errorCode !== 701) console.warn('[Production] ICE candidate error:', e.errorCode, e.errorText);
    };

    pc.onconnectionstatechange = () => {
      if (peerConns.current[streamId] !== pc) return;
      const state = pc.connectionState;
      console.log('[Production] Camera connection:', streamId, state);
      if (state === 'connected') {
        if (pc.__negotiationTimer) { clearTimeout(pc.__negotiationTimer); pc.__negotiationTimer = null; }
        clearCameraRetry(streamId);
        applyReceiverQuality(pc);
      } else if (state === 'failed') {
        teardownCameraPc(streamId, pc, { retry: true, delay: 600 });
      } else if (state === 'disconnected') {
        if (pc.__disconnectTimer) clearTimeout(pc.__disconnectTimer);
        pc.__disconnectTimer = setTimeout(() => {
          if (peerConns.current[streamId] === pc && pc.connectionState !== 'connected') {
            teardownCameraPc(streamId, pc, { retry: true, delay: 300 });
          }
        }, 3500);
      }
    };

    try {
      await pc.setRemoteDescription(new RTCSessionDescription(offerSdp));
      preferVideoCodec(pc, 'receiver');

      // Route talkback audio through the offer's existing audio m-line.
      // (Adding a new track before createAnswer can make the answer invalid.)
      const audioTransceiver = pc.getTransceivers().find((t) => t.receiver?.track?.kind === 'audio');
      if (audioTransceiver) {
        try {
          // Allow return audio even if the talkback mic hasn't resolved yet
          if (audioTransceiver.direction === 'recvonly') audioTransceiver.direction = 'sendrecv';
          const talkbackTrack = talkbackStreamRef.current?.getAudioTracks?.()[0] || null;
          if (talkbackTrack) await audioTransceiver.sender.replaceTrack(talkbackTrack);
        } catch (err) {
          console.warn('[Production] Talkback attach failed:', err?.message || err);
        }
      }

      const answer = await pc.createAnswer();
      answer.sdp = forceSdpBandwidth(answer.sdp, 14000, { maxOnly: true });
      await pc.setLocalDescription(answer);
      if (peerConns.current[streamId] !== pc) return;

      if (signalingSocket.connected) {
        signalingSocket.emit('answer', { targetId: fromId, sdp: pc.localDescription, streamId });
      }

      // Flush ICE candidates that arrived before remote description was set
      const queued = cameraIceQueuesRef.current[streamId] || [];
      cameraIceQueuesRef.current[streamId] = [];
      for (const item of queued) {
        if (item?.fromId && item.fromId !== fromId) continue;
        try { await pc.addIceCandidate(new RTCIceCandidate(item.candidate || item)); } catch (_) {}
      }
      applyReceiverQuality(pc);
    } catch (err) {
      console.error('[Production] Camera offer error:', streamId, err);
      teardownCameraPc(streamId, pc, { retry: true, delay: 800 });
    }
  }, [attachStream, clearCameraRetry, teardownCameraPc]);

  const handleCameraOffer = useCallback((payload) => {
    const streamId = payload?.streamId || payload?.deviceId;
    if (!streamId) return;
    const prev = cameraOfferChainsRef.current[streamId] || Promise.resolve();
    const next = prev.catch(() => {}).then(() => processCameraOffer({ ...payload, streamId }));
    cameraOfferChainsRef.current[streamId] = next;
    next.finally(() => {
      if (cameraOfferChainsRef.current[streamId] === next) delete cameraOfferChainsRef.current[streamId];
    }).catch(() => {});
  }, [processCameraOffer]);

  // Get current PGM media stream (WebRTC room stream, or element capture fallback)
  const getActivePgmStream = useCallback(() => {
    const currentId = pgmRef.current;
    if (!currentId) return null;
    if (String(currentId).startsWith('rtmp-')) return null; // RTMP plays natively in output
    const stream = remoteStreams.current[currentId];
    if (stream && stream.getVideoTracks().some((t) => t.readyState === 'live')) return stream;
    // Fallback: capture the active persistent PGM monitor element
    const el = pgmVideoRefs.current[currentId];
    if (el && typeof el.captureStream === 'function') {
      try {
        const captured = el.captureStream();
        if (captured && captured.getVideoTracks().some((t) => t.readyState === 'live')) return captured;
      } catch (_) {}
    }
    return null;
  }, []);

  // Swap relay sender tracks to the current PGM source (or mute when there is none)
  const refreshRelayTracks = useCallback(async (peerId, streamOverride) => {
    const pc = pgmRelayPeers.current.get(peerId);
    if (!pc || typeof pc !== 'object' || pc.connectionState === 'closed') return;
    if (pc.signalingState !== 'stable') return; // negotiate first, sync on answer/connected
    const activeStream = streamOverride !== undefined ? streamOverride : getActivePgmStream();
    const liveVideo = activeStream?.getVideoTracks().find((t) => t.readyState === 'live') || null;
    const liveAudio = activeStream?.getAudioTracks().find((t) => t.readyState === 'live') || null;
    for (const [kind, track] of [['video', liveVideo], ['audio', liveAudio]]) {
      const sender = findSenderByKind(pc, kind);
      if (!sender) continue;
      if (sender.track === track) continue;
      try {
        await sender.replaceTrack(track);
        if (kind === 'video' && track) applyRelaySenderQuality(pc);
      } catch (err) {
        console.warn('[Production] Relay replaceTrack failed:', kind, err?.message || err);
      }
    }
  }, [getActivePgmStream]);

  // Release every relay resource tied to a viewer id (disconnect, prune, cap)
  const dropRelayViewer = useCallback((peerId, { reason = '' } = {}) => {
    if (!peerId) return;
    if (reason) console.warn(`[Production] Dropping PGM viewer (${reason}):`, peerId);
    const pc = pgmRelayPeers.current.get(peerId);
    if (pc) {
      pgmRelayPeers.current.delete(peerId);
      closePeer(pc);
    }
    pendingPgmViewers.current.delete(peerId);
    relayMetaRef.current.delete(peerId);
    relayLastTriggerRef.current.delete(peerId);
    relayAttemptsRef.current.delete(peerId);
    const wd = relayWatchdogRef.current.get(peerId);
    if (wd) { clearTimeout(wd); relayWatchdogRef.current.delete(peerId); }
    const rt = relayRetryRef.current.get(peerId);
    if (rt) { clearTimeout(rt); relayRetryRef.current.delete(peerId); }
  }, []);

  // Schedule a clean relay re-offer to a viewer
  const scheduleRelayRetry = useCallback((peerId, delay = 800) => {
    if (!peerId) return;
    const prev = relayRetryRef.current.get(peerId);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(() => {
      relayRetryRef.current.delete(peerId);
      const pc = pgmRelayPeers.current.get(peerId);
      if (pc && pc.connectionState === 'connected') {
        relayAttemptsRef.current.delete(peerId);
        return;
      }
      if (pc) {
        pgmRelayPeers.current.delete(peerId);
        closePeer(pc);
      }
      relayMetaRef.current.delete(peerId);
      const wd = relayWatchdogRef.current.get(peerId);
      if (wd) { clearTimeout(wd); relayWatchdogRef.current.delete(peerId); }
      sendPgmOfferRef.current?.(peerId, { force: true });
    }, delay);
    relayRetryRef.current.set(peerId, timer);
  }, []);

  // Send a high-quality PGM relay offer to a /output/pgm viewer
  const sendPgmOffer = useCallback(async (peerId, { force = false } = {}) => {
    if (!peerId) return;
    const existing = pgmRelayPeers.current.get(peerId);
    const meta = relayMetaRef.current.get(peerId);
    const attempts = relayAttemptsRef.current.get(peerId) || 0;

    // Viewers that vanished without a peer-left (crashed tab, dropped tunnel)
    // must not trigger offers forever. Drop them after a few unanswered tries;
    // a fresh request-offer / peer-joined from the same id restarts at zero.
    if (attempts >= 4 && (!existing || existing.connectionState !== 'connected')) {
      dropRelayViewer(peerId, { reason: 'unresponsive' });
      return;
    }

    if (existing && !force) {
      const state = existing.connectionState;
      if (state === 'connected') {
        refreshRelayTracks(peerId);
        return;
      }
      const fresh = meta && meta.offerAt && Date.now() - meta.offerAt < 8000;
      if (fresh) {
        if (existing.signalingState === 'have-local-offer') {
          return; // offer in flight; answer or watchdog handles it
        }
        if (state === 'connecting' || state === 'new' || existing.iceConnectionState === 'checking') {
          return; // answer delivered, ICE is coming up — do not tear down a live negotiation
        }
      }
    }
    if (meta?.inFlight) return;

    const activeStream = getActivePgmStream();
    if (!activeStream) {
      pendingPgmViewers.current.add(peerId);
      return;
    }
    pendingPgmViewers.current.delete(peerId);

    if (existing) {
      pgmRelayPeers.current.delete(peerId);
      relayMetaRef.current.delete(peerId);
      closePeer(existing);
    }
    const pendingRetry = relayRetryRef.current.get(peerId);
    if (pendingRetry) { clearTimeout(pendingRetry); relayRetryRef.current.delete(peerId); }
    const pendingWd = relayWatchdogRef.current.get(peerId);
    if (pendingWd) { clearTimeout(pendingWd); relayWatchdogRef.current.delete(peerId); }

    relayMetaRef.current.set(peerId, { inFlight: true, offerAt: 0, token: {} });
    relayAttemptsRef.current.set(peerId, attempts + 1);
    const token = relayMetaRef.current.get(peerId).token;
    const clearOwnMeta = () => {
      if (relayMetaRef.current.get(peerId)?.token === token) relayMetaRef.current.delete(peerId);
    };
    let pc = null;
    try {
      const iceConfig = await getIceConfig();
      pc = new RTCPeerConnection(iceConfig);
      pgmRelayPeers.current.set(peerId, pc);

      const videoTransceiver = pc.addTransceiver('video', { direction: 'sendonly', streams: [activeStream] });
      const audioTransceiver = pc.addTransceiver('audio', { direction: 'sendonly', streams: [activeStream] });
      videoTransceiver.sender.__kind = 'video';
      audioTransceiver.sender.__kind = 'audio';
      preferVideoCodec(pc, 'sender');

      const liveVideo = activeStream.getVideoTracks().find((t) => t.readyState === 'live') || null;
      const liveAudio = activeStream.getAudioTracks().find((t) => t.readyState === 'live') || null;
      if (liveVideo) await videoTransceiver.sender.replaceTrack(liveVideo);
      if (liveAudio) await audioTransceiver.sender.replaceTrack(liveAudio);
      applyRelaySenderQuality(pc);

      pc.onicecandidate = (e) => {
        if (e.candidate && signalingSocket.connected) {
          signalingSocket.emit('ice-candidate', {
            targetId: peerId,
            candidate: e.candidate,
            streamId: 'pgm-master',
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pgmRelayPeers.current.get(peerId) !== pc) return;
        const state = pc.connectionState;
        console.log('[Production] PGM relay state:', peerId, state);
        if (state === 'connected') {
          applyRelaySenderQuality(pc);
          relayAttemptsRef.current.delete(peerId);
          const wd = relayWatchdogRef.current.get(peerId);
          if (wd) { clearTimeout(wd); relayWatchdogRef.current.delete(peerId); }
          refreshRelayTracks(peerId);
        } else if (state === 'failed') {
          scheduleRelayRetry(peerId, 900);
        } else if (state === 'disconnected') {
          scheduleRelayRetry(peerId, 2500);
        }
      };

      const offer = await pc.createOffer();
      offer.sdp = forceSdpBandwidth(offer.sdp, 14000, { minKbps: 2000, startKbps: 6000, maxKbps: 14000 });
      await pc.setLocalDescription(offer);
      if (pgmRelayPeers.current.get(peerId) !== pc) {
        clearOwnMeta();
        return;
      }
      applyRelaySenderQuality(pc);

      if (signalingSocket.connected) {
        signalingSocket.emit('offer', {
          targetId: peerId,
          sdp: pc.localDescription,
          streamId: 'pgm-master',
        });
      }
      relayMetaRef.current.set(peerId, { inFlight: false, offerAt: Date.now(), token });
      console.log('[Production] Sent high-quality PGM relay offer to viewer:', peerId);

      // Answer watchdog — re-offer if the viewer never answers
      const wd = setTimeout(() => {
        relayWatchdogRef.current.delete(peerId);
        if (pgmRelayPeers.current.get(peerId) === pc && pc.signalingState === 'have-local-offer') {
          console.warn('[Production] PGM relay answer timeout, retrying viewer:', peerId);
          scheduleRelayRetry(peerId, 150);
        }
      }, 7000);
      relayWatchdogRef.current.set(peerId, wd);
    } catch (err) {
      console.error('[Production] PGM relay offer error:', peerId, err);
      clearOwnMeta();
      if (pc) {
        if (pgmRelayPeers.current.get(peerId) === pc) pgmRelayPeers.current.delete(peerId);
        closePeer(pc);
      }
      scheduleRelayRetry(peerId, 1200);
    }
  }, [getActivePgmStream, refreshRelayTracks, scheduleRelayRetry, dropRelayViewer]);
  sendPgmOfferRef.current = sendPgmOffer;

  const handlePgmAnswer = useCallback(async ({ fromId, sdp, streamId } = {}) => {
    if (!fromId || !sdp) return;
    if (streamId && streamId !== 'pgm-master') return;
    const pc = pgmRelayPeers.current.get(fromId);
    if (!pc || typeof pc !== 'object' || pc.signalingState !== 'have-local-offer') return;
    if (pc.__answering) return;
    pc.__answering = true;
    const wd = relayWatchdogRef.current.get(fromId);
    if (wd) { clearTimeout(wd); relayWatchdogRef.current.delete(fromId); }
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      relayAttemptsRef.current.delete(fromId);
      const queued = pc.__pendingIce || [];
      pc.__pendingIce = [];
      for (const c of queued) {
        try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch (_) {}
      }
      applyRelaySenderQuality(pc);
      console.log('[Production] PGM relay answered by viewer:', fromId);
      refreshRelayTracks(fromId);
    } catch (err) {
      console.error('[Production] PGM relay answer error:', fromId, err);
      scheduleRelayRetry(fromId, 600);
    } finally {
      pc.__answering = false;
    }
  }, [refreshRelayTracks, scheduleRelayRetry]);

  const handleSignalingIce = useCallback(({ fromId, candidate, streamId } = {}) => {
    if (!candidate) return;
    // Candidate for PGM output viewers
    if (streamId === 'pgm-master' || (!streamId && pgmRelayPeers.current.has(fromId))) {
      const pc = pgmRelayPeers.current.get(fromId);
      if (!pc) return;
      if (pc.remoteDescription) pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      else {
        if (!pc.__pendingIce) pc.__pendingIce = [];
        pc.__pendingIce.push(candidate);
      }
      return;
    }
    // Candidate from a camera
    const key = streamId;
    if (!key) return;
    if (cameraPeerIdsRef.current[key] && cameraPeerIdsRef.current[key] !== fromId) return;
    const pc = peerConns.current[key];
    if (pc && typeof pc === 'object' && pc.remoteDescription) {
      pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
    } else {
      if (!cameraIceQueuesRef.current[key]) cameraIceQueuesRef.current[key] = [];
      cameraIceQueuesRef.current[key].push({ candidate, fromId });
    }
  }, []);

  // Setup signaling socket & PGM master relay listener lifecycle
  useEffect(() => {
    signalingSocket.connect();

    const onSignalingConnect = () => {
      console.log('[Production] Signaling connected:', signalingSocket.id);
      // Owners/producers register in their own room so viewer rooms never
      // mistake another Production tab for a ProgramOutput viewer.
      signalingSocket.emit('join-room', { roomId: 'pgm-producers' });

      // Re-join every camera room; recover anything that wasn't fully connected
      const ids = new Set([
        ...devicesRef.current.filter((d) => d.is_online).map((d) => d.id),
        ...Object.keys(peerConns.current),
      ]);
      ids.forEach((deviceId) => {
        signalingSocket.emit('join-room', { roomId: `camera-${deviceId}` });
        const pc = peerConns.current[deviceId];
        const healthy = pc && typeof pc === 'object' && pc.connectionState === 'connected';
        if (healthy) return;
        if (pc && typeof pc === 'object') {
          delete peerConns.current[deviceId];
          delete remoteStreams.current[deviceId];
          delete cameraPeerIdsRef.current[deviceId];
          clearCameraRetry(deviceId);
          closePeer(pc);
          setUpdateTrigger((t) => t + 1);
        }
        connectToCamera(deviceId);
      });

      // Re-offer to any viewers that were pending while signaling was down
      setTimeout(() => {
        [...pendingPgmViewers.current].forEach((id) => sendPgmOfferRef.current?.(id));
      }, 300);
    };

    const onSignalingOffer = (payload) => handleCameraOffer(payload);
    const onSignalingAnswer = (payload) => handlePgmAnswer(payload);
    const onSignalingIce = (payload) => handleSignalingIce(payload);

    const triggerPgmOffer = (peerId) => {
      if (!peerId) return;
      const last = relayLastTriggerRef.current.get(peerId) || 0;
      if (Date.now() - last < 450) return; // collapse peer-joined + need-offer duplicates
      relayLastTriggerRef.current.set(peerId, Date.now());
      sendPgmOfferRef.current?.(peerId);
    };

    const onPeerJoined = ({ peerId, roomId } = {}) => {
      if (roomId !== 'pgm-master' || !peerId) return;
      const existing = pgmRelayPeers.current.get(peerId);
      if (existing && existing.connectionState === 'connected') return;
      triggerPgmOffer(peerId);
    };

    const onRoomPeers = ({ peers, roomId } = {}) => {
      if (roomId !== 'pgm-master' || !Array.isArray(peers)) return;
      const activeViewers = new Set(peers);
      // Reconcile against the authoritative viewer room: prune stale ids left
      // over from before a signaling reconnect or server restart.
      [
        ...pgmRelayPeers.current.keys(),
        ...relayMetaRef.current.keys(),
        ...relayRetryRef.current.keys(),
        ...relayWatchdogRef.current.keys(),
        ...relayAttemptsRef.current.keys(),
        ...pendingPgmViewers.current,
      ].forEach((id) => {
        if (!activeViewers.has(id)) dropRelayViewer(id);
      });
      peers.forEach((peerId) => triggerPgmOffer(peerId));
    };

    const onNeedOffer = ({ fromId, roomId } = {}) => {
      if (!fromId) return;
      if (roomId && roomId !== 'pgm-master') return;
      triggerPgmOffer(fromId);
    };

    const onPeerLeft = ({ peerId, roomId } = {}) => {
      if (!peerId) return;
      // A PGM output viewer disconnected — release its relay resources
      if (!roomId || roomId === 'pgm-master') {
        dropRelayViewer(peerId);
      }
      // A camera's signaling socket disconnected — recover its feed immediately
      if (roomId && roomId.startsWith('camera-')) {
        const deviceId = roomId.slice('camera-'.length);
        if (cameraPeerIdsRef.current[deviceId] === peerId) {
          const pc = peerConns.current[deviceId];
          if (pc && typeof pc === 'object') {
            teardownCameraPc(deviceId, pc, { retry: true, delay: 900 });
          } else {
            clearCameraRetry(deviceId);
            schedulePendingRetryRef.current?.(deviceId);
          }
        }
      }
    };

    const onSignalingDisconnect = (reason) => console.warn('[Production] Signaling disconnected:', reason);

    signalingSocket.on('connect', onSignalingConnect);
    signalingSocket.on('offer', onSignalingOffer);
    signalingSocket.on('answer', onSignalingAnswer);
    signalingSocket.on('ice-candidate', onSignalingIce);
    signalingSocket.on('peer-joined', onPeerJoined);
    signalingSocket.on('room-peers', onRoomPeers);
    signalingSocket.on('need-offer', onNeedOffer);
    signalingSocket.on('peer-left', onPeerLeft);
    signalingSocket.on('disconnect', onSignalingDisconnect);
    if (signalingSocket.connected) onSignalingConnect();

    return () => {
      signalingSocket.off('connect', onSignalingConnect);
      signalingSocket.off('offer', onSignalingOffer);
      signalingSocket.off('answer', onSignalingAnswer);
      signalingSocket.off('ice-candidate', onSignalingIce);
      signalingSocket.off('peer-joined', onPeerJoined);
      signalingSocket.off('room-peers', onRoomPeers);
      signalingSocket.off('need-offer', onNeedOffer);
      signalingSocket.off('peer-left', onPeerLeft);
      signalingSocket.off('disconnect', onSignalingDisconnect);
      signalingSocket.disconnect();

      Object.values(cameraRetryRef.current).forEach(clearTimeout);
      cameraRetryRef.current = {};
      cameraOfferChainsRef.current = {};
      cameraIceQueuesRef.current = {};
      cameraPeerIdsRef.current = {};
      Object.values(peerConns.current).forEach((v) => { if (v && typeof v === 'object') closePeer(v); });
      peerConns.current = {};
      remoteStreams.current = {};

      relayRetryRef.current.forEach(clearTimeout); relayRetryRef.current.clear();
      relayWatchdogRef.current.forEach(clearTimeout); relayWatchdogRef.current.clear();
      relayMetaRef.current.clear();
      relayLastTriggerRef.current.clear();
      relayAttemptsRef.current.clear();
      pgmRelayPeers.current.forEach((pc) => closePeer(pc));
      pgmRelayPeers.current.clear();
      pendingPgmViewers.current.clear();

      Object.values(rtmpPlayersRef.current).forEach((entry) => { try { entry?.destroy?.(); } catch (_) {} });
      rtmpPlayersRef.current = {};
      rtmpInputElsRef.current = {};
      rtmpInputStreamsRef.current = {};
    };
  }, [connectToCamera, handleCameraOffer, handlePgmAnswer, handleSignalingIce, clearCameraRetry, teardownCameraPc, dropRelayViewer]);

  const getLiveVideoTrack = (deviceId) => {
    const stream = deviceId && remoteStreams.current[deviceId];
    if (!stream) return null;
    return stream.getVideoTracks().find((t) => t.readyState === 'live') || stream.getVideoTracks()[0] || null;
  };

  const clearPendingFade = useCallback(() => {
    if (fadeTimerRef.current) {
      clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    if (fadeRafRef.current.first) {
      cancelAnimationFrame(fadeRafRef.current.first);
      fadeRafRef.current.first = 0;
    }
    if (fadeRafRef.current.second) {
      cancelAnimationFrame(fadeRafRef.current.second);
      fadeRafRef.current.second = 0;
    }
    setFadeTransition(null);
    setIsFading(false);
  }, []);

  useEffect(() => () => {
    clearPendingFade();
  }, [clearPendingFade]);

  // Keep all PGM viewers in sync with the current PGM camera and flush pending ones.
  // Whenever the PGM camera's WebRTC feed reconnects, updateTrigger changes and this
  // swaps the relay senders to the fresh track without tearing down /output/pgm.
  useEffect(() => {
    const activeStream = getActivePgmStream();

    pgmRelayPeers.current.forEach((pc, peerId) => {
      if (!pc || typeof pc !== 'object') return;
      if (pc.connectionState === 'connected' || pc.signalingState === 'stable') {
        refreshRelayTracks(peerId, activeStream);
      }
    });

    if (pendingPgmViewers.current.size > 0 && activeStream) {
      const viewers = [...pendingPgmViewers.current];
      viewers.forEach((id) => sendPgmOfferRef.current?.(id));
    }
  }, [pgm, updateTrigger, getActivePgmStream, refreshRelayTracks]);

  // When the talkback mic becomes available, attach it to existing camera connections
  useEffect(() => {
    const stream = talkbackStreamRef.current;
    if (!stream) return;
    const track = stream.getAudioTracks()[0];
    if (!track) return;
    Object.values(peerConns.current).forEach((pc) => {
      if (!pc || typeof pc !== 'object' || pc.connectionState === 'closed') return;
      const audioTransceiver = pc.getTransceivers().find((t) => t.receiver?.track?.kind === 'audio');
      if (audioTransceiver && !audioTransceiver.sender.track) {
        audioTransceiver.sender.replaceTrack(track).catch(() => {});
        if (audioTransceiver.direction !== 'sendrecv') {
          // Re-negotiation would be needed for a new direction; handled on next offer
        }
      }
    });
  }, [talkbackOn, devices]);

  // Release the talkback mic on unmount
  useEffect(() => () => {
    if (talkbackStreamRef.current) {
      talkbackStreamRef.current.getAudioTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
      talkbackStreamRef.current = null;
    }
  }, []);

  // Auto-connect to online devices
  useEffect(() => {
    devices.filter(d => d.is_online).forEach(d => connectToCamera(d.id));
    // Auto-select first online camera as PGM if none is selected
    if (!pgmRef.current) {
      const firstOnline = devices.find(d => d.is_online);
      if (firstOnline) selectPgm(firstOnline.id);
    }
  }, [devices, connectToCamera]);

  useEffect(() => {
    if (!vmixActive) return;
    const poll = () => vmixApi.status(vmixActive).then(d => { if (d.success) setVmixStatus(d.status); }).catch(() => {});
    poll();
    const id = setInterval(poll, 4000);
    return () => clearInterval(id);
  }, [vmixActive]);

  // Atomically update PGM and PVW so cuts never emit stale tally closures
  const commitTally = useCallback((nextPgm, nextPvw) => {
    const prevPgm = pgmRef.current;
    const prevPvw = pvwRef.current;
    pgmRef.current = nextPgm;
    pvwRef.current = nextPvw;
    setPgm(nextPgm);
    setPvw(nextPvw);
    if (nextPgm && nextPgm !== prevPgm) {
      try { localStorage.setItem('pixel_current_pgm', nextPgm); } catch (_) {}
    }
    try {
      pgmBcRef.current?.postMessage({ type: 'pgm_change', pgmId: nextPgm, pvwId: nextPvw });
    } catch (_) {}
    productionSocket.emit('tally-update', { pgmId: nextPgm, pvwId: nextPvw });

    const touched = new Set([prevPgm, prevPvw, nextPgm, nextPvw].filter(Boolean));
    touched.forEach((devId) => {
      if (String(devId).startsWith('rtmp-')) return;
      const nextState = devId === nextPgm ? 'program' : devId === nextPvw ? 'preview' : 'off';
      const prevState = devId === prevPgm ? 'program' : devId === prevPvw ? 'preview' : 'off';
      if (nextState !== prevState) {
        devicesApi.setTally(devId, nextState).catch(() => {});
      }
    });
  }, []);

  const selectPgm = (id) => {
    if (paused) { toast.info('Switcher is paused'); return; }
    clearPendingFade();
    commitTally(id, pvwRef.current);
  };
  const selectPvw = (id) => {
    if (paused) { toast.info('Switcher is paused'); return; }
    commitTally(pgmRef.current, id);
  };

  // Cross-tab synchronization with /output/pgm window (single persistent channel)
  useEffect(() => {
    let bc = null;
    try {
      bc = new BroadcastChannel('pixel_perfect_pgm');
      pgmBcRef.current = bc;
      bc.onmessage = (e) => {
        if (e.data?.type === 'request_pgm') {
          const activePgm = pgmRef.current || devicesRef.current.find(d => d.is_online)?.id || devicesRef.current[0]?.id;
          bc.postMessage({ type: 'pgm_change', pgmId: activePgm, pvwId: pvwRef.current });
        }
      };
    } catch (_) {}

    const syncInterval = setInterval(() => {
      try {
        const activePgm = pgmRef.current || devicesRef.current.find(d => d.is_online)?.id;
        if (bc && activePgm) {
          bc.postMessage({ type: 'pgm_change', pgmId: activePgm, pvwId: pvwRef.current });
        }
      } catch (_) {}
    }, 2000);

    return () => {
      clearInterval(syncInterval);
      if (bc) bc.close();
      if (pgmBcRef.current === bc) pgmBcRef.current = null;
    };
  }, []);

  const doCut = () => {
    if (paused) { toast.info('Switcher is paused'); return; }
    const curPgm = pgmRef.current;
    const curPvw = pvwRef.current;
    if (!curPvw || curPvw === curPgm) return;
    clearPendingFade();
    commitTally(curPvw, curPgm);
  };
  const runTransition = (durationMs) => {
    if (paused) { toast.info('Switcher is paused'); return; }
    const fromId = pgmRef.current;
    const toId = pvwRef.current;
    if (!toId || toId === fromId) return;
    clearPendingFade();

    const canCrossfade = Boolean(
      fromId && toId &&
      !String(fromId).startsWith('rtmp-') &&
      !String(toId).startsWith('rtmp-') &&
      getLiveVideoTrack(fromId) &&
      getLiveVideoTrack(toId)
    );

    if (!canCrossfade) {
      setIsFading(true);
      fadeTimerRef.current = setTimeout(() => {
        fadeTimerRef.current = null;
        commitTally(toId, fromId);
        setIsFading(false);
      }, durationMs);
      return;
    }

    // Crossfade the already-playing persistent video layers without touching srcObject
    setIsFading(true);
    setFadeTransition({ fromId, toId, durationMs, active: false });
    fadeRafRef.current.first = requestAnimationFrame(() => {
      fadeRafRef.current.first = 0;
      fadeRafRef.current.second = requestAnimationFrame(() => {
        fadeRafRef.current.second = 0;
        setFadeTransition((prev) => (prev && prev.toId === toId ? { ...prev, active: true } : prev));
      });
    });
    fadeTimerRef.current = setTimeout(() => {
      fadeTimerRef.current = null;
      commitTally(toId, fromId);
      setFadeTransition(null);
      setIsFading(false);
    }, durationMs);
  };
  const doFade = () => runTransition(transSpeed * 500);
  const doAutoTransition = () => runTransition(transSpeed * 250);

  const doVmixAction = async (action, params) => {
    if (!vmixActive) return;
    try { await vmixApi.action(vmixActive, action, params); load(); } catch (e) { console.error(e); }
  };

  const goLive = () => {
    if (paused) {
      toast.info('Resume the switcher before going live');
      return;
    }
    if (timerRef.current) clearInterval(timerRef.current);
    setIsLive(true);
    setElapsed(0);
    timerRef.current = setInterval(() => setElapsed(s => s + 1), 1000);
  };
  const goOff = () => { setIsLive(false); clearInterval(timerRef.current); timerRef.current = null; setElapsed(0); };

  const toggleRecord = () => {
    if (isRecording) {
      setIsRecording(false);
      clearInterval(recTimerRef.current);
      recTimerRef.current = null;
      setRecElapsed(0);
    } else {
      if (recTimerRef.current) clearInterval(recTimerRef.current);
      setIsRecording(true);
      setRecElapsed(0);
      recTimerRef.current = setInterval(() => setRecElapsed(s => s + 1), 1000);
    }
  };

  const toggleFTB = () => {
    const next = !isFTB;
    setIsFTB(next);
    // Drive the clean /output/pgm feed (and any other listeners) — FTB is a
    // program-output state, not just a local button skin.
    productionSocket.emit('switcher:ftb', { fadeToBlack: next });
    try {
      const bc = new BroadcastChannel('pixel_perfect_pgm');
      bc.postMessage({ type: 'ftb', action: 'ftb', fadeToBlack: next });
      bc.close();
    } catch (_) {}
  };
  const toggleFullscreen = () => {
    if (!document.fullscreenElement && containerRef.current) {
      containerRef.current.requestFullscreen().catch(() => {});
    } else if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  };

  const toggleTalkback = () => {
    const next = !talkbackOn;
    setTalkbackOn(next);
    if (talkbackStreamRef.current) {
      talkbackStreamRef.current.getAudioTracks().forEach(t => t.enabled = next);
    }
  };

  const toggleOverlayGraphic = () => {
    const next = { ...overlayData, active: !overlayData.active };
    setOverlayData(next);
    productionSocket.emit('overlay-update', next);
  };
  
  const updateOverlayText = (field, value) => {
    const next = { ...overlayData, [field]: value };
    setOverlayData(next);
    productionSocket.emit('overlay-update', next);
  };

  const copyPgmLink = async () => {
    try {
      const tok = await streamsApi.viewerToken('pgm');
      const url = `${window.location.origin}${tok.path}`;
      await navigator.clipboard.writeText(url);
      toast.success(url, { title: 'Authenticated OBS / vMix PGM link copied (valid 12h)', duration: 5000 });
    } catch (e) {
      toast.error('Could not generate/copy the link — ' + (e.message || 'check clipboard permissions.'));
    }
  };

  const fullscreenPgm = async () => {
    if (!pgmContainerRef.current) return;
    if (document.fullscreenElement === pgmContainerRef.current) {
      document.exitFullscreen().catch(()=>{});
      return;
    }
    
    try {
      if ('getScreenDetails' in window) {
        const screenDetails = await window.getScreenDetails();
        const externalScreen = screenDetails.screens.find(s => s !== screenDetails.currentScreen);
        if (externalScreen) {
          await pgmContainerRef.current.requestFullscreen({ screen: externalScreen }).catch(()=>{});
          return;
        }
      }
      await pgmContainerRef.current.requestFullscreen().catch(()=>{});
    } catch (e) {
      console.warn('Fullscreen API error:', e);
    }
  };

  const openPgmDisplay = () => {
    window.open(`${window.location.origin}/output/pgm`, '_blank');
  };

  const showQR = async (id) => {
    try {
      const d = await devicesApi.qr(id);
      setQrData(d);
    } catch (e) {
      toast.error('Failed to load pairing QR code', { title: e.message });
    }
  };

  const addInput = async () => {
    try {
      const created = await devicesApi.create(addForm);
      setShowAddInput(false);
      setAddForm({ name: '', label: '', group_name: 'Default' });
      await load();
      if (created && created.id) {
        showQR(created.id);
      }
    } catch (e) {
      toast.error('Error creating input', { title: e.message });
    }
  };

  const playMediaFile = async (file) => {
    try {
      const payload = { ...file, transition: 'cut', transitionDuration: 0 };
      productionSocket.emit('media:play', payload);
      await fetch('/api/media/playout/pgm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId: file.id, transition: 'cut', transitionDuration: 0 }),
      });
    } catch (e) {
      console.error('[MEDIA] Failed to play file:', e);
    }
  };
  const deleteInput = async (id) => {
    if (!confirm('Remove this input?')) return;
    try {
      await devicesApi.delete(id);
      await load();
      toast.info('Input removed from the switcher');
    } catch (e) {
      toast.error('Error removing input', { title: e.message });
    }
  };

  const fmtTime = (s) => { const h = Math.floor(s/3600); const m = Math.floor((s%3600)/60); const sec = s%60; return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`; };

  const pgmDevice = devices.find(d => d.id === pgm);
  const pvwDevice = devices.find(d => d.id === pvw);
  const pgmRtmpStream = rtmpStreams.find(s => `rtmp-${s.streamKey}` === pgm);
  const pvwRtmpStream = rtmpStreams.find(s => `rtmp-${s.streamKey}` === pvw);

  // Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Ignore if typing in a field or if a dialog is open
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (qrData || showAddInput || showSettings) return;

      if (paused) return;
      if (e.code === 'Space') { e.preventDefault(); doCut(); return; }
      if (e.code === 'Enter') { e.preventDefault(); doAutoTransition(); return; }

      const num = parseInt(e.key, 10);
      if (!isNaN(num) && num > 0 && num <= devices.length) {
        const targetDevice = devices[num - 1];
        if (e.shiftKey) {
          selectPvw(targetDevice.id);
        } else {
          selectPgm(targetDevice.id);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [devices, pgm, pvw, qrData, showAddInput, showSettings, paused]);

  // Reuse the single Input-card HTTP-FLV decoder on PVW/PGM via captureStream()
  // (avoids 3x duplicate 1080p60/4K decoders and reconnect delay on every cut).
  const detachRtmpFromMonitor = useCallback((refKey) => {
    const existing = rtmpPlayersRef.current[refKey];
    if (existing) {
      try { existing.destroy(); } catch (_) {}
      delete rtmpPlayersRef.current[refKey];
    }
  }, []);

  const attachRtmpToMonitor = useCallback((videoEl, streamKey, refKey) => {
    if (!videoEl || !streamKey) return;
    detachRtmpFromMonitor(refKey);

    const inputEl = rtmpInputElsRef.current[streamKey];
    if (inputEl && typeof inputEl.captureStream === 'function') {
      try {
        let captured = rtmpInputStreamsRef.current[streamKey];
        if (!captured || captured.getVideoTracks().every((t) => t.readyState === 'ended')) {
          captured = inputEl.captureStream();
          rtmpInputStreamsRef.current[streamKey] = captured;
        }
        const videoTrack = captured?.getVideoTracks?.()[0];
        if (videoTrack && videoTrack.readyState === 'live') {
          attachStreamToVideo(videoEl, new MediaStream([videoTrack]), { muted: true });
          return;
        }
      } catch (_) {}
    }

    // Fallback when captureStream() is unsupported or the input decoder isn't warm yet
    if (videoEl.srcObject) {
      try { videoEl.srcObject = null; } catch (_) {}
    }
    const flvUrl = `${window.location.protocol}//${window.location.host}/rtmp-flv/live/${streamKey}.flv`;
    const handle = createLowLatencyFlvPlayer(videoEl, flvUrl);
    if (handle) rtmpPlayersRef.current[refKey] = handle;
  }, [detachRtmpFromMonitor]);

  // Attach RTMP monitor feeds without duplicating decoders once the input video is live.
  useEffect(() => {
    if (pvwRtmpStream && pvwRtmpVideoRef.current) {
      attachRtmpToMonitor(pvwRtmpVideoRef.current, pvwRtmpStream.streamKey, 'pvw-monitor');
    } else {
      detachRtmpFromMonitor('pvw-monitor');
      if (pvwRtmpVideoRef.current?.srcObject) {
        try { pvwRtmpVideoRef.current.srcObject = null; } catch (_) {}
      }
    }
  }, [pvwRtmpStream, rtmpStreamRev, detachRtmpFromMonitor, attachRtmpToMonitor]);

  useEffect(() => {
    if (pgmRtmpStream && pgmRtmpVideoRef.current) {
      attachRtmpToMonitor(pgmRtmpVideoRef.current, pgmRtmpStream.streamKey, 'pgm-monitor');
    } else {
      detachRtmpFromMonitor('pgm-monitor');
      if (pgmRtmpVideoRef.current?.srcObject) {
        try { pgmRtmpVideoRef.current.srcObject = null; } catch (_) {}
      }
    }
  }, [pgmRtmpStream, rtmpStreamRev, detachRtmpFromMonitor, attachRtmpToMonitor]);

  const onlineCount = devices.filter(d => d.is_online).length;
  const inputCount = devices.length + rtmpStreams.length;

  return (
    <div className="prd" ref={containerRef}>
      {/* ── COMMAND BAR ─────────────────────────────────────── */}
      <header className="prd-bar">
        <div className="prd-bar-id">
          <span className="prd-bar-icon"><RadioTower size={18} strokeWidth={1.8} /></span>
          <div className="prd-bar-copy">
            <h1>Production <em>control</em></h1>
            <span className="prd-bar-sub">Live switcher · {onlineCount} of {devices.length} cameras online</span>
          </div>
          <div className="prd-bar-status">
            <span className={`prd-pill ${isLive ? 'is-live' : 'is-idle'}`}>
              <i aria-hidden="true" /> {isLive ? `On air · ${fmtTime(elapsed)}` : 'Standby'}
            </span>
            {isRecording && (
              <span className="prd-pill is-rec"><i aria-hidden="true" /> REC · {fmtTime(recElapsed)}</span>
            )}
          </div>
        </div>

        <div className="prd-bar-actions">
          <button type="button" className="prd-bar-btn" onClick={openPgmDisplay} title="Open the clean program output in a new window for an HDMI display">
            <MonitorPlay size={14} /> Open HDMI display
          </button>
          <button type="button" className="prd-bar-btn" onClick={copyPgmLink} title="Copy the clean program output URL for a vMix web browser input">
            <Link2 size={14} /> Copy vMix link
          </button>
          <button type="button" className="prd-bar-btn" onClick={toggleFullscreen} title="Fullscreen this control room">
            <Maximize2 size={14} /> Fullscreen
          </button>
          <span className="prd-bar-sep" aria-hidden="true" />
          <button
            type="button"
            className={`prd-bar-btn ${talkbackOn ? 'is-talk' : ''}`}
            onClick={toggleTalkback}
            aria-pressed={talkbackOn}
            title="Toggle talkback microphone to cameras"
          >
            {talkbackOn ? <Mic size={14} /> : <MicOff size={14} />}
            {talkbackOn ? 'Talkback on' : 'Talkback off'}
          </button>
          <button
            type="button"
            className={`prd-bar-btn ${paused ? 'is-warn' : ''}`}
            onClick={() => setPaused(p => !p)}
            aria-pressed={paused}
            title={paused ? 'Resume switcher' : 'Pause switcher'}
          >
            {paused ? <Play size={14} /> : <Pause size={14} />}
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button type="button" className="prd-bar-btn prd-bar-iconbtn" onClick={() => setShowSettings(true)} aria-label="Switcher settings" title="Switcher settings">
            <Settings size={15} />
          </button>
        </div>
      </header>

      {/* ── STAGE: PVW / SWITCHER / PGM ─────────────────────── */}
      <div className="prd-stage-wrap">
      <section className="prd-stage" aria-label="Program and preview monitors">
        {/* PREVIEW */}
        <article className="prd-mon is-pvw">
          <header className="prd-mon-head">
            <span className="prd-mon-tag"><i aria-hidden="true" /> PVW · Preview</span>
            <span className="prd-mon-source" title={pvwRtmpStream ? `RTMP: ${pvwRtmpStream.streamKey}` : (pvwDevice?.name || 'Blank')}>
              {pvwRtmpStream ? `RTMP · ${pvwRtmpStream.streamKey}` : (pvwDevice?.name || 'Blank')}
            </span>
          </header>
          <div className="prd-mon-view">
            {devices.map((d) => {
              if (!d.is_online || pvwRtmpStream || pvw !== d.id) return null;
              const track = getLiveVideoTrack(d.id);
              if (!track) return null;
              return (
                <CameraVideo
                  key={`pvw-layer-${d.id}`}
                  track={track}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                    background: '#000',
                    transform: 'translateZ(0)',
                    pointerEvents: 'none',
                    zIndex: 2,
                    opacity: 1,
                  }}
                />
              );
            })}
            <video
              ref={pvwRtmpVideoRef}
              autoPlay
              playsInline
              muted
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                background: '#000',
                pointerEvents: 'none',
                zIndex: pvwRtmpStream ? 3 : 0,
                opacity: pvwRtmpStream ? 1 : 0,
              }}
            />
            {!pvwDevice?.is_online && !pvwRtmpStream && (
              <div className="prd-mon-offline" style={{ zIndex: 4 }}>
                <VideoOff size={24} strokeWidth={1.4} />
                <strong>Preview is dark</strong>
                <span>Click any input to load it on preview.</span>
              </div>
            )}
          </div>
        </article>

        {/* SWITCHER */}
        <section className="prd-switcher pp-panel" aria-label="Transition controls">
          <div className="prd-switcher-head">
            <span><SlidersHorizontal size={13} /> Switcher</span>
            <span className={`prd-switcher-state ${isFading ? 'is-busy' : ''}`}>
              {isFading ? 'Transitioning' : isFTB ? 'Fade to black' : 'Ready'}
            </span>
          </div>
          <div className="prd-switcher-body">
            <div className="prd-trans">
              <button type="button" className="prd-trans-btn is-cut" onClick={doCut} disabled={!pvw} title="Cut preview to program (Space)">
                <Scissors size={15} /> Cut <span className="pp-kbd">Space</span>
              </button>
              <button type="button" className="prd-trans-btn" onClick={doFade} disabled={!pvw} title={`Fade preview to program (${transSpeed * 500}ms)`}>
                <Blend size={14} /> Fade
              </button>
              <button type="button" className="prd-trans-btn" onClick={doAutoTransition} disabled={!pvw} title="Merge preview to program">
                Merge
              </button>
              <button type="button" className="prd-trans-btn" onClick={doAutoTransition} disabled={!pvw} title="Wipe preview to program">
                Wipe
              </button>
              <button type="button" className="prd-trans-btn" onClick={doAutoTransition} disabled={!pvw} title="Cube zoom preview to program">
                CubeZoom
              </button>
              <button type="button" className="prd-trans-btn is-wide is-quick" onClick={doCut} disabled={!pvw} title="Instant cut to program">
                <Zap size={13} /> Quick play
              </button>
              <button type="button" className={`prd-trans-btn is-wide is-ftb ${isFTB ? 'is-active' : ''}`} onClick={toggleFTB} aria-pressed={isFTB} title="Fade to black program output">
                <Square size={11} fill="currentColor" /> {isFTB ? 'Restore from black' : 'Fade to black'}
              </button>
            </div>

            <div className="prd-speed">
              <div className="prd-speed-head">
                <span>Transition speed</span>
                <strong className="mono">{transSpeed}x · {transSpeed * 500}ms</strong>
              </div>
              <div className="prd-speed-grid" role="group" aria-label="Transition speed">
                {[1, 2, 3, 4, 5, 6, 7, 8].map(n => (
                  <button
                    key={n}
                    type="button"
                    className={`prd-speed-btn ${transSpeed === n ? 'active' : ''}`}
                    aria-pressed={transSpeed === n}
                    onClick={() => setTransSpeed(n)}
                    title={`${n}x transition speed (${n * 500}ms)`}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <div className="prd-tbar" aria-hidden="true" title="T-bar">
                <span className="prd-tbar-fill" />
                <span className="prd-tbar-knob" />
              </div>
            </div>
          </div>
        </section>

        {/* PROGRAM */}
        <article className="prd-mon is-pgm">
          <header className="prd-mon-head">
            <span className="prd-mon-tag"><i aria-hidden="true" /> PGM · Program</span>
            <span className="prd-mon-source" title={pgmRtmpStream ? `RTMP: ${pgmRtmpStream.streamKey}` : (pgmDevice?.name || 'Blank')}>
              {pgmRtmpStream ? `RTMP · ${pgmRtmpStream.streamKey}` : (pgmDevice?.name || 'Blank')}
            </span>
            <div className="prd-mon-head-actions">
              <button type="button" className="prd-mon-hbtn" onClick={openPgmDisplay} title="Open program in a new window for extended monitors" aria-label="Open program in new window">
                <ExternalLink size={13} />
              </button>
              <button type="button" className="prd-mon-hbtn" onClick={fullscreenPgm} title="Fullscreen program (can target a secondary monitor)" aria-label="Fullscreen program">
                <Maximize2 size={13} />
              </button>
            </div>
          </header>
          <div className="prd-mon-view" ref={pgmContainerRef}>
            <style dangerouslySetInnerHTML={{ __html: `video::-webkit-media-controls { display: none !important; }` }} />
            {devices.map((d) => {
              if (!d.is_online) return null;
              const isIncoming = fadeTransition && fadeTransition.toId === d.id;
              const isOutgoing = fadeTransition && fadeTransition.fromId === d.id;
              const isActivePgm = !pgmRtmpStream && pgm === d.id;
              if (!isActivePgm && !isIncoming && !isOutgoing) return null;
              const track = getLiveVideoTrack(d.id);
              if (!track) return null;
              const zIndex = isIncoming ? 3 : 2;
              const opacity = isIncoming ? (fadeTransition.active ? 1 : 0) : 1;
              const transition = isIncoming && fadeTransition.active
                ? `opacity ${fadeTransition.durationMs}ms ease`
                : 'none';
              return (
                <CameraVideo
                  key={`pgm-layer-${d.id}`}
                  track={track}
                  videoRefCb={(el) => {
                    if (el) pgmVideoRefs.current[d.id] = el;
                    else delete pgmVideoRefs.current[d.id];
                  }}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                    background: '#000',
                    transform: 'translateZ(0)',
                    willChange: 'opacity',
                    pointerEvents: 'none',
                    zIndex,
                    opacity,
                    transition,
                  }}
                />
              );
            })}
            <video
              ref={pgmRtmpVideoRef}
              autoPlay
              playsInline
              muted
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                background: '#000',
                pointerEvents: 'none',
                zIndex: pgmRtmpStream ? 4 : 0,
                opacity: pgmRtmpStream ? 1 : 0,
              }}
            />
            {!pgmDevice?.is_online && !pgmRtmpStream && (
              <div className="prd-mon-offline" style={{ zIndex: 5 }}>
                <VideoOff size={24} strokeWidth={1.4} />
                <strong>Program is dark</strong>
                <span>Load a source on preview, then take it to air.</span>
              </div>
            )}
            {isLive && (
              <div className="prd-pgm-air"><i aria-hidden="true" /> LIVE {fmtTime(elapsed)}</div>
            )}
            <div className={`prd-lower3 ${overlayData.active ? 'is-on' : ''}`} aria-hidden={!overlayData.active}>
              <div className="prd-lower3-title">{overlayData.title}</div>
              <div className="prd-lower3-sub">{overlayData.subtitle}</div>
            </div>
          </div>
        </article>
      </section>
      </div>

      {/* ── UTILITY ROW ─────────────────────────────────────── */}
      <div className="prd-util">
        <div className="prd-util-left">
          <span className="prd-bars" aria-hidden="true">
            <i style={{ background: '#c9cdd4' }} />
            <i style={{ background: '#e8d84a' }} />
            <i style={{ background: '#62d8d8' }} />
            <i style={{ background: '#6fdd7f' }} />
            <i style={{ background: '#df6cd8' }} />
            <i style={{ background: '#f25f58' }} />
            <i style={{ background: '#5a8df5' }} />
          </span>
          <span className="prd-hints">
            <span className="pp-kbd">Space</span> Cut
            <span className="pp-kbd">Enter</span> Auto
            <span className="pp-kbd">1–9</span> PGM
            <span className="pp-kbd">Shift</span>+<span className="pp-kbd">1–9</span> PVW
          </span>
        </div>
        <div className="prd-util-right">
          <button type="button" className={`prd-tool-btn ${showOverlayMixer ? 'is-active' : ''}`} onClick={() => setShowOverlayMixer(a => !a)} aria-expanded={showOverlayMixer}>
            <Layers size={14} /> Graphics
          </button>
          <button type="button" className={`prd-tool-btn ${showAudioMixer ? 'is-active' : ''}`} onClick={() => setShowAudioMixer(a => !a)} aria-expanded={showAudioMixer}>
            <Volume2 size={14} /> Audio mixer
          </button>
        </div>
      </div>

      {/* ── LOWER THIRD MIXER ───────────────────────────────── */}
      {showOverlayMixer && (
        <section className="prd-l3 pp-panel" aria-label="Lower third graphic">
          <div className="prd-l3-label">
            <span className="prd-l3-icon"><Layers size={15} /></span>
            <div>
              <strong>Lower third</strong>
              <span className="mono">Overlay graphic · program</span>
            </div>
          </div>
          <div className="prd-l3-fields">
            <div className="pp-field">
              <label htmlFor="prd-l3-title">Title</label>
              <input id="prd-l3-title" type="text" className="pp-input" value={overlayData.title} onChange={(e) => updateOverlayText('title', e.target.value)} placeholder="Main title" />
            </div>
            <div className="pp-field">
              <label htmlFor="prd-l3-sub">Subtitle</label>
              <input id="prd-l3-sub" type="text" className="pp-input" value={overlayData.subtitle} onChange={(e) => updateOverlayText('subtitle', e.target.value)} placeholder="Subtitle" />
            </div>
          </div>
          <button type="button" className={`prd-l3-toggle ${overlayData.active ? 'is-on' : ''}`} onClick={toggleOverlayGraphic} aria-pressed={overlayData.active}>
            {overlayData.active ? <><EyeOff size={14} /> Hide graphic</> : <><Eye size={14} /> Show graphic</>}
          </button>
        </section>
      )}

      {/* ── INPUTS ──────────────────────────────────────────── */}
      <section className="prd-inputs pp-panel" aria-label="Switcher inputs">
        <div className="prd-sec-head">
          <div className="prd-sec-title">
            <Clapperboard size={15} />
            <h2>Inputs</h2>
            <span className="prd-sec-count">{inputCount} source{inputCount === 1 ? '' : 's'}</span>
            <span className="prd-legend" aria-hidden="true">
              <span><i className="pgm" /> PGM</span>
              <span><i className="pvw" /> PVW</span>
              <span><i /> Idle</span>
            </span>
          </div>
          <button type="button" className="pp-cta pp-cta-sm" onClick={() => setShowAddInput(true)}>
            <Plus size={14} /> Add input
          </button>
        </div>

        <div className="prd-input-grid">
          {devices.map((d, i) => {
            const tally = pgm === d.id ? 'is-pgm' : pvw === d.id ? 'is-pvw' : 'is-idle';
            return (
              <article key={d.id} className={`prd-input ${tally}`}>
                <div className="prd-input-head" onClick={() => selectPvw(d.id)} title="Click to send to preview">
                  <div className="prd-input-id">
                    <span className="prd-input-num mono">{i + 1}</span>
                    <span className="prd-input-name">{d.name}</span>
                    {tally === 'is-pgm' && <span className="prd-input-tally is-pgm">PGM</span>}
                    {tally === 'is-pvw' && <span className="prd-input-tally is-pvw">PVW</span>}
                  </div>
                  <div className="prd-input-head-actions">
                    <button type="button" className="prd-input-hbtn" onClick={(e) => { e.stopPropagation(); showQR(d.id); }} title="Pair a phone as this camera (QR)" aria-label={`Show pairing QR for ${d.name}`}>
                      <QrCode size={13} />
                    </button>
                    <button type="button" className="prd-input-hbtn is-danger" onClick={(e) => { e.stopPropagation(); deleteInput(d.id); }} title="Remove this input" aria-label={`Remove ${d.name}`}>
                      <X size={13} />
                    </button>
                  </div>
                </div>

                <div className="prd-input-view" onClick={() => selectPvw(d.id)} onDoubleClick={() => selectPgm(d.id)} title="Click to preview · Double-click to cut to program">
                  {d.is_online ? (
                    <CameraVideo
                      track={getLiveVideoTrack(d.id)}
                      videoRefCb={(el) => {
                        if (el) videoRefs.current[d.id] = el;
                        else delete videoRefs.current[d.id];
                      }}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <div className="prd-input-offline">
                      <VideoOff size={20} strokeWidth={1.4} />
                      <strong>Offline</strong>
                      <span>No camera signal</span>
                    </div>
                  )}
                </div>

                {!!d.is_online && (
                  <div className="prd-input-remote">
                    <button type="button" className="prd-input-rbtn" onClick={() => productionSocket.emit('camera-cmd', { deviceId: d.id, cmd: 'flip' })} title="Flip camera" aria-label={`Flip ${d.name} camera`}>
                      <FlipHorizontal2 size={13} />
                    </button>
                    <button type="button" className="prd-input-rbtn" onClick={() => productionSocket.emit('camera-cmd', { deviceId: d.id, cmd: 'torch' })} title="Toggle torch" aria-label={`Toggle ${d.name} torch`}>
                      <Flashlight size={13} />
                    </button>
                    <button type="button" className="prd-input-rbtn" onClick={() => productionSocket.emit('camera-cmd', { deviceId: d.id, cmd: 'mute' })} title="Toggle mute" aria-label={`Toggle ${d.name} mute`}>
                      <VolumeX size={13} />
                    </button>
                  </div>
                )}

                <div className="prd-input-foot">
                  <button type="button" className="prd-inbtn is-go" onClick={() => selectPgm(d.id)} title="Take to program">GO</button>
                  <button type="button" className={`prd-inbtn ${pgm === d.id ? 'is-cut' : ''}`} onClick={() => selectPgm(d.id)} title="Cut to program">Cut</button>
                  <button type="button" className="prd-inbtn" onClick={() => { selectPvw(d.id); setTimeout(doCut, transSpeed * 500); }} title={`Preview and cut after ${transSpeed * 500}ms`}>Fade</button>
                  <button type="button" className="prd-inbtn prd-inbtn-icon" onClick={() => selectPvw(d.id)} title="Send to preview" aria-label={`Send ${d.name} to preview`}>
                    <Settings size={13} />
                  </button>
                </div>
              </article>
            );
          })}

          {/* RTMP stream inputs (DJI Pocket 3, GoPro, etc.) */}
          {rtmpStreams.map((stream) => {
            const rtmpKey = `rtmp-${stream.streamKey}`;
            const tally = pgm === rtmpKey ? 'is-pgm' : pvw === rtmpKey ? 'is-pvw' : 'is-idle';
            return (
              <article key={rtmpKey} className={`prd-input is-rtmp ${tally}`}>
                <div className="prd-input-head" onClick={() => selectPvw(rtmpKey)} title="Click to send to preview">
                  <div className="prd-input-id">
                    <span className="prd-rtmp-dot" aria-hidden="true" />
                    <span className="prd-input-name">{stream.streamKey}</span>
                    {tally === 'is-pgm' && <span className="prd-input-tally is-pgm">PGM</span>}
                    {tally === 'is-pvw' && <span className="prd-input-tally is-pvw">PVW</span>}
                  </div>
                  <span className="prd-rtmp-tag mono">RTMP</span>
                </div>
                <div className="prd-input-view" onClick={() => selectPvw(rtmpKey)} onDoubleClick={() => selectPgm(rtmpKey)} title="Click to preview · Double-click to cut to program">
                  <video
                    ref={el => {
                      if (el) {
                        rtmpInputElsRef.current[stream.streamKey] = el;
                        if (!rtmpPlayersRef.current[stream.streamKey]) {
                          const flvUrl = `${window.location.protocol}//${window.location.host}/rtmp-flv/live/${stream.streamKey}.flv`;
                          console.log('[RTMP] Initializing player for:', flvUrl);
                          const handle = createLowLatencyFlvPlayer(el, flvUrl, {
                            onError: (type, detail, info, errorDetails) => {
                              console.error('[RTMP Player Error]', type, detail, info);
                              if (detail === errorDetails?.DECODE_ERROR) {
                                toast.error('Your camera might be using H.265. Please change it to H.264 in the DJI app settings.', { title: 'RTMP decode error' });
                              }
                            },
                          });
                          if (handle) rtmpPlayersRef.current[stream.streamKey] = handle;
                        }
                      }
                    }}
                    onLoadedData={() => setRtmpStreamRev((r) => r + 1)}
                    autoPlay
                    playsInline
                    muted
                    disablePictureInPicture
                    disableRemotePlayback
                    style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                  />
                  <span className="prd-rtmp-badge mono">RTMP</span>
                </div>
                <div className="prd-input-foot">
                  <button type="button" className="prd-inbtn is-go" onClick={() => selectPgm(rtmpKey)} title="Take to program">GO</button>
                  <button type="button" className={`prd-inbtn ${pgm === rtmpKey ? 'is-cut' : ''}`} onClick={() => selectPgm(rtmpKey)} title="Cut to program">Cut</button>
                  <button type="button" className="prd-inbtn" onClick={() => { selectPvw(rtmpKey); setTimeout(doCut, transSpeed * 500); }} title={`Preview and cut after ${transSpeed * 500}ms`}>Fade</button>
                  <button type="button" className="prd-inbtn prd-inbtn-icon" onClick={() => selectPvw(rtmpKey)} title="Send to preview" aria-label={`Send ${stream.streamKey} to preview`}>
                    <Settings size={13} />
                  </button>
                </div>
              </article>
            );
          })}

          {devices.length === 0 && rtmpStreams.length === 0 && (
            <div className="prd-input-empty">
              <Clapperboard size={22} strokeWidth={1.4} />
              <strong>No inputs yet</strong>
              <span>Add a camera or pair a phone to start switching.</span>
              <button type="button" className="pp-cta pp-cta-sm" onClick={() => setShowAddInput(true)}>
                <Plus size={14} /> Add input
              </button>
            </div>
          )}
        </div>
      </section>

      {/* ── SOURCE MONITOR ──────────────────────────────────── */}
      <section className="prd-sources pp-panel" aria-label="Source monitor">
        <div className="prd-sec-head">
          <div className="prd-sec-title">
            <MonitorPlay size={15} />
            <h2>Source monitor</h2>
            <span className="prd-sec-count">{onlineCount} live camera{onlineCount === 1 ? '' : 's'} · {mediaFiles.length} media file{mediaFiles.length === 1 ? '' : 's'}</span>
          </div>
          <span className="prd-sec-note">Click <strong>Play to PGM</strong> to push a media file straight to program.</span>
        </div>

        <div className="prd-sources-grid">
          {devices.map((d, index) => (
            <div
              key={`source-camera-${d.id}`}
              className="prd-source"
              role="button"
              tabIndex={0}
              onClick={() => selectPvw(d.id)}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectPvw(d.id); } }}
              title={`Send ${d.name} to preview`}
            >
              <div className="prd-source-head">
                <span className="prd-source-name"><Video size={12} /> CAM {index + 1} · {d.name}</span>
                <span className={`prd-source-state ${d.is_streaming ? 'is-on' : ''}`}><i aria-hidden="true" /> {d.is_streaming ? (d.transport_type === 'relay' ? 'Live · TURN' : 'Live') : d.is_online ? 'Standby' : 'Offline'}</span>
              </div>
              <div className="prd-source-view">
                {d.is_online ? (
                  <CameraVideo
                    track={getLiveVideoTrack(d.id)}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  <div className="prd-source-empty"><VideoOff size={16} strokeWidth={1.5} /> No camera feed</div>
                )}
              </div>
              <div className="prd-source-foot mono">
                {d.is_streaming
                  ? `${d.stream_resolution || 'Live'}${d.stream_fps ? ` · ${Math.round(d.stream_fps)} fps` : ''}${d.stream_bitrate ? ` · ${d.stream_bitrate} kbps` : ''}`
                  : d.is_online
                    ? (getLiveVideoTrack(d.id) ? `${d.stream_resolution || 'Connected'}${d.stream_fps ? ` · ${Math.round(d.stream_fps)} fps` : ''}` : 'Preview standby · tap Start on phone')
                    : 'Waiting for camera'}
              </div>
            </div>
          ))}

          {[{ id: 3010, name: 'MP1' }, { id: 3020, name: 'MP2' }].map(mp => (
            <div key={`source-${mp.id}`} className="prd-source is-mp">
              <div className="prd-source-head">
                <span className="prd-source-name"><Film size={12} /> {mp.name} · ATEM media</span>
                <span className="prd-source-state">Player</span>
              </div>
              <div className="prd-source-view">
                <div className="prd-mp-info">
                  <Film size={17} strokeWidth={1.4} />
                  <strong>{mediaFiles.length ? `${mediaFiles.length} file${mediaFiles.length === 1 ? '' : 's'} ready` : 'No media files'}</strong>
                  <span>{mp.name} · ATEM media player</span>
                </div>
              </div>
              <div className="prd-source-foot mono">ATEM media pool</div>
            </div>
          ))}

          {mediaFiles.slice(0, 8).map(file => (
            <div key={`source-media-${file.id}`} className="prd-source">
              <div className="prd-source-head">
                <span className="prd-source-name">
                  {file.type === 'image' ? <ImageIcon size={12} /> : <Film size={12} />}
                  <span className="prd-source-file" title={file.name}>{file.name}</span>
                </span>
              </div>
              <div className="prd-source-view">
                {file.url && file.type === 'video' && <video src={file.url} muted preload="metadata" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
                {file.url && file.type === 'image' && <img src={file.url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
                {!file.url && <div className="prd-source-empty">No preview</div>}
                {file.type && <span className="prd-source-type mono">{file.type}</span>}
              </div>
              <button type="button" className="prd-media-btn" onClick={() => playMediaFile(file)} title={`Play ${file.name} to program`}>
                <Play size={11} fill="currentColor" /> Play to PGM
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* ── AUDIO MIXER ─────────────────────────────────────── */}
      {showAudioMixer && (
        <section className="prd-audio pp-panel" aria-label="Audio mixer">
          <div className="prd-sec-head">
            <div className="prd-sec-title">
              <Volume2 size={15} />
              <h2>Audio mixer</h2>
              <span className="prd-sec-count">Level preview · master bus</span>
            </div>
            <button type="button" className="pp-icon-btn prd-audio-close" onClick={() => setShowAudioMixer(false)} aria-label="Close audio mixer">
              <X size={15} />
            </button>
          </div>
          <div className="prd-audio-strips">
            {devices.map((d, i) => (
              <div key={d.id} className="prd-strip" title={d.name}>
                <div className="prd-strip-bar">
                  <span style={{ height: `${[68, 54, 76, 62, 48, 72][i % 6]}%`, background: pgm === d.id ? '#ff5b52' : '#4ade80' }} />
                </div>
                <span className="prd-strip-label mono">{i + 1}</span>
              </div>
            ))}
            <div className="prd-strip is-master" title="Master output">
              <div className="prd-strip-bar">
                <span style={{ height: '75%', background: '#ffb454' }} />
              </div>
              <span className="prd-strip-label mono">Master</span>
            </div>
          </div>
        </section>
      )}

      {/* ── TRANSPORT + TELEMETRY ───────────────────────────── */}
      <footer className="prd-transport">
        <div className="prd-transport-actions">
          <button
            type="button"
            className={`prd-act ${isRecording ? 'is-rec is-active' : ''}`}
            onClick={toggleRecord}
            title={isRecording ? 'Stop recording' : 'Start recording'}
          >
            {isRecording
              ? <><Square size={11} fill="currentColor" /> REC {fmtTime(recElapsed)}</>
              : <><Circle size={11} fill="currentColor" className="prd-rec-ico" /> Record</>}
          </button>
          <span
            className={`prd-act prd-act-static ${rtmpStatus?.enabled ? 'is-blue' : ''}`}
            title={rtmpStatus?.enabled ? `RTMP ingest active: ${rtmpStatus.rtmpUrl}` : 'RTMP ingest disabled (set ENABLE_RTMP=true)'}
          >
            <Radio size={14} /> {rtmpStatus?.enabled ? `RTMP · ${rtmpStreams.length} live` : 'RTMP off'}
          </span>
          <button
            type="button"
            className={`prd-act ${atemStatus?.connected ? 'is-on' : ''}`}
            title={atemStatus?.connected ? `Blackmagic ${atemStatus.model || 'ATEM'} online — click to open controls` : 'Blackmagic ATEM standby — click to open controls'}
            onClick={() => window.open('/atem', '_blank')}
          >
            <Cable size={14} /> {atemStatus?.connected ? `ATEM · ${atemStatus.model || 'Online'}` : 'ATEM standby'}
          </button>
          <button
            type="button"
            className={`prd-act ${isLive ? 'is-live' : ''}`}
            onClick={isLive ? goOff : goLive}
            title={isLive ? 'Stop the live stream' : 'Start the live stream'}
          >
            {isLive
              ? <><Square size={10} fill="currentColor" /> LIVE {fmtTime(elapsed)}</>
              : <><RadioTower size={14} /> Go live</>}
          </button>
        </div>

        <div className="prd-transport-stats" aria-label="Performance telemetry">
          <div className="prd-stat is-accent">
            <span>Output</span>
            <strong>{pgmDevice?.stream_resolution || '1080p29.97'}</strong>
          </div>
          <div className="prd-stat">
            <span>EX FPS</span>
            <strong>{pgmDevice?.stream_fps || 30}</strong>
          </div>
          <div className="prd-stat">
            <span>Render</span>
            <strong>{isFading ? 'Transition' : 'Ready'}</strong>
          </div>
          <div className="prd-stat">
            <span>Source</span>
            <strong>{pgmDevice?.is_online ? 'Live' : 'Standby'}</strong>
          </div>
          <div className="prd-stat">
            <span>Switcher</span>
            <strong>{paused ? 'Paused' : 'Ready'}</strong>
          </div>
          <div className="prd-stat">
            <span>Total inputs</span>
            <strong>{inputCount}</strong>
          </div>
        </div>
      </footer>

      {/* ── FADE TO BLACK ───────────────────────────────────── */}
      {isFTB && createPortal(
        <button type="button" className="prd-ftb" onClick={toggleFTB} aria-label="Restore from fade to black">
          <span className="prd-ftb-eyebrow"><i aria-hidden="true" /> Fade to black</span>
          <strong>Program output is blacked out</strong>
          <small>Click anywhere to restore the program feed.</small>
        </button>,
        document.body
      )}

      {/* ── QR PAIRING MODAL ────────────────────────────────── */}
      <Modal
        open={!!qrData}
        onClose={() => setQrData(null)}
        eyebrow="Mobile camera"
        title="Scan to pair"
        footer={<button type="button" className="pp-cta" onClick={() => setQrData(null)}>Close</button>}
      >
        {qrData && (
          <div className="prd-qr">
            <img src={qrData.qr} alt="QR code to pair phone camera" />
            <span className="prd-qr-token mono">{qrData.pairing_token}</span>
            <p>Scan this QR code with your phone camera to stream straight from Chrome or Safari over 4G/5G — no app installation required.</p>
            {qrData.warning && (
              <p style={{ color: '#fbbf24', fontSize: '.78rem' }}>{qrData.warning}</p>
            )}
            {qrData.camera_url && (
              <>
                <span className="prd-qr-url mono">{qrData.camera_url}</span>
                <a href={qrData.camera_url} target="_blank" rel="noreferrer" className="pp-cta">
                  <ExternalLink size={14} /> Open browser camera
                </a>
              </>
            )}
          </div>
        )}
      </Modal>

      {/* ── ADD INPUT MODAL ─────────────────────────────────── */}
      <Modal
        open={showAddInput}
        onClose={() => setShowAddInput(false)}
        eyebrow="Switcher inputs"
        title="Add input"
        size="sm"
        footer={(
          <>
            <button type="button" className="pp-cta-ghost" onClick={() => setShowAddInput(false)}>Cancel</button>
            <button type="button" className="pp-cta" onClick={addInput} disabled={!addForm.name.trim()}>
              <Plus size={15} /> Create input
            </button>
          </>
        )}
      >
        <div className="prd-modal-fields">
          <div className="pp-field">
            <label htmlFor="prd-add-name">Name</label>
            <input
              id="prd-add-name"
              className="pp-input"
              value={addForm.name}
              onChange={e => setAddForm({ ...addForm, name: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter' && addForm.name.trim()) addInput(); }}
              placeholder="Camera 1"
              autoFocus
            />
          </div>
          <div className="pp-field">
            <label htmlFor="prd-add-label">Label</label>
            <input
              id="prd-add-label"
              className="pp-input"
              value={addForm.label}
              onChange={e => setAddForm({ ...addForm, label: e.target.value })}
              placeholder="Main hall"
            />
          </div>
          <div className="pp-field">
            <label htmlFor="prd-add-group">Group</label>
            <input
              id="prd-add-group"
              className="pp-input"
              value={addForm.group_name}
              onChange={e => setAddForm({ ...addForm, group_name: e.target.value })}
            />
          </div>
          <p className="prd-modal-note">A pairing QR code opens right after the input is created.</p>
        </div>
      </Modal>

      {/* ── SETTINGS MODAL ──────────────────────────────────── */}
      <Modal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        eyebrow="Control room"
        title="Switcher settings"
        size="sm"
        footer={<button type="button" className="pp-cta" onClick={() => setShowSettings(false)}>Close</button>}
      >
        <div className="prd-setting-list">
          <div className="prd-setting-row">
            <span>Transition speed</span>
            <strong className="is-accent">{transSpeed}x · {transSpeed * 500}ms</strong>
          </div>
          <div className="prd-setting-row">
            <span>Total inputs</span>
            <strong>{devices.length}</strong>
          </div>
          <div className="prd-setting-row">
            <span>Cameras online</span>
            <strong className="is-accent">{onlineCount}</strong>
          </div>
          <div className="prd-setting-row">
            <span>vMix connections</span>
            <strong>{vmixConns.length}</strong>
          </div>
        </div>
        <div className="prd-shortcuts">
          <span className="prd-shortcuts-title mono">Keyboard</span>
          <div className="prd-shortcuts-grid">
            <span><span className="pp-kbd">Space</span> Cut</span>
            <span><span className="pp-kbd">Enter</span> Auto transition</span>
            <span><span className="pp-kbd">1–9</span> Cut input to PGM</span>
            <span><span className="pp-kbd">Shift</span> + <span className="pp-kbd">1–9</span> PVW</span>
          </div>
        </div>
      </Modal>
    </div>
  );
}
