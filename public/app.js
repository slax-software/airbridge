/* AirBridge client: device list, staging files, sending, accepting. */

const $ = (selector) => document.querySelector(selector)

const state = {
  self: { id: '', name: '' },
  devices: [],
  incoming: [],
  received: [],
}

let selectedDeviceId = null
let stagedFiles = [] // { key, file }
let sentTransfers = [] // { id, fileName, size, toName, progress, status, at }
let resolving = false

const els = {
  deviceList: $('#device-list'),
  deviceCount: $('#device-count'),
  radarEmpty: $('#radar-empty'),
  titlebarDevice: $('#titlebar-device'),
  selfName: $('#self-name'),
  selfAvatar: $('#self-avatar'),
  dropzone: $('#dropzone'),
  browse: $('#browse'),
  fileInput: $('#file-input'),
  fileChips: $('#file-chips'),
  targetName: $('#target-name'),
  send: $('#send'),
  transferList: $('#transfer-list'),
  emptyTransfers: $('#empty-transfers'),
  sheetBackdrop: $('#sheet-backdrop'),
  sheetAvatar: $('#sheet-avatar'),
  sheetSender: $('#sheet-sender'),
  sheetFiles: $('#sheet-files'),
  sheetNote: $('#sheet-note'),
  sheetAccept: $('#sheet-accept'),
  sheetDecline: $('#sheet-decline'),
}

