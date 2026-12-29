import { Reveal } from './motion';

export function PageHeader({ icon: Icon, title, accent, description, actions, meta, children }) {
  return (
    <header className="pp-pagehead">
      <div className="pp-pagehead-main">
        <div className="pp-pagehead-title">
          {Icon && <span className="pp-pagehead-icon"><Icon size={22} strokeWidth={1.7} /></span>}
          <div>
            <h1>{title}{accent && <> <em>{accent}</em></>}</h1>
            {description && <p>{description}</p>}
          </div>
        </div>
        {meta && <div className="pp-pagehead-meta">{meta}</div>}
      </div>
      {actions && <div className="pp-pagehead-actions">{actions}</div>}
      {children}
    </header>
  );
}

const TONE_CLASS = {
  live: 'pp-status-live',
  danger: 'pp-status-live',
  on: 'pp-status-on',
  success: 'pp-status-on',
  warn: 'pp-status-warn',
  warning: 'pp-status-warn',
  info: 'pp-status-info',
  accent: 'pp-status-accent',
  neutral: 'pp-status-neutral',
  offline: 'pp-status-neutral',
  idle: 'pp-status-neutral',
};

export function StatusBadge({ tone = 'neutral', children, dot = true, pulse = false, className = '' }) {
  return (
    <span className={`pp-status ${TONE_CLASS[tone] || TONE_CLASS.neutral} ${pulse ? 'is-pulsing' : ''} ${className}`}>
      {dot && <i aria-hidden="true" />}
      {children}
    </span>
  );
}

export function EmptyState({ icon: Icon, title, description, action, compact = false }) {
  return (
    <Reveal className={`pp-empty ${compact ? 'pp-empty-compact' : ''}`}>
      {Icon && <span className="pp-empty-icon"><Icon size={22} strokeWidth={1.6} /></span>}
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action && <div className="pp-empty-action">{action}</div>}
    </Reveal>
  );
}

export function SectionLabel({ children, action }) {
  return (
    <div className="pp-section-label">
      <span>{children}</span>
      {action}
    </div>
  );
}

export function Kbd({ children }) {
  return <kbd className="pp-kbd">{children}</kbd>;
}

export function Avatar({ name = 'PP', size = 34, tone = 'accent' }) {
  const initials = String(name).trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || 'PP';
  return (
    <span className={`pp-avatar pp-avatar-${tone}`} style={{ width: size, height: size, fontSize: size * 0.34 }}>
      {initials}
    </span>
  );
}

export function LoyadhamMark({ size = 34, className = '' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" className={className}>
      <circle cx="20" cy="20" r="18.5" stroke="currentColor" strokeOpacity="0.22" />
      <circle cx="20" cy="20" r="14" stroke="currentColor" strokeOpacity="0.14" />
      <path d="M20 8.2c3.1 4.1 4.7 7 4.7 9.9a4.7 4.7 0 1 1-9.4 0c0-2.9 1.6-5.8 4.7-9.9Z" fill="currentColor" />
      <path d="M9.5 26.6c3.4 2.6 6.9 3.9 10.5 3.9s7.1-1.3 10.5-3.9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeOpacity="0.7" />
    </svg>
  );
}

export function BrandMark({ size = 34 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true" className="pp-brandmark">
      <rect width="36" height="36" rx="10" fill="var(--accent)" />
      <path d="M10.5 13V10.5H13.5M25.5 13V10.5H22.5M10.5 23V25.5H13.5M25.5 23V25.5H22.5" stroke="#101300" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="18" cy="18" r="4.2" stroke="#101300" strokeWidth="2.1" />
      <circle cx="18" cy="18" r="1.35" fill="#101300" />
    </svg>
  );
}
