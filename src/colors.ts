export type Rgb = [number, number, number]

/** Fareleaf's deep green, #14532d: the header, the app icon, the manifest's
 * theme_color and --green-dark in styles.css. White on it is 9:1. */
export const BRAND_GREEN: Rgb = [20, 83, 45]

/** A lighter step of the same green, #2f6b4f, for alternate day banners. */
const DAY_GREEN: Rgb = [47, 107, 79]

/**
 * The banner colour for a day of a trip in the PDF: the brand green and a
 * lighter step of it by turns, so where one day ends and the next begins
 * shows at a glance without leaving the palette.
 */
export function dayColor(dayNumber: number): Rgb {
  return dayNumber % 2 === 0 ? DAY_GREEN : BRAND_GREEN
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
