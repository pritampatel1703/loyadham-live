import { useState, useEffect, useCallback, useRef } from 'react';
import {
  RadioTower, SlidersHorizontal, Plus, Trash2, Loader2, PlugZap, Unplug, Radar,
  RefreshCw, CircleDot, Square, Scissors, Sparkles, MonitorPlay, Eye,
  ArrowRightLeft, Undo2, History, Activity, Usb, Network, WifiOff, ListVideo,
  Cable, AlertTriangle, X, Wand2, Layers, Radio, HardDrive, CircleSlash,
} from 'lucide-react';
import { atemApi, analyticsApi } from '../api/client';
import { productionSocket } from '../socket';
import { PageHeader, StatusBadge } from '../components/ui/kit';
import Modal from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { Reveal } from '../components/ui/motion';

/* ---------------------------------------------------------------------------
   ATEM CONTROL - Blackmagic hardware switcher deck
   Program / preview buses, transitions, T-bar, hardware engines, macros and
   explainable Director Assist recommendations from real ATEM state.
   --------------------------------------------------------------------------- */

const DEFAULT_INPUTS = [
  { id: 1, shortName: 'CAM 1', longName: 'Camera 1' },
  { id: 2, shortName: 'CAM 2', longName: 'Camera 2' },
  { id: 3, shortName: 'CAM 3', longName: 'Camera 3' },
  { id: 4, shortName: 'CAM 4', longName: 'Camera 4' },
  { id: 0, shortName: 'BLACK', longName: 'Black' },
  { id: 1000, shortName: 'BARS', longName: 'Color Bars' },
  { id: 3010, shortName: 'MP 1', longName: 'Media Player 1' },
];

const TRANSITION_STYLES = [
  { id: 0, label: 'MIX' },
  { id: 1, label: 'DIP' },
  { id: 2, label: 'WIPE' },
  { id: 3, label: 'DVE' },
];

const FEATURES = [
  { Icon: MonitorPlay, title: 'Program & preview buses', desc: 'Take sources live, cue the next shot and flip them with CUT or AUTO.' },
  { Icon: ArrowRightLeft, title: 'Transitions & T-bar', desc: 'MIX, DIP, WIPE and DVE styles with a draggable virtual T-bar fader.' },
  { Icon: HardDrive, title: 'Hardware engines', desc: 'Control USB SSD recording, hardware streaming and the downstream keyer.' },
  { Icon: Wand2, title: 'Director Assist', desc: 'Explainable shot recommendations scored from real ATEM state and history.' },
  { Icon: ListVideo, title: 'Inputs & macros', desc: 'Live tally on every input plus one-tap execution of loaded ATEM macros.' },
];

const DIRECTOR_MODES = [
  { value: 'suggest-only', label: 'Suggest only' },
  { value: 'assisted', label: 'Assisted: preview + auto' },
  { value: 'autonomous', label: 'Autonomous: 5s evaluation' },
];

const isPresent = (value) => value !== null && value !== undefined;

const formatLogTime = (value) => {
  if (!value) return '--:--:--';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '--:--:--' : d.toLocaleTimeString();
};

const inputLabel = (input) => {
  if (!input) return '--';
  return `#${input.id} · ${input.shortName || input.longName || 'Input'}`;
};

