#!/usr/bin/env node
import os from 'node:os'
import { startAirBridge } from './server.js'

const app = await startAirBridge()

function lanAddress() {
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses || []) {
      if (address.family === 'IPv4' && !address.internal) return address.address
    }
  }
  return null
}

const lan = lanAddress()
console.log('')
console.log(`  AirBridge is running as "${app.name}"`)
console.log(`  Local:   ${app.url}`)
if (lan) console.log(`  Network: http://${lan}:${app.port}`)
console.log(`  Receiving files into: ${app.downloadDir}`)
console.log('')

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    app.close()
    process.exit(0)
  })
}
