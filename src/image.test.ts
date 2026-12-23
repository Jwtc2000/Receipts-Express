// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { blobToDataURL, compressImage, rotateImage, encodeJpeg, imageDimensions } from './image'
import { decodePixels, encodePixels, installFakeCanvas, type FakeCanvas, type Pixels } from './test/fakeCanvas'

/** A solid image, `rgba` at every pixel. */
function solid(width: number, height: number, rgba: [number, number, number, number]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i)
  return { width, height, data }
}

const pixelAt = (p: Pixels, x: number, y: number) => Array.from(p.data.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 4))

let canvas: FakeCanvas

beforeEach(() => {
  canvas = installFakeCanvas()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('compressImage', () => {
  it('shrinks a photo so its longer side is maxDim, keeping its shape', async () => {
    const out = decodePixels(await compressImage(encodePixels(solid(400, 200, [200, 10, 10, 255])), 100))
    expect([out.width, out.height]).toEqual([100, 50])
    expect(pixelAt(out, 50, 25)).toEqual([200, 10, 10, 255])
  })

  it('measures a portrait photo by its height', async () => {
    const out = decodePixels(await compressImage(encodePixels(solid(150, 600, [0, 0, 0, 255])), 120))
    expect([out.width, out.height]).toEqual([30, 120])
  })

  it('never enlarges a photo already smaller than maxDim', async () => {
    const out = decodePixels(await compressImage(encodePixels(solid(90, 60, [0, 0, 0, 255]))))
    expect([out.width, out.height]).toEqual([90, 60])
  })

  it('encodes a JPEG at 0.85 quality, 1800 pixels at most, unless told otherwise', async () => {
    await compressImage(encodePixels(solid(10, 10, [0, 0, 0, 255])))
    await compressImage(encodePixels(solid(10, 10, [0, 0, 0, 255])), 1800, 0.5)
    expect(canvas.encodes.map((e) => [e.type, e.quality])).toEqual([
      ['image/jpeg', 0.85],
      ['image/jpeg', 0.5],
    ])
  })

  // JPEG has no transparency: a PNG receipt with a clear background was
  // stored as dark text on black.
  it('puts a transparent background on white paper', async () => {
    const png = solid(20, 20, [0, 0, 0, 0])
    png.data.set([10, 10, 10, 255], (5 * 20 + 5) * 4) // one dot of ink
    const out = decodePixels(await compressImage(encodePixels(png)))
    expect(pixelAt(out, 0, 0)).toEqual([255, 255, 255, 255])
    expect(pixelAt(out, 5, 5)).toEqual([10, 10, 10, 255])
  })

  it('closes the decoded bitmap', async () => {
    await compressImage(encodePixels(solid(10, 10, [0, 0, 0, 255])))
    expect(canvas.bitmaps).toHaveLength(1)
    expect(canvas.bitmaps[0].closed).toBe(true)
  })

  it('fails with a message when the browser has no 2D canvas', async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null)
    await expect(compressImage(encodePixels(solid(10, 10, [0, 0, 0, 255])))).rejects.toThrow(/no 2D canvas/)
  })

  describe('when createImageBitmap cannot read the file', () => {
    // An <img> that loads or fails as soon as its src is set.
    function fakeImage(outcome: 'load' | 'error', width = 300, height = 100) {
      class FakeImage {
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        width = width
        height = height
        naturalWidth = width
        naturalHeight = height
        set src(_url: string) {
          queueMicrotask(() => (outcome === 'load' ? this.onload?.() : this.onerror?.()))
        }
      }
      vi.stubGlobal('Image', FakeImage)
    }

    beforeEach(() => {
      URL.createObjectURL = vi.fn(() => 'blob:receipt')
      URL.revokeObjectURL = vi.fn()
    })

    afterEach(() => {
      // @ts-expect-error -- jsdom has neither; added above
      delete URL.createObjectURL
      // @ts-expect-error -- same
      delete URL.revokeObjectURL
    })

    it('falls back to an <img>, sized the same way, and lets go of the object URL', async () => {
      fakeImage('load', 300, 100)
      // The stand-in <img> has no pixels, so only the size is checked.
      const out = decodePixels(await compressImage(new Blob(['not a fake bitmap']), 150))
      expect([out.width, out.height]).toEqual([150, 50])
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:receipt')
    })

    it('says the image could not be loaded when the <img> fails too, and still lets go of the URL', async () => {
      fakeImage('error')
      await expect(compressImage(new Blob(['garbage']))).rejects.toThrow('Could not load image')
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:receipt')
    })
  })
})

describe('rotateImage', () => {
  it('swaps the sides for a quarter turn and keeps them for a half', async () => {
    const photo = encodePixels(solid(40, 20, [200, 10, 10, 255]))
    const size = async (turns: number) => {
      const out = decodePixels(await rotateImage(photo, turns))
      return [out.width, out.height]
    }
    expect(await size(1)).toEqual([20, 40])
    expect(await size(2)).toEqual([40, 20])
    expect(await size(3)).toEqual([20, 40])
  })
})

describe('encodeJpeg', () => {
  function sized(width: number, height: number) {
    const c = document.createElement('canvas')
    c.width = width
    c.height = height
    return c
  }

  // A 25-page PDF makes one canvas per page; held until garbage collection,
  // their buffers made the next allocation fail on a phone.
  it('releases the canvas buffer once encoded', async () => {
    const c = sized(40, 30)
    const blob = await encodeJpeg(c, 0.7)
    expect(blob.type).toBe('image/jpeg')
    expect(canvas.encodes).toEqual([{ type: 'image/jpeg', quality: 0.7, width: 40, height: 30 }])
    expect([c.width, c.height]).toEqual([0, 0])
  })

  it('rejects, and still releases the buffer, when the browser cannot encode', async () => {
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((callback: BlobCallback) => callback(null))
    const c = sized(40, 30)
    await expect(encodeJpeg(c, 0.7)).rejects.toThrow('Image compression failed')
    expect([c.width, c.height]).toEqual([0, 0])
  })
})

describe('blobToDataURL', () => {
  it('reads a blob as a data: URL of its type', async () => {
    const url = await blobToDataURL(new Blob(['hi'], { type: 'image/png' }))
    expect(url).toBe('data:image/png;base64,aGk=')
  })
})

describe('imageDimensions', () => {
  function stubImage(outcome: 'load' | 'error') {
    vi.stubGlobal(
      'Image',
      class {
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        naturalWidth = 640
        naturalHeight = 480
        set src(_url: string) {
          queueMicrotask(() => (outcome === 'load' ? this.onload?.() : this.onerror?.()))
        }
      },
    )
  }

  it("gives an image's natural size", async () => {
    stubImage('load')
    await expect(imageDimensions('data:image/png;base64,AAAA')).resolves.toEqual({ width: 640, height: 480 })
  })

  it('rejects an image that does not load', async () => {
    stubImage('error')
    await expect(imageDimensions('data:image/png;base64,AAAA')).rejects.toThrow('Could not read image dimensions')
  })
})
