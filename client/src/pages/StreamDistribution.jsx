import { useEffect, useState } from 'react';
import {
  RadioTower, Plus, CirclePlay, Users, MessagesSquare, Camera, Link2, Trash2,
  Eye, Activity, Timer, Square, Radio, Globe2, KeyRound, Signal,
} from 'lucide-react';
import { PageHeader, StatusBadge, EmptyState } from '../components/ui/kit';
import Modal from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

/* ═══════════════════════════════════════════════════════════
   STREAM DISTRIBUTION — Multi-Destination Restream
   ═══════════════════════════════════════════════════════════ */

const PLATFORMS = [
  { id: 'youtube', name: 'YouTube Live', icon: CirclePlay, color: '#ff6b63', urlTemplate: 'rtmp://a.rtmp.youtube.com/live2/' },
  { id: 'facebook', name: 'Facebook Live', icon: Users, color: '#6cb8ff', urlTemplate: 'rtmps://live-api-s.facebook.com:443/rtmp/' },
  { id: 'twitch', name: 'Twitch', icon: MessagesSquare, color: '#c9d1e0', urlTemplate: 'rtmp://live.twitch.tv/app/' },
  { id: 'instagram', name: 'Instagram Live', icon: Camera, color: '#ff9d7a', urlTemplate: 'rtmps://live-upload.instagram.com:443/rtmp/' },
  { id: 'custom', name: 'Custom RTMP', icon: Link2, color: '#a4a8b0', urlTemplate: 'rtmp://' },
  { id: 'srt', name: 'SRT Output', icon: RadioTower, color: '#6fe0d0', urlTemplate: 'srt://' },
];

const QUALITY_PRESETS = [
  { id: 'source', label: 'Source (Passthrough)', bitrate: 0, resolution: 'Source' },
  { id: '1080p60', label: '1080p 60fps', bitrate: 8000, resolution: '1920×1080' },
  { id: '1080p30', label: '1080p 30fps', bitrate: 4500, resolution: '1920×1080' },
  { id: '720p60', label: '720p 60fps', bitrate: 4500, resolution: '1280×720' },
  { id: '720p30', label: '720p 30fps', bitrate: 2500, resolution: '1280×720' },
  { id: '480p30', label: '480p 30fps', bitrate: 1500, resolution: '854×480' },
  { id: '360p30', label: '360p 30fps', bitrate: 800, resolution: '640×360' },
];

