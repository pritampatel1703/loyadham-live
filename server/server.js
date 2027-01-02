require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const app = express();

// === LOCAL RENDERLESS MODE ===
// Prevent server from crashing and shutting down port 4000 if the offline database throws errors
process.on('unhandledRejection', (reason, promise) => {
  console.error('[CRASH PREVENTED] Unhandled Rejection:', reason.message || reason);
});
process.on('uncaughtException', (err) => {
  console.error('[CRASH PREVENTED] Uncaught Exception:', err.message || err);
});

const { buildCorsOriginHandler } = require('./services/streamAuth');

// CORS — strict allowlist (env origins + active tunnel URL + local dev hosts only)
const corsOriginHandler = buildCorsOriginHandler();
app.use(cors({ origin: corsOriginHandler, credentials: true }));
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=()');
  next();
});
app.use(express.json({ limit: '10mb' }));

// Serve static client build if dist exists (works in production or standalone)
const clientDist = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  const compression = require('compression');
  // gzip: the production bundle is ~2MB; compression brings it to ~470KB so
  // phones load the dashboard in seconds through the public tunnel on any
  // network. Live FLV video streams are excluded — they are already-encoded
  // binary and would only burn CPU.
  app.use(compression({
    filter: (req, res) => (req.url && req.url.startsWith('/rtmp-flv')
      ? false
      : compression.filter(req, res)),
  }));
  app.use(express.static(clientDist, {
    setHeaders: (res, filePath) => {
      // Vite fingerprints /assets/* filenames, so phones may cache them
      // forever; the HTML entry must always be revalidated because it
      // references those hashed names.
      if (filePath.includes(`${path.sep}assets${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  }));
}

app.get('/health', (_req, res) => res.json({ status: 'ok', platform: 'Pixel Perfect', version: '2.0.0' }));
app.get('/ping', (_req, res) => res.send('pong'));

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: corsOriginHandler,
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

const PORT = process.env.PORT || 3001;

const { initDatabase } = require('./db/database');

(async () => {
  await initDatabase();

  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/devices', require('./routes/devices'));
  app.use('/api/streams', require('./routes/streams'));
  app.use('/api/events', require('./routes/events'));
  app.use('/api/vmix', require('./routes/vmix'));
  app.use('/api/atem', require('./routes/atem'));
  app.use('/api/switchers', require('./routes/switchers'));
  app.use('/api/analytics', require('./routes/analytics'));
  app.use('/api/turn', require('./routes/turn'));
  app.use('/api/rtmp', require('./routes/rtmp'));
  app.use('/api/system', require('./routes/system'));
  app.use('/api/graphics', require('./routes/graphics'));
  app.use('/api/media', require('./routes/media'));
  app.use('/api/ptz', require('./routes/ptz'));

  app.set('io', io);

  // RTMP-FLV Proxy — allows viewing RTMP streams through port 4000 (bypasses firewall/CORS issues)
  app.get('/rtmp-flv/*', (req, res) => {
    const streamPath = req.params[0]; // e.g. "live/dji1.flv"
    const rtmpHttpPort = process.env.RTMP_HTTP_PORT || '8009';
    const targetUrl = `http://127.0.0.1:${rtmpHttpPort}/${streamPath}`;
    
    // Disable Nagle's algorithm on sockets for immediate packet dispatch
    if (req.socket) req.socket.setNoDelay(true);
    if (res.socket) {
      res.socket.setNoDelay(true);
      res.socket.setKeepAlive(true, 10000);
    }

    const http = require('http');
    const proxyReq = http.get(targetUrl, { agent: false }, (proxyRes) => {
      if (proxyRes.socket) {
        proxyRes.socket.setNoDelay(true);
        proxyRes.socket.setKeepAlive(true, 10000);
      }
      proxyRes.on('error', () => {
        if (!res.destroyed) res.destroy();
      });

      const headers = { ...proxyRes.headers };
      headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
      headers['Pragma'] = 'no-cache';
      headers['Expires'] = '0';
      headers['X-Accel-Buffering'] = 'no';
      headers['Connection'] = 'keep-alive';

      res.writeHead(proxyRes.statusCode, headers);
      proxyRes.pipe(res);
    });

    proxyReq.on('error', (err) => {
      if (!res.headersSent) {
        res.status(500).send('RTMP Proxy Error: ' + err.message);
      } else {
        res.destroy();
      }
    });

    res.on('error', () => {
      proxyReq.destroy();
    });

    req.on('close', () => {
      proxyReq.destroy();
    });
  });

  const { setupWebSocketChannels } = require('./websocket/channels');
  const streamController = setupWebSocketChannels(io);
  app.set('streamController', streamController);

  // Start RTMP ingest server (for DJI Pocket 3, GoPro, etc.)
  // Only starts when ENABLE_RTMP=true is set
  const { setupRtmpServer } = require('./rtmp/rtmpServer');
  setupRtmpServer(io);

  // SPA fallback — serve index.html for client-side routing (Production, Output, Camera, etc.)
  if (fs.existsSync(clientDist)) {
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  server.listen(PORT, () => {
    console.log(`\n⚡ Pixel Perfect Broadcast Platform — Server running on port ${PORT}`);
    console.log(`   Dashboard: http://localhost:${PORT}`);
    console.log(`   API:       http://localhost:${PORT}/api\n`);
  });
})();

process.on('uncaughtException', (err) => console.error('[ERROR] Uncaught:', err));
process.on('unhandledRejection', (reason) => console.error('[ERROR] Unhandled:', reason));