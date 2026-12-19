import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SERVER = path.join(__dirname, '..', 'src', 'server.js')

function startServer(env) {
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: '0', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let output = ''
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${output}`)), 10_000)
    child.stdout.on('data', (chunk) => {
      output += chunk
      const match = output.match(/Local:\s+http:\/\/localhost:(\d+)/)
      if (match) {
        clearTimeout(timer)
        resolve(`http://localhost:${match[1]}`)
      }
    })
    child.stderr.on('data', (chunk) => {
      output += chunk
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`server exited with ${code}:\n${output}`))
    })
  })

  return { child, ready }
}

async function waitFor(check, timeoutMs = 10_000) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    const result = await check()
    if (result) return result
    await sleep(250)
  }
  throw new Error('condition not met in time')
}

test('two instances discover each other and transfer a file', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'airbridge-test-'))
  const envA = {
    AIRBRIDGE_DATA_DIR: path.join(root, 'a'),
    AIRBRIDGE_DOWNLOAD_DIR: path.join(root, 'a', 'Downloads'),
    AIRBRIDGE_DISCOVERY_PORT: '45991',
  }
  const envB = {
    AIRBRIDGE_DATA_DIR: path.join(root, 'b'),
    AIRBRIDGE_DOWNLOAD_DIR: path.join(root, 'b', 'Downloads'),
    AIRBRIDGE_DISCOVERY_PORT: '45991',
  }

  const a = startServer(envA)
  const b = startServer(envB)

  try {
    const [urlA, urlB] = await Promise.all([a.ready, b.ready])

    // Discovery: B sees A announcing itself.
    const peer = await waitFor(async () => {
      const state = await (await fetch(`${urlB}/api/state`)).json()
      return state.devices.find((device) => device.port === Number(new URL(urlA).port))
    })
    assert.ok(peer, 'B should discover A')

    // Transfer: send a file to B.
    const content = 'Hello over the local network!'
    const response = await fetch(`${urlB}/api/incoming`, {
      method: 'POST',
      headers: {
        'X-File-Name': encodeURIComponent('hello world.txt'),
        'X-Sender': encodeURIComponent('Test Rig'),
        'X-Sender-Id': 'test-rig',
        'X-Batch-Id': 'batch-1',
        'Content-Type': 'application/octet-stream',
      },
      body: content,
    })
    assert.equal(response.status, 200)

    const afterUpload = await (await fetch(`${urlB}/api/state`)).json()
    assert.equal(afterUpload.incoming.length, 1)
    assert.equal(afterUpload.incoming[0].fileName, 'hello world.txt')

    // Accept: the file lands in B's download folder.
    const accept = await fetch(
      `${urlB}/api/incoming/${afterUpload.incoming[0].id}/accept`,
      { method: 'POST' },
    )
    assert.equal(accept.status, 200)

    const saved = path.join(envB.AIRBRIDGE_DOWNLOAD_DIR, 'hello world.txt')
    assert.equal(await readFile(saved, 'utf8'), content)

    const finalState = await (await fetch(`${urlB}/api/state`)).json()
    assert.equal(finalState.incoming.length, 0)
    assert.equal(finalState.received[0].status, 'accepted')
  } finally {
    a.child.kill()
    b.child.kill()
    await rm(root, { recursive: true, force: true })
  }
})
