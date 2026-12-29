import mpegts from 'mpegts.js';

/**
 * Create a single low-latency HTTP-FLV player tuned for 1080p/4K 30–60 fps
 * cameras (DJI Pocket 3, GoPro, etc.).
 *
 * Key fixes vs. previous inline configs:
 * - enableStashBuffer: false (no 16 KB micro-flush stutter or stash delay)
 * - liveBufferLatencyChasing: false (prevents dual chasers fighting over currentTime)
 * - Larger MSE backward cleanup window (5s/2s) so 2s GOP reference frames are not evicted
 * - Single gentle hysteresis chaser (1.05x catch-up, hard-seek only past 2.5s drift)
 */
export function createLowLatencyFlvPlayer(videoEl, flvUrl, { onError } = {}) {
  if (!videoEl || !flvUrl || !mpegts.isSupported()) return null;

  const player = mpegts.createPlayer(
    {
      type: 'flv',
      isLive: true,
      url: flvUrl,
      hasAudio: true,
      hasVideo: true,
    },
    {
      enableWorker: true,
      enableStashBuffer: false,
      lazyLoad: false,
      liveBufferLatencyChasing: false,
      autoCleanupSourceBuffer: true,
      autoCleanupMaxBackwardDuration: 5,
      autoCleanupMinBackwardDuration: 2,
      deferLoadAfterSourceOpen: false,
    }
  );

  if (typeof onError === 'function') {
    player.on(mpegts.Events.ERROR, (type, detail, info) => {
      onError(type, detail, info, mpegts.ErrorDetails);
    });
  }

  player.attachMediaElement(videoEl);
  player.load();
  const playPromise = player.play();
  if (playPromise && typeof playPromise.catch === 'function') {
    playPromise.catch(() => {});
  }

  const chaser = setInterval(() => {
    if (!videoEl || videoEl.paused || videoEl.readyState < 2) return;
    if (!videoEl.buffered || videoEl.buffered.length === 0) return;
    const liveEdge = videoEl.buffered.end(videoEl.buffered.length - 1);
    const delay = liveEdge - videoEl.currentTime;
    if (delay > 2.5) {
      try {
        videoEl.currentTime = Math.max(0, liveEdge - 0.35);
        videoEl.playbackRate = 1.0;
      } catch (_) {}
    } else if (delay > 0.85) {
      if (videoEl.playbackRate !== 1.05) videoEl.playbackRate = 1.05;
    } else if (delay < 0.35 && videoEl.playbackRate !== 1.0) {
      videoEl.playbackRate = 1.0;
    }
  }, 400);

  const destroy = () => {
    clearInterval(chaser);
    try { videoEl.playbackRate = 1.0; } catch (_) {}
    try { player.pause(); } catch (_) {}
    try { player.unload(); } catch (_) {}
    try { player.detachMediaElement(); } catch (_) {}
    try { player.destroy(); } catch (_) {}
  };

  return { player, destroy };
}
