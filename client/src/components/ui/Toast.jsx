import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';

const ToastCtx = createContext(null);
export const useToast = () => useContext(ToastCtx) || { push: () => {}, success: () => {}, error: () => {}, info: () => {} };

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const seq = useRef(0);

  const dismiss = useCallback((id) => setItems((prev) => prev.filter((t) => t.id !== id)), []);

  const push = useCallback((message, tone = 'info', opts = {}) => {
    const id = ++seq.current;
    setItems((prev) => [...prev.slice(-3), { id, message, tone, title: opts.title }]);
    window.setTimeout(() => dismiss(id), opts.duration ?? 3600);
    return id;
  }, [dismiss]);

  const api = useMemo(() => ({
    push,
    success: (m, o) => push(m, 'success', o),
    error: (m, o) => push(m, 'error', o),
    info: (m, o) => push(m, 'info', o),
  }), [push]);

  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div className="pp-toasts" aria-live="polite" aria-atomic="false">
        <AnimatePresence initial={false}>
          {items.map((t) => {
            const Icon = t.tone === 'success' ? CheckCircle2 : t.tone === 'error' ? AlertTriangle : Info;
            return (
              <motion.div
                key={t.id}
                layout
                initial={{ opacity: 0, y: 16, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, x: 24, scale: 0.97 }}
                transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                className={`pp-toast pp-toast-${t.tone}`}
                role="status"
              >
                <span className="pp-toast-icon"><Icon size={16} /></span>
                <div className="pp-toast-copy">
                  {t.title && <strong>{t.title}</strong>}
                  <span>{t.message}</span>
                </div>
                <button type="button" onClick={() => dismiss(t.id)} aria-label="Dismiss notification"><X size={14} /></button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastCtx.Provider>
  );
}
