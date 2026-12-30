import { useEffect, useMemo, useState } from 'react';
import {
  Camera, Plus, Search, QrCode, Link2, Trash2, Battery, Wifi, Monitor, Film,
  Gauge, Radio, Layers, ExternalLink, Check, Copy, Smartphone, RotateCcw,
} from 'lucide-react';
import { devicesApi } from '../api/client';
import { productionSocket } from '../socket';
import { PageHeader, StatusBadge, EmptyState } from '../components/ui/kit';
import { Reveal, SpotlightCard, Toggle } from '../components/ui/motion';
import Modal from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

export default function Devices() {
  const toast = useToast();
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ name: '', label: '', group_name: 'Default' });
  const [qrData, setQrData] = useState(null);
  const [filter, setFilter] = useState('');
  const [onlyOnline, setOnlyOnline] = useState(false);
  const [copiedId, setCopiedId] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = () => devicesApi.list().then((d) => setDevices(d.devices || [])).catch(console.error).finally(() => setLoading(false));

  useEffect(() => {
    load();
    productionSocket.connect();
    productionSocket.on('device:online', load);
    productionSocket.on('device:offline', load);
    productionSocket.on('device:heartbeat', load);
    productionSocket.on('device:streaming', load);
    productionSocket.on('device:streaming-stopped', load);
    productionSocket.on('device:created', load);
    productionSocket.on('device:deleted', load);
    const id = setInterval(load, 10000);
    return () => {
      clearInterval(id);
      productionSocket.off('device:online', load);
      productionSocket.off('device:offline', load);
      productionSocket.off('device:heartbeat', load);
      productionSocket.off('device:streaming', load);
      productionSocket.off('device:streaming-stopped', load);
      productionSocket.off('device:created', load);
      productionSocket.off('device:deleted', load);
      productionSocket.disconnect();
    };
  }, []);

  const addDevice = async () => {
    if (!form.name.trim()) { toast.error('Give the device a name first.'); return; }
    setSaving(true);
    try {
      const created = await devicesApi.create({ ...form, name: form.name.trim() });
      setShowAdd(false);
      setForm({ name: '', label: '', group_name: 'Default' });
      await load();
      toast.success(`${form.name.trim()} added to the fleet.`);
      if (created && created.id) showQR(created.id);
    } catch (e) {
      toast.error('Error creating device: ' + e.message);
    } finally {
      setSaving(false);
    }
  };

  const delDevice = async (id, name) => {
    if (confirm(`Delete device "${name}"?`)) {
      try {
        await devicesApi.delete(id);
        await load();
        toast.success('Device removed.');
      } catch (e) {
        toast.error('Error deleting device: ' + e.message);
      }
    }
  };

  const showQR = async (id) => {
    try {
      const d = await devicesApi.qr(id);
      setQrData({ ...d, device_id: id });
    } catch (e) {
      toast.error('Failed to generate QR: ' + e.message);
    }
  };

  const rotateDeviceToken = async (id) => {
    if (!confirm('Rotate this pairing code? Any previously shared link or active camera session for this device will be disconnected immediately.')) return;
    try {
      const d = await devicesApi.rotateToken(id);
      setQrData({ ...d, device_id: id });
      toast.success('Pairing code rotated & old sessions revoked.');
      load();
    } catch (e) {
      toast.error('Failed to rotate code: ' + e.message);
    }
  };

  const copyText = (text, okMsg) => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => toast.success(okMsg)).catch(() => toast.error('Failed to copy.'));
    } else {
      toast.error('Clipboard unavailable.');
    }
  };

  const copyVmixLink = async (id) => {
    try {
      const info = await devicesApi.outputLink(id);
      const url = info.path ? `${window.location.origin}${info.path}` : (info.local_url || info.url);
      const done = () => { setCopiedId(id); window.setTimeout(() => setCopiedId(null), 1800); };
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        done();
        toast.success('Authenticated OBS / vMix link copied', { title: 'Short-lived isolated Browser Source URL (valid 12h)' });
      } else {
        toast.error('Clipboard unavailable.');
      }
    } catch (e) {
      toast.error('Failed to generate output link: ' + e.message);
    }
  };

  const stats = useMemo(() => ({
    online: devices.filter((d) => d.is_online).length,
    groups: new Set(devices.map((d) => d.group_name || 'Default')).size,
    tally: devices.filter((d) => d.tally_state === 'program' || d.tally_state === 'preview').length,
  }), [devices]);

  const filtered = devices.filter((d) => {
    if (onlyOnline && !d.is_online) return false;
    if (!filter) return true;
    const q = filter.toLowerCase();
    return (d.name || '').toLowerCase().includes(q)
      || (d.group_name || '').toLowerCase().includes(q)
      || (d.label || '').toLowerCase().includes(q)
      || (d.device_model || '').toLowerCase().includes(q);
  });

  return (
    <div className="dev-page">
      <PageHeader
        icon={Camera}
        title="Device"
        accent="fleet"
        description="Pair phones and encoders, hand out camera links and keep an eye on every source's health."
        meta={(
          <>
            <StatusBadge tone="neutral"><Layers size={11} /> {devices.length} devices</StatusBadge>
            <StatusBadge tone="on">{stats.online} online</StatusBadge>
            {stats.tally > 0 && <StatusBadge tone="live">{stats.tally} on bus</StatusBadge>}
          </>
        )}
        actions={(
          <>
            <div className="pp-input-icon dev-search">
              <Search size={15} />
              <input className="pp-input" placeholder="Search devices, groups…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search devices" />
            </div>
            <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}><Plus size={15} /> Add device</button>
          </>
        )}
      />

      <Reveal className="dev-toolbar">
        <div className="dev-toolbar-left">
          <span className="dev-count">{filtered.length} of {devices.length} shown</span>
          {stats.tally > 0 && <span className="dev-count-note">{stats.tally} assigned to a tally bus</span>}
        </div>
        <label className="dev-online-toggle">
          <Toggle checked={onlyOnline} onChange={setOnlyOnline} label="Show online devices only" size="sm" />
          <span>Online only</span>
        </label>
      </Reveal>

      {loading ? (
        <div className="dev-grid">
          {[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className="dash-skel dev-skel" />)}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Camera}
          title={devices.length === 0 ? 'No devices in the fleet yet' : 'No devices match those filters'}
          description={devices.length === 0
            ? 'Create a device to get a pairing QR code. Phones and encoders can join the studio in seconds.'
            : 'Try a different name or group, or switch off the online-only filter.'}
          action={devices.length === 0
            ? <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}><Plus size={15} /> Add your first device</button>
            : <button type="button" className="btn" onClick={() => { setFilter(''); setOnlyOnline(false); }}>Clear filters</button>}
        />
      ) : (
        <div className="dev-grid">
          {filtered.map((d, i) => (
            <Reveal key={d.id} delay={Math.min(i * 0.03, 0.2)}>
              <SpotlightCard className={`dev-card pp-panel ${d.tally_state === 'program' ? 'is-pgm' : d.tally_state === 'preview' ? 'is-pvw' : ''}`}>
                <div className="dev-card-tally" aria-hidden="true" />
                <div className="dev-card-head">
                  <span className={`dev-card-avatar ${d.is_online ? 'on' : ''}`}><Camera size={19} strokeWidth={1.7} /></span>
                  <div className="dev-card-title">
                    <h3>{d.name || 'Untitled camera'}</h3>
                    <p>{d.label || d.group_name || 'Default group'}{d.device_model ? ` · ${d.device_model}` : ''}</p>
                  </div>
                  <StatusBadge tone={d.is_streaming ? 'live' : d.is_online ? 'on' : 'neutral'} pulse={Boolean(d.is_streaming)}>
                    {d.is_streaming ? `Live${d.transport_type === 'relay' ? ' · TURN' : d.transport_type ? ' · P2P' : ''}` : d.is_online ? 'Preview' : 'Offline'}
                  </StatusBadge>
                </div>

                <div className="dev-card-tags">
                  <span className="dev-chip"><Layers size={12} /> {d.group_name || 'Default'}</span>
                  {d.tally_state === 'program' && <span className="dev-chip pgm">On program</span>}
                  {d.tally_state === 'preview' && <span className="dev-chip pvw">On preview</span>}
                  {d.network_type && <span className="dev-chip"><Wifi size={12} /> {d.network_type}</span>}
                </div>

                <div className="dev-meta-grid">
                  <div className="dev-meta"><Battery size={15} /><span>Battery</span><strong>{d.battery_percent >= 0 ? `${d.battery_percent}%` : '—'}</strong></div>
                  <div className="dev-meta"><Radio size={15} /><span>Signal</span><strong>{d.signal_quality >= 0 ? `${d.signal_quality}%` : '—'}</strong></div>
                  <div className="dev-meta"><Monitor size={15} /><span>Resolution</span><strong>{d.stream_resolution || '—'}</strong></div>
                  <div className="dev-meta"><Film size={15} /><span>Frame rate</span><strong>{d.stream_fps > 0 ? `${d.stream_fps} fps` : '—'}</strong></div>
                  <div className="dev-meta"><Gauge size={15} /><span>Bitrate</span><strong>{d.stream_bitrate > 0 ? `${d.stream_bitrate} kbps` : '—'}</strong></div>
                  <div className="dev-meta"><Wifi size={15} /><span>Address</span><strong>{d.ip_address || '—'}</strong></div>
                </div>

                {d.tags?.length > 0 && (
                  <div className="dev-tag-row">
                    {d.tags.map((t) => <span key={t} className="badge badge-info">{t}</span>)}
                  </div>
                )}

                <div className="dev-card-actions">
                  <button type="button" className="btn btn-sm" onClick={() => showQR(d.id)}><QrCode size={14} /> QR pair</button>
                  <button type="button" className={`btn btn-sm ${copiedId === d.id ? 'is-copied' : ''}`} onClick={() => copyVmixLink(d.id)}>
                    {copiedId === d.id ? <Check size={14} /> : <Link2 size={14} />}
                    {copiedId === d.id ? 'Copied' : 'OBS / vMix'}
                  </button>
                  <button type="button" className="pp-icon-btn dev-delete" onClick={() => delDevice(d.id, d.name)} aria-label={`Delete ${d.name}`} title="Delete device"><Trash2 size={15} /></button>
                </div>
              </SpotlightCard>
            </Reveal>
          ))}
        </div>
      )}

      <Modal
        open={showAdd}
        onClose={() => setShowAdd(false)}
        eyebrow="Device fleet"
        title="Add a new device"
        footer={(
          <>
            <button type="button" className="btn" onClick={() => setShowAdd(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={addDevice} disabled={saving}><Plus size={15} /> {saving ? 'Creating…' : 'Create device'}</button>
          </>
        )}
      >
        <p className="dev-modal-lead">A pairing QR code is generated immediately after creation so a phone or encoder can join.</p>
        <div className="pp-form-grid">
          <div className="pp-field span-2">
            <label htmlFor="dev-name">Device name</label>
            <input id="dev-name" className="pp-input" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Camera 1 — Main Hall" onKeyDown={(e) => { if (e.key === 'Enter') addDevice(); }} />
          </div>
          <div className="pp-field">
            <label htmlFor="dev-label">Label</label>
            <input id="dev-label" className="pp-input" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="e.g. Wide stage" />
          </div>
          <div className="pp-field">
            <label htmlFor="dev-group">Group</label>
            <input id="dev-group" className="pp-input" value={form.group_name} onChange={(e) => setForm({ ...form, group_name: e.target.value })} placeholder="Default" />
          </div>
        </div>
      </Modal>

      <Modal
        open={!!qrData}
        onClose={() => setQrData(null)}
        eyebrow="Pair a camera"
        title="Scan to join the studio"
        size="sm"
        className="dev-qr-modal"
        footer={<button type="button" className="btn" onClick={() => setQrData(null)}>Done</button>}
      >
        {qrData && (
          <div className="dev-qr">
            <div className="dev-qr-frame">
              <img src={qrData.qr} alt="Pairing QR code" />
            </div>
            <button type="button" className="dev-qr-token" onClick={() => copyText(qrData.pairing_token, 'Pairing token copied')} title="Copy pairing token">
              <span>{qrData.pairing_token}</span>
              <Copy size={13} />
            </button>
            <p className="dev-qr-hint">Scan with your phone camera to open in Chrome or Safari over 4G/5G — no app installation required.</p>
            {qrData.warning && (
              <p className="dev-qr-hint" style={{ color: '#fbbf24' }}>{qrData.warning}</p>
            )}
            {qrData.camera_url && (
              <div className="dev-qr-actions">
                <a href={qrData.camera_url} className="btn btn-primary" target="_blank" rel="noreferrer">
                  <Smartphone size={15} /> Open camera on this device <ExternalLink size={12} />
                </a>
                <button type="button" className="btn btn-sm" onClick={() => copyText(qrData.camera_url, 'Camera link copied')}><Copy size={13} /> Copy camera link</button>
                {qrData.device_id && (
                  <button type="button" className="btn btn-sm" onClick={() => rotateDeviceToken(qrData.device_id)}><RotateCcw size={13} /> Rotate code</button>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
