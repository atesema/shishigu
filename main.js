'use strict';

// ሽሽጉ — main process
// Controls real WireGuard tunnels on Windows by driving the official
// wireguard.exe CLI. Connecting/disconnecting installs or removes a
// Windows tunnel *service*, which requires administrator rights — so those
// two actions are launched elevated and trigger a single UAC prompt each.
// Status polling uses non-privileged calls (sc query + Get-NetAdapterStatistics)
// so we never nag the user with UAC just to refresh the dashboard.

const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const { spawn, execFile } = require('child_process');

// ---------------------------------------------------------------------------
// Locating the WireGuard installation
// ---------------------------------------------------------------------------
const WG_DIRS = [
  'C:\\Program Files\\WireGuard',
  'C:\\Program Files (x86)\\WireGuard',
];

function findWireGuardDir() {
  for (const dir of WG_DIRS) {
    if (fs.existsSync(path.join(dir, 'wireguard.exe'))) return dir;
  }
  return null;
}

function wgExe() {
  const dir = findWireGuardDir();
  return dir ? path.join(dir, 'wireguard.exe') : null;
}

function wgToolExe() {
  const dir = findWireGuardDir();
  return dir ? path.join(dir, 'wg.exe') : null;
}

// ---------------------------------------------------------------------------
// Config storage
// ---------------------------------------------------------------------------
function configsDir() {
  const dir = path.join(app.getPath('userData'), 'configs');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// WireGuard tunnel/service/adapter names must be short and free of spaces and
// most punctuation. Sanitize whatever the user's file was called.
function sanitizeName(raw) {
  let name = String(raw).replace(/\.conf$/i, '');
  name = name.replace(/[^a-zA-Z0-9_=+.-]/g, '_');
  if (name.length > 32) name = name.slice(0, 32);
  if (!name) name = 'tunnel';
  return name;
}

function listConfigs() {
  const dir = configsDir();
  return fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.conf'))
    .map((f) => {
      const name = f.replace(/\.conf$/i, '');
      let endpoint = '';
      try {
        const txt = fs.readFileSync(path.join(dir, f), 'utf8');
        const m = txt.match(/^\s*Endpoint\s*=\s*(.+)\s*$/im);
        if (m) endpoint = m[1].trim();
      } catch (_) {}
      return { name, endpoint };
    });
}

// ---------------------------------------------------------------------------
// Process helpers
// ---------------------------------------------------------------------------
function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, ...opts }, (err, stdout, stderr) => {
      resolve({ err, stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

// Run an elevated command via PowerShell Start-Process -Verb RunAs.
// Resolves { ok, cancelled, message }. A cancelled UAC prompt surfaces a
// specific error we can translate into a friendly message.
function runElevated(filePath, argList) {
  return new Promise((resolve) => {
    const psArgs = argList.map((a) => `'${a.replace(/'/g, "''")}'`).join(',');
    const psCommand =
      `try { ` +
      `$p = Start-Process -FilePath '${filePath.replace(/'/g, "''")}' ` +
      `-ArgumentList ${psArgs} -Verb RunAs -WindowStyle Hidden -Wait -PassThru; ` +
      `exit $p.ExitCode } catch { Write-Error $_.Exception.Message; exit 1223 }`;

    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCommand],
      { windowsHide: true }
    );

    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d.toString()));
    child.on('close', (code) => {
      if (code === 0) return resolve({ ok: true });
      // 1223 == ERROR_CANCELLED (user dismissed the UAC prompt)
      if (code === 1223 || /cancell?ed|denied/i.test(stderr)) {
        return resolve({
          ok: false,
          cancelled: true,
          message: 'Windows permission prompt was cancelled.',
        });
      }
      resolve({ ok: false, message: stderr.trim() || `Exited with code ${code}` });
    });
    child.on('error', (e) => resolve({ ok: false, message: e.message }));
  });
}

