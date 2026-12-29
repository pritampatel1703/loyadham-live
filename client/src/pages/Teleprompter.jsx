import { useEffect, useRef, useState } from 'react';
import {
  ScrollText, Play, Pause, RotateCcw, Minus, Plus, FlipHorizontal2, Type,
  Palette, FileText, Pencil, Keyboard, BookOpen, Scroll, Gauge,
} from 'lucide-react';
import { PageHeader, StatusBadge, EmptyState, Kbd } from '../components/ui/kit';
import Modal from '../components/ui/Modal';

/* ═══════════════════════════════════════════════════════════
   TELEPROMPTER — Script Feed for On-Camera Talent
   ═══════════════════════════════════════════════════════════ */

const DEFAULT_SCRIPTS = [
  { id: 'script-1', title: 'Welcome Script', text: 'नमस्ते और स्वागत है आपका इस विशेष प्रसारण में। \n\nWelcome to today\'s special broadcast from Loyadham.\n\nWe are honored to have you join us for this auspicious occasion. Please stay tuned as we begin our program.\n\nThanks to all our volunteers and technical crew for making this broadcast possible.\n\nLet us begin with a prayer...', cuePoints: [0, 3, 6] },
  { id: 'script-2', title: 'Closing Script', text: 'Thank you for watching today\'s broadcast.\n\nWe hope you were blessed and inspired by today\'s program.\n\nPlease join us again next week for another special event.\n\nJay Swaminarayan!\n\nजय स्वामिनारायण!', cuePoints: [0, 4] },
];

const SHORTCUTS = [
  { keys: ['Space'], label: 'Play / pause scroll' },
  { keys: ['↑'], label: 'Speed up' },
  { keys: ['↓'], label: 'Slow down' },
  { keys: ['Home'], label: 'Jump to top' },
  { keys: ['End'], label: 'Jump to bottom' },
];

