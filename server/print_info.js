const os = require('os');
const { spawn, execFile } = require('child_process');
const qrcode = require('qrcode-terminal');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const dns = require('dns').promises;

const cloudflareUrlFile = path.join(__dirname, 'cloudflare_url.txt');
const cloudflaredPath = path.join(__dirname, '..', 'cloudflared.exe');
// The tunnel targets the BACKEND (port 3001), which serves the built
// production dashboard (client/dist) as a couple of static files — phones get
// a fast page on any network. Targeting the Vite dev server (5173) instead
// would stream hundreds of individual dev modules, each paying tunnel latency,
// so the dashboard crawls on mobile.
const tunnelPort = 3001;
const tunnelTarget = `http://127.0.0.1:${tunnelPort}`;
// Matches both *.trycloudflare.com and delegated subzones like *.z1.trycloudflare.com
const quickTunnelUrlPattern = /https:\/\/(?!api\.)(?:[a-zA-Z0-9-]+\.)+trycloudflare\.com/i;
const tailscaleUrlPattern = /https:\/\/[a-zA-Z0-9.-]+\.ts\.net/i;
const candidateCheckMs = 1000;
const healthCheckMs = 15000;
const healthFailureLimit = 3;
const healthRequestTimeoutMs = 8000;
const retryDelayMs = 5000;
const maxRetryDelayMs = 30000;
// Speed tuning: Cloudflare hands out two kinds of quick-tunnel hostname.
//   *.z1.trycloudflare.com  -> DNS record exists ~1-2s after the URL is printed (link works at ~7s)
//   *.trycloudflare.com     -> DNS record is only created minutes later (the old "several minutes" wait)
// So we verify every candidate's DNS immediately and keep rolling for a hostname
// that Cloudflare provisions right away instead of waiting on the slow one.
// The QR code is only printed once the hostname actually resolves (or the roll
// budget is spent), so a scan always leads to a link that can work.
const metricsPollMs = 400;
const dnsPollMs = 500;           // how often we ask authoritative DNS about a candidate
const maxTunnelSpawns = 4;       // total cloudflared instances used while searching
const candidateDnsWaitMs = 3000; // time a candidate gets to prove it has a DNS record
const searchWindowMs = 12000;    // stop spawning extra candidates this long after the first URL

// 1. Get Local IP Address
let localIP = 'localhost';
const interfaces = os.networkInterfaces();
for (const name of Object.keys(interfaces)) {
  for (const iface of interfaces[name] || []) {
    if (iface.family !== 'IPv4' || iface.internal !== false) continue;
    if (localIP === 'localhost') localIP = iface.address;
  }
}

console.log('\n===================================================');
console.log('  SERVER IS RUNNING! (Keep all windows open)');
console.log('===================================================');
console.log('\n💻 1. DASHBOARD (Your Laptop):');
console.log('   Go to: http://localhost:5173/dashboard');
console.log('\n🎥 2. DJI / GOPRO (Local Event Wi-Fi):');
console.log(`   RTMP URL: rtmp://${localIP}:1935/live/dji1`);
console.log('   (Or use dji2, gopro1, etc for multiple cameras)');
console.log('\n📱 3. MOBILE PHONES (4G/5G or Wi-Fi):');
console.log('   Preparing your public HTTPS link and QR code...\n');

// Never leave an old, expired tunnel URL looking current.
const savePublicUrl = (url) => {
  try { fs.writeFileSync(cloudflareUrlFile, url || ''); } catch (error) {
    console.error(`[WARN] Could not update ${cloudflareUrlFile}: ${error.message}`);
  }
};
savePublicUrl('');

const runExec = (file, args, timeout = 15000) => new Promise((resolve) => {
  execFile(file, args, { timeout, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
    resolve({
      ok: !err,
      code: err?.code ?? 0,
      stdout: String(stdout || ''),
      stderr: String(stderr || ''),
      error: err ? err.message : '',
    });
  });
});

