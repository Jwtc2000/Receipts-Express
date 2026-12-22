// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { resetFakeIndexedDB } from '../test/idb-reset'
import { SAMPLE_REPORT } from '../test/sampleReport'

const TERMS_KEY = 'br.termsAccepted'
const tryIt = () => screen.findByRole('button', { name: 'Try it' })
/** Imported afresh, so that it reads the database this test set up. */
async function open() {
  const { default: WelcomeGate } = await import('./WelcomeGate')
  return render(<WelcomeGate>the app</WelcomeGate>)
}

beforeEach(() => {
  resetFakeIndexedDB()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
  window.scrollTo = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('a new visitor', () => {
  it('sees the welcome page first, and the app after Try it', async () => {
    await open()
    fireEvent.click(await tryIt())
    expect(screen.getByText('the app')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try it' })).toBeNull()
  })

  it('gets a sample whose total is the sum of its rows', async () => {
    const { container } = await open()
    await tryIt()
    const cents = (s: string) => Math.round(Number(s.replace(/[^\d.]/g, '')) * 100)
    const rows = [...container.querySelectorAll('.welcome-amount')].map((e) => cents(e.textContent!))
    expect(rows).toHaveLength(6)
    expect(cents(container.querySelector('.welcome-sample-head strong')!.textContent!)).toBe(
      rows.reduce((a, b) => a + b, 0),
    )
  })

  it('can reach every policy, the health data one by its own link', async () => {
    await open()
    await tryIt()
    for (const name of ['Terms of Use', 'Privacy Policy', 'Consumer Health Data Privacy Policy']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument()
    }
  })
})

// Anyone with receipts here must land on them, never on a sales page.
describe('someone who has used the app', () => {
  it('goes straight in after agreeing to any earlier version of the terms', async () => {
    localStorage.setItem(TERMS_KEY, JSON.stringify({ version: '2026-01-01', acceptedAt: 'x' }))
    await open()
    expect(screen.getByText('the app')).toBeInTheDocument()
  })

  it('goes in when there are reports but no readable record of the terms', async () => {
    localStorage.setItem(TERMS_KEY, 'not json')
    const db = await import('../db')
    await db.saveReport(SAMPLE_REPORT)
    await open()
    expect(await screen.findByText('the app')).toBeInTheDocument()
  })

  it('goes straight to a report named in the address', async () => {
    window.history.replaceState(null, '', '/#/report/abc')
    await open()
    expect(screen.getByText('the app')).toBeInTheDocument()
  })

  it('goes straight in from a Home Screen icon', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(display-mode: standalone)' }))
    await open()
    expect(screen.getByText('the app')).toBeInTheDocument()
  })
})
