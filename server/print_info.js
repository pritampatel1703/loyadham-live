const os = require('os');
const { spawn } = require('child_process');
const qrcode = require('qrcode-terminal');
const path = require('path');
const fs = require('fs');

const cloudflareUrlFile = path.join(__dirname, 'cloudflare_url.txt');
const cloudflaredPath = path.join(__dirname, '..', 'cloudflared.exe');
const tunnelTarget = 'http://localhost:5173';
const maxRetries = 12;
const retryDelayMs = 5000;
const quickTunnelUrlPattern = /https:\/\/(?!api\.)[a-zA-Z0-9-]+\.trycloudflare\.com/;

// 1. Get Local IP Address
let localIP = 'localhost';
const interfaces = os.networkInterfaces();
for (const name of Object.keys(interfaces)) {
  for (const iface of interfaces[name]) {
    // Skip over internal and non-ipv4 addresses
    if ('IPv4' !== iface.family || iface.internal !== false) continue;
    // Prefer Wi-Fi or Ethernet
    if (localIP === 'localhost') {
      localIP = iface.address;
    }
  }
}

console.log('\n===================================================');
console.log('  SERVER IS RUNNING! (Keep all windows open)');
console.log('===================================================');
console.log('\n💻 1. DASHBOARD (Your Laptop):');
console.log('   Go to: http://localhost:5173/dashboard');
console.log('\n🎥 2. DJI / GOPRO (Local Event Wi-Fi):');
console.log(`   RTMP URL: rtmp://${localIP}:1935/live/dji1`);
console.log(`   (Or use dji2, gopro1, etc for multiple cameras)`);
console.log('\n📱 3. MOBILE PHONES (4G/5G or Wi-Fi):');
console.log('   Generating Cloudflare Link & QR Code... Please wait.\n');

if (!fs.existsSync(cloudflaredPath)) {
  console.error(`\n[ERROR] Cloudflare Tunnel binary was not found:\n${cloudflaredPath}`);
  console.error('Run start_event.bat again so it can download cloudflared.exe.');
  process.exitCode = 1;
} else {
  fs.writeFileSync(cloudflareUrlFile, '');

  let retryCount = 0;
  let tunnelReady = false;

  function startTunnel() {
    retryCount += 1;
    console.log(`   Starting Cloudflare tunnel (attempt ${retryCount}/${maxRetries})...`);

    const cloudflare = spawn(
      cloudflaredPath,
      ['tunnel', '--no-autoupdate', '--url', tunnelTarget],
      { windowsHide: false }
    );
    let lastError = '';

    const handleOutput = (data) => {
      const output = data.toString();
      const urlMatch = output.match(quickTunnelUrlPattern);

      if (urlMatch && !tunnelReady) {
        tunnelReady = true;
        const url = urlMatch[0];
        fs.writeFileSync(cloudflareUrlFile, url);

        console.log('\n===================================================');
        console.log('✅ PUBLIC 5G LINK READY:');
        console.log(`👉 ${url}`);
        console.log('===================================================\n');
        console.log('SCAN THIS ON MOBILE PHONES:\n');
        qrcode.generate(url, { small: true }, (qrcodeStr) => {
          console.log(qrcodeStr);
          console.log('\n(Press Ctrl+C to stop when the event is over)');
        });
      } else if (!tunnelReady && output.trim()) {
        lastError = output.trim().split(/\r?\n/).pop();
      }
    };

    cloudflare.stdout.on('data', handleOutput);
    cloudflare.stderr.on('data', handleOutput);
    cloudflare.once('error', (error) => {
      lastError = error.message;
    });
    cloudflare.once('close', (code) => {
      if (tunnelReady) {
        console.error(`\n[ERROR] Cloudflare tunnel stopped unexpectedly (code ${code}).`);
        tunnelReady = false;
        fs.writeFileSync(cloudflareUrlFile, '');
        if (retryCount < maxRetries) {
          console.log(`   Restarting tunnel in ${retryDelayMs / 1000} seconds...`);
          setTimeout(startTunnel, retryDelayMs);
        }
        return;
      }

      console.error(`   Tunnel attempt failed: ${lastError || `process exited with code ${code}`}`);
      if (retryCount < maxRetries) {
        console.log(`   Retrying in ${retryDelayMs / 1000} seconds...`);
        setTimeout(startTunnel, retryDelayMs);
      } else {
        console.error('\n[ERROR] Could not generate a Cloudflare link after multiple attempts.');
        console.error('Check internet access and DNS for api.trycloudflare.com, then restart start_event.bat.');
        console.error('The dashboard is available at http://localhost:5173/dashboard and the API at http://localhost:3001.');
        console.error('Keeping this window open so the local event server session does not end.');
        setInterval(() => {}, 60000);
      }
    });
  }

  startTunnel();
}