const findTailscaleExe = () => {
  const candidates = [
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Tailscale', 'tailscale.exe'),
    'tailscale.exe',
  ];
  for (const candidate of candidates) {
    if (candidate === 'tailscale.exe') return candidate;
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
};

// The QR must never hand phones a link whose dashboard isn't up yet: the
// tunnel is minted in seconds, but the backend behind it starts in parallel.
// Hold the QR until the local production dashboard answers, so scanning the
// code always lands on a page that loads immediately.
const localDashboardUrl = `http://127.0.0.1:${tunnelPort}/dashboard`;
const dashboardReadyTimeoutMs = 120000;

const waitForLocalDashboard = () => new Promise((resolve) => {
  const startedAt = Date.now();
  let settled = false;
  let inFlight = false;
  const finish = (value) => { if (!settled) { settled = true; resolve(value); } };
  const schedule = () => {
    inFlight = false;
    if (shuttingDown) { finish(false); return; }
    if (Date.now() - startedAt >= dashboardReadyTimeoutMs) { finish(false); return; }
    setTimeout(poll, 1000);
  };
  const poll = () => {
    if (settled || inFlight) return;
    if (shuttingDown) { finish(false); return; }
    inFlight = true;
    try {
      const req = http.get(localDashboardUrl, { timeout: 3000 }, (res) => {
        res.resume();
        if (res.statusCode >= 200 && res.statusCode < 400) finish(true);
        else schedule();
      });
      req.on('error', schedule);
      req.setTimeout(3000, () => { req.destroy(); schedule(); });
    } catch (_) { schedule(); }
  };
  poll();
});

const printPublicQr = (label, url, extraNote) => {
  console.log('\n===================================================');
  console.log(`✅ ${label}:`);
  console.log(`👉 ${url}`);
  console.log('===================================================');
  console.log('   Waiting for the dashboard to finish starting, then showing the QR...');
  waitForLocalDashboard().then((ready) => {
    if (shuttingDown) return;
    console.log('SCAN THIS ON MOBILE PHONES:\n');
    qrcode.generate(url, { small: true }, (qrcodeStr) => {
      console.log(qrcodeStr);
      if (ready && extraNote) console.log(`\n${extraNote}`);
      else if (!ready) console.log('\n(The dashboard is taking longer than expected — wait a moment, then scan.)');
      console.log('(Press Ctrl+C to stop when the event is over)\n');
    });
  });
};

const probePublicDashboard = (publicUrl, lookupIps = null) => new Promise((resolve) => {
  let url;
  try { url = new URL('/dashboard', publicUrl); } catch (_) { resolve(false); return; }
  const options = { headers: { 'User-Agent': 'PixelPerfect-Tunnel-HealthCheck' } };
  if (lookupIps && lookupIps.length) {
    options.lookup = (_hostname, opts, cb) => {
      if (opts && opts.all) cb(null, lookupIps.map((address) => ({ address, family: 4 })));
      else cb(null, lookupIps[0], 4);
    };
  }
  const req = https.get(url, options, (res) => {
    res.resume();
    resolve(res.statusCode >= 200 && res.statusCode < 400);
  });
  req.setTimeout(healthRequestTimeoutMs, () => req.destroy(new Error('public health check timed out')));
  req.once('error', () => resolve(false));
});

let shuttingDown = false;
let tailscaleExeUsed = null;
let tailscaleFunnelActive = false;
let cfAttempt = 0;
let cfRetryTimer = null;
let cfProcess = null;
const cfChildren = new Set();

// Zero-install instant tunnel state (SSH-based services, see below).
let sshChild = null;
let currentInstantUrl = '';
let instantHealthTimer = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Kill a cloudflared child and mark it so its close handler knows the death was
// deliberate (no restart scheduling, no scary error line).
const killTunnelChild = (child) => {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.tunnelIntentionalKill = true;
  try { child.kill(); } catch (_) {}
};

const stopCloudflared = () => {
  for (const child of [...cfChildren]) killTunnelChild(child);
  cfChildren.clear();
  cfProcess = null;
  if (cfRetryTimer) { clearTimeout(cfRetryTimer); cfRetryTimer = null; }
};

// Kill an instant-tunnel child AND its process tree (cmd.exe wrappers like
// `cmd /c npx ...` leave grandchildren behind if only the parent is killed).
const stopSshTunnel = () => {
  if (instantHealthTimer) { clearInterval(instantHealthTimer); instantHealthTimer = null; }
  const child = sshChild;
  sshChild = null;
  if (!child || child.exitCode !== null) return;
  try {
    spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' }).on('error', () => {
      try { child.kill(); } catch (_) {}
    });
  } catch (_) {
    try { child.kill(); } catch (_) {}
  }
};

const stopTailscaleFunnel = () => {
  if (!tailscaleFunnelActive || !tailscaleExeUsed) return;
  tailscaleFunnelActive = false;
  try {
    const stopper = spawn(tailscaleExeUsed, ['funnel', '--https=443', 'off'], { windowsHide: true, stdio: 'ignore' });
    stopper.unref();
  } catch (_) {}
};

// Only one public link is ever announced. Whoever gets a usable URL first wins;
// a later, faster-to-resolve hostname from the SAME source may replace it
// (upgrade — e.g. an instant tunnel reconnecting with a new name), but a
// different source (such as Tailscale) never takes over an announced link.
let publicLink = null;

const claimPublicLink = (source, url, { upgrade = false } = {}) => {
  if (!publicLink) {
    publicLink = { source, url };
    savePublicUrl(url);
    return 'claimed';
  }
  const sameSource = publicLink.source === source;
  const cloudflareTakeover = upgrade && source === 'cloudflare';
  if (upgrade && (sameSource || cloudflareTakeover) && publicLink.url !== url) {
    publicLink = { source, url };
    savePublicUrl(url);
    return 'upgraded';
  }
  return 'rejected';
};

// DNS-over-HTTPS lookup that never touches the (possibly broken) system resolver.
// `definitive` is true only when a resolver actually answered with NOERROR/NXDOMAIN,
// so callers can distinguish "name does not exist" from "network trouble".
const resolveViaDoH = (hostname) => new Promise((resolve) => {
  let definitive = false;
  const query = (endpoint) => new Promise((res) => {
    let url;
    try { url = new URL(endpoint); } catch (_) { res(null); return; }
    url.searchParams.set('name', hostname);
    url.searchParams.set('type', 'A');
    const req = https.get(url, { headers: { Accept: 'application/dns-json' } }, (r) => {
      let body = '';
      r.setEncoding('utf8');
      r.on('data', (chunk) => { body += chunk; });
      r.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          if (parsed.Status === 0 || parsed.Status === 3) definitive = true;
          res((parsed.Answer || [])
            .filter((a) => a.type === 1 && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(a.data))
            .map((a) => a.data));
        } catch (_) { res(null); }
      });
    });
    req.setTimeout(6000, () => { req.destroy(); res(null); });
    req.once('error', () => res(null));
  });
  Promise.all([
    query('https://dns.google/resolve'),
    query('https://cloudflare-dns.com/dns-query'),
  ]).then((results) => resolve({ ips: [...new Set(results.flat().filter(Boolean))], definitive }));
});

