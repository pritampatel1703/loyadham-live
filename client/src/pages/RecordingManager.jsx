import { useEffect, useState } from 'react';
import {
  Disc3, Circle, Square, SlidersHorizontal, HardDrive, Clapperboard,
  Camera, History, FolderOpen, CheckCircle2, Loader2, CircleAlert, Database,
} from 'lucide-react';
import { PageHeader, StatusBadge, EmptyState, SectionLabel } from '../components/ui/kit';
import { Meter, Toggle } from '../components/ui/motion';
import { useToast } from '../components/ui/Toast';

/* ═══════════════════════════════════════════════════════════
   RECORDING MANAGER — ISO Recording, File Naming, Encoding
   ═══════════════════════════════════════════════════════════ */

const FORMATS = [
  { id: 'mp4', label: 'MP4 (H.264)', ext: '.mp4', codec: 'libx264' },
  { id: 'mov', label: 'MOV (ProRes)', ext: '.mov', codec: 'prores' },
  { id: 'mkv', label: 'MKV (H.265)', ext: '.mkv', codec: 'libx265' },
  { id: 'ts', label: 'MPEG-TS', ext: '.ts', codec: 'libx264' },
];

const QUALITIES = [
  { id: 'proxy', label: 'Proxy (Low)', bitrate: '5 Mbps', resolution: '1280×720' },
  { id: 'standard', label: 'Standard', bitrate: '15 Mbps', resolution: '1920×1080' },
  { id: 'high', label: 'High Quality', bitrate: '35 Mbps', resolution: '1920×1080' },
  { id: 'master', label: 'Master (Max)', bitrate: '65 Mbps', resolution: '3840×2160' },
];

