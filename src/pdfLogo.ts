import type { jsPDF } from 'jspdf'
import type { Rgb } from './colors'

// The paths from components/LogoTitle.tsx, drawn as vectors so the mark stays
// sharp in print. pdfLogo.test.ts fails if the two stop matching.

/** The leaf, on the same 512 grid as public/icons/icon.svg. */
export const LEAF_PATH = 'M116 396V236C116 164 174 106 246 106H396V266C396 338 338 396 266 396Z'
export const VEINS_PATH = 'M116 396L300 212M212 300H318M256 256H346'
export const STEM_PATH = 'M116 396L88 424'

/** "fareleaf", on the 144 x 42 grid the header logo uses. */
export const WORDMARK_PATH =
  'M54.83 16.56H51.88V15.37C51.88 14.22 52.3 13.79 53.46 13.79H54.83V10.63H52.55C49.43 10.63 47.86 12 47.86 14.69V16.56H45.25V19.72H47.86V31H51.88V19.72H54.83ZM60.71 31.25C62.93 31.25 64.17 30.37 64.94 28.96H64.99V31H68.93V21.21C68.93 18.12 66.66 16.26 62.71 16.26C58.75 16.26 56.39 18.15 56.22 21.13H60C60.1 20.02 61.08 19.26 62.59 19.26C64.06 19.26 64.95 19.99 64.95 21.06V21.16C64.95 22.09 64.02 22.21 61.38 22.47C58.38 22.74 55.75 23.67 55.75 26.93C55.75 29.81 57.83 31.25 60.71 31.25ZM61.84 28.44C60.48 28.44 59.61 27.84 59.61 26.82C59.61 25.67 60.7 25.13 62.08 24.93C63.38 24.72 64.52 24.53 64.98 24.27V25.72C64.98 27.28 63.78 28.44 61.84 28.44ZM71.28 31H75.31V23.18C75.31 21.01 76.53 19.86 78.18 19.86C78.86 19.86 79.62 19.91 79.92 19.93V16.49C79.59 16.48 79.19 16.47 78.73 16.47C76.83 16.47 75.73 17.29 75.2 19.02H75.16V16.56H71.28ZM87.81 31.33C91.31 31.33 94.1 29.33 94.63 26.46H90.96C90.59 27.58 89.51 28.31 87.93 28.31C85.81 28.31 84.58 26.93 84.52 24.79H94.78V23.71C94.78 19.31 91.93 16.23 87.67 16.23C83.53 16.23 80.59 19.39 80.59 23.79C80.59 28.18 83.44 31.33 87.81 31.33ZM84.54 22.22C84.76 20.42 85.95 19.3 87.76 19.3C89.57 19.3 90.78 20.42 90.98 22.22ZM100.48 10.63H96.44V31H100.48ZM109.41 31.33C112.91 31.33 115.7 29.33 116.23 26.46H112.55C112.19 27.58 111.11 28.31 109.53 28.31C107.41 28.31 106.18 26.93 106.12 24.79H116.38V23.71C116.38 19.31 113.53 16.23 109.27 16.23C105.13 16.23 102.19 19.39 102.19 23.79C102.19 28.18 105.04 31.33 109.41 31.33ZM106.14 22.22C106.36 20.42 107.55 19.3 109.36 19.3C111.17 19.3 112.38 20.42 112.58 22.22ZM122.46 31.25C124.67 31.25 125.92 30.37 126.68 28.96H126.74V31H130.68V21.21C130.68 18.12 128.41 16.26 124.46 16.26C120.49 16.26 118.14 18.15 117.96 21.13H121.75C121.84 20.02 122.83 19.26 124.33 19.26C125.81 19.26 126.7 19.99 126.7 21.06V21.16C126.7 22.09 125.77 22.21 123.13 22.47C120.12 22.74 117.5 23.67 117.5 26.93C117.5 29.81 119.57 31.25 122.46 31.25ZM123.58 28.44C122.23 28.44 121.35 27.84 121.35 26.82C121.35 25.67 122.45 25.13 123.83 24.93C125.12 24.72 126.26 24.53 126.72 24.27V25.72C126.72 27.28 125.52 28.44 123.58 28.44ZM141.43 16.56H138.47V15.37C138.47 14.22 138.9 13.79 140.06 13.79H141.43V10.63H139.14C136.03 10.63 134.46 12 134.46 14.69V16.56H131.84V19.72H134.46V31H138.47V19.72H141.43Z'

/** Width of the logo for a given height. */
export const LOGO_RATIO = 144 / 42

/** Trace an SVG path made of absolute M, L, H, V, C and Z commands, the only ones the logo uses. */
function tracePath(doc: jsPDF, path: string, map: (x: number, y: number) => [number, number]): void {
  let x = 0
  let y = 0
  for (const [, command, args] of path.matchAll(/([MLHVCZ])([^MLHVCZ]*)/g)) {
    const n = args.trim().split(/[\s,]+/).filter(Boolean).map(Number)
    if (command === 'Z') {
      doc.close()
      continue
    }
    if (command === 'C') {
      for (let i = 0; i + 5 < n.length; i += 6) {
        doc.curveTo(...map(n[i], n[i + 1]), ...map(n[i + 2], n[i + 3]), ...map(n[i + 4], n[i + 5]))
        x = n[i + 4]
        y = n[i + 5]
      }
      continue
    }
    if (command === 'H') x = n[0]
    else if (command === 'V') y = n[0]
    else [x, y] = n
    if (command === 'M') doc.moveTo(...map(x, y))
    else doc.lineTo(...map(x, y))
  }
}

/** Draw the Fareleaf logo for white paper: a leaf in `color` with white veins, and the name beside it. */
export function drawLogo(doc: jsPDF, left: number, top: number, height: number, color: Rgb, stem: Rgb): void {
  const scale = height / 42
  const word = (x: number, y: number): [number, number] => [left + x * scale, top + y * scale]
  const leaf = (x: number, y: number) => word(x * 0.1 - 4, y * 0.1 - 5)

  doc.setFillColor(...color)
  tracePath(doc, LEAF_PATH, leaf)
  doc.fill()
  doc.setLineCap('round')
  doc.setDrawColor(255, 255, 255)
  doc.setLineWidth(2.6 * scale)
  tracePath(doc, VEINS_PATH, leaf)
  doc.stroke()
  doc.setDrawColor(...stem)
  doc.setLineWidth(3 * scale)
  tracePath(doc, STEM_PATH, leaf)
  doc.stroke()
  doc.setLineCap('butt')
  tracePath(doc, WORDMARK_PATH, word)
  doc.fillEvenOdd()
}
