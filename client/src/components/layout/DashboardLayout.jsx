import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { NavLink, useLocation, useNavigate, Outlet } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Search, PanelLeftClose, PanelLeftOpen, Menu, X, ChevronRight, ChevronDown,
  Radio, ExternalLink, LogOut, UserRound, Globe2, MonitorPlay, CircleHelp,
  Command, Bell, Wifi, WifiOff,
} from 'lucide-react';
import { NAV_GROUPS, findNavItem } from '../../navigation';
import { analyticsApi } from '../../api/client';
import CommandPalette from '../ui/CommandPalette';
import { BrandMark, Avatar, Kbd } from '../ui/kit';
import { useToast } from '../ui/Toast';

export default function DashboardLayout() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const [now, setNow] = useState(new Date());
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      const saved = localStorage.getItem('pp_sidebar_collapsed');
      if (saved !== null) return saved === '1';
    } catch (_) { /* storage unavailable */ }
    return typeof window !== 'undefined' && window.innerWidth <= 1040;
  });
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [userMenu, setUserMenu] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [studio, setStudio] = useState({ reachable: true, onAir: null, streams: 0, online: 0 });
  const menuRef = useRef(null);
  const alertsRef = useRef(null);
  const current = findNavItem(location.pathname);
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');

  useEffect(() => {
    const tick = () => setNow(new Date());
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  const loadStudio = useCallback(async () => {
    try {
      const dash = await analyticsApi.dashboard();
      const s = dash?.stats || {};
      setStudio({
        reachable: true,
        onAir: dash?.active_event || null,
        streams: s.active_streams || 0,
        online: s.online_devices || 0,
      });
    } catch (_) {
      setStudio((prev) => ({ ...prev, reachable: false }));
    }
  }, []);

  useEffect(() => {
    loadStudio();
    const id = window.setInterval(loadStudio, 20000);
    return () => window.clearInterval(id);
  }, [loadStudio]);

  useEffect(() => {
    setMobileOpen(false);
    setUserMenu(false);
    setAlertsOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
      if (e.key === 'Escape') { setMobileOpen(false); setUserMenu(false); setAlertsOpen(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const onDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setUserMenu(false);
      if (alertsRef.current && !alertsRef.current.contains(e.target)) setAlertsOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, []);

  const toggleSidebar = () => {
    if (window.innerWidth <= 860) { setMobileOpen((o) => !o); return; }
    setCollapsed((c) => {
      const next = !c;
      try { localStorage.setItem('pp_sidebar_collapsed', next ? '1' : '0'); } catch (_) { /* noop */ }
      return next;
    });
  };

  const timeText = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const dateText = now.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' });

  const alertCount = (!studio.reachable ? 1 : 0) + (studio.onAir ? 0 : 0);
  const navGroups = useMemo(() => NAV_GROUPS, []);

  return (
    <div className={`pp-shell ${collapsed ? 'is-collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}>
      {/* ambient canvas */}
      <div className="pp-ambient" aria-hidden="true">
        <span className="pp-ambient-glow pp-glow-a" />
        <span className="pp-ambient-glow pp-glow-b" />
        <span className="pp-ambient-grid" />
        <span className="pp-ambient-noise" />
      </div>

      <button type="button" className="pp-mobile-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} tabIndex={mobileOpen ? 0 : -1} />

      <aside className="pp-sidebar" aria-label="Primary navigation">
        <div className="pp-brand">
          <button type="button" className="pp-brand-btn" onClick={() => navigate('/dashboard')} aria-label="Pixel Perfect home">
            <BrandMark size={34} />
            <span className="pp-brand-copy">
              <strong>Pixel Perfect</strong>
              <span>Broadcast Studio</span>
            </span>
          </button>
          <button type="button" className="pp-side-collapse" onClick={() => setMobileOpen(false)} aria-label="Close navigation">
            <X size={18} />
          </button>
        </div>

        <button type="button" className="pp-side-search" onClick={() => setPaletteOpen(true)} title="Search (Ctrl+K)">
          <Search size={15} strokeWidth={1.9} />
          <span className="pp-side-label">Search studio…</span>
          <span className="pp-side-kbd"><Kbd>{isMac ? '⌘K' : '⌃K'}</Kbd></span>
        </button>

        <nav className="pp-nav" aria-label="Studio sections">
          {navGroups.map((group) => (
            <div className="pp-nav-group" key={group.id}>
              <div className="pp-nav-group-label"><span>{group.label}</span></div>
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    title={item.label}
                    className={({ isActive }) => `pp-nav-item ${isActive ? 'active' : ''}`}
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && (
                          <motion.span
                            layoutId="pp-nav-active"
                            className="pp-nav-active"
                            transition={{ type: 'spring', stiffness: 520, damping: 42 }}
                          />
                        )}
                        <span className="pp-nav-icon"><Icon size={17} strokeWidth={isActive ? 2.1 : 1.75} /></span>
                        <span className="pp-nav-label">{item.label}</span>
                        {item.path === '/production' && (
                          <span className={`pp-nav-live ${studio.onAir ? 'is-on' : ''}`} title={studio.onAir ? 'On air' : 'Production ready'}>
                            <i />{studio.onAir ? 'LIVE' : 'RDY'}
                          </span>
                        )}
                      </>
                    )}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="pp-side-foot">
          <button type="button" className="pp-side-status" onClick={() => navigate('/production')} title="Open Production">
            <span className={`pp-side-status-dot ${studio.onAir ? 'live' : studio.reachable ? 'ok' : 'off'}`} />
            <span className="pp-side-label pp-side-status-copy">
              <strong>{studio.onAir ? 'On air' : 'Studio online'}</strong>
              <span>{studio.onAir ? (studio.onAir.title || 'Live broadcast') : `${studio.online} cameras · ${studio.streams} streams`}</span>
            </span>
            <span className="pp-side-label pp-side-status-arrow"><ChevronRight size={15} /></span>
          </button>
        </div>
      </aside>

      <div className="pp-main">
        <header className="pp-topbar">
          <div className="pp-topbar-left">
            <button type="button" className="pp-icon-btn pp-menu-btn" onClick={toggleSidebar} aria-label="Toggle navigation">
              <span className="pp-show-mobile"><Menu size={19} /></span>
              <span className="pp-hide-mobile">{collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}</span>
            </button>
            <nav className="pp-crumbs" aria-label="Breadcrumb">
              <span className="pp-crumb-group">{current.group}</span>
              <ChevronRight size={13} />
              <span className="pp-crumb-current"><current.icon size={15} strokeWidth={1.9} />{current.label}</span>
            </nav>
          </div>

          <div className="pp-topbar-right">
            <button type="button" className="pp-top-search" onClick={() => setPaletteOpen(true)} aria-label="Open command palette">
              <Search size={15} strokeWidth={1.9} />
              <span>Jump to…</span>
              <Kbd>{isMac ? '⌘K' : 'Ctrl K'}</Kbd>
            </button>

            <div className="pp-clock" title={now.toLocaleString('en-IN')}>
              <span className="pp-clock-time">{timeText}</span>
              <span className="pp-clock-date">{dateText}</span>
            </div>

            <div className="pp-pop-wrap" ref={alertsRef}>
              <button
                type="button"
                className={`pp-icon-btn ${alertsOpen ? 'is-active' : ''}`}
                onClick={() => setAlertsOpen((o) => !o)}
                aria-label={`Notifications${alertCount ? `, ${alertCount} unread` : ''}`}
                aria-expanded={alertsOpen}
              >
                <Bell size={17} />
                {alertCount > 0 && <span className="pp-notif-dot" />}
              </button>
              <AnimatePresence>
                {alertsOpen && (
                  <motion.div
                    className="pp-popover pp-notif-pop"
                    initial={{ opacity: 0, y: -6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.98 }}
                    transition={{ duration: 0.16 }}
                  >
                    <div className="pp-pop-head">
                      <strong>Studio status</strong>
                      <span className={`pp-status ${studio.reachable ? 'pp-status-on' : 'pp-status-live'}`}><i />{studio.reachable ? 'Connected' : 'Offline'}</span>
                    </div>
                    <div className="pp-notif-list">
                      <div className="pp-notif-item">
                        <span className={`pp-notif-ico ${studio.reachable ? 'ok' : 'warn'}`}>{studio.reachable ? <Wifi size={15} /> : <WifiOff size={15} />}</span>
                        <div>
                          <strong>{studio.reachable ? 'Control server reachable' : 'Control server unreachable'}</strong>
                          <span>{studio.reachable ? 'Socket, REST API and local storage are responding.' : 'Check that the backend is running on port 3001.'}</span>
                        </div>
                      </div>
                      <div className="pp-notif-item">
                        <span className={`pp-notif-ico ${studio.onAir ? 'live' : ''}`}><Radio size={15} /></span>
                        <div>
                          <strong>{studio.onAir ? `On air: ${studio.onAir.title}` : 'No broadcast on air'}</strong>
                          <span>{studio.onAir ? 'Program output is live right now.' : 'Launch an event or open Production when you are ready.'}</span>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="pp-pop-wrap" ref={menuRef}>
              <button type="button" className="pp-user-btn" onClick={() => setUserMenu((o) => !o)} aria-expanded={userMenu} aria-label="Account menu">
                <Avatar name={user?.display_name || user?.username || 'PP'} size={32} />
                <span className="pp-user-copy">
                  <strong>{user?.display_name || user?.username || 'Studio admin'}</strong>
                  <span>{(user?.role || 'super_admin').replaceAll('_', ' ')}</span>
                </span>
                <ChevronDown size={14} className={userMenu ? 'rot' : ''} />
              </button>
              <AnimatePresence>
                {userMenu && (
                  <motion.div
                    className="pp-popover pp-user-pop"
                    initial={{ opacity: 0, y: -6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.98 }}
                    transition={{ duration: 0.16 }}
                  >
                    <div className="pp-user-pop-head">
                      <Avatar name={user?.display_name || 'PP'} size={38} />
                      <div>
                        <strong>{user?.display_name || 'Broadcast Admin'}</strong>
                        <span>@{user?.username || 'admin'} · Local studio mode</span>
                      </div>
                    </div>
                    <div className="pp-pop-divider" />
                    <button type="button" className="pp-pop-item" onClick={() => { setUserMenu(false); navigate('/dashboard'); }}><Command size={15} /><span>Command Center</span></button>
                    <button type="button" className="pp-pop-item" onClick={() => { setUserMenu(false); window.open('/output/pgm', '_blank', 'noopener'); }}><MonitorPlay size={15} /><span>Clean program output</span><ExternalLink size={12} className="pp-pop-end" /></button>
                    <button type="button" className="pp-pop-item" onClick={() => { setUserMenu(false); navigate('/home'); }}><Globe2 size={15} /><span>Viewer lobby</span></button>
                    <button type="button" className="pp-pop-item" onClick={() => { setUserMenu(false); navigate('/settings'); }}><UserRound size={15} /><span>Workspace settings</span></button>
                    <div className="pp-pop-divider" />
                    <button type="button" className="pp-pop-item" onClick={() => { setUserMenu(false); toast.info('Local studio mode — no sign-in required.'); }}><CircleHelp size={15} /><span>About local mode</span></button>
                    <button type="button" className="pp-pop-item pp-pop-danger" onClick={() => { setUserMenu(false); toast.info('Local studio mode — you stay signed in.'); }}><LogOut size={15} /><span>Sign out</span></button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </header>

        <main className="pp-content" id="main-content">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={location.pathname}
              className="pp-page"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            >
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
