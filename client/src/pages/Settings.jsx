import { useEffect, useMemo, useState } from 'react';
import {
  Settings as SettingsIcon, SlidersHorizontal, RadioTower, LineChart, Network, MonitorPlay,
  Save, Check, RotateCcw, Layers, Info, ShieldCheck, CircleDot, Loader2, Workflow,
} from 'lucide-react';
import { analyticsApi } from '../api/client';
import { PageHeader, StatusBadge, EmptyState } from '../components/ui/kit';
import { Reveal, SpotlightCard, Segmented } from '../components/ui/motion';
import { useToast } from '../components/ui/Toast';

const CATEGORIES = [
  { id: 'general', label: 'General', icon: SlidersHorizontal, blurb: 'Workspace identity and defaults' },
  { id: 'streaming', label: 'Streaming', icon: RadioTower, blurb: 'Encoder targets and transport' },
  { id: 'vmix', label: 'vMix', icon: MonitorPlay, blurb: 'Remote control bridge' },
  { id: 'analytics', label: 'Analytics', icon: LineChart, blurb: 'Telemetry and retention' },
  { id: 'network', label: 'Network', icon: Network, blurb: 'Interfaces and discovery' },
];

const ROADMAP = [
  { name: 'WebRTC', status: 'Active' },
  { name: 'Tally System', status: 'Active' },
  { name: 'PTZ Control', status: 'Active' },
  { name: 'SRT Streaming', status: 'Architecture ready' },
  { name: 'NDI Workflows', status: 'Architecture ready' },
  { name: 'Return Video', status: 'Architecture ready' },
  { name: 'Multi-Location', status: 'Architecture ready' },
  { name: 'Network Bonding', status: 'Planned' },
  { name: 'AI Camera Switch', status: 'Planned' },
  { name: 'Cloud Relays', status: 'Planned' },
  { name: 'Intercom', status: 'Planned' },
  { name: 'Recording Archive', status: 'Planned' },
];

