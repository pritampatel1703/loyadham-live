import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Search, CornerDownLeft, ArrowUp, ArrowDown, ExternalLink, Radio } from 'lucide-react';
import { NAV_ITEMS, QUICK_ACTIONS } from '../../navigation';
import { Kbd } from './kit';

function score(text, q) {
  const t = text.toLowerCase();
  if (t === q) return 0;
  if (t.startsWith(q)) return 1;
  if (t.split(/\s+/).some((w) => w.startsWith(q))) return 2;
  if (t.includes(q)) return 3;
  return 99;
}

export default function CommandPalette({ open, onClose }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const nav = NAV_ITEMS.map((item) => ({ ...item, kind: 'page' }));
    const actions = QUICK_ACTIONS.map((item) => ({ ...item, kind: 'action', icon: item.icon }));
    const all = [...actions, ...nav];
    if (!q) return all;
    return all
      .map((item) => ({
        item,
        s: Math.min(
          score(item.label, q),
          score(item.blurb || '', q) + 1,
          score(item.group || item.hint || '', q) + 2,
          (item.path || '').toLowerCase().includes(q) ? 4 : 99
        ),
      }))
      .filter((x) => x.s < 99)
      .sort((a, b) => a.s - b.s)
      .map((x) => x.item);
  }, [query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActive(0);
      const t = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(t);
    }
  }, [open]);

  useEffect(() => { setActive(0); }, [query]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector(`[data-idx="${active}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const run = (item) => {
    if (!item) return;
    onClose();
    if (item.target === '_blank') window.open(item.path, '_blank', 'noopener,noreferrer');
    else navigate(item.path);
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => results.length ? (i + 1) % results.length : 0); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => results.length ? (i - 1 + results.length) % results.length : 0); }
    else if (e.key === 'Enter') { e.preventDefault(); run(results[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };

  let lastGroup = null;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="pp-cmdk-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
        >
          <motion.div
            className="pp-cmdk"
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            initial={{ opacity: 0, y: -12, scale: 0.975 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 480, damping: 38 }}
            onKeyDown={onKeyDown}
          >
            <div className="pp-cmdk-search">
              <Search size={18} strokeWidth={1.8} />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search pages, tools and actions…"
                aria-label="Search commands"
                spellCheck="false"
                autoComplete="off"
              />
              <Kbd>ESC</Kbd>
            </div>

            <div className="pp-cmdk-list" ref={listRef} role="listbox" aria-label="Results">
              {results.length === 0 && (
                <div className="pp-cmdk-empty">
                  <Radio size={18} />
                  <p>No matches for “{query}”</p>
                  <span>Try “camera”, “stream”, “graphics” or “settings”.</span>
                </div>
              )}
              {results.map((item, i) => {
                const Icon = item.icon;
                const showGroup = query.trim() === '' && item.kind !== lastGroup;
                lastGroup = item.kind;
                return (
                  <div key={`${item.kind}-${item.id || item.path}`}>
                    {showGroup && (
                      <div className="pp-cmdk-group">{item.kind === 'action' ? 'Quick actions' : 'Jump to'}</div>
                    )}
                    <button
                      type="button"
                      data-idx={i}
                      role="option"
                      aria-selected={i === active}
                      className={`pp-cmdk-item ${i === active ? 'active' : ''}`}
                      onMouseMove={() => setActive(i)}
                      onClick={() => run(item)}
                    >
                      <span className="pp-cmdk-icon"><Icon size={17} strokeWidth={1.75} /></span>
                      <span className="pp-cmdk-copy">
                        <strong>{item.label}</strong>
                        <span>{item.blurb || item.hint}</span>
                      </span>
                      {item.target === '_blank'
                        ? <ExternalLink size={14} className="pp-cmdk-go" />
                        : i === active ? <CornerDownLeft size={14} className="pp-cmdk-go" /> : null}
                    </button>
                  </div>
                );
              })}
            </div>

            <footer className="pp-cmdk-foot">
              <span><Kbd><ArrowUp size={11} /></Kbd><Kbd><ArrowDown size={11} /></Kbd> navigate</span>
              <span><Kbd><CornerDownLeft size={11} /></Kbd> open</span>
              <span className="pp-cmdk-count">{results.length} results</span>
            </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
