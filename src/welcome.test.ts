// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { shouldInstallFirst } from './welcome'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'
const APPLE = 'Apple Computer, Inc.'

afterEach(() => vi.unstubAllGlobals())

describe('who is shown how to install first', () => {
  it.each([
    ['Safari on an iPhone', { userAgent: IPHONE, vendor: APPLE, maxTouchPoints: 5 }, true],
    ['Safari on an iPad', { userAgent: MAC, vendor: APPLE, maxTouchPoints: 5 }, true],
    ['Safari on a Mac', { userAgent: MAC, vendor: APPLE, maxTouchPoints: 0 }, false],
    ['Chrome on an iPhone', { userAgent: IPHONE.replace('Version/26.0', 'CriOS/143.0'), vendor: APPLE, maxTouchPoints: 5 }, false],
    ['Chrome on Android', { userAgent: ANDROID, vendor: 'Google Inc.', maxTouchPoints: 5 }, false],
    ['the Home Screen app', { userAgent: IPHONE, vendor: APPLE, maxTouchPoints: 5, standalone: true }, false],
  ])('%s', (_name, browser, shown) => {
    vi.stubGlobal('navigator', browser)
    expect(shouldInstallFirst()).toBe(shown)
  })
})
