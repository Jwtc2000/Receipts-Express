import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  dayColor,
  contrastText,
  rgbToCss,
  BRAND_GREEN,
} from './colors'

describe('dayColor', () => {
  it('starts on the brand green and alternates, before the trip too', () => {
    expect(dayColor(1)).toEqual(BRAND_GREEN)
    expect(dayColor(2)).not.toEqual(BRAND_GREEN)
    for (let day = -2; day <= 8; day++) {
      expect(dayColor(day)).toEqual(dayColor(day + 2))
      expect(dayColor(day)).not.toEqual(dayColor(day + 1))
    }
  })
})

describe('contrastText', () => {
  it('picks white text for a dark background', () => {
    expect(contrastText([0, 0, 0])).toEqual([255, 255, 255])
  })

  it('picks black text for a light background', () => {
    expect(contrastText([255, 255, 255])).toEqual([0, 0, 0])
  })

  it('gives every color in the day cycle at least 4.5:1 contrast with its chosen text color', () => {
    function relativeLuminance([r, g, b]: [number, number, number]): number {
      const ch = (c: number) => {
        const s = c / 255
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)
    }
    function contrastRatio(a: number, b: number): number {
      const hi = Math.max(a, b)
      const lo = Math.min(a, b)
      return (hi + 0.05) / (lo + 0.05)
    }
    for (let day = 1; day <= 2; day++) {
      const bg = dayColor(day)
      const fg = contrastText(bg)
      const ratio = contrastRatio(relativeLuminance(bg), relativeLuminance(fg))
      expect(ratio).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('rgbToCss', () => {
  it('formats an RGB tuple as a CSS rgb() string', () => {
    expect(rgbToCss([102, 0, 153])).toBe('rgb(102, 0, 153)')
  })
})

/**
 * The palette is written out by hand in several files the bundler never looks
 * at together: src/styles.css, a <style> block in each legal page, the icon,
 * the logo and two theme-color settings. src/colors.ts is what they are all
 * checked against, so one cannot drift from the rest unnoticed.
 */
describe('one palette everywhere', () => {
  const readRepo = (path: string) =>
    readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf-8')
  const GREEN = `#${BRAND_GREEN.map((c) => c.toString(16).padStart(2, '0')).join('')}`
  const LEGAL = ['docs/privacy.html', 'docs/terms.html', 'docs/consumer-health-data.html']

  function tokens(path: string): Record<string, string> {
    const css = readRepo(path)
    const at = css.indexOf(':root {')
    const block = css.slice(at, css.indexOf('}', at))
    return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]))
  }

  it.each(['index.html', 'vite.config.ts', 'public/icons/icon.svg', 'src/components/LogoTitle.tsx', ...LEGAL])(
    '%s uses the brand green',
    (path) => {
      expect(readRepo(path)).toContain(GREEN)
    },
  )

  it.each(LEGAL)('%s declares the same colours as the app', (path) => {
    const app = tokens('src/styles.css')
    const page = tokens(path)
    expect(page['green-dark']).toBe(GREEN)
    for (const [name, value] of Object.entries(page)) expect(value, `--${name}`).toBe(app[name])
  })

  it.each(['src/styles.css', 'index.html', 'vite.config.ts', 'public/icons/icon.svg', ...LEGAL])(
    '%s has none of the old teal and violet',
    (path) => {
      expect(readRepo(path)).not.toMatch(/#0f766e|#115e59|#6d28d9|#7c3aed|#5b21b6/i)
    },
  )

  it('every text and background pairing is readable (WCAG AA)', () => {
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      const c = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b)
    }
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return (hi + 0.05) / (lo + 0.05)
    }
    const t = tokens('src/styles.css')
    expect(t['green-dark']).toBe(GREEN)
    const text: [string, string][] = [
      ['card', 'green'], // buttons
      ['card', 'green-dark'], // the header
      ['green', 'card'],
      ['green', 'bg'],
      ['green-dark', 'green-light'],
      ['green-dark', 'bg'],
      ['accent', 'card'],
      ['accent', 'bg'],
      ['accent-text', 'accent-light'],
      ['text', 'bg'],
      ['muted', 'card'],
      ['muted', 'bg'],
    ]
    for (const [fg, bg] of text) expect(contrast(t[fg], t[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    // The edge of a form field: 3:1.
    expect(contrast(t['field-border'], t.card)).toBeGreaterThanOrEqual(3)
    expect(contrast(t['field-border'], t.bg)).toBeGreaterThanOrEqual(3)
  })
})