/* ---------- helpers ---------- */

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1000) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 'B'
  for (const next of units) {
    if (value < 1000) break
    value /= 1000
    unit = next
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${unit}`
}

function initials(name) {
  const words = String(name).trim().split(/[\s._-]+/).filter(Boolean)
  if (!words.length) return '?'
  return words
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join('')
}

function hueFor(name) {
  let hash = 0
  for (const char of String(name)) hash = (hash * 31 + char.codePointAt(0)) % 360
  return hash
}

function deviceAvatar(name, className = 'avatar') {
  const span = document.createElement('span')
  span.className = className
  span.style.setProperty('--hue', hueFor(name))
  span.textContent = initials(name)
  return span
}

function fileBadge(fileName) {
  const ext = (String(fileName).split('.').pop() || '').toLowerCase()
  const known = [
    'pdf', 'zip', 'txt', 'md', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'mp4', 'mov',
    'mp3', 'wav', 'json', 'js', 'ts', 'html', 'css', 'doc', 'docx', 'xls', 'xlsx', 'exe',
  ]
  const badge = document.createElement('span')
  badge.className = 'transfer-icon'
  badge.style.setProperty('--hue', hueFor(ext || 'file'))
  badge.textContent = known.includes(ext) ? ext.toUpperCase().slice(0, 4) : 'FILE'
  return badge
}

/* ---------- rendering ---------- */

function selectedDevice() {
  return state.devices.find((device) => device.id === selectedDeviceId) || null
}

function renderDevices() {
  els.deviceList.replaceChildren()
  for (const device of state.devices) {
    const li = document.createElement('li')
    li.className = 'device' + (device.id === selectedDeviceId ? ' selected' : '')
    li.title = `Send to ${device.name}`

    const meta = document.createElement('span')
    meta.className = 'device-meta'
    const name = document.createElement('span')
    name.className = 'device-name'
    name.textContent = device.name
    const sub = document.createElement('span')
    sub.className = 'device-sub'
    sub.textContent = 'Available'
    meta.append(name, sub)

    const check = document.createElement('span')
    check.className = 'device-check'
    check.textContent = '✓'

    li.append(deviceAvatar(device.name), meta, check)
    li.addEventListener('click', () => {
      selectedDeviceId = device.id
      render()
    })
    els.deviceList.append(li)
  }

  els.deviceCount.textContent = String(state.devices.length)
  els.radarEmpty.hidden = state.devices.length > 0
}

function renderIdentity() {
  const name = state.self.name || 'This Device'
  els.titlebarDevice.textContent = name
  els.selfAvatar.textContent = initials(name)
  els.selfAvatar.style.setProperty('--hue', hueFor(name))
  if (!els.selfName.querySelector('input')) els.selfName.textContent = name
}

function beginRename() {
  if (els.selfName.querySelector('input')) return
  const input = document.createElement('input')
  input.className = 'rename-input'
  input.value = state.self.name
  input.maxLength = 40
  input.setAttribute('aria-label', 'Device name')
  els.selfName.textContent = ''
  els.selfName.append(input)
  input.focus()
  input.select()

  let finished = false
  const finish = async (save) => {
    if (finished) return
    finished = true
    const name = input.value.trim()
    if (save && name && name !== state.self.name) {
      try {
        await fetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name }),
        })
      } catch {
        // SSE will bring the old name back if it failed.
      }
    }
    input.remove()
    renderIdentity()
  }

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      input.blur()
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      finished = true
      input.remove()
      renderIdentity()
    }
  })
  input.addEventListener('blur', () => finish(true))
}

function renderStaged() {
  els.fileChips.replaceChildren()
  for (const entry of stagedFiles) {
    const li = document.createElement('li')
    li.className = 'file-chip'

    const name = document.createElement('span')
    name.className = 'file-chip-name'
    name.textContent = entry.file.name
    name.title = entry.file.name

    const size = document.createElement('span')
    size.className = 'file-chip-size'
    size.textContent = formatBytes(entry.file.size)

    const remove = document.createElement('button')
    remove.className = 'file-chip-remove'
    remove.type = 'button'
    remove.setAttribute('aria-label', `Remove ${entry.file.name}`)
    remove.textContent = '×'
    remove.addEventListener('click', () => {
      stagedFiles = stagedFiles.filter((item) => item.key !== entry.key)
      render()
    })

    li.append(name, size, remove)
    els.fileChips.append(li)
  }

  const target = selectedDevice()
  els.targetName.textContent = target ? target.name : 'Select a device'
  els.send.disabled = !target || stagedFiles.length === 0
}

function renderTransfers() {
  const rows = [
    ...sentTransfers.map((transfer) => ({ kind: 'sent', ...transfer })),
    ...state.received.map((transfer) => ({ kind: 'received', ...transfer })),
  ].sort((a, b) => b.at - a.at)

  els.transferList.replaceChildren()
  els.emptyTransfers.hidden = rows.length > 0

  for (const row of rows) {
    const li = document.createElement('li')
    li.className = 'transfer'

    const icon = fileBadge(row.fileName)

    const body = document.createElement('div')
    body.className = 'transfer-body'

    const name = document.createElement('div')
    name.className = 'transfer-name'
    name.textContent = row.fileName
    name.title = row.fileName

    const sub = document.createElement('div')
    sub.className = 'transfer-sub'

    const status = document.createElement('span')
    status.className = 'transfer-status'

    if (row.kind === 'sent') {
      sub.textContent = `To ${row.toName} · ${formatBytes(row.size)}`
      if (row.status === 'sending') {
        status.textContent = `${Math.round(row.progress * 100)}%`
        if (row.speed > 0) {
          const remaining = Math.ceil((row.size * (1 - row.progress)) / row.speed)
          sub.textContent += ` · ${formatBytes(row.speed)}/s`
          if (remaining > 0) sub.textContent += ` · ${remaining}s left`
        }
        const progress = document.createElement('div')
        progress.className = 'progress'
        const fill = document.createElement('div')
        fill.className = 'progress-fill'
        fill.style.width = `${Math.max(2, row.progress * 100)}%`
        progress.append(fill)
        body.append(name, sub, progress)
      } else {
        status.textContent = row.status === 'done' ? 'Sent' : 'Failed'
        status.classList.add(row.status)
        body.append(name, sub)
      }
    } else {
      sub.textContent =
        row.status === 'accepted'
          ? `Received from ${row.sender} · saved to ${shortPath(row.path)}`
          : `Declined · from ${row.sender}`
      if (row.path) sub.title = row.path
      status.textContent = row.status === 'accepted' ? 'Received' : 'Declined'
      status.classList.add(row.status === 'accepted' ? 'done' : '')
      body.append(name, sub)

      if (desktop && row.status === 'accepted' && row.path) {
        const reveal = document.createElement('button')
        reveal.className = 'transfer-action'
        reveal.type = 'button'
        reveal.textContent = 'Show'
        reveal.title = row.path
        reveal.addEventListener('click', () => desktop.revealFile(row.path))
        li.append(icon, body, status, reveal)
        els.transferList.append(li)
        continue
      }
    }

    li.append(icon, body, status)
    els.transferList.append(li)
  }
}

function shortPath(fullPath) {
  if (!fullPath) return ''
  const parts = String(fullPath).split(/[\\/]/)
  return parts.slice(-2).join('/')
}

function renderSheet() {
  const queue = state.incoming
  if (!queue.length || resolving) {
    if (!queue.length) els.sheetBackdrop.hidden = true
    return
  }

  const batch = queue.filter((item) => item.batchId === queue[0].batchId)
  els.sheetBackdrop.hidden = false
  const sender = batch[0].sender || 'A nearby device'
  els.sheetSender.textContent = sender
  els.sheetAvatar.textContent = initials(sender)
  els.sheetAvatar.style.setProperty('--hue', hueFor(sender))

  els.sheetFiles.replaceChildren()
  let total = 0
  for (const item of batch) {
    total += item.size
    const li = document.createElement('li')
    li.className = 'sheet-file'
    const name = document.createElement('span')
    name.className = 'sheet-file-name'
    name.textContent = item.fileName
    name.title = item.fileName
    const size = document.createElement('span')
    size.className = 'sheet-file-size'
    size.textContent = formatBytes(item.size)
    li.append(name, size)
    els.sheetFiles.append(li)
  }
  els.sheetNote.textContent = `${batch.length} file${batch.length === 1 ? '' : 's'} · ${formatBytes(total)} · will be saved to your Downloads folder`
}

function render() {
  renderDevices()
  renderIdentity()
  renderStaged()
  renderTransfers()
  renderSheet()
}

/* ---------- actions ---------- */

function addFiles(fileList) {
  for (const file of fileList) {
    stagedFiles.push({ key: crypto.randomUUID(), file })
  }
  render()
}

async function resolveBatch(batch, action) {
  if (resolving) return
  resolving = true
  els.sheetAccept.disabled = true
  els.sheetDecline.disabled = true
  try {
    for (const item of batch) {
      try {
        await fetch(`/api/incoming/${item.id}/${action}`, { method: 'POST' })
      } catch {
        // Keep going: the server state will arrive over SSE and re-render.
      }
    }
  } finally {
    resolving = false
    els.sheetAccept.disabled = false
    els.sheetDecline.disabled = false
    renderSheet()
  }
}

function uploadFile(device, file, batchId, transfer) {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `http://${device.host}:${device.port}/api/incoming`)
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name))
    xhr.setRequestHeader('X-Sender', encodeURIComponent(state.self.name || 'AirBridge'))
    xhr.setRequestHeader('X-Sender-Id', state.self.id || '')
    xhr.setRequestHeader('X-Batch-Id', batchId)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')

    xhr.upload.addEventListener('progress', (event) => {
      if (!event.lengthComputable) return
      const elapsed = Math.max(0.001, (performance.now() - transfer.startedAt) / 1000)
      transfer.progress = event.loaded / event.total
      transfer.speed = event.loaded / elapsed
      renderTransfers()
    })

    xhr.addEventListener('load', () => {
      transfer.status = xhr.status >= 200 && xhr.status < 300 ? 'done' : 'error'
      if (transfer.status === 'done') transfer.progress = 1
      renderTransfers()
      resolve()
    })
    xhr.addEventListener('error', () => {
      transfer.status = 'error'
      renderTransfers()
      resolve()
    })

    xhr.send(file)
  })
}