export default function Teleprompter() {
  const [scripts, setScripts] = useState(DEFAULT_SCRIPTS);
  const [activeScript, setActiveScript] = useState(DEFAULT_SCRIPTS[0]);
  const [scrollSpeed, setScrollSpeed] = useState(2);
  const [isScrolling, setIsScrolling] = useState(false);
  const [mirror, setMirror] = useState(false);
  const [fontSize, setFontSize] = useState(48);
  const [textColor, setTextColor] = useState('#ffffff');
  const [bgColor, setBgColor] = useState('#000000');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editScript, setEditScript] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [editText, setEditText] = useState('');
  const scrollRef = useRef(null);
  const scrollTimerRef = useRef(null);

  useEffect(() => {
    if (isScrolling && scrollRef.current) {
      scrollTimerRef.current = setInterval(() => {
        if (scrollRef.current) {
          scrollRef.current.scrollTop += scrollSpeed;
          // Stop at bottom
          if (scrollRef.current.scrollTop >= scrollRef.current.scrollHeight - scrollRef.current.clientHeight - 1) {
            setIsScrolling(false);
          }
        }
      }, 50);
    } else {
      clearInterval(scrollTimerRef.current);
    }
    return () => clearInterval(scrollTimerRef.current);
  }, [isScrolling, scrollSpeed]);

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      if (e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); setIsScrolling(prev => !prev); }
      if (e.key === 'ArrowUp') { e.preventDefault(); setScrollSpeed(prev => Math.min(prev + 0.5, 10)); }
      if (e.key === 'ArrowDown') { e.preventDefault(); setScrollSpeed(prev => Math.max(prev - 0.5, 0.5)); }
      if (e.key === 'Home') { e.preventDefault(); if (scrollRef.current) scrollRef.current.scrollTop = 0; }
      if (e.key === 'End') { e.preventDefault(); if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const resetScroll = () => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    setIsScrolling(false);
  };

  const selectScript = (s) => {
    setActiveScript(s);
    resetScroll();
  };

  const openNew = () => {
    setEditScript(null);
    setEditTitle('');
    setEditText('');
    setEditorOpen(true);
  };

  const openEdit = (s) => {
    setEditScript(s);
    setEditTitle(s.title);
    setEditText(s.text);
    setEditorOpen(true);
  };

  const saveScript = () => {
    if (!editTitle.trim()) return;
    if (editScript) {
      const updated = { ...editScript, title: editTitle.trim(), text: editText };
      setScripts(prev => prev.map(s => s.id === editScript.id ? updated : s));
      setActiveScript(prev => (prev?.id === editScript.id ? updated : prev));
    } else {
      const fresh = { id: `script-${Date.now()}`, title: editTitle.trim(), text: editText, cuePoints: [] };
      setScripts(prev => [...prev, fresh]);
      setActiveScript(fresh);
      resetScroll();
    }
    setEditorOpen(false);
    setEditScript(null);
    setEditTitle('');
    setEditText('');
  };

  const lines = activeScript ? activeScript.text.split('\n') : [];

  return (
    <div className="tpx-page">
      <PageHeader
        icon={ScrollText}
        title="Teleprompter"
        accent="stage"
        description="Feed scripts to on-camera talent with smooth auto-scroll, mirror mode and live type controls. Space toggles scroll at any time."
        meta={(
          <>
            <StatusBadge tone={isScrolling ? 'live' : 'neutral'} pulse={isScrolling}>
              {isScrolling ? 'Scrolling' : 'Paused'}
            </StatusBadge>
            <StatusBadge tone="accent" dot={false}>{scripts.length} scripts</StatusBadge>
            <StatusBadge tone="neutral">{scrollSpeed.toFixed(1)}× · {fontSize}px</StatusBadge>
          </>
        )}
        actions={(
          <button type="button" className="pp-cta pp-cta-sm" onClick={openNew}>
            <Plus size={15} /> New script
          </button>
        )}
      />

      <section className="pp-panel tpx-deck" aria-label="Prompter controls">
        <div className="tpx-transport">
          <button
            type="button"
            className={`tpx-play ${isScrolling ? 'is-stop' : ''}`}
            onClick={() => setIsScrolling(v => !v)}
            aria-pressed={isScrolling}
          >
            {isScrolling ? <Pause size={16} /> : <Play size={16} />}
            {isScrolling ? 'Pause scroll' : 'Start scroll'}
          </button>
          <button type="button" className="pp-cta-ghost tpx-reset" onClick={resetScroll}>
            <RotateCcw size={14} /> Reset
          </button>
        </div>

        <div className="tpx-deck-divider" aria-hidden="true" />

        <div className="tpx-speed">
          <div className="tpx-control-head">
            <span><Gauge size={13} /> Scroll speed</span>
            <strong className="mono">{scrollSpeed.toFixed(1)}×</strong>
          </div>
          <div className="tpx-range-row">
            <span>Slow</span>
            <input
              type="range"
              min="0.5"
              max="10"
              step="0.5"
              value={scrollSpeed}
              onChange={e => setScrollSpeed(parseFloat(e.target.value))}
              aria-label="Scroll speed"
              style={{ '--fill': `${((scrollSpeed - 0.5) / 9.5) * 100}%` }}
            />
            <span>Fast</span>
          </div>
        </div>

        <div className="tpx-deck-divider" aria-hidden="true" />

        <div className="tpx-display-controls">
          <button
            type="button"
            className={`mvx-chip ${mirror ? 'is-on' : ''}`}
            aria-pressed={mirror}
            onClick={() => setMirror(v => !v)}
            title="Mirror text for beam-splitter glass"
          >
            <FlipHorizontal2 size={14} />
            <span>Mirror</span>
            <i className="mvx-chip-dot" />
          </button>

          <div className="tpx-font">
            <Type size={14} />
            <button type="button" className="tpx-step" onClick={() => setFontSize(prev => Math.max(prev - 4, 16))} aria-label="Decrease font size"><Minus size={13} /></button>
            <span className="mono">{fontSize}px</span>
            <button type="button" className="tpx-step" onClick={() => setFontSize(prev => Math.min(prev + 4, 120))} aria-label="Increase font size"><Plus size={13} /></button>
          </div>

          <div className="tpx-colors">
            <Palette size={14} />
            <label className="tpx-swatch" title="Text colour" style={{ '--swatch': textColor }}>
              <input type="color" value={textColor} onChange={e => setTextColor(e.target.value)} aria-label="Text colour" />
            </label>
            <label className="tpx-swatch" title="Background colour" style={{ '--swatch': bgColor }}>
              <input type="color" value={bgColor} onChange={e => setBgColor(e.target.value)} aria-label="Background colour" />
            </label>
          </div>
        </div>
      </section>

      <div className="tpx-layout">
        <aside className="pp-panel tpx-side" aria-label="Script library">
          <div className="tpx-side-head">
            <div>
              <span className="pp-eyebrow">Library</span>
              <h2>Scripts</h2>
            </div>
            <button type="button" className="pp-icon-btn tpx-add" onClick={openNew} aria-label="Create a new script" title="New script">
              <Plus size={16} />
            </button>
          </div>

          <div className="tpx-script-list">
            {scripts.length === 0 ? (
              <EmptyState
                compact
                icon={FileText}
                title="No scripts yet"
                description="Write your first script to start the prompter."
                action={<button type="button" className="pp-cta pp-cta-sm" onClick={openNew}><Plus size={14} /> New script</button>}
              />
            ) : scripts.map(s => {
              const active = activeScript?.id === s.id;
              return (
                <div key={s.id} className={`tpx-script ${active ? 'active' : ''}`}>
                  <button type="button" className="tpx-script-main" onClick={() => selectScript(s)} aria-pressed={active}>
                    <span className="tpx-script-icon"><FileText size={15} /></span>
                    <span className="tpx-script-copy">
                      <strong>{s.title}</strong>
                      <span>{s.text.split('\n').length} lines · {s.text.trim().split(/\s+/).filter(Boolean).length} words</span>
                    </span>
                    {active && <span className="tpx-script-live" aria-hidden="true"><i /></span>}
                  </button>
                  <button type="button" className="tpx-script-edit" onClick={() => openEdit(s)} aria-label={`Edit ${s.title}`} title="Edit script">
                    <Pencil size={13} />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="tpx-shortcuts">
            <div className="tpx-shortcuts-head"><Keyboard size={13} /> Keyboard shortcuts</div>
            <ul>
              {SHORTCUTS.map(sc => (
                <li key={sc.label}>
                  <span className="tpx-keys">{sc.keys.map(k => <Kbd key={k}>{k}</Kbd>)}</span>
                  <span>{sc.label}</span>
                </li>
              ))}
            </ul>
          </div>
        </aside>

        <section className="pp-panel tpx-stage" aria-label="Prompter display">
          <div className="tpx-stage-bar">
            <div className="tpx-stage-title">
              <span className="tpx-stage-icon"><BookOpen size={15} /></span>
              <div>
                <strong>{activeScript ? activeScript.title : 'No script selected'}</strong>
                <span>{activeScript ? `${lines.length} lines loaded` : 'Pick a script from the library'}</span>
              </div>
            </div>
            <div className="tpx-stage-meta">
              <StatusBadge tone={isScrolling ? 'live' : 'neutral'}>{isScrolling ? 'Rolling' : 'Standby'}</StatusBadge>
              <span className="tpx-stage-readout mono">{scrollSpeed.toFixed(1)}× · {fontSize}px{mirror ? ' · mirror' : ''}</span>
            </div>
          </div>

          <div className="tpx-viewport">
            {activeScript ? (
              <div
                className="tpx-screen"
                style={{ background: bgColor, transform: mirror ? 'scaleX(-1)' : 'none' }}
              >
                <div ref={scrollRef} className="tpx-scroll" style={{ color: textColor, fontSize: `${fontSize}px` }}>
                  <div className="tpx-spacer-top" aria-hidden="true" />
                  {lines.map((line, i) => {
                    const trimmed = line.trim();
                    if (trimmed === '') {
                      return <p key={i} className="tpx-line is-blank" aria-hidden="true">—</p>;
                    }
                    const isCue = trimmed.startsWith('#');
                    return (
                      <p key={i} className={`tpx-line ${isCue ? 'is-cue' : ''}`}>
                        {trimmed.replace(/^#\s*/, '')}
                      </p>
                    );
                  })}
                  <div className="tpx-spacer-bottom" aria-hidden="true" />
                </div>

                <div className="tpx-readline" aria-hidden="true"><span /></div>
                <div className="tpx-fade tpx-fade-top" style={{ background: `linear-gradient(to bottom, ${bgColor}, transparent)` }} aria-hidden="true" />
                <div className="tpx-fade tpx-fade-bottom" style={{ background: `linear-gradient(to top, ${bgColor}, transparent)` }} aria-hidden="true" />
              </div>
            ) : (
              <EmptyState
                icon={ScrollText}
                title="Select a script to begin"
                description="Choose a script from the library or write a new one to load it onto the prompter."
                action={<button type="button" className="pp-cta pp-cta-sm" onClick={openNew}><Plus size={14} /> New script</button>}
              />
            )}
          </div>

          <div className="tpx-stage-foot">
            <span><Scroll size={13} /> Scrolls at {scrollSpeed.toFixed(1)}× · keyboard controls active</span>
            <span className="mono">Read line at 40%</span>
          </div>
        </section>
      </div>

      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        eyebrow={editScript ? 'Edit script' : 'New script'}
        title={editScript ? 'Revise the script' : 'Write a script'}
        size="lg"
        footer={(
          <>
            <button type="button" className="pp-cta-ghost" onClick={() => setEditorOpen(false)}>Cancel</button>
            <button type="button" className="pp-cta" onClick={saveScript} disabled={!editTitle.trim()}>Save script</button>
          </>
        )}
      >
        <div className="pp-field">
          <label htmlFor="tp-title">Script title</label>
          <input
            id="tp-title"
            className="pp-input"
            placeholder="e.g. Opening prayer"
            value={editTitle}
            onChange={e => setEditTitle(e.target.value)}
            autoFocus
            maxLength={80}
          />
        </div>
        <div className="pp-field tpx-editor-field">
          <label htmlFor="tp-text">Script text</label>
          <textarea
            id="tp-text"
            className="pp-textarea"
            rows={12}
            placeholder="Write the on-camera copy… Start a line with # to mark a cue."
            value={editText}
            onChange={e => setEditText(e.target.value)}
          />
          <span className="tpx-editor-hint">Blank lines separate beats. Lines starting with <code>#</code> are emphasised as cues.</span>
        </div>
      </Modal>
    </div>
  );
}
