// Wrap a square PNG into a single-entry .ico (Windows accepts PNG-compressed entries).
// Usage: node build/make-ico.mjs <input.png> <output.ico>
import { readFile, writeFile } from 'node:fs/promises'

const [input, output] = process.argv.slice(2)
if (!input || !output) {
  console.error('usage: node build/make-ico.mjs <input.png> <output.ico>')
  process.exit(1)
}

const png = await readFile(input)
if (png.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG file')
const width = png.readUInt32BE(16)
const height = png.readUInt32BE(20)
if (width !== height || width > 256) throw new Error(`expected a square PNG ≤ 256px, got ${width}x${height}`)

const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0) // reserved
header.writeUInt16LE(1, 2) // type: icon
header.writeUInt16LE(1, 4) // image count

const entry = Buffer.alloc(16)
entry.writeUInt8(width === 256 ? 0 : width, 0)
entry.writeUInt8(height === 256 ? 0 : height, 1)
entry.writeUInt8(0, 2) // palette size
entry.writeUInt8(0, 3) // reserved
entry.writeUInt16LE(1, 4) // color planes
entry.writeUInt16LE(32, 6) // bits per pixel
entry.writeUInt32LE(png.length, 8) // bytes in resource
entry.writeUInt32LE(header.length + entry.length, 12) // offset

await writeFile(output, Buffer.concat([header, entry, png]))
console.log(`wrote ${output} (${width}x${height})`)
