import { io } from 'socket.io-client';

const URL = import.meta.env.VITE_API_URL || '';

function getAuthToken() {
  try {
    return localStorage.getItem('ag_token') || undefined;
  } catch (_) {
    return undefined;
  }
}

// Default transports (polling first, then websocket upgrade) are the most
// reliable on mobile networks and behind tunnels/proxies.
export const SOCKET_BASE_OPTS = {
  autoConnect: false,
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 500,
  reconnectionDelayMax: 5000,
  randomizationFactor: 0.5,
  timeout: 20000,
};

const opts = {
  ...SOCKET_BASE_OPTS,
  auth: (cb) => cb({ token: getAuthToken() }),
};

export const productionSocket = io(`${URL}/production`, opts);
export const deviceSocket = io(`${URL}/devices`, opts);
export const signalingSocket = io(`${URL}/signaling`, opts);
// General socket for public viewer pages (Home, Watch)
export const socket = io(URL, opts);

/**
 * Create a scoped Socket.IO client authenticated with a specific short-lived
 * viewer or camera session token (used by OBS/vMix /output/:id?vt=... so it
 * never overwrites studio credentials in localStorage).
 */
export function createScopedSocket(namespace, token) {
  return io(`${URL}${namespace}`, {
    ...SOCKET_BASE_OPTS,
    auth: { token: token || getAuthToken() },
  });
}