const tryStartTailscaleFunnel = async () => {
  const tsExe = findTailscaleExe();
  if (!tsExe) return false;

  const statusRes = await runExec(tsExe, ['status', '--json'], 8000);
  if (!statusRes.ok || !statusRes.stdout.trim()) {
    if (statusRes.code === 'ENOENT') {
      console.log('   [Tip] Install Tailscale for an instant permanent HTTPS link (zero NXDOMAIN wait):');
      console.log('         winget install --id Tailscale.Tailscale -e\n');
    } else {
      console.log('   [Tailscale] Installed, but not reachable yet — continuing with instant tunnels...');
    }
    return false;
  }

  let status;
  try { status = JSON.parse(statusRes.stdout); } catch (_) { return false; }
  if (status.BackendState !== 'Running' || !status.Self?.DNSName) {
    console.log(`   [Tailscale] State is "${status.BackendState || 'unknown'}" — sign in to Tailscale for an instant permanent link.`);
    console.log('   Continuing with the instant tunnels (Cloudflare runs in parallel for a possible speed upgrade)...\n');
    return false;
  }

  const dnsName = String(status.Self.DNSName).replace(/\.+$/, '');
  const funnelUrl = `https://${dnsName}`;

  console.log(`   Starting Tailscale Funnel for ${funnelUrl} ...`);
  const funnelRes = await runExec(tsExe, ['funnel', '--bg', String(tunnelPort)], 20000);
  const combined = `${funnelRes.stdout}\n${funnelRes.stderr}`;

  if (!funnelRes.ok) {
    const approvalMatch = combined.match(/https:\/\/login\.tailscale\.com\/[^\s]+/i);
    if (approvalMatch) {
      console.log('   [Tailscale] One-time Funnel approval required. Open this URL in your browser:');
      console.log(`   ${approvalMatch[0]}`);
      console.log('   After approving, restart start_event.bat to use your permanent link.\n');
    } else {
      const reason = combined.trim().split(/\r?\n/).filter(Boolean).pop() || funnelRes.error || 'unknown error';
      console.log(`   [Tailscale] Could not enable Funnel: ${reason}`);
      if (/access denied|admin/i.test(reason)) {
        console.log('   Run start_event.bat as Administrator (or enable Funnel once from an Admin terminal).');
      }
      console.log('   Continuing with the instant tunnels (Cloudflare runs in parallel for a possible speed upgrade)...\n');
    }
    return false;
  }

  const urlMatch = combined.match(tailscaleUrlPattern);
  const finalUrl = (urlMatch ? urlMatch[0] : funnelUrl).replace(/\/+$/, '');
  tailscaleExeUsed = tsExe;
  tailscaleFunnelActive = true;

  const verdict = claimPublicLink('tailscale', finalUrl);
  if (verdict === 'rejected') {
    // A Cloudflare link was published first — don't leave a second public tunnel open.
    console.log('   [Tailscale] A public link is already live; skipping the Funnel.');
    stopTailscaleFunnel();
    return false;
  }
  stopCloudflared();

  printPublicQr(
    'PUBLIC 5G LINK READY (Tailscale Funnel — permanent)',
    finalUrl,
    '(Same link every event! Video flows directly P2P/TURN — Funnel only carries signaling.)'
  );

  // Quietly verify reachability (first TLS cert issuance can take ~10-20s on the very first run)
  let verified = false;
  const verify = async () => {
    if (shuttingDown || !tailscaleFunnelActive || verified) return;
    const ok = await probePublicDashboard(finalUrl);
    if (ok && !shuttingDown) {
      verified = true;
      console.log(`✅ Tailscale Funnel HTTPS verified live: ${finalUrl}`);
    }
  };
  verify();
  const verifyTimer = setInterval(() => {
    if (verified || shuttingDown || !tailscaleFunnelActive) {
      clearInterval(verifyTimer);
      return;
    }
    verify();
  }, 4000);

  // Keep process alive so the startup window stays open until Ctrl+C
  setInterval(() => {}, 60000);
  return true;
};

