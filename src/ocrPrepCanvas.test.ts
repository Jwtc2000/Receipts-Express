// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanUp, invertDarkBands, joinDots, lineHeightOf, tiltOf } from './ocrPrep'
import { decodePixels, encodePixels, fromGray, installFakeCanvas, toGray, type FakeCanvas } from './test/fakeCanvas'

// ocrPrep.test.ts pins the pixel arithmetic on plain arrays. These run the
// steps the app calls, image in and image out, through a software canvas
// (src/test/fakeCanvas.ts), since jsdom has no real one.

let canvas: FakeCanvas

beforeEach(() => {
  canvas = installFakeCanvas()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/**
 * An invented receipt: light paper with five lines of "text", each a dark bar
 * `lineHeight` rows tall, tilted by `degrees` (positive runs down to the right).
 */
function receipt(degrees: number, { width = 200, height = 140, lineHeight = 12 } = {}): Uint8ClampedArray {
  const g = new Uint8ClampedArray(width * height).fill(235)
  const slope = Math.tan((degrees * Math.PI) / 180)
  const gap = Math.floor((height - 24) / 5)
  for (let line = 0; line < 5; line++) {
    for (let x = 10; x < width - 10; x++) {
      const top = Math.round(12 + line * gap + x * slope)
      for (let y = top; y < top + lineHeight; y++) if (y >= 0 && y < height) g[y * width + x] = 30
    }
  }
  return g
}

describe('invertDarkBands', () => {
  // A coloured app header: rows 10-29 dark, with light text in one pixel of seven.
  function withHeader(): Uint8ClampedArray {
    const g = new Uint8ClampedArray(100 * 60).fill(235)
    for (let y = 10; y < 30; y++) for (let x = 0; x < 100; x++) g[y * 100 + x] = x % 7 === 0 ? 250 : 30
    return g
  }

  it('turns light text on a dark band into dark text on light, and leaves the rest of the page', async () => {
    const out = decodePixels(await invertDarkBands(encodePixels(fromGray(withHeader(), 100, 60))))
    expect(canvas.encodes[canvas.encodes.length - 1]?.type).toBe('image/png') // lossless, for the text's sake
    const gray = toGray(out)
    expect(gray[20 * 100 + 1]).toBe(255 - 30) // band background, now light
    expect(gray[20 * 100 + 7]).toBe(255 - 250) // band text, now dark
    expect(gray[50 * 100 + 50]).toBe(235) // paper below, untouched
  })

  it('hands back the very same image when there is no band', async () => {
    // Ordinary print: dark text covers well under a quarter of any row.
    const g = new Uint8ClampedArray(100 * 60).fill(235)
    for (let y = 20; y < 30; y++) for (let x = 0; x < 100; x += 6) g[y * 100 + x] = 20
    const original = encodePixels(fromGray(g, 100, 60))
    expect(await invertDarkBands(original)).toBe(original)
    expect(canvas.encodes).toEqual([])
  })

  it('hands back the original where the browser cannot decode it', async () => {
    const unreadable = new Blob(['not an image'])
    expect(await invertDarkBands(unreadable)).toBe(unreadable)
  })

  it('hands back the original where the browser has no createImageBitmap', async () => {
    vi.stubGlobal('createImageBitmap', undefined)
    const original = encodePixels(fromGray(withHeader(), 100, 60))
    expect(await invertDarkBands(original)).toBe(original)
  })
})

describe('joinDots', () => {
  it('makes a PNG copy with dotted print joined', async () => {
    const g = new Uint8ClampedArray(100 * 60).fill(230)
    for (let x = 10; x < 90; x += 4) g[30 * 100 + x] = 40
    const out = await joinDots(encodePixels(fromGray(g, 100, 60)))
    expect(out?.type).toBe('image/png')
    const gray = toGray(decodePixels(out!))
    for (let x = 12; x < 86; x++) expect(gray[30 * 100 + x], `x=${x}`).toBeLessThan(128)
  })

  it('gives null, so no second reading is tried, where it cannot make a copy', async () => {
    expect(await joinDots(new Blob(['not an image']))).toBeNull()
    vi.stubGlobal('createImageBitmap', undefined)
    expect(await joinDots(encodePixels(fromGray(receipt(0), 200, 140)))).toBeNull()
  })
})

describe('cleanUp (straightening a photo for a second reading)', () => {
  it('straightens a tilted receipt', async () => {
    expect(tiltOf(receipt(3), 200, 140)).toBeCloseTo(3, 0)
    const out = decodePixels((await cleanUp(encodePixels(fromGray(receipt(3), 200, 140))))!)
    expect(Math.abs(tiltOf(toGray(out), out.width, out.height))).toBeLessThanOrEqual(0.4)
  })

  it('straightens a receipt tilted the other way', async () => {
    const out = decodePixels((await cleanUp(encodePixels(fromGray(receipt(-4), 200, 140))))!)
    expect(Math.abs(tiltOf(toGray(out), out.width, out.height))).toBeLessThanOrEqual(0.4)
  })

  // On a long receipt a few degrees move its corners well outside the
  // original frame; the turned copy is sized to hold all of it.
  it('keeps every corner: the turned page is as large as its rotated outline', async () => {
    // Lines already 30 pixels tall, so the page is turned but not enlarged.
    const out = decodePixels((await cleanUp(encodePixels(fromGray(receipt(5, { width: 300, height: 400, lineHeight: 30 }), 300, 400))))!)
    const r = (5 * Math.PI) / 180
    expect(out.width).toBe(Math.ceil(300 * Math.cos(r) + 400 * Math.sin(r)))
    expect(out.height).toBe(Math.ceil(300 * Math.sin(r) + 400 * Math.cos(r)))
    // The corners added by turning are white paper, not black.
    expect(toGray(out)[0]).toBe(255)
  })

  it('leaves a straight receipt unturned', async () => {
    const out = decodePixels((await cleanUp(encodePixels(fromGray(receipt(0, { width: 300, height: 400, lineHeight: 30 }), 300, 400))))!)
    expect([out.width, out.height]).toEqual([300, 400])
  })

  it('enlarges small print to about 30 pixels a line', async () => {
    const out = decodePixels((await cleanUp(encodePixels(fromGray(receipt(0), 200, 140))))!)
    // 12-pixel lines want 2.5x.
    expect([out.width, out.height]).toEqual([500, 350])
    expect(lineHeightOf(toGray(out), out.width, out.height)).toBeGreaterThanOrEqual(28)
    expect(lineHeightOf(toGray(out), out.width, out.height)).toBeLessThanOrEqual(32)
  })

  it('takes the grain out', async () => {
    const g = receipt(0, { width: 300, height: 400, lineHeight: 30 })
    g[5 * 300 + 150] = 0 // a speck on the paper, above the first line
    const out = toGray(decodePixels((await cleanUp(encodePixels(fromGray(g, 300, 400))))!))
    expect(out[5 * 300 + 150]).toBe(235)
  })

  it('makes a lossless PNG and closes the decoded bitmap', async () => {
    const out = await cleanUp(encodePixels(fromGray(receipt(0), 200, 140)))
    expect(out?.type).toBe('image/png')
    expect(canvas.bitmaps.every((b) => b.closed)).toBe(true)
  })

  it('gives null, so no second reading is tried, where it cannot make a copy', async () => {
    expect(await cleanUp(new Blob(['not an image']))).toBeNull()
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null)
    expect(await cleanUp(encodePixels(fromGray(receipt(0), 200, 140)))).toBeNull()
    vi.stubGlobal('createImageBitmap', undefined)
    expect(await cleanUp(encodePixels(fromGray(receipt(0), 200, 140)))).toBeNull()
  })
})
