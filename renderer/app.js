'use strict';

const api = window.shishgu;

// --- state -----------------------------------------------------------------
let configs = [];        // [{ name, endpoint }]
let selected = null;     // name of the server the user picked
let connectedName = null;// name of the tunnel currently up (per status polling)
let busy = false;        // a connect/disconnect is in flight
let pollTimer = null;

// --- elements --------------------------------------------------------------
const el = (id) => document.getElementById(id);
const powerBtn = el('powerBtn');
const dialLabel = el('dialLabel');
const statusText = el('statusText');
const statsBox = el('stats');
const rxEl = el('rx');
const txEl = el('tx');
const ipEl = el('ip');
const listEl = el('serverList');
const emptyHint = el('emptyHint');
const toastEl = el('toast');
const needWg = el('needWg');

// --- helpers ---------------------------------------------------------------
function fmtBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(n) / Math.log(1024));
  return `${(n / Math.pow(1024, i)).toFixed(i ? 1 : 0)} ${u[i]}`;
}

let toastTimer = null;
function toast(msg, color) {
  toastEl.textContent = msg;
  toastEl.style.color = color || 'var(--amber)';
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3500);
}

function setDial(state) {
  // state: 'off' | 'pending' | 'on'
  powerBtn.className = `dial state-${state === 'on' ? 'on' : state === 'pending' ? 'pending' : 'off'}`;
  if (state === 'on') {
    dialLabel.textContent = 'On';
    statusText.textContent = `Connected to ${connectedName || selected}`;
    statsBox.classList.remove('hidden');
  } else if (state === 'pending') {
    dialLabel.textContent = '···';
    statusText.textContent = 'Working — check for a Windows permission prompt';
    statsBox.classList.add('hidden');
  } else {
    dialLabel.textContent = 'Off';
    statusText.textContent = selected ? `${selected} — tap to connect` : 'Not connected';
    statsBox.classList.add('hidden');
  }
}

// --- rendering -------------------------------------------------------------
function renderServers() {
  listEl.innerHTML = '';
  emptyHint.classList.toggle('hidden', configs.length > 0);

  for (const cfg of configs) {
    const li = document.createElement('li');
    li.className = 'server' + (cfg.name === connectedName ? ' active' : '');

    const dot = document.createElement('span');
    dot.className = 'server-dot';

    const info = document.createElement('div');
    info.className = 'server-info';
    const name = document.createElement('div');
    name.className = 'server-name';
    name.textContent = cfg.name;
    const ep = document.createElement('div');
    ep.className = 'server-endpoint';
    ep.textContent = cfg.endpoint || 'no endpoint listed';
    info.appendChild(name);
    info.appendChild(ep);

    const del = document.createElement('button');
    del.className = 'server-del';
    del.textContent = '🗑';
    del.title = 'Remove';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      removeServer(cfg.name);
    });

    li.appendChild(dot);
    li.appendChild(info);
    li.appendChild(del);
    li.addEventListener('click', () => selectServer(cfg.name));
    listEl.appendChild(li);
  }
}

// --- actions ---------------------------------------------------------------
async function refreshConfigs() {
  configs = await api.listConfigs();
  if (!selected && configs.length) selected = configs[0].name;
  if (selected && !configs.find((c) => c.name === selected)) selected = configs[0]?.name || null;
  renderServers();
  if (connectedName == null) setDial('off');
}

function selectServer(name) {
  if (busy) return;
  selected = name;
  if (!connectedName) setDial('off');
  renderServers();
}

async function importServers() {
  const res = await api.importConfig();
  if (res.imported > 0) {
    toast(`Imported ${res.imported} server${res.imported > 1 ? 's' : ''}`, 'var(--green)');
    await refreshConfigs();
  }
}

async function removeServer(name) {
  if (busy) return;
  await api.deleteConfig(name);
  if (name === connectedName) connectedName = null;
  toast(`Removed ${name}`);
  await refreshConfigs();
}

async function toggleConnection() {
  if (busy) return;
  if (!selected) {
    toast('Import a server first');
    return;
  }
  busy = true;
  setDial('pending');

  try {
    if (connectedName) {
      const res = await api.disconnect(connectedName);
      if (res.ok) {
        connectedName = null;
        toast('Disconnected');
      } else if (res.cancelled) {
        toast('Cancelled');
      } else {
        toast(res.message || 'Could not disconnect', 'var(--red)');
      }
    } else {
      const res = await api.connect(selected);
      if (res.ok) {
        connectedName = selected;
        toast(`Connected to ${selected}`, 'var(--green)');
        refreshPublicIp();
      } else if (res.cancelled) {
        toast('Permission prompt cancelled', 'var(--red)');
      } else {
        toast(res.message || 'Could not connect', 'var(--red)');
      }
    }
  } finally {
    busy = false;
    await pollStatus();
    renderServers();
  }
}

async function refreshPublicIp() {
  ipEl.textContent = '…';
  const ip = await api.publicIp();
  ipEl.textContent = ip || '—';
}

async function pollStatus() {
  const name = connectedName || selected;
  if (!name) {
    if (!busy) setDial('off');
    return;
  }
  const s = await api.status(name);

  // Reconcile with what Windows actually reports.
  if (s.state === 'running') {
    if (connectedName !== name && !busy) {
      connectedName = name;
      renderServers();
      refreshPublicIp();
    }
    if (!busy) setDial('on');
    rxEl.textContent = fmtBytes(s.rx);
    txEl.textContent = fmtBytes(s.tx);
  } else if (s.state === 'pending') {
    if (!busy) setDial('pending');
  } else {
    if (connectedName && !busy) {
      connectedName = null;
      renderServers();
    }
    if (!busy) setDial('off');
  }
}

// --- wire up ---------------------------------------------------------------
powerBtn.addEventListener('click', toggleConnection);
el('importBtn').addEventListener('click', importServers);
el('folderBtn').addEventListener('click', () => api.openConfigsFolder());

async function init() {
  const { installed } = await api.isWireGuardInstalled();
  needWg.classList.toggle('hidden', installed);
  await refreshConfigs();
  await pollStatus();
  pollTimer = setInterval(pollStatus, 2000);
}

init();
