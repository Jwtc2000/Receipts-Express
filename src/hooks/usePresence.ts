import { useEffect, useState } from 'react'

/**
 * How long each surface takes to leave. These match the exit animations in
 * styles.css (drawer-out, popover-out); the CSS runs a little shorter so the
 * last frame is never cut off.
 */
export const DRAWER_EXIT_MS = 220
export const POPOVER_EXIT_MS = 140

/**
 * Whether the person has asked for less motion. Read at the moment it is
 * needed rather than once, so a change in the system setting takes effect on
 * the next menu that opens. Where matchMedia does not exist (jsdom in the
 * tests, very old browsers) this answers true: no animation, no delay.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
  return !window.matchMedia('(prefers-reduced-motion: no-preference)').matches
}

/**
 * Keeps a surface on screen for `exitMs` after `open` turns false, so its
 * closing animation has something to play on. Returns whether to render it.
 * While it is closing, `open` is already false: the caller marks the surface
 * inert and styles the exit from that, so a tap during the slide-out lands
 * on nothing.
 *
 * With reduced motion asked for, or no way to ask, the surface goes at once,
 * exactly as it did before there was an exit animation.
 */
export function usePresence(open: boolean, exitMs: number): boolean {
  const [closing, setClosing] = useState(false)
  const [wasOpen, setWasOpen] = useState(open)

  // Adjusting state while rendering, as React documents for "storing
  // information from previous renders": the closing flag must be true in the
  // very render where `open` goes false, or the surface would unmount for one
  // frame and remount, replaying its entrance.
  if (open !== wasOpen) {
    setWasOpen(open)
    setClosing(!open && !prefersReducedMotion())
  }

  useEffect(() => {
    if (!closing) return
    const timer = setTimeout(() => setClosing(false), exitMs)
    return () => clearTimeout(timer)
  }, [closing, exitMs])

  return open || closing
}
