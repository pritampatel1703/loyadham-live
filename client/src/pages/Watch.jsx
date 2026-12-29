import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Eye, X, ArrowLeft, ArrowRight, Play, UserRound, Clock3, MoonStar, Radio,
  MessageCircle, Wifi, WifiOff, Loader2,
} from 'lucide-react';
import { socket } from '../socket';
import Chat from '../components/Chat';
import { getIceConfig } from '../webrtc';
import { LoyadhamMark, StatusBadge } from '../components/ui/kit';

export default function Watch() {
  const navigate = useNavigate();
  const videoRef = useRef(null);
  const pcRef = useRef(null);                 // RTCPeerConnection
  const pendingCandidates = useRef([]);       // ICE candidates received before offer processed

  const [streamState, setStreamState] = useState({ active: false, title: '', viewerCount: 0 });
  const [connStatus, setConnStatus]   = useState('idle'); // idle | connecting | connected | offline
  const [messages, setMessages]       = useState([]);
  const [username, setUsername]       = useState('');
  const [nameInput, setNameInput]     = useState('');
  const [showPrompt, setShowPrompt]   = useState(true);

  // ── WebRTC helpers ──────────────────────────────────────────────────────────
  async function createPeerConnection(adminSocketId) {
    const iceConfig = await getIceConfig();
    const pc = new RTCPeerConnection(iceConfig);
    pcRef.current = pc;

    pc.ontrack = (e) => {
      if (videoRef.current && e.streams[0]) {
        videoRef.current.srcObject = e.streams[0];
        // Explicitly call play() — required on iOS Safari and some Android browsers
        videoRef.current.play().catch(err => console.warn('[Video] Autoplay blocked:', err));
      }
      setConnStatus('connected');
    };

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        socket.emit('ice-candidate', { targetId: adminSocketId, candidate: e.candidate });
      }
    };

    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'failed')       setConnStatus('failed');
      if (s === 'disconnected') setConnStatus('connecting');
      if (s === 'closed')       setConnStatus('idle');
    };

    return pc;
  }

  async function handleOffer({ fromId, sdp }) {
    if (pcRef.current) { pcRef.current.close(); }
    setConnStatus('connecting');

    const pc = await createPeerConnection(fromId);
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));

    // Flush queued ICE candidates
    for (const c of pendingCandidates.current) {
      try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch (_) {}
    }
    pendingCandidates.current = [];

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit('answer', { targetId: fromId, sdp: pc.localDescription });
  }

  async function handleIceCandidate({ candidate }) {
    if (pcRef.current?.remoteDescription) {
      try { await pcRef.current.addIceCandidate(new RTCIceCandidate(candidate)); } catch (_) {}
    } else {
      pendingCandidates.current.push(candidate);
    }
  }

  // ── Join stream after username entered ─────────────────────────────────────
  function joinStream() {
    const name = nameInput.trim() || 'Guest';
    setUsername(name);
    setShowPrompt(false);
    socket.emit('viewer-join', { username: name });
  }

  // ── Socket lifecycle ────────────────────────────────────────────────────────
  useEffect(() => {
    socket.connect();

    socket.on('stream-state', (state) => {
      setStreamState(state);
      if (!state.active) setConnStatus('offline');
    });

    socket.on('stream-started', ({ title, startedAt }) => {
      setStreamState(prev => ({ ...prev, active: true, title, startedAt }));
      setConnStatus('idle');
    });

    socket.on('stream-ended', () => {
      setStreamState(prev => ({ ...prev, active: false }));
      setConnStatus('offline');
      if (pcRef.current) { pcRef.current.close(); pcRef.current = null; }
      if (videoRef.current) videoRef.current.srcObject = null;
    });

    socket.on('viewer-count', (count) =>
      setStreamState(prev => ({ ...prev, viewerCount: count }))
    );

    socket.on('offer', handleOffer);
    socket.on('ice-candidate', handleIceCandidate);
    socket.on('chat-message', (msg) => setMessages(prev => [...prev, msg]));

    return () => {
      socket.off('stream-state');
      socket.off('stream-started');
      socket.off('stream-ended');
      socket.off('viewer-count');
      socket.off('offer');
      socket.off('ice-candidate');
      socket.off('chat-message');
      if (pcRef.current) { pcRef.current.close(); }
      socket.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function sendMessage(message) {
    socket.emit('chat-message', { username, message, isAdmin: false });
  }

  // ── Username prompt screen ──────────────────────────────────────────────────
  if (showPrompt) {
    return (
      <div className="watchx-prompt">
        <div className="pp-ambient" aria-hidden="true">
          <span className="pp-ambient-glow pp-glow-a" />
          <span className="pp-ambient-glow pp-glow-b" />
          <span className="pp-ambient-grid" />
          <span className="pp-ambient-noise" />
        </div>

        <div className="watchx-prompt-card">
          <div className="watchx-prompt-brand">
            <span className="watchx-prompt-mark"><LoyadhamMark size={42} /></span>
            <div>
              <strong>Loyadham</strong>
              <span>Live spiritual broadcast</span>
            </div>
          </div>

          {streamState.active ? (
            <div className="watchx-prompt-status is-live">
              <span className="homex-live-badge"><i /> LIVE</span>
              <span className="watchx-prompt-viewers"><Eye size={13} /> {streamState.viewerCount} watching</span>
            </div>
          ) : (
            <div className="watchx-prompt-status">
              <span className="watchx-standby"><Clock3 size={12} /> No stream right now</span>
              <span>Waiting room is open</span>
            </div>
          )}

          <h2>Join the stream</h2>
          <p>Enter your name to watch and participate in live chat.</p>

          <div className="watchx-prompt-field">
            <UserRound size={16} />
            <input
              id="viewer-name-input"
              className="watchx-input"
              type="text"
              placeholder="Your name…"
              value={nameInput}
              onChange={e => setNameInput(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && joinStream()}
              maxLength={30}
              autoFocus
            />
          </div>

          <button
            id="join-stream-btn"
            className="homex-watch-btn watchx-join-btn"
            onClick={joinStream}
          >
            {streamState.active
              ? <><Play size={16} fill="currentColor" /> Watch live</>
              : <>Go to waiting room <ArrowRight size={15} /></>}
          </button>

          <button type="button" className="watchx-back" onClick={() => navigate('/')}>
            <ArrowLeft size={14} /> Back to Loyadham
          </button>
        </div>
      </div>
    );
  }

  // ── Main watch page ─────────────────────────────────────────────────────────
  const connectionLabel = connStatus === 'connected'
    ? 'Connected'
    : connStatus === 'offline'
      ? 'Offline'
      : connStatus === 'failed'
        ? 'Connection failed'
        : streamState.active ? 'Connecting' : 'Waiting';

  return (
    <div className="watchx-page">
      <header className="watchx-header">
        <div className="watchx-header-left">
          <span className="watchx-header-mark"><LoyadhamMark size={30} /></span>
          <div className="watchx-header-copy">
            <strong>Loyadham Live</strong>
            <span>Live spiritual broadcast</span>
          </div>
          {streamState.active && (
            <span className="homex-live-badge sm"><i /> LIVE</span>
          )}
        </div>
        <div className="watchx-header-right">
          <span className="watchx-viewers"><Eye size={14} /> <strong>{streamState.viewerCount}</strong><small>watching</small></span>
          <button type="button" className="watchx-leave" onClick={() => navigate('/')} title="Leave stream" aria-label="Leave stream">
            <X size={16} />
          </button>
        </div>
      </header>

      <div className="watchx-body">
        {/* Video area */}
        <section className="watchx-video-col">
          <div className="watchx-video-frame">
            {/* Always render video so videoRef is available when ontrack fires.
                Hiding via CSS instead of conditional rendering fixes the black video bug. */}
            <video
              ref={videoRef}
              id="stream-video"
              autoPlay
              playsInline
              className="watchx-video"
              style={{ display: connStatus === 'connected' ? 'block' : 'none' }}
            />

            {connStatus !== 'connected' && (
              connStatus === 'offline' ? (
                <div className="watchx-placeholder">
                  <span className="watchx-placeholder-mark"><MoonStar size={30} strokeWidth={1.4} /></span>
                  <h3>Stream has ended</h3>
                  <p>Thank you for watching. May you be blessed.</p>
                  <button type="button" className="homex-watch-btn watchx-placeholder-btn" onClick={() => navigate('/')}>
                    <ArrowLeft size={15} /> Go home
                  </button>
                </div>
              ) : (
                <div className="watchx-placeholder">
                  <span className={`watchx-placeholder-mark ${streamState.active ? 'is-connecting' : ''}`}>
                    <LoyadhamMark size={42} />
                    {streamState.active && <span className="watchx-ring" aria-hidden="true" />}
                  </span>
                  <h3>{streamState.active ? 'Connecting to stream…' : 'Waiting for stream to start'}</h3>
                  <p>
                    {streamState.active
                      ? 'Setting up your live connection, please wait…'
                      : 'You will be connected automatically when Loyadham goes live.'}
                  </p>
                  <StatusBadge tone={streamState.active ? 'warn' : 'neutral'}>
                    {streamState.active ? <><Loader2 size={11} className="spin" /> Negotiating WebRTC</> : 'Standby · auto-connect is on'}
                  </StatusBadge>
                </div>
              )
            )}

            {connStatus === 'connected' && (
              <div className="watchx-overlay-live">
                <span className="homex-live-badge sm"><i /> LIVE</span>
                <span className="watchx-overlay-viewers"><Eye size={12} /> {streamState.viewerCount}</span>
              </div>
            )}
          </div>

          <div className="watchx-under">
            <div className="watchx-under-main">
              <span className="pp-eyebrow">Now watching</span>
              <h1>
                {connStatus === 'connected' && streamState.title
                  ? streamState.title
                  : streamState.active
                    ? 'Connecting to Loyadham Live'
                    : 'Waiting for the next broadcast'}
              </h1>
              <p>
                {connStatus === 'connected'
                  ? 'You are watching the live broadcast. Say hello in the chat and stay for the whole program.'
                  : streamState.active
                    ? 'Your stream will begin as soon as the connection is ready.'
                    : 'This page will connect automatically when the broadcast begins.'}
              </p>
            </div>
            <div className="watchx-under-meta">
              <StatusBadge tone={connStatus === 'connected' ? 'on' : streamState.active ? 'warn' : 'neutral'}>
                {connStatus === 'connected' ? <Wifi size={11} /> : <WifiOff size={11} />}
                {connectionLabel}
              </StatusBadge>
              <span className="watchx-meta-chip"><Radio size={12} /> WebRTC feed</span>
              <span className="watchx-meta-chip"><MessageCircle size={12} /> Live chat</span>
              <span className="watchx-meta-chip mono">Signed in as {username}</span>
            </div>
          </div>
        </section>

        {/* Chat sidebar */}
        <aside className="watchx-chat-col" aria-label="Live chat">
          <Chat
            messages={messages}
            onSend={sendMessage}
            username={username}
            disabled={!streamState.active}
          />
        </aside>
      </div>
    </div>
  );
}
