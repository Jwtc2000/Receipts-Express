import { listReports } from './db'
import { readAcceptance } from './terms'

/** Opened from its own icon rather than in a browser tab. */
export function isInstalled(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    // iOS Safari says so here rather than via display-mode.
    (navigator as unknown as { standalone?: boolean }).standalone === true
  )
}

/**
 * A browser tab that deletes a site's saved data for not being visited. Safari,
 * and every browser on iPhone and iPad, is WebKit, and only WebKit does this;
 * other browsers clear data only when the device runs short of space.
 */
export function inWebKitTab(): boolean {
  return navigator.vendor.startsWith('Apple') && !isInstalled()
}

/**
 * Safari on an iPhone or iPad, where an app added to the Home Screen keeps its
 * own data: receipts scanned in the browser first do not go with it.
 */
export function shouldInstallFirst(): boolean {
  // An iPad asks for desktop pages and calls itself a Mac; a Mac has no touch screen.
  const { vendor, userAgent, maxTouchPoints } = navigator
  const isIos = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
  const isSafari = vendor.startsWith('Apple') && !/CriOS|FxiOS|EdgiOS|OPT\//.test(userAgent)
  return isIos && isSafari && !isInstalled()
}

/**
 * Whether this visitor could be someone who has never used the app, judged
 * without waiting for the database. Anyone who has agreed to any version of
 * the terms has used it. An address naming a report, or an installed app, is
 * somebody who already knows what they are opening.
 */
export function mayBeNewVisitor(): boolean {
  const hash = window.location.hash
  return readAcceptance() === null && (hash === '' || hash === '#' || hash === '#/') && !isInstalled()
}

/**
 * Whether there is a report saved here. The record of agreeing to the terms
 * can be missing or unreadable while the reports are still there, and someone
 * with reports must land on them. A database that will not open counts as
 * having some: the app itself is what explains that.
 */
export async function hasSavedReports(): Promise<boolean> {
  try {
    return (await listReports()).length > 0
  } catch {
    return true
  }
}
