# ሽሽጉ — a free, private WireGuard VPN for Windows

**ሽሽጉ** is a clean desktop app that manages **real** encrypted WireGuard
tunnels on Windows. It's a friendly front‑end over the official WireGuard
engine: import a config, hit the big button, and your traffic is tunneled.

It is *free* in the two ways that matter: the app is free and open (MIT), and
WireGuard itself is free. There is no ሽሽጉ subscription, no account, no
telemetry, and no traffic passing through anyone else's servers. **You** decide
which server your tunnel connects to.

> **The one honest catch:** a VPN needs a server on the other end. ሽሽጉ does not
> secretly run one for you (any "free VPN" that gives you servers for nothing is
> usually paying the bill by logging or selling your traffic). Instead you point
> ሽሽጉ at a WireGuard server you trust — one you host yourself, or one from a
> provider you like. See **"Getting a server"** below; spinning up your own on a
> free cloud tier takes about ten minutes and is genuinely private.

---

## What you need first

1. **Windows 10 or 11 (64‑bit).**
2. **The official WireGuard app**, installed once from
   <https://www.wireguard.com/install/>. ሽሽጉ drives its engine under the hood.
   You don't have to *use* the official app — just have it installed.

That's it. ሽሽጉ finds WireGuard automatically in `C:\Program Files\WireGuard`.

---

## Running it

### Option A — run from source (quickest)

```bash
npm install
npm start
```

### Option B — build a real Windows installer (.exe)

```bash
npm install
npm run dist
```

The installer lands in `dist/` (e.g. `shishgu Setup 1.0.0.exe`). Double‑click it
to install ሽሽጉ like any normal app, with a Start‑menu and desktop shortcut.

> Build on a Windows machine for a clean result. `electron-builder` *can*
> cross‑build from macOS/Linux but needs extra tooling; native Windows is the
> smooth path.

---

## Using it

1. Click **＋ Import** and pick a WireGuard `.conf` file. It appears in your
   server list. Import as many as you like.
2. Click a server to select it, then press the big **power dial**.
3. Windows shows **one permission prompt** (UAC) — this is expected. Installing
   an encrypted tunnel is a privileged action, so ሽሽጉ asks Windows to do it
   properly rather than running the whole app as administrator. Click **Yes**.
4. The dial turns **green**. Live download/upload counters appear, and the
   **Public IP** tile shows the address the internet now sees you as — if the
   tunnel is working, it's your server's IP, not your real one.
5. Press the dial again to disconnect (one more permission prompt).

---

## Getting a server (the private part)

You need one `.conf` file. Two good routes:

**Host your own (most private, free).** A free‑tier cloud VM makes a great
personal VPN — nobody but you can see the traffic. Popular free options include
Oracle Cloud's Always‑Free VMs and Google Cloud's free tier. The fastest setup
is the community script [`wireguard-install`](https://github.com/Nyr/wireguard-install):
SSH into your VM and run

```bash
wget https://git.io/wireguard -O wireguard-install.sh && sudo bash wireguard-install.sh
```

Answer the prompts; it prints a client config. Copy that into a `.conf` file,
transfer it to your PC, and **Import** it into ሽሽጉ.

**Use a provider.** Any VPN provider that supports WireGuard (many do) can hand
you a `.conf`. Import it the same way. Note that with a provider you're trusting
*them* rather than yourself.

A config looks like this:

```ini
[Interface]
PrivateKey = <your-private-key>
Address = 10.0.0.2/32
DNS = 1.1.1.1

[Peer]
PublicKey = <server-public-key>
Endpoint = your.server.com:51820
AllowedIPs = 0.0.0.0/0, ::/0
```

`AllowedIPs = 0.0.0.0/0, ::/0` routes *all* your traffic through the tunnel —
that's what you want for a full VPN.

---

## How it works (and why it's trustworthy)

- **Connect** runs `wireguard.exe /installtunnelservice <config>`, which registers
  your tunnel as a proper Windows service. **Disconnect** runs
  `/uninstalltunnelservice`. Both need admin rights, hence the UAC prompt.
- **Status** is read with *non‑privileged* calls (`sc query` for the service
  state, `Get-NetAdapterStatistics` for byte counts), so refreshing the
  dashboard never nags you for permission.
- Your configs are copied into ሽሽጉ's local app‑data folder and **never leave
  your machine**. The 📁 button opens that folder.
- The renderer is fully sandboxed (context isolation on, Node integration off);
  it can only talk to the small, named bridge in `preload.js`.

Everything here is plain, readable JavaScript — inspect `main.js` to confirm
exactly what runs.

---

## Project layout

```
shishgu/
├── package.json        # app + electron-builder (Windows NSIS) config
├── main.js             # main process: WireGuard control + IPC
├── preload.js          # secure renderer↔main bridge
├── renderer/
│   ├── index.html      # UI
│   ├── styles.css      # styling
│   └── app.js          # UI logic + status polling
├── assets/
│   ├── icon.png        # app icon
│   └── icon.ico        # Windows icon
└── README.md
```

## Troubleshooting

- **"WireGuard is not installed" banner** — install it from
  <https://www.wireguard.com/install/> and reopen ሽሽጉ.
- **Dial flips back to Off right after connecting** — the config's `Endpoint`
  may be unreachable or the server is down. Check the address/port and that the
  server is running.
- **Connected, but Public IP didn't change** — confirm `AllowedIPs` includes
  `0.0.0.0/0`. Without it, only some routes go through the tunnel.

---

MIT License. Built for Belachew. Stay private out there. 🔒
