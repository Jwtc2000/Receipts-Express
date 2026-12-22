// A PNG holding the exact colours it is given. canvas.toDataURL('image/png')
// does not: a canvas forgets the colour of a pixel that is fully transparent
// and rounds that of a nearly transparent one, and a PDF viewer that shrinks
// the picture mixes the lost colour (black) into the edges of the letters.
//
// The pixels are stored without compression, because jsPDF unpacks the PNG and
// compresses the pixels itself.

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function adler32(bytes: Uint8Array): number {
  let a = 1
  let b = 0
  for (const byte of bytes) {
    a = (a + byte) % 65521
    b = (b + a) % 65521
  }
  return ((b << 16) | a) >>> 0
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(data.length + 8, crc32(out.subarray(4, data.length + 8)))
  return out
}

/** Encode RGBA pixels as a PNG. */
export function encodePng(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const rowLength = width * 4 + 1
  const rows = new Uint8Array(rowLength * height)
  for (let y = 0; y < height; y++) rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * rowLength + 1)

  const MAX_BLOCK = 0xffff
  const blocks = Math.ceil(rows.length / MAX_BLOCK)
  const zlib = new Uint8Array(2 + blocks * 5 + rows.length + 4)
  const view = new DataView(zlib.buffer)
  zlib.set([0x78, 0x01])
  let at = 2
  for (let i = 0; i < blocks; i++) {
    const block = rows.subarray(i * MAX_BLOCK, (i + 1) * MAX_BLOCK)
    zlib[at] = i === blocks - 1 ? 1 : 0
    view.setUint16(at + 1, block.length, true)
    view.setUint16(at + 3, ~block.length & 0xffff, true)
    zlib.set(block, at + 5)
    at += 5 + block.length
  }
  view.setUint32(at, adler32(rows))

  const header = new Uint8Array(13)
  new DataView(header.buffer).setUint32(0, width)
  new DataView(header.buffer).setUint32(4, height)
  header.set([8, 6], 8) // 8 bits a channel, RGBA

  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', header),
    chunk('IDAT', zlib),
    chunk('IEND', new Uint8Array(0)),
  ]
  const png = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  let offset = 0
  for (const part of parts) {
    png.set(part, offset)
    offset += part.length
  }
  return png
}