// ---------------------------------------------------------------------------
// WireGuard operations
// ---------------------------------------------------------------------------
async function connect(name) {
  const exe = wgExe();
  if (!exe) return { ok: false, message: 'WireGuard is not installed.' };
  const conf = path.join(configsDir(), `${name}.conf`);
  if (!fs.existsSync(conf)) return { ok: false, message: 'Config not found.' };

  // Make sure no stale service with this name is lingering.
  await disconnect(name).catch(() => {});
  const res = await runElevated(exe, ['/installtunnelservice', conf]);
  return res;
}

async function disconnect(name) {
  const exe = wgExe();
  if (!exe) return { ok: false, message: 'WireGuard is not installed.' };
  const res = await runElevated(exe, ['/uninstalltunnelservice', name]);
  return res;
}

// Service state without elevation.
async function serviceState(name) {
  const { stdout } = await run('sc', ['query', `WireGuardTunnel$${name}`]);
  if (/RUNNING/i.test(stdout)) return 'running';
  if (/STOPPED|START_PENDING|STOP_PENDING/i.test(stdout)) return 'pending';
  return 'stopped';
}

// Adapter byte counters without elevation. Adapter name == tunnel name.
async function adapterStats(name) {
  const ps =
    `$s = Get-NetAdapterStatistics -Name '${name.replace(/'/g, "''")}' ` +
    `-ErrorAction SilentlyContinue; ` +
    `if ($s) { "$($s.ReceivedBytes) $($s.SentBytes)" }`;
  const { stdout } = await run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    ps,
  ]);
  const m = stdout.trim().match(/(\d+)\s+(\d+)/);
  if (!m) return { rx: 0, tx: 0 };
  return { rx: parseInt(m[1], 10), tx: parseInt(m[2], 10) };
}

async function status(name) {
  if (!name) return { state: 'stopped', rx: 0, tx: 0 };
  const state = await serviceState(name);
  if (state !== 'running') return { state, rx: 0, tx: 0 };
  const { rx, tx } = await adapterStats(name);
  return { state: 'running', rx, tx };
}

function publicIp() {
  return new Promise((resolve) => {
    const req = https.get('https://api.ipify.org', { timeout: 6000 }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve(data.trim()));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------
let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 420,
    height: 660,
    minWidth: 380,
    minHeight: 600,
    resizable: true,
    backgroundColor: '#0b1020',
    title: 'ሽሽጉ',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  Menu.setApplicationMenu(null);
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.on('closed', () => (mainWindow = null));
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
ipcMain.handle('wg:installed', () => ({ installed: !!wgExe() }));

ipcMain.handle('config:list', () => listConfigs());

ipcMain.handle('config:import', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Import a WireGuard config',
    filters: [{ name: 'WireGuard config', extensions: ['conf'] }],
    properties: ['openFile', 'multiSelections'],
  });
  if (result.canceled) return { imported: 0 };
  let imported = 0;
  for (const file of result.filePaths) {
    try {
      const base = sanitizeName(path.basename(file));
      let dest = path.join(configsDir(), `${base}.conf`);
      let i = 2;
      while (fs.existsSync(dest)) {
        dest = path.join(configsDir(), `${base}-${i}.conf`);
        i += 1;
      }
      fs.copyFileSync(file, dest);
      imported += 1;
    } catch (_) {}
  }
  return { imported };
});

ipcMain.handle('config:delete', async (_e, name) => {
  await disconnect(name).catch(() => {});
  try {
    fs.unlinkSync(path.join(configsDir(), `${name}.conf`));
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e.message };
  }
});

ipcMain.handle('vpn:connect', (_e, name) => connect(name));
ipcMain.handle('vpn:disconnect', (_e, name) => disconnect(name));
ipcMain.handle('vpn:status', (_e, name) => status(name));
ipcMain.handle('net:publicip', () => publicIp());
ipcMain.handle('app:open-configs', () => shell.openPath(configsDir()));

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------
app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
