import { useEffect, useRef, useState, useCallback } from 'react';
import { useSearchParams, useParams } from 'react-router-dom';
import { signalingSocket, productionSocket, createScopedSocket } from '../socket';
import { getIceConfig, applyReceiverQuality, forceSdpBandwidth } from '../webrtc';
import { createLowLatencyFlvPlayer } from '../media/flvPlayer';
import { devicesApi, rtmpApi } from '../api/client';
import BroadcastGraphicItem from '../components/BroadcastGraphicsOverlay';

/* ═══════════════════════════════════════════════════════════
   PROGRAM OUTPUT (PGM) — Clean Live Broadcast Feed
   ═══════════════════════════════════════════════════════════
   Pure clean feed for live output. Only renders:
   - Camera video (WebRTC pgm-master relay from Production / RTMP)
   - Broadcast graphics overlays
   - Media playout (video/image/audio)
   - Fade to Black
   NO HUD, NO borders, NO text, NO background — just the feed.
   ═══════════════════════════════════════════════════════════ */

const RELAY_KEY = 'pgm-master';

function normalizePgmId(value) {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  if (!str || str === 'null' || str === 'undefined' || str === 'pgm') return null;
  return str;
}

export default function ProgramOutput() {
  const { id: routeId } = useParams();
  const [searchParams] = useSearchParams();
  const urlPgm = searchParams.get('pgm');
  const storedPgm = (() => {
    try { return localStorage.getItem('pixel_current_pgm'); } catch (_) { return null; }
  })();

  const initialPgm = normalizePgmId(routeId) || normalizePgmId(urlPgm) || normalizePgmId(storedPgm);
  const isolatedCameraId = (() => {
    const clean = normalizePgmId(routeId);
    if (!clean || clean.startsWith('rtmp-')) return null;
    return clean;
  })();
  const viewerToken = (searchParams.get('vt') || '').trim();
  const targetRoom = isolatedCameraId ? `camera-${isolatedCameraId}` : RELAY_KEY;
  const sigSockRef = useRef(signalingSocket);
  const prodSockRef = useRef(productionSocket);
  const [rejectedMsg, setRejectedMsg] = useState('');
  const [pgmId, setPgmId] = useState(initialPgm);
  const [devices, setDevices] = useState([]);
  const [rtmpStreams, setRtmpStreams] = useState([]);
  const [fadeToBlack, setFadeToBlack] = useState(false);

  // Live Media Playout with CUT / FADE Transitions
  const [liveMedia, setLiveMedia] = useState(null);
  const [mediaError, setMediaError] = useState(false);
  const [mediaOpacity, setMediaOpacity] = useState(1);
  const [mediaTransitionDuration, setMediaTransitionDuration] = useState(600);
  const mediaFadeTimeout = useRef(null);

  useEffect(() => {
    setMediaError(false);
  }, [liveMedia]);

  // Live Broadcast Graphics Overlays
  const [liveGraphics, setLiveGraphics] = useState({});
  const [logoBug, setLogoBug] = useState(null);
  const [legacyOverlay, setLegacyOverlay] = useState({ active: false, title: '', subtitle: '' });

  // Video element refs
  const rootRef = useRef(null);
  const videoRefs = useRef({});
  const rtmpVideoRefs = useRef({});
  const rtmpPlayers = useRef({});
  const rtmpChasers = useRef({});
  const mediaVideoRef = useRef(null);

  // WebRTC relay internals — a single pgm-master relay from Production.
  // ProgramOutput never connects directly to camera rooms.
  const relayPcRef = useRef(null);
  const relayStreamRef = useRef(null);
  const relayFromIdRef = useRef('');
  const relayOfferSdpRef = useRef('');
  const iceQueuesRef = useRef([]);
  const offerChainRef = useRef(Promise.resolve());
  const relayRequestTimerRef = useRef(null);
  const relayLastRequestAtRef = useRef(0);
  const relayLastTimeRef = useRef(-1);
  const relayLastFrameAtRef = useRef(0);
  const relayStallCountRef = useRef(0);
  const videoUnlockedRef = useRef(false);
  const mountedRef = useRef(true);

  const pgmIdRef = useRef(pgmId);
  pgmIdRef.current = pgmId;
  const devicesRef = useRef(devices);
  devicesRef.current = devices;

  // ── Attach the relay stream to the primary element (frames first, audio after gesture) ──
  const attachRelayStream = useCallback((stream) => {
    const el = videoRefs.current[RELAY_KEY];
    if (!el || !stream) return;
    try { el.playsInline = true; } catch (_) {}
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    if (videoUnlockedRef.current) {
      el.muted = false;
      const p = el.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // Unmuted autoplay blocked — keep frames running muted; next gesture unmutes
          el.muted = true;
          el.play().catch(() => {});
        });
      }
    } else {
      el.muted = true;
      el.play().catch(() => {});
    }
  }, []);

  // ── Tear down the relay PC (identity-safe so old PCs never remove new ones) ──
  const teardownRelay = useCallback((expectedPc = null) => {
    const pc = relayPcRef.current;
    if (expectedPc && pc !== expectedPc) return;
    if (pc) {
      try { pc.onicecandidate = null; } catch (_) {}
      try { pc.ontrack = null; } catch (_) {}
      try { pc.onconnectionstatechange = null; } catch (_) {}
      try { pc.oniceconnectionstatechange = null; } catch (_) {}
      if (pc.__discTimer) { clearTimeout(pc.__discTimer); pc.__discTimer = null; }
      if (pc.__iceFailTimer) { clearTimeout(pc.__iceFailTimer); pc.__iceFailTimer = null; }
      try { pc.close(); } catch (_) {}
      relayPcRef.current = null;
      relayOfferSdpRef.current = '';
      relayFromIdRef.current = '';
    }
    iceQueuesRef.current = [];
  }, []);

  // ── Ask Production (or isolated camera) for a fresh offer ──
  const requestRelayOffer = useCallback((force = false) => {
    const sigSock = sigSockRef.current;
    if (!sigSock?.connected) return;
    const now = Date.now();
    if (!force && now - relayLastRequestAtRef.current < 1500) return;
    relayLastRequestAtRef.current = now;
    sigSock.emit('join-room', { roomId: targetRoom });
    sigSock.emit('request-offer', { roomId: targetRoom });
  }, [targetRoom]);

  const scheduleRelayRequest = useCallback((delay = 500) => {
    if (relayRequestTimerRef.current) return;
    relayRequestTimerRef.current = setTimeout(() => {
      relayRequestTimerRef.current = null;
      if (!mountedRef.current) return;
      const pc = relayPcRef.current;
      const state = pc?.connectionState;
      if (pc && (state === 'connected' || state === 'connecting' || state === 'new')) return;
      requestRelayOffer(true);
    }, delay);
  }, [requestRelayOffer]);

  // ── Accept an offer from Production relay or isolated camera (serialized; later offers supersede) ──
  const processRelayOffer = useCallback(async (payload) => {
    const { fromId, sdp, streamId, deviceId } = payload || {};
    const key = streamId || deviceId || '';
    const expectedKey = isolatedCameraId || RELAY_KEY;
    if (key && key !== expectedKey) return;
    if (!fromId || !sdp) return;
    const offer = typeof sdp === 'string' ? { type: 'offer', sdp } : sdp;
    if (!offer || typeof offer.sdp !== 'string' || offer.sdp.length < 20) return;

    const current = relayPcRef.current;
    if (current && current.__offerSdp === offer.sdp) {
      if (current.localDescription && current.signalingState === 'stable') {
        if (sigSockRef.current?.connected) {
          sigSockRef.current.emit('answer', {
            targetId: current.__fromId || fromId,
            sdp: current.localDescription,
            streamId: expectedKey,
          });
        }
        return;
      }
    }

    teardownRelay();
    if (!mountedRef.current) return;

    let pc = null;
    try {
      const iceConfig = await getIceConfig(viewerToken ? { token: viewerToken } : undefined);
      if (!mountedRef.current) return;
      pc = new RTCPeerConnection(iceConfig);
      pc.__offerSdp = offer.sdp;
      pc.__fromId = fromId;
      pc.__answeredAt = 0;
      pc.__discTimer = null;
      pc.__iceFailTimer = null;
      relayPcRef.current = pc;
      relayFromIdRef.current = fromId;
      relayOfferSdpRef.current = offer.sdp;
      relayStallCountRef.current = 0;
      relayLastTimeRef.current = -1;

      pc.ontrack = (e) => {
        if (relayPcRef.current !== pc) return;
        const track = e.track;
        if (!track) return;
        let stream = e.streams && e.streams[0] ? e.streams[0] : null;
        if (!stream) {
          stream = relayStreamRef.current || new MediaStream();
          if (!stream.getTracks().includes(track)) stream.addTrack(track);
        } else if (!stream.getTracks().includes(track)) {
          try { stream.addTrack(track); } catch (_) {}
        }
        relayStreamRef.current = stream;
        try { track.enabled = true; } catch (_) {}
        if (track.kind === 'video') {
          try { track.contentHint = 'motion'; } catch (_) {}
          track.onunmute = () => {
            if (relayPcRef.current !== pc) return;
            attachRelayStream(relayStreamRef.current || stream);
          };
          track.onended = () => {
            if (relayPcRef.current !== pc) return;
            teardownRelay(pc);
            scheduleRelayRequest(400);
          };
        }
        attachRelayStream(stream);
      };

      pc.onicecandidate = (e) => {
        if (relayPcRef.current !== pc) return;
        if (e.candidate && sigSockRef.current?.connected) {
          sigSockRef.current.emit('ice-candidate', {
            targetId: relayFromIdRef.current || fromId,
            candidate: e.candidate,
            streamId: isolatedCameraId || RELAY_KEY,
          });
        }
      };

      pc.onicecandidateerror = (e) => {
        if (e.errorCode !== 701) {
          console.warn('[PGM] ICE candidate error:', e.errorCode, e.errorText);
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (relayPcRef.current !== pc) return;
        const ice = pc.iceConnectionState;
        if (ice === 'failed') {
          console.warn('[PGM] Relay ICE failed — requesting fresh offer');
          teardownRelay(pc);
          scheduleRelayRequest(250);
        } else if (ice === 'disconnected') {
          if (pc.__iceFailTimer) clearTimeout(pc.__iceFailTimer);
          pc.__iceFailTimer = setTimeout(() => {
            if (relayPcRef.current === pc && pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') {
              teardownRelay(pc);
              requestRelayOffer(true);
            }
          }, 4000);
        } else if (ice === 'connected' || ice === 'completed') {
          if (pc.__iceFailTimer) { clearTimeout(pc.__iceFailTimer); pc.__iceFailTimer = null; }
        }
      };

      pc.onconnectionstatechange = () => {
        if (relayPcRef.current !== pc) return;
        const state = pc.connectionState;
        console.log('[PGM] Connection:', state);
        if (state === 'connected') {
          if (pc.__discTimer) { clearTimeout(pc.__discTimer); pc.__discTimer = null; }
          if (pc.__iceFailTimer) { clearTimeout(pc.__iceFailTimer); pc.__iceFailTimer = null; }
          applyReceiverQuality(pc);
          attachRelayStream(relayStreamRef.current);
        } else if (state === 'failed') {
          teardownRelay(pc);
          scheduleRelayRequest(250);
        } else if (state === 'disconnected') {
          if (pc.__discTimer) clearTimeout(pc.__discTimer);
          pc.__discTimer = setTimeout(() => {
            if (relayPcRef.current === pc && pc.connectionState !== 'connected') {
              teardownRelay(pc);
              requestRelayOffer(true);
            }
          }, 4000);
        } else if (state === 'closed') {
          if (relayPcRef.current === pc) teardownRelay(pc);
        }
      };

      await pc.setRemoteDescription(new RTCSessionDescription({ type: 'offer', sdp: offer.sdp }));
      if (relayPcRef.current !== pc) return;

      // Flush ICE candidates that arrived before the remote description was set
      const queued = iceQueuesRef.current;
      iceQueuesRef.current = [];
      for (const candidate of queued) {
        try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch (_) {}
      }

      const answer = await pc.createAnswer();
      answer.sdp = forceSdpBandwidth(answer.sdp, 14000, { maxOnly: true });
      await pc.setLocalDescription(answer);
      if (relayPcRef.current !== pc) return;

      if (!sigSockRef.current?.connected) {
        teardownRelay(pc);
        return;
      }
      pc.__answeredAt = Date.now();
      setRejectedMsg('');
      sigSockRef.current.emit('answer', {
        targetId: fromId,
        sdp: pc.localDescription,
        streamId: isolatedCameraId || RELAY_KEY,
      });
      console.log('[PGM] Answer sent to:', fromId, 'for', isolatedCameraId || RELAY_KEY);

      // If ICE never comes up after the answer, ask Production for a fresh session
      setTimeout(() => {
        if (relayPcRef.current === pc && pc.connectionState !== 'connected') {
          console.warn('[PGM] Relay stuck in', pc.connectionState, '— requesting fresh offer');
          teardownRelay(pc);
          requestRelayOffer(true);
        }
      }, 9000);
    } catch (err) {
      console.error('[PGM] Offer handling error:', err);
      if (pc) teardownRelay(pc);
      scheduleRelayRequest(800);
    }
  }, [attachRelayStream, requestRelayOffer, scheduleRelayRequest, teardownRelay, isolatedCameraId, viewerToken]);

  const handleOffer = useCallback((payload) => {
    const run = offerChainRef.current.catch(() => {}).then(() => processRelayOffer(payload));
    offerChainRef.current = run;
    run.catch((err) => console.warn('[PGM] Offer queue error:', err));
  }, [processRelayOffer]);

  // ── RTMP Ultra-Low Latency Player ──
  const startRtmp = useCallback((streamKey) => {
    if (rtmpPlayers.current[streamKey]) return;

    const videoEl = rtmpVideoRefs.current[streamKey];
    if (!videoEl) return;

    videoEl.muted = !videoUnlockedRef.current;
    try { videoEl.playsInline = true; } catch (_) {}

    const flvUrl = `${window.location.origin}/rtmp-flv/live/${streamKey}.flv`;
    const handle = createLowLatencyFlvPlayer(videoEl, flvUrl);
    if (handle) rtmpPlayers.current[streamKey] = handle;
  }, []);

  const stopRtmp = useCallback((streamKey) => {
    const handle = rtmpPlayers.current[streamKey];
    if (handle) {
      try { handle.destroy(); } catch (_) {}
      delete rtmpPlayers.current[streamKey];
    }
  }, []);

  // Stop players for RTMP streams that went away
  useEffect(() => {
    const liveKeys = new Set(rtmpStreams.map((s) => s.streamKey));
    Object.keys(rtmpPlayers.current).forEach((key) => {
      if (!liveKeys.has(key)) stopRtmp(key);
    });
  }, [rtmpStreams, stopRtmp]);

  // ── Fetch devices and sources ──
  const loadSources = useCallback(async () => {
    try {
      const [devRes, rtmpRes] = await Promise.all([
        devicesApi.list().catch(() => ({ devices: [] })),
        rtmpApi.streams().catch(() => ({ streams: [] })),
      ]);
      const fetchedDevs = devRes.devices || [];
      setDevices(fetchedDevs);
      devicesRef.current = fetchedDevs;
      setRtmpStreams(rtmpRes.streams || []);
    } catch (e) {
      console.error('[PGM] Sources error:', e);
    }
  }, []);

  // ── Centralized Program Switching handler ──
  const handlePgmSwitch = useCallback((newId) => {
    const cleanId = normalizePgmId(newId);
    if (!cleanId) return;
    if (cleanId === pgmIdRef.current) return;
    pgmIdRef.current = cleanId;
    setPgmId(cleanId);
    try { localStorage.setItem('pixel_current_pgm', cleanId); } catch (_) {}
    // Nudge the relay if it is not up yet (covers late source selection)
    const pc = relayPcRef.current;
    if (!pc || pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
      scheduleRelayRequest(150);
    }
  }, [scheduleRelayRequest]);

  // ── Master Socket & Cross-Tab Broadcast Listeners ──
  useEffect(() => {
    mountedRef.current = true;
    const urlToken = searchParams.get('token');
    if (urlToken && urlToken !== 'null' && urlToken !== 'undefined') {
      try { localStorage.setItem('ag_token', urlToken); } catch (_) {}
    }

    // Use isolated scoped sockets when a short-lived OBS/vMix viewer token (?vt=...) is provided
    // so we never overwrite studio operator credentials in localStorage.
    const ownsScopedSockets = Boolean(viewerToken);
    const sigSock = ownsScopedSockets ? createScopedSocket('/signaling', viewerToken) : signalingSocket;
    const prodSock = ownsScopedSockets ? createScopedSocket('/production', viewerToken) : productionSocket;
    sigSockRef.current = sigSock;
    prodSockRef.current = prodSock;

    sigSock.connect();

    const onSigConnect = () => {
      console.log('[PGM] Signaling connected:', sigSock.id, 'room:', targetRoom);
      requestRelayOffer(true);
    };
    const onSigDisconnect = (reason) => console.warn('[PGM] Signaling disconnected:', reason);
    const onOffer = (payload) => handleOffer(payload);
    const onSigIce = async ({ candidate, streamId, deviceId } = {}) => {
      if (!candidate) return;
      const key = streamId || deviceId || '';
      const expectedKey = isolatedCameraId || RELAY_KEY;
      if (key && key !== expectedKey) return;
      const pc = relayPcRef.current;
      if (pc && pc.remoteDescription) {
        try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch (_) {}
      } else {
        iceQueuesRef.current.push(candidate);
      }
    };
    const onPeerJoined = ({ peerId, roomId } = {}) => {
      if (isolatedCameraId) {
        if (roomId && roomId !== targetRoom) return;
        const pc = relayPcRef.current;
        if (!pc || pc.connectionState !== 'connected') requestRelayOffer(true);
        return;
      }
      if (roomId && roomId !== RELAY_KEY && roomId !== 'pgm-producers') return;
      const pc = relayPcRef.current;
      const currentFrom = pc?.__fromId || relayFromIdRef.current;
      const isNewProducer = Boolean(peerId && currentFrom && peerId !== currentFrom);
      if (!pc || pc.connectionState !== 'connected' || isNewProducer) {
        if (isNewProducer && pc) teardownRelay(pc);
        requestRelayOffer(true);
      }
    };
    const onPeerRejected = ({ reason } = {}) => {
      setRejectedMsg(reason || 'Stream viewer limit reached.');
    };
    const onSigError = ({ message } = {}) => {
      setRejectedMsg(message || 'Signaling authentication error.');
    };

    sigSock.on('connect', onSigConnect);
    sigSock.on('disconnect', onSigDisconnect);
    sigSock.on('offer', onOffer);
    sigSock.on('ice-candidate', onSigIce);
    sigSock.on('peer-joined', onPeerJoined);
    sigSock.on('peer-rejected', onPeerRejected);
    sigSock.on('signaling:error', onSigError);
    if (sigSock.connected) onSigConnect();

    // Production Socket (only needed for PGM overlays, media & tally; ISO camera feeds stay pure)
    if (!isolatedCameraId) {
      prodSock.connect();
    }
    const onProdConnect = () => {
      prodSock.emit('get-tally');
    };
    prodSock.on('connect', onProdConnect);
    if (!isolatedCameraId && prodSock.connected) prodSock.emit('get-tally');

    // Tally & Switcher Action Handlers
    const onTallyUpdate = ({ pgmId: incomingPgm } = {}) => {
      const next = normalizePgmId(incomingPgm);
      if (next) handlePgmSwitch(next);
    };
    prodSock.on('tally-update', onTallyUpdate);

    const onDeviceTally = ({ deviceId, state } = {}) => {
      const next = normalizePgmId(deviceId);
      if (state === 'program' && next) handlePgmSwitch(next);
    };
    prodSock.on('device:tally', onDeviceTally);

    const onSwitcherAction = (data) => {
      if (data?.action === 'setProgram' && data?.pgmInput) {
        handlePgmSwitch(data.pgmInput);
      } else if (data?.action === 'cut') {
        if (data?.pgmInput) handlePgmSwitch(data.pgmInput);
      } else if (data?.action === 'auto') {
        if (data?.pgmInput) handlePgmSwitch(data.pgmInput);
      } else if (data?.action === 'fadeToBlack') {
        setFadeToBlack(prev => !prev);
      }
    };
    prodSock.on('switcher:action', onSwitcherAction);

    const onSwitcherFtb = (data) => {
      setFadeToBlack(Boolean(data?.fadeToBlack));
    };
    prodSock.on('switcher:ftb', onSwitcherFtb);

    const onAtemTally = (data) => {
      if (data?.pgmInput) handlePgmSwitch(data.pgmInput);
      if (data?.fadeToBlack !== undefined) setFadeToBlack(data.fadeToBlack);
    };
    prodSock.on('atem:tally', onAtemTally);

    // Graphics Engine Socket Listeners
    const onGraphicShow = (graphic) => {
      if (!graphic?.id) return;
      setLiveGraphics(prev => ({ ...prev, [graphic.id]: graphic }));
    };
    const onGraphicHide = ({ id } = {}) => {
      if (!id) return;
      setLiveGraphics(prev => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    };
    const onGraphicHideAll = () => setLiveGraphics({});
    const onGraphicLogo = (logo) => setLogoBug(logo);

    prodSock.on('graphic:show', onGraphicShow);
    prodSock.on('graphic:hide', onGraphicHide);
    prodSock.on('graphic:hide-all', onGraphicHideAll);
    prodSock.on('graphic:logo', onGraphicLogo);
    prodSock.on('overlay-update', setLegacyOverlay);

    // Media Playout Handlers with CUT and FADE transitions
    const handleMediaPlay = (file) => {
      if (!file) return;
      if (mediaFadeTimeout.current) {
        clearTimeout(mediaFadeTimeout.current);
        mediaFadeTimeout.current = null;
      }
      const isFade = file.transition === 'fade';
      const dur = typeof file.transitionDuration === 'number' ? file.transitionDuration : 600;
      setMediaTransitionDuration(isFade ? dur : 0);

      if (isFade) {
        setMediaOpacity(0);
        setLiveMedia(file);
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            setMediaOpacity(1);
          });
        });
      } else {
        setMediaOpacity(1);
        setLiveMedia(file);
      }
    };

    const handleMediaStop = (data) => {
      const isFade = data?.transition === 'fade';
      const dur = typeof data?.transitionDuration === 'number' ? data.transitionDuration : 600;
      if (mediaFadeTimeout.current) {
        clearTimeout(mediaFadeTimeout.current);
        mediaFadeTimeout.current = null;
      }

      if (isFade) {
        setMediaTransitionDuration(dur);
        setMediaOpacity(0);
        mediaFadeTimeout.current = setTimeout(() => {
          setLiveMedia(null);
          setMediaOpacity(1);
        }, dur);
      } else {
        setMediaTransitionDuration(0);
        setMediaOpacity(0);
        setLiveMedia(null);
        setMediaOpacity(1);
      }
    };

    prodSock.on('media:play', handleMediaPlay);
    prodSock.on('media:stop', handleMediaStop);

    // BroadcastChannel cross-window sync
    let pgmBc, gfxBc, mediaBc;
    try {
      pgmBc = new BroadcastChannel('pixel_perfect_pgm');
      pgmBc.onmessage = (e) => {
        const d = e.data;
        if (!d) return;
        if (d.pgmId) handlePgmSwitch(d.pgmId);
        if (d.action === 'ftb' || d.action === 'fadeToBlack') setFadeToBlack(Boolean(d.fadeToBlack));
        if (d.type === 'request_pgm') pgmBc.postMessage({ type: 'pgm_change', pgmId: pgmIdRef.current });
      };
      pgmBc.postMessage({ type: 'request_pgm' });

      gfxBc = new BroadcastChannel('pixel_perfect_graphics');
      gfxBc.onmessage = (e) => {
        const d = e.data;
        if (d?.type === 'show' && d.graphic) setLiveGraphics(prev => ({ ...prev, [d.graphic.id]: d.graphic }));
        if (d?.type === 'hide' && d.id) setLiveGraphics(prev => { const n = { ...prev }; delete n[d.id]; return n; });
        if (d?.type === 'hide-all') setLiveGraphics({});
      };

      mediaBc = new BroadcastChannel('pixel_perfect_media');
      mediaBc.onmessage = (e) => {
        if (e.data?.type === 'play' && e.data.file) handleMediaPlay(e.data.file);
        if (e.data?.type === 'stop') handleMediaStop(e.data);
      };
    } catch (_) {}

    // Storage listener for cross-tab updates
    const onStorage = (e) => {
      if (e.key === 'pixel_current_pgm' && e.newValue && e.newValue !== 'null') {
        handlePgmSwitch(e.newValue);
      }
    };
    window.addEventListener('storage', onStorage);

    if (!isolatedCameraId) loadSources();
    const pollId = isolatedCameraId ? null : setInterval(loadSources, 15000);

    // Initial state synchronization for graphics & media playout (PGM only)
    if (!isolatedCameraId) {
      fetch('/api/graphics/live').then(r => r.json()).then(d => {
        if (d?.graphics && Array.isArray(d.graphics)) {
          const map = {};
          d.graphics.forEach(g => { if (g?.id) map[g.id] = g; });
          setLiveGraphics(prev => ({ ...map, ...prev }));
        }
      }).catch(() => {});

      fetch('/api/graphics/logo').then(r => r.json()).then(d => {
        if (d?.logo) setLogoBug(d.logo);
      }).catch(() => {});

      fetch('/api/media/playout/current').then(r => r.json()).then(d => {
        if (d?.media) {
          setLiveMedia(d.media);
          setMediaOpacity(1);
        }
      }).catch(() => {});
    }

    return () => {
      mountedRef.current = false;
      if (mediaFadeTimeout.current) clearTimeout(mediaFadeTimeout.current);
      if (pollId) clearInterval(pollId);
      if (pgmBc) pgmBc.close();
      if (gfxBc) gfxBc.close();
      if (mediaBc) mediaBc.close();
      window.removeEventListener('storage', onStorage);
      sigSock.off('connect', onSigConnect);
      sigSock.off('disconnect', onSigDisconnect);
      sigSock.off('offer', onOffer);
      sigSock.off('ice-candidate', onSigIce);
      sigSock.off('peer-joined', onPeerJoined);
      sigSock.off('peer-rejected', onPeerRejected);
      sigSock.off('signaling:error', onSigError);
      sigSock.disconnect();
      prodSock.off('connect', onProdConnect);
      prodSock.off('tally-update', onTallyUpdate);
      prodSock.off('device:tally', onDeviceTally);
      prodSock.off('switcher:action', onSwitcherAction);
      prodSock.off('switcher:ftb', onSwitcherFtb);
      prodSock.off('atem:tally', onAtemTally);
      prodSock.off('graphic:show', onGraphicShow);
      prodSock.off('graphic:hide', onGraphicHide);
      prodSock.off('graphic:hide-all', onGraphicHideAll);
      prodSock.off('graphic:logo', onGraphicLogo);
      prodSock.off('overlay-update');
      prodSock.off('media:play', handleMediaPlay);
      prodSock.off('media:stop', handleMediaStop);
      prodSock.disconnect();
      if (relayRequestTimerRef.current) {
        clearTimeout(relayRequestTimerRef.current);
        relayRequestTimerRef.current = null;
      }
      teardownRelay();
      relayStreamRef.current = null;
      Object.values(rtmpChasers.current).forEach(clearInterval);
      rtmpChasers.current = {};
      Object.keys(rtmpPlayers.current).forEach(stopRtmp);
    };
  }, [handleOffer, loadSources, handlePgmSwitch, stopRtmp, requestRelayOffer, teardownRelay, isolatedCameraId, viewerToken, targetRoom]);

  // ── Relay health watchdog ──
  // 1. keeps the relay <video> playing (backgrounded tabs / blocked autoplay)
  // 2. re-requests an offer whenever signaling is up but the relay is missing/broken
  // 3. recovers a connected relay that stopped presenting frames despite a live track
  useEffect(() => {
    const tick = () => {
      if (!mountedRef.current) return;
      const el = videoRefs.current[RELAY_KEY];
      const pc = relayPcRef.current;
      const now = Date.now();

      if (el) {
        if (el.srcObject == null && relayStreamRef.current) attachRelayStream(relayStreamRef.current);
        if (el.paused && el.srcObject) el.play().catch(() => {});
        const t = el.currentTime;
        if (el.readyState >= 2 && el.videoWidth > 0 && t !== relayLastTimeRef.current) {
          relayLastTimeRef.current = t;
          relayLastFrameAtRef.current = now;
        }
      }

      if (!sigSockRef.current?.connected) return;

      const state = pc?.connectionState;
      const usable = pc && (state === 'connected' || state === 'connecting' || state === 'new' ||
        (state === 'disconnected' && pc.__discTimer));
      if (!usable) {
        if (pc) {
          teardownRelay(pc);
          requestRelayOffer(true);
        } else if (relayRequestTimerRef.current == null && now - relayLastRequestAtRef.current > 2500) {
          requestRelayOffer(true);
        }
        return;
      }

      if (state === 'connected') {
        let videoTrack = null;
        try {
          videoTrack = pc.getReceivers().find((r) => r.track?.kind === 'video')?.track || null;
        } catch (_) {}
        const hasLiveTrack = videoTrack && videoTrack.readyState === 'live' && !videoTrack.muted;
        if (hasLiveTrack) {
          if (!relayLastFrameAtRef.current) relayLastFrameAtRef.current = now;
          const since = now - relayLastFrameAtRef.current;
          if (since > 6000) {
            relayStallCountRef.current += 1;
            if (relayStallCountRef.current === 1) {
              // First line of recovery: reattach the stream/restart playback
              const s = relayStreamRef.current;
              if (el && s) {
                try { el.srcObject = null; } catch (_) {}
                attachRelayStream(s);
              }
              try { el?.play?.()?.catch?.(() => {}); } catch (_) {}
            } else if (relayStallCountRef.current >= 3) {
              console.warn('[PGM] Relay video stalled with a live track — requesting a fresh offer');
              relayStallCountRef.current = 0;
              relayLastFrameAtRef.current = now;
              teardownRelay(pc);
              requestRelayOffer(true);
            }
          } else if (since < 2000) {
            relayStallCountRef.current = 0;
          }
        } else {
          relayStallCountRef.current = 0;
        }
      }
    };

    const id = setInterval(tick, 1000);
    tick();
    return () => clearInterval(id);
  }, [attachRelayStream, requestRelayOffer, teardownRelay]);

  // ── RTMP playback trigger ──
  const isRtmpPgm = Boolean(pgmId && String(pgmId).startsWith('rtmp-'));
  const currentRtmpKey = isRtmpPgm ? String(pgmId).replace(/^rtmp-/, '') : null;

  useEffect(() => {
    if (isRtmpPgm && currentRtmpKey) {
      startRtmp(currentRtmpKey);
    }
  }, [isRtmpPgm, currentRtmpKey, startRtmp]);

  // ── Audio unlocking gesture ──
  const unlockAudioGesture = useCallback(() => {
    videoUnlockedRef.current = true;
    const root = rootRef.current;
    if (root) {
      root.querySelectorAll('video, audio').forEach((el) => {
        try {
          el.muted = false;
          const p = el.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (_) {}
      });
    }
    const relayEl = videoRefs.current[RELAY_KEY];
    if (relayEl) {
      relayEl.muted = false;
      relayEl.play().catch(() => {});
    }
  }, []);

  return (
    <div
      ref={rootRef}
      onClick={unlockAudioGesture}
      onKeyDown={(e) => {
        if (e.key === 'f' || e.key === 'F') {
          if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
          else document.exitFullscreen().catch(() => {});
        }
        unlockAudioGesture();
      }}
      tabIndex={0}
      style={{
        margin: 0,
        padding: 0,
        width: '100vw',
        height: '100vh',
        background: '#000',
        overflow: 'hidden',
        position: 'relative',
        cursor: 'none',
        userSelect: 'none',
        outline: 'none',
      }}
    >
      {/* ── 1. WEBRTC PGM-MASTER VIDEO (Primary feed from Production page relay) ── */}
      <video
        ref={el => {
          if (el) videoRefs.current['pgm-master'] = el;
          else delete videoRefs.current['pgm-master'];
        }}
        autoPlay
        playsInline
        onLoadedMetadata={(e) => {
          try { e.target.play().catch(() => {}); } catch (_) {}
        }}
        onStalled={(e) => {
          try { e.target.play().catch(() => {}); } catch (_) {}
        }}
        onError={(e) => {
          try { e.target.play().catch(() => {}); } catch (_) {}
        }}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'contain',
          background: 'transparent',
          zIndex: 20,
          opacity: isRtmpPgm ? 0 : 1,
          pointerEvents: 'none',
          transition: 'opacity 0.15s ease',
        }}
      />

      {/* ── 2. RTMP STREAMS ── */}
      {rtmpStreams.map(s => {
        const isCurrent = isRtmpPgm && currentRtmpKey === s.streamKey;
        return (
          <video
            key={s.streamKey}
            ref={el => {
              if (el) rtmpVideoRefs.current[s.streamKey] = el;
              else delete rtmpVideoRefs.current[s.streamKey];
            }}
            autoPlay
            playsInline
            onPlaying={(e) => {
              if (isCurrent && e.target.paused) e.target.play().catch(() => {});
            }}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              background: 'transparent',
              opacity: isCurrent ? 1 : 0,
              zIndex: 18,
              pointerEvents: 'none',
              transition: 'opacity 0.15s ease',
            }}
          />
        );
      })}

      {/* ── 4. MEDIA PLAYOUT (Videos / Images / Audio) ── */}
      {liveMedia && (
        <div style={{
          position: 'absolute',
          inset: 0,
          zIndex: 35,
          background: '#000',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          opacity: mediaOpacity,
          transition: mediaTransitionDuration > 0 ? `opacity ${mediaTransitionDuration}ms cubic-bezier(0.4, 0, 0.2, 1)` : 'none',
        }}>
          {liveMedia.type === 'video' ? (
            <>
              <video
                ref={mediaVideoRef}
                src={liveMedia.url || `/api/media/file/${liveMedia.id}`}
                autoPlay
                controls={false}
                playsInline
                loop
                onError={() => setMediaError(true)}
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'contain',
                  display: mediaError ? 'none' : 'block'
                }}
              />
              {mediaError && (
                <div style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '100%',
                  height: '100%',
                  background: 'radial-gradient(ellipse at center, #1e1b4b 0%, #020617 80%)',
                  color: '#fff',
                  textAlign: 'center',
                  padding: 40,
                }}>
                  <div style={{ fontSize: '4.5rem', marginBottom: 16 }}>🎬</div>
                  <div style={{ fontSize: '2.5rem', fontWeight: 900, letterSpacing: 2, textTransform: 'uppercase', color: '#f8fafc' }}>
                    {liveMedia.name || 'VIDEO PLAYOUT'}
                  </div>
                  <div style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 12,
                    marginTop: 18,
                    padding: '8px 24px',
                    borderRadius: 30,
                    background: 'rgba(59, 130, 246, 0.2)',
                    border: '1px solid rgba(59, 130, 246, 0.5)',
                    color: '#60a5fa',
                    fontSize: '1rem',
                    fontWeight: 700,
                    letterSpacing: 1.5,
                  }}>
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#3b82f6' }} />
                    LIVE MEDIA PLAYOUT • {liveMedia.duration ? `${liveMedia.duration}s` : 'ON AIR'}
                  </div>
                </div>
              )}
            </>
          ) : liveMedia.type === 'image' ? (
            <img
              src={liveMedia.url || `/api/media/file/${liveMedia.id}`}
              alt={liveMedia.name}
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
          ) : liveMedia.type === 'audio' ? (
            <div style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              width: '100%',
              height: '100%',
              background: 'radial-gradient(ellipse at center, #1e293b 0%, #020617 80%)',
              color: '#fff',
              textAlign: 'center',
            }}>
              <audio
                autoPlay
                loop
                src={liveMedia.url || `/api/media/file/${liveMedia.id}`}
              />
              <div style={{ fontSize: '4.5rem', marginBottom: 16 }}>🎵</div>
              <div style={{ fontSize: '2.2rem', fontWeight: 900, letterSpacing: 2 }}>{liveMedia.name}</div>
              <div style={{ color: '#f59e0b', marginTop: 12, fontWeight: 700, letterSpacing: 1.5 }}>
                AUDIO PLAYOUT ACTIVE
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* ── 5. FADE TO BLACK ── */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: '#000',
          opacity: fadeToBlack ? 1 : 0,
          pointerEvents: 'none',
          transition: 'opacity 0.5s ease',
          zIndex: 80,
        }}
      />

      {/* ── 6. BROADCAST GRAPHICS LAYER ── */}
      {rejectedMsg && (
        <div style={{ position: 'absolute', bottom: 24, left: '50%', transform: 'translateX(-50%)', background: 'rgba(15,23,42,.92)', border: '1px solid rgba(248,113,113,.5)', color: '#fecaca', padding: '10px 18px', borderRadius: 10, fontFamily: 'system-ui, sans-serif', fontSize: '.85rem', zIndex: 90 }}>
          {rejectedMsg}
        </div>
      )}
      {!isolatedCameraId && (
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 50 }}>
        {/* Corner Logo Bug */}
        {logoBug && logoBug.enabled && (
          <div style={{
            position: 'absolute',
            top: logoBug.position?.includes('top') ? 32 : 'auto',
            bottom: logoBug.position?.includes('bottom') ? 32 : 'auto',
            right: logoBug.position?.includes('right') ? 36 : 'auto',
            left: logoBug.position?.includes('left') ? 36 : 'auto',
            opacity: 0.9,
          }}>
            <img src={logoBug.url} alt="" style={{ height: logoBug.size || 70, objectFit: 'contain' }} />
          </div>
        )}

        {/* Active Graphics from Graphics Engine (After Effects Broadcast Motion VFX Suite) */}
        {Object.values(liveGraphics).map(gfx => (
          <BroadcastGraphicItem key={gfx.id} gfx={gfx} scale={1} isPreview={false} />
        ))}


        {/* Legacy Lower Third Overlay */}
        {legacyOverlay.active && (
          <div style={{
            position: 'absolute',
            bottom: '8%',
            left: '5%',
            zIndex: 50,
          }}>
            <div style={{
              background: 'rgba(220, 38, 38, 0.95)',
              padding: '10px 32px',
              color: '#fff',
              fontSize: '2.2rem',
              fontWeight: 900,
              textTransform: 'uppercase',
              letterSpacing: 2,
              borderLeft: '10px solid #fff',
              boxShadow: '0 10px 25px rgba(0,0,0,0.6)',
            }}>
              {legacyOverlay.title}
            </div>
            {legacyOverlay.subtitle && (
              <div style={{
                background: 'rgba(15, 23, 42, 0.95)',
                padding: '8px 32px',
                color: '#94a3b8',
                fontSize: '1.3rem',
                fontWeight: 600,
                display: 'inline-block',
                borderBottomRightRadius: 8,
                boxShadow: '0 5px 15px rgba(0,0,0,0.6)',
              }}>
                {legacyOverlay.subtitle}
              </div>
            )}
          </div>
        )}
      </div>
      )}
    </div>
  );
}