export default function RecordingManager() {
  const toast = useToast();
  const [recordings, setRecordings] = useState([
    { id: 'r1', name: 'Sunday_Service_2025-09-14', status: 'idle', format: 'mp4', quality: 'standard', source: 'PGM', duration: 0, fileSize: 0, startedAt: null, path: 'D:/Recordings/', isoTracks: [] },
  ]);
  const [isoEnabled, setIsoEnabled] = useState(false);
  const [isoSources, setIsoSources] = useState([
    { id: 'iso1', name: 'CAM 1', enabled: true, recording: false },
    { id: 'iso2', name: 'CAM 2', enabled: true, recording: false },
    { id: 'iso3', name: 'CAM 3', enabled: false, recording: false },
    { id: 'iso4', name: 'CAM 4', enabled: false, recording: false },
    { id: 'iso5', name: 'CAM 5', enabled: false, recording: false },
  ]);
  const [settings, setSettings] = useState({
    format: 'mp4', quality: 'standard', path: 'D:/Recordings/',
    namingTemplate: '{event}_{date}_{time}',
    splitDuration: 0, // 0 = no split, in minutes
  });
  const [globalRecording, setGlobalRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [diskSpace, setDiskSpace] = useState({ total: 500 * 1e9, used: 180 * 1e9, free: 320 * 1e9 });

  // Timer for recording
  useEffect(() => {
    if (!globalRecording) return;
    const id = setInterval(() => setElapsed(prev => prev + 1), 1000);
    return () => clearInterval(id);
  }, [globalRecording]);

  // Simulate disk usage
  useEffect(() => {
    if (!globalRecording) return;
    const id = setInterval(() => {
      setDiskSpace(prev => ({
        ...prev,
        used: prev.used + 2000000, // ~2MB/s
        free: prev.free - 2000000,
      }));
    }, 1000);
    return () => clearInterval(id);
  }, [globalRecording]);

  const startRecording = () => {
    setGlobalRecording(true);
    setElapsed(0);
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    setRecordings(prev => {
      const hasIdle = prev.some(r => r.status === 'idle');
      if (hasIdle) {
        return prev.map(r => r.status === 'idle' ? {
          ...r,
          status: 'recording',
          startedAt: now.toISOString(),
          format: settings.format,
          quality: settings.quality,
          path: settings.path,
        } : r);
      }
      return [...prev, {
        id: `r-${Date.now()}`,
        name: `Recording_${stamp}`,
        status: 'recording',
        format: settings.format,
        quality: settings.quality,
        source: 'PGM',
        duration: 0,
        fileSize: 0,
        startedAt: now.toISOString(),
        path: settings.path,
        isoTracks: [],
      }];
    });
    if (isoEnabled) setIsoSources(prev => prev.map(s => s.enabled ? { ...s, recording: true } : s));
    toast.success('Recording started', { title: 'Program + ISO' });
  };

  const stopRecording = () => {
    setGlobalRecording(false);
    setRecordings(prev => prev.map(r => r.status === 'recording'
      ? { ...r, status: 'completed', duration: elapsed, fileSize: elapsed * 2000000 }
      : r));
    setIsoSources(prev => prev.map(s => ({ ...s, recording: false })));
    toast.info('Recording stopped and saved', { title: formatTime(elapsed) });
  };

  const formatTime = (s) => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  };

  const formatBytes = (b) => {
    const gb = b / 1e9;
    return gb >= 1 ? `${gb.toFixed(1)} GB` : `${(b / 1e6).toFixed(0)} MB`;
  };

  const diskPercent = Math.round((diskSpace.used / diskSpace.total) * 100);
  const diskColor = diskPercent > 90 ? '#ff5b52' : diskPercent > 70 ? '#ffb454' : '#d3ff4f';
  const currentFormat = FORMATS.find(f => f.id === settings.format);
  const currentQuality = QUALITIES.find(q => q.id === settings.quality);
  const enabledIso = isoSources.filter(s => s.enabled).length;
  const activeRec = recordings.find(r => r.status === 'recording');

  return (
    <div className="recx-page">
      <PageHeader
        icon={Disc3}
        title="Recording"
        accent="manager"
        description="Capture program and ISO feeds with predictable file naming, encoding presets and live storage headroom."
        meta={(
          <>
            <StatusBadge tone={globalRecording ? 'live' : 'neutral'} pulse={globalRecording}>
              {globalRecording ? `Recording · ${formatTime(elapsed)}` : 'Recorder idle'}
            </StatusBadge>
            <StatusBadge tone="accent" dot={false}>{currentFormat?.label} · {currentQuality?.label}</StatusBadge>
            <StatusBadge tone="neutral">{formatBytes(diskSpace.free)} free</StatusBadge>
          </>
        )}
        actions={!globalRecording ? (
          <button type="button" className="recx-rec-btn is-start" onClick={startRecording}>
            <Circle size={13} fill="currentColor" /> Start recording
          </button>
        ) : (
          <button type="button" className="recx-rec-btn is-stop" onClick={stopRecording}>
            <Square size={12} fill="currentColor" /> Stop recording
          </button>
        )}
      />

      {globalRecording && (
        <section className="pp-panel recx-livebar" aria-live="polite">
          <div className="recx-livebar-main">
            <span className="recx-live-chip"><i /> REC</span>
            <span className="recx-live-timer mono">{formatTime(elapsed)}</span>
            <span className="recx-live-size mono">~{formatBytes(elapsed * 2000000)}</span>
          </div>
          <div className="recx-livebar-meta">
            <span><i className="dot live" /> {activeRec?.name || 'Program recording'}</span>
            <span className="mono">{currentFormat?.label} · {currentQuality?.label} · {currentQuality?.bitrate}</span>
            {isoEnabled && <span className="recx-live-iso"><i className="dot live" /> {enabledIso} ISO tracks</span>}
          </div>
        </section>
      )}

      <div className="recx-layout">
        <div className="recx-col">
          {/* Encoding settings */}
          <section className="pp-panel">
            <div className="recx-panel-head">
              <div className="recx-panel-title">
                <span className="recx-panel-icon"><SlidersHorizontal size={16} /></span>
                <div>
                  <h2>Encoding settings</h2>
                  <p>Applied to the next recording take.</p>
                </div>
              </div>
              {globalRecording && <StatusBadge tone="warn" dot={false}>Locked while recording</StatusBadge>}
            </div>
            <div className="recx-form">
              <div className="recx-field">
                <label htmlFor="rec-format">Container &amp; codec</label>
                <select
                  id="rec-format"
                  className="pp-input"
                  value={settings.format}
                  disabled={globalRecording}
                  onChange={e => setSettings({ ...settings, format: e.target.value })}
                >
                  {FORMATS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
                </select>
                <span className="recx-hint">{currentFormat?.ext} · {currentFormat?.codec}</span>
              </div>
              <div className="recx-field">
                <label htmlFor="rec-quality">Quality preset</label>
                <select
                  id="rec-quality"
                  className="pp-input"
                  value={settings.quality}
                  disabled={globalRecording}
                  onChange={e => setSettings({ ...settings, quality: e.target.value })}
                >
                  {QUALITIES.map(q => <option key={q.id} value={q.id}>{q.label} ({q.bitrate})</option>)}
                </select>
                <span className="recx-hint">{currentQuality?.resolution} · {currentQuality?.bitrate}</span>
              </div>
              <div className="recx-field recx-span-2">
                <label htmlFor="rec-path">Save path</label>
                <div className="pp-input-icon">
                  <FolderOpen size={15} />
                  <input
                    id="rec-path"
                    className="pp-input mono"
                    value={settings.path}
                    onChange={e => setSettings({ ...settings, path: e.target.value })}
                  />
                </div>
              </div>
              <div className="recx-field recx-span-2">
                <label htmlFor="rec-naming">File naming template</label>
                <input
                  id="rec-naming"
                  className="pp-input mono"
                  value={settings.namingTemplate}
                  onChange={e => setSettings({ ...settings, namingTemplate: e.target.value })}
                  disabled={globalRecording}
                />
                <span className="recx-hint">Variables: <code>{'{event}'}</code> <code>{'{date}'}</code> <code>{'{time}'}</code> <code>{'{cam}'}</code></span>
              </div>
              <div className="recx-field">
                <label htmlFor="rec-split">Auto-split (minutes)</label>
                <input
                  id="rec-split"
                  className="pp-input mono"
                  type="number"
                  min="0"
                  value={settings.splitDuration}
                  disabled={globalRecording}
                  onChange={e => setSettings({ ...settings, splitDuration: parseInt(e.target.value, 10) || 0 })}
                />
                <span className="recx-hint">0 keeps one continuous file.</span>
              </div>
              <div className="recx-field">
                <span className="recx-field-label">Sample filename</span>
                <div className="recx-filename mono">
                  {settings.namingTemplate
                    .replace('{event}', 'Sunday_Service')
                    .replace('{date}', '2025-09-14')
                    .replace('{time}', '09-00')
                    .replace('{cam}', 'PGM')}{currentFormat?.ext}
                </div>
              </div>
            </div>
          </section>

          {/* Storage */}
          <section className="pp-panel">
            <div className="recx-panel-head">
              <div className="recx-panel-title">
                <span className="recx-panel-icon"><HardDrive size={16} /></span>
                <div>
                  <h2>Storage</h2>
                  <p>Local recording volume · {settings.path}</p>
                </div>
              </div>
              <StatusBadge tone={diskPercent > 90 ? 'live' : diskPercent > 70 ? 'warn' : 'on'} dot={false}>
                {diskPercent}% used
              </StatusBadge>
            </div>
            <div className="recx-storage">
              <div className="recx-storage-top">
                <div>
                  <span className="pp-eyebrow">Available space</span>
                  <strong className="recx-storage-free mono">{formatBytes(diskSpace.free)}</strong>
                </div>
                <span className="recx-storage-total mono">{formatBytes(diskSpace.total)} volume</span>
              </div>
              <Meter value={diskPercent} color={diskColor} height={8} />
              <div className="recx-storage-stats">
                <div><span>Used</span><strong className="mono">{formatBytes(diskSpace.used)}</strong></div>
                <div><span>Free</span><strong className="mono">{formatBytes(diskSpace.free)}</strong></div>
                <div><span>Write speed</span><strong className="mono">{globalRecording ? '~2.0 MB/s' : 'Standby'}</strong></div>
              </div>
              {diskPercent > 85 && (
                <div className="recx-storage-warn"><CircleAlert size={14} /> Storage is above 85% — archive completed recordings soon.</div>
              )}
            </div>
          </section>
        </div>

        <div className="recx-col">
          {/* ISO Recording */}
          <section className="pp-panel">
            <div className="recx-panel-head">
              <div className="recx-panel-title">
                <span className="recx-panel-icon"><Clapperboard size={16} /></span>
                <div>
                  <h2>ISO recording</h2>
                  <p>Record individual camera sources alongside program.</p>
                </div>
              </div>
              <div className="recx-iso-switch">
                <span className="mono">{isoEnabled ? `${enabledIso} on` : 'Off'}</span>
                <Toggle
                  checked={isoEnabled}
                  onChange={() => setIsoEnabled(v => !v)}
                  disabled={globalRecording}
                  label="Toggle ISO recording"
                />
              </div>
            </div>
            <div className="recx-iso-grid">
              {isoSources.map(s => (
                <div key={s.id} className={`recx-iso ${s.recording ? 'is-recording' : ''} ${s.enabled ? 'is-enabled' : ''}`}>
                  <div className="recx-iso-preview">
                    <Camera size={20} strokeWidth={1.4} />
                    <span className="recx-iso-index mono">{s.name}</span>
                    {s.recording && <span className="recx-iso-rec"><i /> REC</span>}
                  </div>
                  <div className="recx-iso-foot">
                    <span className={`recx-iso-state ${s.enabled ? 'on' : ''}`}>{s.enabled ? 'Armed' : 'Disabled'}</span>
                    <Toggle
                      size="sm"
                      checked={s.enabled}
                      disabled={globalRecording}
                      onChange={() => setIsoSources(prev => prev.map(i => i.id === s.id ? { ...i, enabled: !i.enabled } : i))}
                      label={`Toggle ${s.name} ISO recording`}
                    />
                  </div>
                </div>
              ))}
            </div>
            {!isoEnabled && (
              <p className="recx-iso-note">Turn ISO recording on to arm the selected camera feeds. Choices are locked while recording.</p>
            )}
          </section>

          {/* Recording History */}
          <section className="pp-panel">
            <div className="recx-panel-head">
              <div className="recx-panel-title">
                <span className="recx-panel-icon"><History size={16} /></span>
                <div>
                  <h2>Recording history</h2>
                  <p>{recordings.length} {recordings.length === 1 ? 'take' : 'takes'} on this station.</p>
                </div>
              </div>
            </div>
            {recordings.length === 0 ? (
              <EmptyState
                compact
                icon={Database}
                title="No recordings yet"
                description="Start a recording to build your take history."
              />
            ) : (
              <div className="recx-history">
                {recordings.map(r => (
                  <div key={r.id} className="recx-history-row">
                    <div className="recx-history-main">
                      <div className="recx-history-name">
                        <strong>{r.name}</strong>
                        {r.status === 'recording' ? (
                          <StatusBadge tone="live" pulse>REC</StatusBadge>
                        ) : r.status === 'completed' ? (
                          <StatusBadge tone="on"><CheckCircle2 size={11} /> Done</StatusBadge>
                        ) : (
                          <StatusBadge tone="neutral">Idle</StatusBadge>
                        )}
                      </div>
                      <span className="recx-history-meta">
                        {r.startedAt ? new Date(r.startedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Not started'}
                        {' · '}{r.duration ? formatTime(r.duration) : '—'}
                        {' · '}{(FORMATS.find(f => f.id === r.format)?.label || r.format)}
                      </span>
                    </div>
                    <div className="recx-history-side mono">
                      <span>{r.status === 'completed' ? formatBytes(r.duration * 2000000) : r.status === 'recording' ? `~${formatBytes(elapsed * 2000000)}` : '—'}</span>
                      <span className="recx-history-path">{r.path}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
