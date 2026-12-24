import { describe, expect, it } from 'vitest'
import { inflateSync } from 'node:zlib'
import { encodePng } from './png'

describe('encodePng', () => {
  it('keeps every pixel exactly, including the colour of a transparent one', () => {
    // Taller than one stored block (65,535 bytes) can hold.
    const width = 100
    const height = 200
    const rgba = new Uint8ClampedArray(width * height * 4).map((_, i) => (i * 7) % 256)
    rgba.set([20, 83, 45, 0])

    const png = Buffer.from(encodePng(rgba, width, height))

    expect(png.subarray(1, 4).toString()).toBe('PNG')
    expect(png.readUInt32BE(16)).toBe(width)
    expect(png.readUInt32BE(20)).toBe(height)
    const length = png.readUInt32BE(33)
    expect(png.subarray(37, 41).toString()).toBe('IDAT')
    // inflateSync checks the block lengths and the checksum.
    const rows = inflateSync(png.subarray(41, 41 + length))
    const rowLength = width * 4 + 1
    for (let y = 0; y < height; y++) {
      expect(rows[y * rowLength]).toBe(0)
      const row = rows.subarray(y * rowLength + 1, (y + 1) * rowLength)
      expect(row.equals(Buffer.from(rgba.subarray(y * width * 4, (y + 1) * width * 4)))).toBe(true)
    }
  })
})
