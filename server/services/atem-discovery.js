const os = require('os');
const { spawn } = require('child_process');
const { Atem, Enums } = require('atem-connection');

const DISCOVERY_TIMEOUT_MS = 900;
const MAX_PARALLEL_PROBES = 32;

function getLocalSubnets() {
  const subnets = new Set();
  for (const adapters of Object.values(os.networkInterfaces())) {
    for (const adapter of adapters || []) {
      if (adapter.family !== 'IPv4' || adapter.internal || !adapter.address || !adapter.netmask) continue;
      const ip = adapter.address.split('.').map(Number);
      const mask = adapter.netmask.split('.').map(Number);
      const network = ip.map((octet, index) => octet & mask[index]);
      const hostBits = mask.reduce((bits, octet) => bits + (8 - octet.toString(2).replace(/0/g, '').length), 0);
      if (hostBits <= 1 || hostBits > 8) continue;
      subnets.add({ network, hostCount: (2 ** hostBits) - 2 });
    }
  }
  return [...subnets];
}

function addressesForSubnet(subnet) {
  const addresses = [];
  for (let host = 1; host <= subnet.hostCount; host += 1) {
    const value = subnet.network[3] + host;
    const address = [...subnet.network];
    address[3] = value;
    if (value <= 254) addresses.push(address.join('.'));
  }
  return addresses;
}

function probeAtem(ip) {
  return new Promise((resolve) => {
    const atem = new Atem();
    let settled = false;
    const finish = async (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { await atem.disconnect(); } catch (_) {}
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), DISCOVERY_TIMEOUT_MS);

    atem.once('connected', () => {
      const info = atem.state?.info || {};
      const model = info.productIdentifier ||
        (info.model !== undefined ? Enums.Model[info.model] : '') ||
        'Blackmagic ATEM';
      finish({
        ip,
        port: 9910,
        manufacturer: 'Blackmagic',
        model,
        transport: 'network',
        connection: `UDP ${ip}:9910`,
        controlSupported: true,
        usbControlSupported: false,
      });
    });
    atem.once('error', () => finish(null));
    try {
      atem.connect(ip);
    } catch (_) {
      finish(null);
    }
  });
}

async function probeInBatches(addresses) {
  const found = [];
  for (let index = 0; index < addresses.length; index += MAX_PARALLEL_PROBES) {
    const batch = addresses.slice(index, index + MAX_PARALLEL_PROBES);
    const results = await Promise.all(batch.map(probeAtem));
    found.push(...results.filter(Boolean));
  }
  return found;
}

function detectUsbBlackmagic() {
  if (process.platform !== 'win32') {
    return Promise.resolve([]);
  }

  return new Promise((resolve) => {
    const script = [
      '$items = Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue |',
      'Where-Object { $_.FriendlyName -match "Blackmagic|ATEM|DeckLink" } |',
      'Select-Object Class, FriendlyName, InstanceId, Status;',
      '$items | ConvertTo-Json -Compress',
    ].join(' ');
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      windowsHide: true,
    });
    let output = '';
    child.stdout.on('data', (data) => { output += data.toString(); });
    child.once('close', () => {
      try {
        const parsed = output.trim() ? JSON.parse(output) : [];
        const items = Array.isArray(parsed) ? parsed : [parsed];
        const devices = new Map();
        items.filter((item) => item && /^USB\\/i.test(item.InstanceId || '')).forEach((item) => {
          const instanceId = item.InstanceId || '';
          const physicalId = instanceId.replace(/&MI_[^\\]+\\[^\\]+$/, '').replace(/\\[^\\]+$/, '');
          const key = physicalId || item.FriendlyName || 'blackmagic-usb-device';
          if (!devices.has(key) || /ATEM/i.test(item.FriendlyName || '')) {
            devices.set(key, item);
          }
        });
        resolve([...devices.values()].map((item) => ({
          manufacturer: 'Blackmagic',
          model: item.FriendlyName || 'Blackmagic USB device',
          transport: 'usb',
          connection: `USB (${item.Class || 'device'})`,
          status: item.Status || 'Unknown',
          instanceId: item.InstanceId || '',
          controlSupported: false,
          usbControlSupported: false,
          note: 'USB is available for video/audio capture. ATEM control still requires network UDP 9910.',
        })));
      } catch (_) {
        resolve([]);
      }
    });
    child.once('error', () => resolve([]));
  });
}

async function discoverAtems() {
  const addresses = getLocalSubnets().flatMap(addressesForSubnet);
  const [network, usb] = await Promise.all([
    probeInBatches(addresses),
    detectUsbBlackmagic(),
  ]);
  return { network, usb, scannedAddresses: addresses.length };
}

module.exports = { discoverAtems };
