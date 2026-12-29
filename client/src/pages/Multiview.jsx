import { useEffect, useMemo, useState } from 'react';
import {
  LayoutGrid, Maximize2, Minimize2, Clock, Volume2, VolumeX, Camera,
  Scan, Pencil, MonitorDot, Radio, Eye,
} from 'lucide-react';
import { devicesApi } from '../api/client';
import { PageHeader, StatusBadge } from '../components/ui/kit';
import { SectionLabel } from '../components/ui/kit';

/* ═══════════════════════════════════════════════════════════
   MULTIVIEW MONITOR — Customizable Multi-Source Wall
   ═══════════════════════════════════════════════════════════ */

const LAYOUTS = [
  { id: '2x2', label: '2×2', cols: 2, rows: 2 },
  { id: '3x3', label: '3×3', cols: 3, rows: 3 },
  { id: '4x4', label: '4×4', cols: 4, rows: 4 },
  { id: '1+5', label: '1+5', cols: 3, rows: 3, custom: true },
  { id: '2+4', label: '2+4', cols: 2, rows: 4, custom: true, sourceCols: 2, sourceRows: 3 },
];

const SAFE_AREAS = [
  { id: 'none', label: 'Guides off' },
  { id: 'title', label: 'Title safe · 90%' },
  { id: 'action', label: 'Action safe · 93%' },
  { id: 'both', label: 'Title + action' },
];

function LayoutGlyph({ layout }) {
  if (layout.id === '1+5') {
    return (
      <span className="mvx-glyph mvx-glyph-1-5" aria-hidden="true">
        <i /><i /><i /><i /><i /><i />
      </span>
    );
  }
  if (layout.id === '2+4') {
    return (
      <span className="mvx-glyph mvx-glyph-2-4" aria-hidden="true">
        <i /><i /><i /><i /><i /><i />
      </span>
    );
  }
  return (
    <span className={`mvx-glyph mvx-glyph-${layout.cols}`} aria-hidden="true">
      {Array.from({ length: layout.cols * layout.rows }, (_, i) => <i key={i} />)}
    </span>
  );
}

