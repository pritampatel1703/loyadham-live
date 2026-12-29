import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, ArrowRight, Play, Shield, RadioTower, MoonStar, Clock3, Sparkles, Waves } from 'lucide-react';
import { socket } from '../socket';
import { LoyadhamMark } from '../components/ui/kit';

export default function Home() {
  const navigate = useNavigate();
  const [streamState, setStreamState] = useState({
    active: false, title: '', viewerCount: 0, startedAt: null,
  });

  useEffect(() => {
    socket.connect();

    socket.on('stream-state', (state) => setStreamState(state));

    socket.on('stream-started', ({ title, startedAt }) =>
      setStreamState(prev => ({ ...prev, active: true, title, startedAt }))
    );

    socket.on('stream-ended', () =>
      setStreamState(prev => ({ ...prev, active: false, title: '', startedAt: null, viewerCount: 0 }))
    );

    socket.on('viewer-count', (count) =>
      setStreamState(prev => ({ ...prev, viewerCount: count }))
    );

    return () => {
      socket.off('stream-state');
      socket.off('stream-started');
      socket.off('stream-ended');
      socket.off('viewer-count');
      socket.disconnect();
    };
  }, []);

  return (
    <div className="homex">
      <div className="pp-ambient" aria-hidden="true">
        <span className="pp-ambient-glow pp-glow-a" />
        <span className="pp-ambient-glow pp-glow-b" />
        <span className="pp-ambient-grid" />
        <span className="pp-ambient-noise" />
      </div>

      <header className="homex-top">
        <button type="button" className="homex-brand" onClick={() => navigate('/home')} aria-label="Loyadham home">
          <span className="homex-brand-mark"><LoyadhamMark size={36} /></span>
          <span className="homex-brand-copy">
            <strong>Loyadham</strong>
            <span>Live spiritual broadcast</span>
          </span>
        </button>
        <nav className="homex-top-right" aria-label="Viewer links">
          {streamState.active && (
            <span className="homex-top-live"><i /> Live now</span>
          )}
          <a href="/admin" className="homex-admin" id="admin-link">
            <Shield size={14} /> Admin
          </a>
        </nav>
      </header>

      <main className="homex-main">
        <section className="homex-hero">
          <div className="homex-copy">
            <span className="homex-eyebrow"><RadioTower size={13} /> Loyadham Broadcast</span>
            <h1 className="homex-title">
              Live from<br /><em>Loyadham.</em>
            </h1>
            <p className="homex-lead">
              A quiet place to watch, listen and pray. Join live satsang, pravachan and
              special spiritual programs as they happen — or wait with us for the next broadcast.
            </p>
            <div className="homex-pillars">
              <span><MoonStar size={15} /><strong>Live satsang</strong><small>Daily gatherings</small></span>
              <span><Sparkles size={15} /><strong>Pravachan</strong><small>Discourses &amp; katha</small></span>
              <span><Waves size={15} /><strong>Special programs</strong><small>Festivals &amp; utsav</small></span>
            </div>
            <p className="homex-blessing">Jai Swaminarayan</p>
          </div>

          <div className="homex-card-wrap">
            {streamState.active ? (
              <article className="homex-card homex-card-live anim-fade-up" aria-live="polite">
                <div className="homex-card-glow" aria-hidden="true" />
                <div className="homex-card-top">
                  <span className="homex-live-badge"><i /> LIVE NOW</span>
                  <span className="homex-viewer-pill"><Eye size={13} /> {streamState.viewerCount} watching</span>
                </div>
                <div className="homex-card-body">
                  <span className="homex-card-kicker">Now broadcasting</span>
                  <h2>{streamState.title || 'Loyadham Live'}</h2>
                  <div className="homex-wave" aria-hidden="true">
                    {Array.from({ length: 28 }, (_, i) => <i key={i} style={{ '--i': i }} />)}
                  </div>
                </div>
                <button
                  id="watch-now-btn"
                  className="homex-watch-btn"
                  onClick={() => navigate('/watch')}
                >
                  <Play size={16} fill="currentColor" /> Watch now <ArrowRight size={15} />
                </button>
                <div className="homex-card-foot">
                  <span><span className="dot live" /> Stream is live</span>
                  <span>Tap watch to join chat</span>
                </div>
              </article>
            ) : (
              <article className="homex-card homex-card-offline anim-fade-up">
                <div className="homex-card-top">
                  <span className="homex-standby-badge"><Clock3 size={12} /> STANDBY</span>
                  <span className="homex-viewer-pill is-muted">Off air</span>
                </div>
                <div className="homex-card-body homex-card-body-offline">
                  <span className="homex-offline-mark"><LoyadhamMark size={48} /></span>
                  <span className="homex-card-kicker">Between broadcasts</span>
                  <h2>No live stream right now</h2>
                  <p>
                    Visit us again soon for live satsang, pravachan and other spiritual
                    programs from Loyadham.
                  </p>
                  <div className="homex-jai">Jai Swaminarayan</div>
                </div>
                <button className="homex-watch-btn is-ghost" onClick={() => navigate('/watch')}>
                  Enter waiting room <ArrowRight size={15} />
                </button>
                <div className="homex-card-foot">
                  <span><span className="dot" /> Waiting for the next broadcast</span>
                  <span>Opens automatically when live</span>
                </div>
              </article>
            )}
          </div>
        </section>
      </main>

      <footer className="homex-foot">
        <span>© {new Date().getFullYear()} Loyadham · Live Spiritual Broadcast</span>
        <span className="mono">LIVE · SATSANG · PRAVACHAN</span>
      </footer>
    </div>
  );
}
