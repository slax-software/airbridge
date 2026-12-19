<p align="center">
  <img src="icon.svg" width="112" height="112" alt="AirBridge icon" />
</p>

<h1 align="center">AirBridge</h1>

<p align="center">AirDrop-style file sharing over your local network, wrapped in a macOS-inspired interface.</p>

![AirBridge sending files](docs/screenshot.png)

## Features

- **Automatic discovery** – devices running AirBridge on the same network show up in the sidebar on their own.
- **Drag & drop sending** – stage as many files as you like, pick a device, hit Send.
- **AirDrop-style accept sheet** – incoming files wait for you to Accept or Decline before they touch your Downloads folder.
- **Live progress and history** – per-file progress bars and a running list of sent/received transfers.
- **Looks like it shipped with macOS** – traffic lights, translucent sidebar, SF-style typography, sheets that drop from the title bar, and automatic dark mode.
- **Zero dependencies** – one Node process, Node's standard library only.
- Runs on macOS, Windows and Linux.

## Quick start

Requires Node.js 18 or newer.

```bash
npm start
```

Then open `http://localhost:4173` – the terminal prints a Network address you can open on your other devices:

```
  AirBridge is running as "JadenPC"
  Local:   http://localhost:4173
  Network: http://192.168.1.81:4173
  Receiving files into: C:\Users\you\Downloads\AirBridge
```

Install it as a command if you like:

```bash
npm link
airbridge
```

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

## Security notes

- Files are only saved after you explicitly accept them.
- Transfers are plain HTTP without encryption – use it on networks you trust.
- Anyone on your network who runs AirBridge can send you a file request; they still need your approval to deliver anything.

## License

[MIT](LICENSE)
