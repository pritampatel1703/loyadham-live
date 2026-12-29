import { useEffect, useMemo, useState } from 'react';
import { Chart, registerables } from 'chart.js';
import { Line } from 'react-chartjs-2';
import {
  LineChart, Activity, Camera, History, Gauge, Timer, Signal, BatteryCharging,
  Monitor, RefreshCw, TrendingUp, Radio, Table2,
} from 'lucide-react';
import { analyticsApi } from '../api/client';
import { PageHeader, StatusBadge, EmptyState } from '../components/ui/kit';
import { Reveal, SpotlightCard, CountUp, Sparkline, Meter, Segmented } from '../components/ui/motion';

Chart.register(...registerables);

const chartOpts = (unit = '') => ({
  responsive: true,
  maintainAspectRatio: false,
  animation: { duration: 350 },
  interaction: { mode: 'index', intersect: false },
  plugins: {
    legend: { display: false },
    tooltip: {
      backgroundColor: '#171a20', borderColor: 'rgba(255,255,255,0.12)', borderWidth: 1,
      titleColor: '#a4a8b0', bodyColor: '#f3f1ea', padding: 10, displayColors: false,
      titleFont: { family: 'Geist Mono', size: 10 }, bodyFont: { family: 'Geist Mono', size: 12 },
      callbacks: { label: (ctx) => `${ctx.parsed.y} ${unit}` },
    },
  },
  scales: {
    x: { display: false, grid: { display: false } },
    y: {
      beginAtZero: true,
      grid: { color: 'rgba(255,255,255,0.055)' },
      border: { display: false },
      ticks: { color: '#737882', font: { size: 10, family: 'Geist Mono' }, maxTicksLimit: 4, padding: 8 },
    },
  },
});

function series(snapshots, key, color, rgb, unit, max = 100) {
  const values = snapshots.slice(-30).map((s) => Number(s[key]) || 0);
  return {
    values,
    latest: values.length ? values[values.length - 1] : 0,
    peak: values.length ? Math.max(...values) : 0,
    avg: values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0,
    data: {
      labels: values.map((_, i) => i),
      datasets: [{
        data: values,
        borderColor: color,
        backgroundColor: (ctx) => {
          const { chart } = ctx;
          const { ctx: c, chartArea } = chart;
          if (!chartArea) return `rgba(${rgb},0.12)`;
          const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
          g.addColorStop(0, `rgba(${rgb},0.24)`);
          g.addColorStop(1, `rgba(${rgb},0)`);
          return g;
        },
        fill: true,
        tension: 0.42,
        pointRadius: 0,
        pointHoverRadius: 4,
        pointHoverBackgroundColor: color,
        pointHoverBorderColor: '#0b0c0f',
        pointHoverBorderWidth: 2,
        borderWidth: 2,
      }],
    },
    opts: chartOpts(unit),
  };
}

