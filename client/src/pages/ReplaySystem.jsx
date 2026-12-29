import { useEffect, useRef, useState } from 'react';
import {
  RotateCcw, Scissors, Play, Pause, SkipBack, SkipForward, Rewind, FastForward,
  RadioTower, Trash2, Circle, Square, Clapperboard, Film, ChevronLeft, ChevronRight,
  Clock3, Gauge, X,
} from 'lucide-react';
import { PageHeader, StatusBadge, EmptyState } from '../components/ui/kit';
import Modal from '../components/ui/Modal';

/* ═══════════════════════════════════════════════════════════
   REPLAY SYSTEM — Instant Replay with Slow Motion
   ═══════════════════════════════════════════════════════════ */

export default function ReplaySystem() {
  const [channels, setChannels] = useState([
    { id: 'ch1', name: 'Channel 1', source: 'CAM 1', recording: true, buffer: 300, clips: [] },
    { id: 'ch2', name: 'Channel 2', source: 'CAM 2', recording: true, buffer: 300, clips: [] },
    { id: 'ch3', name: 'Channel 3', source: 'PGM', recording: true, buffer: 300, clips: [] },
  ]);
  const [clips, setClips] = useState([
    { id: 'clip1', name: 'Goal Celebration', channel: 'ch1', inPoint: 120, outPoint: 128, duration: 8, speed: 1.0, created: new Date().toISOString() },
    { id: 'clip2', name: 'Amazing Save', channel: 'ch2', inPoint: 200, outPoint: 205, duration: 5, speed: 0.5, created: new Date().toISOString() },
  ]);
  const [selectedClip, setSelectedClip] = useState(null);
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playProgress, setPlayProgress] = useState(0);
  const [markIn, setMarkIn] = useState(null);
  const [markOut, setMarkOut] = useState(null);
  const [bufferPosition, setBufferPosition] = useState(0);
  const [showOnAir, setShowOnAir] = useState(false);
  const [clipModalOpen, setClipModalOpen] = useState(false);
  const [clipName, setClipName] = useState('');
  const animRef = useRef(null);

  // Simulate buffer filling
  useEffect(() => {
    const id = setInterval(() => {
      setBufferPosition(prev => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // Playback simulation
  useEffect(() => {
    if (!isPlaying) return;
    const id = setInterval(() => {
      setPlayProgress(prev => {
        const next = prev + (playbackSpeed / 30);
        if (next >= 1) { setIsPlaying(false); return 0; }
        return next;
      });
    }, 33);
    return () => clearInterval(id);
  }, [isPlaying, playbackSpeed]);

  const SPEEDS = [0.1, 0.25, 0.5, 0.75, 1.0, 1.5, 2.0, 4.0];

  const canCreate = markIn !== null && markOut !== null && markOut > markIn;

  const openClipDialog = () => {
    if (!canCreate) return;
    setClipName(`Clip ${clips.length + 1}`);
    setClipModalOpen(true);
  };

  const createClip = () => {
    if (!canCreate) return;
    const name = clipName.trim() || `Clip ${clips.length + 1}`;
    const newClip = {
      id: `clip-${Date.now()}`, name, channel: 'ch1',
      inPoint: markIn, outPoint: markOut, duration: markOut - markIn,
      speed: playbackSpeed, created: new Date().toISOString(),
    };
    setClips(prev => [...prev, newClip]);
    setMarkIn(null);
    setMarkOut(null);
    setClipModalOpen(false);
    setClipName('');
  };

  const playClip = (clip) => {
    setSelectedClip(clip.id);
    setPlaybackSpeed(clip.speed);
    setPlayProgress(0);
    setIsPlaying(true);
  };

  const sendToAir = (clip) => {
    setShowOnAir(true);
    playClip(clip);
    setTimeout(() => setShowOnAir(false), (clip.duration / clip.speed) * 1000);
  };

  const deleteClip = (id) => {
    setClips(prev => prev.filter(c => c.id !== id));
    if (selectedClip === id) setSelectedClip(null);
  };

  const formatTime = (s) => {
    const m = Math.floor(s / 60), sec = Math.floor(s % 60), ms = Math.floor((s % 1) * 10);
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${ms}`;
  };

  const bufferPct = Math.min(100, (bufferPosition / 300) * 100);
  const pct = (sec) => `${Math.max(0, Math.min(100, (sec / 300) * 100))}%`;
  const recordingChannels = channels.filter(c => c.recording).length;

  return (
    <div className="rpx-page">
      <PageHeader
        icon={RotateCcw}
        title="Instant"
        accent="replay"
        description="Mark in and out on rolling channel buffers, cut a clip, then play it back at broadcast speed or send it straight to air."
        meta={(
          <>
            <StatusBadge tone={showOnAir ? 'live' : 'neutral'} pulse={showOnAir}>
              {showOnAir ? 'Replay on air' : 'Replay deck idle'}
            </StatusBadge>
            <StatusBadge tone="accent" dot={false}>{recordingChannels}/{channels.length} channels rolling</StatusBadge>
            <StatusBadge tone="neutral">{clips.length} clips in bin</StatusBadge>
          </>
        )}
        actions={showOnAir ? (
          <span className="rpx-onair-badge"><i /> REPLAY ON AIR</span>
        ) : null}
      />

      <div className="rpx-layout">
        {/* Player */}
        <section className="pp-panel rpx-player" aria-label="Replay player">
          <div className="rpx-viewport">
            <div className="rpx-stage">
              <span className="rpx-stage-ghost" aria-hidden="true">Replay</span>
              <div className="rpx-stage-center">
                <span className="rpx-stage-icon"><RotateCcw size={34} strokeWidth={1.3} /></span>
                <div>
                  <strong>{channels[0].source} · rolling buffer</strong>
                  <span className="mono">{formatTime(bufferPosition)} / 05:00.0</span>
                </div>
              </div>
              {isPlaying && <div className="rpx-speed-overlay mono">{playbackSpeed}×</div>}
              {showOnAir && <div className="rpx-air-overlay"><i /> ON AIR</div>}
            </div>

            {/* Timeline scrubber */}
            <div className="rpx-timeline">
              <div className="rpx-timeline-track">
                <div className="rpx-buffer-fill" style={{ width: `${bufferPct}%` }} />
                {markIn !== null && markOut !== null && markOut > markIn && (
                  <div
                    className="rpx-selection"
                    style={{ left: pct(markIn), width: `${Math.min(100, ((markOut - markIn) / 300) * 100)}%` }}
                  />
                )}
                {markIn !== null && <span className="rpx-mark rpx-mark-in" style={{ left: pct(markIn) }}><em>IN</em></span>}
                {markOut !== null && <span className="rpx-mark rpx-mark-out" style={{ left: pct(markOut) }}><em>OUT</em></span>}
                <div className="rpx-playhead" style={{ left: `${playProgress * 100}%` }} />
              </div>
              <div className="rpx-timeline-labels mono">
                <span>00:00.0</span>
                <span className="rpx-timeline-markers">
                  <i>IN {markIn !== null ? formatTime(markIn) : '—'}</i>
                  <i>OUT {markOut !== null ? formatTime(markOut) : '—'}</i>
                </span>
                <span>{formatTime(bufferPosition)}</span>
              </div>
            </div>
          </div>

          <div className="rpx-transport">
            <div className="rpx-transport-clip">
              <button
                type="button"
                className="pp-cta-ghost rpx-transport-btn"
                onClick={() => setMarkIn(Math.max(0, bufferPosition - 10))}
                title="Mark In (I)"
              >
                <ChevronLeft size={14} /> Mark in
              </button>
              <button
                type="button"
                className="pp-cta-ghost rpx-transport-btn"
                onClick={() => setMarkOut(bufferPosition)}
                title="Mark Out (O)"
              >
                Mark out <ChevronRight size={14} />
              </button>
              <button
                type="button"
                className="pp-cta pp-cta-sm"
                onClick={openClipDialog}
                disabled={!canCreate}
                title="Create clip from selection"
              >
                <Scissors size={14} /> Create clip
              </button>
            </div>

            <div className="rpx-transport-center">
              <button type="button" className="pp-icon-btn" onClick={() => setPlayProgress(0)} aria-label="Go to start"><SkipBack size={16} /></button>
              <button type="button" className="pp-icon-btn" onClick={() => setPlayProgress(prev => Math.max(0, prev - 0.05))} aria-label="Rewind"><Rewind size={16} /></button>
              <button
                type="button"
                className={`rpx-play ${isPlaying ? 'is-playing' : ''}`}
                onClick={() => setIsPlaying(!isPlaying)}
                aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
              >
                {isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
              </button>
              <button type="button" className="pp-icon-btn" onClick={() => setPlayProgress(prev => Math.min(1, prev + 0.05))} aria-label="Fast forward"><FastForward size={16} /></button>
              <button type="button" className="pp-icon-btn" onClick={() => setPlayProgress(1)} aria-label="Go to end"><SkipForward size={16} /></button>
            </div>

            <div className="rpx-transport-right">
              <span className="rpx-speed-label"><Gauge size={13} /> Speed</span>
              <div className="rpx-speeds">
                {SPEEDS.map(s => (
                  <button
                    key={s}
                    type="button"
                    className={`rpx-speed-btn ${playbackSpeed === s ? 'active' : ''}`}
                    aria-pressed={playbackSpeed === s}
                    onClick={() => setPlaybackSpeed(s)}
                  >
                    {s}×
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Right: Channels + Clip Bin */}
        <div className="rpx-side">
          <section className="pp-panel">
            <div className="rpx-side-head">
              <div className="rpx-panel-title">
                <span className="rpx-panel-icon"><Film size={15} /></span>
                <div>
                  <h2>Recording channels</h2>
                  <p>Rolling 5-minute buffers per source.</p>
                </div>
              </div>
            </div>
            <div className="rpx-channels">
              {channels.map(ch => (
                <div key={ch.id} className={`rpx-channel ${ch.recording ? 'is-recording' : ''}`}>
                  <span className="rpx-channel-dot" aria-hidden="true" />
                  <div className="rpx-channel-info">
                    <strong>{ch.name}</strong>
                    <span className="mono">{ch.source} · {ch.buffer}s buffer</span>
                  </div>
                  <StatusBadge tone={ch.recording ? 'live' : 'neutral'} pulse={ch.recording}>
                    {ch.recording ? 'REC' : 'Paused'}
                  </StatusBadge>
                  <button
                    type="button"
                    className={`rpx-channel-btn ${ch.recording ? 'is-stop' : ''}`}
                    onClick={() => setChannels(prev => prev.map(c => c.id === ch.id ? { ...c, recording: !c.recording } : c))}
                    aria-label={ch.recording ? `Pause ${ch.name}` : `Record ${ch.name}`}
                    title={ch.recording ? 'Stop channel buffer' : 'Start channel buffer'}
                  >
                    {ch.recording ? <Square size={12} fill="currentColor" /> : <Circle size={13} fill="currentColor" />}
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section className="pp-panel">
            <div className="rpx-side-head">
              <div className="rpx-panel-title">
                <span className="rpx-panel-icon"><Clapperboard size={15} /></span>
                <div>
                  <h2>Clip bin</h2>
                  <p>{clips.length} {clips.length === 1 ? 'clip' : 'clips'} ready to replay.</p>
                </div>
              </div>
            </div>
            {clips.length === 0 ? (
              <EmptyState
                compact
                icon={Scissors}
                title="No clips yet"
                description="Mark in and out on the timeline, then create a clip."
              />
            ) : (
              <div className="rpx-cliplist">
                {clips.map(clip => (
                  <div
                    key={clip.id}
                    className={`rpx-clip ${selectedClip === clip.id ? 'selected' : ''}`}
                    onClick={() => setSelectedClip(clip.id)}
                  >
                    <div className="rpx-clip-info">
                      <strong>{clip.name}</strong>
                      <span className="mono">
                        {clip.duration}s · {clip.speed}× · {new Date(clip.created).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <div className="rpx-clip-actions">
                      <button type="button" className="rpx-clip-btn" onClick={(e) => { e.stopPropagation(); playClip(clip); }} title="Play clip" aria-label={`Play ${clip.name}`}>
                        <Play size={13} />
                      </button>
                      <button type="button" className="rpx-clip-btn is-air" onClick={(e) => { e.stopPropagation(); sendToAir(clip); }} title="Send to air" aria-label={`Send ${clip.name} to air`}>
                        <RadioTower size={13} />
                      </button>
                      <button type="button" className="rpx-clip-btn is-del" onClick={(e) => { e.stopPropagation(); deleteClip(clip.id); }} title="Delete clip" aria-label={`Delete ${clip.name}`}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      <Modal
        open={clipModalOpen}
        onClose={() => setClipModalOpen(false)}
        eyebrow="New clip"
        title="Name this replay"
        size="sm"
        footer={(
          <>
            <button type="button" className="pp-cta-ghost" onClick={() => setClipModalOpen(false)}>Cancel</button>
            <button type="button" className="pp-cta" onClick={createClip}><Scissors size={14} /> Create clip</button>
          </>
        )}
      >
        <div className="pp-field">
          <label htmlFor="rpx-clip-name">Clip name</label>
          <input
            id="rpx-clip-name"
            className="pp-input"
            value={clipName}
            onChange={e => setClipName(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && createClip()}
            autoFocus
            maxLength={60}
          />
        </div>
        <div className="rpx-modal-facts">
          <span><Clock3 size={13} /> Duration <strong className="mono">{canCreate ? `${markOut - markIn}s` : '—'}</strong></span>
          <span><Gauge size={13} /> Speed <strong className="mono">{playbackSpeed}×</strong></span>
          <span><Film size={13} /> Channel <strong className="mono">CH 1</strong></span>
        </div>
      </Modal>
    </div>
  );
}
