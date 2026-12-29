import { useState, useEffect, useCallback } from 'react';
import {
  Sliders, Plus, Loader2, PlugZap, Unplug, CircleDot, Radio, RadioTower,
  Cast, Film, MonitorPlay, SlidersVertical, Camera, Layers, Tv, Wrench,
  Scissors, Sparkles, Square, Play, Pause, SkipBack, SkipForward, Repeat,
  Maximize, Flag, Eye, Type, Globe, ScrollText, Terminal, ClipboardList,
  Timer, RefreshCw, ArrowUpLeft, ArrowUp, ArrowUpRight, ArrowLeft, ArrowRight,
  ArrowDownLeft, ArrowDown, ArrowDownRight, ZoomIn, ZoomOut, RotateCcw, Save,
  Crosshair, Palette, Move, History, ChevronLeft, ChevronRight, Volume2, VolumeX,
} from 'lucide-react';
import { vmixApi, analyticsApi } from '../api/client';
import { PageHeader, StatusBadge, EmptyState } from '../components/ui/kit';
import Modal from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

/* ═══════════════════════════════════════════════════════════════
   vMix CONTROL — Software switcher, mixer, PTZ, colour & outputs
   ═══════════════════════════════════════════════════════════════ */

const BUSES = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

const TABS = [
  { k: 'audio', l: 'Audio', Icon: SlidersVertical },
  { k: 'camera', l: 'Camera & Colour', Icon: Camera },
  { k: 'media', l: 'Media & Overlays', Icon: Tv },
  { k: 'output', l: 'Output', Icon: RadioTower },
  { k: 'tools', l: 'Tools', Icon: Wrench },
];

const CAMERA_SUBS = [
  { k: 'ptz', l: 'PTZ control', Icon: Crosshair },
  { k: 'color', l: 'Colour correction', Icon: Palette },
  { k: 'position', l: 'Position & zoom', Icon: Move },
];

const MEDIA_SUBS = [
  { k: 'overlays', l: 'Overlays', Icon: Layers },
  { k: 'playback', l: 'Playback', Icon: Play },
  { k: 'replay', l: 'Replay', Icon: History },
  { k: 'titles', l: 'Titles', Icon: Type },
];

const TOOLS_SUBS = [
  { k: 'timer', l: 'Timer', Icon: Timer },
  { k: 'browser', l: 'Web browser', Icon: Globe },
  { k: 'layers', l: 'Layers', Icon: Layers },
  { k: 'scripts', l: 'Scripts', Icon: ScrollText },
  { k: 'raw', l: 'Raw API', Icon: Terminal },
  { k: 'log', l: 'Log', Icon: ClipboardList },
];

const COLOUR_LOOKS = [
  { l: 'Standard', cc: { saturation: 100, hue: 0, lift: 0, gamma: 0, gain: 0 } },
  { l: 'Vivid', cc: { saturation: 135, hue: 0, lift: 0, gamma: 0, gain: 10 } },
  { l: 'Warm', cc: { saturation: 110, hue: 15, lift: 0, gamma: 0, gain: 8 } },
  { l: 'Cool', cc: { saturation: 105, hue: -15, lift: -5, gamma: 0, gain: 0 } },
  { l: 'Cinematic', cc: { saturation: 115, hue: 0, lift: 8, gamma: -8, gain: 12 } },
  { l: 'B&W', cc: { saturation: 0, hue: 0, lift: 0, gamma: 0, gain: 0 } },
];

const LAYOUT_PRESETS = [
  { l: 'Fullscreen', pos: { panX: 0, panY: 0, zoom: 100, cropX1: 0, cropY1: 0, cropX2: 0, cropY2: 0 } },
  { l: 'PIP bottom-right', pos: { panX: 60, panY: -60, zoom: 35, cropX1: 0, cropY1: 0, cropX2: 0, cropY2: 0 } },
  { l: 'PIP top-right', pos: { panX: 60, panY: 60, zoom: 35, cropX1: 0, cropY1: 0, cropX2: 0, cropY2: 0 } },
  { l: 'Split left', pos: { panX: -25, panY: 0, zoom: 100, cropX1: 0, cropY1: 0, cropX2: 50, cropY2: 0 } },
  { l: 'Split right', pos: { panX: 25, panY: 0, zoom: 100, cropX1: 50, cropY1: 0, cropX2: 0, cropY2: 0 } },
];

const COLOUR_SLIDERS = [
  { k: 'saturation', l: 'Saturation', min: 0, max: 200, unit: '%', def: 100, c: '#6cb8ff', fn: (act, input, v) => act('setCCSaturation', { input, value: (v / 100).toFixed(2) }) },
  { k: 'hue', l: 'Hue', min: -180, max: 180, unit: '°', def: 0, c: '#d3ff4f', fn: (act, input, v) => act('setCCHue', { input, value: (v / 180).toFixed(2) }) },
  { k: 'lift', l: 'Lift (blacks)', min: -100, max: 100, unit: '', def: 0, c: '#86e7a7', fn: (act, input, v) => act('setCCLift', { input, value: (v / 100).toFixed(2) }) },
  { k: 'gamma', l: 'Gamma (mids)', min: -100, max: 100, unit: '', def: 0, c: '#ffca7d', fn: (act, input, v) => act('setCCGamma', { input, value: (v / 100).toFixed(2) }) },
  { k: 'gain', l: 'Gain (whites)', min: -100, max: 100, unit: '', def: 0, c: '#ff9d97', fn: (act, input, v) => act('setCCGain', { input, value: (v / 100).toFixed(2) }) },
  { k: 'alpha', l: 'Opacity (alpha)', min: 0, max: 255, unit: '', def: 255, c: '#9aa0aa', fn: (act, input, v) => act('setAlpha', { input, value: v }) },
];

const POSITION_SLIDERS = [
  { k: 'panX', l: 'Pan X (horizontal)', min: -100, max: 100, unit: '%', def: 0, c: '#d3ff4f', fn: (act, input, v) => act('setPanX', { input, value: (v / 100).toFixed(2) }) },
  { k: 'panY', l: 'Pan Y (vertical)', min: -100, max: 100, unit: '%', def: 0, c: '#d3ff4f', fn: (act, input, v) => act('setPanY', { input, value: (v / 100).toFixed(2) }) },
  { k: 'zoom', l: 'Zoom', min: 10, max: 300, unit: '%', def: 100, c: '#86e7a7', fn: (act, input, v) => act('setZoom', { input, value: (v / 100).toFixed(2) }) },
  { k: 'cropX1', l: 'Crop left', min: 0, max: 50, unit: '%', def: 0, c: '#ffca7d', fn: (act, input, v) => act('setCropX1', { input, value: (v / 100).toFixed(2) }) },
  { k: 'cropY1', l: 'Crop top', min: 0, max: 50, unit: '%', def: 0, c: '#ffca7d', fn: (act, input, v) => act('setCropY1', { input, value: (v / 100).toFixed(2) }) },
  { k: 'cropX2', l: 'Crop right', min: 0, max: 50, unit: '%', def: 0, c: '#ffca7d', fn: (act, input, v) => act('setCropX2', { input, value: (1 - v / 100).toFixed(2) }) },
  { k: 'cropY2', l: 'Crop bottom', min: 0, max: 50, unit: '%', def: 0, c: '#ffca7d', fn: (act, input, v) => act('setCropY2', { input, value: (1 - v / 100).toFixed(2) }) },
];

const PTZ_PAD = [
  { k: 'ul', Icon: ArrowUpLeft, motor: 'ptzMoveUpLeft', dx: -1, dy: 1, label: 'Up-left' },
  { k: 'u', Icon: ArrowUp, motor: 'ptzMoveUp', dx: null, dy: 1, label: 'Tilt up' },
  { k: 'ur', Icon: ArrowUpRight, motor: 'ptzMoveUpRight', dx: 1, dy: 1, label: 'Up-right' },
  { k: 'l', Icon: ArrowLeft, motor: 'ptzMoveLeft', dx: -1, dy: null, label: 'Pan left' },
  null,
  { k: 'r', Icon: ArrowRight, motor: 'ptzMoveRight', dx: 1, dy: null, label: 'Pan right' },
  { k: 'dl', Icon: ArrowDownLeft, motor: 'ptzMoveDownLeft', dx: -1, dy: -1, label: 'Down-left' },
  { k: 'd', Icon: ArrowDown, motor: 'ptzMoveDown', dx: null, dy: -1, label: 'Tilt down' },
  { k: 'dr', Icon: ArrowDownRight, motor: 'ptzMoveDownRight', dx: 1, dy: -1, label: 'Down-right' },
];

