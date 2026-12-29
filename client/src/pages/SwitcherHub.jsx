import { useState, useEffect, useRef } from 'react';
import {
  SlidersHorizontal, Plus, X, Trash2, Cable, Plug, Loader2, Radio, RefreshCw,
  Scissors, Square, ArrowLeftRight, Film, Bot, Expand, Keyboard, Power,
  ListVideo, Zap, Video, Mic, Users, User, PictureInPicture2, PictureInPicture,
  CircleDot, Play, Pause, Circle, Clock3, Layers, Tv, MonitorPlay, Music,
  Cast, Factory, RadioTower, Wifi, WifiOff, MoveRight, PanelTop,
} from 'lucide-react';
import { switcherApi, analyticsApi } from '../api/client';
import { productionSocket } from '../socket';
import { PageHeader, StatusBadge } from '../components/ui/kit';
import Modal from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

/* ═══════════════════════════════════════════════════════════
   SWITCHER HUB — Cross-brand unified video mixer control
   Supports ATEM, OBS, Datavideo, Roland, TriCaster, Panasonic,
   FOR-A, Livestream/Mevo and OSEE.
   ═══════════════════════════════════════════════════════════ */

const MFR_THEME = {
  atem: { accent: '#ff5b52', label: 'Blackmagic ATEM', tag: 'UDP/ATEM', models: 'ATEM Mini, Mini Pro, Mini Pro ISO, Mini Extreme, Mini Extreme ISO, SDI, Television Studio, Constellation 8K' },
  obs: { accent: '#6cb8ff', label: 'OBS Studio', tag: 'WebSocket', models: 'OBS 28+, OBS 30+' },
  datavideo: { accent: '#6cb8ff', label: 'Datavideo', tag: 'TCP/dVIP', models: 'SE-500HD, SE-650, SE-1200MU, SE-2200, SE-3200, HS-1300, HS-1600T, HS-2200' },
  roland: { accent: '#ff7a72', label: 'Roland', tag: 'TCP/RCP', models: 'VR-1HD, VR-4HD, VR-6HD, VR-50HD MK II, V-02HD, V-160HD' },
  tricaster: { accent: '#86e7a7', label: 'NewTek TriCaster', tag: 'HTTP/DataLink', models: 'TriCaster Mini, TC1, TC2, TC2 Elite' },
  panasonic: { accent: '#6cb8ff', label: 'Panasonic', tag: 'HTTP/CGI', models: 'AV-HLC100, AV-HSW10, AW-RP150' },
  fora: { accent: '#ffca7d', label: 'FOR-A', tag: 'TCP', models: 'HVS-100, HVS-110, HVS-2000' },
  livestream: { accent: '#86e7a7', label: 'Livestream/Mevo', tag: 'HTTP/REST', models: 'Mevo Start, Mevo Core, Livestream Studio' },
  osee: { accent: '#ffca7d', label: 'OSEE', tag: 'TCP', models: 'GoStream Deck Pro, GoStream Deck Duo, GoStream Deck Mini' },
};

const MFR_ICON = {
  atem: SlidersHorizontal,
  obs: MonitorPlay,
  datavideo: Tv,
  roland: Music,
  tricaster: Layers,
  panasonic: Video,
  fora: Factory,
  livestream: RadioTower,
  osee: Cast,
};

const TRANSITION_STYLES = [
  { id: 0, label: 'MIX', Icon: RefreshCw },
  { id: 1, label: 'DIP', Icon: Circle },
  { id: 2, label: 'WIPE', Icon: MoveRight },
  { id: 3, label: 'DVE', Icon: Film },
];

const AUTO_PATTERNS = [
  { id: 'sequential', label: '1→2→3→…', desc: 'Cycle through cameras in order' },
  { id: 'random', label: 'Random', desc: 'Switch to a random camera' },
  { id: 'ping-pong', label: '1→2→3→2→1', desc: 'Forward then reverse' },
];

const DEFAULT_QUICK_MACROS = [
  { id: 'qm1', name: 'Wide Shot', Icon: Video, color: '#6cb8ff', actions: [{ type: 'setPreview', params: { input: 1 } }, { type: 'auto' }] },
  { id: 'qm2', name: 'Speaker', Icon: Mic, color: '#86e7a7', actions: [{ type: 'setPreview', params: { input: 2 } }, { type: 'cut' }] },
  { id: 'qm3', name: 'Audience', Icon: Users, color: '#ffca7d', actions: [{ type: 'setPreview', params: { input: 3 } }, { type: 'auto' }] },
  { id: 'qm4', name: 'Close-up', Icon: User, color: '#d3ff4f', actions: [{ type: 'setPreview', params: { input: 4 } }, { type: 'cut' }] },
  { id: 'qm5', name: 'PiP On', Icon: PictureInPicture2, color: '#86e7a7', actions: [{ type: 'enablePiP', params: { source: 2 } }] },
  { id: 'qm6', name: 'PiP Off', Icon: PictureInPicture, color: '#9aa0aa', actions: [{ type: 'disablePiP' }] },
  { id: 'qm7', name: 'FTB', Icon: Square, color: '#ff5b52', actions: [{ type: 'fadeToBlack' }] },
  { id: 'qm8', name: 'Rec Toggle', Icon: CircleDot, color: '#ff7a72', actions: [{ type: 'toggleRecording' }] },
];