async function sendStaged() {
  const device = selectedDevice()
  if (!device || !stagedFiles.length) return

  const batchId = crypto.randomUUID()
  const batch = stagedFiles
  stagedFiles = []
  render()

  for (const entry of batch) {
    const transfer = {
      id: crypto.randomUUID(),
      fileName: entry.file.name,
      size: entry.file.size,
      toName: device.name,
      progress: 0,
      speed: 0,
      startedAt: performance.now(),
      status: 'sending',
      at: Date.now(),
    }
    sentTransfers.unshift(transfer)
    renderTransfers()
    await uploadFile(device, entry.file, batchId, transfer)
  }
}

/* ---------- wiring ---------- */

els.browse.addEventListener('click', () => els.fileInput.click())
els.fileInput.addEventListener('change', () => {
  addFiles(els.fileInput.files)
  els.fileInput.value = ''
})

els.selfName.addEventListener('click', beginRename)

els.send.addEventListener('click', sendStaged)

els.sheetAccept.addEventListener('click', () => {
  const queue = state.incoming
  if (!queue.length) return
  resolveBatch(
    queue.filter((item) => item.batchId === queue[0].batchId),
    'accept',
  )
})
els.sheetDecline.addEventListener('click', () => {
  const queue = state.incoming
  if (!queue.length) return
  resolveBatch(
    queue.filter((item) => item.batchId === queue[0].batchId),
    'decline',
  )
})

