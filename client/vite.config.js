import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    // Self-signed SSL is needed for phone camera testing (getUserMedia requires HTTPS).
    // Set VITE_HTTP=1 for plain-HTTP local desktop preview / automated UI checks.
    command === 'serve' && !process.env.VITE_HTTP && basicSsl(),
  ].filter(Boolean),
  server: {
    host: true, // Listen on all local IPs
    // Cloudflare Quick Tunnels generate a new random *.trycloudflare.com hostname.
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        xfwd: true,
      },
      '/socket.io': {
        target: 'http://localhost:3001',
        ws: true,
        xfwd: true,
      },
      '/rtmp-flv': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        xfwd: true,
      },
    }
  }
}));
