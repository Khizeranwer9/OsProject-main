const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const si = require('systeminformation');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.use(express.static(path.join(__dirname, 'public')));

// Broadcast to all connected clients
function broadcast(data) {
  const msg = JSON.stringify(data);
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  });
}

// Collect all system metrics
async function collectMetrics() {
  try {
    const [
      cpu,
      cpuTemp,
      mem,
      processes,
      networkStats,
      diskIO,
      fsSize,
      osInfo,
      battery,
      graphics,
      load
    ] = await Promise.all([
      si.currentLoad(),
      si.cpuTemperature(),
      si.mem(),
      si.processes(),
      si.networkStats(),
      si.disksIO(),
      si.fsSize(),
      si.osInfo(),
      si.battery(),
      si.graphics(),
      si.currentLoad()
    ]);

    const topProcs = (processes.list || [])
      .sort((a, b) => b.cpu - a.cpu)
      .slice(0, 8)
      .map(p => ({
        name: p.name,
        cpu: parseFloat(p.cpu).toFixed(1),
        mem: parseFloat(p.memPercent).toFixed(1),
        pid: p.pid
      }));

    const netIface = (networkStats || []).find(n => n.operstate === 'up') || (networkStats || [])[0] || {};

    const disks = (fsSize || []).slice(0, 4).map(d => ({
      fs: d.fs,
      mount: d.mount,
      size: d.size,
      used: d.used,
      use: d.use
    }));

    const gpuControllers = (graphics.controllers || []).slice(0, 2).map(g => ({
      model: g.model,
      vram: g.vram,
      temperatureGpu: g.temperatureGpu
    }));

    return {
      timestamp: Date.now(),
      cpu: {
        load: parseFloat(cpu.currentLoad).toFixed(1),
        cores: (cpu.cpus || []).map(c => parseFloat(c.load).toFixed(1)),
       temp: cpuTemp.main ?? cpuTemp.max ?? null,
        user: parseFloat(cpu.currentLoadUser).toFixed(1),
        system: parseFloat(cpu.currentLoadSystem).toFixed(1)
      },
      memory: {
        total: mem.total,
        used: mem.used,
        free: mem.free,
        active: mem.active,
        swapTotal: mem.swaptotal,
        swapUsed: mem.swapused,
        percent: parseFloat((mem.used / mem.total) * 100).toFixed(1)
      },
      
processes: {
    all: processes.all || 0,
    running: (processes.list || []).filter(
        p => p.state === 'running'
    ).length,
    top: topProcs
},


      network: {
        iface: netIface.iface || 'N/A',
        rxSec: netIface.rx_sec || 0,
        txSec: netIface.tx_sec || 0,
        rxTotal: netIface.rx_bytes || 0,
        txTotal: netIface.tx_bytes || 0,
        operstate: netIface.operstate || 'unknown'
      },
     disk: {
    readSec: diskIO?.rIO_sec || 0,
    writeSec: diskIO?.wIO_sec || 0,
    drives: disks
},
      os: {
        platform: osInfo.platform,
        distro: osInfo.distro,
        release: osInfo.release,
        hostname: osInfo.hostname,
        arch: osInfo.arch,
        kernel: osInfo.kernel
      },
      battery: {
        hasBattery: battery.hasBattery,
        percent: battery.percent,
        isCharging: battery.isCharging
      },
      gpu: gpuControllers
    };
  } catch (err) {
    console.error('Metrics error:', err.message);
    return null;
  }
}

// Send metrics every 1.5 seconds
wss.on('connection', async (ws) => {
  console.log('Client connected');
  // Send immediately on connect
  const initial = await collectMetrics();
  if (initial) ws.send(JSON.stringify(initial));

  const interval = setInterval(async () => {
    if (ws.readyState === WebSocket.OPEN) {
      const data = await collectMetrics();
      if (data) ws.send(JSON.stringify(data));
    }
  }, 1500);

  ws.on('close', () => {
    clearInterval(interval);
    console.log('Client disconnected');
  });
});

const PORT = 3000;
server.listen(PORT, () => {
  console.log(`\n🚀 OS Monitor running at http://localhost:${PORT}\n`);
});