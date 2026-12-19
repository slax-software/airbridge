<p align="center">
  <img src="icon.svg" width="112" height="112" alt="AirBridge icon" />
</p>

<h1 align="center">AirBridge</h1>

<p align="center">AirDrop-style file sharing over your local network, wrapped in a macOS-inspired interface.</p>

<p align="center">
  <a href="https://github.com/slax-software/airbridge/releases/latest"><strong>Download for Windows</strong></a>
  &nbsp;·&nbsp;
  <a href="https://slax-software.github.io/airbridge/">Website</a>
  &nbsp;·&nbsp;
  <a href="#run-from-source">macOS &amp; Linux</a>
</p>

![AirBridge sending files](docs/screenshot.png)

## Features

- **Automatic discovery** – devices running AirBridge on the same network show up in the sidebar on their own.
- **Drag & drop sending** – stage as many files as you like, pick a device, hit Send.
- **AirDrop-style accept sheet** – incoming files wait for you to Accept or Decline before they touch your Downloads folder.
- **Live progress and history** – per-file progress bars with transfer speed and time left, plus a running list of sent/received transfers.
- **Native touches** – rename your device, get a system notification when files arrive, and jump to received files from the transfer list.
- **Looks like it shipped with macOS** – traffic lights, translucent sidebar, SF-style typography, sheets that drop from the title bar, and automatic dark mode.
- **Desktop app and CLI** – a Windows installer with a native window, or `npm start` anywhere Node runs.
- **Zero runtime dependencies** – the server uses Node's standard library only.

## Download

The Windows installer lives on the [releases page](https://github.com/slax-software/airbridge/releases/latest):

- **AirBridge-Setup.exe** – Windows 10/11, x64

> The installer is unsigned, so Windows SmartScreen may warn on first launch ("More info" → "Run anyway").
> On first run, allow AirBridge through the firewall – that is how it reaches other devices on your network.

### Run from source

Requires Node.js 18 or newer.

```bash
npm install
npm start
```

Then open `http://localhost:4173` – the terminal prints a Network address you can open on your other devices:

```
  AirBridge is running as "JadenPC"
  Local:   http://localhost:4173
  Network: http://192.168.1.81:4173
  Receiving files into: C:\Users\you\Downloads\AirBridge
```

Prefer the desktop window? `npm run desktop` launches the Electron app, and `npm run dist` builds the installer.

## How it works

- **Discovery** – each instance announces itself over UDP broadcast (port `45892`). Peers keep a small table of devices and expire entries that go quiet.
- **Transfer** – files are streamed over HTTP to the receiving instance, stored in a temp folder, and only moved into `~/Downloads/AirBridge` once you accept them.
- **Live UI** – the frontend stays in sync over Server-Sent Events, so device lists, accept sheets and transfer history update instantly in every window.

No accounts, no cloud, no pairing codes – just the local network.

## Incoming files

![Accept sheet](docs/incoming.png)

## Configuration

| Variable                  | Default                          | Purpose                          |
| ------------------------- | -------------------------------- | -------------------------------- |
| `PORT`                    | `4173`                           | HTTP port (falls back to a free port if taken) |
| `AIRBRIDGE_DISCOVERY_PORT` | `45892`                          | UDP discovery port               |
| `AIRBRIDGE_DATA_DIR`      | OS temp dir                      | Pending transfer storage         |
| `AIRBRIDGE_DOWNLOAD_DIR`  | `~/Downloads/AirBridge`          | Where accepted files are saved   |

## Development

```bash
npm test        # smoke test: two instances discover each other and transfer a file
npm run desktop # electron window
npm run dist    # build the Windows installer into dist/
```

## Security notes

- Files are only saved after you explicitly accept them.
- Transfers are plain HTTP without encryption – use it on networks you trust.
- Anyone on your network who runs AirBridge can send you a file request; they still need your approval to deliver anything.

## License

[MIT](LICENSE)
