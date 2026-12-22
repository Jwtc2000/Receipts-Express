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