const FEATURES = [
  { Icon: MonitorPlay, title: 'Production deck', desc: 'PGM / PVW buses, cut, fade, transitions, stingers, FTB and T-bar.' },
  { Icon: SlidersVertical, title: 'Audio mixer', desc: 'Master, buses A–G and per-input faders with mute, solo and bus routing.' },
  { Icon: Camera, title: 'Camera & colour', desc: 'Motorised or virtual PTZ, presets, colour looks and position crop.' },
  { Icon: Layers, title: 'Media & overlays', desc: 'Four overlay channels, playback, replay marks and title text.' },
  { Icon: RadioTower, title: 'Output & tools', desc: 'Streams, NDI routing, MultiCorder, timer, scripts, raw API and logs.' },
];

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

const fmtTime = (ts) => {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString();
};

function ISel({ inputs, val, set, label = 'Select input…', id, className = '' }) {
  return (
    <select
      id={id}
      className={`pp-select vmx-select ${className}`}
      value={val ?? ''}
      onChange={e => set(e.target.value)}
      aria-label={label}
    >
      <option value="">{label}</option>
      {inputs.map(i => (
        <option key={i.number} value={i.number}>#{i.number} · {i.title || `Input ${i.number}`}</option>
      ))}
    </select>
  );
}

function CamTargetBar({ inputs, status, currentInput, setInput }) {
  const current = inputs.find(i => String(i.number) === String(currentInput));
  return (
    <div className="vmx-target">
      <div className="vmx-target-id">
        <span className="vmx-target-icon"><Crosshair size={15} /></span>
        <div>
          <span className="pp-eyebrow">Target input</span>
          <strong>{currentInput ? `#${currentInput} · ${current?.title || `Input ${currentInput}`}` : 'No input selected'}</strong>
        </div>
      </div>
      <div className="vmx-target-pick">
        <button
          type="button"
          className={`vmx-target-btn is-pgm ${String(currentInput) === String(status?.activeInput) ? 'is-active' : ''}`}
          onClick={() => status?.activeInput && setInput(status.activeInput)}
          title="Target current program output"
        >
          <i /> PGM <span className="mono">#{status?.activeInput || '–'}</span>
        </button>
        <button
          type="button"
          className={`vmx-target-btn is-pvw ${String(currentInput) === String(status?.previewInput) ? 'is-active' : ''}`}
          onClick={() => status?.previewInput && setInput(status.previewInput)}
          title="Target current preview output"
        >
          <i /> PVW <span className="mono">#{status?.previewInput || '–'}</span>
        </button>
        <ISel inputs={inputs} val={currentInput || ''} set={setInput} label="Choose input…" className="vmx-target-select" />
      </div>
    </div>
  );
}

