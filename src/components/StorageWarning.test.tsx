// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { resetFakeIndexedDB } from '../test/idb-reset'
import { SAMPLE_EXPENSES, SAMPLE_REPORT } from '../test/sampleReport'

const { shareOrDownloadFile } = vi.hoisted(() => ({ shareOrDownloadFile: vi.fn() }))
vi.mock('../share', () => ({ shareOrDownloadFile }))

const DAY = 24 * 60 * 60 * 1000
const TITLE = 'Save a copy of your receipts'

function browser({ vendor = 'Apple Computer, Inc.', installed = false, persisted = false } = {}) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: installed && q === '(display-mode: standalone)' }))
  vi.spyOn(navigator, 'vendor', 'get').mockReturnValue(vendor)
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: { persist: vi.fn().mockResolvedValue(persisted) },
  })
}

async function open({ withReceipts = true } = {}) {
  const db = await import('../db')
  await db.saveReport(SAMPLE_REPORT)
  if (withReceipts) await db.saveExpenses(SAMPLE_EXPENSES)
  const { default: StorageWarning } = await import('./StorageWarning')
  render(<StorageWarning />)
  return db
}

/** Long enough for the check on opening to have finished. */
const settle = () => new Promise((r) => setTimeout(r, 50))

beforeEach(() => {
  resetFakeIndexedDB()
  localStorage.clear()
  shareOrDownloadFile.mockReset().mockResolvedValue(true)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'storage')
})

describe('the backup reminder', () => {
  it.each([false, true])('shows in a Safari tab with receipts and no backup (lasting storage: %s)', async (persisted) => {
    browser({ persisted })
    await open()
    expect(await screen.findByText(TITLE)).toBeInTheDocument()
    expect(screen.getByText(/starts empty, so restore your backup there/)).toBeInTheDocument()
    expect(navigator.storage.persist).toHaveBeenCalled()
  })

  it.each([
    ['in the Home Screen app', { installed: true }],
    ['in a browser without the one-week rule', { vendor: 'Google Inc.' }],
  ])('does not show %s', async (_name, env) => {
    browser(env)
    await open()
    await settle()
    expect(screen.queryByText(TITLE)).toBeNull()
    expect(navigator.storage.persist).toHaveBeenCalled()
  })

  it('does not show before there is a receipt', async () => {
    browser()
    await open({ withReceipts: false })
    await settle()
    expect(screen.queryByText(TITLE)).toBeNull()
  })

  it.each(['br.lastBackupAt', 'br.storageWarningDismissedAt'])(
    'stays quiet for five days after %s, then returns',
    async (key) => {
      browser()
      localStorage.setItem(key, String(Date.now() - 4 * DAY))
      await open()
      await settle()
      expect(screen.queryByText(TITLE)).toBeNull()

      cleanup()
      localStorage.setItem(key, String(Date.now() - 6 * DAY))
      await open()
      expect(await screen.findByText(TITLE)).toBeInTheDocument()
    },
  )

  it('makes the backup itself, asks for it to be checked, and goes away', async () => {
    browser()
    await open()
    await userEvent.click(await screen.findByRole('button', { name: 'Back up now' }))
    await waitFor(() => expect(screen.queryByText(TITLE)).toBeNull())
    await userEvent.click(await screen.findByRole('button', { name: 'Done' }))
    expect(screen.queryByText(/check it saved/)).toBeNull()
    expect(shareOrDownloadFile).toHaveBeenCalledOnce()
    expect(localStorage.getItem('br.lastBackupAt')).not.toBeNull()
  })

  it('stays, and says so, when the backup is cancelled', async () => {
    browser()
    shareOrDownloadFile.mockResolvedValue(false)
    await open()
    await userEvent.click(await screen.findByRole('button', { name: 'Back up now' }))
    expect(await screen.findByText('Backup cancelled')).toBeInTheDocument()
    expect(screen.getByText(TITLE)).toBeInTheDocument()
    expect(localStorage.getItem('br.lastBackupAt')).toBeNull()
  })

  it('stays, and names the receipt, when a photo is missing from the backup', async () => {
    browser()
    const db = await open()
    const stored = await db.readEverything()
    const expense = { ...stored.expenses[0], title: 'Hotel', imageId: 'bad', extraImageIds: undefined }
    vi.spyOn(db, 'readEverything').mockResolvedValueOnce({
      ...stored,
      expenses: [expense],
      images: [{ id: 'bad', blob: { size: 5 } as Blob }], // not a Blob: reading it fails
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Back up now' }))
    expect(await screen.findByText(/couldn't read the receipt photo for "Hotel"/)).toBeInTheDocument()
    expect(screen.getByText(TITLE)).toBeInTheDocument()
    expect(localStorage.getItem('br.lastBackupAt')).toBeNull()
  })

  it('remembers "Not now"', async () => {
    browser()
    await open()
    await userEvent.click(await screen.findByRole('button', { name: 'Not now' }))
    expect(screen.queryByText(TITLE)).toBeNull()
    expect(localStorage.getItem('br.storageWarningDismissedAt')).not.toBeNull()
  })
})
