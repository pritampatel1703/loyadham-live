import { useState } from 'react';
import {
  Network, Lock, Unlock, Plus, ArrowRight, X, Cable, Server, Radio,
  CircleDot, Check, SlidersHorizontal,
} from 'lucide-react';
import { PageHeader, StatusBadge } from '../components/ui/kit';
import Modal from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

/* ═══════════════════════════════════════════════════════════
   NDI / SDI ROUTER — Signal Routing Matrix
   ═══════════════════════════════════════════════════════════ */

const DEMO_INPUTS = [
  { id: 'in1', name: 'CAM 1', type: 'SDI', format: '1080p60', status: 'active' },
  { id: 'in2', name: 'CAM 2', type: 'SDI', format: '1080p60', status: 'active' },
  { id: 'in3', name: 'CAM 3', type: 'SDI', format: '1080p60', status: 'active' },
  { id: 'in4', name: 'CAM 4', type: 'HDMI', format: '1080p30', status: 'active' },
  { id: 'in5', name: 'Laptop', type: 'NDI', format: '1080p30', status: 'active' },
  { id: 'in6', name: 'Graphics PC', type: 'NDI', format: '1080p60', status: 'active' },
  { id: 'in7', name: 'Media Player', type: 'SDI', format: '1080i60', status: 'inactive' },
  { id: 'in8', name: 'Remote Feed', type: 'SRT', format: '720p30', status: 'active' },
];

const DEMO_OUTPUTS = [
  { id: 'out1', name: 'PGM Monitor', type: 'SDI', connectedInput: 'in1' },
  { id: 'out2', name: 'PVW Monitor', type: 'SDI', connectedInput: 'in2' },
  { id: 'out3', name: 'Multiview', type: 'HDMI', connectedInput: null },
  { id: 'out4', name: 'Stream Encoder', type: 'NDI', connectedInput: 'in1' },
  { id: 'out5', name: 'Record Deck', type: 'SDI', connectedInput: 'in1' },
  { id: 'out6', name: 'Aux 1', type: 'SDI', connectedInput: null },
  { id: 'out7', name: 'Aux 2', type: 'NDI', connectedInput: null },
  { id: 'out8', name: 'LED Wall', type: 'HDMI', connectedInput: 'in6' },
];

const TYPE_COLORS = { SDI: '#6cb8ff', HDMI: '#ffb454', NDI: '#d3ff4f', SRT: '#ff8f7a' };
const FORMATS = ['1080p60', '1080p30', '1080i60', '720p60', '720p30', '4K30', '4K60'];

