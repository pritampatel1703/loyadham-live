import { useEffect, useMemo, useState } from 'react';
import {
  RadioTower, Radio, ListVideo, Network, RefreshCw, Activity, Antenna, Globe2,
  Server, MonitorPlay, ShieldCheck, Clock3, Gauge, Signal, ArrowUpRight, Router, Layers,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { streamsApi } from '../api/client';
import { PageHeader, StatusBadge, EmptyState } from '../components/ui/kit';
import { Reveal, SpotlightCard, CountUp, Segmented, Sparkline, Meter } from '../components/ui/motion';

const STATUS_TONE = { idle: 'info', connecting: 'warn', live: 'live', error: 'neutral', ended: 'neutral' };

const INFRA = [
  {
    title: 'WebRTC', tag: 'Active', tone: 'on', icon: Antenna,
    description: 'Primary low-latency browser camera transport (Chrome / Safari, no app). Tunnel carries HTTPS signaling only.',
    facts: [['Protocol', 'WebRTC (DTLS-SRTP)'], ['Signaling', 'Auth Socket.IO (WSS)'], ['NAT traversal', 'Twilio NTS TURN · TCP/TLS 443']],
    accent: 'lime',
  },
  {
    title: 'SRT', tag: 'Architecture ready', tone: 'warn', icon: ShieldCheck,
    description: 'Secure Reliable Transport for contribution feeds over unreliable networks.',
    facts: [['State', 'Planned'], ['Listener', 'Not bound'], ['Recovery', 'ARQ buffer designed']],
    accent: 'amber',
  },
  {
    title: 'MediaMTX', tag: 'Optional', tone: 'neutral', icon: Server,
    description: 'Multi-protocol media server for RTSP, RTMP, HLS and WebRTC restreaming.',
    facts: [['Role', 'Edge relay'], ['Protocols', 'RTSP · RTMP · HLS'], ['Deployment', 'Optional sidecar']],
    accent: 'blue',
  },
  {
    title: 'NDI', tag: 'Planned', tone: 'neutral', icon: Layers,
    description: 'Network Device Interface for LAN-based production and switcher inputs.',
    facts: [['State', 'Roadmap'], ['Discovery', 'mDNS'], ['Direction', 'Send & receive']],
    accent: 'violet',
  },
];

const fmtUptime = (sec = 0) => {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m ${Math.floor(s % 60)}s`;
};

export default function Streaming() {
  const navigate = useNavigate();
  const [streams, setStreams] = useState([]);
  const [allCount, setAllCount] = useState(null);
  const [tab, setTab] = useState('active');
  const [loading, setLoading] = useState(true);

  const load = () => {
    streamsApi.list(tab === 'active')
      .then((d) => { setStreams(d.streams || []); setLoading(false); })
      .catch(() => setLoading(false));
  };
  useEffect(() => {
    setLoading(true);
    load();
    const id = setInterval(load, 10000);
    return () => clearInterval(id);
  }, [tab]);

  useEffect(() => {
    streamsApi.list(false).then((d) => setAllCount((d.streams || []).length)).catch(() => {});
  }, []);

  const summary = useMemo(() => ({
    live: streams.filter((s) => s.status === 'live').length,
    bitrate: streams.reduce((acc, s) => acc + (Number(s.bitrate) || 0), 0),
    avgFps: streams.length ? Math.round(streams.reduce((acc, s) => acc + (Number(s.fps) || 0), 0) / streams.length) : 0,
    protocols: [...new Set(streams.map((s) => s.protocol).filter(Boolean))],
  }), [streams]);

  const tabs = [
    { value: 'active', label: 'Active', icon: Radio },
    { value: 'all', label: 'All streams', icon: ListVideo, count: allCount ?? undefined },
    { value: 'infra', label: 'Infrastructure', icon: Network },
  ];

  const emptyState = (
    <EmptyState
      icon={RadioTower}
      title={tab === 'active' ? 'Nothing is transmitting right now' : 'No streams recorded yet'}
      description={tab === 'active'
        ? 'When an event goes live or an encoder connects, its transport health will appear here.'
        : 'Streams are logged automatically as encoders connect and events launch.'}
      action={<button type="button" className="btn btn-primary" onClick={() => navigate('/events')}>Open run of show</button>}
    />
  );

  return (
    <div className="st-page">
      <PageHeader
        icon={RadioTower}
        title="RadioTower"
        accent="delivery"
        description="Active transports, stream health and the infrastructure moving pictures out of the studio."
        meta={(
          <>
            <StatusBadge tone={summary.live ? 'live' : 'neutral'} pulse={summary.live > 0}>{summary.live ? `${summary.live} live` : 'Standby'}</StatusBadge>
            <span className="dash-meta-note"><Clock3 size={12} /> Polls every 10 seconds</span>
          </>
        )}
        actions={(
          <>
            <button type="button" className="btn btn-sm" onClick={() => navigate('/devices')}><Antenna size={14} /> Pair mobile camera</button>
            <button type="button" className="btn btn-sm" onClick={load}><RefreshCw size={14} /> Refresh</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/restream')}><Globe2 size={14} /> Restream destinations</button>
          </>
        )}
      />

      <div className="st-toolbar">
        <Segmented options={tabs} value={tab} onChange={setTab} ariaLabel="Streaming view" />
        {tab !== 'infra' && (
          <div className="st-mini-stats">
            <span><i className="dot live" /> {summary.live} live</span>
            <span><Gauge size={13} /> {summary.bitrate.toLocaleString('en-IN')} kbps</span>
            <span><Activity size={13} /> {summary.avgFps} fps avg</span>
          </div>
        )}
      </div>

      {tab === 'infra' ? (
        <div className="st-infra-grid">
          {INFRA.map((item, i) => {
            const Icon = item.icon;
            return (
              <Reveal key={item.title} delay={i * 0.05}>
                <SpotlightCard className={`st-infra pp-panel st-infra-${item.accent}`}>
                  <div className="st-infra-head">
                    <span className="st-infra-icon"><Icon size={19} strokeWidth={1.7} /></span>
                    <StatusBadge tone={item.tone}>{item.tag}</StatusBadge>
                  </div>
                  <h3>{item.title}</h3>
                  <p>{item.description}</p>
                  <dl className="st-infra-facts">
                    {item.facts.map(([k, v]) => (
                      <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
                    ))}
                  </dl>
                </SpotlightCard>
              </Reveal>
            );
          })}
        </div>
      ) : loading ? (
        <div className="pp-panel st-loading"><span className="dash-skel st-skel" /><span className="dash-skel st-skel" /><span className="dash-skel st-skel" /></div>
      ) : streams.length === 0 ? emptyState : (
        <Reveal className="pp-panel an-table-panel">
          <div className="an-table-head">
            <div>
              <h3>{tab === 'active' ? 'Active transports' : 'All streams'}</h3>
              <p>Live health metrics reported by the streaming subsystem.</p>
            </div>
            <span className="an-table-count"><Signal size={13} /> {streams.length} streams</span>
          </div>
          <div className="table-wrap an-table-wrap">
            <table className="an-table st-table">
              <thead>
                <tr>
                  <th>Stream</th><th>Protocol</th><th>Status</th><th>Resolution</th><th>FPS</th>
                  <th>Bitrate</th><th>Latency</th><th>Loss</th><th>Uptime</th>
                </tr>
              </thead>
              <tbody>
                {streams.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <div className="an-dev-cell">
                        <span className="an-dev-avatar"><RadioTower size={14} /></span>
                        <code className="an-device-id">{s.id.slice(0, 8)}…</code>
                      </div>
                    </td>
                    <td><span className="badge badge-info">{s.protocol || '—'}</span></td>
                    <td><StatusBadge tone={STATUS_TONE[s.status] || 'neutral'} pulse={s.status === 'live'}>{s.status || 'unknown'}</StatusBadge></td>
                    <td className="mono">{s.resolution || '—'}</td>
                    <td className="mono">{s.fps ?? '—'}</td>
                    <td className="mono">{Number(s.bitrate || 0).toLocaleString('en-IN')} <small>kbps</small></td>
                    <td className="mono">{s.latency_ms ?? '—'} <small>ms</small></td>
                    <td className="mono"><span className={Number(s.packet_loss) > 2 ? 'st-loss bad' : 'st-loss'}>{s.packet_loss ?? 0}%</span></td>
                    <td className="mono">{fmtUptime(s.uptime_seconds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="st-table-foot">
            <span><MonitorPlay size={13} /> Program output is served at <code>/output/pgm</code></span>
            <button type="button" className="dash-link" onClick={() => window.open('/output/pgm', '_blank', 'noopener')}>Open clean feed <ArrowUpRight size={13} /></button>
          </div>
        </Reveal>
      )}
    </div>
  );
}
