import { useState, useEffect, useRef } from 'react';
import {
  SlidersHorizontal, Save, X, Volume2, VolumeX, AudioLines, SlidersVertical,
  CircleGauge, GitBranch, Power,
} from 'lucide-react';
import { PageHeader, StatusBadge } from '../components/ui/kit';
import Modal from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

/* ═══════════════════════════════════════════════════════════
   AUDIO MIXER — Professional Broadcast Audio Console
   ═══════════════════════════════════════════════════════════ */

const DEFAULT_CHANNELS = [
  { id: 1, name: 'CAM 1', type: 'camera', level: 75, pan: 0, muted: false, solo: false, afv: false, eq: { low: 0, mid: 0, high: 0 }, compressor: { threshold: -20, ratio: 4, attack: 10, release: 100, enabled: false }, bus: ['pgm'] },
  { id: 2, name: 'CAM 2', type: 'camera', level: 75, pan: 0, muted: false, solo: false, afv: false, eq: { low: 0, mid: 0, high: 0 }, compressor: { threshold: -20, ratio: 4, attack: 10, release: 100, enabled: false }, bus: ['pgm'] },
  { id: 3, name: 'CAM 3', type: 'camera', level: 75, pan: 0, muted: false, solo: false, afv: true, eq: { low: 0, mid: 0, high: 0 }, compressor: { threshold: -20, ratio: 4, attack: 10, release: 100, enabled: false }, bus: ['pgm'] },
  { id: 4, name: 'CAM 4', type: 'camera', level: 75, pan: 0, muted: false, solo: false, afv: true, eq: { low: 0, mid: 0, high: 0 }, compressor: { threshold: -20, ratio: 4, attack: 10, release: 100, enabled: false }, bus: ['pgm'] },
  { id: 5, name: 'MIC 1', type: 'mic', level: 80, pan: 0, muted: false, solo: false, afv: false, eq: { low: 2, mid: 0, high: 1 }, compressor: { threshold: -15, ratio: 3, attack: 5, release: 80, enabled: true }, bus: ['pgm', 'mon'] },
  { id: 6, name: 'MIC 2', type: 'mic', level: 80, pan: 0, muted: false, solo: false, afv: false, eq: { low: 2, mid: 0, high: 1 }, compressor: { threshold: -15, ratio: 3, attack: 5, release: 80, enabled: true }, bus: ['pgm', 'mon'] },
  { id: 7, name: 'MUSIC', type: 'aux', level: 40, pan: 0, muted: false, solo: false, afv: false, eq: { low: 0, mid: 0, high: 0 }, compressor: { threshold: -20, ratio: 2, attack: 20, release: 200, enabled: false }, bus: ['pgm'] },
  { id: 8, name: 'SFX', type: 'aux', level: 60, pan: 0, muted: true, solo: false, afv: false, eq: { low: 0, mid: 0, high: 0 }, compressor: { threshold: -20, ratio: 2, attack: 20, release: 200, enabled: false }, bus: ['pgm'] },
];

const BUSES = ['pgm', 'pvw', 'mon', 'aux1', 'aux2'];

const TYPE_COLORS = {
  camera: '#6cb8ff',
  mic: '#ff7a72',
  aux: '#d3ff4f',
};

const TYPE_ICON = {
  camera: CameraIcon,
  mic: MicIcon,
  aux: MusicIcon,
};

