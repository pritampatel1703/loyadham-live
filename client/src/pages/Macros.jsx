import { useState } from 'react';
import {
  Zap, Plus, Play, Pencil, Trash2, X, Save, Loader2, MousePointerClick,
  CalendarClock, Keyboard, Radio, Globe, Video, Scissors, RefreshCw, Square,
  Layers, EyeOff, Eraser, Volume2, VolumeX, Volume1, Timer, CircleDot,
  RadioTower, PictureInPicture2, PictureInPicture, Workflow, ListTree,
} from 'lucide-react';
import { PageHeader, StatusBadge, EmptyState } from '../components/ui/kit';
import Modal from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

/* ═══════════════════════════════════════════════════════════
   MACRO ENGINE — Visual Automation Builder
   ═══════════════════════════════════════════════════════════ */

const ACTION_CATALOG = [
  { id: 'switch-cam', label: 'Switch Camera', icon: Video, category: 'switcher', params: [{ key: 'input', label: 'Camera Input', type: 'number', default: 1 }] },
  { id: 'cut', label: 'Cut Transition', icon: Scissors, category: 'switcher', params: [] },
  { id: 'auto', label: 'Auto Transition', icon: RefreshCw, category: 'switcher', params: [] },
  { id: 'ftb', label: 'Fade to Black', icon: Square, category: 'switcher', params: [] },
  { id: 'show-graphic', label: 'Show Graphic', icon: Layers, category: 'graphics', params: [{ key: 'templateId', label: 'Template ID', type: 'text', default: '' }] },
  { id: 'hide-graphic', label: 'Hide Graphic', icon: EyeOff, category: 'graphics', params: [{ key: 'templateId', label: 'Template ID', type: 'text', default: '' }] },
  { id: 'hide-all-graphics', label: 'Hide All Graphics', icon: Eraser, category: 'graphics', params: [] },
  { id: 'set-audio-level', label: 'Set Audio Level', icon: Volume2, category: 'audio', params: [{ key: 'channel', label: 'Channel', type: 'number', default: 1 }, { key: 'level', label: 'Level (0-100)', type: 'number', default: 75 }] },
  { id: 'mute-audio', label: 'Mute Channel', icon: VolumeX, category: 'audio', params: [{ key: 'channel', label: 'Channel', type: 'number', default: 1 }] },
  { id: 'unmute-audio', label: 'Unmute Channel', icon: Volume1, category: 'audio', params: [{ key: 'channel', label: 'Channel', type: 'number', default: 1 }] },
  { id: 'wait', label: 'Wait / Delay', icon: Timer, category: 'flow', params: [{ key: 'duration', label: 'Duration (ms)', type: 'number', default: 2000 }] },
  { id: 'start-recording', label: 'Start Recording', icon: CircleDot, category: 'system', params: [] },
  { id: 'stop-recording', label: 'Stop Recording', icon: Square, category: 'system', params: [] },
  { id: 'start-streaming', label: 'Start Streaming', icon: RadioTower, category: 'system', params: [] },
  { id: 'stop-streaming', label: 'Stop Streaming', icon: Square, category: 'system', params: [] },
  { id: 'pip-enable', label: 'Enable PiP', icon: PictureInPicture2, category: 'switcher', params: [{ key: 'source', label: 'PiP Source', type: 'number', default: 2 }] },
  { id: 'pip-disable', label: 'Disable PiP', icon: PictureInPicture, category: 'switcher', params: [] },
];

const TRIGGER_TYPES = [
  { id: 'manual', label: 'Manual (Button)', icon: MousePointerClick, desc: 'Trigger by clicking the Run button' },
  { id: 'scheduled', label: 'Scheduled', icon: CalendarClock, desc: 'Run at a specific time' },
  { id: 'keyboard', label: 'Keyboard Shortcut', icon: Keyboard, desc: 'Trigger with a key combo' },
  { id: 'tally', label: 'Tally Change', icon: Radio, desc: 'Run when a source goes on-air' },
  { id: 'webhook', label: 'Webhook / API', icon: Globe, desc: 'Trigger via HTTP POST' },
];

