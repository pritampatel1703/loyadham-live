import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Camera, CalendarDays, Plus, ExternalLink, MonitorPlay, SlidersHorizontal,
  ToggleLeft, Shuffle, Palette, AudioLines, LayoutGrid, Zap, FolderOpen, Focus, Disc3,
  History, Cable, ScrollText, RadioTower, Globe2, Users, Settings, Activity, Radio,
  Cpu, MemoryStick, Network, Server, ArrowUpRight, Play, Clock3, Wifi, TriangleAlert,
  ChevronRight, CircleDot, Layers, Megaphone, Tv,
} from 'lucide-react';
import { analyticsApi, systemApi, devicesApi, eventsApi } from '../api/client';
import { productionSocket } from '../socket';
import { PageHeader, StatusBadge, EmptyState, SectionLabel } from '../components/ui/kit';
import { Reveal, SpotlightCard, CountUp, GaugeRing, Sparkline, Meter } from '../components/ui/motion';

/* ═══════════════════════════════════════════════════════════
   COMMAND CENTER — studio overview, health and live activity
   ═══════════════════════════════════════════════════════════ */

const formatBytes = (b) => {
  if (!b) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(b) / Math.log(k)));
  return parseFloat((b / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
};

const healthTone = (p) => {
  if (p < 55) return { color: '#4ade80', label: 'Healthy' };
  if (p < 75) return { color: '#ffd166', label: 'Elevated' };
  if (p < 90) return { color: '#ffb454', label: 'High' };
  return { color: '#ff5b52', label: 'Critical' };
};

const QUICK_TOOLS = [
  { label: 'Production', hint: 'Live surface', path: '/production', icon: MonitorPlay },
  { label: 'Switcher Hub', hint: 'Cross-brand bus', path: '/switchers', icon: Shuffle },
  { label: 'vMix Control', hint: 'Remote control', path: '/vmix', icon: SlidersHorizontal },
  { label: 'ATEM', hint: 'Hardware switcher', path: '/atem', icon: ToggleLeft },
  { label: 'Graphics', hint: 'On-air overlays', path: '/graphics', icon: Palette },
  { label: 'Audio Mixer', hint: 'Faders & EQ', path: '/audio', icon: AudioLines },
  { label: 'Media', hint: 'Playout library', path: '/media', icon: FolderOpen },
  { label: 'Streaming', hint: 'Transports & RTMP', path: '/streaming', icon: RadioTower },
];

export default function Dashboard() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [health, setHealth] = useState(null);
  const [devices, setDevices] = useState([]);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [cpuHistory, setCpuHistory] = useState(() => Array.from({ length: 30 }, (_, i) => 18 + (i % 7) * 2));
  const [memHistory, setMemHistory] = useState(() => Array.from({ length: 30 }, (_, i) => 42 + (i % 5) * 2));
  const [now, setNow] = useState(new Date());
  const [alerts, setAlerts] = useState([]);
  const [firstLoad, setFirstLoad] = useState(true);
  const historyReady = useRef(false);

  const loadAll = async () => {
    try {
      const [dash, sys, devs, evts] = await Promise.all([
        analyticsApi.dashboard().catch(() => null),
        systemApi.health().catch(() => null),
        devicesApi.list().catch(() => ({ devices: [] })),
        eventsApi.list().catch(() => ({ events: [] })),
      ]);
      setData(dash);
      setHealth(sys);
      setDevices(devs?.devices || []);
      setEvents(evts?.events || []);

      const nextAlerts = [];
      if (sys?.cpu?.percent >= 85) nextAlerts.push({ tone: 'warn', msg: `CPU usage critical — ${sys.cpu.percent}%` });
      if (sys?.memory?.percent >= 85) nextAlerts.push({ tone: 'warn', msg: `Memory pressure high — ${sys.memory.percent}%` });
      (devs?.devices || []).forEach((d) => {
        if (d.is_online && d.battery_percent >= 0 && d.battery_percent < 20) {
          nextAlerts.push({ tone: 'danger', msg: `${d.name}: battery low (${d.battery_percent}%)` });
        }
      });
      setAlerts(nextAlerts);

      if (sys) {
        const cpu = sys.cpu?.percent || 0;
        const mem = sys.memory?.percent || 0;
        if (!historyReady.current) {
          historyReady.current = true;
          setCpuHistory(Array.from({ length: 30 }, (_, i) => Math.max(2, Math.min(100, cpu - (29 - i) * 1.2 + ((i * 7) % 5) - 2))));
          setMemHistory(Array.from({ length: 30 }, (_, i) => Math.max(2, Math.min(100, mem - (29 - i) * 0.35 + ((i * 5) % 3) - 1))));
        } else {
          setCpuHistory((prev) => [...prev.slice(1), cpu]);
          setMemHistory((prev) => [...prev.slice(1), mem]);
        }
      }
    } catch (e) {
      console.error('[Dashboard] Load error:', e);
    }
    setLoading(false);
    setFirstLoad(false);
  };

  useEffect(() => {
    loadAll();
    productionSocket.connect();
    productionSocket.on('device:online', loadAll);
    productionSocket.on('device:offline', loadAll);
    const dataId = setInterval(loadAll, 5000);
    const clockId = setInterval(() => setNow(new Date()), 1000);
    return () => {
      clearInterval(dataId);
      clearInterval(clockId);
      productionSocket.off('device:online', loadAll);
      productionSocket.off('device:offline', loadAll);
      productionSocket.disconnect();
    };
  }, []);

  const s = data?.stats || {};
  const onlineDevices = useMemo(() => devices.filter((d) => d.is_online), [devices]);
  const offlineDevices = useMemo(() => devices.filter((d) => !d.is_online), [devices]);
  const onlineCount = devices.length ? onlineDevices.length : (s.online_devices || 0);

  const nextEvent = useMemo(() => events
    .filter((e) => e.status === 'scheduled' && e.scheduled_start)
    .sort((a, b) => new Date(a.scheduled_start) - new Date(b.scheduled_start))[0], [events]);
  const activeEvent = useMemo(() => events.find((e) => e.status === 'live') || data?.active_event || null, [events, data]);

  let countdown = null;
  if (nextEvent) {
    const diff = new Date(nextEvent.scheduled_start) - now;
    if (diff > 0) {
      countdown = {
        hrs: Math.floor(diff / 3600000),
        mins: Math.floor((diff % 3600000) / 60000),
        secs: Math.floor((diff % 60000) / 1000),
        title: nextEvent.title,
        date: new Date(nextEvent.scheduled_start).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
      };
    }
  }

  const cpu = health?.cpu?.percent || 0;
  const mem = health?.memory?.percent || 0;
  const cpuTone = healthTone(cpu);
  const memTone = healthTone(mem);
  const recentLogs = data?.recent_logs || [];
  const upcoming = events.filter((e) => e.status === 'scheduled' || e.status === 'live').slice(0, 5);
  const nics = health?.network?.interfaces || [];

  if (loading) {
    return (
      <div className="dash">
        <div className="dash-skeleton">
          <span className="dash-skel dash-skel-title" />
          <div className="dash-top">
            <span className="dash-skel dash-skel-hero" />
            <div className="dash-kpis">
              {[0, 1, 2, 3].map((i) => <span key={i} className="dash-skel dash-skel-kpi" />)}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="dash">
      <PageHeader
        icon={LayoutDashboard}
        title="Studio"
        accent="overview"
        description="Every camera, stream and signal in the building — one calm, live picture."
        meta={(
          <>
            <StatusBadge tone={data ? 'on' : 'live'} pulse={!!data}>
              {data ? 'Control server connected' : 'Control server unreachable'}
            </StatusBadge>
            <span className="dash-meta-note"><Clock3 size={12} /> Updated {now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}</span>
          </>
        )}
        actions={(
          <>
            <button type="button" className="btn btn-sm" onClick={() => window.open('/output/pgm', '_blank', 'noopener')}>
              <ExternalLink size={14} /> Clean feed
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/production')}>
              <Play size={14} /> Open production
            </button>
          </>
        )}
      />

      {alerts.length > 0 && (
        <Reveal className="dash-alerts">
          {alerts.map((a, i) => (
            <div key={i} className={`dash-alert pp-alert-${a.tone}`}>
              <TriangleAlert size={15} />
              <span>{a.msg}</span>
            </div>
          ))}
        </Reveal>
      )}

      {/* ── On air hero + KPI cluster ── */}
      <div className="dash-top">
        <Reveal>
          <SpotlightCard className={`dash-hero pp-panel ${activeEvent ? 'is-live' : ''}`}>
            <div className="dash-hero-glow" aria-hidden="true" />
            <div className="dash-hero-head">
              <span className="dash-hero-kicker">{activeEvent ? 'RadioTower on air' : countdown ? 'Next broadcast' : 'Studio status'}</span>
              {activeEvent ? (
                <StatusBadge tone="live" pulse>LIVE NOW</StatusBadge>
              ) : (
                <StatusBadge tone="accent"><Radio size={11} /> Standby</StatusBadge>
              )}
            </div>

            {activeEvent ? (
              <div className="dash-hero-body">
                <h2 className="dash-hero-title">{activeEvent.title || 'Live broadcast'}</h2>
                <p className="dash-hero-sub">
                  Started {activeEvent.actual_start ? new Date(activeEvent.actual_start).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : 'recently'}
                  {activeEvent.platform ? ` · ${activeEvent.platform}` : ''}
                </p>
                <div className="dash-hero-actions">
                  <button type="button" className="pp-cta" onClick={() => navigate('/production')}><MonitorPlay size={16} /> Open production</button>
                  <button type="button" className="pp-cta pp-cta-ghost" onClick={() => window.open('/output/pgm', '_blank', 'noopener')}><Tv size={16} /> Watch clean feed</button>
                </div>
              </div>
            ) : countdown ? (
              <div className="dash-hero-body">
                <div className="dash-countdown" aria-label={`Starts in ${countdown.hrs} hours ${countdown.mins} minutes`}>
                  {[
                    { n: countdown.hrs, u: 'Hours' },
                    { n: countdown.mins, u: 'Minutes' },
                    { n: countdown.secs, u: 'Seconds' },
                  ].map((b, i) => (
                    <div className="dash-count-unit" key={b.u}>
                      {i > 0 && <span className="dash-count-sep">:</span>}
                      <div className="dash-count-block">
                        <span className="dash-count-num">{String(b.n).padStart(2, '0')}</span>
                        <span className="dash-count-label">{b.u}</span>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="dash-hero-sub dash-hero-next">
                  <strong>{countdown.title}</strong>
                  <span>{countdown.date}</span>
                </p>
              </div>
            ) : (
              <div className="dash-hero-body">
                <h2 className="dash-hero-title dash-hero-idle">The studio is quiet.<br /><em>Ready when you are.</em></h2>
                <p className="dash-hero-sub">Schedule a broadcast or open the production surface to start routing sources.</p>
                <div className="dash-hero-actions">
                  <button type="button" className="pp-cta" onClick={() => navigate('/events')}><Plus size={16} /> Schedule an event</button>
                  <button type="button" className="pp-cta pp-cta-ghost" onClick={() => navigate('/devices')}><Camera size={16} /> Pair a camera</button>
                </div>
              </div>
            )}

            <div className="dash-hero-foot">
              <span><Wifi size={13} /> {health?.network?.hostname || 'local host'}</span>
              <span><Server size={13} /> {health?.uptime?.processFormatted || '—'} uptime</span>
              <span className="dash-hero-foot-end"><CircleDot size={12} /> {health?.platform?.os || 'system'} {health?.platform?.arch || ''}</span>
            </div>
          </SpotlightCard>
        </Reveal>

        <div className="dash-kpis">
          <Reveal delay={0.05}>
            <SpotlightCard className="dash-kpi pp-panel">
              <div className="dash-kpi-top">
                <span className="dash-kpi-icon"><Camera size={17} /></span>
                <span className="dash-kpi-trend">{devices.length ? `${devices.length - onlineDevices.length} offline` : 'fleet'}</span>
              </div>
              <div className="dash-kpi-value"><CountUp value={onlineCount} /><span className="dash-kpi-denom">/ {devices.length}</span></div>
              <div className="dash-kpi-label">Cameras online</div>
              <Meter value={devices.length ? (onlineCount / devices.length) * 100 : 0} color={onlineCount ? 'var(--green)' : 'var(--text-faint)'} />
            </SpotlightCard>
          </Reveal>
          <Reveal delay={0.1}>
            <SpotlightCard className="dash-kpi pp-panel">
              <div className="dash-kpi-top">
                <span className="dash-kpi-icon"><RadioTower size={17} /></span>
                <span className="dash-kpi-trend">{s.active_streams ? 'transmitting' : 'idle'}</span>
              </div>
              <div className="dash-kpi-value"><CountUp value={s.active_streams || 0} /></div>
              <div className="dash-kpi-label">Active streams</div>
              <Meter value={Math.min(100, (s.active_streams || 0) * 25)} color="var(--blue)" />
            </SpotlightCard>
          </Reveal>
          <Reveal delay={0.15}>
            <SpotlightCard className="dash-kpi pp-panel">
              <div className="dash-kpi-top">
                <span className="dash-kpi-icon"><CalendarDays size={17} /></span>
                <span className="dash-kpi-trend">{upcoming.length} upcoming</span>
              </div>
              <div className="dash-kpi-value"><CountUp value={s.total_events || events.length || 0} /></div>
              <div className="dash-kpi-label">Events produced</div>
              <Meter value={Math.min(100, (events.length || 0) * 10)} color="var(--accent)" />
            </SpotlightCard>
          </Reveal>
          <Reveal delay={0.2}>
            <SpotlightCard className="dash-kpi pp-panel">
              <div className="dash-kpi-top">
                <span className="dash-kpi-icon"><Activity size={17} /></span>
                <span className="dash-kpi-trend">{health?.cpu?.cores || 0} cores</span>
              </div>
              <div className="dash-kpi-value"><CountUp value={cpu} suffix="%" /></div>
              <div className="dash-kpi-label">CPU load · {cpuTone.label}</div>
              <Sparkline data={cpuHistory} color={cpuTone.color} height={26} fill={false} />
            </SpotlightCard>
          </Reveal>
        </div>
      </div>

      {/* ── System health ── */}
      <Reveal delay={0.06}>
        <div className="dash-section-head">
          <SectionLabel>System health</SectionLabel>
          <span className="dash-section-note">{health?.uptime?.processFormatted || '—'} process uptime · polling every 5s</span>
        </div>
        <div className="dash-health">
          <SpotlightCard className="dash-health-card pp-panel">
            <div className="dash-health-head">
              <span className="dash-health-name"><Cpu size={15} /> Processor</span>
              <span className="pp-status" style={{ color: cpuTone.color, background: `${cpuTone.color}14`, borderColor: `${cpuTone.color}2e` }}><i />{cpuTone.label}</span>
            </div>
            <div className="dash-health-main">
              <GaugeRing value={cpu} size={94} stroke={8} color={cpuTone.color} label={`CPU ${cpu}%`}>
                <span className="dash-gauge-num"><CountUp value={cpu} /><small>%</small></span>
              </GaugeRing>
              <div className="dash-health-stats">
                <div><span>Model</span><strong title={health?.cpu?.model || ''}>{health?.cpu?.model || '—'}</strong></div>
                <div><span>Cores</span><strong>{health?.cpu?.cores || 0} @ {health?.cpu?.speed ? `${(health.cpu.speed / 1000).toFixed(1)} GHz` : '—'}</strong></div>
              </div>
            </div>
            <Sparkline data={cpuHistory} color={cpuTone.color} height={40} />
          </SpotlightCard>

          <SpotlightCard className="dash-health-card pp-panel">
            <div className="dash-health-head">
              <span className="dash-health-name"><MemoryStick size={15} /> Memory</span>
              <span className="pp-status" style={{ color: memTone.color, background: `${memTone.color}14`, borderColor: `${memTone.color}2e` }}><i />{memTone.label}</span>
            </div>
            <div className="dash-health-main">
              <GaugeRing value={mem} size={94} stroke={8} color={memTone.color} label={`Memory ${mem}%`}>
                <span className="dash-gauge-num"><CountUp value={mem} /><small>%</small></span>
              </GaugeRing>
              <div className="dash-health-stats">
                <div><span>In use</span><strong>{formatBytes(health?.memory?.used || 0)}</strong></div>
                <div><span>Installed</span><strong>{formatBytes(health?.memory?.total || 0)}</strong></div>
              </div>
            </div>
            <Sparkline data={memHistory} color={memTone.color} height={40} />
          </SpotlightCard>

          <SpotlightCard className="dash-health-card pp-panel">
            <div className="dash-health-head">
              <span className="dash-health-name"><Network size={15} /> Network</span>
              <span className="pp-status pp-status-neutral"><i />{nics.length} interface{nics.length === 1 ? '' : 's'}</span>
            </div>
            <div className="dash-nic-list">
              {nics.length === 0 && <div className="dash-nic-row"><span>No interfaces detected</span></div>}
              {nics.slice(0, 3).map((nic, i) => (
                <div key={i} className="dash-nic-row">
                  <span className="dash-nic-name">{typeof nic === 'string' ? nic : nic.name}</span>
                  <code>{typeof nic === 'string' ? '—' : nic.ip || '—'}</code>
                </div>
              ))}
            </div>
            <div className="dash-nic-foot">
              <span>Host</span><strong>{health?.network?.hostname || '—'}</strong>
            </div>
          </SpotlightCard>

          <SpotlightCard className="dash-health-card pp-panel">
            <div className="dash-health-head">
              <span className="dash-health-name"><Server size={15} /> Control server</span>
              <StatusBadge tone={health ? 'on' : 'live'}>{health ? 'Online' : 'Unreachable'}</StatusBadge>
            </div>
            <div className="dash-kv-list">
              <div><span>Node.js runtime</span><code>{health?.platform?.nodeVersion || '—'}</code></div>
              <div><span>Platform</span><code>{health?.platform?.os || '—'} / {health?.platform?.arch || '—'}</code></div>
              <div><span>Process uptime</span><code>{health?.uptime?.processFormatted || '—'}</code></div>
              <div><span>System uptime</span><code>{health?.uptime?.systemFormatted || '—'}</code></div>
            </div>
          </SpotlightCard>
        </div>
      </Reveal>

      {/* ── Quick tools ── */}
      <Reveal delay={0.06}>
        <div className="dash-section-head">
          <SectionLabel>Jump back in</SectionLabel>
          <button type="button" className="dash-link" onClick={() => navigate('/settings')}>Configure workspace <ChevronRight size={13} /></button>
        </div>
        <div className="dash-tools">
          {QUICK_TOOLS.map((t) => {
            const Icon = t.icon;
            return (
              <button key={t.path} type="button" className="dash-tool" onClick={() => navigate(t.path)}>
                <span className="dash-tool-icon"><Icon size={18} strokeWidth={1.7} /></span>
                <span className="dash-tool-copy">
                  <strong>{t.label}</strong>
                  <span>{t.hint}</span>
                </span>
                <ArrowUpRight size={15} className="dash-tool-arrow" />
              </button>
            );
          })}
        </div>
      </Reveal>

      {/* ── Fleet · Activity · Upcoming ── */}
      <div className="dash-bottom">
        <Reveal className="pp-panel dash-list-panel">
          <div className="dash-list-head">
            <div>
              <h3>Device fleet</h3>
              <p>{onlineCount} online · {devices.length - onlineCount > 0 ? `${devices.length - onlineCount} offline` : 'all accounted for'}</p>
            </div>
            <button type="button" className="pp-icon-btn" onClick={() => navigate('/devices')} aria-label="Open devices"><ArrowUpRight size={16} /></button>
          </div>
          <div className="dash-fleet">
            {devices.length === 0 ? (
              <EmptyState compact icon={Camera} title="No cameras paired" description="Pair a phone or encoder to bring sources online." action={<button type="button" className="btn btn-sm btn-primary" onClick={() => navigate('/devices')}><Plus size={14} /> Pair camera</button>} />
            ) : devices.slice(0, 7).map((d) => (
              <button key={d.id} type="button" className="dash-fleet-row" onClick={() => navigate('/devices')}>
                <span className={`dash-fleet-dot ${d.is_online ? 'on' : 'off'}`} />
                <span className="dash-fleet-avatar"><Camera size={15} /></span>
                <span className="dash-fleet-copy">
                  <strong>{d.name || d.label || 'Camera'}</strong>
                  <span>{d.device_model || d.group_name || 'Default group'}{d.ip_address ? ` · ${d.ip_address}` : ''}</span>
                </span>
                {d.tally_state === 'program' && <span className="dash-tally pgm">PGM</span>}
                {d.tally_state === 'preview' && <span className="dash-tally pvw">PVW</span>}
                {d.battery_percent >= 0 && <span className="dash-fleet-batt">{d.battery_percent}%</span>}
                <span className={`dash-fleet-state ${d.is_online ? 'on' : 'off'}`}>{d.is_online ? 'Online' : 'Offline'}</span>
              </button>
            ))}
          </div>
        </Reveal>

        <Reveal delay={0.05} className="pp-panel dash-list-panel">
          <div className="dash-list-head">
            <div>
              <h3>Live activity</h3>
              <p>Server events as they happen</p>
            </div>
            <span className="dash-live-tag"><i /> Streaming</span>
          </div>
          <div className="dash-activity">
            {recentLogs.length === 0 ? (
              <EmptyState compact icon={Activity} title="All quiet" description="Activity will appear here as cameras connect and broadcasts run." />
            ) : recentLogs.slice(0, 8).map((log, i) => (
              <div key={i} className="dash-activity-row">
                <span className={`dash-log-type t-${log.type || 'info'}`}>{log.type || 'info'}</span>
                <span className="dash-activity-msg">{log.message}</span>
                <time>{new Date(log.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</time>
              </div>
            ))}
          </div>
        </Reveal>

        <Reveal delay={0.1} className="pp-panel dash-list-panel">
          <div className="dash-list-head">
            <div>
              <h3>Upcoming events</h3>
              <p>Next on the run of show</p>
            </div>
            <button type="button" className="pp-icon-btn" onClick={() => navigate('/events')} aria-label="Open events"><ArrowUpRight size={16} /></button>
          </div>
          <div className="dash-upcoming">
            {upcoming.length === 0 ? (
              <EmptyState compact icon={CalendarDays} title="Nothing scheduled" description="Create an event to plan your next broadcast." action={<button type="button" className="btn btn-sm" onClick={() => navigate('/events')}><Plus size={14} /> New event</button>} />
            ) : upcoming.map((e) => (
              <button key={e.id} type="button" className="dash-event" onClick={() => navigate('/events')}>
                <span className="dash-event-date">
                  <strong>{e.scheduled_start ? new Date(e.scheduled_start).getDate() : '—'}</strong>
                  <span>{e.scheduled_start ? new Date(e.scheduled_start).toLocaleDateString('en-IN', { month: 'short' }) : 'TBD'}</span>
                </span>
                <span className="dash-event-copy">
                  <strong>{e.title}</strong>
                  <span>{e.scheduled_start ? new Date(e.scheduled_start).toLocaleString('en-IN', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : 'Time to be decided'}</span>
                </span>
                <StatusBadge tone={e.status === 'live' ? 'live' : 'info'} dot={e.status === 'live'}>{e.status === 'live' ? 'LIVE' : e.status}</StatusBadge>
              </button>
            ))}
          </div>
        </Reveal>
      </div>

      <div className="dash-foot">
        <span>Pixel Perfect Studio · v2.0</span>
        <span>{health?.platform?.os || '—'} {health?.platform?.arch || ''} · Node {health?.platform?.nodeVersion || '—'}</span>
      </div>
    </div>
  );
}
