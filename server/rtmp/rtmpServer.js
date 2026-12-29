/**
 * RTMP Ingest Server — for DJI Pocket 3, GoPro, and other RTMP cameras
 *
 * Architecture:
 *   Camera (DJI/GoPro) --RTMP--> This Server --HTTP-FLV--> Browser (Production Dashboard)
 *
 * Ports:
 *   RTMP: 1935 (cameras push here)
 *   HTTP-FLV: 8000 (browser plays from here)
 *
 * Usage:
 *   Camera RTMP URL:  rtmp://<server-ip>:1935/live/<stream-key>
 *   Browser FLV URL:  http://<server-ip>:8000/live/<stream-key>.flv
 *
 * Environment:
 *   ENABLE_RTMP=true   — required to start the RTMP server
 *   RTMP_PORT=1935     — RTMP listening port (default: 1935)
 *   RTMP_HTTP_PORT=8000 — HTTP-FLV port (default: 8000)
 */

let NodeMediaServer;
try {
  NodeMediaServer = require('node-media-server');
} catch (e) {
  // node-media-server not installed — RTMP feature unavailable
}

// Track active RTMP streams
const activeStreams = new Map(); // streamPath -> { startTime, ip, app, stream }

function setupRtmpServer(io) {
  if (!NodeMediaServer) {
    console.log('[RTMP] node-media-server not installed — RTMP ingest disabled');
    return null;
  }

  if (process.env.ENABLE_RTMP !== 'true') {
    console.log('[RTMP] RTMP ingest disabled (set ENABLE_RTMP=true to enable)');
    return null;
  }

  const rtmpPort = parseInt(process.env.RTMP_PORT || '1935', 10);
  const httpPort = parseInt(process.env.RTMP_HTTP_PORT || '8009', 10);

  const config = {
    logType: 1, // 0=none, 1=error, 2=normal, 3=debug
    rtmp: {
      port: rtmpPort,
      chunk_size: 4096,
      gop_cache: false,
      ping: 5,
      ping_timeout: 15,
    },
    http: {
      port: httpPort,
      allow_origin: '*',
      mediaroot: './media',
    },
  };

  const nms = new NodeMediaServer(config);

  // Tune Node-Media-Server v4 for low-latency 1080p60/4K without modifying node_modules:
  // 1) Enable TCP_NODELAY on ingest and HTTP-FLV sockets (v4 leaves Nagle on).
  // 2) Cap FLV GOP cache (v4 ignores gop_cache:false and buffers up to 4096 packets).
  // 3) Skip per-frame RTMP chunk encoding when no RTMP subscriber is listening.
  // 4) Enforce per-subscriber backpressure (drop inter-frames until next keyframe past 2 MB).
  let nmsFlv = null;
  let nmsRtmp = null;
  let decodeAmf0Data = null;
  try {
    nmsFlv = require('node-media-server/src/protocol/flv.js');
    nmsRtmp = require('node-media-server/src/protocol/rtmp.js');
    ({ decodeAmf0Data } = require('node-media-server/src/protocol/amf.js'));
  } catch (_) {}

  const MAX_GOP_PACKETS = 180; // ~3s @ 60fps
  const MAX_GOP_BYTES = 4 * 1024 * 1024; // 4 MB cap prevents huge stale 4K bursts
  const SUBSCRIBER_HIGH_WATER = 2 * 1024 * 1024; // 2 MB queued -> drop until next IDR keyframe

  const tuneBroadcast = (broadcast) => {
    if (!broadcast || broadcast.__ppTuned || !nmsFlv || !nmsRtmp || !decodeAmf0Data) return;
    broadcast.__ppTuned = true;
    broadcast.__flvGopBytes = 0;

    broadcast.broadcastMessage = (packet) => {
      if (packet.flags === 5) {
        try {
          const metadata = decodeAmf0Data(packet.data);
          if (broadcast.publisher && metadata.cmd === '@setDataFrame' && metadata.dataObj !== null) {
            broadcast.publisher.audioCodec = metadata.dataObj.audiocodecid;
            broadcast.publisher.audioChannels = metadata.dataObj.stereo ? 2 : 1;
            broadcast.publisher.audioSamplerate = metadata.dataObj.audiosamplerate;
            broadcast.publisher.audioDatarate = metadata.dataObj.audiodatarate;
            broadcast.publisher.videoCodec = metadata.dataObj.videocodecid;
            broadcast.publisher.videoWidth = metadata.dataObj.width;
            broadcast.publisher.videoHeight = metadata.dataObj.height;
            broadcast.publisher.videoFramerate = metadata.dataObj.framerate;
            broadcast.publisher.videoDatarate = metadata.dataObj.videodatarate;
          }
        } catch (_) {}
      }

      let hasFlvSub = false;
      let hasRtmpSub = false;
      broadcast.subscribers.forEach((sub) => {
        if (sub.protocol === 'flv') hasFlvSub = true;
        else if (sub.protocol === 'rtmp') hasRtmpSub = true;
      });

      const isHeaderOrMeta = packet.flags === 0 || packet.flags === 2 || packet.flags === 5;
      const flvMessage = nmsFlv.createMessage(packet);
      // Skip expensive RTMP chunk splitting on 4K60 frames unless an RTMP player actually exists
      const rtmpMessage = (hasRtmpSub || isHeaderOrMeta) ? nmsRtmp.createMessage(packet) : null;

      switch (packet.flags) {
        case 0:
          broadcast.flvAudioHeader = Buffer.from(flvMessage);
          if (rtmpMessage) broadcast.rtmpAudioHeader = Buffer.from(rtmpMessage);
          break;
        case 2:
          broadcast.flvVideoHeader = Buffer.from(flvMessage);
          if (rtmpMessage) broadcast.rtmpVideoHeader = Buffer.from(rtmpMessage);
          break;
        case 5:
          broadcast.flvMetaData = Buffer.from(flvMessage);
          if (rtmpMessage) broadcast.rtmpMetaData = Buffer.from(rtmpMessage);
          break;
        case 3:
          // Fresh IDR keyframe: reset GOP cache so late joiners start at the current GOP only
          broadcast.flvGopCache?.clear();
          broadcast.flvGopCache = new Set([flvMessage]);
          broadcast.__flvGopBytes = flvMessage.length;
          if (hasRtmpSub && rtmpMessage) {
            broadcast.rtmpGopCache?.clear();
            broadcast.rtmpGopCache = new Set([rtmpMessage]);
          } else {
            broadcast.rtmpGopCache?.clear();
            broadcast.rtmpGopCache = null;
          }
          break;
        case 1:
        case 4:
          if (broadcast.flvGopCache) {
            if (broadcast.flvGopCache.size < MAX_GOP_PACKETS && broadcast.__flvGopBytes + flvMessage.length <= MAX_GOP_BYTES) {
              broadcast.flvGopCache.add(flvMessage);
              broadcast.__flvGopBytes += flvMessage.length;
            } else {
              // Cache overflowed (e.g., long GOP at 4K) — drop stale cache until next keyframe
              broadcast.flvGopCache.clear();
              broadcast.flvGopCache = null;
              broadcast.__flvGopBytes = 0;
            }
          }
          if (hasRtmpSub && rtmpMessage && broadcast.rtmpGopCache && broadcast.rtmpGopCache.size < MAX_GOP_PACKETS) {
            broadcast.rtmpGopCache.add(rtmpMessage);
          }
          break;
      }

      if (!hasFlvSub && !hasRtmpSub) return;

      broadcast.subscribers.forEach((sub) => {
        if (sub.protocol === 'flv') {
          const sock = sub.res?.socket || sub.res?._socket;
          const queued = (sub.res?.writableLength || 0) + (sock?.writableLength || 0) + (sub.res?.bufferedAmount || 0);
          if (packet.flags === 3) {
            sub.__dropUntilKeyframe = false;
          } else if (packet.flags === 4) {
            if (queued > SUBSCRIBER_HIGH_WATER) {
              sub.__dropUntilKeyframe = true;
            }
            if (sub.__dropUntilKeyframe) return;
          }
          sub.sendBuffer(flvMessage);
        } else if (sub.protocol === 'rtmp' && rtmpMessage) {
          sub.sendBuffer(rtmpMessage);
        }
      });
    };
  };

  nms.on('prePlay', (session) => {
    try {
      session?.req?.socket?.setNoDelay?.(true);
      session?.res?.socket?.setNoDelay?.(true);
      session?.socket?.setNoDelay?.(true);
      tuneBroadcast(session?.broadcast);
    } catch (_) {}
  });

  // Log stream events
  nms.on('preConnect', (id, args) => {
    console.log('[RTMP] Client connecting:', id, args);
  });

  nms.on('postConnect', (id, args) => {
    console.log('[RTMP] Client connected:', id);
  });

  // Enhanced stream detection to handle different library versions/behaviors
  const handleStreamStart = (id, streamPath, args) => {
    // Some versions pass the session object as 'id', and it contains the path
    const sessionPath = id && typeof id === 'object' ? id.streamPath : null;
    const actualPath = streamPath || (args && args.streamPath) || sessionPath;
    
    if (!actualPath) {
      // Still missing? This might be a connection event rather than a publish event
      return;
    }

    console.log('[RTMP] ✅ Stream Registered:', actualPath);
    try {
      if (id && typeof id === 'object') {
        id.socket?.setNoDelay?.(true);
        id.socket?.setKeepAlive?.(true, 10000);
        tuneBroadcast(id.broadcast);
      }
    } catch (_) {}
    const parts = actualPath.split('/');
    const streamKey = parts[parts.length - 1];

    activeStreams.set(actualPath, {
      id: (id && typeof id === 'object') ? id.id : id,
      streamKey,
      startTime: Date.now(),
      app: parts[1] || 'live',
    });

    if (io) {
      io.of('/production').emit('rtmp:stream-start', {
        streamKey,
        streamPath: actualPath,
        flvUrl: `/rtmp-flv${actualPath}.flv`,
      });
    }
  };

  // Listen to both pre and post to be safe
  nms.on('prePublish', handleStreamStart);
  nms.on('postPublish', handleStreamStart);

  nms.on('donePublish', (id, streamPath, args) => {
    const actualPath = streamPath || (args && args.streamPath);
    if (!actualPath) return;
    
    console.log('[RTMP] ⏹️ Stream Ended:', actualPath);
    const parts = actualPath.split('/');
    const streamKey = parts[parts.length - 1];

    activeStreams.delete(actualPath);

    if (io) {
      io.of('/production').emit('rtmp:stream-end', { streamKey, streamPath });
    }
  });

  nms.on('doneConnect', (id, args) => {
    console.log('[RTMP] Client disconnected:', id);
  });

  try {
    nms.run();
    console.log(`[RTMP] ✅ RTMP server running on rtmp://0.0.0.0:${rtmpPort}`);
    console.log(`[RTMP] ✅ HTTP-FLV server running on http://0.0.0.0:${httpPort}`);
    console.log(`[RTMP] 📷 Camera RTMP URL: rtmp://<your-ip>:${rtmpPort}/live/<stream-key>`);
    console.log(`[RTMP] 🌐 Browser FLV URL: http://<your-ip>:${httpPort}/live/<stream-key>.flv`);
  } catch (err) {
    console.error('[RTMP] Failed to start:', err.message);
    return null;
  }

  return nms;
}

function getActiveStreams() {
  return Array.from(activeStreams.entries()).map(([path, info]) => ({
    streamPath: path,
    streamKey: info.streamKey,
    app: info.app,
    uptime: Math.floor((Date.now() - info.startTime) / 1000),
  }));
}

module.exports = { setupRtmpServer, getActiveStreams };