// ---------------------------------------------------------------------------
// Zero-install instant tunnels.
// These services have WILDCARD DNS: the hostname exists the moment the URL is
// issued, so a scan never hits NXDOMAIN — the exact problem that makes
// Cloudflare quick tunnels slow. No signup and no installation: Windows ships
// with OpenSSH, and the npx candidates run on the Node.js this project already
// requires. Tried before Cloudflare; Cloudflare remains the final fallback.
// ---------------------------------------------------------------------------
const instantTunnelCandidates = [
  // Order matters: tunnelmole comes first because its free tier sustains
  // ~324 KB/s (a phone loads the ~470KB gzipped dashboard in ~1.5s), while
  // localhost.run throttles to ~7.5 KB/s — a full page load would take
  // minutes. localhost.run stays as second choice (full WebSocket support,
  // no interstitial) in case tunnelmole is unreachable on the venue network.
  {
    name: 'tunnelmole',
    cmd: 'cmd.exe',
    args: ['/c', 'npx', '-y', 'tunnelmole', String(tunnelPort)],
    urlRe: /https:\/\/(?!dashboard\.|www\.|www-|api\.)[a-z0-9-]+\.tunnelmole\.(?:net|com)/gi,
    settleMs: 900,
    urlTimeoutMs: 25000,
  },
  {
    name: 'localhost.run',
    cmd: 'ssh.exe',
    args: [
      '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new',
      '-o', `UserKnownHostsFile=${path.join(os.tmpdir(), 'pixelperfect_known_hosts')}`,
      '-o', 'ServerAliveInterval=20', '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=10',
      // Explicit IPv4: ssh.exe resolving bare `localhost` can hit ::1 first and
      // the forward then fails with a permanent 502 from the tunnel edge.
      '-R', `80:127.0.0.1:${tunnelPort}`, 'nokey@localhost.run', '--', '--output', 'json',
    ],
    // localhost.run emits CloudEvents (with --output json): the tunnel URL is
    // data.address of a run.localhost.tunnel.registered event. The regex below
    // is a fallback that also catches plain-text mode (*.lhr.life, any depth).
    jsonEvents: true,
    urlRe: /https:\/\/(?!admin\.|www\.|docs\.|blog\.)[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:lhr\.life|localhost\.run)/gi,
    settleMs: 900,
    urlTimeoutMs: 15000,
  },
  {
    name: 'localtunnel',
    cmd: 'cmd.exe',
    args: ['/c', 'npx', '-y', 'localtunnel', '--port', String(tunnelPort)],
    urlRe: /https:\/\/[a-z0-9-]+\.loca\.lt/gi,
    settleMs: 900,
    urlTimeoutMs: 25000,
    // localtunnel shows visitors a one-tap warning page before the app opens.
    note: '(If a warning page appears, tap Continue once — the dashboard opens right after.)',
  },
];

const instantDefaultNote = '(The dashboard behind this link is fully started — scan anytime.)';

const confirmInstantDns = async (url) => {
  let hostname;
  try { hostname = new URL(url).hostname; } catch (_) { return false; }
  const { ips, definitive } = await resolveViaDoH(hostname);
  // Only reject the candidate when DNS definitively says the name does not
  // exist; on network trouble we trust the URL the service just printed.
  return definitive ? ips.length > 0 : true;
};

