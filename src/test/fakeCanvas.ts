import { vi } from 'vitest'

/**
 * A small software stand-in for the browser's 2D canvas, for jsdom, which has
 * none. It keeps real pixels, so a test can draw an invented receipt, run the
 * app's image code over it and look at what comes out.
 *
 * What it does, and only that:
 * - `createImageBitmap(blob)` decodes a blob made by `encodePixels` or by a
 *   fake canvas's `toBlob`. Any other blob is rejected, as a browser rejects a
 *   file it cannot decode.
 * - `drawImage` samples the nearest source pixel through the current
 *   transform (`translate`, `rotate`, `scale`) and blends by alpha, the way
 *   `source-over` does.
 * - `fillRect` fills an untransformed rectangle with a `#rgb`/`#rrggbb`
 *   colour.
 * - `getImageData`, `createImageData` and `putImageData` cover the whole
 *   canvas or a rectangle of it.
 * - `toBlob` hands back a blob of the given type carrying a copy of the
 *   pixels, and records the type and quality asked for in `encodes`.
 * - Setting `width` or `height` clears the canvas, as in a browser.
 */

export interface Pixels {
  width: number
  height: number
  /** RGBA, 4 bytes a pixel, rows top to bottom. */
  data: Uint8ClampedArray
}

const pixelsOf = new WeakMap<Blob, Pixels>()

/** A blob that the fake `createImageBitmap` decodes to these pixels. */
export function encodePixels(pixels: Pixels, type = 'image/png'): Blob {
  const blob = new Blob([`fake ${type} ${pixels.width}x${pixels.height}`], { type })
  pixelsOf.set(blob, { ...pixels, data: new Uint8ClampedArray(pixels.data) })
  return blob
}

/** The pixels a fake canvas encoded into `blob`. */
export function decodePixels(blob: Blob): Pixels {
  const pixels = pixelsOf.get(blob)
  if (!pixels) throw new Error('Not a blob from the fake canvas')
  return pixels
}

/** An RGBA image from a greyscale one. */
export function fromGray(gray: Uint8ClampedArray | Uint8Array, width: number, height: number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = gray[i]
    data[i * 4 + 3] = 255
  }
  return { width, height, data }
}

/** The red channel of an image, which is its grey level when it is grey. */
export function toGray(pixels: Pixels): Uint8ClampedArray {
  const gray = new Uint8ClampedArray(pixels.width * pixels.height)
  for (let i = 0; i < gray.length; i++) gray[i] = pixels.data[i * 4]
  return gray
}

class FakeBitmap {
  closed = false
  constructor(
    readonly width: number,
    readonly height: number,
    readonly data: Uint8ClampedArray,
  ) {}
  close() {
    this.closed = true
  }
}

/** The pixel buffer behind each canvas, remade when the canvas is resized. */
const buffers = new WeakMap<HTMLCanvasElement, Pixels>()

function bufferOf(canvas: HTMLCanvasElement): Pixels {
  let buf = buffers.get(canvas)
  if (!buf || buf.width !== canvas.width || buf.height !== canvas.height) {
    buf = { width: canvas.width, height: canvas.height, data: new Uint8ClampedArray(canvas.width * canvas.height * 4) }
    buffers.set(canvas, buf)
  }
  return buf
}

function parseColor(style: string): [number, number, number, number] {
  const hex = style.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(hex)) return [...hex].map((c) => parseInt(c + c, 16)).concat(255) as [number, number, number, number]
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), 255]
  }
  throw new Error(`fakeCanvas: unsupported fillStyle ${style}`)
}

type Matrix = [number, number, number, number, number, number]
const multiply = ([a, b, c, d, e, f]: Matrix, [A, B, C, D, E, F]: Matrix): Matrix => [
  a * A + c * B,
  b * A + d * B,
  a * C + c * D,
  b * C + d * D,
  a * E + c * F + e,
  b * E + d * F + f,
]

class FakeContext {
  fillStyle = '#000'
  imageSmoothingEnabled = true
  imageSmoothingQuality = 'low'
  private matrix: Matrix = [1, 0, 0, 1, 0, 0]

  constructor(readonly canvas: HTMLCanvasElement) {}

  private get buf() {
    return bufferOf(this.canvas)
  }

  translate(x: number, y: number) {
    this.matrix = multiply(this.matrix, [1, 0, 0, 1, x, y])
  }

