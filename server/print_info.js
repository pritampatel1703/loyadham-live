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
const tunnelPort = 5173;
const tunnelTarget = `http://127.0.0.1:${tunnelPort}`;
// Matches both *.trycloudflare.com and delegated subzones like *.z1.trycloudflare.com
const quickTunnelUrlPattern = /https:\/\/(?!api\.)(?:[a-zA-Z0-9-]+\.)+trycloudflare\.com/i;
const tailscaleUrlPattern = /https:\/\/[a-zA-Z0-9.-]+\.ts\.net/i;
const candidateCheckMs = 2000;
const healthCheckMs = 15000;
const healthFailureLimit = 3;
const healthRequestTimeoutMs = 8000;
const retryDelayMs = 5000;
const maxRetryDelayMs = 30000;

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

const printPublicQr = (label, url, extraNote) => {
  console.log('\n===================================================');
  console.log(`✅ ${label}:`);
  console.log(`👉 ${url}`);
  console.log('===================================================\n');
  console.log('SCAN THIS ON MOBILE PHONES:\n');
  qrcode.generate(url, { small: true }, (qrcodeStr) => {
    console.log(qrcodeStr);
    if (extraNote) console.log(`\n${extraNote}`);
    console.log('(Press Ctrl+C to stop when the event is over)\n');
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

const tryStartTailscaleFunnel = async () => {
  const tsExe = findTailscaleExe();
  if (!tsExe) return false;

  const statusRes = await runExec(tsExe, ['status', '--json'], 8000);
  if (!statusRes.ok || !statusRes.stdout.trim()) {
    if (statusRes.code === 'ENOENT') {
      console.log('   [Tip] Install Tailscale for an instant permanent HTTPS link (zero NXDOMAIN wait):');
      console.log('         winget install --id Tailscale.Tailscale -e\n');
    } else {
      console.log('   [Tailscale] Installed, but not reachable yet — falling back to Cloudflare...');
    }
    return false;
  }

  let status;
  try { status = JSON.parse(statusRes.stdout); } catch (_) { return false; }
  if (status.BackendState !== 'Running' || !status.Self?.DNSName) {
    console.log(`   [Tailscale] State is "${status.BackendState || 'unknown'}" — sign in to Tailscale for an instant permanent link.`);
    console.log('   Falling back to Cloudflare for now...\n');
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
      console.log('   Falling back to Cloudflare for now...\n');
    }
    return false;
  }

  const urlMatch = combined.match(tailscaleUrlPattern);
  const finalUrl = (urlMatch ? urlMatch[0] : funnelUrl).replace(/\/+$/, '');
  tailscaleExeUsed = tsExe;
  tailscaleFunnelActive = true;
  savePublicUrl(finalUrl);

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

  const runCloudflare = () => {
    if (shuttingDown || cfProcess) return;
    cfAttempt += 1;
    console.log(`   Starting Cloudflare tunnel (attempt ${cfAttempt})...`);

    let candidateUrl = null;
    let candidateStartedAt = 0;
    let ready = false;
    let checking = false;
    let failedChecks = 0;
    let candidateTimer = null;
    let healthTimer = null;
    let metricsTimer = null;
    let lastError = '';

    const child = spawn(
      cloudflaredPath,
      ['tunnel', '--no-autoupdate', '--edge-ip-version', '4', '--url', tunnelTarget],
      { windowsHide: false, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    cfProcess = child;

    const clearTimers = () => {
      if (candidateTimer) clearInterval(candidateTimer);
      if (healthTimer) clearInterval(healthTimer);
      if (metricsTimer) clearInterval(metricsTimer);
      candidateTimer = null;
      healthTimer = null;
      metricsTimer = null;
    };

    const setCandidate = (url) => {
      if (ready || candidateUrl || !url) return;
      candidateUrl = url.replace(/[),.;]+$/, '');
      candidateStartedAt = Date.now();
      ready = true;
      if (metricsTimer) { clearInterval(metricsTimer); metricsTimer = null; }
      savePublicUrl(candidateUrl);

      printPublicQr(
        'PUBLIC 5G LINK READY (Cloudflare Quick Tunnel)',
        candidateUrl,
        '(If a browser shows NXDOMAIN right away, wait 1–2 min for Cloudflare DNS and refresh.)'
      );

      let verifiedOnce = false;
      const runCheck = async () => {
        if (checking || child !== cfProcess || !ready) return;
        checking = true;
        const elapsedMs = Date.now() - candidateStartedAt;
        const ips = await resolveARecords(new URL(candidateUrl).hostname, elapsedMs >= 20000);
        const healthy = ips.length ? await probePublicDashboard(candidateUrl, ips) : false;
        checking = false;
        if (child !== cfProcess || !ready) return;

        if (healthy) {
          failedChecks = 0;
          if (!verifiedOnce) {
            verifiedOnce = true;
            console.log(`✅ DNS & dashboard verified live: ${candidateUrl}`);
            if (candidateTimer) { clearInterval(candidateTimer); candidateTimer = null; }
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
      candidateTimer = setInterval(runCheck, candidateCheckMs);
    };

    metricsTimer = setInterval(async () => {
      if (ready || candidateUrl || child !== cfProcess) return;
      const discovered = await fetchMetricsQuickTunnelUrl();
      if (discovered && child === cfProcess) setCandidate(discovered);
    }, 2000);

    const handleOutput = (data) => {
      const output = data.toString();
      const urlMatch = output.match(quickTunnelUrlPattern);
      if (urlMatch && !ready && !candidateUrl) setCandidate(urlMatch[0]);
      const relevantLines = output.split(/\r?\n/).filter((line) => /err|error|fail|unable|retry|registered tunnel|connection established/i.test(line));
      if (!ready && relevantLines.length) {
        lastError = relevantLines[relevantLines.length - 1].trim();
        console.log(`   ${lastError}`);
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
      if (cfProcess === child) cfProcess = null;
      savePublicUrl('');
      if (shuttingDown || cfRetryTimer) return;
      const status = signal ? `signal ${signal}` : `code ${code}`;
      if (ready) console.error(`\n[ERROR] Cloudflare tunnel stopped (${status}).`);
      else console.error(`   Tunnel attempt ended (${status})${lastError ? `: ${lastError}` : ''}.`);
      const delay = Math.min(retryDelayMs * Math.pow(1.5, Math.max(0, cfAttempt - 1)), maxRetryDelayMs);
      console.log(`   Retrying with a fresh tunnel in ${Math.round(delay / 1000)} seconds...`);
      scheduleRestart(delay);
    });
  };

  runCloudflare();
};

const cleanup = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  if (cfRetryTimer) clearTimeout(cfRetryTimer);
  savePublicUrl('');
  try { cfProcess?.kill(); } catch (_) {}
  if (tailscaleFunnelActive && tailscaleExeUsed) {
    tailscaleFunnelActive = false;
    try {
      const stopper = spawn(tailscaleExeUsed, ['funnel', '--https=443', 'off'], { windowsHide: true, stdio: 'ignore' });
      stopper.unref();
    } catch (_) {}
  }
};

process.on('SIGINT', () => { cleanup(); process.exit(0); });
process.on('SIGTERM', () => { cleanup(); process.exit(0); });
process.on('exit', cleanup);

(async () => {
  const startedTailscale = await tryStartTailscaleFunnel();
  if (!startedTailscale && !shuttingDown) {
    startCloudflareFallback();
  }
})();
