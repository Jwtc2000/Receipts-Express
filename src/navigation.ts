/**
 * Which screen is showing, and how it is written in the address bar. Each
 * screen has its own history entry, so the browser's Back (and Android's back
 * gesture) goes back one screen instead of leaving the app, and a reload stays
 * on the report or expense that was open.
 *
 * The hash is used rather than a path: the app is served from a static host
 * (GitHub Pages) that knows only index.html, and the service worker's
 * navigation fallback covers the root alone.
 */
export type View =
  | { name: 'reports' }
  | { name: 'report'; reportId: string }
  /**
   * An expense: an existing one when `expenseId` is set, otherwise a new one.
   * A new expense with no `reportId` was started from the home screen; the
   * editor picks its report from the receipt's date.
   */
  | { name: 'expense'; reportId?: string; expenseId?: string }
  /**
   * Many receipts being added together. What it shows lives in memory, so
   * after a reload its address opens the report list instead.
   */
  | { name: 'import' }

/** How deep each screen sits, so a move reads as going in or coming back out. */
export const DEPTH: Record<View['name'], number> = { reports: 0, report: 1, import: 1, expense: 2 }

const ID = '([A-Za-z0-9_-]+)'
const ROUTES: [RegExp, (m: RegExpExecArray) => View][] = [
  [new RegExp(`^#/report/${ID}/expense/${ID}$`), (m) => ({ name: 'expense', reportId: m[1], expenseId: m[2] })],
  [new RegExp(`^#/report/${ID}/new$`), (m) => ({ name: 'expense', reportId: m[1] })],
  [new RegExp(`^#/report/${ID}$`), (m) => ({ name: 'report', reportId: m[1] })],
  [/^#\/new$/, () => ({ name: 'expense' })],
]

/** The screen an address names; the report list for anything else. */
export function viewFromHash(hash: string): View {
  for (const [re, make] of ROUTES) {
    const m = re.exec(hash)
    if (m) return make(m)
  }
  return { name: 'reports' }
}

export function hashForView(view: View): string {
  switch (view.name) {
    case 'reports':
      return '#/'
    case 'report':
      return `#/report/${view.reportId}`
    case 'import':
      return '#/add'
    case 'expense':
      if (!view.reportId) return '#/new'
      return view.expenseId ? `#/report/${view.reportId}/expense/${view.expenseId}` : `#/report/${view.reportId}/new`
  }
}

/** The screen one level up from this one. */
export function parentView(view: View): View {
  if (view.name === 'expense' && view.reportId) return { name: 'report', reportId: view.reportId }
  return { name: 'reports' }
}

export function sameView(a: View | undefined, b: View | undefined): boolean {
  return !!a && !!b && hashForView(a) === hashForView(b)
}