const prettyKey = (key) => String(key || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export default function Settings() {
  const toast = useToast();
  const [settings, setSettings] = useState([]);
  const [tab, setTab] = useState('general');
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState(null);
  const [savedKey, setSavedKey] = useState(null);
  const [dirty, setDirty] = useState({});

  const load = () => {
    setLoading(true);
    analyticsApi.settings(tab)
      .then((d) => { setSettings(d.settings || []); setDirty({}); })
      .catch(console.error)
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, [tab]);

  const update = async (key, value, category) => {
    setSavingKey(key);
    try {
      await analyticsApi.setSetting(key, value, category || tab);
      setSavedKey(key);
      window.setTimeout(() => setSavedKey((k) => (k === key ? null : k)), 1600);
      setDirty((d) => ({ ...d, [key]: false }));
    } catch (e) {
      toast.error(e.message);
    } finally {
      setSavingKey(null);
    }
  };

  const activeCat = CATEGORIES.find((c) => c.id === tab) || CATEGORIES[0];
  const dirtyCount = Object.values(dirty).filter(Boolean).length;

  const saveAll = async () => {
    const pending = settings.filter((s) => dirty[s.key]);
    for (const s of pending) {
      // eslint-disable-next-line no-await-in-loop
      await update(s.key, s.value, s.category);
    }
    if (pending.length) toast.success(`${pending.length} setting${pending.length === 1 ? '' : 's'} saved.`);
  };

  const counts = useMemo(() => ({
    active: ROADMAP.filter((r) => r.status === 'Active').length,
    ready: ROADMAP.filter((r) => r.status === 'Architecture ready').length,
    planned: ROADMAP.filter((r) => r.status === 'Planned').length,
  }), []);

  return (
    <div className="set-page">
      <PageHeader
        icon={SettingsIcon}
        title="Workspace"
        accent="settings"
        description="Tune how the studio behaves. Changes save as you leave each field, or all at once with the save button."
        meta={<StatusBadge tone="neutral"><Layers size={11} /> {CATEGORIES.length} categories</StatusBadge>}
        actions={dirtyCount > 0 ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={saveAll}>
            <Save size={14} /> Save {dirtyCount} pending change{dirtyCount === 1 ? '' : 's'}
          </button>
        ) : (
          <button type="button" className="btn btn-sm" onClick={load}><RotateCcw size={14} /> Reload values</button>
        )}
      />

      <div className="set-layout">
        <Reveal className="set-rail pp-panel">
          <span className="pp-section-label set-rail-label">Categories</span>
          <div className="set-rail-list" role="tablist" aria-label="Settings categories">
            {CATEGORIES.map((c) => {
              const Icon = c.icon;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === c.id}
                  className={`set-rail-item ${tab === c.id ? 'active' : ''}`}
                  onClick={() => setTab(c.id)}
                >
                  <span className="set-rail-icon"><Icon size={16} strokeWidth={1.8} /></span>
                  <span className="set-rail-copy">
                    <strong>{c.label}</strong>
                    <span>{c.blurb}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="set-rail-note">
            <Info size={14} />
            <p>Studio settings are stored in the local database and applied immediately across every control surface.</p>
          </div>
        </Reveal>

        <div className="set-main">
          <Reveal className="pp-panel set-panel">
            <div className="set-panel-head">
              <div className="set-panel-title">
                <span className="set-panel-icon"><activeCat.icon size={17} /></span>
                <div>
                  <h2>{activeCat.label}</h2>
                  <p>{activeCat.blurb}</p>
                </div>
              </div>
              <span className="an-table-count">{settings.length} {settings.length === 1 ? 'key' : 'keys'}</span>
            </div>

            {loading ? (
              <div className="set-list">
                {[0, 1, 2].map((i) => <span key={i} className="dash-skel set-skel" />)}
              </div>
            ) : settings.length === 0 ? (
              <EmptyState
                compact
                icon={SlidersHorizontal}
                title={`No ${activeCat.label.toLowerCase()} settings yet`}
                description="Keys appear here once they are written to the settings store. Defaults are used until then."
              />
            ) : (
              <div className="set-list">
                {settings.map((s) => {
                  const isSaving = savingKey === s.key;
                  const isSaved = savedKey === s.key;
                  const isDirty = !!dirty[s.key];
                  return (
                    <div key={s.key} className={`set-row ${isDirty ? 'is-dirty' : ''}`}>
                      <div className="set-row-copy">
                        <label htmlFor={`set-${s.key}`}>{prettyKey(s.key)}</label>
                        <code>{s.key}</code>
                      </div>
                      <div className="set-row-control">
                        <div className="pp-input-icon">
                          <input
                            id={`set-${s.key}`}
                            className="pp-input"
                            value={s.value ?? ''}
                            onChange={(e) => {
                              const value = e.target.value;
                              setSettings((prev) => prev.map((p) => (p.key === s.key ? { ...p, value } : p)));
                              setDirty((d) => ({ ...d, [s.key]: true }));
                            }}
                            onBlur={(e) => {
                              const original = settings.find((p) => p.key === s.key);
                              if (original && e.target.value === String(original.value ?? '') && !isDirty) return;
                              update(s.key, e.target.value, s.category);
                            }}
                            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                          />
                        </div>
                        <span className={`set-row-state ${isSaving ? 'saving' : isSaved ? 'saved' : isDirty ? 'dirty' : ''}`}>
                          {isSaving ? <><Loader2 size={12} className="spin" /> Saving</> : isSaved ? <><Check size={12} /> Saved</> : isDirty ? 'Unsaved' : <><ShieldCheck size={12} /> Synced</>}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Reveal>

          <Reveal delay={0.05} className="pp-panel set-roadmap">
            <div className="set-panel-head">
              <div className="set-panel-title">
                <span className="set-panel-icon"><Workflow size={17} /></span>
                <div>
                  <h2>Platform capabilities</h2>
                  <p>What is shipping today and what the architecture is ready for next.</p>
                </div>
              </div>
              <div className="set-roadmap-counts">
                <span><i className="dot on" /> {counts.active} active</span>
                <span><i className="dot warn" /> {counts.ready} ready</span>
                <span><i className="dot off" /> {counts.planned} planned</span>
              </div>
            </div>
            <div className="set-roadmap-grid">
              {ROADMAP.map((f) => {
                const tone = f.status === 'Active' ? 'on' : f.status === 'Architecture ready' ? 'warn' : 'neutral';
                return (
                  <SpotlightCard key={f.name} className={`set-cap is-${tone}`}>
                    <span className="set-cap-icon"><CircleDot size={16} /></span>
                    <div className="set-cap-copy">
                      <strong>{f.name}</strong>
                      <span>{f.status === 'Active' ? 'Available in this build' : f.status === 'Architecture ready' ? 'Interfaces in place' : 'On the roadmap'}</span>
                    </div>
                    <StatusBadge tone={tone}>{f.status}</StatusBadge>
                  </SpotlightCard>
                );
              })}
            </div>
          </Reveal>
        </div>
      </div>
    </div>
  );
}
