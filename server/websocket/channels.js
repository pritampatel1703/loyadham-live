const { v4: uuidv4 } = require('uuid');
const { helpers } = require('../db/database');
const { ROLE_HIERARCHY } = require('../middleware/auth');
const {
  MAX_CAMERA_PEERS,
  extractSocketToken,
  verifyJwt,
  verifyCameraSessionToken,
  verifyViewerToken,
  isLocalStudioSocket,
  sanitizeDevice,
} = require('../services/streamAuth');

function canAccessOperatorChannel(payload) {
  if (!payload || (payload.type && payload.type !== 'user') || !payload.role) return false;
  return (ROLE_HIERARCHY[payload.role] ?? -1) >= ROLE_HIERARCHY.operator;
}

function setupWebSocketChannels(io) {
  const connectedDevices = new Map(); // socket.id -> deviceId
  const deviceSockets = new Map(); // deviceId -> socket.id
  const activeStreams = new Map(); // deviceId -> { streamId, startedAt, status, live, transport, latencyMs, packetLoss, viewers, resolution, fps, bitrate }

  const endDeviceStream = async (deviceId, reason = 'stopped') => {
    const info = activeStreams.get(deviceId);
    if (!info) return;
    activeStreams.delete(deviceId);
    try {
      await helpers.endStream(info.streamId);
      await helpers.addLog(null, 'stream', 'system', `Stream ended (${reason})`, JSON.stringify({ stream_id: info.streamId, device_id: deviceId }));
    } catch (err) {
      console.error('[WS/stream] endDeviceStream error:', err.message || err);
    }
    io.of('/production').emit('device:streaming-stopped', { device_id: deviceId, stream_id: info.streamId, reason });
  };

  const getStreamingStates = () => {
    const out = {};
    for (const [did, info] of activeStreams.entries()) {
      out[did] = { ...info };
    }
    return out;
  };

  // ── /devices namespace (mobile cameras & encoders) ──
  const deviceNs = io.of('/devices');
  deviceNs.use(async (socket, next) => {
    try {
      const token = extractSocketToken(socket);
      if (token) {
        const verified = await verifyCameraSessionToken(token, helpers);
        if (!verified) return next(new Error('Invalid or expired camera session token'));
        socket.data.authKind = 'camera_jwt';
        socket.data.device = verified.device;
        socket.data.deviceId = verified.device.id;
        socket.data.sessionId = verified.payload.session_id;
        return next();
      }
      // Allow legacy pairing_token registration only inside device:register (quarantined until verified).
      socket.data.authKind = 'unregistered';
      return next();
    } catch (err) {
      return next(new Error('Authentication error'));
    }
  });

  deviceNs.on('connection', (socket) => {
    console.log(`[WS/device] ${socket.id} connected (${socket.data.authKind})`);

    // Disconnect sockets that connect without a JWT and never present a valid pairing token
    let regTimeout = null;
    if (socket.data.authKind === 'unregistered') {
      regTimeout = setTimeout(() => {
        if (!connectedDevices.has(socket.id)) {
          socket.emit('device:error', { message: 'Authentication required' });
          socket.disconnect(true);
        }
      }, 10000);
    }

    socket.on('device:register', async ({ pairing_token } = {}) => {
      try {
        let device = null;
        if (socket.data.authKind === 'camera_jwt' && socket.data.deviceId) {
          // Re-fetch to verify pairing_token hasn't been rotated since connect
          device = await helpers.getDeviceById(socket.data.deviceId);
          if (!device) {
            socket.emit('device:error', { message: 'Device no longer exists' });
            return socket.disconnect(true);
          }
        } else if (pairing_token && typeof pairing_token === 'string') {
          const clean = pairing_token.trim().toUpperCase();
          device = await helpers.getDeviceByPairingToken(clean);
          if (!device) {
            socket.emit('device:error', { message: 'Invalid or revoked pairing token' });
            return socket.disconnect(true);
          }
        } else {
          // NEVER accept bare device_id without a verified token
          socket.emit('device:error', { message: 'Valid session or pairing token required' });
          return socket.disconnect(true);
        }

        if (regTimeout) { clearTimeout(regTimeout); regTimeout = null; }

        const previousSocketId = deviceSockets.get(device.id);
        if (previousSocketId && previousSocketId !== socket.id) {
          connectedDevices.delete(previousSocketId);
          const prevSocket = deviceNs.sockets.get(previousSocketId);
          if (prevSocket) {
            try { prevSocket.emit('device:error', { message: 'Another device session took over this camera.' }); } catch (_) {}
            try { prevSocket.disconnect(true); } catch (_) {}
          }
        }

        socket.data.deviceId = device.id;
        connectedDevices.set(socket.id, device.id);
        deviceSockets.set(device.id, socket.id);
        await helpers.updateDeviceStatus(1, -1, -1, -1, '', 0, 0, '', '', device.id);
        await helpers.addLog(null, 'device', device.name, `"${device.name}" connected (preview standby)`, JSON.stringify({ device_id: device.id }));
        socket.emit('device:registered', {
          device_id: device.id,
          device_name: device.name,
          max_peers: MAX_CAMERA_PEERS,
        });
        io.of('/production').emit('device:online', { device_id: device.id, device_name: device.name });
      } catch (err) {
        console.error('[WS/device:register] Error', err);
      }
    });

    socket.on('stream:start', async (data = {}) => {
      try {
        const did = connectedDevices.get(socket.id);
        if (!did) return;
        const prev = activeStreams.get(did);
        if (prev) await endDeviceStream(did, 'restarted');

        const streamId = uuidv4();
        const resStr = String(data.resolution || '').slice(0, 32);
        const fpsVal = Math.max(0, Math.min(120, Math.round(Number(data.fps) || 0)));
        const bitrateVal = Math.max(0, Math.round(Number(data.bitrate) || 0));
        const codec = String(data.codec || 'H264').slice(0, 16);

        await helpers.createStream(streamId, did, `webrtc://camera-${did}`, 'webrtc', 'connecting', resStr, fpsVal, bitrateVal, codec);
        await helpers.addLog(null, 'stream', 'system', 'Mobile WebRTC stream connecting', JSON.stringify({ stream_id: streamId, device_id: did }));

        const info = {
          streamId,
          startedAt: Date.now(),
          status: 'connecting',
          live: false,
          transport: '',
          latencyMs: 0,
          packetLoss: 0,
          viewers: 0,
          resolution: resStr,
          fps: fpsVal,
          bitrate: bitrateVal,
        };
        activeStreams.set(did, info);
        socket.emit('stream:ack', { stream_id: streamId, status: 'connecting' });
        io.of('/production').emit('device:streaming', { device_id: did, stream_id: streamId, status: 'connecting', live: false });
      } catch (err) {
        console.error('[WS/stream:start] Error', err);
      }
    });

    socket.on('stream:status', async (data = {}) => {
      try {
        const did = connectedDevices.get(socket.id);
        if (!did) return;
        const info = activeStreams.get(did);
        if (!info) return;

        // Only mark the stream 'live' once a peer is actually connected AND outbound bytes/frames flowed
        const confirmedLive = Boolean(data.connected && Number(data.bytesSent || 0) > 0);
        const nextStatus = confirmedLive ? 'live' : (data.status === 'error' ? 'error' : (data.status === 'reconnecting' ? 'connecting' : info.status));
        const latencyMs = Math.max(0, Math.round(Number(data.latency_ms) || 0));
        const packetLoss = Math.max(0, Math.min(100, Number(data.packet_loss) || 0));
        const uptimeSeconds = Math.floor((Date.now() - info.startedAt) / 1000);
        const bitrate = Math.max(0, Math.round(Number(data.bitrate) || 0));
        const fps = Math.max(0, Math.min(120, Math.round(Number(data.fps) || 0)));
        const resolution = String(data.resolution || info.resolution || '').slice(0, 32);

        info.status = nextStatus;
        info.live = confirmedLive;
        info.transport = String(data.transport || info.transport || '').slice(0, 32);
        info.latencyMs = latencyMs;
        info.packetLoss = packetLoss;
        info.viewers = Math.max(0, Math.round(Number(data.viewers) || 0));
        info.bitrate = bitrate;
        info.fps = fps;
        info.resolution = resolution;

        await helpers.updateStreamStatus(nextStatus, latencyMs, packetLoss, uptimeSeconds, info.streamId);
        await helpers.updateStreamMetrics(bitrate, fps, latencyMs, packetLoss, resolution, uptimeSeconds, info.streamId);

        io.of('/production').emit('device:streaming', {
          device_id: did,
          stream_id: info.streamId,
          status: nextStatus,
          live: confirmedLive,
          transport: info.transport,
          latency_ms: latencyMs,
          packet_loss: packetLoss,
          bitrate,
          fps,
          resolution,
          viewers: info.viewers,
        });
      } catch (err) {
        console.error('[WS/stream:status] Error', err);
      }
    });

    socket.on('stream:stop', async () => {
      const did = connectedDevices.get(socket.id);
      if (!did) return;
      await endDeviceStream(did, 'operator_stopped');
    });

    socket.on('device:heartbeat', async (data = {}) => {
      try {
        const did = connectedDevices.get(socket.id);
        if (!did) return;
        const {
          battery, signal, temperature, resolution, fps, bitrate,
          network_type, ip_address, latency_ms, packet_loss, transport,
          streaming, bytesSent,
        } = data;

        await helpers.updateDeviceStatus(
          1,
          battery ?? -1,
          signal ?? -1,
          temperature ?? -1,
          String(resolution || '').slice(0, 32),
          Math.max(0, Math.round(Number(fps) || 0)),
          Math.max(0, Math.round(Number(bitrate) || 0)),
          String(network_type || '').slice(0, 24),
          String(ip_address || '').slice(0, 64),
          did
        );
        await helpers.addSnapshot(
          did,
          activeStreams.get(did)?.streamId || null,
          Math.max(0, Math.round(Number(bitrate) || 0)),
          Math.max(0, Math.round(Number(fps) || 0)),
          Math.max(0, Math.round(Number(latency_ms) || 0)),
          Math.max(0, Math.min(100, Number(packet_loss) || 0)),
          battery ?? -1,
          signal ?? -1,
          String(resolution || '').slice(0, 32)
        );

        const info = activeStreams.get(did);
        if (info) {
          const confirmedLive = Boolean(streaming && Number(bytesSent || 0) > 0);
          info.live = confirmedLive;
          if (confirmedLive) info.status = 'live';
          info.bitrate = Math.max(0, Math.round(Number(bitrate) || 0));
          info.fps = Math.max(0, Math.round(Number(fps) || 0));
          info.latencyMs = Math.max(0, Math.round(Number(latency_ms) || 0));
          info.packetLoss = Math.max(0, Math.min(100, Number(packet_loss) || 0));
          if (transport) info.transport = String(transport).slice(0, 32);
          if (resolution) info.resolution = String(resolution).slice(0, 32);
          const uptimeSeconds = Math.floor((Date.now() - info.startedAt) / 1000);
          await helpers.updateStreamStatus(info.status, info.latencyMs, info.packetLoss, uptimeSeconds, info.streamId);
          await helpers.updateStreamMetrics(info.bitrate, info.fps, info.latencyMs, info.packetLoss, info.resolution, uptimeSeconds, info.streamId);
        }

        io.of('/production').emit('device:heartbeat', {
          device_id: did,
          battery,
          signal,
          temperature,
          resolution,
          fps,
          bitrate,
          network_type,
          latency_ms: latency_ms ?? 0,
          packet_loss: packet_loss ?? 0,
          transport: transport || '',
          is_streaming: info ? info.live : false,
          stream_state: info ? info.status : 'standby',
        });
      } catch (err) {
        console.error('[WS/device:heartbeat] Error', err);
      }
    });

    socket.on('disconnect', async () => {
      if (regTimeout) { clearTimeout(regTimeout); regTimeout = null; }
      try {
        const did = connectedDevices.get(socket.id);
        connectedDevices.delete(socket.id);
        if (did) {
          // Only mark the device offline if this socket still owns the device
          if (deviceSockets.get(did) !== socket.id) return;
          deviceSockets.delete(did);
          await endDeviceStream(did, 'disconnected');
          await helpers.setDeviceOffline(did);
          await helpers.addLog(null, 'device', 'system', 'Device disconnected', JSON.stringify({ device_id: did }));
          io.of('/production').emit('device:offline', { device_id: did });
        }
      } catch (err) {
        console.error('[WS/device:disconnect] Error', err);
      }
    });
  });

  // In-memory state for active production feed and graphics
  let currentTally = { pgmId: null, pvwId: null };
  let currentFtb = false;
  let currentOverlay = { active: false, title: 'Loyadham Live', subtitle: 'Global Broadcast' };
  let currentLiveGraphics = {};
  let currentLogoBug = null;
  let currentLiveMedia = null;

  // ── /production namespace (studio operators only) ──
  const productionNs = io.of('/production');
  productionNs.use((socket, next) => {
    const token = extractSocketToken(socket);
    if (token) {
      const user = verifyJwt(token);
      if (canAccessOperatorChannel(user)) {
        socket.data.user = user;
        return next();
      }
      const viewer = verifyViewerToken(token);
      if (viewer) {
        // ProgramOutput / OBS browser source receives read-only tally, graphics & media events
        socket.data.viewer = viewer;
        socket.data.readOnly = true;
        return next();
      }
      return next(new Error('Invalid or unauthorized token'));
    }
    if (isLocalStudioSocket(socket)) {
      socket.data.user = { id: 'local-admin', role: 'super_admin', local: true };
      return next();
    }
    return next(new Error('Authentication required'));
  });

  productionNs.on('connection', async (socket) => {
    try {
      const allDevices = await helpers.getAllDevices();
      const liveMap = getStreamingStates();
      // NEVER broadcast pairing_token over WebSockets
      const safeDevices = allDevices.map((d) => {
        const s = sanitizeDevice(d);
        const st = liveMap[d.id];
        s.is_streaming = st ? st.live : false;
        s.stream_state = st ? st.status : (d.is_online ? 'standby' : 'offline');
        return s;
      });
      socket.emit('devices:state', { devices: safeDevices });
      socket.emit('streams:state', { streams: await helpers.getActiveStreams() });
      const ae = await helpers.getActiveEvent();
      if (ae) socket.emit('event:active', { event: ae });

      socket.emit('tally-update', currentTally);
      socket.emit('switcher:ftb', { fadeToBlack: currentFtb });
      if (currentTally.pgmId) socket.emit('device:tally', { deviceId: currentTally.pgmId, state: 'program' });
      socket.emit('overlay-update', currentOverlay);

      Object.values(currentLiveGraphics).forEach((gfx) => socket.emit('graphic:show', gfx));
      if (currentLogoBug) socket.emit('graphic:logo', currentLogoBug);
      if (currentLiveMedia) socket.emit('media:play', currentLiveMedia);

      socket.on('get-tally', () => {
        socket.emit('tally-update', currentTally);
        if (currentTally.pgmId) socket.emit('device:tally', { deviceId: currentTally.pgmId, state: 'program' });
      });

      // All mutating events require operator privileges (viewer browser sources are read-only)
      if (socket.data.readOnly) return;

      socket.on('log:subscribe', async ({ event_id, limit } = {}) => {
        try {
          socket.emit('logs:history', { logs: event_id ? await helpers.getLogsByEvent(event_id, limit || 50) : await helpers.getRecentLogs(limit || 50) });
        } catch (err) { console.error('[WS/log:subscribe] Error', err); }
      });

      socket.on('tally-update', ({ pgmId, pvwId } = {}) => {
        currentTally = { pgmId, pvwId };
        io.of('/devices').emit('tally-update', { pgmId, pvwId });
        productionNs.emit('tally-update', { pgmId, pvwId });
        if (pgmId) productionNs.emit('device:tally', { deviceId: pgmId, state: 'program' });
        if (pvwId) productionNs.emit('device:tally', { deviceId: pvwId, state: 'preview' });
      });

      socket.on('overlay-update', (overlay) => {
        currentOverlay = overlay;
        productionNs.emit('overlay-update', overlay);
      });

      socket.on('graphic:show', (graphic) => {
        if (graphic && graphic.id) currentLiveGraphics[graphic.id] = graphic;
        productionNs.emit('graphic:show', graphic);
      });
      socket.on('graphic:hide', (data) => {
        if (data && data.id) delete currentLiveGraphics[data.id];
        productionNs.emit('graphic:hide', data);
      });
      socket.on('graphic:hide-all', () => {
        currentLiveGraphics = {};
        productionNs.emit('graphic:hide-all');
      });
      socket.on('graphic:logo', (logo) => {
        currentLogoBug = logo;
        productionNs.emit('graphic:logo', logo);
      });

      socket.on('media:play', (file) => {
        currentLiveMedia = file;
        productionNs.emit('media:play', file);
      });
      socket.on('media:stop', () => {
        currentLiveMedia = null;
        productionNs.emit('media:stop');
      });

      socket.on('switcher:action', (data) => {
        productionNs.emit('switcher:action', data);
      });
      socket.on('switcher:ftb', (data) => {
        currentFtb = Boolean(data?.fadeToBlack);
        productionNs.emit('switcher:ftb', { fadeToBlack: currentFtb });
      });

      socket.on('camera-cmd', ({ deviceId, cmd, payload } = {}) => {
        const targetSocketId = deviceSockets.get(deviceId);
        if (targetSocketId) {
          io.of('/devices').to(targetSocketId).emit('camera-cmd', { deviceId, cmd, payload });
        }
      });
    } catch (err) {
      console.error('[WS/production:connection] Error', err);
    }
  });

  // ── /signaling namespace (strictly authenticated & room-isolated) ──
  const signalingNs = io.of('/signaling');
  signalingNs.use(async (socket, next) => {
    try {
      const token = extractSocketToken(socket);
      if (token) {
        const camera = await verifyCameraSessionToken(token, helpers);
        if (camera) {
          socket.data.role = 'camera';
          socket.data.deviceId = camera.device.id;
          socket.data.allowedRooms = new Set([`camera-${camera.device.id}`]);
          return next();
        }
        const viewer = verifyViewerToken(token);
        if (viewer) {
          socket.data.role = 'viewer';
          socket.data.allowedRooms = new Set(
            viewer.scope === 'camera' && viewer.device_id
              ? [`camera-${viewer.device_id}`]
              : ['pgm-master']
          );
          return next();
        }
        const user = verifyJwt(token);
        if (canAccessOperatorChannel(user)) {
          socket.data.role = 'operator';
          socket.data.user = user;
          return next();
        }
        return next(new Error('Invalid or unauthorized signaling token'));
      }
      if (isLocalStudioSocket(socket)) {
        socket.data.role = 'operator';
        socket.data.local = true;
        return next();
      }
      return next(new Error('Authentication required for signaling'));
    } catch (err) {
      return next(new Error('Signaling authentication error'));
    }
  });

  const canJoinRoom = (socket, roomId) => {
    if (!roomId || typeof roomId !== 'string') return false;
    if (socket.data.role === 'operator') {
      return roomId === 'pgm-master' || roomId === 'pgm-producers' || roomId.startsWith('camera-');
    }
    return Boolean(socket.data.allowedRooms && socket.data.allowedRooms.has(roomId));
  };

  const sharesAuthorizedRoom = (socket, targetId) => {
    if (!targetId || typeof targetId !== 'string' || targetId === socket.id) return false;
    const targetSocket = signalingNs.sockets.get(targetId);
    if (!targetSocket) return false;

    for (const roomId of socket.rooms) {
      if (roomId === socket.id) continue;
      if (targetSocket.rooms.has(roomId)) return true;
      // PGM relay pairs pgm-producers <-> pgm-master
      if (roomId === 'pgm-producers' && targetSocket.rooms.has('pgm-master')) return true;
      if (roomId === 'pgm-master' && targetSocket.rooms.has('pgm-producers')) return true;
    }
    return false;
  };

  signalingNs.on('connection', (socket) => {
    socket.data.rooms = new Set();

    socket.on('offer', ({ targetId, sdp, streamId } = {}) => {
      if (!targetId || !sdp) return;
      if (socket.data.role === 'viewer') return; // Viewers only receive offers and send answers
      if (!sharesAuthorizedRoom(socket, targetId)) return;
      const enforcedStreamId = socket.data.role === 'camera' ? socket.data.deviceId : streamId;
      signalingNs.to(targetId).emit('offer', { fromId: socket.id, sdp, streamId: enforcedStreamId });
    });

    socket.on('answer', ({ targetId, sdp, streamId } = {}) => {
      if (!targetId || !sdp) return;
      if (!sharesAuthorizedRoom(socket, targetId)) return;
      signalingNs.to(targetId).emit('answer', { fromId: socket.id, sdp, streamId });
    });

    socket.on('ice-candidate', ({ targetId, candidate, streamId } = {}) => {
      if (!targetId || !candidate) return;
      if (!sharesAuthorizedRoom(socket, targetId)) return;
      const enforcedStreamId = socket.data.role === 'camera' ? socket.data.deviceId : streamId;
      signalingNs.to(targetId).emit('ice-candidate', { fromId: socket.id, candidate, streamId: enforcedStreamId });
    });

    socket.on('peer-rejected', ({ targetId, reason, streamId } = {}) => {
      if (!targetId || !sharesAuthorizedRoom(socket, targetId)) return;
      signalingNs.to(targetId).emit('peer-rejected', { fromId: socket.id, reason, streamId });
    });

    socket.on('join-room', ({ roomId } = {}) => {
      if (!canJoinRoom(socket, roomId)) {
        socket.emit('signaling:error', { message: `Not authorized to join room ${roomId || ''}` });
        return;
      }
      const room = signalingNs.adapter.rooms.get(roomId);
      if (room && room.has(socket.id)) return;

      socket.join(roomId);
      socket.data.rooms.add(roomId);

      if (roomId === 'pgm-producers') {
        const viewersRoom = signalingNs.adapter.rooms.get('pgm-master');
        const viewers = viewersRoom ? Array.from(viewersRoom) : [];
        socket.emit('room-peers', { peers: viewers, roomId: 'pgm-master' });
        socket.to('pgm-master').emit('peer-joined', { peerId: socket.id, roomId: 'pgm-producers' });
        return;
      }
      if (roomId === 'pgm-master') {
        socket.to('pgm-producers').emit('peer-joined', { peerId: socket.id, roomId });
        return;
      }

      const updatedRoom = signalingNs.adapter.rooms.get(roomId);
      const otherPeers = updatedRoom ? Array.from(updatedRoom).filter((id) => id !== socket.id) : [];
      socket.to(roomId).emit('peer-joined', { peerId: socket.id, roomId });
      if (otherPeers.length > 0) {
        socket.emit('room-peers', { peers: otherPeers, roomId });
      }
    });

    socket.on('request-offer', ({ targetId, roomId } = {}) => {
      if (targetId) {
        if (!sharesAuthorizedRoom(socket, targetId)) return;
        signalingNs.to(targetId).emit('need-offer', { fromId: socket.id, roomId });
      } else if (roomId) {
        if (!canJoinRoom(socket, roomId)) return;
        const destination = roomId === 'pgm-master' ? 'pgm-producers' : roomId;
        socket.to(destination).emit('need-offer', { fromId: socket.id, roomId });
      }
    });

    const broadcastPeerLeft = (roomId) => {
      socket.to(roomId).emit('peer-left', { peerId: socket.id, roomId });
      if (roomId === 'pgm-master') {
        socket.to('pgm-producers').emit('peer-left', { peerId: socket.id, roomId });
      }
    };

    socket.on('leave-room', ({ roomId } = {}) => {
      if (!roomId || !socket.rooms.has(roomId)) return;
      socket.leave(roomId);
      socket.data.rooms.delete(roomId);
      broadcastPeerLeft(roomId);
    });

    socket.on('disconnecting', () => {
      for (const roomId of socket.rooms) {
        if (roomId === socket.id) continue;
        broadcastPeerLeft(roomId);
      }
    });
  });

  // Default namespace — for public viewer pages (Home, Watch)
  const streamState = { active: false, title: '', viewerCount: 0, startedAt: null };
  io.on('connection', (socket) => {
    socket.emit('stream-state', streamState);

    socket.on('viewer-join', ({ username } = {}) => {
      socket.data.username = username;
      streamState.viewerCount = io.engine.clientsCount;
      io.emit('viewer-count', streamState.viewerCount);
    });

    socket.on('start-stream', ({ title } = {}) => {
      const token = extractSocketToken(socket);
      const user = token ? verifyJwt(token) : null;
      if (!canAccessOperatorChannel(user) && !isLocalStudioSocket(socket)) return;
      streamState.active = true;
      streamState.title = title || 'Loyadham Live';
      streamState.startedAt = new Date().toISOString();
      io.emit('stream-started', { title: streamState.title, startedAt: streamState.startedAt });
    });

    socket.on('stop-stream', () => {
      const token = extractSocketToken(socket);
      const user = token ? verifyJwt(token) : null;
      if (!canAccessOperatorChannel(user) && !isLocalStudioSocket(socket)) return;
      streamState.active = false;
      streamState.title = '';
      streamState.startedAt = null;
      io.emit('stream-ended');
    });

    socket.on('chat-message', (msg) => {
      io.emit('chat-message', { ...msg, id: Date.now(), timestamp: new Date().toISOString() });
    });

    socket.on('disconnect', () => {
      streamState.viewerCount = Math.max(0, io.engine.clientsCount - 1);
      io.emit('viewer-count', streamState.viewerCount);
    });
  });

  // Controller returned to app.set('streamController', ...) for revocation / status queries
  return {
    getStreamingStates,
    disconnectDevice: async (deviceId, reason = 'revoked') => {
      await endDeviceStream(deviceId, reason);
      const devSockId = deviceSockets.get(deviceId);
      if (devSockId) {
        deviceSockets.delete(deviceId);
        connectedDevices.delete(devSockId);
        const s = deviceNs.sockets.get(devSockId);
        if (s) {
          try { s.emit('device:error', { message: `Session ended: ${reason}` }); } catch (_) {}
          try { s.disconnect(true); } catch (_) {}
        }
      }
      // Kick any signaling socket owned by this revoked camera
      for (const [, s] of signalingNs.sockets) {
        if (s.data?.role === 'camera' && s.data?.deviceId === deviceId) {
          try { s.emit('signaling:error', { message: `Session ended: ${reason}` }); } catch (_) {}
          try { s.disconnect(true); } catch (_) {}
        }
      }
      try {
        await helpers.setDeviceOffline(deviceId);
        io.of('/production').emit('device:offline', { device_id: deviceId });
      } catch (_) {}
    },
  };
}

module.exports = { setupWebSocketChannels };