export default function AtemControl() {
  const toast = useToast();
  const [connections, setConnections] = useState([]);
  const [active, setActive] = useState(null);
  const [status, setStatus] = useState(null);
  const [logs, setLogs] = useState([]);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ name: 'ATEM Mini Pro', ip: '192.168.1.50' });
  const [testing, setTesting] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [discovery, setDiscovery] = useState(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [tbarVal, setTbarVal] = useState(0);
  const [directorEnabled, setDirectorEnabled] = useState(false);
  const [directorMode, setDirectorMode] = useState('assisted');
  const [lastShot, setLastShot] = useState(null);
  const [shotHistory, setShotHistory] = useState([]);
  const [directorTick, setDirectorTick] = useState(0);
  const assistTimerRef = useRef(null);

  const loadConns = useCallback(async (preferId = null) => {
    try {
      const d = await atemApi.connections();
      const list = d.connections || [];
      setConnections(list);
      setActive((prev) => {
        if (preferId && list.some((c) => c.id === preferId)) return preferId;
        if (prev && list.some((c) => c.id === prev)) return prev;
        return list[0]?.id || null;
      });
      return list;
    } catch (err) {
      console.error(err);
      return [];
    }
  }, []);

  const loadLogs = useCallback(() => {
    analyticsApi.logs('atem', 35)
      .then((d) => setLogs(d.logs || []))
      .catch(console.error);
  }, []);

  // Initial load + live socket events from the hardware service
  useEffect(() => {
    loadConns();
    loadLogs();
    productionSocket.connect();

    const onAtemState = (st) => {
      if (!st) return;
      setStatus(st);
      if (typeof st.transitionPosition === 'number') {
        setTbarVal(Math.round(st.transitionPosition * 100));
      }
    };

    const onAtemTally = (tally) => {
      if (!tally) return;
      setStatus((prev) => (prev ? {
        ...prev,
        programInput: isPresent(tally.pgmInput) ? tally.pgmInput : prev.programInput,
        previewInput: isPresent(tally.pvwInput) ? tally.pvwInput : prev.previewInput,
        inTransition: isPresent(tally.inTransition) ? tally.inTransition : prev.inTransition,
        fadeToBlack: isPresent(tally.fadeToBlack) ? tally.fadeToBlack : prev.fadeToBlack,
      } : prev));
    };

    productionSocket.on('atem:state', onAtemState);
    productionSocket.on('atem:tally', onAtemTally);

    return () => {
      productionSocket.off('atem:state', onAtemState);
      productionSocket.off('atem:tally', onAtemTally);
      if (assistTimerRef.current) clearTimeout(assistTimerRef.current);
    };
  }, [loadConns, loadLogs]);

  // Poll the active hardware connection
  useEffect(() => {
    if (!active) {
      setStatus(null);
      setTbarVal(0);
      return undefined;
    }
    let cancelled = false;
    setStatus(null);
    setTbarVal(0);

    const poll = () => atemApi.status(active)
      .then((d) => {
        if (cancelled) return;
        if (d.success && d.status) {
          setStatus(d.status);
          if (typeof d.status.transitionPosition === 'number') {
            setTbarVal(Math.round(d.status.transitionPosition * 100));
          }
        }
      })
      .catch(() => { if (!cancelled) setStatus(null); });

    poll();
    const id = setInterval(poll, 4000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [active]);

  // Autonomous director evaluation heartbeat (advisory only; no hidden switching)
  useEffect(() => {
    if (!directorEnabled || directorMode !== 'autonomous') return undefined;
    const id = setInterval(() => setDirectorTick((tick) => tick + 1), 5000);
    return () => clearInterval(id);
  }, [directorEnabled, directorMode]);

  const applyActionStatus = (next) => {
    if (!next) return;
    setStatus(next);
    if (typeof next.transitionPosition === 'number') {
      setTbarVal(Math.round(next.transitionPosition * 100));
    }
  };

  const doAction = async (action, params = {}) => {
    if (!active) return;
    try {
      const res = await atemApi.action(active, action, params);
      if (res.status) applyActionStatus(res.status);
      loadLogs();
    } catch (err) {
      toast.error(err.message || 'The ATEM did not accept that action.', { title: 'Action failed' });
    }
  };

  const testConn = async () => {
    if (!active) return;
    setTesting(true);
    try {
      const r = await atemApi.test(active);
      if (r.connected) {
        const s = await atemApi.status(active).catch(() => null);
        if (s?.success && s.status) applyActionStatus(s.status);
        toast.success(`${r.model || 'Blackmagic ATEM'} answered on the control network.`, { title: 'Hardware connected' });
      } else {
        toast.error(r.error || 'Check that the switcher is powered and reachable on UDP 9910.', { title: 'Connection failed' });
      }
      loadConns();
      loadLogs();
    } catch (err) {
      toast.error(err.message || 'The connection probe did not complete.', { title: 'Connection failed' });
    } finally {
      setTesting(false);
    }
  };

  const conn = connections.find((c) => c.id === active) || null;
  const connected = Boolean(conn && status?.connected);

  const inputsToDisplay = status?.inputs?.length > 0 ? status.inputs : DEFAULT_INPUTS;
  const byId = (id) => inputsToDisplay.find((i) => i.id === id) || null;

  const scoreShot = (input) => {
    const isProgram = status?.programInput === input.id;
    const isPreview = status?.previewInput === input.id;
    const isUtility = [0, 1000, 2001, 3010, 3020].includes(input.id);
    const recentCount = shotHistory.filter((shot) => shot.inputId === input.id).length;
    let score = 50;
    const reasons = [];

    if (isProgram) {
      score = 8;
      reasons.push('already on air');
    } else {
      if (isPreview) {
        score += 24;
        reasons.push('already cued in preview');
      }
      if (isUtility) {
        score -= 20;
        reasons.push('utility / media source');
      } else {
        score += 18;
        reasons.push('external ATEM input');
      }
      if (recentCount === 0) {
        score += 8;
        reasons.push('not used recently');
      } else {
        score -= Math.min(20, recentCount * 5);
        reasons.push(`${recentCount} recent use${recentCount === 1 ? '' : 's'}`);
      }
      if (status?.inTransition) {
        score -= 25;
        reasons.push('transition in progress');
      }
    }

    return { ...input, score: Math.max(0, Math.min(100, score)), reasons };
  };

  const rankedShots = inputsToDisplay.map(scoreShot).sort((a, b) => b.score - a.score);
  const recommendedShot = rankedShots[0] || null;

  const assistShot = async () => {
    if (!recommendedShot || recommendedShot.id === status?.programInput || status?.inTransition) return;
    const previous = status?.programInput ?? null;
    setLastShot({ previous, next: recommendedShot.id, timestamp: Date.now() });
    setShotHistory((history) => [...history.slice(-19), {
      inputId: recommendedShot.id,
      label: recommendedShot.shortName,
      timestamp: Date.now(),
    }]);
    await doAction('setPreview', { input: recommendedShot.id });
    if (directorMode !== 'suggest-only') {
      if (assistTimerRef.current) clearTimeout(assistTimerRef.current);
      assistTimerRef.current = setTimeout(() => {
        assistTimerRef.current = null;
        doAction('auto');
      }, 180);
    }
  };

  const undoShot = async () => {
    if (!isPresent(lastShot?.previous) || status?.inTransition) return;
    await doAction('setProgram', { input: lastShot.previous });
    setLastShot(null);
  };

  const openAdd = (prefill = null) => {
    if (prefill) {
      setForm({ name: prefill.name || 'Blackmagic ATEM', ip: prefill.ip || '' });
    }
    setShowAdd(true);
  };

  const addConn = async () => {
    const ip = form.ip.trim();
    if (!ip) {
      toast.info('Enter the switcher IP address before saving.', { title: 'IP address required' });
      return;
    }
    setSaving(true);
    try {
      const res = await atemApi.createConn({ name: form.name.trim() || 'Blackmagic ATEM', ip });
      setShowAdd(false);
      await loadConns(res?.id || null);
      loadLogs();
      toast.success(`${form.name.trim() || 'ATEM'} saved at ${ip}. Press Test connection to reach it.`, { title: 'Switcher added' });
    } catch (err) {
      toast.error(err.message || 'The connection could not be saved.', { title: 'Add failed' });
    } finally {
      setSaving(false);
    }
  };

  const discover = async () => {
    setDiscovering(true);
    try {
      const result = await atemApi.discover();
      setDiscovery(result);
      const found = result.network || [];
      if (found.length > 0) {
        const first = found[0];
        setForm({ name: first.model || 'Blackmagic ATEM', ip: first.ip || '' });
        setShowAdd(true);
        toast.success(`${found.length} controllable ATEM ${found.length === 1 ? 'switcher' : 'switchers'} answered on the network.`, { title: 'Discovery complete' });
      } else {
        toast.info('No ATEM answered over UDP 9910. You can still enter its IP manually.', { title: 'Discovery complete' });
      }
    } catch (err) {
      toast.error(err.message || 'The network scan could not be completed.', { title: 'Discovery failed' });
    } finally {
      setDiscovering(false);
    }
  };

  const removeConn = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await atemApi.deleteConn(deleteTarget.id);
      const removedName = deleteTarget.name;
      if (active === deleteTarget.id) {
        setActive(null);
        setStatus(null);
      }
      setDeleteTarget(null);
      await loadConns();
      loadLogs();
      toast.success(`${removedName} was removed from the control room.`, { title: 'Connection deleted' });
    } catch (err) {
      toast.error(err.message || 'The connection could not be deleted.', { title: 'Delete failed' });
    } finally {
      setDeleting(false);
    }
  };

  const pgmName = inputLabel(byId(status?.programInput));
  const pvwName = inputLabel(byId(status?.previewInput));
  const modeLabel = DIRECTOR_MODES.find((m) => m.value === directorMode)?.label || directorMode;

  return (
    <div className="atm-page">
      <PageHeader
        icon={RadioTower}
        title="ATEM"
        accent="control"
        description="Blackmagic hardware switcher on the studio network - program and preview buses, transitions, engines and macros from one live deck."
        meta={
          <>
            <StatusBadge tone={connected ? 'on' : 'neutral'} pulse={connected}>
              {connected ? 'Hardware online' : 'Hardware standby'}
            </StatusBadge>
            {connected && status?.model && <StatusBadge tone="accent" dot={false}>{status.model}</StatusBadge>}
            <StatusBadge tone="neutral" dot={false}>{connections.length} saved {connections.length === 1 ? 'switcher' : 'switchers'}</StatusBadge>
            {connected && status?.inTransition && <StatusBadge tone="warn" pulse>Transition live</StatusBadge>}
            {connected && status?.fadeToBlack && <StatusBadge tone="live" pulse>FTB active</StatusBadge>}
          </>
        }
        actions={
          <>
            <button type="button" className="pp-cta pp-cta-ghost" onClick={discover} disabled={discovering}>
              {discovering ? <Loader2 size={15} className="spin" /> : <Radar size={15} />}
              {discovering ? 'Scanning network...' : 'Discover'}
            </button>
            <button type="button" className="pp-cta" onClick={() => openAdd()}>
              <Plus size={16} /> Add connection
            </button>
          </>
        }
      />

      {/* Connection strip */}
      <section className="atm-bar pp-panel" aria-label="ATEM connections">
        <div className="atm-bar-left">
          <span className="atm-brand"><RadioTower size={13} /> ATEM</span>
          <div className="atm-chips">
            {connections.map((c) => {
              const isActive = active === c.id;
              return (
                <div key={c.id} className={`atm-chip ${isActive ? 'is-active' : ''}`}>
                  <button
                    type="button"
                    className="atm-chip-pick"
                    onClick={() => setActive(c.id)}
                    aria-pressed={isActive}
                    title={`${c.name} · UDP ${c.ip}:9910`}
                  >
                    <span className={`atm-chip-dot ${isActive && connected ? 'is-on' : ''}`} />
                    <span className="atm-chip-name">{c.name}</span>
                  </button>
                  <button
                    type="button"
                    className="atm-chip-del"
                    onClick={() => setDeleteTarget(c)}
                    aria-label={`Delete ${c.name}`}
                    title="Delete connection"
                  >
                    <X size={12} />
                  </button>
                </div>
              );
            })}
            {connections.length === 0 && <span className="atm-chip-none">No switchers registered yet</span>}
          </div>
        </div>
        <div className="atm-bar-right">
          {conn && <span className="atm-addr mono">UDP {conn.ip}:9910</span>}
          {conn && (
            <button type="button" className="pp-cta pp-cta-ghost atm-test-btn" onClick={testConn} disabled={testing}>
              {testing ? <Loader2 size={13} className="spin" /> : <PlugZap size={13} />}
              {testing ? 'Testing...' : 'Test connection'}
            </button>
          )}
        </div>
      </section>

      {/* Discovery results */}
      {discovery && (
        <Reveal className="atm-discovery pp-panel" y={8}>
          <div className="atm-discovery-head">
            <div className="atm-sec-title">
              <span className="atm-sec-icon"><Radar size={14} /></span>
              <div>
                <span className="pp-eyebrow">Network scan</span>
                <h2>Discovery results</h2>
              </div>
            </div>
            <button type="button" className="pp-icon-btn atm-mini-icon" onClick={() => setDiscovery(null)} aria-label="Dismiss discovery results">
              <X size={14} />
            </button>
          </div>
          <div className="atm-discovery-grid">
            <div className="atm-discovery-stat">
              <span className="atm-discovery-icon is-network"><Network size={15} /></span>
              <div>
                <strong>{discovery.network?.length || 0}</strong>
                <span>controllable ATEM {discovery.network?.length === 1 ? 'switcher' : 'switchers'} over UDP 9910</span>
              </div>
            </div>
            <div className="atm-discovery-stat">
              <span className="atm-discovery-icon is-usb"><Usb size={15} /></span>
              <div>
                <strong>{discovery.usb?.length || 0}</strong>
                <span>Blackmagic USB {discovery.usb?.length === 1 ? 'device' : 'devices'} available for capture</span>
              </div>
            </div>
            {discovery.network?.length > 0 && (
              <div className="atm-discovery-found">
                {discovery.network.slice(0, 4).map((item) => (
                  <button
                    key={`${item.ip}-${item.model}`}
                    type="button"
                    className="atm-found-pill"
                    onClick={() => openAdd({ name: item.model || 'Blackmagic ATEM', ip: item.ip })}
                    title={`Use ${item.ip} as a new ATEM connection`}
                  >
                    <span className="mono">{item.ip}</span>
                    <em>{item.model}</em>
                    <Plus size={11} />
                  </button>
                ))}
              </div>
            )}
          </div>
          {discovery.usb?.length > 0 && (
            <p className="atm-discovery-note">
              USB connections can carry Blackmagic capture devices, but ATEM switcher control always runs over the network on UDP 9910.
            </p>
          )}
        </Reveal>
      )}

      {/* No active connection */}
      {!conn && (
        <section className="atm-onboard">
          <div className="atm-onboard-main pp-panel">
            <span className="atm-onboard-icon"><Unplug size={24} strokeWidth={1.6} /></span>
            <span className="pp-eyebrow">Standby · no hardware selected</span>
            <h2>Bring your ATEM into the <em>control room</em></h2>
            <p>
              Register a Blackmagic switcher by IP and Pixel Perfect will poll it for live program, preview,
              transition and engine state. Discovery can scan your studio subnet for ATEM hardware automatically.
            </p>
            <div className="atm-onboard-actions">
              <button type="button" className="pp-cta" onClick={() => openAdd()}>
                <Plus size={15} /> Add connection
              </button>
              <button type="button" className="pp-cta pp-cta-ghost" onClick={discover} disabled={discovering}>
                {discovering ? <Loader2 size={14} className="spin" /> : <Radar size={14} />}
                {discovering ? 'Scanning network...' : 'Discover switchers'}
              </button>
            </div>
            <div className="atm-steps">
              <span className="atm-step"><b>1</b> Add or discover the switcher</span>
              <span className="atm-step"><b>2</b> Test the network link</span>
              <span className="atm-step"><b>3</b> Take the deck live</span>
            </div>
          </div>
          <aside className="atm-onboard-side pp-panel">
            <span className="pp-eyebrow">Control surface</span>
            <h3>Real hardware, <em>zero guesswork</em></h3>
            <ul className="atm-feature-list">
              {FEATURES.map((f) => (
                <li key={f.title}>
                  <span className="atm-feature-icon"><f.Icon size={15} /></span>
                  <div>
                    <strong>{f.title}</strong>
                    <span>{f.desc}</span>
                  </div>
                </li>
              ))}
            </ul>
          </aside>
        </section>
      )}

      {/* Active connection but hardware offline */}
      {conn && !connected && (
        <section className="atm-offline pp-panel">
          <div className="atm-offline-main">
            <span className="atm-offline-icon"><WifiOff size={24} strokeWidth={1.6} /></span>
            <span className="pp-eyebrow">{testing ? 'Probing hardware' : 'Waiting for hardware'}</span>
            <h2>No answer from <em>{conn.name}</em></h2>
            <p>
              Pixel Perfect is trying to reach the switcher at <code className="mono">{conn.ip}:9910</code>.
              Make sure the ATEM is powered, on the same network and not claimed by another control app.
            </p>
            <div className="atm-offline-actions">
              <button type="button" className="pp-cta" onClick={testConn} disabled={testing}>
                {testing ? <Loader2 size={15} className="spin" /> : <PlugZap size={15} />}
                {testing ? 'Testing connection...' : 'Test connection'}
              </button>
              <button type="button" className="pp-cta pp-cta-ghost" onClick={discover} disabled={discovering}>
                {discovering ? <Loader2 size={14} className="spin" /> : <Radar size={14} />}
                {discovering ? 'Scanning...' : 'Scan network'}
              </button>
              <button type="button" className="pp-cta pp-cta-danger" onClick={() => setDeleteTarget(conn)}>
                <Trash2 size={14} /> Remove
              </button>
            </div>
          </div>
          <dl className="atm-offline-meta">
            <div><dt className="pp-eyebrow">Connection</dt><dd>{conn.name}</dd></div>
            <div><dt className="pp-eyebrow">IP address</dt><dd className="mono">{conn.ip}</dd></div>
            <div><dt className="pp-eyebrow">Control port</dt><dd className="mono">UDP 9910</dd></div>
            <div><dt className="pp-eyebrow">Polling</dt><dd>Every 4 seconds</dd></div>
          </dl>
        </section>
      )}

      {/* Live hardware session */}
      {conn && connected && status && (
        <>
          <Reveal className={`atm-deck pp-panel ${status.fadeToBlack ? 'is-ftb' : ''}`} y={10}>
            <div className="atm-deck-head">
              <div className="atm-deck-id">
                <span className="atm-deck-mark"><RadioTower size={15} /></span>
                <div>
                  <span className="pp-eyebrow">Live production deck</span>
                  <strong>{conn.name}{status.model ? <em> · {status.model}</em> : null}</strong>
                </div>
              </div>
              <div className="atm-deck-flags">
                <span className={`atm-flag ${status.recording ? 'is-rec' : ''}`}><CircleDot size={11} /> REC</span>
                <span className={`atm-flag ${status.streaming ? 'is-stream' : ''}`}><Radio size={11} /> STREAM</span>
                <span className={`atm-flag ${status.downstreamKeyer ? 'is-dsk' : ''}`}><Layers size={11} /> DSK</span>
                <span className={`atm-flag ${status.fadeToBlack ? 'is-ftb' : ''}`}><Square size={11} /> FTB</span>
              </div>
            </div>

            {/* Program / Preview buses */}
            <div className="atm-buses">
              <div className="atm-bus-row is-pgm">
                <div className="atm-bus-tag">
                  <strong>PGM</strong>
                  <span>Program</span>
                </div>
                <div className="atm-bus-pads" role="group" aria-label="Program bus">
                  {inputsToDisplay.map((input) => (
                    <button
                      key={input.id}
                      type="button"
                      className={`atm-pad ${status.programInput === input.id ? 'is-pgm' : ''}`}
                      onClick={() => doAction('setProgram', { input: input.id })}
                      title={`${input.longName || input.shortName} - take directly to program`}
                    >
                      <span>{input.shortName}</span>
                      <em>#{input.id}</em>
                    </button>
                  ))}
                </div>
                <div className="atm-bus-now">
                  <span>On program</span>
                  <strong>{pgmName}</strong>
                </div>
              </div>

              <div className="atm-bus-row is-pvw">
                <div className="atm-bus-tag">
                  <strong>PVW</strong>
                  <span>Preview</span>
                </div>
                <div className="atm-bus-pads" role="group" aria-label="Preview bus">
                  {inputsToDisplay.map((input) => (
                    <button
                      key={input.id}
                      type="button"
                      className={`atm-pad ${status.previewInput === input.id ? 'is-pvw' : ''}`}
                      onClick={() => doAction('setPreview', { input: input.id })}
                      title={`${input.longName || input.shortName} - cue to preview`}
                    >
                      <span>{input.shortName}</span>
                      <em>#{input.id}</em>
                    </button>
                  ))}
                </div>
                <div className="atm-bus-now">
                  <span>On preview</span>
                  <strong>{pvwName}</strong>
                </div>
              </div>
            </div>

            {/* Transitions + T-bar */}
            <div className="atm-trans">
              <div className="atm-trans-row">
                <button type="button" className="atm-cut" onClick={() => doAction('cut')}>
                  <Scissors size={15} /> CUT
                </button>
                <button type="button" className="atm-auto" onClick={() => doAction('auto')}>
                  <Sparkles size={15} /> AUTO
                </button>
                <button
                  type="button"
                  className={`atm-ftb-btn ${status.fadeToBlack ? 'is-on' : ''}`}
                  onClick={() => doAction('fadeToBlack')}
                  title="Fade to black"
                >
                  <Square size={12} /> {status.fadeToBlack ? 'RESTORE' : 'FTB'}
                </button>

                <div className="atm-trans-styles">
                  <span className="pp-eyebrow">Style</span>
                  <div className="atm-seg" role="group" aria-label="Transition style">
                    {TRANSITION_STYLES.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        className={`atm-seg-btn ${status.transitionStyle === st.id ? 'is-active' : ''}`}
                        onClick={() => doAction('setTransitionStyle', { style: st.id })}
                        aria-pressed={status.transitionStyle === st.id}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="atm-tbar">
                <div className="atm-tbar-head">
                  <span><SlidersHorizontal size={12} /> T-Bar fader</span>
                  <span className="mono">{tbarVal}%</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={tbarVal}
                  className="atm-range"
                  style={{ '--pct': `${tbarVal}%` }}
                  onChange={(e) => {
                    const value = parseInt(e.target.value, 10);
                    setTbarVal(value);
                    doAction('setTransitionPosition', { position: value / 100 });
                  }}
                  aria-label="Transition T-Bar position"
                />
                <div className="atm-tbar-scale"><span>0</span><span>50</span><span>100</span></div>
              </div>
            </div>

            {/* Hardware engines */}
            <div className="atm-engines">
              <div className={`atm-engine ${status.recording ? 'is-rec' : ''}`}>
                <span className="atm-engine-icon"><CircleDot size={15} /></span>
                <div className="atm-engine-copy">
                  <span className="pp-eyebrow">USB SSD recorder</span>
                  <strong>{status.recording ? 'Recording' : 'Recorder idle'}</strong>
                </div>
                <button
                  type="button"
                  className={`atm-engine-btn ${status.recording ? 'is-stop' : 'is-start'}`}
                  onClick={() => doAction(status.recording ? 'stopRecording' : 'startRecording')}
                >
                  {status.recording ? 'Stop' : 'Start'}
                </button>
              </div>

              <div className={`atm-engine ${status.streaming ? 'is-stream' : ''}`}>
                <span className="atm-engine-icon"><Radio size={15} /></span>
                <div className="atm-engine-copy">
                  <span className="pp-eyebrow">Hardware streaming</span>
                  <strong>{status.streaming ? 'Live on air' : 'Encoder idle'}</strong>
                </div>
                <button
                  type="button"
                  className={`atm-engine-btn ${status.streaming ? 'is-stop' : 'is-start'}`}
                  onClick={() => doAction(status.streaming ? 'stopStreaming' : 'startStreaming')}
                >
                  {status.streaming ? 'Stop' : 'Start'}
                </button>
              </div>

              <div className={`atm-engine ${status.downstreamKeyer ? 'is-dsk' : ''}`}>
                <span className="atm-engine-icon"><Layers size={15} /></span>
                <div className="atm-engine-copy">
                  <span className="pp-eyebrow">Downstream keyer 1</span>
                  <strong>{status.downstreamKeyer ? 'DSK on air' : 'DSK off'}</strong>
                </div>
                <button
                  type="button"
                  className={`atm-engine-btn ${status.downstreamKeyer ? 'is-stop' : 'is-start'}`}
                  onClick={() => doAction('setDownstreamKey', { onAir: !status.downstreamKeyer })}
                >
                  {status.downstreamKeyer ? 'Disable' : 'Enable'}
                </button>
              </div>
            </div>
          </Reveal>

          {/* Macros */}
          {status.macros?.length > 0 && (
            <Reveal className="atm-macros pp-panel" y={8}>
              <div className="atm-section-head">
                <div className="atm-sec-title">
                  <span className="atm-sec-icon is-macro"><Cable size={14} /></span>
                  <div>
                    <span className="pp-eyebrow">One-tap recall</span>
                    <h2>ATEM macros</h2>
                  </div>
                </div>
                <span className="atm-count">{status.macros.length} loaded</span>
              </div>
              <div className="atm-macro-grid">
                {status.macros.map((macro) => (
                  <button
                    key={macro.index}
                    type="button"
                    className="atm-macro-btn"
                    onClick={() => doAction('runMacro', { index: macro.index })}
                    title={`Run ${macro.name}`}
                  >
                    <span className="atm-macro-num mono">{String(macro.index + 1).padStart(2, '0')}</span>
                    <span className="atm-macro-name">{macro.name}</span>
                    <Sparkles size={12} />
                  </button>
                ))}
              </div>
            </Reveal>
          )}

          {/* Lower workspace */}
          <div className="atm-grid">
            <div className="atm-main-col">
              {/* Input sources */}
              <Reveal className="atm-sources pp-panel" y={10}>
                <div className="atm-section-head">
                  <div className="atm-sec-title">
                    <span className="atm-sec-icon"><MonitorPlay size={14} /></span>
                    <div>
                      <span className="pp-eyebrow">Live tally</span>
                      <h2>ATEM input sources</h2>
                    </div>
                  </div>
                  <span className="atm-count">{inputsToDisplay.length} inputs</span>
                </div>
                <div className="atm-source-grid">
                  {inputsToDisplay.map((input) => {
                    const isPgm = status.programInput === input.id;
                    const isPvw = status.previewInput === input.id;
                    return (
                      <article key={input.id} className={`atm-source ${isPgm ? 'is-pgm' : ''} ${isPvw ? 'is-pvw' : ''}`}>
                        <div className="atm-source-screen" aria-hidden="true">
                          <span className="atm-screen-id mono">#{input.id}</span>
                          <span className={`atm-source-state ${isPgm ? 'is-pgm' : isPvw ? 'is-pvw' : ''}`}>
                            {isPgm ? 'PROGRAM' : isPvw ? 'PREVIEW' : 'INPUT'}
                          </span>
                          <div className="atm-screen-center">
                            <strong>{input.shortName || `IN ${input.id}`}</strong>
                            <span>{input.longName || 'ATEM input'}</span>
                          </div>
                          <span className="atm-screen-scan" />
                        </div>
                        <div className="atm-source-foot">
                          <div className="atm-source-meta">
                            <strong>{input.shortName || `Input ${input.id}`}</strong>
                            <span>{input.longName || `Source #${input.id}`}</span>
                          </div>
                          <div className="atm-source-btns">
                            <button
                              type="button"
                              className="atm-sbtn is-pvw"
                              onClick={() => doAction('setPreview', { input: input.id })}
                              title={`${input.shortName} to preview`}
                            >
                              <Eye size={11} /> PVW
                            </button>
                            <button
                              type="button"
                              className="atm-sbtn is-pgm"
                              onClick={() => doAction('setProgram', { input: input.id })}
                              title={`${input.shortName} directly to program`}
                            >
                              <CircleDot size={11} /> PGM
                            </button>
                            <button
                              type="button"
                              className="atm-sbtn is-cut"
                              onClick={() => {
                                doAction('setPreview', { input: input.id });
                                setTimeout(() => doAction('cut'), 100);
                              }}
                              title={`Preview ${input.shortName} then cut`}
                            >
                              <Scissors size={11} /> CUT
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </Reveal>

              {/* Input mapping table */}
              <Reveal className="atm-map pp-panel" y={10}>
                <div className="atm-section-head">
                  <div className="atm-sec-title">
                    <span className="atm-sec-icon"><ListVideo size={14} /></span>
                    <div>
                      <span className="pp-eyebrow">Router map</span>
                      <h2>Input source mapping</h2>
                    </div>
                  </div>
                  <span className="atm-count">UDP 9910</span>
                </div>
                <div className="atm-table-wrap">
                  <table className="atm-table">
                    <thead>
                      <tr>
                        <th>Input</th>
                        <th>Label</th>
                        <th>Full name</th>
                        <th>Live status</th>
                        <th>Quick action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inputsToDisplay.map((input) => {
                        const isPgm = status.programInput === input.id;
                        const isPvw = status.previewInput === input.id;
                        return (
                          <tr key={input.id} className={isPgm ? 'is-pgm' : isPvw ? 'is-pvw' : ''}>
                            <td className="mono atm-table-id">#{input.id}</td>
                            <td><strong>{input.shortName || `Input ${input.id}`}</strong></td>
                            <td className="atm-table-long">{input.longName || 'ATEM source'}</td>
                            <td>
                              {isPgm && <StatusBadge tone="live" dot={false}>PGM LIVE</StatusBadge>}
                              {!isPgm && isPvw && <StatusBadge tone="on" dot={false}>PVW CUE</StatusBadge>}
                              {!isPgm && !isPvw && <span className="atm-muted">Standby</span>}
                            </td>
                            <td>
                              <div className="atm-table-actions">
                                <button type="button" className="atm-tbtn is-pvw" onClick={() => doAction('setPreview', { input: input.id })}>
                                  <Eye size={11} /> PVW
                                </button>
                                <button type="button" className="atm-tbtn is-pgm" onClick={() => doAction('setProgram', { input: input.id })}>
                                  <CircleDot size={11} /> PGM
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Reveal>
            </div>

            <aside className="atm-side-col">
              {/* Director Assist */}
              <Reveal className={`atm-director pp-panel ${directorEnabled ? 'is-on' : ''}`} y={10}>
                <div className="atm-director-head">
                  <div className="atm-sec-title">
                    <span className="atm-sec-icon is-director"><Wand2 size={14} /></span>
                    <div>
                      <span className="pp-eyebrow">Explainable switching</span>
                      <h2>Director Assist</h2>
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`atm-toggle ${directorEnabled ? 'is-on' : ''}`}
                    onClick={() => setDirectorEnabled((v) => !v)}
                    aria-pressed={directorEnabled}
                  >
                    <i /> {directorEnabled ? 'ACTIVE' : 'ENABLE'}
                  </button>
                </div>

                <p className="atm-director-copy">
                  Shot recommendations come from real ATEM state and recent use. There is no hidden camera analysis and no automatic switching unless you enable it.
                </p>

                <div className="atm-director-controls">
                  <div className="pp-field atm-mode-field">
                    <label htmlFor="atem-director-mode">Director mode</label>
                    <select
                      id="atem-director-mode"
                      className="pp-select"
                      value={directorMode}
                      onChange={(e) => setDirectorMode(e.target.value)}
                    >
                      {DIRECTOR_MODES.map((mode) => (
                        <option key={mode.value} value={mode.value}>{mode.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="atm-director-row">
                    <span className="atm-confidence"><Activity size={11} /> Confidence <b className="mono">{recommendedShot ? `${recommendedShot.score}%` : '--'}</b></span>
                    {isPresent(lastShot) && (
                      <button
                        type="button"
                        className="atm-undo-btn"
                        onClick={undoShot}
                        disabled={!isPresent(lastShot?.previous) || status.inTransition}
                        title="Restore the previous program input"
                      >
                        <Undo2 size={12} /> Undo last shot
                      </button>
                    )}
                  </div>
                </div>

                {recommendedShot ? (
                  <div className="atm-rec">
                    <div className="atm-rec-top">
                      <div className="atm-rec-copy">
                        <span className="pp-eyebrow">Recommended next shot</span>
                        <strong>{recommendedShot.shortName}</strong>
                        <span>{recommendedShot.longName || `ATEM input #${recommendedShot.id}`}</span>
                      </div>
                      <button
                        type="button"
                        className="pp-cta pp-cta-sm atm-rec-btn"
                        onClick={assistShot}
                        disabled={!directorEnabled || status.inTransition || recommendedShot.id === status.programInput}
                      >
                        {directorMode === 'suggest-only' ? 'Cue Preview' : 'Take Recommended'}
                      </button>
                    </div>
                    <div className="atm-reasons">
                      {recommendedShot.reasons.map((reason) => <span key={reason}>{reason}</span>)}
                    </div>
                  </div>
                ) : (
                  <div className="atm-director-empty">Connect to an ATEM to generate recommendations.</div>
                )}

                {rankedShots.length > 0 && (
                  <div className="atm-rank">
                    <span className="pp-eyebrow">Ranked candidates</span>
                    <div className="atm-rank-list">
                      {rankedShots.slice(0, 5).map((shot) => (
                        <div key={shot.id} className="atm-rank-row">
                          <strong className="mono">#{shot.id}</strong>
                          <div
                            className="atm-rank-bar"
                            style={{
                              '--score': `${shot.score}%`,
                              '--bar': shot.score > 65 ? '#86e7a7' : shot.score > 35 ? '#ffca7d' : '#737882',
                            }}
                          >
                            <i />
                          </div>
                          <span className="mono">{shot.score}%</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="atm-director-foot">
                  <span><CircleSlash size={11} /> {modeLabel}</span>
                  {directorEnabled && directorMode === 'autonomous' && directorTick > 0 && (
                    <span className="atm-tick mono">Evaluation #{directorTick}</span>
                  )}
                </div>
              </Reveal>

              {/* Activity log */}
              <Reveal className="atm-log pp-panel" y={10}>
                <div className="atm-section-head">
                  <div className="atm-sec-title">
                    <span className="atm-sec-icon"><History size={14} /></span>
                    <div>
                      <span className="pp-eyebrow">Audit trail</span>
                      <h2>ATEM activity</h2>
                    </div>
                  </div>
                  <button type="button" className="pp-icon-btn atm-mini-icon" onClick={loadLogs} aria-label="Refresh ATEM activity" title="Refresh activity">
                    <RefreshCw size={13} />
                  </button>
                </div>
                <div className="atm-log-body">
                  {logs.length === 0 ? (
                    <div className="atm-log-empty">
                      <History size={16} />
                      <span>No ATEM actions recorded yet.</span>
                    </div>
                  ) : (
                    <ul className="atm-log-list">
                      {logs.map((log, index) => (
                        <li key={log.id || index}>
                          <span className="atm-log-time mono">{formatLogTime(log.created_at)}</span>
                          <span className="atm-log-tag">atem</span>
                          <span className="atm-log-msg">{log.message}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </Reveal>

              {/* Connection facts */}
              <div className="atm-facts pp-panel">
                <span className="pp-eyebrow">Hardware link</span>
                <dl>
                  <div><dt>Switcher</dt><dd>{conn.name}</dd></div>
                  <div><dt>Model</dt><dd>{status.model || 'Blackmagic ATEM'}</dd></div>
                  <div><dt>Address</dt><dd className="mono">{conn.ip}:9910</dd></div>
                  <div><dt>M.E. 1</dt><dd>{status.inTransition ? 'Transitioning' : 'Ready'}</dd></div>
                </dl>
              </div>
            </aside>
          </div>
        </>
      )}

      {/* Add connection modal */}
      <Modal
        open={showAdd}
        onClose={() => { if (!saving) setShowAdd(false); }}
        eyebrow="Hardware switcher"
        title="Add Blackmagic ATEM"
        footer={
          <>
            <button type="button" className="pp-cta pp-cta-ghost" onClick={() => setShowAdd(false)} disabled={saving}>Cancel</button>
            <button type="button" className="pp-cta" onClick={addConn} disabled={saving}>
              {saving ? <Loader2 size={14} className="spin" /> : <Plus size={15} />}
              {saving ? 'Saving...' : 'Add switcher'}
            </button>
          </>
        }
      >
        <div className="atm-form">
          <div className="pp-field">
            <label htmlFor="atem-name">Switcher label</label>
            <input
              id="atem-name"
              className="pp-input"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="ATEM Mini Pro / Extreme"
              autoFocus
            />
          </div>
          <div className="pp-field">
            <label htmlFor="atem-ip">IP address on local network</label>
            <div className="pp-input-icon">
              <Network size={14} />
              <input
                id="atem-ip"
                className="pp-input mono"
                value={form.ip}
                onChange={(e) => setForm({ ...form, ip: e.target.value })}
                placeholder="192.168.1.50"
                inputMode="decimal"
                onKeyDown={(e) => { if (e.key === 'Enter' && !saving) addConn(); }}
              />
            </div>
            <span className="pp-hint">The default ATEM IP is usually 192.168.10.240, or an address assigned by your router's DHCP server.</span>
          </div>
          <div className="atm-form-note">
            <AlertTriangle size={13} />
            <span>ATEM control uses UDP port 9910. USB detection only covers capture devices and cannot control a switcher.</span>
          </div>
        </div>
      </Modal>

      {/* Delete confirmation modal */}
      <Modal
        open={!!deleteTarget}
        onClose={() => { if (!deleting) setDeleteTarget(null); }}
        eyebrow="Remove hardware"
        title="Delete this ATEM connection?"
        size="sm"
        footer={
          <>
            <button type="button" className="pp-cta pp-cta-ghost" onClick={() => setDeleteTarget(null)} disabled={deleting}>Cancel</button>
            <button type="button" className="pp-cta pp-cta-danger" onClick={removeConn} disabled={deleting}>
              {deleting ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
              {deleting ? 'Removing...' : 'Remove connection'}
            </button>
          </>
        }
      >
        <p className="atm-confirm-copy">
          <strong>{deleteTarget?.name}</strong> at <code className="mono">{deleteTarget?.ip}:9910</code> will be removed from Pixel Perfect.
          This clears the saved connection on this server; the physical switcher is untouched.
        </p>
      </Modal>
    </div>
  );
}