export default function Multiview() {
  const [devices, setDevices] = useState([]);
  const [layout, setLayout] = useState(LAYOUTS[1]); // 3x3 default
  const [sources, setSources] = useState([]);
  const [labels, setLabels] = useState({});
  const [tallies, setTallies] = useState({});
  const [safeArea, setSafeArea] = useState('none');
  const [showClock, setShowClock] = useState(true);
  const [showAudio, setShowAudio] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [clock, setClock] = useState('');
  const [editingLabel, setEditingLabel] = useState(null);

  useEffect(() => {
    let cancelled = false;
    devicesApi.list().then(res => {
      if (cancelled) return;
      const devs = res.devices || [];
      setDevices(devs);
      // Auto-fill sources
      const totalSlots = layout.cols * layout.rows;
      const srcs = [];
      for (let i = 0; i < totalSlots; i++) {
        srcs.push(devs[i]
          ? { id: devs[i].id, name: devs[i].name || `CAM ${i + 1}`, type: 'camera', deviceId: devs[i].id }
          : { id: `empty-${i}`, name: `Source ${i + 1}`, type: 'empty' });
      }
      setSources(srcs);
    }).catch(() => {
      if (cancelled) return;
      const totalSlots = layout.cols * layout.rows;
      setSources(Array.from({ length: totalSlots }, (_, i) => ({ id: `src-${i}`, name: `CAM ${i + 1}`, type: 'camera' })));
    });
    return () => { cancelled = true; };
  }, [layout]);

  useEffect(() => {
    const tick = () => setClock(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onFsChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Simulate tally
  useEffect(() => {
    if (sources.length > 0) {
      const t = {};
      if (sources[0]) t[sources[0].id] = 'program';
      if (sources[1]) t[sources[1].id] = 'preview';
      setTallies(t);
    }
  }, [sources]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setFullscreen(true);
      } else {
        await document.exitFullscreen();
        setFullscreen(false);
      }
    } catch (_) { /* fullscreen unavailable in this context */ }
  };

  const getSourceLabel = (src, idx) => labels[src.id] || src.name || `Source ${idx + 1}`;

  const visibleCount = layout.id === '1+5' ? 6 : layout.id === '2+4' ? 6 : layout.cols * layout.rows;
  const visibleSources = sources.slice(0, visibleCount);
  const pgmCount = Object.values(tallies).filter(t => t === 'program').length;
  const pvwCount = Object.values(tallies).filter(t => t === 'preview').length;
  const activeDevices = useMemo(() => devices.filter(d => d.status === 'online' || d.online).length, [devices]);

  return (
    <div className="mvx-page">
      <PageHeader
        icon={LayoutGrid}
        title="Multiview"
        accent="wall"
        description="Shape the monitor wall for the gallery — choose a layout, guide overlays and source labels, then take the room fullscreen."
        meta={(
          <>
            <StatusBadge tone="accent" dot={false}>{layout.label} layout</StatusBadge>
            <StatusBadge tone={devices.length ? 'on' : 'neutral'}>
              {devices.length ? `${devices.length} devices · ${activeDevices} online` : `${visibleSources.length} virtual sources`}
            </StatusBadge>
            <StatusBadge tone="neutral">Double-click a label to rename</StatusBadge>
          </>
        )}
        actions={(
          <button type="button" className="pp-cta-ghost mvx-full-btn" onClick={toggleFullscreen}>
            {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            {fullscreen ? 'Exit fullscreen' : 'Fullscreen wall'}
          </button>
        )}
      />

      <section className="pp-panel mvx-deck" aria-label="Multiview controls">
        <div className="mvx-deck-group">
          <SectionLabel>Layout</SectionLabel>
          <div className="mvx-layouts" role="group" aria-label="Wall layout">
            {LAYOUTS.map(l => (
              <button
                key={l.id}
                type="button"
                className={`mvx-layout ${layout.id === l.id ? 'active' : ''}`}
                aria-pressed={layout.id === l.id}
                onClick={() => setLayout(l)}
              >
                <LayoutGlyph layout={l} />
                <span>{l.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mvx-deck-divider" aria-hidden="true" />

        <div className="mvx-deck-group">
          <SectionLabel>Overlays</SectionLabel>
          <div className="mvx-overlays">
            <button
              type="button"
              className={`mvx-chip ${showClock ? 'is-on' : ''}`}
              aria-pressed={showClock}
              onClick={() => setShowClock(v => !v)}
            >
              <Clock size={14} />
              <span>Clock</span>
              <i className="mvx-chip-dot" />
            </button>
            <button
              type="button"
              className={`mvx-chip ${showAudio ? 'is-on' : ''}`}
              aria-pressed={showAudio}
              onClick={() => setShowAudio(v => !v)}
            >
              {showAudio ? <Volume2 size={14} /> : <VolumeX size={14} />}
              <span>Audio meters</span>
              <i className="mvx-chip-dot" />
            </button>
            <label className="mvx-select-wrap">
              <Scan size={14} />
              <span className="mvx-select-label">Safe area</span>
              <select
                className="mvx-select"
                value={safeArea}
                onChange={e => setSafeArea(e.target.value)}
                aria-label="Safe area guides"
              >
                {SAFE_AREAS.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </label>
          </div>
        </div>
      </section>

      <section className={`pp-panel mvx-stage ${fullscreen ? 'is-fullscreen' : ''}`} aria-label="Multiview wall">
        <div className="mvx-stage-bar">
          <div className="mvx-stage-title">
            <span className="mvx-stage-icon"><MonitorDot size={15} /></span>
            <div>
              <strong>Monitor wall</strong>
              <span>{layout.label} · {visibleSources.length} windows</span>
            </div>
          </div>
          <div className="mvx-stage-tallies">
            <span className="mvx-tally-count pgm"><i />{pgmCount} PGM</span>
            <span className="mvx-tally-count pvw"><i />{pvwCount} PVW</span>
            {showClock && <span className="mvx-clock"><Clock size={13} />{clock}</span>}
          </div>
        </div>

        <div className="mvx-wall-wrap">
          <div
            className={`mvx-wall mvx-wall-${layout.id.replace('+', '-')}`}
            style={{
              gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${layout.rows}, minmax(0, 1fr))`,
            }}
          >
            {visibleSources.map((src, idx) => {
              const tally = tallies[src.id];
              const tallyClass = tally === 'program' ? 'tally-pgm' : tally === 'preview' ? 'tally-pvw' : '';
              const audioA = 42 + ((idx * 17 + 9) % 34);
              const audioB = 36 + ((idx * 23 + 4) % 38);
              return (
                <div key={src.id} className={`mvx-cell ${tallyClass}`}>
                  <div className="mvx-cell-video">
                    <span className="mvx-cell-index">{String(idx + 1).padStart(2, '0')}</span>
                    <span className="mvx-cell-cam">
                      {src.type === 'empty' ? <Radio size={26} strokeWidth={1.4} /> : <Camera size={26} strokeWidth={1.4} />}
                    </span>
                    <span className="mvx-cell-scan" aria-hidden="true" />
                    {(safeArea === 'title' || safeArea === 'both') && <span className="mvx-guide mvx-guide-title" />}
                    {(safeArea === 'action' || safeArea === 'both') && <span className="mvx-guide mvx-guide-action" />}
                    {tally && (
                      <span className={`mvx-tally-badge ${tally === 'program' ? 'pgm' : 'pvw'}`}>
                        {tally === 'program' ? 'PGM' : 'PVW'}
                      </span>
                    )}
                    {showAudio && (
                      <div className="mvx-audio" aria-hidden="true">
                        <div className="mvx-audio-bar"><i style={{ height: `${audioA}%` }} /></div>
                        <div className="mvx-audio-bar"><i style={{ height: `${audioB}%` }} /></div>
                      </div>
                    )}
                  </div>

                  <div className={`mvx-umd ${tallyClass}`}>
                    {editingLabel === src.id ? (
                      <input
                        type="text"
                        className="mvx-umd-input"
                        autoFocus
                        value={labels[src.id] ?? src.name}
                        onChange={e => setLabels(prev => ({ ...prev, [src.id]: e.target.value }))}
                        onBlur={() => setEditingLabel(null)}
                        onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') setEditingLabel(null); }}
                        aria-label="Source label"
                      />
                    ) : (
                      <button
                        type="button"
                        className="mvx-umd-text"
                        onDoubleClick={() => setEditingLabel(src.id)}
                        title="Double-click to rename"
                      >
                        <span>{getSourceLabel(src, idx)}</span>
                        <Pencil size={10} className="mvx-umd-pen" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="mvx-stage-foot">
          <span><Eye size={13} /> Simulated tally preview — PGM drives program, PVW drives preview.</span>
          <span className="mono">{layout.label} · {safeArea === 'none' ? 'no guides' : SAFE_AREAS.find(s => s.id === safeArea)?.label}</span>
        </div>
      </section>
    </div>
  );
}