  rotate(angle: number) {
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    this.matrix = multiply(this.matrix, [cos, sin, -sin, cos, 0, 0])
  }

  scale(x: number, y: number) {
    this.matrix = multiply(this.matrix, [x, 0, 0, y, 0, 0])
  }

  fillRect(x: number, y: number, w: number, h: number) {
    const [r, g, b, a] = parseColor(this.fillStyle)
    const { width, height, data } = this.buf
    for (let yy = Math.max(0, y); yy < Math.min(height, y + h); yy++) {
      for (let xx = Math.max(0, x); xx < Math.min(width, x + w); xx++) {
        const i = (yy * width + xx) * 4
        data[i] = r
        data[i + 1] = g
        data[i + 2] = b
        data[i + 3] = a
      }
    }
  }

  drawImage(source: FakeBitmap | HTMLCanvasElement, dx: number, dy: number, dw?: number, dh?: number) {
    const src = source instanceof FakeBitmap ? source : bufferOf(source)
    dw ??= src.width
    dh ??= src.height
    if (!src.width || !src.height || !dw || !dh) return
    // Source pixel (sx, sy) lands at matrix * (dx + sx * dw / w, dy + sy * dh / h).
    // Walk the destination and map each pixel centre back into the source.
    const [a, b, c, d, e, f] = multiply(this.matrix, [dw / src.width, 0, 0, dh / src.height, dx, dy])
    const det = a * d - b * c
    const { width, height, data } = this.buf
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const px = x + 0.5 - e
        const py = y + 0.5 - f
        const sx = Math.floor((d * px - c * py) / det)
        const sy = Math.floor((a * py - b * px) / det)
        if (sx < 0 || sy < 0 || sx >= src.width || sy >= src.height) continue
        const s = (sy * src.width + sx) * 4
        const t = (y * width + x) * 4
        const alpha = src.data[s + 3] / 255
        for (let k = 0; k < 3; k++) data[t + k] = src.data[s + k] * alpha + data[t + k] * (1 - alpha)
        data[t + 3] = Math.max(data[t + 3], src.data[s + 3])
      }
    }
  }

  getImageData(x: number, y: number, w: number, h: number) {
    const { width, data } = this.buf
    const out = new Uint8ClampedArray(w * h * 4)
    for (let yy = 0; yy < h; yy++) out.set(data.subarray(((y + yy) * width + x) * 4, ((y + yy) * width + x + w) * 4), yy * w * 4)
    return { width: w, height: h, data: out }
  }

  createImageData(w: number, h: number) {
    return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }
  }

  putImageData(image: { width: number; height: number; data: Uint8ClampedArray }, x: number, y: number) {
    const { width, data } = this.buf
    for (let yy = 0; yy < image.height; yy++) {
      data.set(image.data.subarray(yy * image.width * 4, (yy + 1) * image.width * 4), ((y + yy) * width + x) * 4)
    }
  }
}

export interface FakeCanvas {
  /** Every `toBlob` call, in order: the type and quality asked for, and the canvas size at the time. */
  encodes: { type: string; quality: number | undefined; width: number; height: number }[]
  /** Every bitmap `createImageBitmap` made, to check each was closed. */
  bitmaps: FakeBitmap[]
}

/**
 * Put the fake canvas in place for one test. `vi.restoreAllMocks()` and
 * `vi.unstubAllGlobals()` in `afterEach` take it out again.
 */
export function installFakeCanvas(): FakeCanvas {
  const state: FakeCanvas = { encodes: [], bitmaps: [] }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return new FakeContext(this) as unknown as CanvasRenderingContext2D
  } as unknown as HTMLCanvasElement['getContext'])
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    callback: BlobCallback,
    type = 'image/png',
    quality?: number,
  ) {
    state.encodes.push({ type, quality, width: this.width, height: this.height })
    const blob = encodePixels(bufferOf(this), type)
    // Asynchronous, like the browser's.
    queueMicrotask(() => callback(blob))
  })
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async (blob: Blob) => {
      const pixels = pixelsOf.get(blob)
      if (!pixels) throw new DOMException('The source image could not be decoded.', 'InvalidStateError')
      const bitmap = new FakeBitmap(pixels.width, pixels.height, pixels.data)
      state.bitmaps.push(bitmap)
      return bitmap
    }),
  )
  return state
}
