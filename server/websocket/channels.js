const { helpers } = require('../db/database');

function setupWebSocketChannels(io) {
  const connectedDevices = new Map();
  const deviceSockets = new Map();

  const deviceNs = io.of('/devices');
  deviceNs.on('connection', (socket) => {
    console.log(`[WS/device] ${socket.id} connected`);

    socket.on('device:register', async ({ device_id, pairing_token }) => {
      try {
        const device = pairing_token ? await helpers.getDeviceByPairingToken(pairing_token) : await helpers.getDeviceById(device_id);
        if (!device) return socket.emit('device:error', { message: 'Invalid device' });
        const previousSocketId = deviceSockets.get(device.id);
        if (previousSocketId && previousSocketId !== socket.id) {
          connectedDevices.delete(previousSocketId);
        }
        connectedDevices.set(socket.id, device.id);
        deviceSockets.set(device.id, socket.id);
        await helpers.updateDeviceStatus(1, -1, -1, -1, '', 0, 0, '', '', device.id);
        await helpers.addLog(null, 'device', device.name, `"${device.name}" connected`, JSON.stringify({ device_id: device.id }));
        socket.emit('device:registered', { device_id: device.id, device_name: device.name });
        io.of('/production').emit('device:online', { device_id: device.id, device_name: device.name });
      } catch (err) {
        console.error('[WS/device:register] Error', err);
      }
    });

    socket.on('device:heartbeat', async (data) => {
      try {
        const did = connectedDevices.get(socket.id);
        if (!did) return;
        const { battery, signal, temperature, resolution, fps, bitrate, network_type, ip_address } = data;
        await helpers.updateDeviceStatus(1, battery??-1, signal??-1, temperature??-1, resolution||'', fps||0, bitrate||0, network_type||'', ip_address||'', did);
        await helpers.addSnapshot(did, null, bitrate||0, fps||0, 0, 0, battery??-1, signal??-1, resolution||'');
        io.of('/production').emit('device:heartbeat', { device_id: did, ...data });
      } catch (err) {
        console.error('[WS/device:heartbeat] Error', err);
      }
    });

    socket.on('disconnect', async () => {
      try {
        const did = connectedDevices.get(socket.id);
        connectedDevices.delete(socket.id);
        if (did) {
          // Only mark the device offline if this socket still owns the device
          // (a newer socket may have re-registered it already).
          if (deviceSockets.get(did) !== socket.id) return;
          deviceSockets.delete(did);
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

  const productionNs = io.of('/production');
  productionNs.on('connection', async (socket) => {
    try {
      socket.emit('devices:state', { devices: await helpers.getAllDevices() });
      socket.emit('streams:state', { streams: await helpers.getActiveStreams() });
      const ae = await helpers.getActiveEvent();
      if (ae) socket.emit('event:active', { event: ae });

      // Immediately send active PGM/PVW, overlay, graphics, and media to newly opened windows
      socket.emit('tally-update', currentTally);
      socket.emit('switcher:ftb', { fadeToBlack: currentFtb });
      if (currentTally.pgmId) socket.emit('device:tally', { deviceId: currentTally.pgmId, state: 'program' });
      socket.emit('overlay-update', currentOverlay);

      // Send all currently active live graphics
      Object.values(currentLiveGraphics).forEach(gfx => {
        socket.emit('graphic:show', gfx);
      });
      if (currentLogoBug) {
        socket.emit('graphic:logo', currentLogoBug);
      }
      if (currentLiveMedia) {
        socket.emit('media:play', currentLiveMedia);
      }
      
      socket.on('get-tally', () => {
        socket.emit('tally-update', currentTally);
        if (currentTally.pgmId) socket.emit('device:tally', { deviceId: currentTally.pgmId, state: 'program' });
      });

      socket.on('log:subscribe', async ({ event_id, limit }) => {
        try {
          socket.emit('logs:history', { logs: event_id ? await helpers.getLogsByEvent(event_id, limit||50) : await helpers.getRecentLogs(limit||50) });
        } catch (err) { console.error('[WS/log:subscribe] Error', err); }
      });
      
      socket.on('tally-update', ({ pgmId, pvwId }) => {
        currentTally = { pgmId, pvwId };
        io.of('/devices').emit('tally-update', { pgmId, pvwId });
        // Broadcast to all clients on /production (including ProgramOutput)
        productionNs.emit('tally-update', { pgmId, pvwId });
        if (pgmId) {
          productionNs.emit('device:tally', { deviceId: pgmId, state: 'program' });
        }
        if (pvwId) {
          productionNs.emit('device:tally', { deviceId: pvwId, state: 'preview' });
        }
      });

      socket.on('overlay-update', (overlay) => {
        currentOverlay = overlay;
        productionNs.emit('overlay-update', overlay);
      });

      socket.on('graphic:show', (graphic) => {
        if (graphic && graphic.id) {
          currentLiveGraphics[graphic.id] = graphic;
        }
        productionNs.emit('graphic:show', graphic);
      });
      socket.on('graphic:hide', (data) => {
        if (data && data.id) {
          delete currentLiveGraphics[data.id];
        }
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

      socket.on('camera-cmd', ({ deviceId, cmd, payload }) => {
        const targetSocketId = deviceSockets.get(deviceId);
        if (targetSocketId) {
          io.of('/devices').to(targetSocketId).emit('camera-cmd', { cmd, payload });
        }
      });
    } catch (err) {
      console.error('[WS/production:connection] Error', err);
    }
  });

  const signalingNs = io.of('/signaling');
  signalingNs.on('connection', (socket) => {
    socket.data.rooms = new Set();

    socket.on('offer', ({ targetId, sdp, streamId }) => {
      if (!targetId) return;
      signalingNs.to(targetId).emit('offer', { fromId: socket.id, sdp, streamId });
    });
    socket.on('answer', ({ targetId, sdp, streamId }) => {
      if (!targetId) return;
      signalingNs.to(targetId).emit('answer', { fromId: socket.id, sdp, streamId });
    });
    socket.on('ice-candidate', ({ targetId, candidate, streamId }) => {
      if (!targetId || !candidate) return;
      signalingNs.to(targetId).emit('ice-candidate', { fromId: socket.id, candidate, streamId });
    });
    socket.on('join-room', ({ roomId } = {}) => {
      if (!roomId) return;
      // Check if already in this room — if so, skip to avoid redundant peer-joined/room-peers events
      const room = signalingNs.adapter.rooms.get(roomId);
      if (room && room.has(socket.id)) {
        return;
      }
      socket.join(roomId);
      socket.data.rooms.add(roomId);

      // PGM relay protocol: viewers (ProgramOutput) sit in 'pgm-master', while
      // Production instances sit in 'pgm-producers'. Each side gets told about
      // the other so a reload on either end renegotiates immediately and a
      // reconnect can reconcile stale viewer ids.
      if (roomId === 'pgm-producers') {
        const viewersRoom = signalingNs.adapter.rooms.get('pgm-master');
        const viewers = viewersRoom ? Array.from(viewersRoom) : [];
        socket.emit('room-peers', { peers: viewers, roomId: 'pgm-master' });
        socket.to('pgm-master').emit('peer-joined', { peerId: socket.id, roomId: 'pgm-producers' });
        return;
      }
      if (roomId === 'pgm-master') {
        // Only relay producers are told a viewer joined; other viewers don't need it.
        socket.to('pgm-producers').emit('peer-joined', { peerId: socket.id, roomId });
        return;
      }

      const updatedRoom = signalingNs.adapter.rooms.get(roomId);
      const otherPeers = updatedRoom ? Array.from(updatedRoom).filter(id => id !== socket.id) : [];
      // Notify other peers in room that a new peer joined
      socket.to(roomId).emit('peer-joined', { peerId: socket.id, roomId });
      // Also notify this newly joined peer about existing peers in the room
      if (otherPeers.length > 0) {
        socket.emit('room-peers', { peers: otherPeers, roomId });
      }
    });
    socket.on('request-offer', ({ targetId, roomId } = {}) => {
      if (targetId) {
        signalingNs.to(targetId).emit('need-offer', { fromId: socket.id, roomId });
      } else if (roomId) {
        // Broadcast to everyone else in the room (camera or relay owner will offer)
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
      if (!roomId) return;
      socket.leave(roomId);
      socket.data.rooms.delete(roomId);
      broadcastPeerLeft(roomId);
    });

    // Notify every room this socket was in so peers can tear down dead
    // connections immediately instead of waiting for ICE timeouts.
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

    socket.on('viewer-join', ({ username }) => {
      socket.data.username = username;
      streamState.viewerCount = io.engine.clientsCount;
      io.emit('viewer-count', streamState.viewerCount);
    });

    socket.on('start-stream', ({ title }) => {
      streamState.active = true;
      streamState.title = title || 'Loyadham Live';
      streamState.startedAt = new Date().toISOString();
      io.emit('stream-started', { title: streamState.title, startedAt: streamState.startedAt });
    });

    socket.on('stop-stream', () => {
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
}

module.exports = { setupWebSocketChannels };
