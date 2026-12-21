// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { usePresence } from './usePresence'

function allowMotion(allowed: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion: no-preference)' ? allowed : false,
  }))
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('usePresence', () => {
  it('keeps a closing surface on screen for its exit, then lets it go', () => {
    vi.useFakeTimers()
    allowMotion(true)
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 200), {
      initialProps: { open: true },
    })
    expect(result.current).toBe(true)
    rerender({ open: false })
    expect(result.current).toBe(true)
    act(() => vi.advanceTimersByTime(199))
    expect(result.current).toBe(true)
    act(() => vi.advanceTimersByTime(1))
    expect(result.current).toBe(false)
  })

  it('stays open when reopened during its exit', () => {
    vi.useFakeTimers()
    allowMotion(true)
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 200), {
      initialProps: { open: true },
    })
    rerender({ open: false })
    rerender({ open: true })
    act(() => vi.advanceTimersByTime(500))
    expect(result.current).toBe(true)
  })

  it('closes at once when reduced motion is asked for', () => {
    allowMotion(false)
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 200), {
      initialProps: { open: true },
    })
    rerender({ open: false })
    expect(result.current).toBe(false)
  })

  it('closes at once where the browser cannot be asked', () => {
    // jsdom 31.3 and later ship matchMedia, so take it away to stand in for a
    // browser that has none.
    vi.stubGlobal('matchMedia', undefined)
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 200), {
      initialProps: { open: true },
    })
    rerender({ open: false })
    expect(result.current).toBe(false)
  })
})