export default function VmixControl() {
  const toast = useToast();
  const [conns, setConns] = useState([]);
  const [active, setActive] = useState(null);
  const [status, setStatus] = useState(null);
  const [logs, setLogs] = useState([]);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ name: 'vMix', host: '127.0.0.1', port: 8088 });
  const [testing, setTesting] = useState(false);
  const [tab, setTab] = useState('audio');
  const [transDur, setTransDur] = useState(1000);
  const [faderVal, setFaderVal] = useState(0);
  // Audio
  const [volumes, setVolumes] = useState({});
  const [masterVol, setMasterVol] = useState(100);
  const [busVols, setBusVols] = useState({ A: 100, B: 100, C: 100, D: 100, E: 100, F: 100, G: 100 });
  const [mutedInputs, setMutedInputs] = useState({});
  const [soloInputs, setSoloInputs] = useState({});
  // Overlays
  const [overlayInputs, setOverlayInputs] = useState({ 1: '', 2: '', 3: '', 4: '' });
  const [overlayOn, setOverlayOn] = useState({ 1: false, 2: false, 3: false, 4: false });
  // PTZ
  const [ptzInput, setPtzInput] = useState('');
  const [ptzSpeed, setPtzSpeed] = useState(2);
  const [ptzMode, setPtzMode] = useState('motor'); // 'motor' or 'virtual'
  // Color
  const [ccInput, setCcInput] = useState('');
  const [cc, setCc] = useState({ saturation: 100, hue: 0, gamma: 0, gain: 0, lift: 0, contrast: 0, brightness: 0, alpha: 255 });
  // Position
  const [posInput, setPosInput] = useState('');
  const [pos, setPos] = useState({ panX: 0, panY: 0, zoom: 100, cropX1: 0, cropY1: 0, cropX2: 0, cropY2: 0 });
  // Titles
  const [titleInput, setTitleInput] = useState('');
  const [titleIdx, setTitleIdx] = useState(0);
  const [titleVal, setTitleVal] = useState('');
  // Countdown
  const [cdInput, setCdInput] = useState('');
  const [cdTime, setCdTime] = useState('00:05:00');
  // Browser
  const [brInput, setBrInput] = useState('');
  const [brUrl, setBrUrl] = useState('');
  // Script
  const [scriptName, setScriptName] = useState('');
  // Dynamic
  const [dynNum, setDynNum] = useState(1);
  const [dynVal, setDynVal] = useState('');
  // Raw
  const [rawFunc, setRawFunc] = useState('');
  const [rawParams, setRawParams] = useState('');
  // NDI
  const [ndiInput, setNdiInput] = useState('');
  const [ndiSource, setNdiSource] = useState('');
  // Layers
  const [layerInput, setLayerInput] = useState('');
  const [layerNum, setLayerNum] = useState(1);
  const [layerSrc, setLayerSrc] = useState('');
  // Sub-tabs
  const [cameraSub, setCameraSub] = useState('ptz');
  const [mediaSub, setMediaSub] = useState('overlays');
  const [toolsSub, setToolsSub] = useState('timer');

  const loadConns = () => vmixApi.connections().then(d => {
    const list = d.connections || [];
    setConns(list);
    setActive(curr => curr || list[0]?.id || null);
  }).catch(console.error);
  const loadLogs = () => analyticsApi.logs('vmix', 50).then(d => setLogs(d.logs || [])).catch(console.error);

  useEffect(() => { loadConns(); loadLogs(); }, []);
  useEffect(() => {
    if (!active) return;
    const poll = () => vmixApi.status(active)
      .then(d => { if (d.success) setStatus(d.status); else setStatus(null); })
      .catch(() => setStatus(null));
    poll();
    const id = setInterval(poll, 3000);
    return () => clearInterval(id);
  }, [active]);

  const refreshStatus = useCallback(() => {
    if (!active) return;
    vmixApi.status(active).then(d => { if (d.success) setStatus(d.status); }).catch(() => {});
  }, [active]);

  const testConn = async () => {
    if (!active) {
      toast.error('Add a vMix connection before testing.', { title: 'No connection' });
      return;
    }
    setTesting(true);
    try {
      const r = await vmixApi.test(active);
      if (r.connected) {
        toast.success('vMix responded — the control surface is live.', { title: 'Connected' });
        refreshStatus();
      } else {
        toast.error(r.error || 'vMix did not respond on that host and port.', { title: 'Connection failed' });
      }
      loadConns();
      loadLogs();
    } catch (e) {
      toast.error(e.message || 'Could not reach the server.', { title: 'Connection failed' });
    }
    setTesting(false);
  };

  const act = useCallback(async (action, params) => {
    try {
      await vmixApi.action(active, action, params);
      if (['setPreview', 'setProgram', 'cut', 'fade', 'fadeToBlack', 'startRecording', 'stopRecording', 'startStreaming', 'stopStreaming', 'overlayOn', 'overlayOff'].includes(action)) {
        setTimeout(() => vmixApi.status(active).then(d => { if (d.success) setStatus(d.status); }), 200);
      }
    } catch (e) {
      console.error(e);
      toast.error(e.message || `vMix rejected “${action}”.`, { title: 'Action failed' });
    }
  }, [active, toast]);

  const addConn = async () => {
    if (!form.name?.trim() || !form.host?.trim()) {
      toast.error('Give the connection a name and a host.', { title: 'Missing details' });
      return;
    }
    try {
      const res = await vmixApi.createConn({ ...form, name: form.name.trim(), host: form.host.trim(), port: parseInt(form.port) || 8088 });
      setShowAdd(false);
      if (res?.id) {
        setActive(res.id);
        setStatus(null);
      }
      setForm({ name: 'vMix', host: '127.0.0.1', port: 8088 });
      await loadConns();
      loadLogs();
      toast.success(`Added ${form.name.trim()} at ${form.host.trim()}.`, { title: 'Connection saved' });
    } catch (e) {
      toast.error(e.message || 'Could not save the connection.', { title: 'Save failed' });
    }
  };

  const inputs = status?.inputs || [];
  const conn = conns.find(c => c.id === active);

  // Auto-select active/preview input when status updates
  useEffect(() => {
    if (status?.inputs?.length) {
      const def = status.activeInput || status.previewInput || status.inputs[0]?.number || 1;
      setPtzInput(curr => curr || def);
      setCcInput(curr => curr || def);
      setPosInput(curr => curr || def);
    }
  }, [status]);

  const selectConn = (id) => {
    if (id === active) return;
    setActive(id);
    setStatus(null);
  };

  /* ── PTZ handlers (shared by motor + virtual modes) ── */
  const ptzStart = (motorAction) => { if (ptzMode === 'motor') act(motorAction, { input: ptzInput, speed: ptzSpeed }); };
  const ptzStop = () => { if (ptzMode === 'motor') act('ptzMoveStop', { input: ptzInput }); };
  const ptzClick = (motorAction, dx, dy) => {
    if (ptzMode === 'virtual') {
      const nx = dx == null ? pos.panX : clamp(pos.panX + dx * 5 * ptzSpeed, -100, 100);
      const ny = dy == null ? pos.panY : clamp(pos.panY + dy * 5 * ptzSpeed, -100, 100);
      setPos(p => ({ ...p, panX: nx, panY: ny }));
      if (dx != null) act('setPanX', { input: ptzInput, value: (nx / 100).toFixed(2) });
      if (dy != null) act('setPanY', { input: ptzInput, value: (ny / 100).toFixed(2) });
    } else {
      act(motorAction, { input: ptzInput, speed: ptzSpeed });
      setTimeout(() => act('ptzMoveStop', { input: ptzInput }), 350);
    }
  };
  const ptzCenter = () => {
    if (ptzMode === 'virtual') {
      setPos(p => ({ ...p, panX: 0, panY: 0 }));
      act('setPanX', { input: ptzInput, value: '0' });
      act('setPanY', { input: ptzInput, value: '0' });
    } else {
      act('ptzMoveStop', { input: ptzInput });
    }
  };
  const zoomStart = (motorAction) => { if (ptzMode === 'motor') act(motorAction, { input: ptzInput, speed: ptzSpeed }); };
  const zoomStop = () => { if (ptzMode === 'motor') act('ptzZoomStop', { input: ptzInput }); };
  const zoomClick = (motorAction, delta) => {
    if (ptzMode === 'virtual') {
      const nz = clamp(pos.zoom + delta * ptzSpeed, 10, 300);
      setPos(p => ({ ...p, zoom: nz }));
      act('setZoom', { input: ptzInput, value: (nz / 100).toFixed(2) });
    } else {
      act(motorAction, { input: ptzInput, speed: ptzSpeed });
      setTimeout(() => act('ptzZoomStop', { input: ptzInput }), 350);
    }
  };
  const ptzHome = () => {
    if (ptzMode === 'virtual') {
      setPos(p => ({ ...p, panX: 0, panY: 0, zoom: 100 }));
      act('setPanX', { input: ptzInput, value: '0' });
      act('setPanY', { input: ptzInput, value: '0' });
      act('setZoom', { input: ptzInput, value: '1' });
    } else {
      act('ptzHome', { input: ptzInput });
    }
  };

  const runRaw = () => {
    let rp = {};
    if (rawParams?.trim()) {
      try {
        rp = JSON.parse(rawParams);
      } catch {
        toast.error('Parameters must be valid JSON, for example {"Input":"1","Value":"50"}.', { title: 'Invalid JSON' });
        return;
      }
    }
    act('raw', { functionName: rawFunc, rawParams: rp });
  };

  const activeTab = TABS.find(t => t.k === tab) || TABS[0];

  return (
    <div className="vmx-page">
      <PageHeader
        icon={Sliders}
        title="vMix"
        accent="control"
        description="Switcher, audio mixer, PTZ, colour and outputs over the vMix web API — one live deck."
        meta={
          <>
            {status
              ? <StatusBadge tone="live" pulse>Connected</StatusBadge>
              : <StatusBadge tone="neutral">Not connected</StatusBadge>}
            {status?.version && <StatusBadge tone="accent" dot={false}>vMix v{status.version}</StatusBadge>}
            <StatusBadge tone="neutral" dot={false}>{conns.length} connection{conns.length === 1 ? '' : 's'}</StatusBadge>
          </>
        }
        actions={
          <button type="button" className="pp-cta pp-cta-sm" onClick={() => setShowAdd(true)}>
            <Plus size={15} /> Add connection
          </button>
        }
      />

      {/* ── Connection strip ── */}
      <section className="vmx-connbar pp-panel" aria-label="vMix connections">
        <div className="vmx-conn-left">
          <span className="vmx-brand"><Sliders size={14} /> vMix</span>
          <div className="vmx-conn-chips">
            {conns.map(c => (
              <button
                key={c.id}
                type="button"
                onClick={() => selectConn(c.id)}
                className={`vmx-conn-chip ${active === c.id ? 'is-active' : ''}`}
                aria-pressed={active === c.id}
              >
                <span className={`vmx-dot ${c.is_connected ? 'is-on' : 'is-off'}`} />
                <span className="vmx-conn-name">{c.name}</span>
              </button>
            ))}
            {conns.length === 0 && <span className="vmx-conn-none">No connections yet</span>}
            <button type="button" className="vmx-conn-add" onClick={() => setShowAdd(true)} title="Add vMix connection" aria-label="Add vMix connection">
              <Plus size={14} />
            </button>
          </div>
        </div>
        <div className="vmx-conn-right">
          {conn && <span className="vmx-conn-addr mono">{conn.host}:{conn.port}</span>}
          {conn && (
            <button type="button" className="pp-cta-ghost vmx-test-btn" onClick={testConn} disabled={testing}>
              {testing ? <Loader2 size={13} className="spin" /> : <PlugZap size={13} />}
              {testing ? 'Testing…' : 'Test connection'}
            </button>
          )}
        </div>
      </section>

      {/* ═══ OFFLINE STATE ═══ */}
      {!status && (
        <section className="vmx-offline">
          <div className="vmx-offline-main pp-panel">
            <span className="vmx-offline-icon"><Unplug size={26} strokeWidth={1.6} /></span>
            <span className="pp-eyebrow">Standby · waiting for vMix</span>
            <h2>Connect to vMix to <em>go live</em></h2>
            <p>
              {conn
                ? <>Pixel Perfect polls <code className="mono">{conn.host}:{conn.port}</code> every 3 seconds and unlocks the control deck the moment vMix answers. Make sure the vMix Web Controller is enabled on that machine.</>
                : <>Add a vMix connection to get started. Pixel Perfect will poll it every 3 seconds and unlock the control deck as soon as vMix answers.</>}
            </p>
            <div className="vmx-offline-actions">
              {conn ? (
                <button type="button" className="pp-cta pp-cta-sm" onClick={testConn} disabled={testing}>
                  {testing ? <Loader2 size={14} className="spin" /> : <PlugZap size={14} />}
                  {testing ? 'Testing connection…' : 'Test connection'}
                </button>
              ) : (
                <button type="button" className="pp-cta pp-cta-sm" onClick={() => setShowAdd(true)}>
                  <Plus size={14} /> Add a connection
                </button>
              )}
              <span className="vmx-offline-poll mono"><span className="vmx-poll-dot" /> Auto-polling every 3s</span>
            </div>
            {conn && (
              <dl className="vmx-offline-meta">
                <div><dt className="pp-eyebrow">Connection</dt><dd>{conn.name}</dd></div>
                <div><dt className="pp-eyebrow">Host</dt><dd className="mono">{conn.host}</dd></div>
                <div><dt className="pp-eyebrow">Port</dt><dd className="mono">{conn.port}</dd></div>
                <div><dt className="pp-eyebrow">Reconnect</dt><dd>{conn.auto_reconnect ? 'Auto' : 'Off'}</dd></div>
              </dl>
            )}
          </div>

          <aside className="vmx-offline-side pp-panel">
            <span className="pp-eyebrow">Control surface</span>
            <h3>Everything in one <em>deck</em></h3>
            <ul className="vmx-feature-list">
              {FEATURES.map(f => (
                <li key={f.title}>
                  <span className="vmx-feature-icon"><f.Icon size={15} /></span>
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

      {/* ═══ LIVE SESSION ═══ */}
      {status && (
        <>
          {/* ── Live production deck ── */}
          <section className="vmx-deck pp-panel" aria-label="Live production deck">
            <div className="vmx-deck-head">
              <div className="vmx-deck-id">
                <span className="vmx-deck-mark"><Sliders size={15} /></span>
                <div>
                  <span className="pp-eyebrow">Live production deck</span>
                  <strong>{conn?.name || 'vMix'}{status.edition ? <em> · {status.edition}</em> : null}</strong>
                </div>
              </div>
              <div className="vmx-deck-flags">
                <span className={`vmx-flag ${status.recording ? 'is-rec' : ''}`}><CircleDot size={11} /> REC</span>
                <span className={`vmx-flag ${status.streaming ? 'is-stream' : ''}`}><Radio size={11} /> STREAM</span>
                {status.external && <span className="vmx-flag is-on"><Cast size={11} /> EXT</span>}
                {status.multiCorder && <span className="vmx-flag is-on"><Film size={11} /> MULTICORDER</span>}
              </div>
            </div>

            {/* PGM / PVW buses */}
            <div className="vmx-buses">
              <div className="vmx-bus-row is-pgm">
                <div className="vmx-bus-tag">
                  <strong>PGM</strong>
                  <span>Program</span>
                </div>
                <div className="vmx-bus-pads">
                  {inputs.map(i => (
                    <button
                      key={i.number}
                      type="button"
                      className={`vmx-pad ${i.number === status.activeInput ? 'is-pgm' : ''}`}
                      onClick={() => act('setProgram', { input: i.number })}
                      title={`${i.title || `Input ${i.number}`} — take to program`}
                    >
                      {i.number}
                    </button>
                  ))}
                  {inputs.length === 0 && <span className="vmx-bus-empty">No inputs reported by vMix</span>}
                </div>
                <div className="vmx-bus-now">
                  <span>On program</span>
                  <strong>{status.activeInput ? `#${status.activeInput} · ${inputs.find(i => i.number === status.activeInput)?.title || 'Input'}` : '—'}</strong>
                </div>
              </div>
              <div className="vmx-bus-row is-pvw">
                <div className="vmx-bus-tag">
                  <strong>PVW</strong>
                  <span>Preview</span>
                </div>
                <div className="vmx-bus-pads">
                  {inputs.map(i => (
                    <button
                      key={i.number}
                      type="button"
                      className={`vmx-pad ${i.number === status.previewInput ? 'is-pvw' : ''}`}
                      onClick={() => act('setPreview', { input: i.number })}
                      title={`${i.title || `Input ${i.number}`} — cue to preview`}
                    >
                      {i.number}
                    </button>
                  ))}
                  {inputs.length === 0 && <span className="vmx-bus-empty">No inputs reported by vMix</span>}
                </div>
                <div className="vmx-bus-now">
                  <span>On preview</span>
                  <strong>{status.previewInput ? `#${status.previewInput} · ${inputs.find(i => i.number === status.previewInput)?.title || 'Input'}` : '—'}</strong>
                </div>
              </div>
            </div>

            {/* Transitions */}
            <div className="vmx-trans">
              <div className="vmx-trans-primary">
                <button type="button" className="vmx-cut" onClick={() => act('cut')}><Scissors size={14} /> CUT</button>
                <button type="button" className="vmx-fade" onClick={() => act('fade', { duration: transDur })}><Sparkles size={14} /> FADE</button>
              </div>
              <div className="vmx-trans-group">
                {['zoom', 'wipe', 'slide', 'fly', 'cube', 'merge'].map(t => (
                  <button key={t} type="button" className="vmx-trans-btn" onClick={() => act(t, { duration: transDur })}>{t}</button>
                ))}
              </div>
              <div className="vmx-trans-group">
                {[1, 2, 3, 4].map(n => (
                  <button key={n} type="button" className="vmx-trans-btn is-stinger" onClick={() => act('stinger', { number: n })}>STING {n}</button>
                ))}
              </div>
              <button type="button" className="vmx-ftb" onClick={() => act('fadeToBlack')} title="Fade to black"><Square size={12} /> FTB</button>
            </div>

            {/* Status + master controls */}
            <div className="vmx-deck-controls">
              <div className="vmx-deck-actions">
                <button
                  type="button"
                  className={`vmx-act-btn is-rec ${status.recording ? 'is-on' : ''}`}
                  onClick={() => act(status.recording ? 'stopRecording' : 'startRecording')}
                >
                  <CircleDot size={13} /> {status.recording ? 'Stop recording' : 'Record'}
                </button>
                <button
                  type="button"
                  className={`vmx-act-btn is-stream ${status.streaming ? 'is-on' : ''}`}
                  onClick={() => act(status.streaming ? 'stopStreaming' : 'startStreaming')}
                >
                  <Radio size={13} /> {status.streaming ? 'Stop stream' : 'Stream'}
                </button>
                <button type="button" className="vmx-act-btn" onClick={() => act('snapshot')} title="Take snapshot">
                  <Camera size={13} /> Snapshot
                </button>
              </div>
              <div className="vmx-slider-inline">
                <span className="vmx-slider-inline-label">T-Bar</span>
                <input
                  type="range" min="0" max="255" value={faderVal}
                  className="vmx-range"
                  style={{ '--pct': `${(faderVal / 255) * 100}%`, '--sl': 'var(--accent)' }}
                  onChange={e => { const v = parseInt(e.target.value); setFaderVal(v); act('setFader', { value: v }); }}
                  aria-label="T-Bar"
                />
                <span className="vmx-slider-inline-val mono">{faderVal}</span>
              </div>
              <div className="vmx-slider-inline">
                <span className="vmx-slider-inline-label">Transition</span>
                <input
                  type="range" min="100" max="3000" step="50" value={transDur}
                  className="vmx-range"
                  style={{ '--pct': `${((transDur - 100) / 2900) * 100}%`, '--sl': '#ffca7d' }}
                  onChange={e => setTransDur(parseInt(e.target.value))}
                  aria-label="Transition duration"
                />
                <span className="vmx-slider-inline-val mono">{transDur} ms</span>
              </div>
            </div>
          </section>

          {/* ── Main tabs ── */}
          <div className="vmx-tabs" role="tablist" aria-label="vMix control sections">
            {TABS.map(t => (
              <button
                key={t.k}
                type="button"
                role="tab"
                aria-selected={tab === t.k}
                className={`vmx-tab ${tab === t.k ? 'is-active' : ''}`}
                onClick={() => setTab(t.k)}
              >
                <t.Icon size={14} /> <span>{t.l}</span>
              </button>
            ))}
          </div>

          <section className="vmx-panel pp-panel" aria-label={activeTab.l}>
            {/* ═══ AUDIO ═══ */}
            {tab === 'audio' && (
              <div className="vmx-audio">
                <div className="vmx-block-head">
                  <div>
                    <span className="pp-eyebrow">Master &amp; buses</span>
                    <h3>Output <em>mix</em></h3>
                  </div>
                  <span className="vmx-note">Faders send live to vMix on change</span>
                </div>
                <div className="vmx-busmix">
                  <div className="vmx-buscard is-master">
                    <span className="vmx-buscard-label">MASTER</span>
                    <span className="vmx-vfader-slot">
                      <input
                        type="range" min="0" max="100" value={masterVol}
                        className="vmx-vfader" style={{ '--pct': `${masterVol}%`, '--sl': 'var(--accent)' }}
                        onChange={e => { const v = parseInt(e.target.value); setMasterVol(v); act('setMasterVolume', { volume: v }); }}
                        aria-label="Master volume"
                      />
                    </span>
                    <span className="vmx-buscard-val mono">{masterVol}%</span>
                    <div className="vmx-buscard-btns">
                      <button type="button" className="vmx-buscard-on" onClick={() => act('masterAudioOn')}>ON</button>
                      <button type="button" className="vmx-buscard-off" onClick={() => act('masterAudioOff')}>Mute</button>
                    </div>
                  </div>
                  {BUSES.map(b => (
                    <div key={b} className="vmx-buscard">
                      <span className="vmx-buscard-label">BUS {b}</span>
                      <span className="vmx-vfader-slot">
                        <input
                          type="range" min="0" max="100" value={busVols[b]}
                          className="vmx-vfader" style={{ '--pct': `${busVols[b]}%`, '--sl': '#86e7a7' }}
                          onChange={e => { const v = parseInt(e.target.value); setBusVols(prev => ({ ...prev, [b]: v })); act('setBusVolume', { bus: b, volume: v }); }}
                          aria-label={`Bus ${b} volume`}
                        />
                      </span>
                      <span className="vmx-buscard-val mono">{busVols[b]}%</span>
                      <div className="vmx-buscard-btns">
                        <button type="button" className="vmx-buscard-on" onClick={() => act('busAudioOn', { bus: b })}>ON</button>
                        <button type="button" className="vmx-buscard-off" onClick={() => act('busAudioOff', { bus: b })}>Off</button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="vmx-block-head">
                  <div>
                    <span className="pp-eyebrow">Input channels</span>
                    <h3>Per-input <em>levels</em></h3>
                  </div>
                  <span className="vmx-note">{inputs.length} channel{inputs.length === 1 ? '' : 's'}</span>
                </div>
                {inputs.length === 0 ? (
                  <EmptyState compact icon={Volume2} title="No audio channels" description="vMix did not report any inputs in its current status." />
                ) : (
                  <div className="vmx-ach-grid">
                    {inputs.map(inp => {
                      const isMuted = mutedInputs[inp.number] ?? inp.muted ?? false;
                      const isSolo = soloInputs[inp.number] ?? inp.solo ?? false;
                      const vol = volumes[inp.number] ?? inp.volume ?? 100;
                      const toggleMute = () => {
                        const next = !isMuted;
                        setMutedInputs(m => ({ ...m, [inp.number]: next }));
                        act(next ? 'mute' : 'unmute', { input: inp.number });
                      };
                      const toggleSolo = () => {
                        const next = !isSolo;
                        setSoloInputs(s => ({ ...s, [inp.number]: next }));
                        act('soloToggle', { input: inp.number });
                      };
                      return (
                        <div key={inp.number} className={`vmx-ach ${isMuted ? 'is-muted' : ''} ${isSolo ? 'is-solo' : ''}`}>
                          <div className="vmx-ach-head">
                            <span className="vmx-ach-num mono">#{inp.number}</span>
                            <span className="vmx-ach-title" title={inp.title}>{inp.title || `Input ${inp.number}`}</span>
                            <span className="vmx-ach-val mono">{vol}%</span>
                          </div>
                          <input
                            type="range" min="0" max="100" value={vol}
                            className="vmx-range"
                            style={{ '--pct': `${vol}%`, '--sl': isMuted ? '#ff5b52' : '#86e7a7' }}
                            onChange={e => { const v = parseInt(e.target.value); setVolumes(prev => ({ ...prev, [inp.number]: v })); act('setVolume', { input: inp.number, volume: v }); }}
                            aria-label={`Volume for ${inp.title || `input ${inp.number}`}`}
                          />
                          <div className="vmx-ach-btns">
                            <button
                              type="button"
                              className={`vmx-ach-btn ${isMuted ? 'is-muted' : ''}`}
                              onClick={toggleMute}
                              aria-pressed={isMuted}
                              title={isMuted ? 'Unmute input' : 'Mute input'}
                            >
                              {isMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                            </button>
                            <button
                              type="button"
                              className={`vmx-ach-btn is-solo-btn ${isSolo ? 'is-solo' : ''}`}
                              onClick={toggleSolo}
                              aria-pressed={isSolo}
                              title="Solo input"
                            >S</button>
                            <span className="vmx-ach-sep" />
                            {['M', 'A', 'B'].map(b => (
                              <button key={b} type="button" className="vmx-ach-bus" onClick={() => act('audioBusToggle', { input: inp.number, bus: b })} title={`Toggle bus ${b}`}>{b}</button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ═══ CAMERA & COLOUR ═══ */}
            {tab === 'camera' && (
              <div className="vmx-tabbody">
                <div className="vmx-subtabs" role="tablist" aria-label="Camera tools">
                  {CAMERA_SUBS.map(t => (
                    <button
                      key={t.k}
                      type="button"
                      role="tab"
                      aria-selected={cameraSub === t.k}
                      className={`vmx-subtab ${cameraSub === t.k ? 'is-active' : ''}`}
                      onClick={() => setCameraSub(t.k)}
                    >
                      <t.Icon size={13} /> {t.l}
                    </button>
                  ))}
                </div>

                {/* ── PTZ ── */}
                {cameraSub === 'ptz' && (
                  <div className="vmx-cam">
                    <CamTargetBar inputs={inputs} status={status} currentInput={ptzInput} setInput={setPtzInput} />

                    <div className="vmx-ptz-top">
                      <div className="vmx-ptz-field">
                        <span className="pp-eyebrow">Control mode</span>
                        <div className="vmx-seg">
                          <button
                            type="button"
                            className={`vmx-seg-btn ${ptzMode === 'motor' ? 'is-active' : ''}`}
                            onClick={() => setPtzMode('motor')}
                          >
                            <Move size={13} /> Motorised PTZ <em>vMix / VISCA</em>
                          </button>
                          <button
                            type="button"
                            className={`vmx-seg-btn ${ptzMode === 'virtual' ? 'is-active' : ''}`}
                            onClick={() => setPtzMode('virtual')}
                          >
                            <Crosshair size={13} /> Virtual PTZ <em>any camera</em>
                          </button>
                        </div>
                      </div>
                      <div className="vmx-ptz-field">
                        <span className="pp-eyebrow">Speed</span>
                        <div className="vmx-speed">
                          {[1, 2, 3, 4, 5].map(s => (
                            <button
                              key={s}
                              type="button"
                              className={`vmx-speed-btn ${ptzSpeed === s ? 'is-active' : ''}`}
                              onClick={() => setPtzSpeed(s)}
                            >{s}×</button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="vmx-ptz-cols">
                      <div className="vmx-card">
                        <div className="vmx-card-head">
                          <span className="pp-eyebrow">Pan / tilt</span>
                          <span className="vmx-card-note">{ptzMode === 'virtual' ? 'Click to nudge frame' : 'Hold to move, release to stop'}</span>
                        </div>
                        <div className="vmx-ptz-pad">
                          {PTZ_PAD.map((p, idx) => p ? (
                            <button
                              key={p.k}
                              type="button"
                              className="vmx-ptz-btn"
                              onMouseDown={() => ptzStart(p.motor)}
                              onMouseUp={ptzStop}
                              onClick={() => ptzClick(p.motor, p.dx, p.dy)}
                              title={p.label}
                              aria-label={p.label}
                            >
                              <p.Icon size={18} />
                            </button>
                          ) : (
                            <button
                              key="center"
                              type="button"
                              className="vmx-ptz-btn is-center"
                              onClick={ptzCenter}
                              title={ptzMode === 'virtual' ? 'Centre pan / tilt' : 'Stop movement'}
                              aria-label={ptzMode === 'virtual' ? 'Centre pan and tilt' : 'Stop movement'}
                            >
                              <Square size={14} />
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="vmx-card">
                        <div className="vmx-card-head">
                          <span className="pp-eyebrow">Zoom &amp; focus</span>
                          <span className="vmx-card-note mono">{pos.zoom}% zoom</span>
                        </div>
                        <div className="vmx-zoom-row">
                          <button
                            type="button"
                            className="vmx-zoom-btn"
                            onMouseDown={() => zoomStart('ptzZoomIn')}
                            onMouseUp={zoomStop}
                            onClick={() => zoomClick('ptzZoomIn', 1)}
                          ><ZoomIn size={15} /> Zoom in</button>
                          <button
                            type="button"
                            className="vmx-zoom-btn is-stop"
                            onClick={() => { if (ptzMode === 'motor') act('ptzZoomStop', { input: ptzInput }); }}
                          ><Square size={12} /> Stop</button>
                          <button
                            type="button"
                            className="vmx-zoom-btn"
                            onMouseDown={() => zoomStart('ptzZoomOut')}
                            onMouseUp={zoomStop}
                            onClick={() => zoomClick('ptzZoomOut', -1)}
                          ><ZoomOut size={15} /> Zoom out</button>
                        </div>
                        <span className="pp-eyebrow vmx-sub-label">Focus</span>
                        <div className="vmx-focus-row">
                          <button type="button" className="vmx-mini-btn" onClick={() => act('ptzFocusNear', { input: ptzInput })}>Near</button>
                          <button type="button" className="vmx-mini-btn is-accent" onClick={() => act('ptzFocusAuto', { input: ptzInput })}>Auto focus</button>
                          <button type="button" className="vmx-mini-btn" onClick={() => act('ptzFocusFar', { input: ptzInput })}>Far</button>
                          <button type="button" className="vmx-mini-btn" onClick={() => act('ptzFocusStop', { input: ptzInput })}>Stop</button>
                        </div>
                        <button type="button" className="vmx-home-btn" onClick={ptzHome}>
                          <RotateCcw size={14} /> Reset to home position
                        </button>
                      </div>
                    </div>

                    <div className="vmx-card">
                      <div className="vmx-card-head">
                        <span className="pp-eyebrow">Camera presets · P1 – P8</span>
                        <span className="vmx-card-note">Recall or overwrite a stored shot</span>
                      </div>
                      <div className="vmx-presets">
                        {[1, 2, 3, 4, 5, 6, 7, 8].map(n => (
                          <div key={n} className="vmx-preset">
                            <button
                              type="button"
                              className="vmx-preset-go"
                              onClick={() => act('ptzMoveToPreset', { input: ptzInput, preset: n })}
                              title={`Move to preset ${n}`}
                            >
                              <span>P{n}</span>
                              <em>Recall</em>
                            </button>
                            <button
                              type="button"
                              className="vmx-preset-save"
                              onClick={() => act('ptzSavePreset', { input: ptzInput, preset: n })}
                              title={`Save current position to preset ${n}`}
                              aria-label={`Save current position to preset ${n}`}
                            >
                              <Save size={12} /> Save
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* ── COLOUR ── */}
                {cameraSub === 'color' && (
                  <div className="vmx-cam">
                    <CamTargetBar inputs={inputs} status={status} currentInput={ccInput} setInput={setCcInput} />

                    <div className="vmx-looks-row">
                      <span className="pp-eyebrow">Looks</span>
                      <div className="vmx-looks">
                        {COLOUR_LOOKS.map(p => (
                          <button
                            key={p.l}
                            type="button"
                            className="vmx-look-chip"
                            onClick={() => {
                              const inp = ccInput || status?.activeInput || inputs[0]?.number;
                              if (!inp) return;
                              setCc(curr => ({ ...curr, ...p.cc }));
                              act('setCCSaturation', { input: inp, value: (p.cc.saturation / 100).toFixed(2) });
                              act('setCCHue', { input: inp, value: (p.cc.hue / 180).toFixed(2) });
                              act('setCCLift', { input: inp, value: (p.cc.lift / 100).toFixed(2) });
                              act('setCCGamma', { input: inp, value: (p.cc.gamma / 100).toFixed(2) });
                              act('setCCGain', { input: inp, value: (p.cc.gain / 100).toFixed(2) });
                            }}
                          >{p.l}</button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="vmx-reset-btn"
                        onClick={() => {
                          const inp = ccInput || status?.activeInput || inputs[0]?.number;
                          setCc({ saturation: 100, hue: 0, gamma: 0, gain: 0, lift: 0, contrast: 0, brightness: 0, alpha: 255 });
                          if (inp) act('resetColorCorrection', { input: inp });
                        }}
                      >
                        <RotateCcw size={12} /> Reset colour
                      </button>
                    </div>

                    <div className="vmx-sliders">
                      {COLOUR_SLIDERS.map(s => (
                        <div key={s.k} className="vmx-slider-card">
                          <div className="vmx-slider-top">
                            <span className="vmx-slider-label">{s.l}</span>
                            <span className="vmx-slider-val mono">{cc[s.k]}{s.unit}</span>
                          </div>
                          <input
                            type="range" min={s.min} max={s.max} value={cc[s.k]}
                            className="vmx-range"
                            style={{ '--sl': s.c, '--pct': `${((cc[s.k] - s.min) / (s.max - s.min)) * 100}%` }}
                            onChange={e => { const v = parseInt(e.target.value); setCc(c => ({ ...c, [s.k]: v })); s.fn(act, ccInput, v); }}
                            aria-label={s.l}
                          />
                          <div className="vmx-slider-bot">
                            <span className="mono">{s.min}{s.unit}</span>
                            <button
                              type="button"
                              className="vmx-slider-def"
                              onClick={() => { setCc(c => ({ ...c, [s.k]: s.def })); s.fn(act, ccInput, s.def); }}
                              title={`Reset to default (${s.def})`}
                            >Default</button>
                            <span className="mono">{s.max}{s.unit}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* ── POSITION ── */}
                {cameraSub === 'position' && (
                  <div className="vmx-cam">
                    <CamTargetBar inputs={inputs} status={status} currentInput={posInput} setInput={setPosInput} />

                    <div className="vmx-looks-row">
                      <span className="pp-eyebrow">Layouts</span>
                      <div className="vmx-looks">
                        {LAYOUT_PRESETS.map(p => (
                          <button
                            key={p.l}
                            type="button"
                            className="vmx-look-chip"
                            onClick={() => {
                              const inp = posInput || status?.activeInput || inputs[0]?.number;
                              if (!inp) return;
                              setPos(curr => ({ ...curr, ...p.pos }));
                              act('setPanX', { input: inp, value: (p.pos.panX / 100).toFixed(2) });
                              act('setPanY', { input: inp, value: (p.pos.panY / 100).toFixed(2) });
                              act('setZoom', { input: inp, value: (p.pos.zoom / 100).toFixed(2) });
                              act('setCropX1', { input: inp, value: (p.pos.cropX1 / 100).toFixed(2) });
                              act('setCropY1', { input: inp, value: (p.pos.cropY1 / 100).toFixed(2) });
                              act('setCropX2', { input: inp, value: (1 - p.pos.cropX2 / 100).toFixed(2) });
                              act('setCropY2', { input: inp, value: (1 - p.pos.cropY2 / 100).toFixed(2) });
                            }}
                          >{p.l}</button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="vmx-reset-btn"
                        onClick={() => {
                          const inp = posInput || status?.activeInput || inputs[0]?.number;
                          setPos({ panX: 0, panY: 0, zoom: 100, cropX1: 0, cropY1: 0, cropX2: 0, cropY2: 0 });
                          if (inp) act('resetPosition', { input: inp });
                        }}
                      >
                        <RotateCcw size={12} /> Reset all
                      </button>
                    </div>

                    <div className="vmx-sliders">
                      {POSITION_SLIDERS.map(s => (
                        <div key={s.k} className="vmx-slider-card">
                          <div className="vmx-slider-top">
                            <span className="vmx-slider-label">{s.l}</span>
                            <span className="vmx-slider-val mono">{pos[s.k]}{s.unit}</span>
                          </div>
                          <input
                            type="range" min={s.min} max={s.max} value={pos[s.k]}
                            className="vmx-range"
                            style={{ '--sl': s.c, '--pct': `${((pos[s.k] - s.min) / (s.max - s.min)) * 100}%` }}
                            onChange={e => { const v = parseInt(e.target.value); setPos(p => ({ ...p, [s.k]: v })); s.fn(act, posInput, v); }}
                            aria-label={s.l}
                          />
                          <div className="vmx-slider-bot">
                            <span className="mono">{s.min}{s.unit}</span>
                            <button
                              type="button"
                              className="vmx-slider-def"
                              onClick={() => { setPos(p => ({ ...p, [s.k]: s.def })); s.fn(act, posInput, s.def); }}
                              title={`Reset to default (${s.def})`}
                            >Default</button>
                            <span className="mono">{s.max}{s.unit}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ═══ MEDIA & OVERLAYS ═══ */}
            {tab === 'media' && (
              <div className="vmx-tabbody">
                <div className="vmx-subtabs" role="tablist" aria-label="Media tools">
                  {MEDIA_SUBS.map(t => (
                    <button
                      key={t.k}
                      type="button"
                      role="tab"
                      aria-selected={mediaSub === t.k}
                      className={`vmx-subtab ${mediaSub === t.k ? 'is-active' : ''}`}
                      onClick={() => setMediaSub(t.k)}
                    >
                      <t.Icon size={13} /> {t.l}
                    </button>
                  ))}
                </div>

                {mediaSub === 'overlays' && (
                  <div className="vmx-overlay-grid">
                    {[1, 2, 3, 4].map(n => (
                      <div key={n} className={`vmx-overlay-card ${overlayOn[n] ? 'is-on' : ''}`}>
                        <div className="vmx-overlay-head">
                          <div>
                            <span className="pp-eyebrow">Overlay {n}</span>
                            <strong>{overlayOn[n] ? 'On air' : 'Standby'}</strong>
                          </div>
                          <span className={`vmx-ov-state ${overlayOn[n] ? 'is-on' : ''}`}>{overlayOn[n] ? 'ON' : 'OFF'}</span>
                        </div>
                        <ISel
                          inputs={inputs}
                          val={overlayInputs[n]}
                          set={v => setOverlayInputs(o => ({ ...o, [n]: v }))}
                          label="Select input…"
                        />
                        <div className="vmx-overlay-btns">
                          <button
                            type="button"
                            className="vmx-btn-on"
                            disabled={!overlayInputs[n]}
                            onClick={() => { if (overlayInputs[n]) { act('overlayOn', { number: n, input: overlayInputs[n] }); setOverlayOn(o => ({ ...o, [n]: true })); } }}
                          ><Eye size={13} /> Overlay on</button>
                          <button
                            type="button"
                            className="vmx-btn-off"
                            onClick={() => { act('overlayOff', { number: n }); setOverlayOn(o => ({ ...o, [n]: false })); }}
                          ><Square size={12} /> Off</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {mediaSub === 'playback' && (
                  inputs.length === 0 ? (
                    <EmptyState compact icon={Play} title="No playable inputs" description="vMix did not report any inputs in its current status." />
                  ) : (
                    <div className="vmx-play-grid">
                      {inputs.map(inp => (
                        <div key={inp.number} className="vmx-play-card">
                          <div className="vmx-play-head">
                            <strong><span className="mono">#{inp.number}</span> {inp.title || `Input ${inp.number}`}</strong>
                            <span className="vmx-type-chip mono">{inp.type || 'input'}</span>
                          </div>
                          <div className="vmx-play-btns">
                            <button type="button" className="vmx-play-btn is-play" onClick={() => act('play', { input: inp.number })} title="Play" aria-label={`Play input ${inp.number}`}><Play size={13} /></button>
                            <button type="button" className="vmx-play-btn" onClick={() => act('pause', { input: inp.number })} title="Pause" aria-label={`Pause input ${inp.number}`}><Pause size={13} /></button>
                            <button type="button" className="vmx-play-btn" onClick={() => act('restart', { input: inp.number })} title="Restart" aria-label={`Restart input ${inp.number}`}><SkipBack size={13} /></button>
                            <button type="button" className="vmx-play-btn" onClick={() => act('loopOn', { input: inp.number })} title="Loop" aria-label={`Loop input ${inp.number}`}><Repeat size={13} /></button>
                            <button type="button" className="vmx-play-btn" onClick={() => act('fullscreen', { input: inp.number })} title="Fullscreen" aria-label={`Fullscreen input ${inp.number}`}><Maximize size={13} /></button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                )}

                {mediaSub === 'replay' && (
                  <div className="vmx-replay">
                    <div className="vmx-card">
                      <div className="vmx-card-head">
                        <span className="pp-eyebrow">Transport</span>
                        <span className="vmx-card-note">vMix Replay controller</span>
                      </div>
                      <div className="vmx-replay-main">
                        <button type="button" className="vmx-rp-btn is-play" onClick={() => act('replayPlay')}><Play size={14} /> Play</button>
                        <button type="button" className="vmx-rp-btn" onClick={() => act('replayPause')}><Pause size={13} /> Pause</button>
                        <button type="button" className="vmx-rp-btn" onClick={() => act('replayJumpToNow')}><SkipForward size={13} /> Jump to now</button>
                        <button type="button" className="vmx-rp-btn is-live" onClick={() => act('replayLive')}><Radio size={13} /> Live</button>
                        <button type="button" className="vmx-rp-btn" onClick={() => act('replayMoveLastEvent')}><Flag size={13} /> Last event</button>
                      </div>
                    </div>
                    <div className="vmx-replay-cols">
                      <div className="vmx-card">
                        <div className="vmx-card-head">
                          <span className="pp-eyebrow">Playback speed</span>
                        </div>
                        <div className="vmx-speed is-wide">
                          {[0.25, 0.5, 1, 2, 4, 8].map(s => (
                            <button key={s} type="button" className="vmx-speed-btn" onClick={() => act('replayChangeSpeed', { speed: s })}>{s}×</button>
                          ))}
                        </div>
                      </div>
                      <div className="vmx-card">
                        <div className="vmx-card-head">
                          <span className="pp-eyebrow">Clip marks</span>
                        </div>
                        <div className="vmx-replay-marks">
                          <button type="button" className="vmx-mark-btn is-in" onClick={() => act('replayMarkIn')}><span className="mono">IN</span> Mark in</button>
                          <button type="button" className="vmx-mark-btn is-out" onClick={() => act('replayMarkOut')}><span className="mono">OUT</span> Mark out</button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {mediaSub === 'titles' && (
                  <div className="vmx-card">
                    <div className="vmx-card-head">
                      <span className="pp-eyebrow">Title text</span>
                      <span className="vmx-card-note">Edits headline/description fields on a title input</span>
                    </div>
                    <div className="vmx-form-row vmx-form-row-4">
                      <ISel inputs={inputs} val={titleInput} set={setTitleInput} label="Title input…" />
                      <input
                        className="pp-input vmx-num-input mono"
                        type="number" min="0" placeholder="Index"
                        value={titleIdx}
                        onChange={e => setTitleIdx(parseInt(e.target.value) || 0)}
                        aria-label="Title field index"
                      />
                      <input
                        className="pp-input"
                        value={titleVal}
                        onChange={e => setTitleVal(e.target.value)}
                        placeholder="New text…"
                        aria-label="New title text"
                      />
                      <button type="button" className="pp-cta pp-cta-sm" onClick={() => act('setText', { input: titleInput, index: titleIdx, value: titleVal })}>Apply</button>
                    </div>
                    <div className="vmx-title-nav">
                      <button type="button" className="vmx-mini-btn" onClick={() => act('previousTitlePreset', { input: titleInput })}><ChevronLeft size={13} /> Previous preset</button>
                      <button type="button" className="vmx-mini-btn" onClick={() => act('nextTitlePreset', { input: titleInput })}>Next preset <ChevronRight size={13} /></button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ═══ OUTPUT ═══ */}
            {tab === 'output' && (
              <div className="vmx-output-grid">
                <div className="vmx-out-card">
                  <div className="vmx-out-head">
                    <span className="vmx-out-icon"><Cast size={17} /></span>
                    {status.external && <span className="vmx-ov-state is-on">ON</span>}
                  </div>
                  <div className="vmx-out-body">
                    <strong>External output</strong>
                    <span>Send program to a fullscreen or hardware output</span>
                  </div>
                  <div className="vmx-out-btns">
                    <button type="button" className="vmx-out-btn is-start" onClick={() => act('startExternal')}><Play size={12} /> Start</button>
                    <button type="button" className="vmx-out-btn is-stop" onClick={() => act('stopExternal')}><Square size={11} /> Stop</button>
                  </div>
                </div>

                <div className="vmx-out-card">
                  <div className="vmx-out-head">
                    <span className="vmx-out-icon"><Film size={17} /></span>
                    {status.multiCorder && <span className="vmx-ov-state is-on">ON</span>}
                  </div>
                  <div className="vmx-out-body">
                    <strong>MultiCorder</strong>
                    <span>Record every input to its own file</span>
                  </div>
                  <div className="vmx-out-btns">
                    <button type="button" className="vmx-out-btn is-start" onClick={() => act('startMultiCorder')}><CircleDot size={12} /> Start</button>
                    <button type="button" className="vmx-out-btn is-stop" onClick={() => act('stopMultiCorder')}><Square size={11} /> Stop</button>
                  </div>
                </div>

                {[0, 1, 2].map(n => (
                  <div key={n} className="vmx-out-card">
                    <div className="vmx-out-head">
                      <span className="vmx-out-icon"><RadioTower size={17} /></span>
                      <span className="vmx-out-tag mono">Stream {n + 1}</span>
                    </div>
                    <div className="vmx-out-body">
                      <strong>Stream output #{n + 1}</strong>
                      <span>Independent destination channel</span>
                    </div>
                    <div className="vmx-out-btns">
                      <button type="button" className="vmx-out-btn is-start" onClick={() => act('startStream', { number: n })}><Play size={12} /> Start</button>
                      <button type="button" className="vmx-out-btn is-stop" onClick={() => act('stopStream', { number: n })}><Square size={11} /> Stop</button>
                    </div>
                  </div>
                ))}

                <div className="vmx-out-card is-wide">
                  <div className="vmx-out-head">
                    <span className="vmx-out-icon"><Globe size={17} /></span>
                    <span className="vmx-out-tag mono">NDI</span>
                  </div>
                  <div className="vmx-out-body">
                    <strong>NDI source routing</strong>
                    <span>Point an input at a source on the NDI network</span>
                  </div>
                  <div className="vmx-ndi-row">
                    <ISel inputs={inputs} val={ndiInput} set={setNdiInput} label="NDI input…" />
                    <input
                      className="pp-input"
                      value={ndiSource}
                      onChange={e => setNdiSource(e.target.value)}
                      placeholder="Source name, e.g. STUDIO-PC (Camera 1)"
                      aria-label="NDI source name"
                    />
                    <button type="button" className="pp-cta pp-cta-sm" onClick={() => act('ndiSelectSource', { input: ndiInput, sourceName: ndiSource })}>Select source</button>
                  </div>
                </div>
              </div>
            )}

            {/* ═══ TOOLS ═══ */}
            {tab === 'tools' && (
              <div className="vmx-tabbody">
                <div className="vmx-subtabs" role="tablist" aria-label="Utility tools">
                  {TOOLS_SUBS.map(t => (
                    <button
                      key={t.k}
                      type="button"
                      role="tab"
                      aria-selected={toolsSub === t.k}
                      className={`vmx-subtab ${toolsSub === t.k ? 'is-active' : ''}`}
                      onClick={() => setToolsSub(t.k)}
                    >
                      <t.Icon size={13} /> {t.l}
                    </button>
                  ))}
                </div>

                {toolsSub === 'timer' && (
                  <div className="vmx-card">
                    <div className="vmx-card-head">
                      <span className="pp-eyebrow">Countdown timer</span>
                      <span className="vmx-card-note">HH:MM:SS — target a timer input in vMix</span>
                    </div>
                    <div className="vmx-form-row vmx-form-row-3">
                      <ISel inputs={inputs} val={cdInput} set={setCdInput} label="Timer input…" />
                      <input className="pp-input mono" value={cdTime} onChange={e => setCdTime(e.target.value)} placeholder="00:05:00" aria-label="Timer duration" />
                      <button type="button" className="vmx-tool-btn" onClick={() => act('setCountdown', { input: cdInput, value: cdTime })}><Timer size={13} /> Set time</button>
                    </div>
                    <div className="vmx-tool-actions">
                      <button type="button" className="vmx-tool-btn is-start" onClick={() => act('startCountdown', { input: cdInput })}><Play size={13} /> Start</button>
                      <button type="button" className="vmx-tool-btn" onClick={() => act('pauseCountdown', { input: cdInput })}><Pause size={13} /> Pause</button>
                      <button type="button" className="vmx-tool-btn is-stop" onClick={() => act('stopCountdown', { input: cdInput })}><Square size={12} /> Stop</button>
                    </div>
                  </div>
                )}

                {toolsSub === 'browser' && (
                  <div className="vmx-card">
                    <div className="vmx-card-head">
                      <span className="pp-eyebrow">Web browser input</span>
                      <span className="vmx-card-note">Navigate a vMix web input</span>
                    </div>
                    <div className="vmx-form-row vmx-form-row-3">
                      <ISel inputs={inputs} val={brInput} set={setBrInput} label="Browser input…" />
                      <input className="pp-input" value={brUrl} onChange={e => setBrUrl(e.target.value)} placeholder="https://…" aria-label="URL to load" />
                      <button type="button" className="vmx-tool-btn is-primary" onClick={() => act('browserNavigate', { input: brInput, url: brUrl })}><Globe size={13} /> Go</button>
                    </div>
                    <div className="vmx-tool-actions">
                      <button type="button" className="vmx-tool-btn" onClick={() => act('browserBack', { input: brInput })}><ArrowLeft size={13} /> Back</button>
                      <button type="button" className="vmx-tool-btn" onClick={() => act('browserForward', { input: brInput })}>Forward <ArrowRight size={13} /></button>
                      <button type="button" className="vmx-tool-btn" onClick={() => act('browserReload', { input: brInput })}><RefreshCw size={13} /> Reload</button>
                    </div>
                  </div>
                )}

                {toolsSub === 'layers' && (
                  <div className="vmx-card">
                    <div className="vmx-card-head">
                      <span className="pp-eyebrow">Layer assignment</span>
                      <span className="vmx-card-note">Place a source input onto a layer of another input</span>
                    </div>
                    <div className="vmx-form-row vmx-form-row-4">
                      <ISel inputs={inputs} val={layerInput} set={setLayerInput} label="Target input…" />
                      <input
                        className="pp-input vmx-num-input mono" type="number" min="1" max="10"
                        value={layerNum}
                        onChange={e => setLayerNum(parseInt(e.target.value) || 1)}
                        aria-label="Layer number"
                      />
                      <input
                        className="pp-input"
                        value={layerSrc}
                        onChange={e => setLayerSrc(e.target.value)}
                        placeholder="Source input #"
                        aria-label="Source input number"
                      />
                      <button type="button" className="vmx-tool-btn is-primary" onClick={() => act('setLayer', { input: layerInput, layer: layerNum, source: layerSrc })}><Layers size={13} /> Set layer</button>
                    </div>
                    <div className="vmx-tool-actions">
                      <button type="button" className="vmx-tool-btn is-stop" onClick={() => act('layerOff', { input: layerInput, layer: layerNum })}><Square size={12} /> Layer off</button>
                    </div>
                  </div>
                )}

                {toolsSub === 'scripts' && (
                  <div className="vmx-split">
                    <div className="vmx-card">
                      <div className="vmx-card-head">
                        <span className="pp-eyebrow">Scripts</span>
                        <span className="vmx-card-note">Run or stop a vMix script</span>
                      </div>
                      <div className="vmx-form-row">
                        <input className="pp-input" value={scriptName} onChange={e => setScriptName(e.target.value)} placeholder="Script name" aria-label="Script name" />
                      </div>
                      <div className="vmx-tool-actions">
                        <button type="button" className="vmx-tool-btn is-start" onClick={() => act('scriptStart', { name: scriptName })}><Play size={13} /> Start</button>
                        <button type="button" className="vmx-tool-btn is-stop" onClick={() => act('scriptStop', { name: scriptName })}><Square size={12} /> Stop</button>
                        <button type="button" className="vmx-tool-btn" onClick={() => act('scriptStopAll')}>Stop all scripts</button>
                      </div>
                    </div>
                    <div className="vmx-card">
                      <div className="vmx-card-head">
                        <span className="pp-eyebrow">Dynamic value</span>
                        <span className="vmx-card-note">Update one of four dynamic values</span>
                      </div>
                      <div className="vmx-form-row vmx-form-row-3">
                        <select
                          className="pp-select vmx-select"
                          value={dynNum}
                          onChange={e => setDynNum(parseInt(e.target.value))}
                          aria-label="Dynamic value slot"
                        >
                          {[1, 2, 3, 4].map(n => <option key={n} value={n}>Value {n}</option>)}
                        </select>
                        <input className="pp-input" value={dynVal} onChange={e => setDynVal(e.target.value)} placeholder="Value" aria-label="Dynamic value" />
                        <button type="button" className="vmx-tool-btn is-primary" onClick={() => act('setDynamicValue', { number: dynNum, value: dynVal })}>Set value</button>
                      </div>
                    </div>
                  </div>
                )}

                {toolsSub === 'raw' && (
                  <div className="vmx-card">
                    <div className="vmx-card-head">
                      <span className="pp-eyebrow">Raw vMix API function</span>
                      <span className="vmx-card-note">Advanced — sent straight to the vMix HTTP API</span>
                    </div>
                    <div className="vmx-form-row vmx-form-row-3">
                      <input className="pp-input mono" value={rawFunc} onChange={e => setRawFunc(e.target.value)} placeholder="FunctionName" aria-label="vMix function name" />
                      <input className="pp-input mono" value={rawParams} onChange={e => setRawParams(e.target.value)} placeholder='{"Input":"1","Value":"50"}' aria-label="Function parameters JSON" />
                      <button type="button" className="vmx-tool-btn is-primary" onClick={runRaw}><Terminal size={13} /> Execute</button>
                    </div>
                    <p className="vmx-card-hint">Function names are case-sensitive, for example <code>SetVolume</code> with <code>{'{"Input":"1","Value":"80"}'}</code>.</p>
                  </div>
                )}

                {toolsSub === 'log' && (
                  <div className="vmx-card">
                    <div className="vmx-card-head">
                      <span className="pp-eyebrow">Recent vMix activity</span>
                      <button type="button" className="vmx-mini-btn" onClick={loadLogs}><RefreshCw size={12} /> Refresh</button>
                    </div>
                    {logs.length === 0 ? (
                      <EmptyState compact icon={ClipboardList} title="No vMix actions yet" description="Commands sent from this surface and connection tests will appear here." />
                    ) : (
                      <ul className="vmx-log">
                        {logs.map((l, i) => (
                          <li key={i}>
                            <span className="vmx-log-time mono">{fmtTime(l.created_at)}</span>
                            <span className="vmx-log-tag mono">vmix</span>
                            <span className="vmx-log-msg">{l.message}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        </>
      )}

      {/* ═══ ADD CONNECTION MODAL ═══ */}
      <Modal
        open={showAdd}
        onClose={() => setShowAdd(false)}
        eyebrow="Connections"
        title="Add vMix connection"
        footer={
          <>
            <button type="button" className="pp-cta-ghost" onClick={() => setShowAdd(false)}>Cancel</button>
            <button type="button" className="pp-cta pp-cta-sm" onClick={addConn} disabled={!form.name?.trim() || !form.host?.trim()}>
              <Plus size={14} /> Add connection
            </button>
          </>
        }
      >
        <div className="vmx-form">
          <div className="pp-field">
            <label htmlFor="vmx-name">Name</label>
            <input id="vmx-name" className="pp-input" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="vMix Studio A" />
          </div>
          <div className="vmx-form-row">
            <div className="pp-field">
              <label htmlFor="vmx-host">Host</label>
              <input id="vmx-host" className="pp-input mono" value={form.host} onChange={e => setForm({ ...form, host: e.target.value })} placeholder="127.0.0.1" />
            </div>
            <div className="pp-field">
              <label htmlFor="vmx-port">Port</label>
              <input id="vmx-port" className="pp-input mono" type="number" value={form.port} onChange={e => setForm({ ...form, port: parseInt(e.target.value) || '' })} placeholder="8088" />
            </div>
          </div>
          <p className="vmx-form-hint">vMix serves its Web Controller on port 8088 by default. Pixel Perfect polls this host every 3 seconds once saved.</p>
        </div>
      </Modal>
    </div>
  );
}
