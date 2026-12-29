import { useState, useEffect, useMemo } from 'react';
import {
  Palette, Plus, Scissors, Sparkles, Radio, Zap, Library, Search, Pencil,
  Trash2, Square, Braces, Type, Newspaper, Clapperboard, Trophy,
  ChartNoAxesColumn, Flame, Clock3, Timer, Layers, X, Save, Loader2,
  LayoutGrid, Presentation, Gamepad2, Share2, Eye, TriangleAlert,
} from 'lucide-react';
import { graphicsApi } from '../api/client';
import { productionSocket } from '../socket';
import BroadcastGraphicItem from '../components/BroadcastGraphicsOverlay';
import { PageHeader, StatusBadge, EmptyState } from '../components/ui/kit';
import Modal from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

/* ═══════════════════════════════════════════════════════════
   GRAPHICS ENGINE — Lower Thirds, Overlays, Titles, Tickers
   ═══════════════════════════════════════════════════════════ */

const TYPE_META = {
  'lower-third': { Icon: Type, label: 'Lower Third', color: '#6cb8ff' },
  'banner':      { Icon: Newspaper, label: 'News Banner', color: '#ff5b52' },
  'title':       { Icon: Clapperboard, label: 'Title Card', color: '#ffca7d' },
  'score':       { Icon: Trophy, label: 'Score Bug', color: '#ffca7d' },
  'ticker':      { Icon: ChartNoAxesColumn, label: 'Ticker', color: '#86e7a7' },
  'verse':       { Icon: Flame, label: 'Verse / Shloka', color: '#ffca7d' },
  'clock':       { Icon: Clock3, label: 'Clock', color: '#9aa0aa' },
  'countdown':   { Icon: Timer, label: 'Countdown', color: '#ff7a72' },
  'timer':       { Icon: Timer, label: 'Timer', color: '#ff7a72' },
};

const CATEGORIES = [
  { id: 'all',       label: 'All Graphics', Icon: LayoutGrid },
  { id: 'keynote',   label: 'Keynote', Icon: Presentation },
  { id: 'news',      label: 'News & Alert', Icon: Newspaper },
  { id: 'religious', label: 'Sacred Satsang', Icon: Flame },
  { id: 'sports',    label: 'Sports Bug', Icon: Trophy },
  { id: 'esports',   label: 'Esports VS', Icon: Gamepad2 },
  { id: 'social',    label: 'Social Follow', Icon: Share2 },
  { id: 'general',   label: 'Title Cards', Icon: Clapperboard },
  { id: 'utility',   label: 'Countdowns', Icon: Timer },
];

const CAT_LABEL = Object.fromEntries(CATEGORIES.filter(c => c.id !== 'all').map(c => [c.id, c.label]));

const ANIMATIONS = [
  { id: 'fade', label: 'Fade' },
  { id: 'slide-left', label: 'Slide Left' },
  { id: 'slide-right', label: 'Slide Right' },
  { id: 'slide-up', label: 'Slide Up' },
  { id: 'slide-down', label: 'Slide Down' },
  { id: 'scale', label: 'Scale' },
  { id: 'typewriter', label: 'Typewriter' },
];

const PLAYOUT_DURATIONS = [
  { label: 'Persistent', ms: 0 },
  { label: '5s', ms: 5000 },
  { label: '10s', ms: 10000 },
  { label: '30s', ms: 30000 },
];

// Graphics that fill the whole canvas don't need shrinking in previews.
// Fixed-size graphics are scaled to fit each preview slot.
const FULL_CANVAS_TYPES = new Set(['banner', 'ticker', 'title', 'countdown']);
const FIXED_SCALES = {
  'lower-third': { thumb: 0.29, pad: 0.52, live: 0.64, stage: 0.82 },
  score: { thumb: 0.27, pad: 0.5, live: 0.62, stage: 0.78 },
  verse: { thumb: 0.26, pad: 0.47, live: 0.58, stage: 0.74 },
};
function previewScale(tpl, preset) {
  if (FULL_CANVAS_TYPES.has(tpl.type)) return 1;
  const map = FIXED_SCALES[tpl.type];
  if (!map) return 1;
  return map[preset] ?? map.stage;
}

