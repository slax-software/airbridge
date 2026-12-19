import dgram from 'node:dgram'

const ANNOUNCE_INTERVAL_MS = 2000
const DEVICE_TTL_MS = 6500

/**
 * LAN device discovery over UDP broadcast.
 *
 * Every AirBridge instance announces itself on the discovery port. Peers keep
 * a small table of announced devices, expiring entries that go quiet.
 */
export function createDiscovery({ id, getName, port, discoveryPort, onChange }) {
  const devices = new Map()
  let announceTimer = null
  let expiryTimer = null
  let closed = false

  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true })

  function list() {
    return [...devices.values()]
      .map(({ lastSeen, ...device }) => device)
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  function send(message, address) {
    const buf = Buffer.from(JSON.stringify(message))
    sock.send(buf, discoveryPort, address, () => {})
  }

  function announce() {
    if (closed) return
    const message = { app: 'airbridge', id, name: getName(), port }
    for (const address of ['255.255.255.255', '127.0.0.1']) {
      try {
        send(message, address)
      } catch {
        // Broadcast can fail on interfaces without broadcast support; the
        // loopback attempt above still keeps same-machine testing working.
      }
    }
  }

  sock.on('message', (buf, rinfo) => {
    let message
    try {
      message = JSON.parse(buf.toString())
    } catch {
      return
    }
    if (!message || message.app !== 'airbridge' || message.id === id) return

    if (message.bye) {
      if (devices.delete(message.id)) onChange()
      return
    }

    const peerPort = Number(message.port)
    if (!peerPort) return

    const existing = devices.get(message.id)
    // Prefer the real network address over loopback, which is only used so
    // two instances on one machine can find each other during testing.
    let host = rinfo.address
    if (existing && existing.host !== '127.0.0.1' && host === '127.0.0.1') host = existing.host

    const device = {
      id: message.id,
      name: String(message.name || 'Unknown device'),
      port: peerPort,
      host,
      lastSeen: Date.now(),
    }
    devices.set(device.id, device)

    const changed =
      !existing ||
      existing.name !== device.name ||
      existing.port !== device.port ||
      existing.host !== device.host
    if (changed) onChange()
  })

  sock.on('error', (err) => {
    console.error('[airbridge] discovery error:', err.message)
  })

  sock.bind(discoveryPort, () => {
    try {
      sock.setBroadcast(true)
    } catch {
      // Ignore: broadcast may be unavailable, announcements still try.
    }
    announce()
    announceTimer = setInterval(announce, ANNOUNCE_INTERVAL_MS)
  })

  expiryTimer = setInterval(() => {
    const now = Date.now()
    let removed = false
    for (const [deviceId, device] of devices) {
      if (now - device.lastSeen > DEVICE_TTL_MS) {
        devices.delete(deviceId)
        removed = true
      }
    }
    if (removed) onChange()
  }, 1000)

  function close() {
    if (closed) return
    closed = true
    clearInterval(announceTimer)
    clearInterval(expiryTimer)
    try {
      send({ app: 'airbridge', id, bye: true }, '255.255.255.255')
      send({ app: 'airbridge', id, bye: true }, '127.0.0.1')
    } catch {
      // Socket may already be closing.
    }
    try {
      sock.close()
    } catch {
      // Already closed.
    }
  }

  return { list, close }
}
