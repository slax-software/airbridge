import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { createDiscovery } from './discovery.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC_DIR = path.join(__dirname, '..', 'public')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

const MAX_PENDING = 25

function decodeHeader(value) {
  if (Array.isArray(value)) value = value[0]
  if (!value) return ''
  try {
    return decodeURIComponent(String(value))
  } catch {
    return String(value)
  }
}

function safeName(name) {
  const base = path.basename(String(name || 'file'))
  return base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 200) || 'file'
}

async function uniqueTarget(dir, name) {
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length)
  let target = path.join(dir, name)
  for (let i = 1; ; i++) {
    try {
      await stat(target)
      target = path.join(dir, `${stem} (${i})${ext}`)
    } catch {
      return target
    }
  }
}

async function moveFile(from, to) {
  try {
    await rename(from, to)
  } catch (err) {
    if (err.code !== 'EXDEV') throw err
    await pipeline(createReadStream(from), createWriteStream(to))
    await rm(from, { force: true })
  }
}

/**
 * Start an AirBridge node: HTTP server, LAN discovery and file transfer API.
 * Resolves to { url, port, name, close } once the server is listening.
 */
export async function startAirBridge(options = {}) {
  const requestedPort = options.port ?? Number(process.env.PORT ?? 4173)
  const discoveryPort =
    options.discoveryPort ?? Number(process.env.AIRBRIDGE_DISCOVERY_PORT ?? 45892)
  const dataDir =
    options.dataDir ?? process.env.AIRBRIDGE_DATA_DIR ?? path.join(os.tmpdir(), 'airbridge')
  const downloadDir =
    options.downloadDir ??
    process.env.AIRBRIDGE_DOWNLOAD_DIR ??
    path.join(os.homedir(), 'Downloads', 'AirBridge')

  const incomingDir = path.join(dataDir, 'incoming')
  const settingsPath = path.join(dataDir, 'settings.json')
  const selfId = crypto.randomUUID()

  let settings = {}
  try {
    settings = JSON.parse(await readFile(settingsPath, 'utf8'))
  } catch {
    // No settings yet.
  }
  let selfName = String(settings.name || options.name || os.hostname())

  let actualPort = 0
  let discovery = null

  /** Pending incoming transfers (files sit in a temp dir until accepted). */
  const incoming = []
  /** Recent accepted/declined transfers, for the UI history. */
  const received = []
  /** Connected SSE clients. */
  const sseClients = new Set()

  function snapshot() {
    return {
      self: { id: selfId, name: selfName, port: actualPort },
      devices: discovery ? discovery.list() : [],
      incoming: incoming.map(({ tmpPath, ...rest }) => rest),
      received: received.slice(0, 20),
    }
  }

  function broadcast() {
    const payload = `data: ${JSON.stringify(snapshot())}\n\n`
    for (const client of sseClients) client.write(payload)
  }

  function json(res, status, body) {
    const data = JSON.stringify(body)
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(data),
    })
    res.end(data)
  }

  function cors(res) {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, X-File-Name, X-Sender, X-Sender-Id, X-Batch-Id',
    )
  }

  async function readJsonBody(req, limit = 10_000) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > limit) throw new Error('request body too large')
      chunks.push(chunk)
    }
    if (!chunks.length) return {}
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }

  async function updateSettings(req, res) {
    const body = await readJsonBody(req)
    const name = String(body.name ?? '').trim().slice(0, 40)
    if (!name) return json(res, 400, { error: 'name is required' })

    selfName = name
    settings = { ...settings, name }
    await mkdir(dataDir, { recursive: true })
    await writeFile(settingsPath, JSON.stringify(settings, null, 2))
    broadcast()
    json(res, 200, { ok: true, name: selfName })
  }

  async function serveStatic(res, pathname) {
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '')
    const filePath = path.resolve(PUBLIC_DIR, rel)
    if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
      return json(res, 404, { error: 'not found' })
    }
    try {
      const info = await stat(filePath)
      if (!info.isFile()) return json(res, 404, { error: 'not found' })
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
        'Content-Length': info.size,
        'Cache-Control': 'no-cache',
      })
      createReadStream(filePath).pipe(res)
    } catch {
      json(res, 404, { error: 'not found' })
    }
  }

  function handleEvents(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'X-Accel-Buffering': 'no',
    })
    res.write('retry: 2000\n\n')
    res.write(`data: ${JSON.stringify(snapshot())}\n\n`)
    sseClients.add(res)
    req.on('close', () => sseClients.delete(res))
  }

  async function handleIncoming(req, res) {
    if (incoming.length >= MAX_PENDING) {
      return json(res, 429, { error: 'too many pending transfers' })
    }

    const fileName = safeName(decodeHeader(req.headers['x-file-name']) || 'file')
    const sender = decodeHeader(req.headers['x-sender']) || 'Unknown device'
    const senderId = String(req.headers['x-sender-id'] || '')
    const batchId = String(req.headers['x-batch-id'] || crypto.randomUUID())
    const id = crypto.randomUUID()
    const tmpPath = path.join(incomingDir, id)

    try {
      await mkdir(incomingDir, { recursive: true })
      await pipeline(req, createWriteStream(tmpPath))
    } catch (err) {
      await rm(tmpPath, { force: true })
      throw err
    }

    const info = await stat(tmpPath)
    incoming.push({
      id,
      batchId,
      fileName,
      size: info.size,
      sender,
      senderId,
      at: Date.now(),
      tmpPath,
    })
    broadcast()
    json(res, 200, { id })
  }

  async function resolveIncoming(id, action, res) {
    const item = incoming.find((entry) => entry.id === id)
    if (!item) return json(res, 404, { error: 'transfer not found' })

    incoming.splice(incoming.indexOf(item), 1)

    if (action === 'accept') {
      await mkdir(downloadDir, { recursive: true })
      const target = await uniqueTarget(downloadDir, item.fileName)
      await moveFile(item.tmpPath, target)
      received.unshift({
        id: item.id,
        fileName: item.fileName,
        size: item.size,
        sender: item.sender,
        at: Date.now(),
        status: 'accepted',
        path: target,
      })
      broadcast()
      return json(res, 200, { ok: true, path: target })
    }

    await rm(item.tmpPath, { force: true })
    received.unshift({
      id: item.id,
      fileName: item.fileName,
      size: item.size,
      sender: item.sender,
      at: Date.now(),
      status: 'declined',
    })
    broadcast()
    json(res, 200, { ok: true })
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const pathname = url.pathname

    try {
      if (pathname.startsWith('/api/')) cors(res)
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        return res.end()
      }

      if (pathname === '/api/state' && req.method === 'GET') return json(res, 200, snapshot())
      if (pathname === '/api/settings' && req.method === 'POST') return await updateSettings(req, res)
      if (pathname === '/api/events' && req.method === 'GET') return handleEvents(req, res)
      if (pathname === '/api/incoming' && req.method === 'POST') {
        return await handleIncoming(req, res)
      }

      const match = pathname.match(/^\/api\/incoming\/([0-9a-f-]+)\/(accept|decline)$/)
      if (match && req.method === 'POST') return await resolveIncoming(match[1], match[2], res)

      if (req.method === 'GET' || req.method === 'HEAD') return await serveStatic(res, pathname)

      json(res, 405, { error: 'method not allowed' })
    } catch (err) {
      console.error('[airbridge]', err)
      if (!res.headersSent) json(res, 500, { error: err.message })
      else res.end()
    }
  })

  function listen(port) {
    return new Promise((resolve, reject) => {
      const onError = (err) => {
        server.off('listening', onListening)
        reject(err)
      }
      const onListening = () => {
        server.off('error', onError)
        resolve()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(port)
    })
  }

  // Pending transfers do not survive a restart.
  await rm(incomingDir, { recursive: true, force: true })
  await mkdir(incomingDir, { recursive: true })

  try {
    await listen(requestedPort)
  } catch (err) {
    if (err.code === 'EADDRINUSE') await listen(0)
    else throw err
  }

  actualPort = server.address().port

  discovery = createDiscovery({
    id: selfId,
    getName: () => selfName,
    port: actualPort,
    discoveryPort,
    onChange: broadcast,
  })

  const heartbeat = setInterval(() => {
    for (const client of sseClients) client.write(': ping\n\n')
  }, 25000)
  heartbeat.unref()

  function close() {
    clearInterval(heartbeat)
    discovery?.close()
    for (const client of sseClients) client.end()
    sseClients.clear()
    server.close()
  }

  return {
    url: `http://localhost:${actualPort}`,
    port: actualPort,
    name: selfName,
    downloadDir,
    close,
  }
}