const CAT_COLORS = {
  switcher: '#6cb8ff',
  graphics: '#ffca7d',
  audio: '#d3ff4f',
  flow: '#9aa0aa',
  system: '#86e7a7',
};

const TRIGGER_ICON = Object.fromEntries(TRIGGER_TYPES.map(t => [t.id, t.icon]));
const CAT_ICON = { switcher: Video, graphics: Layers, audio: Volume2, flow: Timer, system: RadioTower };

export default function Macros() {
  const toast = useToast();
  const [macros, setMacros] = useState([
    {
      id: 'macro-1', name: 'Show Opening', description: 'Display title card, wait, then switch to cam 1',
      trigger: { type: 'manual' },
      steps: [
        { id: 's1', actionId: 'show-graphic', params: { templateId: 'tpl-title-card' } },
        { id: 's2', actionId: 'wait', params: { duration: 4000 } },
        { id: 's3', actionId: 'hide-all-graphics', params: {} },
        { id: 's4', actionId: 'switch-cam', params: { input: 1 } },
        { id: 's5', actionId: 'auto', params: {} },
      ],
      isRunning: false,
    },
    {
      id: 'macro-2', name: 'Go Live Sequence', description: 'Start streaming, recording, and show countdown',
      trigger: { type: 'manual' },
      steps: [
        { id: 's1', actionId: 'start-recording', params: {} },
        { id: 's2', actionId: 'show-graphic', params: { templateId: 'tpl-countdown-timer' } },
        { id: 's3', actionId: 'wait', params: { duration: 10000 } },
        { id: 's4', actionId: 'hide-all-graphics', params: {} },
        { id: 's5', actionId: 'start-streaming', params: {} },
        { id: 's6', actionId: 'switch-cam', params: { input: 1 } },
        { id: 's7', actionId: 'auto', params: {} },
      ],
      isRunning: false,
    },
  ]);

  const [selectedMacro, setSelectedMacro] = useState('macro-1');
  const [editMode, setEditMode] = useState(false);
  const [editData, setEditData] = useState(null);
  const [runningStep, setRunningStep] = useState(null);
  const [actionFilter, setActionFilter] = useState('all');

  const sel = selectedMacro ? macros.find(m => m.id === selectedMacro) : null;

  const runMacro = async (macro) => {
    setMacros(prev => prev.map(m => m.id === macro.id ? { ...m, isRunning: true } : m));
    for (let i = 0; i < macro.steps.length; i++) {
      const step = macro.steps[i];
      setRunningStep(`${macro.id}-${step.id}`);
      const action = ACTION_CATALOG.find(a => a.id === step.actionId);
      if (step.actionId === 'wait') {
        await new Promise(r => setTimeout(r, step.params.duration || 1000));
      } else {
        // Simulate action execution
        console.log(`[Macro] Executing: ${action?.label}`, step.params);
        await new Promise(r => setTimeout(r, 300));
      }
    }
    setRunningStep(null);
    setMacros(prev => prev.map(m => m.id === macro.id ? { ...m, isRunning: false } : m));
  };

  const addStep = (actionId) => {
    if (!editData) return;
    const action = ACTION_CATALOG.find(a => a.id === actionId);
    const params = {};
    (action?.params || []).forEach(p => params[p.key] = p.default);
    const newStep = { id: `s-${Date.now()}`, actionId, params };
    setEditData({ ...editData, steps: [...(editData.steps || []), newStep] });
  };

  const removeStep = (stepId) => {
    if (!editData) return;
    setEditData({ ...editData, steps: editData.steps.filter(s => s.id !== stepId) });
  };

  const saveMacro = () => {
    if (!editData?.name) return;
    if (editData.id) {
      setMacros(prev => prev.map(m => m.id === editData.id ? editData : m));
      toast.success(`Updated “${editData.name}”.`, { title: 'Macro saved' });
    } else {
      setMacros(prev => [...prev, { ...editData, id: `macro-${Date.now()}`, isRunning: false }]);
      toast.success(`Created “${editData.name}”.`, { title: 'Macro saved' });
    }
    setEditMode(false);
    setEditData(null);
  };

  const deleteMacro = (id) => {
    setMacros(prev => prev.filter(m => m.id !== id));
    if (selectedMacro === id) setSelectedMacro(null);
  };

  const openNew = () => {
    setEditMode(true);
    setEditData({ name: '', description: '', trigger: { type: 'manual' }, steps: [] });
    setActionFilter('all');
  };

  const editing = editMode && !!editData;

  return (
    <div className="mcx-page">
      <PageHeader
        icon={Zap}
        title="Macros"
        accent="& automation"
        description="Chain switcher, graphics, audio and system actions into one-tap production sequences with a visual timeline."
        meta={
          <>
            <StatusBadge tone="accent" dot={false}>{macros.length} macros</StatusBadge>
            <StatusBadge tone={macros.some(m => m.isRunning) ? 'live' : 'neutral'}>
              {macros.some(m => m.isRunning) ? 'Sequence running' : 'Engine idle'}
            </StatusBadge>
          </>
        }
        actions={
          <button type="button" className="pp-cta pp-cta-sm" onClick={openNew}><Plus size={15} /> New macro</button>
        }
      />

      <div className="mcx-layout">
        {/* Macro Library */}
        <section className="mcx-list pp-panel">
          <div className="mcx-list-head">
            <div className="mcx-list-title">
              <span className="mcx-list-icon"><ListTree size={15} /></span>
              <div>
                <span className="pp-eyebrow">Library</span>
                <h2>Macro sequences</h2>
              </div>
            </div>
            <span className="mcx-count mono">{macros.length}</span>
          </div>

          {macros.length === 0 ? (
            <EmptyState
              compact
              icon={Workflow}
              title="No macros yet"
              description="Build a sequence once and trigger it whenever the show calls for it."
              action={<button type="button" className="pp-cta pp-cta-sm" onClick={openNew}><Plus size={14} /> New macro</button>}
            />
          ) : (
            <div className="mcx-items">
              {macros.map(m => {
                const TriggerIcon = TRIGGER_ICON[m.trigger?.type] || MousePointerClick;
                return (
                  <div
                    key={m.id}
                    className={`mcx-item ${selectedMacro === m.id ? 'is-selected' : ''} ${m.isRunning ? 'is-running' : ''}`}
                    onClick={() => setSelectedMacro(m.id)}
                  >
                    <div className="mcx-item-top">
                      <span className="mcx-item-name">{m.name}</span>
                      {m.isRunning && <StatusBadge tone="live" pulse>Running</StatusBadge>}
                    </div>
                    <p className="mcx-item-desc">{m.description || 'No description'}</p>
                    <div className="mcx-item-meta">
                      <span><TriggerIcon size={11} /> {TRIGGER_TYPES.find(t => t.id === m.trigger.type)?.label || 'Manual'}</span>
                      <span className="mcx-meta-sep" />
                      <span>{m.steps.length} steps</span>
                    </div>
                    <div className="mcx-item-actions">
                      <button
                        type="button"
                        className="mcx-run-btn"
                        onClick={(e) => { e.stopPropagation(); runMacro(m); }}
                        disabled={m.isRunning}
                      >
                        {m.isRunning ? <Loader2 size={12} className="spin" /> : <Play size={12} fill="currentColor" />}
                        {m.isRunning ? 'Running' : 'Run'}
                      </button>
                      <button
                        type="button"
                        className="pp-icon-btn mcx-item-icon"
                        title="Edit macro"
                        aria-label={`Edit ${m.name}`}
                        onClick={(e) => { e.stopPropagation(); setEditMode(true); setEditData({ ...m }); setActionFilter('all'); }}
                      ><Pencil size={14} /></button>
                      <button
                        type="button"
                        className="pp-icon-btn mcx-item-icon is-danger"
                        title="Delete macro"
                        aria-label={`Delete ${m.name}`}
                        onClick={(e) => { e.stopPropagation(); deleteMacro(m.id); }}
                      ><Trash2 size={14} /></button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Macro Detail / Timeline */}
        <section className="mcx-detail pp-panel">
          {sel ? (
            <>
              <div className="mcx-detail-head">
                <div className="mcx-detail-title">
                  <span className="mcx-detail-icon"><Workflow size={17} /></span>
                  <div>
                    <span className="pp-eyebrow">Sequence timeline · {sel.steps.length} steps</span>
                    <h2>{sel.name}</h2>
                    {sel.description && <p>{sel.description}</p>}
                  </div>
                </div>
                <button
                  type="button"
                  className={`pp-cta pp-cta-sm ${sel.isRunning ? 'is-running' : ''}`}
                  onClick={() => runMacro(sel)}
                  disabled={sel.isRunning}
                >
                  {sel.isRunning ? <Loader2 size={14} className="spin" /> : <Play size={14} fill="currentColor" />}
                  {sel.isRunning ? 'Running…' : 'Run macro'}
                </button>
              </div>

              <div className="mcx-timeline">
                {sel.steps.map((step, i) => {
                  const action = ACTION_CATALOG.find(a => a.id === step.actionId);
                  const isActive = runningStep === `${sel.id}-${step.id}`;
                  const catColor = CAT_COLORS[action?.category] || '#64748b';
                  const ActionIcon = action?.icon || Zap;
                  return (
                    <div key={step.id} className={`mcx-step ${isActive ? 'is-active' : ''}`} style={{ '--cat': catColor }}>
                      <div className="mcx-step-rail">
                        <span className="mcx-step-num">{i + 1}</span>
                        {i < sel.steps.length - 1 && <span className="mcx-step-line" />}
                      </div>
                      <div className="mcx-step-card">
                        <span className="mcx-step-icon"><ActionIcon size={15} /></span>
                        <div className="mcx-step-info">
                          <strong>{action?.label || step.actionId}</strong>
                          <div className="mcx-step-params">
                            {Object.keys(step.params || {}).length === 0 ? (
                              <span className="mcx-param-empty">No parameters</span>
                            ) : Object.entries(step.params).map(([k, v]) => (
                              <span key={k} className="mcx-param-chip"><b>{k}</b>{String(v)}</span>
                            ))}
                          </div>
                        </div>
                        <span className="mcx-step-cat">{action?.category || 'action'}</span>
                        {isActive && <span className="mcx-step-running"><Loader2 size={14} className="spin" /></span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="mcx-empty-wrap">
              <EmptyState
                icon={Zap}
                title="Select a macro"
                description="Pick a sequence from the library to inspect its step timeline, or create a new macro to automate your next show moment."
                action={<button type="button" className="pp-cta-ghost" onClick={openNew}><Plus size={14} /> New macro</button>}
              />
            </div>
          )}
        </section>
      </div>

      {/* Edit Modal */}
      <Modal
        open={editing}
        onClose={() => setEditMode(false)}
        eyebrow={editData?.id ? 'Macro editor' : 'New automation'}
        title={editData?.id ? 'Edit macro' : 'New macro'}
        size="lg"
        footer={
          <>
            <button type="button" className="pp-cta-ghost" onClick={() => setEditMode(false)}>Cancel</button>
            <button type="button" className="pp-cta pp-cta-sm" onClick={saveMacro} disabled={!editData?.name?.trim()}><Save size={14} /> Save macro</button>
          </>
        }
      >
        {editData && (
          <div className="mcx-editor">
            <div className="pp-form-grid">
              <div className="pp-field">
                <label htmlFor="mcx-name">Macro name</label>
                <input id="mcx-name" className="pp-input" value={editData.name} onChange={e => setEditData({ ...editData, name: e.target.value })} placeholder="e.g. Sunday Opening" />
              </div>
              <div className="pp-field">
                <label htmlFor="mcx-trigger">Trigger</label>
                <select
                  id="mcx-trigger"
                  className="pp-select"
                  value={editData.trigger?.type || 'manual'}
                  onChange={e => setEditData({ ...editData, trigger: { type: e.target.value } })}
                >
                  {TRIGGER_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
              </div>
              <div className="pp-field mcx-span-2">
                <label htmlFor="mcx-desc">Description</label>
                <input id="mcx-desc" className="pp-input" value={editData.description || ''} onChange={e => setEditData({ ...editData, description: e.target.value })} placeholder="What does this sequence do?" />
              </div>
            </div>

            {/* Steps builder */}
            <div className="mcx-editor-section">
              <div className="mcx-editor-head">
                <span className="pp-eyebrow">Sequence steps</span>
                <span className="pp-eyebrow">{editData.steps?.length || 0} actions</span>
              </div>
              <div className="mcx-builder-steps">
                {(editData.steps || []).map((step, i) => {
                  const action = ACTION_CATALOG.find(a => a.id === step.actionId);
                  const ActionIcon = action?.icon || Zap;
                  return (
                    <div key={step.id} className="mcx-builder-step" style={{ '--cat': CAT_COLORS[action?.category] || '#64748b' }}>
                      <span className="mcx-builder-num">{i + 1}</span>
                      <span className="mcx-builder-icon"><ActionIcon size={14} /></span>
                      <span className="mcx-builder-name">{action?.label || step.actionId}</span>
                      <div className="mcx-builder-params">
                        {Object.entries(step.params || {}).map(([k, v]) => (
                          <input
                            key={k}
                            className="pp-input mcx-param-input"
                            aria-label={`${action?.label || step.actionId} ${k}`}
                            value={v}
                            placeholder={k}
                            onChange={e => {
                              const steps = [...editData.steps];
                              steps[i] = { ...steps[i], params: { ...steps[i].params, [k]: e.target.value } };
                              setEditData({ ...editData, steps });
                            }}
                          />
                        ))}
                      </div>
                      <button
                        type="button"
                        className="pp-icon-btn mcx-step-remove"
                        onClick={() => removeStep(step.id)}
                        aria-label={`Remove step ${i + 1}`}
                      ><X size={14} /></button>
                    </div>
                  );
                })}
                {(editData.steps || []).length === 0 && (
                  <div className="mcx-builder-empty">No steps yet — add an action below to start building the sequence.</div>
                )}
              </div>
            </div>

            {/* Action catalog */}
            <div className="mcx-editor-section">
              <div className="mcx-editor-head">
                <span className="pp-eyebrow">Add action</span>
                <span className="mcx-editor-hint">Click an action to append it to the timeline</span>
              </div>
              <div className="mcx-filter-row">
                {['all', ...Object.keys(CAT_COLORS)].map(cat => (
                  <button
                    type="button"
                    key={cat}
                    className={`mcx-filter ${actionFilter === cat ? 'is-active' : ''}`}
                    onClick={() => setActionFilter(cat)}
                  >
                    {cat === 'all' ? 'All' : cat}
                  </button>
                ))}
              </div>
              <div className="mcx-catalog">
                {ACTION_CATALOG.filter(a => actionFilter === 'all' || a.category === actionFilter).map(a => {
                  const ActionIcon = a.icon;
                  return (
                    <button
                      type="button"
                      key={a.id}
                      className="mcx-catalog-btn"
                      style={{ '--cat': CAT_COLORS[a.category] || '#64748b' }}
                      onClick={() => addStep(a.id)}
                    >
                      <span className="mcx-catalog-icon"><ActionIcon size={14} /></span>
                      <span>{a.label}</span>
                      <Plus size={12} className="mcx-catalog-plus" />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