export default function SignalRouter() {
  const toast = useToast();
  const [inputs, setInputs] = useState(DEMO_INPUTS);
  const [outputs, setOutputs] = useState(DEMO_OUTPUTS);
  const [selectedInput, setSelectedInput] = useState(null);
  const [selectedOutput, setSelectedOutput] = useState(null);
  const [showAddInput, setShowAddInput] = useState(false);
  const [showAddOutput, setShowAddOutput] = useState(false);
  const [lockRouting, setLockRouting] = useState(false);
  const [addForm, setAddForm] = useState({ name: '', type: 'SDI', format: '1080p60' });

  const routeSignal = (outputId, inputId) => {
    if (lockRouting) return;
    setOutputs(prev => prev.map(o => o.id === outputId ? { ...o, connectedInput: inputId } : o));
  };

  const clearRoute = (outputId) => {
    if (lockRouting) return;
    setOutputs(prev => prev.map(o => o.id === outputId ? { ...o, connectedInput: null } : o));
  };

  const handleMatrixClick = (inputId, outputId) => {
    if (lockRouting) return;
    const output = outputs.find(o => o.id === outputId);
    if (output?.connectedInput === inputId) {
      clearRoute(outputId);
    } else {
      routeSignal(outputId, inputId);
    }
  };

  const openAdd = (kind) => {
    setAddForm({ name: '', type: 'SDI', format: '1080p60' });
    if (kind === 'input') setShowAddInput(true);
    else setShowAddOutput(true);
  };

  const closeAdd = () => { setShowAddInput(false); setShowAddOutput(false); };

  const addInput = () => {
    const name = addForm.name.trim();
    if (!name) return;
    setInputs(prev => [...prev, { id: `in-${Date.now()}`, name, type: addForm.type, format: addForm.format, status: 'active' }]);
    setShowAddInput(false);
    setAddForm({ name: '', type: 'SDI', format: '1080p60' });
    toast.success(`Input “${name}” added to the matrix`);
  };

  const addOutput = () => {
    const name = addForm.name.trim();
    if (!name) return;
    setOutputs(prev => [...prev, { id: `out-${Date.now()}`, name, type: addForm.type, connectedInput: null }]);
    setShowAddOutput(false);
    setAddForm({ name: '', type: 'SDI', format: '1080p60' });
    toast.success(`Output “${name}” added to the matrix`);
  };

  const activeRoutes = outputs.filter(o => o.connectedInput);
  const inputCounts = Object.keys(TYPE_COLORS).reduce((acc, t) => {
    acc[t] = inputs.filter(i => i.type === t).length + outputs.filter(o => o.type === t).length;
    return acc;
  }, {});

  return (
    <div className="rtx-page">
      <PageHeader
        icon={Network}
        title="Signal"
        accent="router"
        description="An NDI, SDI and HDMI crosspoint matrix for the whole studio. Click any cell to make or break a route in real time."
        meta={(
          <>
            <StatusBadge tone={lockRouting ? 'warn' : 'on'}>
              {lockRouting ? 'Routing locked' : 'Routing live'}
            </StatusBadge>
            <StatusBadge tone="accent" dot={false}>{inputs.length} inputs · {outputs.length} outputs</StatusBadge>
            <StatusBadge tone="neutral">{activeRoutes.length} active {activeRoutes.length === 1 ? 'route' : 'routes'}</StatusBadge>
          </>
        )}
        actions={(
          <>
            <button
              type="button"
              className={`rtx-lock-btn ${lockRouting ? 'is-locked' : ''}`}
              onClick={() => setLockRouting(v => !v)}
              aria-pressed={lockRouting}
            >
              {lockRouting ? <Lock size={14} /> : <Unlock size={14} />}
              {lockRouting ? 'Locked' : 'Unlocked'}
            </button>
            <button type="button" className="pp-cta-ghost" onClick={() => openAdd('output')}>
              <Plus size={15} /> Add output
            </button>
            <button type="button" className="pp-cta pp-cta-sm" onClick={() => openAdd('input')}>
              <Plus size={15} /> Add input
            </button>
          </>
        )}
      />

      <div className="rtx-legend">
        <div className="rtx-legend-types">
          {Object.entries(TYPE_COLORS).map(([type, color]) => (
            <span key={type} className="rtx-legend-item">
              <i style={{ background: color }} />
              <strong>{type}</strong>
              <em className="mono">{inputCounts[type]}</em>
            </span>
          ))}
          <span className="rtx-legend-item rtx-legend-route">
            <i className="rtx-legend-cross" />
            <strong>Active route</strong>
          </span>
        </div>
        <span className="rtx-legend-hint">
          <CircleDot size={13} /> Click a cell to route · click the active cell again to clear
        </span>
      </div>

      {lockRouting && (
        <div className="rtx-lockbar" role="status">
          <span className="rtx-lockbar-icon"><Lock size={15} /></span>
          <div>
            <strong>Routing is locked</strong>
            <span>Crosspoints are protected from accidental changes. Unlock to route signals.</span>
          </div>
        </div>
      )}

      {/* Routing Matrix */}
      <section className={`pp-panel rtx-matrix-panel ${lockRouting ? 'is-locked' : ''}`} aria-label="Routing matrix">
        <div className="rtx-matrix-scroll">
          <div
            className="rtx-matrix"
            style={{ gridTemplateColumns: `164px repeat(${inputs.length}, minmax(82px, 1fr))` }}
          >
            {/* Top-left corner */}
            <div className="rtx-corner">
              <span className="rtx-corner-icon"><SlidersHorizontal size={14} /></span>
              <div>
                <strong>Crosspoint</strong>
                <span className="mono">IN → · OUT ↓</span>
              </div>
            </div>

            {/* Input headers (columns) */}
            {inputs.map(inp => (
              <button
                key={inp.id}
                type="button"
                className={`rtx-in-head ${selectedInput === inp.id ? 'selected' : ''} ${inp.status === 'inactive' ? 'is-inactive' : ''}`}
                onClick={() => setSelectedInput(selectedInput === inp.id ? null : inp.id)}
                aria-pressed={selectedInput === inp.id}
                title={`${inp.name} · ${inp.type} ${inp.format}`}
              >
                <span className="rtx-head-type" style={{ color: TYPE_COLORS[inp.type] }}>{inp.type}</span>
                <span className="rtx-head-name">{inp.name}</span>
                <span className="rtx-head-sub mono">{inp.format}</span>
                <span className={`rtx-status-dot ${inp.status}`} aria-hidden="true" />
              </button>
            ))}

            {/* Output rows */}
            {outputs.map(out => {
              const connectedInput = inputs.find(i => i.id === out.connectedInput);
              return (
                <div key={out.id} className="rtx-row" style={{ display: 'contents' }}>
                  {/* Output header */}
                  <button
                    type="button"
                    className={`rtx-out-head ${selectedOutput === out.id ? 'selected' : ''}`}
                    onClick={() => setSelectedOutput(selectedOutput === out.id ? null : out.id)}
                    aria-pressed={selectedOutput === out.id}
                  >
                    <span className="rtx-head-type" style={{ color: TYPE_COLORS[out.type] }}>{out.type}</span>
                    <span className="rtx-out-name">{out.name}</span>
                    <span className={`rtx-out-connected ${connectedInput ? 'is-routed' : ''} mono`}>
                      {connectedInput ? `← ${connectedInput.name}` : 'Unrouted'}
                    </span>
                  </button>

                  {/* Matrix cells */}
                  {inputs.map(inp => {
                    const isRouted = out.connectedInput === inp.id;
                    const isHighlighted = selectedInput === inp.id || selectedOutput === out.id;
                    return (
                      <button
                        key={`${out.id}-${inp.id}`}
                        type="button"
                        aria-label={`${isRouted ? 'Clear route' : 'Route'} ${inp.name} to ${out.name}`}
                        aria-pressed={isRouted}
                        disabled={lockRouting}
                        className={`rtx-cell ${isRouted ? 'routed' : ''} ${isHighlighted ? 'highlighted' : ''} ${lockRouting ? 'locked' : ''}`}
                        onClick={() => handleMatrixClick(inp.id, out.id)}
                      >
                        {isRouted && <span className="rtx-cell-mark"><Check size={12} strokeWidth={2.6} /></span>}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
        <div className="rtx-matrix-foot">
          <span><Cable size={13} /> {inputs.length} inputs × {outputs.length} outputs · {inputs.length * outputs.length} crosspoints</span>
          <span className="mono">Selected: {selectedInput ? inputs.find(i => i.id === selectedInput)?.name : '—'} → {selectedOutput ? outputs.find(o => o.id === selectedOutput)?.name : '—'}</span>
        </div>
      </section>

      {/* Routing Summary */}
      <section className="pp-panel rtx-routes-panel">
        <div className="rtx-routes-head">
          <div className="rtx-routes-title">
            <span className="rtx-routes-icon"><Radio size={15} /></span>
            <div>
              <h2>Active routes</h2>
              <p>{activeRoutes.length} of {outputs.length} outputs carry a signal.</p>
            </div>
          </div>
          <StatusBadge tone={activeRoutes.length ? 'accent' : 'neutral'} dot={false}>{activeRoutes.length} patched</StatusBadge>
        </div>
        {activeRoutes.length === 0 ? (
          <div className="rtx-routes-empty">
            <Cable size={16} /> No active routes. Click matrix cells to route an input to an output.
          </div>
        ) : (
          <div className="rtx-routes-list">
            {activeRoutes.map(o => {
              const inp = inputs.find(i => i.id === o.connectedInput);
              return (
                <div key={o.id} className="rtx-route">
                  <span className="rtx-route-port" style={{ borderColor: TYPE_COLORS[inp?.type] }}>
                    <i style={{ background: TYPE_COLORS[inp?.type] }} />
                    {inp?.name || 'Unknown'}
                  </span>
                  <ArrowRight size={14} className="rtx-route-arrow" />
                  <span className="rtx-route-port" style={{ borderColor: TYPE_COLORS[o.type] }}>
                    <i style={{ background: TYPE_COLORS[o.type] }} />
                    {o.name}
                  </span>
                  {!lockRouting && (
                    <button type="button" className="rtx-route-remove" onClick={() => clearRoute(o.id)} aria-label={`Clear route to ${o.name}`} title="Clear route">
                      <X size={13} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Add Input/Output Modal */}
      <Modal
        open={showAddInput || showAddOutput}
        onClose={closeAdd}
        eyebrow="Signal matrix"
        title={showAddInput ? 'Add input' : 'Add output'}
        size="sm"
        footer={(
          <>
            <button type="button" className="pp-cta-ghost" onClick={closeAdd}>Cancel</button>
            <button
              type="button"
              className="pp-cta"
              onClick={showAddInput ? addInput : addOutput}
              disabled={!addForm.name.trim()}
            >
              <Plus size={15} /> Add {showAddInput ? 'input' : 'output'}
            </button>
          </>
        )}
      >
        <div className="pp-field">
          <label htmlFor="rtx-name">Port name</label>
          <input
            id="rtx-name"
            className="pp-input"
            placeholder={showAddInput ? 'e.g. CAM 5' : 'e.g. Aux 3'}
            value={addForm.name}
            onChange={e => setAddForm({ ...addForm, name: e.target.value })}
            onKeyDown={e => { if (e.key === 'Enter') (showAddInput ? addInput : addOutput)(); }}
            autoFocus
          />
        </div>
        <div className="pp-form-grid">
          <div className="pp-field">
            <label htmlFor="rtx-type">Signal type</label>
            <select id="rtx-type" className="pp-input" value={addForm.type} onChange={e => setAddForm({ ...addForm, type: e.target.value })}>
              {Object.keys(TYPE_COLORS).map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          {showAddInput && (
            <div className="pp-field">
              <label htmlFor="rtx-format">Format</label>
              <select id="rtx-format" className="pp-input" value={addForm.format} onChange={e => setAddForm({ ...addForm, format: e.target.value })}>
                {FORMATS.map(f => <option key={f} value={f}>{f}</option>)}
              </select>
            </div>
          )}
        </div>
        <p className="rtx-modal-note">
          <Server size={13} /> New ports appear at the edge of the matrix and are immediately available for routing.
        </p>
      </Modal>
    </div>
  );
}