// Spawn one candidate and resolve with its verified public URL (or null).
// On success the output scanner stays alive: some services (localhost.run)
// rotate the hostname on the SAME connection, and `onUpdate` re-announces it.
const openInstantTunnel = (candidate, onUpdate) => new Promise((resolve) => {
  if (shuttingDown) { resolve(null); return; }
  let child;
  try {
    child = spawn(candidate.cmd, candidate.args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (_) { resolve(null); return; }
  sshChild = child;
  console.log(`   Trying ${candidate.name} (zero-install instant tunnel)...`);

  let buf = '';
  let url = '';
  let publishedUrl = '';
  let lastMatchAt = 0;
  let settled = false;
  let scan = null;
  let hardTimeout = null;

  const stopScan = () => { if (scan) { clearInterval(scan); scan = null; } };

  const done = (result) => {
    if (settled) return;
    settled = true;
    if (hardTimeout) { clearTimeout(hardTimeout); hardTimeout = null; }
    if (result === null) {
      stopScan();
      stopSshTunnel(); // kills the child (and any npx process tree)
    }
    // On success the scan keeps running to catch hostname rotation.
    resolve(result);
  };

  const onOutput = (data) => { buf += data.toString(); };
  child.stdout.on('data', onOutput);
  child.stderr.on('data', onOutput);
  child.once('error', () => done(null));
  child.once('close', () => { stopScan(); if (!settled) done(null); });

  // The banner may print example links before the real URL, so we track the
  // LAST match and settle a moment after the newest one appears. Services that
  // emit structured events (localhost.run CloudEvents) are read directly.
  scan = setInterval(() => {
    if (candidate.jsonEvents) {
      let addr = '';
      for (const line of buf.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
          const evt = JSON.parse(trimmed);
          if (evt.type === 'run.localhost.tunnel.registered' && evt.data && evt.data.address) addr = evt.data.address;
        } catch (_) {} // partial line or unrelated event
      }
      if (addr) {
        const latest = `https://${addr}`;
        if (latest !== url) { url = latest; lastMatchAt = Date.now(); }
      }
    }
    const matches = [...buf.matchAll(candidate.urlRe)];
    if (matches.length) {
      const latest = matches[matches.length - 1][0].replace(/[.,)"]+$/, '');
      if (latest !== url) { url = latest; lastMatchAt = Date.now(); }
    }
    if (url && Date.now() - lastMatchAt >= candidate.settleMs) {
      if (!settled) {
        confirmInstantDns(url).then((ok) => {
          if (ok) { publishedUrl = url; done(url); } else done(null);
        });
      } else if (url !== publishedUrl) {
        // Hostname rotated on the live connection: verify and re-announce.
        const rotated = url;
        confirmInstantDns(rotated).then((ok) => {
          if (ok && !shuttingDown) { publishedUrl = rotated; if (onUpdate) onUpdate(rotated); }
        });
      }
    }
  }, 250);

  hardTimeout = setTimeout(() => done(null), candidate.urlTimeoutMs);
});

const instantChildDeath = () => new Promise((resolve) => {
  if (!sshChild || sshChild.exitCode !== null) { resolve(); return; }
  sshChild.once('close', () => resolve());
});

const monitorInstantHealth = (url) => {
  if (instantHealthTimer) { clearInterval(instantHealthTimer); instantHealthTimer = null; }
  let verified = false;
  let failedChecks = 0;
  let warned = false;
  const runCheck = async () => {
    if (shuttingDown || currentInstantUrl !== url) {
      if (instantHealthTimer) { clearInterval(instantHealthTimer); instantHealthTimer = null; }
      return;
    }
    let hostname;
    try { hostname = new URL(url).hostname; } catch (_) { return; }
    const { ips } = await resolveViaDoH(hostname);
    const healthy = ips.length ? await probePublicDashboard(url, ips) : false;
    if (shuttingDown || currentInstantUrl !== url) return;
    if (healthy) {
      failedChecks = 0;
      if (!verified) {
        verified = true;
        console.log(`✅ Dashboard verified live over instant tunnel: ${url}`);
        if (instantHealthTimer) clearInterval(instantHealthTimer);
        instantHealthTimer = setInterval(runCheck, healthCheckMs);
      }
    } else if (verified) {
      failedChecks += 1;
      if (failedChecks >= healthFailureLimit && !warned) {
        warned = true;
        console.warn('   Public link health check failed; keeping the tunnel open and re-checking...');
      }
    }
  };
  runCheck();
  instantHealthTimer = setInterval(runCheck, candidateCheckMs);
};

// Drive the instant candidates: first one that delivers a URL wins and is
// published; if the tunnel later dies we reconnect (reprinting the QR when the
// hostname changes) and only fall through to Cloudflare if NOTHING ever worked.
const tryStartInstantSshTunnel = async () => {
  let attempt = 0;
  let announced = false;

  while (!shuttingDown) {
    for (const candidate of instantTunnelCandidates) {
      while (!shuttingDown) {
        attempt += 1;
        // onUpdate fires when the service rotates the hostname on the SAME
        // live connection (localhost.run free domains do this periodically).
        const url = await openInstantTunnel(candidate, (newUrl) => {
          if (shuttingDown || currentInstantUrl === newUrl) return;
          const verdict = claimPublicLink('ssh', newUrl, { upgrade: true });
          if (verdict === 'upgraded') {
            currentInstantUrl = newUrl;
            printPublicQr(
              'PUBLIC 5G LINK UPDATED (domain rotated — please rescan)',
              newUrl,
              candidate.note || instantDefaultNote
            );
            monitorInstantHealth(newUrl);
          }
        });
        if (!url) break; // this candidate cannot deliver — try the next one

        if (!announced) {
          const verdict = claimPublicLink('ssh', url);
          if (verdict === 'rejected') { stopSshTunnel(); return false; }
          currentInstantUrl = url;
          printPublicQr(
            'PUBLIC 5G LINK READY (instant tunnel — no DNS wait)',
            url,
            candidate.note || instantDefaultNote
          );
          announced = true;
        } else if (currentInstantUrl !== url) {
          const verdict = claimPublicLink('ssh', url, { upgrade: true });
          if (verdict === 'upgraded') {
            currentInstantUrl = url;
            printPublicQr(
              'PUBLIC 5G LINK UPDATED (tunnel reconnected — please rescan)',
              url,
              candidate.note || instantDefaultNote
            );
          }
        }
        monitorInstantHealth(url);

        await instantChildDeath();
        if (shuttingDown) return true;
        console.log('   Instant tunnel dropped — reconnecting...');
        await sleep(Math.min(retryDelayMs * Math.pow(1.5, attempt - 1), maxRetryDelayMs));
      }
      attempt = 0;
    }
    if (!announced) return false; // no instant service ever worked: let Cloudflare try
    // We published a link, but every service failed to come back: cool down
    // before cycling through them again.
    await sleep(maxRetryDelayMs);
  }
  return announced;
};

const startCloudflareFallback = () => {
  if (shuttingDown || cfProcess) return;
  if (!fs.existsSync(cloudflaredPath)) {
    console.error(`[ERROR] Cloudflare Tunnel binary was not found: ${cloudflaredPath}`);
    console.error('Run start_event.bat again so it can download cloudflared.exe.');
    process.exitCode = 1;
    return;
  }

  const zoneNsCache = new Map();

  // Query the delegated zone's authoritative nameservers directly (e.g.
  // z1.trycloudflare.com -> dell/kurt.ns.cloudflare.com) to avoid 60s recursive NXDOMAIN cache.
  const getAuthResolvers = async (hostname) => {
    const labels = hostname.split('.');
    const zone = labels.length >= 4 ? labels.slice(1).join('.') : 'trycloudflare.com';
    const cached = zoneNsCache.get(zone);
    if (cached && cached.expiresAt > Date.now()) return cached.ips;
    try {
      const bootstrap = new dns.Resolver();
      bootstrap.setServers(['1.1.1.1', '8.8.8.8']);
      const nsHosts = await bootstrap.resolveNs(zone);
      const ips = (await Promise.all(
        nsHosts.map((ns) => bootstrap.resolve4(ns).catch(() => []))
      )).flat();
      const unique = [...new Set(ips)];
      if (unique.length) {
        zoneNsCache.set(zone, { ips: unique, expiresAt: Date.now() + 10 * 60 * 1000 });
        return unique;
      }
    } catch (_) {}
    return [];
  };

  const resolveDoHARecords = async (hostname) => {
    const queryResolver = (endpoint) => new Promise((resolve) => {
      const url = new URL(endpoint);
      url.searchParams.set('name', hostname);
      url.searchParams.set('type', 'A');
      const req = https.get(url, { headers: { Accept: 'application/dns-json' } }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          try {
            const answer = JSON.parse(body);
            const addresses = (answer.Answer || [])
              .filter((record) => record.type === 1 && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(record.data))
              .map((record) => record.data);
            resolve(answer.Status === 0 ? addresses : []);
          } catch (_) { resolve([]); }
        });
      });
      req.setTimeout(healthRequestTimeoutMs, () => req.destroy(new Error('DNS-over-HTTPS check timed out')));
      req.once('error', () => resolve([]));
    });
    const results = await Promise.all([
      queryResolver('https://dns.google/resolve'),
      queryResolver('https://cloudflare-dns.com/dns-query'),
    ]);
    return [...new Set(results.flat())];
  };

  const resolveARecords = async (hostname, allowDoHFallback = false) => {
    const authIps = await getAuthResolvers(hostname);
    if (authIps.length) {
      try {
        const resolver = new dns.Resolver({ timeout: 2500, tries: 1 });
        resolver.setServers(authIps);
        const ips = await resolver.resolve4(hostname);
        if (Array.isArray(ips) && ips.length) return ips;
      } catch (_) {}
    }
    return allowDoHFallback ? resolveDoHARecords(hostname) : [];
  };

  const fetchMetricsQuickTunnelUrl = () => new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:20241/quicktunnel', { timeout: 1500 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          if (parsed?.hostname && /(?:[a-zA-Z0-9-]+\.)+trycloudflare\.com$/i.test(parsed.hostname)) {
            resolve(`https://${parsed.hostname}`);
            return;
          }
        } catch (_) {}
        resolve(null);
      });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.once('error', () => resolve(null));
  });

  const scheduleRestart = (delay = retryDelayMs) => {
    if (shuttingDown) return;
    if (cfRetryTimer) clearTimeout(cfRetryTimer);
    cfRetryTimer = setTimeout(() => {
      cfRetryTimer = null;
      if (!shuttingDown) runCloudflare();
    }, delay);
  };

  // ---- Search for a hostname whose DNS Cloudflare publishes right away. ----
  // Cloudflare issues two kinds of quick-tunnel name:
  //   *.z1.trycloudflare.com  -> DNS record exists ~1-2s after the URL appears
  //   *.trycloudflare.com     -> DNS record only appears minutes later
  // The first candidate is kept alive as a fallback while we spend a bounded
  // budget (maxTunnelSpawns / searchWindowMs) rolling for a name that resolves
  // immediately. Whichever candidate's DNS record shows up first wins and is
  // the URL that gets published; a later fast name may upgrade an earlier one.
  let searchFirstUrlAt = 0;       // when the first candidate URL was issued
  let searchRateLimited = false;  // Cloudflare answered 429/1015: stop creating tunnels
  let searchRolling = false;      // a replacement candidate is currently starting
  let announcedUrl = '';          // URL whose QR code has already been printed
  let fallbackChild = null;       // oldest candidate, kept alive as the fallback
  let fallbackUrl = '';

  const canRoll = () => !shuttingDown
    && !searchRateLimited
    && !searchRolling
    && cfSpawnCount < maxTunnelSpawns
    && (!searchFirstUrlAt || Date.now() - searchFirstUrlAt <= searchWindowMs);

  const rollsExhausted = () => shuttingDown
    || searchRateLimited
    || cfSpawnCount >= maxTunnelSpawns
    || (searchFirstUrlAt && Date.now() - searchFirstUrlAt > searchWindowMs);

  const announceLink = (url, note) => {
    const verdict = claimPublicLink('cloudflare', url, { upgrade: true });
    if (verdict === 'rejected') return false;
    announcedUrl = url;
    printPublicQr(
      verdict === 'upgraded' ? 'FASTER PUBLIC LINK READY (Cloudflare Quick Tunnel)' : 'PUBLIC 5G LINK READY (Cloudflare Quick Tunnel)',
      url,
      note
    );
    return true;
  };

  const runCloudflare = ({ roll = false } = {}) => {
    if (shuttingDown) return false;
    if (cfProcess && !roll) return false;
    if (roll && !canRoll()) return false;
    if (!roll) {
      // Fresh search: the previous attempt is gone, so restart the roll budget.
      cfSpawnCount = 0;
      searchFirstUrlAt = 0;
      searchRateLimited = false;
      searchRolling = false;
      fallbackChild = null;
      fallbackUrl = '';
    }
    cfSpawnCount += 1;
    if (roll) searchRolling = true;
    cfAttempt += 1;
    console.log(roll
      ? `   DNS is slow for that name — rolling for a faster one (try ${cfSpawnCount}/${maxTunnelSpawns})...`
      : `   Starting Cloudflare tunnel (attempt ${cfAttempt})...`);

    let candidateUrl = null;
    let candidateStartedAt = 0;
    let childAnnounced = false;
    let confirmedLive = false;
    let checking = false;
    let verifiedOnce = false;
    let failedChecks = 0;
    let dnsTimer = null;
    let healthTimer = null;
    let metricsTimer = null;
    let lastError = '';
    let rateLimitLogged = false;

    const child = spawn(
      cloudflaredPath,
      ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--edge-ip-version', '4', '--url', tunnelTarget],
      { windowsHide: false, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    cfProcess = child;
    cfChildren.add(child);

    const clearTimers = () => {
      if (dnsTimer) clearInterval(dnsTimer);
      if (healthTimer) clearInterval(healthTimer);
      if (metricsTimer) clearInterval(metricsTimer);
      dnsTimer = null;
      healthTimer = null;
      metricsTimer = null;
    };

    const startHealthMonitoring = () => {
      if (healthTimer) return;
      const runCheck = async () => {
        if (shuttingDown || child.exitCode !== null || !childAnnounced) return;
        if (checking) return;
        checking = true;
        let healthy = false;
        try {
          const ips = await resolveARecords(new URL(candidateUrl).hostname, true);
          healthy = ips.length ? await probePublicDashboard(candidateUrl, ips) : false;
        } catch (_) {}
        checking = false;
        if (shuttingDown || child.exitCode !== null) return;
        if (healthy) {
          failedChecks = 0;
          if (!verifiedOnce) {
            verifiedOnce = true;
            console.log(`✅ DNS & dashboard verified live: ${candidateUrl}`);
            if (healthTimer) clearInterval(healthTimer);
            healthTimer = setInterval(runCheck, healthCheckMs);
          }
          return;
        }
        if (verifiedOnce) {
          failedChecks += 1;
          if (failedChecks >= healthFailureLimit) {
            console.warn('   Public link health check failed; keeping tunnel open and re-checking...');
          }
        }
      };
      runCheck();
      healthTimer = setInterval(runCheck, candidateCheckMs);
    };

    const setCandidate = (url) => {
      if (candidateUrl || !url) return;
      candidateUrl = url.replace(/[),.;]+$/, '');
      child.tunnelUrl = candidateUrl;
      candidateStartedAt = Date.now();
      searchRateLimited = false;
      searchRolling = false;
      if (!searchFirstUrlAt) searchFirstUrlAt = Date.now();
      if (metricsTimer) { clearInterval(metricsTimer); metricsTimer = null; }
      if (!fallbackUrl) {
        fallbackChild = child;
        fallbackUrl = candidateUrl;
      }

      let host = '';
      let fastZone = false;
      try {
        host = new URL(candidateUrl).hostname;
        fastZone = host.split('.').length >= 4; // e.g. words.z1.trycloudflare.com
      } catch (_) { return; }
      console.log(`   Tunnel URL issued${fastZone ? ' (fast-DNS zone)' : ''}: ${candidateUrl}`);

      const stopDnsPoll = () => {
        if (dnsTimer) { clearInterval(dnsTimer); dnsTimer = null; }
      };

      const publish = (note) => {
        if (!announceLink(candidateUrl, note)) { stopDnsPoll(); return false; }
        childAnnounced = true;
        child.tunnelAnnounced = true;
        startHealthMonitoring();
        return true;
      };

      const pollDns = async () => {
        if (shuttingDown || child.exitCode !== null) { stopDnsPoll(); return; }
        const elapsed = Date.now() - candidateStartedAt;
        let ips = [];
        try { ips = await resolveARecords(host, elapsed >= 20000); } catch (_) {}
        if (shuttingDown || child.exitCode !== null) { stopDnsPoll(); return; }

        if (ips.length) {
          if (!childAnnounced) {
            // This hostname resolves: publish it and drop every other candidate.
            if (publish()) {
              for (const other of [...cfChildren]) if (other !== child) killTunnelChild(other);
              confirmedLive = true;
              console.log(`✅ DNS published — public link is live: ${candidateUrl}`);
              stopDnsPoll();
            }
            return;
          }
          // Our published URL may have been replaced by a newer one whose tunnel
          // has since died — re-claim ours if so, then confirm it is live once.
          if (!publicLink || publicLink.url !== candidateUrl) {
            if (!announceLink(candidateUrl, undefined)) return;
          }
          if (!confirmedLive) {
            confirmedLive = true;
            stopDnsPoll();
            console.log(`✅ DNS published — public link is live: ${candidateUrl}`);
          }
          return;
        }

        if (elapsed < candidateDnsWaitMs) return;

        // No DNS record yet. Keep rolling for a hostname Cloudflare provisions
        // fast (bounded by the spawn budget / search window). Once that budget
        // is spent, publish the fallback with an honest note — a roll that is
        // still in flight may upgrade it later if its name resolves.
        if (canRoll()) {
          runCloudflare({ roll: true });
          return;
        }
        if (!announcedUrl && child === fallbackChild && rollsExhausted()) {
          const slowNote = "(Cloudflare is slow to publish this hostname's DNS — the link goes live within a few minutes. Re-scan if it does not open right away.)";
          if (publish(slowNote)) {
            // Keep checking in the background and confirm once DNS appears.
            clearInterval(dnsTimer);
            dnsTimer = setInterval(pollDns, 3000);
          }
        }
      };
      dnsTimer = setInterval(pollDns, dnsPollMs);
      pollDns();
    };

    metricsTimer = setInterval(async () => {
      if (candidateUrl || child.exitCode !== null) return;
      // With several tunnels alive, port 20241 belongs to a different instance.
      if (cfChildren.size > 1) return;
      const discovered = await fetchMetricsQuickTunnelUrl();
      if (discovered && !candidateUrl && child.exitCode === null) setCandidate(discovered);
    }, metricsPollMs);

    const handleOutput = (data) => {
      const output = data.toString();
      if (!rateLimitLogged && /1015|429 Too Many Requests/i.test(output)) {
        rateLimitLogged = true;
        searchRateLimited = true;
        console.warn('   Cloudflare rate-limited new tunnel requests (error 1015) — backing off.');
      }
      const urlMatch = output.match(quickTunnelUrlPattern);
      if (urlMatch && !candidateUrl) setCandidate(urlMatch[0]);
      const relevantLines = output.split(/\r?\n/).filter((line) => /err|error|fail|unable|retry|registered tunnel|connection established/i.test(line));
      if (!candidateUrl && relevantLines.length) {
        lastError = relevantLines[relevantLines.length - 1].trim();
        console.log(`   ${lastError}`);
        if (/failed to dial|7844/i.test(lastError)) {
          console.log('   [Hint] Outbound TCP port 7844 may be blocked by venue Wi-Fi — try a mobile hotspot or Tailscale Funnel.');
        }
      }
    };

    child.stdout.on('data', handleOutput);
    child.stderr.on('data', handleOutput);
    child.once('error', (error) => {
      lastError = error.message;
      console.error(`   Could not start cloudflared: ${lastError}`);
    });
    child.once('close', (code, signal) => {
      clearTimers();
      cfChildren.delete(child);
      if (cfProcess === child) {
        cfProcess = null;
        searchRolling = false;
      }

      const wasAnnounced = !!candidateUrl && announcedUrl === candidateUrl;
      let switched = false;
      if (publicLink && publicLink.source === 'cloudflare' && publicLink.url === candidateUrl) {
        const survivor = [...cfChildren].find((c) => c !== child && c.exitCode === null && c.tunnelUrl);
        if (survivor && survivor.tunnelAnnounced) {
          // An already-published candidate is still serving: point at it instead.
          publicLink.url = survivor.tunnelUrl;
          announcedUrl = survivor.tunnelUrl;
          savePublicUrl(survivor.tunnelUrl);
          switched = true;
          console.log(`   Switched to the remaining live link: ${survivor.tunnelUrl}`);
        } else {
          publicLink = null;
          announcedUrl = '';
          savePublicUrl('');
        }
      }
      if (fallbackChild === child) {
        fallbackChild = null;
        fallbackUrl = '';
        const other = cfProcess && cfProcess.exitCode === null && cfProcess.tunnelUrl;
        if (other) {
          fallbackChild = cfProcess;
          fallbackUrl = cfProcess.tunnelUrl;
        }
      }

      if (shuttingDown || child.tunnelIntentionalKill) return;

      const status = signal ? `signal ${signal}` : `code ${code}`;
      if (wasAnnounced && !switched) console.error(`\n[ERROR] Cloudflare tunnel stopped (${status}).`);
      else if (!wasAnnounced) console.error(`   Tunnel attempt ended (${status})${lastError ? `: ${lastError}` : ''}.`);

      const liveChild = [...cfChildren].some((c) => c.exitCode === null);
      if (liveChild) return; // another candidate is still running and will carry on

      const delay = Math.min(retryDelayMs * Math.pow(1.5, Math.max(0, cfAttempt - 1)), maxRetryDelayMs);
      console.log(`   Retrying with a fresh tunnel in ${Math.round(delay / 1000)} seconds...`);
      scheduleRestart(delay);
    });

    return true;
  };

  runCloudflare();
};

const cleanup = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  if (cfRetryTimer) clearTimeout(cfRetryTimer);
  savePublicUrl('');
  stopSshTunnel();
  stopCloudflared();
  stopTailscaleFunnel();
};

process.on('SIGINT', () => { cleanup(); process.exit(0); });
process.on('SIGTERM', () => { cleanup(); process.exit(0); });
process.on('exit', cleanup);

(async () => {
  const startedTailscale = await tryStartTailscaleFunnel();
  if (!startedTailscale && !shuttingDown) {
    // Start BOTH in parallel. tryStartInstantSshTunnel is a supervision loop
    // that only returns when every instant service has failed (or on
    // shutdown), so Cloudflare must not be gated behind it: start Cloudflare
    // here, where it either becomes the announced link (instant tunnels all
    // failed) or takes over an announced instant link later ("FASTER PUBLIC
    // LINK READY") when it mints a hostname whose DNS resolves quickly.
    console.log('   Starting Cloudflare in the background — it upgrades the link when its hostname resolves fast.');
    startCloudflareFallback();
    await tryStartInstantSshTunnel();
  }
})();