function CameraIcon(props) { return <svg width={props.size || 11} height={props.size || 11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z" /><circle cx="12" cy="13" r="3" /></svg>; }
function MicIcon(props) { return <svg width={props.size || 11} height={props.size || 11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><line x1="12" x2="12" y1="19" y2="22" /></svg>; }
function MusicIcon(props) { return <svg width={props.size || 11} height={props.size || 11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>; }

export default function AudioMixer() {
  const toast = useToast();
  const [channels, setChannels] = useState(DEFAULT_CHANNELS);
  const [masterLevel, setMasterLevel] = useState(85);
  const [masterMuted, setMasterMuted] = useState(false);
  const [selectedCh, setSelectedCh] = useState(null);
  const [vuLevels, setVuLevels] = useState({});
  const [masterVu, setMasterVu] = useState({ left: 0, right: 0 });
  const [presetName, setPresetName] = useState('');
  const [presets, setPresets] = useState([]);
  const [showEq, setShowEq] = useState(false);
  const [presetModal, setPresetModal] = useState(false);
  const [presetDraft, setPresetDraft] = useState('');
  const animRef = useRef(null);

  // Simulate VU meter levels
  useEffect(() => {
    const animate = () => {
      setVuLevels(prev => {
        const next = {};
        channels.forEach(ch => {
          const base = ch.muted ? 0 : (ch.level / 100) * 0.8;
          const jitter = Math.random() * 0.2;
          const prevVal = prev[ch.id] || 0;
          next[ch.id] = prevVal * 0.7 + (base + jitter) * 0.3;
        });
        return next;
      });
      setMasterVu(prev => {
        const base = masterMuted ? 0 : (masterLevel / 100) * 0.85;
        const jitter = Math.random() * 0.15;
        return {
          left: prev.left * 0.7 + (base + jitter) * 0.3,
          right: prev.right * 0.7 + (base + jitter * 0.8) * 0.3,
        };
      });
      animRef.current = requestAnimationFrame(animate);
    };
    animRef.current = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animRef.current);
  }, [channels, masterLevel, masterMuted]);

  const updateChannel = (id, updates) => {
    setChannels(prev => prev.map(ch => ch.id === id ? { ...ch, ...updates } : ch));
  };

  const toggleBus = (chId, bus) => {
    setChannels(prev => prev.map(ch => {
      if (ch.id !== chId) return ch;
      const buses = ch.bus.includes(bus) ? ch.bus.filter(b => b !== bus) : [...ch.bus, bus];
      return { ...ch, bus: buses };
    }));
  };

  const savePreset = () => {
    const name = presetDraft.trim();
    if (!name) return;
    setPresets(prev => [...prev, { name, channels: [...channels] }]);
    setPresetName(name);
    setPresetDraft('');
    setPresetModal(false);
    toast.success(`Preset “${name}” saved to this session.`, { title: 'Console preset saved' });
  };

  const renderVuMeter = (level, chColor = '#4ade80') => {
    const percent = Math.min(level * 100, 100);
    return (
      <div className="amx-vu" aria-hidden="true">
        <div className="amx-vu-fill" style={{ height: `${percent}%`, '--ch': chColor }} />
        <div className="amx-vu-marks">
          <span style={{ bottom: '85%' }}>-6</span>
          <span style={{ bottom: '68%' }}>-12</span>
          <span style={{ bottom: '46%' }}>-24</span>
          <span style={{ bottom: '22%' }}>-40</span>
        </div>
      </div>
    );
  };

  const renderEqCurve = (eq, big = false) => {
    const mid = 30;
    const lowY = mid - eq.low * 1.7;
    const midY = mid - eq.mid * 1.7;
    const highY = mid - eq.high * 1.7;
    return (
      <svg viewBox="0 0 60 60" className={big ? 'amx-eq-svg is-big' : 'amx-eq-svg'} aria-hidden="true">
        <line x1="0" y1="30" x2="60" y2="30" stroke="rgba(255,255,255,.12)" strokeWidth="0.5" strokeDasharray="2 2" />
        <path d={`M0,${lowY} Q15,${lowY} 20,${midY} Q30,${midY} 40,${highY} Q50,${highY} 60,${highY}`}
          fill="none" stroke="#d3ff4f" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="10" cy={lowY} r="1.8" fill="#ff7a72" />
        <circle cx="30" cy={midY} r="1.8" fill="#ffca7d" />
        <circle cx="50" cy={highY} r="1.8" fill="#86e7a7" />
      </svg>
    );
  };

  const sel = selectedCh ? channels.find(c => c.id === selectedCh) : null;
  const activeCount = channels.filter(c => !c.muted).length;

  return (
    <div className="amx-page">
      <PageHeader
        icon={SlidersHorizontal}
        title="Audio"
        accent="mixer"
        description="A broadcast-grade console for cameras, microphones and playback — balance levels, shape tone and route buses."
        meta={
          <>
            <StatusBadge tone="on">Console live</StatusBadge>
            <StatusBadge tone="neutral" dot={false}>{activeCount} of {channels.length} channels open</StatusBadge>
            <StatusBadge tone={masterMuted ? 'warn' : 'accent'} dot={false}>{masterMuted ? 'Program muted' : `Master ${masterLevel}%`}</StatusBadge>
          </>
        }
        actions={
          <>
            <div className="amx-preset-select">
              <AudioLines size={14} />
              <select
                className="amx-select"
                value={presetName}
                aria-label="Load preset"
                onChange={e => {
                  setPresetName(e.target.value);
                  const preset = presets.find(p => p.name === e.target.value);
                  if (preset) {
                    setChannels(preset.channels);
                    toast.info(`Loaded “${preset.name}”.`, { title: 'Preset applied' });
                  }
                }}
              >
                <option value="">Load preset…</option>
                {presets.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
              </select>
            </div>
            <button type="button" className="pp-cta pp-cta-sm" onClick={() => setPresetModal(true)}>
              <Save size={14} /> Save preset
            </button>
          </>
        }
      />

      <section className="amx-console pp-panel" aria-label="Mixer console">
        <div className="amx-console-head">
          <span className="amx-console-title">Channel strips</span>
          <span className="amx-console-hint">Scroll sideways for all channels · click a strip for EQ, compressor &amp; routing</span>
        </div>
        <div className="amx-strips">
          {channels.map(ch => {
            const color = TYPE_COLORS[ch.type] || '#64748b';
            const vu = vuLevels[ch.id] || 0;
            const TypeIcon = TYPE_ICON[ch.type] || AudioLines;
            return (
              <div
                key={ch.id}
                className={`amx-strip ${selectedCh === ch.id ? 'is-selected' : ''} ${ch.muted ? 'is-muted' : ''}`}
                style={{ '--ch': color }}
                onClick={() => setSelectedCh(ch.id)}
              >
                <div className="amx-strip-label">
                  <span className="amx-strip-name">{ch.name}</span>
                  <span className="amx-strip-type"><TypeIcon size={10} /> {ch.type}</span>
                </div>

                <div className="amx-eq-mini">{renderEqCurve(ch.eq)}</div>

                <div className="amx-fader-area">
                  {renderVuMeter(vu, color)}
                  <div className="amx-fader-wrap">
                    <input
                      type="range"
                      orient="vertical"
                      min="0"
                      max="100"
                      value={ch.level}
                      className="amx-fader"
                      aria-label={`${ch.name} level`}
                      onChange={e => updateChannel(ch.id, { level: parseInt(e.target.value) })}
                    />
                  </div>
                </div>

                <div className="amx-level-readout">{ch.level}</div>

                <div className="amx-pan">
                  <span>L</span>
                  <input
                    type="range"
                    min="-100"
                    max="100"
                    value={ch.pan}
                    className="amx-pan-input"
                    aria-label={`${ch.name} pan`}
                    onChange={e => updateChannel(ch.id, { pan: parseInt(e.target.value) })}
                  />
                  <span>R</span>
                </div>

                <div className="amx-btn-row">
                  <button
                    type="button"
                    className={`amx-ch-btn ${ch.muted ? 'is-mute' : ''}`}
                    title="Mute"
                    onClick={(e) => { e.stopPropagation(); updateChannel(ch.id, { muted: !ch.muted }); }}
                  >M</button>
                  <button
                    type="button"
                    className={`amx-ch-btn ${ch.solo ? 'is-solo' : ''}`}
                    title="Solo"
                    onClick={(e) => { e.stopPropagation(); updateChannel(ch.id, { solo: !ch.solo }); }}
                  >S</button>
                  <button
                    type="button"
                    className={`amx-ch-btn ${ch.afv ? 'is-afv' : ''}`}
                    title="Audio follows video"
                    onClick={(e) => { e.stopPropagation(); updateChannel(ch.id, { afv: !ch.afv }); }}
                  >AFV</button>
                </div>
              </div>
            );
          })}

          {/* Master Strip */}
          <div className={`amx-strip is-master ${masterMuted ? 'is-muted' : ''}`} style={{ '--ch': '#ffca7d' }}>
            <div className="amx-strip-label">
              <span className="amx-strip-name">MASTER</span>
              <span className="amx-strip-type"><CircleGauge size={10} /> PGM</span>
            </div>

            <div className="amx-master-lr"><span>L</span><span>R</span></div>

            <div className="amx-fader-area">
              {renderVuMeter(masterVu.left, '#86e7a7')}
              {renderVuMeter(masterVu.right, '#86e7a7')}
              <div className="amx-fader-wrap">
                <input
                  type="range"
                  orient="vertical"
                  min="0"
                  max="100"
                  value={masterLevel}
                  className="amx-fader"
                  aria-label="Master level"
                  onChange={e => setMasterLevel(parseInt(e.target.value))}
                />
              </div>
            </div>

            <div className="amx-level-readout">{masterLevel}</div>

            <div className="amx-btn-row">
              <button
                type="button"
                className={`amx-ch-btn amx-master-mute ${masterMuted ? 'is-mute' : ''}`}
                title={masterMuted ? 'Unmute master' : 'Mute master'}
                onClick={() => setMasterMuted(!masterMuted)}
              >
                {masterMuted ? <><VolumeX size={12} /> MUTED</> : <><Volume2 size={12} /> ON AIR</>}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Channel Detail Panel */}
      {sel && (
        <section className="amx-detail pp-panel" style={{ '--ch': TYPE_COLORS[sel.type] || '#64748b' }}>
          <div className="amx-detail-head">
            <div className="amx-detail-title">
              <span className="amx-detail-icon"><SlidersHorizontal size={16} /></span>
              <div>
                <span className="pp-eyebrow">Channel strip · {sel.type}</span>
                <h2>{sel.name} <em>detail</em></h2>
              </div>
            </div>
            <button type="button" className="pp-icon-btn" onClick={() => setSelectedCh(null)} aria-label="Close channel detail"><X size={16} /></button>
          </div>

          <div className="amx-detail-grid">
            {/* EQ Section */}
            <div className="amx-detail-section">
              <div className="amx-section-title"><SlidersVertical size={14} /> Equalizer <span>3-band</span></div>
              <div className="amx-detail-curve">{renderEqCurve(sel.eq, true)}</div>
              <div className="amx-eq-controls">
                {['low', 'mid', 'high'].map(band => (
                  <div key={band} className="amx-eq-band">
                    <label style={{ color: band === 'low' ? '#ff9d97' : band === 'mid' ? '#ffca7d' : '#86e7a7' }}>{band}</label>
                    <input
                      type="range"
                      min="-12"
                      max="12"
                      value={sel.eq[band]}
                      className="amx-range"
                      onChange={e => updateChannel(sel.id, { eq: { ...sel.eq, [band]: parseInt(e.target.value) } })}
                    />
                    <span>{sel.eq[band] > 0 ? '+' : ''}{sel.eq[band]} dB</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Compressor */}
            <div className="amx-detail-section">
              <div className="amx-section-title">
                <span className="amx-section-title-main"><CircleGauge size={14} /> Compressor</span>
                <button
                  type="button"
                  className={`amx-power-btn ${sel.compressor.enabled ? 'is-on' : ''}`}
                  onClick={() => updateChannel(sel.id, { compressor: { ...sel.compressor, enabled: !sel.compressor.enabled } })}
                >
                  <Power size={11} /> {sel.compressor.enabled ? 'ON' : 'OFF'}
                </button>
              </div>
              <div className="amx-comp-controls">
                {[
                  { key: 'threshold', label: 'Threshold', min: -60, max: 0, unit: 'dB' },
                  { key: 'ratio', label: 'Ratio', min: 1, max: 20, unit: ':1' },
                  { key: 'attack', label: 'Attack', min: 1, max: 100, unit: 'ms' },
                  { key: 'release', label: 'Release', min: 10, max: 500, unit: 'ms' },
                ].map(p => (
                  <div key={p.key} className="amx-comp-param">
                    <div className="amx-comp-head"><label>{p.label}</label><span>{sel.compressor[p.key]}{p.unit}</span></div>
                    <input
                      type="range"
                      min={p.min}
                      max={p.max}
                      value={sel.compressor[p.key]}
                      className="amx-range"
                      onChange={e => updateChannel(sel.id, { compressor: { ...sel.compressor, [p.key]: parseInt(e.target.value) } })}
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Bus Routing */}
            <div className="amx-detail-section">
              <div className="amx-section-title"><GitBranch size={14} /> Bus routing</div>
              <p className="amx-bus-note">Send this channel to any mix bus. Lit buses receive signal.</p>
              <div className="amx-bus-grid">
                {BUSES.map(bus => (
                  <button
                    type="button"
                    key={bus}
                    className={`amx-bus-btn ${sel.bus.includes(bus) ? 'is-on' : ''}`}
                    onClick={() => toggleBus(sel.id, bus)}
                  >
                    {bus.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      <Modal
        open={presetModal}
        onClose={() => setPresetModal(false)}
        eyebrow="Audio console"
        title="Save console preset"
        size="sm"
        footer={
          <>
            <button type="button" className="pp-cta-ghost" onClick={() => setPresetModal(false)}>Cancel</button>
            <button type="button" className="pp-cta pp-cta-sm" onClick={savePreset} disabled={!presetDraft.trim()}><Save size={14} /> Save preset</button>
          </>
        }
      >
        <p className="amx-modal-note">Snapshots every channel level, pan, mute, solo, AFV, EQ, compressor and bus assignment into a named preset for this session.</p>
        <div className="pp-field amx-modal-field">
          <label htmlFor="amx-preset-name">Preset name</label>
          <input
            id="amx-preset-name"
            className="pp-input"
            value={presetDraft}
            onChange={e => setPresetDraft(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && savePreset()}
            placeholder="e.g. Sunday Satsang — Main Hall"
            autoFocus
          />
        </div>
      </Modal>
    </div>
  );
}
