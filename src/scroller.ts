/**
 * Where the page scrolls. Normally that is the page itself. In the app
 * installed on an iPhone it is #root instead: on an iPhone Duo, Safari could
 * keep everything pinned to the screen (the header, the floating buttons) at
 * the place it has on an unscrolled page, so it slid away with the content and
 * stayed there. With #root scrolling, the page is never scrolled, and that
 * place is the right one. Only the installed app does this: in a Safari tab, the
 * page has to scroll itself for the address bar to shrink.
 */
const CLASS = 'scrolls-in-root'

export function setUpScroller(): void {
  // Only iPhones and iPads have navigator.standalone.
  if ((navigator as Navigator & { standalone?: boolean }).standalone === true) {
    document.documentElement.classList.add(CLASS)
  }
}

/** #root when it is what scrolls, otherwise null. */
function rootScroller(): HTMLElement | null {
  return document.documentElement.classList.contains(CLASS) ? document.getElementById('root') : null
}

/** The element whose `overflow` stops the page behind a menu from scrolling. */
export const scrollLockTarget = (): HTMLElement => rootScroller() ?? document.body

export function scrollToTop(): void {
  const root = rootScroller()
  if (root) root.scrollTop = 0
  else window.scrollTo(0, 0)
}

const saved = new Map<string, number>()
let stopRestoring: (() => void) | null = null

/** Remember how far down the screen being left was. */
export function rememberScroll(screen: string): void {
  const root = rootScroller()
  if (root) saved.set(screen, root.scrollTop)
}

/**
 * Put the screen now showing where it was, when coming back to it, or at its
 * top. The browser does this by itself only when it is the page that scrolls.
 */
export function restoreScroll(screen: string, comingBack: boolean): void {
  const root = rootScroller()
  if (!root) return
  stopRestoring?.()
  const top = comingBack ? (saved.get(screen) ?? 0) : 0
  root.scrollTop = top
  if (Math.abs(root.scrollTop - top) <= 1) return
  // Its list is still being read, so the screen is too short yet. Try again as
  // it grows, for a moment, unless the person starts to scroll.
  const until = performance.now() + 1500
  let frame = 0
  const stop = () => {
    cancelAnimationFrame(frame)
    root.removeEventListener('touchstart', stop)
    root.removeEventListener('wheel', stop)
    stopRestoring = null
  }
  const again = () => {
    root.scrollTop = top
    if (Math.abs(root.scrollTop - top) <= 1 || performance.now() > until) stop()
    else frame = requestAnimationFrame(again)
  }
  root.addEventListener('touchstart', stop, { passive: true })
  root.addEventListener('wheel', stop, { passive: true })
  stopRestoring = stop
  frame = requestAnimationFrame(again)
}
