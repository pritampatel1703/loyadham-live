import { useEffect, useId, useRef, useState } from 'react';
import { motion, useMotionValue, useReducedMotion, useSpring } from 'motion/react';

/* ─────────────────────────────────────────────────────────────
   Motion primitives
   Small, composable interaction pieces in the spirit of React Bits
   and MotionSites: restrained entrances, magnetic controls, pointer
   spotlights and live counters — all reduced-motion aware.
   ───────────────────────────────────────────────────────────── */

export function Reveal({ children, delay = 0, y = 14, className = '', once = true, style, ...rest }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      style={style}
      initial={reduce ? { opacity: 1 } : { opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once, margin: '-40px' }}
      transition={{ duration: 0.5, delay, ease: [0.22, 1, 0.36, 1] }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

export function SpotlightCard({ children, className = '', ...rest }) {
  const ref = useRef(null);
  const onMove = (e) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`);
    el.style.setProperty('--my', `${e.clientY - r.top}px`);
  };
  return (
    <div ref={ref} onPointerMove={onMove} className={`pp-spotlight ${className}`} {...rest}>
      {children}
    </div>
  );
}

export function Magnetic({ children, strength = 0.22, className = '' }) {
  const reduce = useReducedMotion();
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const sx = useSpring(x, { stiffness: 260, damping: 22, mass: 0.5 });
  const sy = useSpring(y, { stiffness: 260, damping: 22, mass: 0.5 });

  const move = (e) => {
    if (reduce) return;
    const r = e.currentTarget.getBoundingClientRect();
    x.set((e.clientX - (r.left + r.width / 2)) * strength);
    y.set((e.clientY - (r.top + r.height / 2)) * strength);
  };
  const leave = () => { x.set(0); y.set(0); };

  return (
    <motion.div className={`pp-magnetic ${className}`} style={{ x: sx, y: sy }} onPointerMove={move} onPointerLeave={leave}>
      {children}
    </motion.div>
  );
}

export function CountUp({ value = 0, decimals = 0, prefix = '', suffix = '', duration = 750, className = '' }) {
  const target = Number.isFinite(Number(value)) ? Number(value) : 0;
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? target : 0);
  const fromRef = useRef(reduce ? target : 0);

  useEffect(() => {
    if (reduce) { setShown(target); fromRef.current = target; return; }
    const from = fromRef.current;
    let raf;
    const start = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(from + (target - from) * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
      else fromRef.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration, reduce]);

  const text = decimals > 0
    ? shown.toFixed(decimals)
    : Math.round(shown).toLocaleString('en-IN');
  return <span className={`pp-count ${className}`}>{prefix}{text}{suffix}</span>;
}

export function GaugeRing({ value = 0, size = 86, stroke = 7, color = 'var(--accent)', track = 'rgba(255,255,255,0.08)', children, label }) {
  const id = useId().replace(/:/g, '');
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const reduce = useReducedMotion();
  return (
    <div className="pp-gauge" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label || `${Math.round(v)} percent`}>
        <defs>
          <linearGradient id={`g-${id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.65" />
            <stop offset="100%" stopColor={color} />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <motion.circle
          cx={size / 2} cy={size / 2} r={r} fill="none"
          stroke={`url(#g-${id})`} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          initial={reduce ? false : { strokeDashoffset: c }}
          animate={{ strokeDashoffset: c - (c * v) / 100 }}
          transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }}
        />
      </svg>
      <div className="pp-gauge-center">{children}</div>
    </div>
  );
}

function smoothPath(points) {
  if (!points.length) return '';
  if (points.length < 3) return points.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ');
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${c1x},${c1y} ${c2x},${c2y} ${p2[0]},${p2[1]}`;
  }
  return d;
}

export function Sparkline({ data = [], color = 'var(--accent)', height = 46, max = 100, min = 0, fill = true, className = '' }) {
  const id = useId().replace(/:/g, '');
  const w = 240;
  const h = height;
  const pad = 3;
  const values = data.length ? data : [0, 0];
  const span = Math.max(1, max - min);
  const pts = values.map((val, i) => {
    const x = (i / Math.max(1, values.length - 1)) * w;
    const y = pad + (1 - (Math.max(min, Math.min(max, Number(val) || 0)) - min) / span) * (h - pad * 2);
    return [x, y];
  });
  const line = smoothPath(pts);
  const area = `${line} L${w},${h} L0,${h} Z`;
  return (
    <svg className={`pp-sparkline ${className}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={`sf-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill && <path d={area} fill={`url(#sf-${id})`} />}
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      {pts.length > 0 && <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="2.6" fill={color} />}
    </svg>
  );
}

export function Meter({ value = 0, color = 'var(--accent)', height = 6, className = '' }) {
  return (
    <div className={`pp-meter ${className}`} style={{ height }} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)}>
      <motion.span
        style={{ background: color }}
        initial={{ width: 0 }}
        animate={{ width: `${Math.max(0, Math.min(100, value))}%` }}
        transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
      />
    </div>
  );
}

export function Toggle({ checked, onChange, label, disabled = false, size = 'md' }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={!!checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange?.(!checked)}
      className={`pp-toggle pp-toggle-${size} ${checked ? 'is-on' : ''}`}
    >
      <motion.span
        layout
        transition={{ type: 'spring', stiffness: 620, damping: 36 }}
        className="pp-toggle-thumb"
      />
    </button>
  );
}

export function Segmented({ options = [], value, onChange, size = 'md', ariaLabel = 'View options' }) {
  return (
    <div className={`pp-segmented pp-segmented-${size}`} role="tablist" aria-label={ariaLabel}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            className={`pp-segmented-item ${active ? 'active' : ''}`}
            onClick={() => onChange?.(opt.value)}
          >
            {active && <motion.span layoutId={`seg-${ariaLabel}`} className="pp-segmented-pill" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
            {opt.icon && <opt.icon size={14} strokeWidth={1.9} />}
            <span>{opt.label}</span>
            {opt.count != null && <em>{opt.count}</em>}
          </button>
        );
      })}
    </div>
  );
}
