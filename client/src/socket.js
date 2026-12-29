import { io } from 'socket.io-client';

const URL = import.meta.env.VITE_API_URL || '';

// Default transports (polling first, then websocket upgrade) are the most
// reliable on mobile networks and behind tunnels/proxies.
const opts = {
  autoConnect: false,
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 500,
  reconnectionDelayMax: 5000,
  randomizationFactor: 0.5,
  timeout: 20000,
};

export const productionSocket = io(`${URL}/production`, opts);
export const deviceSocket = io(`${URL}/devices`, opts);
export const signalingSocket = io(`${URL}/signaling`, opts);
// General socket for public viewer pages (Home, Watch)
export const socket = io(URL, opts);
