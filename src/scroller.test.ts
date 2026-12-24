// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rememberScroll, restoreScroll, scrollLockTarget, scrollToTop, setUpScroller } from './scroller'

let root: HTMLElement

function install(standalone: boolean | undefined) {
  Object.defineProperty(navigator, 'standalone', { value: standalone, configurable: true })
  setUpScroller()
}

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
})

afterEach(() => {
  document.documentElement.className = ''
  Reflect.deleteProperty(navigator, 'standalone')
})

describe('the app installed on an iPhone', () => {
  beforeEach(() => install(true))

  it('scrolls in #root, and a menu stops that from scrolling', () => {
    expect(document.documentElement).toHaveClass('scrolls-in-root')
    expect(scrollLockTarget()).toBe(root)
    root.scrollTop = 300
    scrollToTop()
    expect(root.scrollTop).toBe(0)
  })

  it('opens a screen at its top, and comes back to where the last one was', () => {
    root.scrollTop = 420
    rememberScroll('#/report/a')
    restoreScroll('#/report/a/expense/b', false)
    expect(root.scrollTop).toBe(0)
    restoreScroll('#/report/a', true)
    expect(root.scrollTop).toBe(420)
  })

  it('waits for a list that is still being read', async () => {
    root.scrollTop = 420
    rememberScroll('#/report/a')
    let height = 0
    let at = 0
    Object.defineProperty(root, 'scrollTop', { get: () => at, set: (v: number) => (at = Math.min(v, height)) })
    restoreScroll('#/report/a', true)
    expect(at).toBe(0)
    height = 1000
    await vi.waitFor(() => expect(at).toBe(420))
  })
})

describe('everywhere else', () => {
  it.each([undefined, false])('leaves the scrolling to the page (standalone: %s)', (standalone) => {
    install(standalone)
    expect(document.documentElement).not.toHaveClass('scrolls-in-root')
    expect(scrollLockTarget()).toBe(document.body)
    root.scrollTop = 50
    restoreScroll('#/', false)
    expect(root.scrollTop).toBe(50)
  })
})