export default function Analytics() {
  const [realtime, setRealtime] = useState(null);
  const [history, setHistory] = useState([]);
  const [tab, setTab] = useState('realtime');
  const [updated, setUpdated] = useState(new Date());
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const [r, h] = await Promise.all([
        analyticsApi.realtime().catch(() => null),
        analyticsApi.history('', 60).catch(() => ({ snapshots: [] })),
      ]);
      setRealtime(r);
      setHistory(h.snapshots || []);
      setUpdated(new Date());
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); const id = setInterval(load, 8000); return () => clearInterval(id); }, []);

  const o = realtime?.overview || {};
  const bitrate = useMemo(() => series(history, 'bitrate', '#d3ff4f', '211,255,79', 'kbps'), [history]);
  const fps = useMemo(() => series(history, 'fps', '#4ade80', '74,222,128', 'fps'), [history]);
  const latency = useMemo(() => series(history, 'latency_ms', '#ffb454', '255,180,84', 'ms'), [history]);
  const deviceRows = realtime?.devices || [];
  const hasSamples = history.length > 0;

  const tabs = [
    { value: 'realtime', label: 'Real-time', icon: Activity },
    { value: 'devices', label: 'Devices', icon: Camera, count: deviceRows.length },
    { value: 'history', label: 'History', icon: History, count: history.length },
  ];

  const charts = [
    { key: 'bitrate', label: 'Bitrate', icon: Signal, unit: 'kbps', s: bitrate, hint: 'Aggregate uplink across online devices' },
    { key: 'fps', label: 'Frame rate', icon: Gauge, unit: 'fps', s: fps, hint: 'Mean delivery frame rate' },
    { key: 'latency', label: 'Latency', icon: Timer, unit: 'ms', s: latency, hint: 'Glass-to-glass round trip' },
  ];

  return (
    <div className="an-page">
      <PageHeader
        icon={LineChart}
        title="Signal"
        accent="analytics"
        description="Watch bitrate, frame rate and latency move in real time. Samples refresh every eight seconds."
        meta={(
          <>
            <StatusBadge tone="on" pulse>Live telemetry</StatusBadge>
            <span className="dash-meta-note"><RefreshCw size={12} /> Updated {updated.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}</span>
          </>
        )}
        actions={(
          <button type="button" className="btn btn-sm" onClick={load}><RefreshCw size={14} /> Refresh now</button>
        )}
      />

      <div className="an-tabs">
        <Segmented options={tabs} value={tab} onChange={setTab} ariaLabel="Analytics view" />
      </div>

      {tab === 'realtime' && (
        <div className="an-realtime">
          <div className="an-kpis">
            <Reveal>
              <SpotlightCard className="an-kpi pp-panel">
                <div className="an-kpi-head"><span className="an-kpi-icon lime"><Camera size={17} /></span><span className="an-kpi-tag">Online now</span></div>
                <div className="an-kpi-value"><CountUp value={o.online_devices || 0} /></div>
                <div className="an-kpi-foot"><span>Online devices</span><Meter value={o.total_devices ? (o.online_devices / o.total_devices) * 100 : 0} color="var(--accent)" /></div>
              </SpotlightCard>
            </Reveal>
            <Reveal delay={0.05}>
              <SpotlightCard className="an-kpi pp-panel">
                <div className="an-kpi-head"><span className="an-kpi-icon green"><Radio size={17} /></span><span className="an-kpi-tag">Transmitting</span></div>
                <div className="an-kpi-value"><CountUp value={o.active_streams || 0} /></div>
                <div className="an-kpi-foot"><span>Active streams</span><Meter value={Math.min(100, (o.active_streams || 0) * 25)} color="var(--green)" /></div>
              </SpotlightCard>
            </Reveal>
            <Reveal delay={0.1}>
              <SpotlightCard className="an-kpi pp-panel">
                <div className="an-kpi-head"><span className="an-kpi-icon blue"><Monitor size={17} /></span><span className="an-kpi-tag">Registered</span></div>
                <div className="an-kpi-value"><CountUp value={o.total_devices || 0} /></div>
                <div className="an-kpi-foot"><span>Total devices</span><Meter value={Math.min(100, (o.total_devices || 0) * 10)} color="var(--blue)" /></div>
              </SpotlightCard>
            </Reveal>
            <Reveal delay={0.15}>
              <SpotlightCard className="an-kpi pp-panel">
                <div className="an-kpi-head"><span className="an-kpi-icon amber"><TrendingUp size={17} /></span><span className="an-kpi-tag">{history.length} samples</span></div>
                <div className="an-kpi-value"><CountUp value={latency.latest} /><small>ms</small></div>
                <div className="an-kpi-foot"><span>Current latency</span><Meter value={Math.min(100, latency.latest)} color="var(--orange)" /></div>
              </SpotlightCard>
            </Reveal>
          </div>

          <div className="an-charts">
            {charts.map((c, i) => {
              const Icon = c.icon;
              return (
                <Reveal key={c.key} delay={0.05 + i * 0.05}>
                  <SpotlightCard className="an-chart pp-panel">
                    <div className="an-chart-head">
                      <div className="an-chart-title">
                        <span className="an-chart-icon"><Icon size={15} /></span>
                        <div>
                          <h3>{c.label}</h3>
                          <p>{c.hint}</p>
                        </div>
                      </div>
                      <div className="an-chart-live">
                        <strong>{c.s.latest.toLocaleString('en-IN')} <small>{c.unit}</small></strong>
                        <span>peak {c.s.peak.toLocaleString('en-IN')} · avg {c.s.avg.toFixed(1)}</span>
                      </div>
                    </div>
                    <div className="an-chart-canvas">
                      {hasSamples ? <Line data={c.s.data} options={c.s.opts} /> : (
                        <div className="an-chart-waiting">
                          <Sparkline data={c.s.values.length ? c.s.values : [0, 0]} color={c.key === 'bitrate' ? 'var(--accent)' : c.key === 'fps' ? 'var(--green)' : 'var(--orange)'} height={72} max={c.key === 'fps' ? 60 : undefined} />
                          <span>Waiting for telemetry samples — the line appears after the first report.</span>
                        </div>
                      )}
                    </div>
                    <div className="an-chart-foot">
                      <span><i style={{ background: c.key === 'bitrate' ? 'var(--accent)' : c.key === 'fps' ? 'var(--green)' : 'var(--orange)' }} /> Last 30 samples</span>
                      <span>Rendered live · no cache</span>
                    </div>
                  </SpotlightCard>
                </Reveal>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'devices' && (
        <Reveal className="pp-panel an-table-panel">
          <div className="an-table-head">
            <div>
              <h3>Per-device telemetry</h3>
              <p>Latest reported bitrate, frame rate, battery and signal for every active device.</p>
            </div>
            <span className="an-table-count">{deviceRows.length} reporting</span>
          </div>
          {deviceRows.length === 0 ? (
            <EmptyState compact icon={Camera} title="No devices reporting" description="Once a camera goes online its live telemetry will show up here." />
          ) : (
            <div className="table-wrap an-table-wrap">
              <table className="an-table">
                <thead>
                  <tr><th>Device</th><th>Bitrate</th><th>Frame rate</th><th>Latency</th><th>Battery</th><th>Signal</th><th>Resolution</th></tr>
                </thead>
                <tbody>
                  {deviceRows.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <div className="an-dev-cell">
                          <span className="an-dev-avatar"><Camera size={14} /></span>
                          <strong>{d.name}</strong>
                        </div>
                      </td>
                      <td className="mono">{d.bitrate} kbps</td>
                      <td className="mono">{d.fps} fps</td>
                      <td className="mono">—</td>
                      <td>
                        <span className={`an-pill ${d.battery < 20 ? 'bad' : d.battery < 0 ? 'muted' : 'good'}`}>
                          <BatteryCharging size={12} /> {d.battery >= 0 ? `${d.battery}%` : '—'}
                        </span>
                      </td>
                      <td>
                        <span className="an-signal">
                          <span className="an-signal-bar"><i style={{ width: `${Math.max(0, Math.min(100, d.signal || 0))}%` }} /></span>
                          <span className="mono">{d.signal >= 0 ? `${d.signal}%` : '—'}</span>
                        </span>
                      </td>
                      <td className="mono">{d.resolution || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Reveal>
      )}

      {tab === 'history' && (
        <Reveal className="pp-panel an-table-panel">
          <div className="an-table-head">
            <div>
              <h3>Telemetry history</h3>
              <p>The last {Math.min(50, history.length)} recorded samples, newest first.</p>
            </div>
            <span className="an-table-count"><Table2 size={13} /> {history.length} samples</span>
          </div>
          {history.length === 0 ? (
            <EmptyState compact icon={History} title="No history yet" description="Historical samples are collected as telemetry arrives from your devices." />
          ) : (
            <div className="table-wrap an-table-wrap">
              <table className="an-table">
                <thead>
                  <tr><th>Recorded</th><th>Device</th><th>Bitrate</th><th>FPS</th><th>Latency</th><th>Packet loss</th><th>Battery</th></tr>
                </thead>
                <tbody>
                  {history.slice(0, 50).map((s, i) => (
                    <tr key={s.id || i}>
                      <td className="mono an-time">{new Date(s.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}</td>
                      <td><code className="an-device-id">{s.device_id?.slice(0, 8) || '—'}</code></td>
                      <td className="mono">{Number(s.bitrate || 0).toLocaleString('en-IN')} kbps</td>
                      <td className="mono">{s.fps ?? '—'}</td>
                      <td className="mono">{s.latency_ms ?? '—'} ms</td>
                      <td className="mono">{s.packet_loss ?? 0}%</td>
                      <td className="mono">{s.battery_percent >= 0 ? `${s.battery_percent}%` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Reveal>
      )}
    </div>
  );
}