export default function StreamDistribution() {
  const toast = useToast();
  const [destinations, setDestinations] = useState([
    { id: 'd1', platform: 'youtube', name: 'Main YouTube Channel', streamKey: '****-****-****-****', url: 'rtmp://a.rtmp.youtube.com/live2/', quality: '1080p30', enabled: true, status: 'idle', viewers: 0, bitrate: 0, uptime: 0 },
    { id: 'd2', platform: 'facebook', name: 'Facebook Page', streamKey: '****-****', url: 'rtmps://live-api-s.facebook.com:443/rtmp/', quality: '720p30', enabled: true, status: 'idle', viewers: 0, bitrate: 0, uptime: 0 },
  ]);
  const [showAdd, setShowAdd] = useState(false);
  const [addData, setAddData] = useState({ platform: 'youtube', name: '', streamKey: '', url: '', quality: '1080p30', enabled: true });
  const [globalStatus, setGlobalStatus] = useState('idle'); // idle, live, error
  const [stats, setStats] = useState({ totalViewers: 0, totalBitrate: 0, uptime: 0 });
  const [uptimeCounter, setUptimeCounter] = useState(0);

  // Simulate live stats
  useEffect(() => {
    if (globalStatus !== 'live') return;
    const id = setInterval(() => {
      setUptimeCounter(prev => prev + 1);
      setDestinations(prev => prev.map(d => d.status === 'live' ? {
        ...d,
        viewers: Math.max(0, d.viewers + Math.floor(Math.random() * 10 - 3)),
        bitrate: 2000 + Math.floor(Math.random() * 1000),
        uptime: d.uptime + 1,
      } : d));
    }, 1000);
    return () => clearInterval(id);
  }, [globalStatus]);

  useEffect(() => {
    const totalViewers = destinations.filter(d => d.status === 'live').reduce((sum, d) => sum + d.viewers, 0);
    const totalBitrate = destinations.filter(d => d.status === 'live').reduce((sum, d) => sum + d.bitrate, 0);
    setStats({ totalViewers, totalBitrate, uptime: uptimeCounter });
  }, [destinations, uptimeCounter]);

  const goLive = () => {
    setGlobalStatus('live');
    setUptimeCounter(0);
    setDestinations(prev => prev.map(d => d.enabled ? { ...d, status: 'live', viewers: Math.floor(Math.random() * 50), bitrate: 2500, uptime: 0 } : d));
    toast.success('Restream is live', { title: 'Multiplex started' });
  };

  const stopAll = () => {
    setGlobalStatus('idle');
    setUptimeCounter(0);
    setDestinations(prev => prev.map(d => ({ ...d, status: 'idle', viewers: 0, bitrate: 0, uptime: 0 })));
    toast.info('All restream destinations stopped');
  };

  const toggleDest = (id) => {
    setDestinations(prev => prev.map(d => d.id === id ? { ...d, status: d.status === 'live' ? 'idle' : (globalStatus === 'live' ? 'live' : 'idle'), enabled: d.status === 'live' ? false : true } : d));
  };

  const removeDest = (id) => {
    setDestinations(prev => prev.filter(d => d.id !== id));
    toast.info('Destination removed');
  };

  const openAdd = () => {
    setAddData({ platform: 'youtube', name: '', streamKey: '', url: '', quality: '1080p30', enabled: true });
    setShowAdd(true);
  };

  const addDestination = () => {
    const name = addData.name.trim();
    if (!name) return;
    const platform = PLATFORMS.find(p => p.id === addData.platform);
    setDestinations(prev => [...prev, {
      id: `d-${Date.now()}`, ...addData, name, url: addData.url || platform?.urlTemplate || '', status: 'idle', viewers: 0, bitrate: 0, uptime: 0,
    }]);
    setShowAdd(false);
    setAddData({ platform: 'youtube', name: '', streamKey: '', url: '', quality: '1080p30', enabled: true });
    toast.success(`“${name}” added to restream targets`);
  };

  const formatUptime = (s) => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  };

  const liveCount = destinations.filter(d => d.status === 'live').length;
  const enabledCount = destinations.filter(d => d.enabled).length;

  return (
    <div className="sdx-page">
      <PageHeader
        icon={RadioTower}
        title="Stream"
        accent="distribution"
        description="Multiplex the program feed to YouTube, Facebook, Twitch and any custom RTMP or SRT endpoint — with per-destination health and quality."
        meta={(
          <>
            <StatusBadge tone={globalStatus === 'live' ? 'live' : 'neutral'} pulse={globalStatus === 'live'}>
              {globalStatus === 'live' ? `On air · ${liveCount} live` : 'Restreamer idle'}
            </StatusBadge>
            <StatusBadge tone="accent" dot={false}>{destinations.length} destinations</StatusBadge>
            <StatusBadge tone="neutral">{enabledCount} armed for launch</StatusBadge>
          </>
        )}
        actions={(
          <>
            <button type="button" className="pp-cta-ghost" onClick={openAdd}>
              <Plus size={15} /> Add destination
            </button>
            {globalStatus === 'idle' ? (
              <button
                type="button"
                className="sdx-golive"
                onClick={goLive}
                disabled={enabledCount === 0}
              >
                <Radio size={14} /> Go live
              </button>
            ) : (
              <button type="button" className="sdx-stopall" onClick={stopAll}>
                <Square size={12} fill="currentColor" /> Stop all
              </button>
            )}
          </>
        )}
      />

      {globalStatus === 'live' ? (
        <section className="pp-panel sdx-livebar" aria-live="polite">
          <div className="sdx-livebar-status">
            <span className="sdx-live-pill"><i /> LIVE</span>
            <div>
              <strong>Restreaming now</strong>
              <span>{liveCount} of {destinations.length} destinations receiving program</span>
            </div>
          </div>
          <div className="sdx-livebar-stats">
            <div className="sdx-live-stat">
              <span><Timer size={13} /> Uptime</span>
              <strong className="mono">{formatUptime(stats.uptime)}</strong>
            </div>
            <div className="sdx-live-stat">
              <span><Eye size={13} /> Viewers</span>
              <strong className="mono">{stats.totalViewers.toLocaleString()}</strong>
            </div>
            <div className="sdx-live-stat">
              <span><Activity size={13} /> Total bitrate</span>
              <strong className="mono">{(stats.totalBitrate / 1000).toFixed(1)} <small>Mbps</small></strong>
            </div>
            <div className="sdx-live-stat">
              <span><Globe2 size={13} /> Active outputs</span>
              <strong className="mono">{liveCount}<small> / {destinations.length}</small></strong>
            </div>
          </div>
        </section>
      ) : (
        <section className="pp-panel sdx-idlebar">
          <span className="sdx-idlebar-icon"><Signal size={18} /></span>
          <div className="sdx-idlebar-copy">
            <strong>Ready when you are</strong>
            <span>{enabledCount} {enabledCount === 1 ? 'destination is' : 'destinations are'} armed. Starting the multiplex pushes a clean program feed to every enabled endpoint at its chosen quality.</span>
          </div>
          <span className="sdx-idlebar-hint mono">RTMP · SRT · 1080p60</span>
        </section>
      )}

      {/* Destination Cards */}
      {destinations.length === 0 ? (
        <EmptyState
          icon={RadioTower}
          title="No stream destinations"
          description="Add a platform endpoint to start restreaming your program feed."
          action={<button type="button" className="pp-cta" onClick={openAdd}><Plus size={15} /> Add destination</button>}
        />
      ) : (
        <div className="sdx-grid">
          {destinations.map(d => {
            const platform = PLATFORMS.find(p => p.id === d.platform) || PLATFORMS[4];
            const Icon = platform.icon;
            const isLive = d.status === 'live';
            return (
              <article
                key={d.id}
                className={`pp-panel sdx-card ${isLive ? 'is-live' : ''} ${!d.enabled && !isLive ? 'is-paused' : ''}`}
                style={{ '--plat': platform.color }}
              >
                <div className="sdx-card-top">
                  <span className="sdx-card-icon"><Icon size={18} /></span>
                  <div className="sdx-card-title">
                    <h3>{d.name}</h3>
                    <span>{platform.name}</span>
                  </div>
                  <StatusBadge tone={isLive ? 'live' : 'neutral'} pulse={isLive}>
                    {isLive ? 'Live' : 'Idle'}
                  </StatusBadge>
                </div>

                {isLive && (
                  <div className="sdx-card-stats">
                    <div><span>Viewers</span><strong className="mono">{d.viewers}</strong></div>
                    <div><span>Bitrate</span><strong className="mono">{(d.bitrate / 1000).toFixed(1)}<small> Mbps</small></strong></div>
                    <div><span>Uptime</span><strong className="mono">{formatUptime(d.uptime)}</strong></div>
                  </div>
                )}

                <div className="sdx-card-details">
                  <div><span>Quality</span><strong>{QUALITY_PRESETS.find(q => q.id === d.quality)?.label || d.quality}</strong></div>
                  <div><span><KeyRound size={12} /> Stream key</span><strong className="mono">{(d.streamKey || '').replace(/./g, '•').slice(0, 16) || 'Not set'}</strong></div>
                  <div className="sdx-card-url"><span>Ingest URL</span><strong className="mono">{d.url || platform.urlTemplate}</strong></div>
                </div>

                <div className="sdx-card-actions">
                  <button
                    type="button"
                    className={`sdx-dest-toggle ${isLive ? 'is-stop' : ''}`}
                    onClick={() => toggleDest(d.id)}
                  >
                    {isLive ? <><Square size={11} fill="currentColor" /> Stop</> : <><CirclePlay size={14} /> Start</>}
                  </button>
                  <span className="sdx-card-state mono">{isLive ? 'Encoding' : d.enabled ? 'Armed' : 'Bypassed'}</span>
                  <button type="button" className="sdx-card-del" onClick={() => removeDest(d.id)} aria-label={`Remove ${d.name}`} title="Remove destination">
                    <Trash2 size={14} />
                  </button>
                </div>
              </article>
            );
          })}

          <button type="button" className="sdx-add-card" onClick={openAdd}>
            <span className="sdx-add-icon"><Plus size={18} /></span>
            <strong>Add destination</strong>
            <span>YouTube, Facebook, Twitch, custom RTMP or SRT.</span>
          </button>
        </div>
      )}

      {/* Add Destination Modal */}
      <Modal
        open={showAdd}
        onClose={() => setShowAdd(false)}
        eyebrow="Restream target"
        title="Add stream destination"
        size="lg"
        footer={(
          <>
            <button type="button" className="pp-cta-ghost" onClick={() => setShowAdd(false)}>Cancel</button>
            <button type="button" className="pp-cta" onClick={addDestination} disabled={!addData.name.trim()}>
              <Plus size={15} /> Add destination
            </button>
          </>
        )}
      >
        <div className="pp-field">
          <label>Platform</label>
          <div className="sdx-platform-grid" role="group" aria-label="Choose platform">
            {PLATFORMS.map(p => {
              const Icon = p.icon;
              const active = addData.platform === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`sdx-platform ${active ? 'active' : ''}`}
                  style={{ '--plat': p.color }}
                  aria-pressed={active}
                  onClick={() => setAddData({ ...addData, platform: p.id, url: p.urlTemplate })}
                >
                  <Icon size={16} />
                  <span>{p.name}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="pp-form-grid">
          <div className="pp-field">
            <label htmlFor="sdx-name">Destination name</label>
            <input
              id="sdx-name"
              className="pp-input"
              value={addData.name}
              onChange={e => setAddData({ ...addData, name: e.target.value })}
              placeholder="My YouTube Channel"
              autoFocus
            />
          </div>
          <div className="pp-field">
            <label htmlFor="sdx-quality">Quality preset</label>
            <select
              id="sdx-quality"
              className="pp-input"
              value={addData.quality}
              onChange={e => setAddData({ ...addData, quality: e.target.value })}
            >
              {QUALITY_PRESETS.map(q => <option key={q.id} value={q.id}>{q.label}{q.bitrate ? ` (${q.bitrate} kbps)` : ''}</option>)}
            </select>
          </div>
          <div className="pp-field">
            <label htmlFor="sdx-key">Stream key</label>
            <input
              id="sdx-key"
              className="pp-input mono"
              type="password"
              value={addData.streamKey}
              onChange={e => setAddData({ ...addData, streamKey: e.target.value })}
              placeholder="xxxx-xxxx-xxxx-xxxx"
              autoComplete="off"
            />
          </div>
          <div className="pp-field">
            <label htmlFor="sdx-url">Ingest URL</label>
            <input
              id="sdx-url"
              className="pp-input mono"
              value={addData.url}
              onChange={e => setAddData({ ...addData, url: e.target.value })}
              placeholder="rtmp://"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
