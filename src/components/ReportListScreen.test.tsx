// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { resetFakeIndexedDB } from '../test/idb-reset'
import { SAMPLE_EXPENSES, SAMPLE_REPORT } from '../test/sampleReport'
import type { Expense, Report } from '../types'

// The home screen, rendered whole against a fake IndexedDB. The backup and
// restore code runs for real, answered through the app's own restore sheet;
// only the share sheet, where a backup file leaves the app, is replaced. Every name and
// figure here is invented.

const { shareOrDownloadFile } = vi.hoisted(() => ({ shareOrDownloadFile: vi.fn() }))
vi.mock('../share', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../share')>()),
  shareOrDownloadFile,
}))

// Set by Vite at build time; the About section prints them.
vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
vi.stubGlobal('__COMMIT_HASH__', 'testhash')

const OTHER_REPORT: Report = { id: 'other-report', name: 'Example follow-up trip', createdAt: 1789100000000 }

beforeEach(() => {
  resetFakeIndexedDB()
  localStorage.clear()
  shareOrDownloadFile.mockReset().mockResolvedValue(true)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function renderList({ reports = [] as Report[], expenses = [] as Expense[] } = {}) {
  const db = await import('../db')
  for (const r of reports) await db.saveReport(r)
  await db.saveExpenses(expenses)
  const { default: ReportList } = await import('./ReportList')
  const props = { onOpenReport: vi.fn(), onEditExpense: vi.fn() }
  const view = render(<ReportList {...props} />)
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull())
  return { db, props, ...view }
}

const backupNote = () => screen.getByRole('status')
const restoreInput = (container: HTMLElement) => container.querySelector<HTMLInputElement>('input[type="file"]')!
const asFile = (backup: unknown) => new File([JSON.stringify(backup)], 'backup.json', { type: 'application/json' })

describe('the report list', () => {
  it('makes one report from a double tap on the button', async () => {
    const { db, container } = await renderList({ reports: [OTHER_REPORT] })
    fireEvent.click(screen.getByRole('button', { name: /new report/i }))
    const form = container.querySelector<HTMLFormElement>('.new-report-form')!
    fireEvent.change(form.querySelector('input')!, { target: { value: 'Twice' } })
    fireEvent.submit(form)
    fireEvent.submit(form)
    await waitFor(async () => expect((await db.listReports()).length).toBeGreaterThan(1))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect((await db.listReports()).filter((r) => r.name === 'Twice')).toHaveLength(1)
  })

  it('says the storage is full when a restore does not fit, and that nothing changed', async () => {
    const { db, container } = await renderList({ reports: [OTHER_REPORT] })
    vi.spyOn(db, 'importBackupData').mockRejectedValueOnce(new DOMException('', 'QuotaExceededError'))
    const backup = { app: 'receipts-express', version: 1, reports: [SAMPLE_REPORT], expenses: [], images: [] }
    fireEvent.change(restoreInput(container), { target: { files: [asFile(backup)] } })
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore' }))
    await waitFor(() => expect(backupNote()).toHaveTextContent(/storage is full. Nothing was changed/))
  })

  it('invites a first report when there are none', async () => {
    await renderList()
    expect(screen.getByText('No reports yet')).toBeInTheDocument()
    expect(screen.getByText('Backs up all reports and receipt photos to a file')).toBeInTheDocument()
  })

  it('lists each report with its expense count and project, and opens it', async () => {
    const { props } = await renderList({ reports: [SAMPLE_REPORT, OTHER_REPORT], expenses: SAMPLE_EXPENSES })
    const sample = screen.getByRole('button', { name: /^Sample regional visit/ })
    expect(sample).toHaveTextContent('8 expenses · PRJ-SAMPLE-9')
    expect(screen.getByRole('button', { name: /^Example follow-up trip/ })).toHaveTextContent('0 expenses')
    fireEvent.click(sample)
    expect(props.onOpenReport).toHaveBeenCalledWith(SAMPLE_REPORT.id)
  })

  it('searches every report and opens the expense found', async () => {
    const { props } = await renderList({ reports: [SAMPLE_REPORT], expenses: SAMPLE_EXPENSES })
    fireEvent.click(screen.getByRole('button', { name: 'Search expenses' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Search all expenses' }), { target: { value: 'Roasters' } })
    const hit = screen.getByRole('button', { name: /Coffee/ })
    expect(hit).toHaveTextContent(SAMPLE_REPORT.name)
    fireEvent.click(hit)
    expect(props.onEditExpense).toHaveBeenCalledWith(SAMPLE_REPORT.id, 's6')

    fireEvent.change(screen.getByRole('textbox', { name: 'Search all expenses' }), { target: { value: 'nothing like this' } })
    expect(screen.getByText('No matches')).toBeInTheDocument()
  })
})

describe('expenses stored without a report', () => {
  const hidden = SAMPLE_EXPENSES.slice(0, 2).map((e) => ({ ...e, reportId: 'deleted-elsewhere' }))
  // The images can't be stored under jsdom, so an expense that names one has lost it.
  const withoutPhotos = hidden.map(({ imageId: _i, extraImageIds: _x, ...e }) => e)

  it('says nothing when there are none', async () => {
    await renderList({ reports: [SAMPLE_REPORT], expenses: SAMPLE_EXPENSES })
    expect(screen.queryByText(/hidden expense/i)).toBeNull()
  })

  it('offers them even with no reports, and brings them back in a new one', async () => {
    const { db } = await renderList({ expenses: withoutPhotos })
    expect(screen.getByText('2 hidden expenses found')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Bring them back' }))
    await screen.findByText('Brought back 2 expenses, in a new report called "Recovered expenses".')
    expect(screen.getByRole('button', { name: /^Recovered expenses/ })).toHaveTextContent('2 expenses')
    const [report] = await db.listReports()
    expect(await db.listExpenses(report.id)).toHaveLength(2)
    expect(await db.listHiddenExpenses()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(screen.queryByText(/hidden expense/i)).toBeNull()
  })

  it('names the one whose photo is gone', async () => {
    await renderList({ expenses: [withoutPhotos[0], { ...withoutPhotos[1], title: 'Example dinner', imageId: 'gone' }] })
    fireEvent.click(screen.getByRole('button', { name: 'Bring them back' }))
    await screen.findByText(/1 of them has lost a receipt photo .*: Example dinner\. Photograph that receipt again/)
  })

  it('leaves everything as it was when it fails', async () => {
    const { db } = await renderList({ expenses: withoutPhotos })
    vi.spyOn(db, 'recoverHiddenExpenses').mockRejectedValueOnce(new Error('no'))
    fireEvent.click(screen.getByRole('button', { name: 'Bring them back' }))
    await screen.findByText(/Couldn't bring them back. Nothing was changed/)
    expect(screen.getByRole('button', { name: 'Bring them back' })).toBeEnabled()
  })

  it('makes one report from two taps', async () => {
    const { db } = await renderList({ expenses: withoutPhotos })
    const { makeRecoveredReport } = await import('../filing')
    const both = await Promise.all([1, 2].map(() => db.recoverHiddenExpenses(makeRecoveredReport())))
    expect(both.map((b) => b.moved.length).sort()).toEqual([0, 2])
    expect(await db.listReports()).toHaveLength(1)
  })
})

describe('restoring a damaged backup', () => {
  const whole = JSON.stringify({
    app: 'receipts-express',
    version: 1,
    exportedAt: '2026-12-20T10:00:00.000Z',
    reports: [SAMPLE_REPORT],
    expenses: SAMPLE_EXPENSES.map(({ imageId: _i, extraImageIds: _x, ...e }) => e),
    images: [],
  })

  it('offers what can be read, says what is lost, and says it again afterwards', async () => {
    const { db, container } = await renderList()
    const cut = whole.slice(0, whole.indexOf(`"id":"${SAMPLE_EXPENSES[3].id}"`) + 20)
    fireEvent.change(restoreInput(container), { target: { files: [new File([cut], 'backup.json')] } })
    const sheet = await screen.findByRole('dialog', { name: 'Restore what can be read?' })
    expect(sheet).toHaveTextContent('This file is damaged. 1 report and 3 expenses can be brought back from it.')
    expect(sheet).toHaveTextContent('The file stops partway through its expenses')
    expect(await db.listReports()).toEqual([])
    fireEvent.click(within(sheet).getByRole('button', { name: 'Restore' }))
    await waitFor(() =>
      expect(backupNote()).toHaveTextContent(
        'Restored 1 report, 3 expenses from a damaged file. Not recovered: anything after the point where the file stops and any profile it held. Check the amounts against your receipts, and keep the file.',
      ),
    )
    expect(await db.listExpenses(SAMPLE_REPORT.id)).toHaveLength(3)
  })

  it('says what is wrong with the file when nothing in it can be read', async () => {
    const { container } = await renderList()
    fireEvent.change(restoreInput(container), { target: { files: [new File([whole.slice(0, 90)], 'backup.json')] } })
    await waitFor(() => expect(backupNote()).toHaveTextContent("Couldn't restore: That file isn't valid JSON"))
  })
})

describe('creating a report', () => {
  async function startNewReport() {
    fireEvent.click(screen.getByRole('button', { name: /new report/i }))
    return screen.getByRole('textbox', { name: 'Report name' })
  }

  it('saves it with its trip and allowance, then opens it', async () => {
    const { db, props } = await renderList()
    const name = await startNewReport()
    fireEvent.change(name, { target: { value: '  Example conference  ' } })
    fireEvent.change(screen.getByLabelText('Trip start'), { target: { value: '2026-10-05' } })
    fireEvent.change(screen.getByLabelText('Trip end'), { target: { value: '2026-10-08' } })
    fireEvent.change(screen.getByLabelText(/Daily meal allowance/), { target: { value: '55.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(props.onOpenReport).toHaveBeenCalled())
    const saved = await db.getReport(props.onOpenReport.mock.calls[0][0])
    expect(saved).toMatchObject({ name: 'Example conference', startDate: '2026-10-05', endDate: '2026-10-08', dailyMealAllowance: 55.5, mealAllowanceCurrency: 'USD' })
  })

  it('moves the end up to a later start', async () => {
    await renderList()
    await startNewReport()
    fireEvent.change(screen.getByLabelText('Trip end'), { target: { value: '2026-10-01' } })
    fireEvent.change(screen.getByLabelText('Trip start'), { target: { value: '2026-10-05' } })
    expect(screen.getByLabelText('Trip end')).toHaveValue('2026-10-05')
  })

  it('needs a name', async () => {
    await renderList()
    await startNewReport()
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled()
  })

  it('refuses a year that cannot be right, and says why', async () => {
    const { db, props } = await renderList()
    fireEvent.change(await startNewReport(), { target: { value: 'Example conference' } })
    fireEvent.change(screen.getByLabelText('Trip start'), { target: { value: '20266-10-05' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByLabelText('Trip start')).toHaveAttribute('aria-invalid', 'true')
    expect(props.onOpenReport).not.toHaveBeenCalled()
    expect(await db.listReports()).toEqual([])
  })

  it('starts on the default project', async () => {
    localStorage.setItem('br.profile', JSON.stringify({ projects: ['PRJ-EXAMPLE-1', 'PRJ-EXAMPLE-2'], projectNumber: 'PRJ-EXAMPLE-2' }))
    const { db, props } = await renderList()
    fireEvent.change(await startNewReport(), { target: { value: 'Example conference' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(props.onOpenReport).toHaveBeenCalled())
    expect((await db.getReport(props.onOpenReport.mock.calls[0][0]))?.projectNumber).toBe('PRJ-EXAMPLE-2')
  })
})

describe('backing up', () => {
  it('hands a backup of everything to the share sheet, and one the app can restore', async () => {
    await renderList({ reports: [SAMPLE_REPORT], expenses: SAMPLE_EXPENSES })
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => expect(backupNote()).toHaveTextContent('Backup file created — check it saved'))

    const [file] = shareOrDownloadFile.mock.calls[0] as [File]
    expect(file.name).toMatch(/^fareleaf-backup-\d{4}-\d{2}-\d{2}\.json$/)
    const { validateBackup } = await import('../backup')
    const plan = await validateBackup(file)
    expect(plan.counts).toMatchObject({ reports: 1, expenses: 8, overwrites: 9 })
    expect(localStorage.getItem('br.lastBackupAt')).not.toBeNull()
  })

  it('says nothing was made when the share sheet was cancelled', async () => {
    shareOrDownloadFile.mockResolvedValue(false)
    await renderList({ reports: [SAMPLE_REPORT], expenses: SAMPLE_EXPENSES })
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Back up now' })).toBeEnabled())
    expect(backupNote()).not.toHaveTextContent('Backup file created')
    expect(localStorage.getItem('br.lastBackupAt')).toBeNull()
  })

  it('says so when the backup failed', async () => {
    shareOrDownloadFile.mockRejectedValue(new Error('disk full'))
    await renderList({ reports: [SAMPLE_REPORT], expenses: SAMPLE_EXPENSES })
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => expect(backupNote()).toHaveTextContent('Backup failed — try again'))
  })

  it('offers a backup at the end of the list without asking for one when there is none', async () => {
    await renderList({ reports: [SAMPLE_REPORT], expenses: SAMPLE_EXPENSES })
    expect(screen.getByRole('heading', { name: 'Backup' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Restore' })).toBeInTheDocument()
  })
})

describe('the weekly backup nudge', () => {
  const DAY = 24 * 60 * 60 * 1000
  const ago = (days: number) => Date.now() - days * DAY
  const ASK = 'Time for a weekly backup?'
  const added = (...days: number[]) => days.map((d, i) => ({ ...SAMPLE_EXPENSES[i], createdAt: ago(d) }))
  const asks = () => screen.queryByRole('heading', { name: ASK }) !== null
  const list = (...days: number[]) => renderList({ reports: [SAMPLE_REPORT], expenses: added(...days) })

  function browser({ vendor = 'Apple Computer, Inc.', installed = true } = {}) {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: installed && q === '(display-mode: standalone)' }))
    vi.spyOn(navigator, 'vendor', 'get').mockReturnValue(vendor)
  }

  beforeEach(() => browser())
  afterEach(() => vi.stubGlobal('matchMedia', undefined))

  it.each([
    ['the iPhone Home Screen app', {}],
    ['a Chrome tab', { vendor: 'Google Inc.', installed: false }],
  ])('asks above the reports in %s, counting what is new', async (_name, env) => {
    browser(env)
    localStorage.setItem('br.lastBackupAt', String(ago(8)))
    await list(20, 3, 2)
    const heading = screen.getByRole('heading', { name: ASK })
    expect(heading.closest('section')).toHaveTextContent('2 expenses added since your last backup on')
    const report = screen.getByText(SAMPLE_REPORT.name)
    expect(heading.compareDocumentPosition(report) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Back up now' })).toHaveLength(1)
  })

  it('leaves a Safari tab to the reminder above the app', async () => {
    browser({ installed: false })
    await list(20)
    expect(asks()).toBe(false)
  })

  it.each([
    ['the last backup is under a week old', 6, [20, 1]],
    ['nothing was added since the last backup', 30, [40, 31]],
    ['there is no backup, but the first expense is under a week old', null, [6, 1]],
  ])('does not ask when %s', async (_name, backup, days) => {
    if (backup !== null) localStorage.setItem('br.lastBackupAt', String(ago(backup)))
    await list(...days)
    expect(asks()).toBe(false)
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeInTheDocument()
  })

  it('asks a week after the first expense when there is no backup', async () => {
    await list(8, 1)
    expect(screen.getByRole('heading', { name: ASK }).closest('section')).toHaveTextContent('No backup yet.')
  })

  it('stays away for a week after "Not now", with the card back in its usual place', async () => {
    await list(20)
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(asks()).toBe(false)
    expect(screen.getByRole('button', { name: 'Restore' })).toBeInTheDocument()

    cleanup()
    localStorage.setItem('br.backupWarningDismissedAt', String(ago(6)))
    await list(20)
    expect(asks()).toBe(false)

    cleanup()
    localStorage.setItem('br.backupWarningDismissedAt', String(ago(8)))
    await list(20)
    expect(asks()).toBe(true)
  })

  it('stops asking once backed up, and says what happened in the same place', async () => {
    await list(20)
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => expect(backupNote()).toHaveTextContent('Backup file created — check it saved'))
    expect(asks()).toBe(false)
    expect(backupNote().closest('section')).toHaveClass('nudge')
  })

  it('asks when an app left open for a week is opened again', async () => {
    localStorage.setItem('br.lastBackupAt', String(ago(6)))
    await list(20, 1)
    expect(asks()).toBe(false)
    localStorage.setItem('br.lastBackupAt', String(ago(8)))
    fireEvent(document, new Event('visibilitychange'))
    expect(asks()).toBe(true)
  })
})

describe('restoring a backup', () => {
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const expense = (id: string, reportId: string, extra: Record<string, unknown> = {}) => ({
    id,
    reportId,
    position: 0,
    title: `Example ${id}`,
    merchant: 'Example Merchant',
    amount: 10,
    currency: 'USD',
    date: '2026-08-01',
    category: 'Meals',
    notes: '',
    createdAt: 1,
    ...extra,
  })

  /**
   * A backup an older version could have written, with something of
   * everything the restore prompt reports: a report already on this device,
   * an expense whose report is missing, an amount and an allowance held as
   * null, a receipt page the file does not carry, and a profile.
   */
  const oldBackup = {
    app: 'receipts-express',
    version: 1,
    exportedAt: '2026-08-02T10:00:00.000Z',
    reports: [
      { ...SAMPLE_REPORT, name: 'Sample regional visit (from backup)' },
      { id: 'restored-report', name: 'Example restored trip', createdAt: 2, dailyMealAllowance: null },
    ],
    expenses: [
      expense('e1', 'restored-report', { imageId: 'img-present' }),
      expense('e2', 'restored-report', { amount: null }),
      expense('e3', 'restored-report', { imageId: 'img-missing' }),
      expense('orphan', 'a-report-the-file-lacks'),
    ],
    images: [{ id: 'img-present', dataUrl: image }],
    profile: { name: 'Example Person', employeeId: 'E-0000', costCenter: 'CC-0', projectNumber: '', projects: [] },
  }

  async function pick(container: HTMLElement, file: File) {
    fireEvent.change(restoreInput(container), { target: { files: [file] } })
  }

  /** The restore sheet, once the picked file has been checked. */
  const restoreSheet = () => screen.findByRole('dialog', { name: 'Restore this backup?' })

  async function answer(button: 'Cancel' | 'Restore' | 'Replace and restore') {
    fireEvent.click(within(await restoreSheet()).getByRole('button', { name: button }))
  }

  it('says everything the restore will do before doing any of it', async () => {
    const { container } = await renderList({ reports: [SAMPLE_REPORT] })
    const confirm = vi.spyOn(window, 'confirm')
    await pick(container, asFile(oldBackup))
    const prompt = await restoreSheet()
    // Asked in the app's own sheet since 1.26.0, not the browser's box.
    expect(confirm).not.toHaveBeenCalled()
    expect(prompt).toHaveTextContent(/Taken /)
    expect(prompt).toHaveTextContent('It holds 2 reports and 3 expenses.')
    expect(prompt).toHaveTextContent('1 record already on this device will be replaced by the copy in the backup')
    expect(prompt).toHaveTextContent('1 receipt page the expenses refer to is not in this file, so it will be missing after the restore.')
    expect(prompt).toHaveTextContent("1 expense in this file belongs to a report the file doesn't have, so it will be left out.")
    expect(prompt).toHaveTextContent("1 expense has an amount this file couldn't hold, so it will be restored as 0.")
    expect(prompt).toHaveTextContent("1 report has a daily meal allowance this file couldn't hold, so it will be restored with none.")
    expect(prompt).toHaveTextContent('project numbers saved on this device will be replaced by the ones in the backup')
  })

  it('counts in the plural, and says when nothing will be replaced', async () => {
    const { container } = await renderList()
    await pick(
      container,
      asFile({
        ...oldBackup,
        reports: [{ id: 'r', name: 'Example', createdAt: 1, dailyMealAllowance: null }, { id: 'r2', name: 'Example 2', createdAt: 1, dailyMealAllowance: null }],
        expenses: [
          expense('a', 'r', { amount: null, imageId: 'gone-1' }),
          expense('b', 'r', { amount: null, imageId: 'gone-2' }),
          expense('c', 'nowhere'),
          expense('d', 'nowhere'),
        ],
        images: [],
        profile: undefined,
      }),
    )
    const prompt = await restoreSheet()
    expect(prompt).toHaveTextContent('No report or expense already on this device will be replaced.')
    expect(prompt).toHaveTextContent('2 receipt pages the expenses refer to are not in this file, so they will be missing')
    expect(prompt).toHaveTextContent("2 expenses in this file belong to a report the file doesn't have, so they will be left out.")
    expect(prompt).toHaveTextContent("2 expenses have amounts this file couldn't hold, so they will be restored as 0.")
    expect(prompt).toHaveTextContent("2 reports have daily meal allowances this file couldn't hold")
    expect(prompt).not.toHaveTextContent('project numbers')
    expect(within(prompt).getByRole('button', { name: 'Restore' })).toBeInTheDocument()
  })

  it('changes nothing when the restore is cancelled', async () => {
    const { container, db } = await renderList({ reports: [SAMPLE_REPORT] })
    await pick(container, asFile(oldBackup))
    await answer('Cancel')
    await waitFor(() => expect(backupNote()).toHaveTextContent('Restore cancelled — nothing was changed'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect((await db.getReport(SAMPLE_REPORT.id))?.name).toBe(SAMPLE_REPORT.name)
    expect(await db.getReport('restored-report')).toBeUndefined()
    expect(localStorage.getItem('br.profile')).toBeNull()
  })

  it('restores, repairing what it said it would, and shows the result', async () => {
    const { container, db } = await renderList({ reports: [SAMPLE_REPORT] })
    await pick(container, asFile(oldBackup))
    // A report on this device is replaced, and the button says so.
    await answer('Replace and restore')
    await waitFor(() => expect(backupNote()).toHaveTextContent('Restored 2 reports, 3 expenses'))

    // The note is set before the list is read again, so wait for the list.
    expect(await screen.findByRole('button', { name: /^Example restored trip/ })).toHaveTextContent('3 expenses')
    expect(screen.getByRole('button', { name: /^Sample regional visit \(from backup\)/ })).toBeInTheDocument()
    expect((await db.getReport('restored-report'))?.dailyMealAllowance).toBeUndefined()
    expect((await db.getExpense('e2'))?.amount).toBe(0)
    expect(await db.getExpense('orphan')).toBeUndefined()
    expect(await db.getImage('img-present')).toBeDefined()
    // The file input is emptied, so picking the same file again restores again.
    expect(restoreInput(container).value).toBe('')
  })

  // The screen's copy of the profile was the one from before the restore;
  // the next blur on a profile field saved it back over the restored one.
  it('shows the restored profile in the menu, not the one from before', async () => {
    localStorage.setItem('br.profile', JSON.stringify({ name: 'Before Restore' }))
    const { container } = await renderList()
    await pick(container, asFile(oldBackup))
    await answer('Restore')
    await waitFor(() => expect(backupNote()).toHaveTextContent(/^Restored/))
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    const name = await screen.findByPlaceholderText('Jane Doe')
    expect(name).toHaveValue('Example Person')
    fireEvent.blur(name)
    expect(JSON.parse(localStorage.getItem('br.profile')!).name).toBe('Example Person')
  })

  it('names what is wrong with a file it cannot restore, and touches nothing', async () => {
    const { container, db } = await renderList({ reports: [SAMPLE_REPORT] })
    const confirm = vi.spyOn(window, 'confirm')
    await pick(container, new File(['{ not json'], 'backup.json'))
    await waitFor(() => expect(backupNote()).toHaveTextContent("Couldn't restore: That file isn't valid JSON"))

    await pick(container, asFile({ ...oldBackup, version: 99 }))
    await waitFor(() => expect(backupNote()).toHaveTextContent('made by a newer version of Fareleaf'))

    await pick(container, asFile({ ...oldBackup, app: 'something-else' }))
    await waitFor(() => expect(backupNote()).toHaveTextContent('Not a Fareleaf backup file'))

    expect(confirm).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await db.listReports()).toHaveLength(1)
  })
})

describe('the home menu', () => {
  async function openMenu() {
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    return screen.findByRole('dialog', { name: 'Menu' })
  }
  const storedProfile = () => JSON.parse(localStorage.getItem('br.profile') ?? '{}')

  it('saves the profile when a field is left', async () => {
    await renderList()
    const menu = await openMenu()
    const name = within(menu).getByPlaceholderText('Jane Doe')
    fireEvent.change(name, { target: { value: 'Example Person' } })
    fireEvent.blur(name)
    expect(storedProfile().name).toBe('Example Person')
  })

  // Closing the drawer removed the field without a blur, dropping the edit.
  it('keeps an edit when the menu is closed while typing', async () => {
    await renderList()
    const menu = await openMenu()
    const costCenter = within(menu).getByPlaceholderText('CC-100')
    costCenter.focus()
    fireEvent.change(costCenter, { target: { value: 'CC-42' } })
    fireEvent.click(within(menu).getByRole('button', { name: 'Close menu' }))
    expect(storedProfile().costCenter).toBe('CC-42')
  })

  it('adds projects, makes one the default and removes one', async () => {
    await renderList()
    const menu = await openMenu()
    const add = within(menu).getByRole('textbox', { name: 'Project number to add' })
    for (const code of ['PRJ-EXAMPLE-1', 'PRJ-EXAMPLE-2']) {
      fireEvent.change(add, { target: { value: code } })
      fireEvent.submit(add.closest('form')!)
    }
    expect(storedProfile().projects).toEqual(['PRJ-EXAMPLE-1', 'PRJ-EXAMPLE-2'])

    const second = within(menu).getByText('PRJ-EXAMPLE-2').closest('li') as HTMLElement
    fireEvent.click(within(second).getByRole('button', { name: 'Make default' }))
    expect(storedProfile().projectNumber).toBe('PRJ-EXAMPLE-2')

    fireEvent.click(within(menu).getByRole('button', { name: 'Remove project PRJ-EXAMPLE-1' }))
    expect(storedProfile().projects).toEqual(['PRJ-EXAMPLE-2'])
  })

  it('links to the source code, and has no employer note', async () => {
    await renderList()
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    const menu = screen.getByRole('dialog', { name: 'Menu' })
    expect(within(menu).getByRole('link', { name: 'View the source code' })).toHaveAttribute(
      'href',
      'https://github.com/Jwtc2000/Receipts-Express',
    )
    expect(menu).not.toHaveTextContent(/employer|affiliation/i)
    // Still said where it belongs.
    const terms = readFileSync(resolve(process.cwd(), 'docs/terms.html'), 'utf-8')
    expect(terms).toMatch(/no affiliation with, endorsement from, or approval by any employer/)
  })

  it('shows the holiday decorations only once they are turned on', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 15, 12) })
    try {
      const { container } = await renderList()
      expect(container.querySelector('.topbar-snow')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
      const toggle = screen.getByRole('checkbox', { name: 'Holiday decorations' })
      expect(toggle).not.toBeChecked()
      fireEvent.click(toggle)
      expect(toggle).toBeChecked()
      expect(container.querySelector('.topbar-snow')).not.toBeNull()
      expect(screen.getByText(/Happy holidays/)).toBeInTheDocument()
      fireEvent.click(toggle)
      expect(container.querySelector('.topbar-snow')).toBeNull()
      expect(localStorage.getItem('br.holidayDecorations')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the version the app was built as', async () => {
    await renderList()
    const menu = await openMenu()
    expect(within(menu).getByText(/Version 0\.0\.0-test/)).toBeInTheDocument()
  })
})

describe('making a report', () => {
  it('makes one when Create is tapped twice', async () => {
    const { db, props } = await renderList()
    fireEvent.click(screen.getByRole('button', { name: /new report/i }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Report name' }), { target: { value: 'Twice' } })
    const create = screen.getByRole('button', { name: 'Create' })
    fireEvent.click(create)
    fireEvent.click(create)
    await waitFor(() => expect(props.onOpenReport).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    expect(await db.listReports()).toHaveLength(1)
  })
})