export default function Graphics() {
  const toast = useToast();
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('library');
  const [selectedTpl, setSelectedTpl] = useState(null);
  const [editMode, setEditMode] = useState(false);
  const [editData, setEditData] = useState({});
  const [layersDraft, setLayersDraft] = useState('{}');
  const [layersError, setLayersError] = useState('');
  const [filterCat, setFilterCat] = useState('all');
  const [search, setSearch] = useState('');
  const [liveGraphics, setLiveGraphics] = useState([]);
  const [quickTexts, setQuickTexts] = useState({});
  const [transitionMode, setTransitionMode] = useState('fade'); // 'fade' | 'cut'
  const [playoutDuration, setPlayoutDuration] = useState(0); // 0 = persistent, or ms

  const load = async () => {
    try {
      const [res, liveRes] = await Promise.all([
        graphicsApi.templates(),
        graphicsApi.live().catch(() => ({ graphics: [] }))
      ]);
      const tpls = res.templates || [];
      setTemplates(tpls);
      setLiveGraphics(liveRes.graphics || []);
      setSelectedTpl(prev => (prev ? (tpls.find(t => t.id === prev.id) || tpls[0] || null) : (tpls[0] || null)));
    } catch (e) { console.error(e); }
    setLoading(false);
  };

  useEffect(() => {
    load();
    productionSocket.connect();

    const onShow = (gfx) => {
      if (gfx?.id) {
        setLiveGraphics(prev => [...prev.filter(g => g.id !== gfx.id), gfx]);
      }
    };
    const onHide = (data) => {
      if (data?.id) {
        setLiveGraphics(prev => prev.filter(g => g.id !== data.id));
      }
    };
    const onHideAll = () => setLiveGraphics([]);

    productionSocket.on('graphic:show', onShow);
    productionSocket.on('graphic:hide', onHide);
    productionSocket.on('graphic:hide-all', onHideAll);

    return () => {
      productionSocket.off('graphic:show', onShow);
      productionSocket.off('graphic:hide', onHide);
      productionSocket.off('graphic:hide-all', onHideAll);
    };
  }, []);

  // When a template is selected, initialize quickTexts
  useEffect(() => {
    if (!selectedTpl?.layers) {
      setQuickTexts({});
      return;
    }
    const initial = {};
    for (const [key, val] of Object.entries(selectedTpl.layers)) {
      if (val && typeof val === 'object' && val.text !== undefined) {
        initial[key] = val.text;
      } else if (typeof val === 'string') {
        initial[key] = val;
      }
    }
    setQuickTexts(initial);
  }, [selectedTpl?.id]);

  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return templates.filter(t =>
      (filterCat === 'all' || t.category === filterCat) &&
      (!q || t.name?.toLowerCase().includes(q) || t.type?.toLowerCase().includes(q) || t.category?.toLowerCase().includes(q))
    );
  }, [templates, filterCat, search]);

  const showGraphic = async (tpl, override = {}, customTransition) => {
    if (!tpl) return;
    const trans = customTransition || transitionMode;
    const dur = playoutDuration || tpl.duration || 0;
    const liveItem = {
      ...tpl,
      layers: { ...tpl.layers },
      duration: dur,
      transition: trans,
      liveAt: Date.now(),
    };

    // Apply text overrides
    for (const [key, val] of Object.entries(override)) {
      if (liveItem.layers[key]) {
        liveItem.layers[key] = { ...liveItem.layers[key], text: val };
      }
    }

    try {
      productionSocket.emit('graphic:show', liveItem);
      try {
        const bc = new BroadcastChannel('pixel_perfect_graphics');
        bc.postMessage({ type: 'show', graphic: liveItem, timestamp: Date.now() });
      } catch (_) {}

      // Server persistence
      const payloadOverride = {};
      for (const [k, v] of Object.entries(override)) {
        payloadOverride[k] = { text: v };
      }
      await graphicsApi.show(tpl.id, payloadOverride);

      setLiveGraphics(prev => [...prev.filter(g => g.id !== tpl.id), liveItem]);
      toast.success(`${tpl.name} is on air (${trans === 'cut' ? 'cut' : 'fade'}).`, { title: 'Graphic live' });

      if (dur > 0) {
        setTimeout(() => {
          setLiveGraphics(prev => prev.filter(g => g.id !== tpl.id));
        }, dur);
      }
    } catch (e) {
      console.error(e);
      toast.error(e.message || 'Could not send the graphic to air.', { title: 'Playout failed' });
    }
  };

  const hideGraphic = async (id, customTransition) => {
    const trans = customTransition || transitionMode;
    try {
      productionSocket.emit('graphic:hide', { id, transition: trans });
      try {
        const bc = new BroadcastChannel('pixel_perfect_graphics');
        bc.postMessage({ type: 'hide', id, transition: trans, timestamp: Date.now() });
      } catch (_) {}

      await graphicsApi.hide(id);
      setLiveGraphics(prev => prev.filter(g => g.id !== id));
    } catch (e) {
      console.error(e);
      toast.error(e.message || 'Could not clear the graphic.', { title: 'Playout failed' });
    }
  };

  const hideAllGraphics = async () => {
    try {
      productionSocket.emit('graphic:hide-all');
      try {
        const bc = new BroadcastChannel('pixel_perfect_graphics');
        bc.postMessage({ type: 'hide-all', timestamp: Date.now() });
      } catch (_) {}
      await fetch('/api/graphics/hide-all', { method: 'POST' });
      setLiveGraphics([]);
      toast.info('Every graphic has been cleared from air.', { title: 'Clean feed' });
    } catch (e) {
      console.error(e);
      toast.error(e.message || 'Could not clear graphics.', { title: 'Playout failed' });
    }
  };

  const openEditor = (data) => {
    setEditData({ ...data });
    setLayersDraft(JSON.stringify(data.layers || {}, null, 2));
    setLayersError('');
    setEditMode(true);
  };

  const closeEditor = () => {
    setEditMode(false);
    setLayersError('');
  };

  const saveTemplate = async () => {
    let parsedLayers;
    try {
      parsedLayers = JSON.parse(layersDraft || '{}');
      if (!parsedLayers || typeof parsedLayers !== 'object' || Array.isArray(parsedLayers)) {
        throw new Error('Layers must be a JSON object.');
      }
    } catch (e) {
      setLayersError(e.message || 'Layers must be valid JSON.');
      return;
    }
    try {
      const payload = { ...editData, layers: parsedLayers };
      if (payload.id) {
        await graphicsApi.updateTemplate(payload.id, payload);
        toast.success(`Updated “${payload.name || 'graphic'}”.`, { title: 'Template saved' });
      } else {
        await graphicsApi.saveTemplate(payload);
        toast.success(`Created “${payload.name || 'graphic'}”.`, { title: 'Template saved' });
      }
      closeEditor();
      setEditData({});
      load();
    } catch (e) {
      console.error(e);
      toast.error(e.message || 'Could not save the template.', { title: 'Save failed' });
    }
  };

  const deleteTemplate = async (id) => {
    if (!confirm('Delete this graphic template?')) return;
    try {
      await graphicsApi.deleteTemplate(id);
      if (selectedTpl?.id === id) setSelectedTpl(null);
      load();
      toast.info('Template removed from the library.', { title: 'Deleted' });
    } catch (e) {
      console.error(e);
      toast.error(e.message || 'Could not delete the template.', { title: 'Delete failed' });
    }
  };

  // ── Render broadcast preview on a 16:9 studio canvas ──
  const renderPreview = (tpl, textOverrides = {}, preset = 'stage') => {
    if (!tpl) return null;

    // Deep clone / merge text overrides into layers
    const mergedLayers = {};
    for (const [key, val] of Object.entries(tpl.layers || {})) {
      if (val && typeof val === 'object') {
        mergedLayers[key] = { ...val };
      } else {
        mergedLayers[key] = { text: val };
      }
    }
    for (const [key, val] of Object.entries(textOverrides)) {
      if (mergedLayers[key]) {
        mergedLayers[key] = { ...mergedLayers[key], text: val };
      } else {
        mergedLayers[key] = { text: val };
      }
    }

    const mergedGfx = { ...tpl, layers: mergedLayers };
    const effectiveScale = previewScale(tpl, preset);
    const isMini = preset !== 'stage';

    return (
      <div className={`gbx-canvas ${isMini ? 'is-mini' : ''}`}>
        <div className="gbx-canvas-bg" aria-hidden="true">
          <span className="gbx-canvas-grid" />
          <span className="gbx-canvas-glow" />
          <span className="gbx-canvas-slate mono">PVW · 16:9</span>
          <span className="gbx-canvas-frame" />
        </div>
        <BroadcastGraphicItem gfx={mergedGfx} scale={effectiveScale} isPreview={true} />
      </div>
    );
  };

  if (loading) {
    return (
      <div className="gbx-page">
        <PageHeader
          icon={Palette}
          title="Graphics"
          accent="engine"
          description="Broadcast-grade lower thirds, banners, score bugs, tickers and shlokas — previewed live and sent to air in one click."
        />
        <div className="gbx-loading pp-panel">
          <Loader2 size={22} className="spin" />
          <span>Loading graphics engine…</span>
        </div>
      </div>
    );
  }

  const liveCount = liveGraphics.length;
  const selectedMeta = selectedTpl ? (TYPE_META[selectedTpl.type] || { Icon: Type, label: selectedTpl.type, color: '#9aa0aa' }) : null;
  const selectedIsLive = selectedTpl ? liveGraphics.some(g => g.id === selectedTpl.id) : false;

  return (
    <div className="gbx-page">
      <PageHeader
        icon={Palette}
        title="Graphics"
        accent="engine"
        description="Broadcast-grade lower thirds, banners, score bugs, tickers and shlokas — previewed live and sent to air in one click."
        meta={
          <>
            <StatusBadge tone={liveCount > 0 ? 'live' : 'neutral'} pulse={liveCount > 0}>
              {liveCount > 0 ? `${liveCount} graphic${liveCount > 1 ? 's' : ''} on air` : 'Clean feed'}
            </StatusBadge>
            <StatusBadge tone="neutral" dot={false}>{templates.length} templates</StatusBadge>
            <StatusBadge tone={transitionMode === 'cut' ? 'live' : 'accent'} dot={false}>
              {transitionMode === 'cut' ? 'Cut playout' : 'Fade playout'} · {PLAYOUT_DURATIONS.find(d => d.ms === playoutDuration)?.label}
            </StatusBadge>
          </>
        }
        actions={
          <>
            {liveCount > 0 && (
              <button type="button" className="pp-cta-ghost gbx-clear-btn" onClick={hideAllGraphics}>
                <Square size={13} /> Take all off air <span className="mono">({liveCount})</span>
              </button>
            )}
            <button
              type="button"
              className="pp-cta pp-cta-sm"
              onClick={() => openEditor({ name: '', type: 'lower-third', category: 'general', layers: {}, animation: { in: 'fade', out: 'fade', duration: 500 }, duration: 0 })}
            >
              <Plus size={15} /> New template
            </button>
          </>
        }
      />

      {/* ── Master playout strip ── */}
      <section className="gbx-strip pp-panel" aria-label="Playout settings">
        <div className="gbx-strip-group">
          <span className="pp-eyebrow">Transition</span>
          <div className="gbx-seg">
            <button
              type="button"
              className={`gbx-seg-btn ${transitionMode === 'cut' ? 'is-cut' : ''}`}
              onClick={() => setTransitionMode('cut')}
            ><Scissors size={13} /> Cut <em>instant</em></button>
            <button
              type="button"
              className={`gbx-seg-btn ${transitionMode === 'fade' ? 'is-fade' : ''}`}
              onClick={() => setTransitionMode('fade')}
            ><Sparkles size={13} /> Fade <em>smooth</em></button>
          </div>
        </div>

        <div className="gbx-strip-group">
          <span className="pp-eyebrow">Playout duration</span>
          <div className="gbx-dur-row">
            {PLAYOUT_DURATIONS.map(d => (
              <button
                key={d.ms}
                type="button"
                className={`gbx-dur-btn ${playoutDuration === d.ms ? 'is-active' : ''}`}
                onClick={() => setPlayoutDuration(d.ms)}
              >{d.label}</button>
            ))}
          </div>
        </div>

        <div className={`gbx-onair ${liveCount > 0 ? 'is-live' : ''}`}>
          <span className="gbx-onair-dot" />
          <div>
            <strong>{liveCount > 0 ? `${liveCount} graphic${liveCount > 1 ? 's' : ''} on air` : 'Nothing on air'}</strong>
            <span>{liveCount > 0 ? 'Output is carrying graphics' : 'Output is a clean feed'}</span>
          </div>
        </div>
      </section>

      {/* ── Tabs ── */}
      <div className="gbx-tabs" role="tablist" aria-label="Graphics views">
        {[
          { id: 'library', label: 'Library', Icon: Library, count: templates.length },
          { id: 'live', label: 'On Air', Icon: Radio, count: liveCount },
          { id: 'quickplay', label: 'Quick Play', Icon: Zap, count: null },
        ].map(t => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={activeTab === t.id}
            className={`gbx-tab ${activeTab === t.id ? 'is-active' : ''}`}
            onClick={() => setActiveTab(t.id)}
          >
            <t.Icon size={14} />
            <span>{t.label}</span>
            {t.count !== null && <span className="gbx-tab-count mono">{t.count}</span>}
          </button>
        ))}
      </div>

      {/* ═══ 1. LIBRARY ═══ */}
      {activeTab === 'library' && (
        <div className="gbx-library">
          {/* Left: filters + template list */}
          <section className="gbx-list pp-panel">
            <div className="gbx-search">
              <Search size={14} />
              <input
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search templates…"
                aria-label="Search templates"
              />
              {search && (
                <button type="button" className="gbx-search-clear" onClick={() => setSearch('')} aria-label="Clear search"><X size={13} /></button>
              )}
            </div>

            <div className="gbx-cats">
              {CATEGORIES.map(c => (
                <button
                  key={c.id}
                  type="button"
                  className={`gbx-cat ${filterCat === c.id ? 'is-active' : ''}`}
                  onClick={() => setFilterCat(c.id)}
                >
                  <c.Icon size={12} /> {c.label}
                </button>
              ))}
            </div>

            <div className="gbx-list-head">
              <span className="pp-eyebrow">{filterCat === 'all' ? 'All templates' : CAT_LABEL[filterCat]}</span>
              <span className="gbx-list-count mono">{filteredTemplates.length} shown</span>
            </div>

            {filteredTemplates.length === 0 ? (
              <EmptyState
                compact
                icon={Palette}
                title="No templates found"
                description={search ? 'Try a different search or clear the filters.' : 'Create a template to start building your graphics package.'}
                action={<button type="button" className="pp-cta-ghost" onClick={() => { setSearch(''); setFilterCat('all'); }}>Clear filters</button>}
              />
            ) : (
              <div className="gbx-cards">
                {filteredTemplates.map(tpl => {
                  const meta = TYPE_META[tpl.type] || { Icon: Type, label: tpl.type, color: '#9aa0aa' };
                  const isLive = liveGraphics.some(g => g.id === tpl.id);
                  const isSelected = selectedTpl?.id === tpl.id;
                  return (
                    <article
                      key={tpl.id}
                      className={`gbx-card ${isSelected ? 'is-selected' : ''} ${isLive ? 'is-live' : ''}`}
                      onClick={() => setSelectedTpl(tpl)}
                    >
                      <div className="gbx-thumb">
                        {renderPreview(tpl, {}, 'thumb')}
                      </div>
                      <div className="gbx-card-body">
                        <div className="gbx-card-top">
                          <h3>{tpl.name}</h3>
                          {isLive && <span className="gbx-live-chip"><span /> ON AIR</span>}
                        </div>
                        <div className="gbx-card-meta">
                          <span className="gbx-type" style={{ '--type': meta.color }}><meta.Icon size={11} /> {meta.label}</span>
                          <span className="gbx-cat-tag mono">{CAT_LABEL[tpl.category] || tpl.category}</span>
                        </div>
                        <div className="gbx-card-actions">
                          {isLive ? (
                            <button
                              type="button"
                              className="gbx-mini-btn is-off"
                              onClick={e => { e.stopPropagation(); hideGraphic(tpl.id); }}
                            ><Square size={11} /> Take off</button>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="gbx-mini-btn is-cut"
                                onClick={e => { e.stopPropagation(); showGraphic(tpl, {}, 'cut'); }}
                              ><Scissors size={11} /> Cut</button>
                              <button
                                type="button"
                                className="gbx-mini-btn is-fade"
                                onClick={e => { e.stopPropagation(); showGraphic(tpl, {}, 'fade'); }}
                              ><Sparkles size={11} /> Fade</button>
                            </>
                          )}
                          <span className="gbx-card-spacer" />
                          <button
                            type="button"
                            className="pp-icon-btn gbx-card-icon"
                            title="Edit template"
                            aria-label={`Edit ${tpl.name}`}
                            onClick={e => { e.stopPropagation(); openEditor(tpl); }}
                          ><Pencil size={13} /></button>
                          <button
                            type="button"
                            className="pp-icon-btn gbx-card-icon is-danger"
                            title="Delete template"
                            aria-label={`Delete ${tpl.name}`}
                            onClick={e => { e.stopPropagation(); deleteTemplate(tpl.id); }}
                          ><Trash2 size={13} /></button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Right: inspector + playout */}
          <section className="gbx-inspector pp-panel">
            {selectedTpl && selectedMeta ? (
              <>
                <div className="gbx-insp-head">
                  <div className="gbx-insp-title">
                    <span className="gbx-insp-icon" style={{ '--type': selectedMeta.color }}><selectedMeta.Icon size={17} /></span>
                    <div>
                      <span className="pp-eyebrow">Program preview · {selectedMeta.label}</span>
                      <h2>{selectedTpl.name}</h2>
                    </div>
                  </div>
                  {selectedIsLive && <StatusBadge tone="live" pulse>On air</StatusBadge>}
                </div>

                <div className="gbx-stage">
                  {renderPreview(selectedTpl, quickTexts, 'stage')}
                </div>

                <div className="gbx-quick">
                  <div className="gbx-quick-head">
                    <span className="gbx-quick-title"><Pencil size={13} /> Quick edit text layers</span>
                    <span className="gbx-quick-hint">Updates preview live</span>
                  </div>
                  {Object.entries(selectedTpl.layers || {})
                    .filter(([, val]) => (val && typeof val === 'object' && val.text !== undefined) || typeof val === 'string')
                    .map(([key, val]) => {
                      const originalText = val?.text !== undefined ? val.text : (typeof val === 'string' ? val : '');
                      return (
                        <div key={key} className="gbx-field">
                          <label htmlFor={`gbx-text-${key}`}>{key}</label>
                          <input
                            id={`gbx-text-${key}`}
                            type="text"
                            className="pp-input"
                            value={quickTexts[key] ?? originalText}
                            onChange={e => setQuickTexts(prev => ({ ...prev, [key]: e.target.value }))}
                            placeholder={originalText}
                          />
                        </div>
                      );
                    })}
                  {Object.entries(selectedTpl.layers || {}).filter(([, val]) => (val && typeof val === 'object' && val.text !== undefined) || typeof val === 'string').length === 0 && (
                    <p className="gbx-quick-empty">This template has no editable text layers. Use JSON edit to add layers.</p>
                  )}
                </div>

                <div className="gbx-playout">
                  {selectedIsLive ? (
                    <button type="button" className="gbx-play-btn is-off" onClick={() => hideGraphic(selectedTpl.id)}>
                      <Square size={15} /> Take off air
                    </button>
                  ) : (
                    <>
                      <button type="button" className="gbx-play-btn is-cut" onClick={() => showGraphic(selectedTpl, quickTexts, 'cut')}>
                        <Scissors size={15} />
                        <span><strong>Cut on air</strong><em>Instant</em></span>
                      </button>
                      <button type="button" className="gbx-play-btn is-fade" onClick={() => showGraphic(selectedTpl, quickTexts, 'fade')}>
                        <Sparkles size={15} />
                        <span><strong>Auto fade</strong><em>On air</em></span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="pp-icon-btn gbx-json-btn"
                    title="Edit JSON template"
                    aria-label="Edit JSON template"
                    onClick={() => openEditor(selectedTpl)}
                  ><Braces size={16} /></button>
                </div>
              </>
            ) : (
              <div className="gbx-insp-empty">
                <EmptyState
                  icon={Palette}
                  title="Select a template"
                  description="Choose a graphic from the library to preview it, edit its text layers and send it to air."
                />
              </div>
            )}
          </section>
        </div>
      )}

      {/* ═══ 2. ON AIR ═══ */}
      {activeTab === 'live' && (
        <section className="gbx-live-panel pp-panel">
          <div className="gbx-live-head">
            <div>
              <span className="pp-eyebrow">Program output</span>
              <h2>On air <em>right now</em></h2>
            </div>
            <span className="gbx-live-count mono">{liveCount} active</span>
          </div>
          {liveCount === 0 ? (
            <EmptyState
              icon={Radio}
              title="Nothing is on air"
              description="Take any graphic live from the library or use Quick Play for one-touch triggers."
              action={<button type="button" className="pp-cta pp-cta-sm" onClick={() => setActiveTab('library')}><Library size={14} /> Open library</button>}
            />
          ) : (
            <div className="gbx-live-grid">
              {liveGraphics.map(g => {
                const meta = TYPE_META[g.type] || { Icon: Type, label: g.type, color: '#9aa0aa' };
                return (
                  <article key={g.id} className="gbx-live-card">
                    <div className="gbx-live-card-head">
                      <span className="gbx-live-chip"><span /> ON AIR</span>
                      <span className="gbx-type" style={{ '--type': meta.color }}><meta.Icon size={11} /> {meta.label}</span>
                    </div>
                    <h3>{g.name}</h3>
                    <div className="gbx-live-preview">
                      {renderPreview(g, {}, 'live')}
                    </div>
                    <div className="gbx-live-actions">
                      <button type="button" className="gbx-play-btn is-off" onClick={() => hideGraphic(g.id, 'cut')}>
                        <Scissors size={13} /> Cut off
                      </button>
                      <button type="button" className="gbx-play-btn is-fade" onClick={() => hideGraphic(g.id, 'fade')}>
                        <Sparkles size={13} /> Fade out
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ═══ 3. QUICK PLAY ═══ */}
      {activeTab === 'quickplay' && (
        <section className="gbx-quickplay pp-panel">
          <div className="gbx-live-head">
            <div>
              <span className="pp-eyebrow">One-touch triggers</span>
              <h2>Quick play <em>deck</em></h2>
              <p className="gbx-qp-sub">Instantly cut or fade any graphic to air without leaving the deck. Lit cards are currently on air.</p>
            </div>
            <span className="gbx-live-count mono">{templates.length} pads</span>
          </div>
          <div className="gbx-qp-grid">
            {templates.map(tpl => {
              const meta = TYPE_META[tpl.type] || { Icon: Type, label: tpl.type, color: '#9aa0aa' };
              const isLive = liveGraphics.some(g => g.id === tpl.id);
              return (
                <article key={tpl.id} className={`gbx-pad ${isLive ? 'is-live' : ''}`} style={{ '--type': meta.color }}>
                  <div className="gbx-pad-head">
                    <span className="gbx-pad-icon"><meta.Icon size={16} /></span>
                    <div className="gbx-pad-info">
                      <h3>{tpl.name}</h3>
                      <span>{meta.label} · {CAT_LABEL[tpl.category] || tpl.category}</span>
                    </div>
                    {isLive && <span className="gbx-live-chip"><span /> LIVE</span>}
                  </div>
                  <div className="gbx-pad-thumb">{renderPreview(tpl, {}, 'pad')}</div>
                  <div className="gbx-pad-actions">
                    {isLive ? (
                      <button type="button" className="gbx-pad-btn is-off" onClick={() => hideGraphic(tpl.id)}>
                        <Square size={12} /> Take off air
                      </button>
                    ) : (
                      <>
                        <button type="button" className="gbx-pad-btn is-cut" onClick={() => showGraphic(tpl, {}, 'cut')} title="Instant cut to air">
                          <Scissors size={12} /> Cut
                        </button>
                        <button type="button" className="gbx-pad-btn is-fade" onClick={() => showGraphic(tpl, {}, 'fade')} title="Fade to air">
                          <Sparkles size={12} /> Fade
                        </button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* ═══ 4. EDIT / CREATE MODAL ═══ */}
      <Modal
        open={editMode}
        onClose={closeEditor}
        eyebrow={editData.id ? 'Template editor' : 'New template'}
        title={editData.id ? 'Edit graphic' : 'New graphic'}
        size="lg"
        footer={
          <>
            <button type="button" className="pp-cta-ghost" onClick={closeEditor}>Cancel</button>
            <button type="button" className="pp-cta pp-cta-sm" onClick={saveTemplate} disabled={!editData.name?.trim()}>
              {editData.id ? <><Save size={14} /> Save changes</> : <><Plus size={14} /> Create graphic</>}
            </button>
          </>
        }
      >
        <div className="gbx-editor">
          <div className="gbx-editor-grid">
            <div className="pp-field gbx-span-2">
              <label htmlFor="gbx-name">Name</label>
              <input
                id="gbx-name"
                className="pp-input"
                value={editData.name || ''}
                onChange={e => setEditData({ ...editData, name: e.target.value })}
                placeholder="Graphic name"
              />
            </div>
            <div className="pp-field">
              <label htmlFor="gbx-type">Type</label>
              <select id="gbx-type" className="pp-select" value={editData.type || 'lower-third'} onChange={e => setEditData({ ...editData, type: e.target.value })}>
                {Object.entries(TYPE_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </div>
            <div className="pp-field">
              <label htmlFor="gbx-cat">Category</label>
              <select id="gbx-cat" className="pp-select" value={editData.category || 'general'} onChange={e => setEditData({ ...editData, category: e.target.value })}>
                {CATEGORIES.filter(c => c.id !== 'all').map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            <div className="pp-field">
              <label htmlFor="gbx-dur">Duration (ms) <span className="gbx-label-note">0 = persistent</span></label>
              <input id="gbx-dur" className="pp-input mono" type="number" min="0" value={editData.duration || 0} onChange={e => setEditData({ ...editData, duration: parseInt(e.target.value) || 0 })} />
            </div>
          </div>

          <div className="gbx-editor-section">
            <span className="pp-eyebrow">Animation</span>
            <div className="gbx-editor-grid gbx-editor-grid-3">
              <div className="pp-field">
                <label htmlFor="gbx-anim-in">Animate in</label>
                <select id="gbx-anim-in" className="pp-select" value={editData.animation?.in || 'fade'} onChange={e => setEditData({ ...editData, animation: { ...(editData.animation || {}), in: e.target.value } })}>
                  {ANIMATIONS.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
                </select>
              </div>
              <div className="pp-field">
                <label htmlFor="gbx-anim-out">Animate out</label>
                <select id="gbx-anim-out" className="pp-select" value={editData.animation?.out || 'fade'} onChange={e => setEditData({ ...editData, animation: { ...(editData.animation || {}), out: e.target.value } })}>
                  {ANIMATIONS.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
                </select>
              </div>
              <div className="pp-field">
                <label htmlFor="gbx-anim-dur">Anim duration (ms)</label>
                <input id="gbx-anim-dur" className="pp-input mono" type="number" min="0" value={editData.animation?.duration || 500} onChange={e => setEditData({ ...editData, animation: { ...(editData.animation || {}), duration: parseInt(e.target.value) || 500 } })} />
              </div>
            </div>
          </div>

          <div className="gbx-editor-section">
            <div className="gbx-editor-head">
              <span className="pp-eyebrow">Layers <Braces size={11} /></span>
              <button
                type="button"
                className="gbx-format-btn"
                onClick={() => {
                  try {
                    setLayersDraft(JSON.stringify(JSON.parse(layersDraft || '{}'), null, 2));
                    setLayersError('');
                  } catch (e) { setLayersError('Cannot format until the JSON is valid.'); }
                }}
              >Format JSON</button>
            </div>
            <textarea
              className={`gbx-json mono ${layersError ? 'is-invalid' : ''}`}
              spellCheck="false"
              aria-label="Layers JSON"
              value={layersDraft}
              onChange={e => { setLayersDraft(e.target.value); if (layersError) setLayersError(''); }}
            />
            {layersError && (
              <p className="gbx-json-error"><TriangleAlert size={12} /> {layersError}</p>
            )}
            <p className="gbx-json-hint">Each layer is a key with a <code>text</code> or <code>color</code> value. Editable text layers appear in Quick Edit.</p>
          </div>
        </div>
      </Modal>
    </div>
  );
}