const dropTarget = els.dropzone
for (const type of ['dragenter', 'dragover']) {
  dropTarget.addEventListener(type, (event) => {
    event.preventDefault()
    dropTarget.classList.add('drag')
  })
}
for (const type of ['dragleave', 'drop']) {
  dropTarget.addEventListener(type, (event) => {
    event.preventDefault()
    dropTarget.classList.remove('drag')
  })
}
dropTarget.addEventListener('drop', (event) => {
  if (event.dataTransfer?.files?.length) addFiles(event.dataTransfer.files)
})
window.addEventListener('dragover', (event) => event.preventDefault())
window.addEventListener('drop', (event) => event.preventDefault())

/* In the desktop app the traffic lights are real window controls. */
const desktop = window.airbridgeDesktop
if (desktop) {
  document.body.classList.add('desktop-app')
  const light = (name) => document.querySelector(`.light.${name}`)
  light('close').title = 'Close'
  light('close').addEventListener('click', () => desktop.close())
  light('minimize').title = 'Minimize'
  light('minimize').addEventListener('click', () => desktop.minimize())
  light('zoom').title = 'Zoom'
  light('zoom').addEventListener('click', () => desktop.maximize())
  document.querySelector('.titlebar').addEventListener('dblclick', (event) => {
    if (event.target.closest('.traffic-lights')) return
    desktop.maximize()
  })
}

const events = new EventSource('/api/events')
let lastNotifiedBatch = ''

function notifyIncoming() {
  const first = state.incoming[0]
  if (!first || first.batchId === lastNotifiedBatch) return
  lastNotifiedBatch = first.batchId
  if (!('Notification' in window) || Notification.permission !== 'granted') return
  const count = state.incoming.filter((item) => item.batchId === first.batchId).length
  new Notification('AirBridge', {
    body: `${first.sender} wants to send you ${count} file${count === 1 ? '' : 's'}`,
    icon: '/icon.svg',
  })
}

if ('Notification' in window && Notification.permission === 'default') {
  Notification.requestPermission().catch(() => {})
}

events.addEventListener('message', (event) => {
  let data
  try {
    data = JSON.parse(event.data)
  } catch {
    return
  }
  state.self = data.self || state.self
  state.devices = data.devices || []
  state.incoming = data.incoming || []
  state.received = data.received || []

  if (selectedDeviceId && !state.devices.some((device) => device.id === selectedDeviceId)) {
    selectedDeviceId = null
  }
  if (!selectedDeviceId && state.devices.length) {
    selectedDeviceId = state.devices[0].id
  }
  notifyIncoming()
  render()
})

render()
