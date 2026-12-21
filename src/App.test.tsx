// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { resetFakeIndexedDB } from './test/idb-reset'
import { SAMPLE_EXPENSES, SAMPLE_REPORT } from './test/sampleReport'

beforeEach(() => {
  resetFakeIndexedDB()
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function renderApp() {
  const db = await import('./db')
  await db.saveReport(SAMPLE_REPORT)
  await db.saveExpenses(SAMPLE_EXPENSES)
  const { default: App } = await import('./App')
  render(<App />)
  return db
}

/** The browser's Back, and the popstate it fires once it has moved. */
async function browserBack() {
  await act(async () => {
    window.history.back()
    await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
  })
}

describe('Back and the address bar', () => {
  // Back used to leave the app: it kept no history entries of its own.
  it('goes back one screen, not out of the app', async () => {
    await renderApp()
    fireEvent.click(await screen.findByText(SAMPLE_REPORT.name))
    await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })
    expect(window.location.hash).toBe(`#/report/${SAMPLE_REPORT.id}`)

    await browserBack()
    await waitFor(() => expect(window.location.hash).toBe('#/'))
    expect(await screen.findByRole('button', { name: /scan receipt/i })).toBeInTheDocument()
  })

  it('opens the screen in the address after a reload, with home behind it', async () => {
    window.history.replaceState(null, '', `/#/report/${SAMPLE_REPORT.id}`)
    await renderApp()
    await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })
    await browserBack()
    expect(await screen.findByRole('button', { name: /scan receipt/i })).toBeInTheDocument()
  })

  it("uses the browser's own Back for the app's back button, so Forward still works", async () => {
    await renderApp()
    fireEvent.click(await screen.findByText(SAMPLE_REPORT.name))
    await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })
    const back = vi.spyOn(window.history, 'back')
    fireEvent.click(screen.getByRole('button', { name: 'Back to reports' }))
    expect(back).toHaveBeenCalled()
  })

  it('asks before Back leaves an expense with unsaved changes, and stays when told to', async () => {
    await renderApp()
    fireEvent.click(await screen.findByText(SAMPLE_REPORT.name))
    fireEvent.click(await screen.findByRole('button', { name: /add expense/i }))
    const amount = await screen.findByLabelText('Amount')
    fireEvent.change(amount, { target: { value: '12' } })

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await browserBack()
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/^Discard this expense/))
    expect(screen.getByLabelText('Amount')).toHaveValue(12)
    expect(window.location.hash).toBe(`#/report/${SAMPLE_REPORT.id}/new`)
  })
})

describe('Undo after a delete', () => {
  it('puts a deleted expense back on the report screen', async () => {
    await renderApp()
    fireEvent.click(await screen.findByText(SAMPLE_REPORT.name))
    fireEvent.click(await screen.findByText('Travel adapter'))
    fireEvent.click(await screen.findByRole('button', { name: /delete expense/i }))
    expect(await screen.findByText('Deleted "Travel adapter"')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Travel adapter')).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByText('Travel adapter')).toBeInTheDocument()
  })
})
