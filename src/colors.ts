export type Rgb = [number, number, number]

/** Fareleaf's deep green, #14532d: the header, the app icon, the manifest's
 * theme_color and --green-dark in styles.css. White on it is 9:1. */
export const BRAND_GREEN: Rgb = [20, 83, 45]

/**
 * One colour per day of a trip, muted to sit with the green, cream and copper
 * and each dark enough for white text (6.6:1 or more). None is red, which
 * would read as a warning about the day.
 */
export const DAY_COLORS: readonly Rgb[] = [
  BRAND_GREEN,
  [39, 80, 107], // slate blue #27506b
  [146, 69, 12], // copper #92450c
  [106, 52, 80], // plum #6a3450
  [31, 101, 96], // pine #1f6560
  [92, 97, 22], // olive #5c6116
]

/** The header colour for a day of a trip, the same in the app and the PDF. Longer trips cycle. */
export function dayColor(dayNumber: number): Rgb {
  const n = DAY_COLORS.length
  return DAY_COLORS[(((dayNumber - 1) % n) + n) % n]
}

function relativeLuminance([r, g, b]: Rgb): number {
  const channel = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/**
 * Black or white, whichever gives better WCAG contrast against the given
 * background — so every day banner stays readable.
 */
export function contrastText(background: Rgb): Rgb {
  const bgLuminance = relativeLuminance(background)
  const whiteContrast = 1.05 / (bgLuminance + 0.05)
  const blackContrast = (bgLuminance + 0.05) / 0.05
  return whiteContrast >= blackContrast ? [255, 255, 255] : [0, 0, 0]
}

export function rgbToCss([r, g, b]: Rgb): string {
  return `rgb(${r}, ${g}, ${b})`
}