const SHORTCUTS = [
  { keys: ['1', '–', '9'], label: 'Preview camera 1–9' },
  { keys: ['Shift', '1', '–', '9'], label: 'Direct PGM switch' },
  { keys: ['Space'], label: 'CUT transition' },
  { keys: ['Enter'], label: 'AUTO transition' },
  { keys: ['F'], label: 'Fade to black' },
  { keys: ['B'], label: 'Toggle big button mode' },
  { keys: ['A'], label: 'Toggle Auto-Director' },
  { keys: ['?'], label: 'Show / hide shortcuts' },
];

const PIP_POSITIONS = [
  ['top-left', { posX: -7200, posY: 4000 }],
  ['top-right', { posX: 7200, posY: 4000 }],
  ['bottom-left', { posX: -7200, posY: -4000 }],
  ['bottom-right', { posX: 7200, posY: -4000 }],
];

export default function SwitcherHub() {
  const toast = useToast();
  // ── Core state ──
  const [connections, setConnections] = useState([]);
  const [manufacturers, setManufacturers] = useState([]);
  const [active, setActive] = useState(null);
  const [status, setStatus] = useState(null);
  const [logs, setLogs] = useState([]);
  const [showAdd, setShowAdd] = useState(false);
  const [testing, setTesting] = useState(false);
  const [tbarVal, setTbarVal] = useState(0);
  const [form, setForm] = useState({ name: '', manufacturer: '', ip: '192.168.1.100', port: '', password: '' });

  // ── PiP state ──
  const [pipEnabled, setPipEnabled] = useState(false);
  const [pipSource, setPipSource] = useState(1);
  const [pipSize, setPipSize] = useState(250);
  const [pipPosition, setPipPosition] = useState('bottom-right');

  // ── Feature state ──
  const [bigMode, setBigMode] = useState(false);
  const [autoDirector, setAutoDirector] = useState({ enabled: false, pattern: 'sequential', interval: 8, cameras: [], currentIdx: 0, paused: false });
  const [transitionDuration, setTransitionDuration] = useState(1.0);
  const [timeline, setTimeline] = useState([]);
  const [quickMacros] = useState(DEFAULT_QUICK_MACROS);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const autoTimerRef = useRef(null);
  const lastManualRef = useRef(0);

  // ── Data loading ──
  const loadConns = () => switcherApi.connections()
    .then(d => {
      setConnections(d.connections || []);
      if (!active && d.connections?.[0]) setActive(d.connections[0].id);
    }).catch(console.error);

  const loadMfrs = () => switcherApi.manufacturers()
    .then(d => setManufacturers(d.manufacturers || []))
    .catch(console.error);

  const loadLogs = () => analyticsApi.logs('switcher', 50)
    .then(d => setLogs(d.logs || []))
    .catch(console.error);

  useEffect(() => {
    loadConns(); loadMfrs(); loadLogs();
    productionSocket.connect();
    return () => {};
  }, []);

  // Poll active connection status
  useEffect(() => {
    if (!active) return;
    const poll = () => switcherApi.status(active)
      .then(d => {
        if (d.success && d.status) {
          setStatus(d.status);
          if (d.status.transitionPosition !== undefined) setTbarVal(Math.round(d.status.transitionPosition * 100));
        }
      }).catch(() => setStatus(null));
    poll();
    const id = setInterval(poll, 2000);
    return () => clearInterval(id);
  }, [active]);

  // ── Actions ──
  const doAction = async (action, params = {}) => {
    // 1. Calculate and immediately dispatch live PGM/PVW update to output screens
    let newPgm = null;
    let newPvw = null;

    if (action === 'setProgram') {
      newPgm = params.input;
      newPvw = status?.previewInput || null;
      setStatus(prev => prev ? { ...prev, programInput: params.input } : { programInput: params.input });
    } else if (action === 'setPreview') {
      newPvw = params.input;
      newPgm = status?.programInput || null;
      setStatus(prev => prev ? { ...prev, previewInput: params.input } : { previewInput: params.input });
    } else if (action === 'cut' || action === 'auto') {
      const curPgm = status?.programInput ?? 1;
      const curPvw = status?.previewInput ?? (curPgm === 1 ? 2 : 1);
      newPgm = curPvw;
      newPvw = curPgm;
      setStatus(prev => prev ? { ...prev, programInput: newPgm, previewInput: newPvw } : { programInput: newPgm, previewInput: newPvw });
    } else if (action === 'fadeToBlack') {
      setStatus(prev => prev ? { ...prev, fadeToBlack: !prev.fadeToBlack } : { fadeToBlack: true });
    }

    // Broadcast instantaneously across WebSockets, BroadcastChannel, and localStorage
    if (newPgm !== null) {
      productionSocket.emit('tally-update', { pgmId: String(newPgm), pvwId: newPvw ? String(newPvw) : null });
      try { localStorage.setItem('pixel_current_pgm', String(newPgm)); } catch (_) {}
    }
    productionSocket.emit('switcher:action', { action, params, pgmInput: newPgm, pvwInput: newPvw, timestamp: Date.now() });

    try {
      const bc = new BroadcastChannel('pixel_perfect_pgm');
      bc.postMessage({
        type: 'switcher_action',
        action,
        params,
        pgmId: newPgm ? String(newPgm) : null,
        pvwId: newPvw ? String(newPvw) : null,
        timestamp: Date.now(),
      });
    } catch (_) {}

    // 2. Execute on hardware switcher API if active
    if (!active) {
      addToTimeline(action, params);
      return;
    }
    try {
      const res = await switcherApi.action(active, action, params);
      if (res.status) setStatus(res.status);
      loadLogs();
      addToTimeline(action, params);
    } catch (e) { console.error(e.message); }
  };

  const addToTimeline = (action, params) => {
    setTimeline(prev => [...prev.slice(-99), {
      time: new Date(),
      action,
      input: params.input || null,
      label: action === 'cut' ? 'CUT' : action === 'auto' ? 'AUTO' : action === 'fadeToBlack' ? 'FTB' :
        action === 'setProgram' ? `PGM→${params.input}` : action === 'setPreview' ? `PVW→${params.input}` : action,
    }]);
  };

  const testConn = async () => {
    if (!active) return;
    setTesting(true);
    try {
      await switcherApi.test(active);
      loadConns(); loadLogs();
      if (active) switcherApi.status(active).then(d => d.success && setStatus(d.status));
      toast.info('Connection probe finished.', { title: 'Switcher test' });
    } catch (e) {
      console.error(e);
      toast.error('Could not reach the switcher on the network.', { title: 'Connection test failed' });
    }
    setTesting(false);
  };

  const addConn = async () => {
    if (!form.manufacturer || !form.ip.trim()) return;
    const config = {};
    if (form.password) config.password = form.password;
    try {
      await switcherApi.createConn({
        name: form.name || MFR_THEME[form.manufacturer]?.label || form.manufacturer,
        manufacturer: form.manufacturer, ip: form.ip.trim(),
        port: parseInt(form.port) || undefined, config,
      });
      setShowAdd(false);
      setForm({ name: '', manufacturer: '', ip: '192.168.1.100', port: '', password: '' });
      loadConns();
      toast.success('Switcher saved. Select it and connect to begin control.', { title: 'Switcher added' });
    } catch (e) {
      toast.error(e.message || 'Could not save the switcher.', { title: 'Add failed' });
    }
  };

  const deleteConn = async (id, e) => {
    e.stopPropagation();
    if (!confirm('Delete this switcher connection?')) return;
    await switcherApi.deleteConn(id);
    if (active === id) { setActive(null); setStatus(null); }
    loadConns();
  };

  // ── Quick macro execution ──
  const runQuickMacro = async (macro) => {
    for (const action of macro.actions) {
      await doAction(action.type, action.params || {});
      await new Promise(r => setTimeout(r, 200));
    }
  };

  // ── Auto-Director engine ──
  useEffect(() => {
    if (!autoDirector.enabled || autoDirector.paused) {
      clearInterval(autoTimerRef.current);
      return;
    }
    const cameras = autoDirector.cameras.length > 0 ? autoDirector.cameras : inputsToDisplay.map(i => i.id);
    if (cameras.length < 2) return;

    let idx = autoDirector.currentIdx;
    let direction = 1; // for ping-pong

    autoTimerRef.current = setInterval(() => {
      // Skip if user manually switched recently (grace period)
      if (Date.now() - lastManualRef.current < 3000) return;

      let nextInput;
      if (autoDirector.pattern === 'sequential') {
        idx = (idx + 1) % cameras.length;
        nextInput = cameras[idx];
      } else if (autoDirector.pattern === 'random') {
        const available = cameras.filter(c => c !== status?.programInput);
        nextInput = available[Math.floor(Math.random() * available.length)] || cameras[0];
      } else if (autoDirector.pattern === 'ping-pong') {
        idx += direction;
        if (idx >= cameras.length - 1) direction = -1;
        if (idx <= 0) direction = 1;
        nextInput = cameras[idx];
      }

      if (nextInput && nextInput !== status?.programInput) {
        doAction('setPreview', { input: nextInput });
        setTimeout(() => doAction('auto'), 300);
      }
      setAutoDirector(prev => ({ ...prev, currentIdx: idx }));
    }, autoDirector.interval * 1000);

    return () => clearInterval(autoTimerRef.current);
  }, [autoDirector.enabled, autoDirector.paused, autoDirector.pattern, autoDirector.interval, autoDirector.cameras, status?.programInput]);

  // ── Keyboard shortcuts ──
  useEffect(() => {
    const handler = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
      if (!active || !status?.connected) return;

      const num = parseInt(e.key);

      // Shift + number = Direct PGM
      if (e.shiftKey && num >= 1 && num <= 9) {
        e.preventDefault();
        lastManualRef.current = Date.now();
        doAction('setProgram', { input: num });
        return;
      }
      // Number = Set Preview
      if (!e.shiftKey && !e.ctrlKey && !e.altKey && num >= 1 && num <= 9) {
        e.preventDefault();
        doAction('setPreview', { input: num });
        return;
      }

      switch (e.key) {
        case ' ':
          e.preventDefault();
          lastManualRef.current = Date.now();
          doAction('cut');
          break;
        case 'Enter':
          e.preventDefault();
          lastManualRef.current = Date.now();
          doAction('auto');
          break;
        case 'f': case 'F':
          e.preventDefault();
          doAction('fadeToBlack');
          break;
        case 'b': case 'B':
          e.preventDefault();
          setBigMode(prev => !prev);
          break;
        case 'a': case 'A':
          e.preventDefault();
          setAutoDirector(prev => ({ ...prev, enabled: !prev.enabled }));
          break;
        case '?':
          e.preventDefault();
          setShowShortcuts(prev => !prev);
          break;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [active, status?.connected]);

  // ── Derived ──
  const conn = connections.find(c => c.id === active);
  const connTheme = conn ? (MFR_THEME[conn.manufacturer] || {}) : {};
  const ConnIcon = conn ? (MFR_ICON[conn.manufacturer] || SlidersHorizontal) : SlidersHorizontal;
  const grouped = {};
  for (const c of connections) {
    if (!grouped[c.manufacturer]) grouped[c.manufacturer] = [];
    grouped[c.manufacturer].push(c);
  }

  const inputsToDisplay = (status?.inputs?.length > 0) ? status.inputs : [
    { id: 1, shortName: 'CAM 1', longName: 'Camera 1' },
    { id: 2, shortName: 'CAM 2', longName: 'Camera 2' },
    { id: 3, shortName: 'CAM 3', longName: 'Camera 3' },
    { id: 4, shortName: 'CAM 4', longName: 'Camera 4' },
  ];

  const getTimeSinceLastPgm = (inputId) => {
    const lastEntry = [...timeline].reverse().find(t => t.action === 'setProgram' && t.input === inputId);
    if (!lastEntry) return null;
    const sec = Math.floor((Date.now() - new Date(lastEntry.time).getTime()) / 1000);
    if (sec < 60) return `${sec}s ago`;
    return `${Math.floor(sec / 60)}m ago`;
  };

  const connected = !!status?.connected;
  const mfrList = Object.keys(MFR_THEME);

  return (
    <div className="swh-page">
      <PageHeader
        icon={SlidersHorizontal}
        title="Switcher"
        accent="hub"
        description="One unified control surface for every video mixer in the building — ATEM, OBS, Datavideo, Roland, TriCaster and more."
        meta={
          <>
            <StatusBadge tone={connected ? 'on' : 'neutral'}>{connected ? 'Switcher online' : 'No live link'}</StatusBadge>
            <StatusBadge tone="neutral" dot={false}>{connections.length} saved {connections.length === 1 ? 'mixer' : 'mixers'}</StatusBadge>
            {status?.fadeToBlack && <StatusBadge tone="live" pulse>FTB active</StatusBadge>}
          </>
        }
        actions={
          <>
            <button type="button" className="pp-cta-ghost" onClick={() => setShowShortcuts(v => !v)}>
              <Keyboard size={14} /> Shortcuts
            </button>
            <button type="button" className="pp-cta pp-cta-sm" onClick={() => setShowAdd(true)}>
              <Plus size={15} /> Add switcher
            </button>
          </>
        }
      />

      <div className="swh-layout">
        {/* ── LEFT: Connections, status, quick actions, activity ── */}
        <aside className="swh-side">
          {/* Connections */}
          <section className="swh-panel pp-panel">
            <div className="swh-panel-head">
              <div className="swh-panel-title">
                <span className="swh-panel-icon"><Cable size={14} /></span>
                <div>
                  <span className="pp-eyebrow">Connections</span>
                  <h2>Switchers</h2>
                </div>
              </div>
              <button type="button" className="pp-icon-btn swh-add-mini" onClick={() => setShowAdd(true)} aria-label="Add switcher">
                <Plus size={15} />
              </button>
            </div>

            {Object.keys(grouped).length === 0 ? (
              <div className="swh-conn-empty">
                <span className="swh-conn-empty-icon"><SlidersHorizontal size={20} /></span>
                <strong>No switchers yet</strong>
                <p>Register a mixer by IP and control it from this room.</p>
                <button type="button" className="pp-cta pp-cta-sm" onClick={() => setShowAdd(true)}><Plus size={14} /> Add switcher</button>
              </div>
            ) : (
              <div className="swh-groups">
                {Object.entries(grouped).map(([mfr, conns]) => {
                  const theme = MFR_THEME[mfr] || {};
                  const MIcon = MFR_ICON[mfr] || SlidersHorizontal;
                  return (
                    <div key={mfr} className="swh-group" style={{ '--mfr': theme.accent || 'var(--accent)' }}>
                      <div className="swh-group-head">
                        <span className="swh-group-icon"><MIcon size={13} /></span>
                        <span className="swh-group-name">{theme.label || mfr}</span>
                        <span className="swh-group-tag mono">{theme.tag}</span>
                      </div>
                      {conns.map(c => (
                        <div
                          key={c.id}
                          role="button"
                          tabIndex={0}
                          className={`swh-conn ${active === c.id ? 'is-active' : ''}`}
                          onClick={() => setActive(c.id)}
                          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActive(c.id); } }}
                        >
                          <span className={`swh-dot ${c.is_connected === 1 ? 'is-on' : 'is-off'}`} />
                          <div className="swh-conn-info">
                            <span className="swh-conn-name">{c.name}</span>
                            <span className="swh-conn-ip mono">{c.ip}:{c.port}</span>
                          </div>
                          <button
                            type="button"
                            className="pp-icon-btn swh-conn-del"
                            title="Delete connection"
                            aria-label={`Delete ${c.name}`}
                            onClick={e => deleteConn(c.id, e)}
                          ><Trash2 size={13} /></button>
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Link / status card */}
          {conn && (
            <section className="swh-panel pp-panel swh-link">
              <div className="swh-link-top">
                <button type="button" className="pp-cta pp-cta-sm swh-connect-btn" onClick={testConn} disabled={testing}>
                  {testing ? <Loader2 size={14} className="spin" /> : <Plug size={14} />}
                  {testing ? 'Testing…' : connected ? 'Test link' : 'Connect'}
                </button>
                <StatusBadge tone={connected ? 'on' : 'neutral'}>
                  {connected ? 'Online' : 'Offline'}
                </StatusBadge>
              </div>
              {connected && status?.model && (
                <div className="swh-link-model">
                  <span className="pp-eyebrow">Model</span>
                  <strong>{status.model}</strong>
                </div>
              )}
              {connected && (
                <div className="swh-link-quick">
                  <div className={`swh-qs ${status?.recording ? 'is-rec' : ''}`}>
                    <span className="swh-qs-state">
                      {status?.recording ? <CircleDot size={13} /> : <Square size={12} />}
                      <span>{status?.recording ? 'REC' : 'Rec idle'}</span>
                    </span>
                    <button type="button" className="swh-qs-btn" onClick={() => doAction(status?.recording ? 'stopRecording' : 'startRecording')}>
                      {status?.recording ? 'Stop' : 'Start'}
                    </button>
                  </div>
                  <div className={`swh-qs ${status?.streaming ? 'is-live' : ''}`}>
                    <span className="swh-qs-state">
                      {status?.streaming ? <Radio size={13} /> : <Square size={12} />}
                      <span>{status?.streaming ? 'LIVE' : 'Stream off'}</span>
                    </span>
                    <button type="button" className="swh-qs-btn" onClick={() => doAction(status?.streaming ? 'stopStreaming' : 'startStreaming')}>
                      {status?.streaming ? 'Stop' : 'Start'}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Quick actions */}
          {conn && connected && (
            <section className="swh-panel pp-panel swh-qm">
              <div className="swh-panel-head">
                <div className="swh-panel-title">
                  <span className="swh-panel-icon"><Zap size={14} /></span>
                  <div>
                    <span className="pp-eyebrow">One touch</span>
                    <h2>Quick actions</h2>
                  </div>
                </div>
              </div>
              <div className="swh-qm-grid">
                {quickMacros.map(qm => {
                  const QIcon = qm.Icon;
                  return (
                    <button
                      key={qm.id}
                      type="button"
                      className="swh-qm-btn"
                      style={{ '--qm': qm.color }}
                      onClick={() => { lastManualRef.current = Date.now(); runQuickMacro(qm); }}
                    >
                      <span className="swh-qm-icon"><QIcon size={14} /></span>
                      <span className="swh-qm-name">{qm.name}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Activity */}
          <section className="swh-panel pp-panel swh-log">
            <div className="swh-panel-head">
              <div className="swh-panel-title">
                <span className="swh-panel-icon"><ListVideo size={14} /></span>
                <div>
                  <span className="pp-eyebrow">Audit trail</span>
                  <h2>Activity</h2>
                </div>
              </div>
              <span className="swh-count mono">{logs.length}</span>
            </div>
            <div className="swh-log-list">
              {logs.slice(0, 15).map((log, i) => (
                <div key={i} className="swh-log-entry">
                  <span className="swh-log-time mono">{new Date(log.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                  <span className="swh-log-msg">{log.message}</span>
                </div>
              ))}
              {logs.length === 0 && <p className="swh-log-empty">No switcher actions recorded yet.</p>}
            </div>
          </section>
        </aside>

        {/* ── RIGHT: Control surface ── */}
        <div className="swh-main">
          {!conn ? (
            <section className="swh-placeholder pp-panel">
              <span className="swh-placeholder-icon"><SlidersHorizontal size={34} strokeWidth={1.4} /></span>
              <h2>Select or add a <em>switcher</em></h2>
              <p>Register any mixer on the network, then run program, preview, transitions and PiP from one place.</p>
              <div className="swh-brand-grid">
                {mfrList.map(k => {
                  const t = MFR_THEME[k];
                  const MIcon = MFR_ICON[k] || SlidersHorizontal;
                  return (
                    <button
                      key={k}
                      type="button"
                      className="swh-brand-chip"
                      style={{ '--mfr': t.accent }}
                      onClick={() => {
                        setForm({ name: t.label, manufacturer: k, ip: '192.168.1.100', port: '', password: '' });
                        setShowAdd(true);
                      }}
                    >
                      <MIcon size={14} />
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>
              <button type="button" className="pp-cta pp-cta-sm" onClick={() => setShowAdd(true)}><Plus size={15} /> Add switcher</button>
            </section>
          ) : (
            <section className="swh-surface pp-panel" style={{ '--mfr': connTheme.accent || 'var(--accent)' }}>
              {/* Title bar */}
              <div className="swh-titlebar">
                <div className="swh-titlebar-main">
                  <span className="swh-titlebar-icon"><ConnIcon size={20} /></span>
                  <div className="swh-titlebar-info">
                    <span className="pp-eyebrow">{connTheme.label || conn.manufacturer} · {connTheme.tag}</span>
                    <h2>{conn.name} <em>{connected ? 'on control' : 'standby'}</em></h2>
                    <p className="mono">{conn.ip}{conn.port ? `:${conn.port}` : ''}</p>
                  </div>
                </div>
                <div className="swh-titlebar-actions">
                  {status?.fadeToBlack && <StatusBadge tone="live" pulse>FTB active</StatusBadge>}
                  {connected
                    ? <StatusBadge tone="on">Connected</StatusBadge>
                    : <span className="swh-offline"><WifiOff size={12} /> Offline</span>}
                  <div className="swh-toggles">
                    <button
                      type="button"
                      className={`swh-toggle ${autoDirector.enabled ? 'is-active' : ''}`}
                      onClick={() => setAutoDirector(prev => ({ ...prev, enabled: !prev.enabled }))}
                      title="Auto-Director (A)"
                    >
                      <Bot size={14} /> <span>{autoDirector.enabled ? 'Auto on' : 'Auto'}</span>
                    </button>
                    <button
                      type="button"
                      className={`swh-toggle ${bigMode ? 'is-active' : ''}`}
                      onClick={() => setBigMode(!bigMode)}
                      title="Big button mode (B)"
                    >
                      <Expand size={14} /> <span>{bigMode ? 'Big' : 'Normal'}</span>
                    </button>
                    <button
                      type="button"
                      className={`swh-toggle ${showShortcuts ? 'is-active' : ''}`}
                      onClick={() => setShowShortcuts(!showShortcuts)}
                      title="Keyboard shortcuts (?)"
                      aria-label="Keyboard shortcuts"
                    >
                      <Keyboard size={14} />
                    </button>
                  </div>
                </div>
              </div>

              {/* Auto-Director bar */}
              {autoDirector.enabled && (
                <div className="swh-auto-bar">
                  <span className="swh-auto-label"><Bot size={14} /> Auto-Director</span>
                  <div className="swh-auto-controls">
                    <select
                      className="pp-select swh-auto-pattern"
                      aria-label="Auto-director pattern"
                      value={autoDirector.pattern}
                      onChange={e => setAutoDirector(prev => ({ ...prev, pattern: e.target.value }))}
                    >
                      {AUTO_PATTERNS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                    <label className="swh-auto-interval">
                      <span>Every</span>
                      <input
                        type="range" min="3" max="30" value={autoDirector.interval}
                        onChange={e => setAutoDirector(prev => ({ ...prev, interval: parseInt(e.target.value) }))}
                      />
                      <span className="mono">{autoDirector.interval}s</span>
                    </label>
                    <button
                      type="button"
                      className={`swh-auto-btn ${autoDirector.paused ? 'is-resume' : ''}`}
                      onClick={() => setAutoDirector(prev => ({ ...prev, paused: !prev.paused }))}
                    >
                      {autoDirector.paused ? <><Play size={12} /> Resume</> : <><Pause size={12} /> Pause</>}
                    </button>
                    <button
                      type="button"
                      className="swh-auto-btn is-stop"
                      onClick={() => setAutoDirector(prev => ({ ...prev, enabled: false }))}
                    >
                      <Square size={11} /> Stop
                    </button>
                  </div>
                </div>
              )}

              {/* Shortcuts panel */}
              {showShortcuts && (
                <div className="swh-shortcuts">
                  <div className="swh-shortcuts-head">
                    <span className="pp-eyebrow">Keyboard shortcuts</span>
                    <button type="button" className="pp-icon-btn" onClick={() => setShowShortcuts(false)} aria-label="Close shortcuts"><X size={14} /></button>
                  </div>
                  <div className="swh-shortcuts-grid">
                    {SHORTCUTS.map(s => (
                      <div key={s.label} className="swh-shortcut">
                        <span className="swh-keys">
                          {s.keys.map((k, i) => k === '–'
                            ? <span key={i} className="swh-key-sep">–</span>
                            : <kbd key={i}>{k}</kbd>)}
                        </span>
                        <span className="swh-shortcut-label">{s.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Program bus */}
              <div className="swh-bus">
                <div className="swh-bus-head">
                  <span className="swh-bus-label is-pgm"><span className="swh-bus-dot" /> Program <em>on air</em></span>
                  <span className="swh-bus-readout mono">
                    {status?.programInput != null ? `PGM ${String(status.programInput).padStart(2, '0')}` : 'No program source'}
                  </span>
                </div>
                <div className={`swh-bus-grid ${bigMode ? 'is-big' : ''}`}>
                  {inputsToDisplay.map(inp => {
                    const isPgm = status?.programInput === inp.id;
                    const timeSince = getTimeSinceLastPgm(inp.id);
                    return (
                      <button
                        key={inp.id}
                        type="button"
                        className={`swh-cam is-pgm ${isPgm ? 'is-active' : ''}`}
                        onClick={() => { lastManualRef.current = Date.now(); doAction('setProgram', { input: inp.id }); }}
                      >
                        <span className="swh-cam-top">
                          <span className="swh-cam-num mono">{String(inp.id).padStart(2, '0')}</span>
                          {isPgm && <span className="swh-cam-live"><span className="swh-live-dot" /> LIVE</span>}
                        </span>
                        <span className="swh-cam-label">{inp.shortName}</span>
                        <span className="swh-cam-sub">{isPgm ? 'On air' : (timeSince ? `Last PGM ${timeSince}` : (inp.longName || 'Standby'))}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Preview bus */}
              <div className="swh-bus">
                <div className="swh-bus-head">
                  <span className="swh-bus-label is-pvw"><span className="swh-bus-dot" /> Preview <em>next</em></span>
                  <span className="swh-bus-readout mono">
                    {status?.previewInput != null ? `PVW ${String(status.previewInput).padStart(2, '0')}` : 'No preview source'}
                  </span>
                </div>
                <div className={`swh-bus-grid ${bigMode ? 'is-big' : ''}`}>
                  {inputsToDisplay.map(inp => {
                    const isPvw = status?.previewInput === inp.id;
                    return (
                      <button
                        key={inp.id}
                        type="button"
                        className={`swh-cam is-pvw ${isPvw ? 'is-active' : ''}`}
                        onClick={() => doAction('setPreview', { input: inp.id })}
                      >
                        <span className="swh-cam-top">
                          <span className="swh-cam-num mono">{String(inp.id).padStart(2, '0')}</span>
                          {isPvw && <span className="swh-cam-next">NEXT</span>}
                        </span>
                        <span className="swh-cam-label">{inp.shortName}</span>
                        <span className="swh-cam-sub">{isPvw ? 'Staged next' : 'Tap to preview'}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Transitions */}
              <div className="swh-trans">
                <div className="swh-trans-main">
                  <button type="button" className="swh-trans-btn is-cut" onClick={() => { lastManualRef.current = Date.now(); doAction('cut'); }}>
                    <Scissors size={18} />
                    <span className="swh-trans-label">CUT</span>
                    <span className="swh-trans-key">Space</span>
                  </button>
                  <button type="button" className="swh-trans-btn is-auto" onClick={() => { lastManualRef.current = Date.now(); doAction('auto'); }}>
                    <RefreshCw size={18} />
                    <span className="swh-trans-label">AUTO</span>
                    <span className="swh-trans-key">Enter</span>
                  </button>
                  <button
                    type="button"
                    className={`swh-trans-btn is-ftb ${status?.fadeToBlack ? 'is-active' : ''}`}
                    onClick={() => doAction('fadeToBlack')}
                  >
                    <Square size={18} />
                    <span className="swh-trans-label">FTB</span>
                    <span className="swh-trans-key">F</span>
                  </button>
                </div>

                <div className="swh-trans-opts">
                  <div className="swh-trans-group">
                    <span className="pp-eyebrow">Style</span>
                    <div className="swh-style-row">
                      {TRANSITION_STYLES.map(st => {
                        const SIcon = st.Icon;
                        const on = status?.transitionStyle === st.id;
                        return (
                          <button
                            key={st.id}
                            type="button"
                            className={`swh-style-btn ${on ? 'is-active' : ''}`}
                            onClick={() => doAction('setTransitionStyle', { style: st.id })}
                          >
                            <SIcon size={12} /> {st.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="swh-trans-group">
                    <span className="pp-eyebrow">Duration</span>
                    <div className="swh-dur-row">
                      {[0.5, 1.0, 1.5, 2.0, 3.0].map(d => (
                        <button
                          key={d}
                          type="button"
                          className={`swh-dur-btn ${transitionDuration === d ? 'is-active' : ''}`}
                          onClick={() => setTransitionDuration(d)}
                        >{d}s</button>
                      ))}
                    </div>
                  </div>

                  <div className="swh-tbar">
                    <div className="swh-tbar-head">
                      <span className="pp-eyebrow"><PanelTop size={12} /> T-Bar</span>
                      <span className="swh-tbar-val mono">{tbarVal}%</span>
                    </div>
                    <input
                      type="range" min="0" max="100" value={tbarVal}
                      className="swh-tbar-slider"
                      aria-label="Transition T-Bar"
                      onChange={e => {
                        const v = parseInt(e.target.value);
                        setTbarVal(v);
                        doAction('setTransitionPosition', { position: v / 100 });
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* PiP controls (ATEM) */}
              {conn?.manufacturer === 'atem' && (
                <div className="swh-pip">
                  <div className="swh-pip-head">
                    <span className="swh-pip-title"><PictureInPicture2 size={15} /> Picture-in-Picture</span>
                    <button
                      type="button"
                      className={`swh-pip-power ${pipEnabled ? 'is-on' : ''}`}
                      onClick={async () => {
                        if (pipEnabled) {
                          await doAction('disablePiP', {});
                          setPipEnabled(false);
                        } else {
                          const POS = Object.fromEntries(PIP_POSITIONS);
                          await doAction('enablePiP', { source: pipSource, opts: { ...POS[pipPosition], sizeX: pipSize, sizeY: pipSize, border: true } });
                          setPipEnabled(true);
                        }
                      }}
                    >
                      <Power size={12} /> {pipEnabled ? 'On air' : 'Off'}
                    </button>
                  </div>
                  <div className="swh-pip-controls">
                    <label className="swh-pip-field">
                      <span className="pp-eyebrow">Source</span>
                      <select
                        className="pp-select"
                        value={pipSource}
                        onChange={e => { const src = parseInt(e.target.value); setPipSource(src); if (pipEnabled) doAction('setPiPSource', { source: src }); }}
                      >
                        {inputsToDisplay.map(inp => <option key={inp.id} value={inp.id}>{inp.shortName}</option>)}
                      </select>
                    </label>
                    <div className="swh-pip-field">
                      <span className="pp-eyebrow">Position</span>
                      <div className="swh-pip-pos">
                        {PIP_POSITIONS.map(([id]) => (
                          <button
                            key={id}
                            type="button"
                            className={`swh-pip-pos-btn ${pipPosition === id ? 'is-active' : ''}`}
                            aria-label={id}
                            title={id.replace('-', ' ')}
                            onClick={() => {
                              setPipPosition(id);
                              if (pipEnabled) {
                                const P = Object.fromEntries(PIP_POSITIONS);
                                doAction('updatePiP', { opts: P[id] });
                              }
                            }}
                          ><span className={`swh-pip-dot pos-${id}`} /></button>
                        ))}
                      </div>
                    </div>
                    <label className="swh-pip-field swh-pip-size">
                      <span className="pp-eyebrow">Size <b className="mono">{pipSize}</b></span>
                      <input
                        type="range" min="100" max="500" value={pipSize}
                        onChange={e => { const v = parseInt(e.target.value); setPipSize(v); if (pipEnabled) doAction('updatePiP', { opts: { sizeX: v, sizeY: v } }); }}
                      />
                    </label>
                  </div>
                </div>
              )}

              {/* Transition timeline */}
              {timeline.length > 0 && (
                <div className="swh-timeline">
                  <div className="swh-timeline-head">
                    <span className="swh-timeline-title"><Clock3 size={13} /> Transition timeline</span>
                    <span className="swh-timeline-count mono">{timeline.length} actions</span>
                    <button type="button" className="swh-timeline-clear" onClick={() => setTimeline([])}>Clear</button>
                  </div>
                  <div className="swh-timeline-track">
                    {timeline.slice(-30).map((t, i) => (
                      <div
                        key={i}
                        className={`swh-tl-node ${t.action === 'cut' ? 'is-cut' : t.action === 'auto' ? 'is-auto' : t.action === 'fadeToBlack' ? 'is-ftb' : 'is-other'}`}
                        title={`${t.label} at ${t.time.toLocaleTimeString()}`}
                      >
                        <span className="swh-tl-dot" />
                        <span className="swh-tl-lbl mono">{t.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {/* ── Add switcher modal ── */}
      <Modal
        open={showAdd}
        onClose={() => setShowAdd(false)}
        eyebrow="Switcher hub"
        title="Add video mixer"
        size="lg"
        footer={
          <>
            <button type="button" className="pp-cta-ghost" onClick={() => setShowAdd(false)}>Cancel</button>
            <button type="button" className="pp-cta pp-cta-sm" onClick={addConn} disabled={!form.manufacturer || !form.ip.trim()}>
              <Plus size={14} /> Add switcher
            </button>
          </>
        }
      >
        <div className="swh-add">
          <div className="swh-add-step">
            <span className="pp-eyebrow">01 · Manufacturer</span>
            <div className="swh-mfr-grid">
              {Object.entries(MFR_THEME).map(([key, theme]) => {
                const MIcon = MFR_ICON[key] || SlidersHorizontal;
                const selected = form.manufacturer === key;
                return (
                  <button
                    key={key}
                    type="button"
                    className={`swh-mfr-card ${selected ? 'is-selected' : ''}`}
                    style={{ '--mfr': theme.accent }}
                    onClick={() => {
                      const mfr = manufacturers.find(m => m.id === key);
                      setForm(f => ({ ...f, manufacturer: key, name: theme.label, port: mfr?.defaultPort || '' }));
                    }}
                  >
                    <span className="swh-mfr-icon"><MIcon size={16} /></span>
                    <span className="swh-mfr-name">{theme.label}</span>
                    <span className="swh-mfr-tag mono">{theme.tag}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {form.manufacturer && (
            <div className="swh-add-step">
              <span className="pp-eyebrow">02 · Connection details</span>
              <div className="pp-form-grid">
                <div className="pp-field swh-span-2">
                  <label htmlFor="swh-name">Switcher name</label>
                  <input id="swh-name" className="pp-input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. Main Hall ATEM" />
                </div>
                <div className="pp-field">
                  <label htmlFor="swh-ip">IP address</label>
                  <input id="swh-ip" className="pp-input mono" value={form.ip} onChange={e => setForm(f => ({ ...f, ip: e.target.value }))} placeholder="192.168.1.100" />
                </div>
                <div className="pp-field">
                  <label htmlFor="swh-port">Port</label>
                  <input id="swh-port" className="pp-input mono" type="number" value={form.port} onChange={e => setForm(f => ({ ...f, port: e.target.value }))} placeholder="Default" />
                </div>
                {form.manufacturer === 'obs' && (
                  <div className="pp-field swh-span-2">
                    <label htmlFor="swh-pass">WebSocket password</label>
                    <input id="swh-pass" className="pp-input" type="password" value={form.password} onChange={e => setForm(f => ({ ...f, password: e.target.value }))} placeholder="Optional" />
                  </div>
                )}
              </div>
              <div className="swh-models">
                <span className="swh-models-label"><Wifi size={12} /> Supported models</span>
                <p>{MFR_THEME[form.manufacturer]?.models}</p>
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
