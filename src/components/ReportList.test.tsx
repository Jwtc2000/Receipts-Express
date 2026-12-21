// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { resetFakeIndexedDB } from '../test/idb-reset'
import { SAMPLE_EXPENSES, SAMPLE_REPORT } from '../test/sampleReport'


beforeEach(() => {
  resetFakeIndexedDB()
})

afterEach(() => {
  cleanup()
})

async function renderList() {
  const db = await import('../db')
  await db.saveReport(SAMPLE_REPORT)
  await db.saveExpenses(SAMPLE_EXPENSES)
  const { default: ReportList } = await import('./ReportList')
  const onOpenReport = vi.fn()
  render(<ReportList onOpenReport={onOpenReport} onEditExpense={vi.fn()} />)
  await screen.findByText(SAMPLE_REPORT.name)
  return onOpenReport
}

describe('a report card', () => {
  // The total sat beside the card's button rather than in it, so a tap on
  // the amount, the most obvious thing on the card, did nothing.
  it('opens the report from a tap on its total', async () => {
    const onOpenReport = await renderList()
    const total = document.querySelector('.report-card .report-total')
    expect(total).not.toBeNull()
    fireEvent.click(total!)
    expect(onOpenReport).toHaveBeenCalledWith(SAMPLE_REPORT.id)
  })

  it('opens the report from a tap on its name', async () => {
    const onOpenReport = await renderList()
    fireEvent.click(screen.getByText(SAMPLE_REPORT.name))
    expect(onOpenReport).toHaveBeenCalledWith(SAMPLE_REPORT.id)
  })

  // Deleting moved into the report's own menu, with Undo, in 1.25.0: a bin
  // beside every total was one tap from losing a trip.
  it('has no delete button on the card', async () => {
    await renderList()
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull()
  })

  it("shows the trip's dates and how many expenses it holds", async () => {
    await renderList()
    const card = screen.getByText(SAMPLE_REPORT.name).closest('.report-card') as HTMLElement
    expect(card).toHaveTextContent(/Sep 14 – 16(, 2026)?/)
    expect(card).toHaveTextContent('8 expenses')
  })
})

describe('the home screen', () => {
  it('opens the camera from one tap on Scan receipt', async () => {
    const db = await import('../db')
    await db.saveReport(SAMPLE_REPORT)
    const { default: ReportList } = await import('./ReportList')
    const onScan = vi.fn()
    render(<ReportList onOpenReport={vi.fn()} onEditExpense={vi.fn()} onScan={onScan} />)
    fireEvent.click(await screen.findByRole('button', { name: /scan receipt/i }))
    expect(onScan).toHaveBeenCalled()
  })

  it('keeps filed reports in their own section, and says when an open trip has ended', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 8, 20, 12))
    try {
      const db = await import('../db')
      await db.saveReport(SAMPLE_REPORT)
      await db.saveExpenses(SAMPLE_EXPENSES)
      await db.saveReport({ id: 'old', name: 'Old trip', createdAt: 1, startDate: '2026-08-01', endDate: '2026-08-02', filedAt: Date.now() })
      const { default: ReportList } = await import('./ReportList')
      render(<ReportList onOpenReport={vi.fn()} onEditExpense={vi.fn()} />)
      const open = await screen.findByText(SAMPLE_REPORT.name)
      expect(open.closest('.report-card')).toHaveTextContent('Not exported · ended 4 days ago')
      const filed = screen.getByText('Old trip')
      expect(filed.closest('details.filed-reports')).not.toBeNull()
      expect(open.closest('details')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('has no backup button in the header, only the Backup card', async () => {
    const { default: ReportList } = await import('./ReportList')
    render(<ReportList onOpenReport={vi.fn()} onEditExpense={vi.fn()} />)
    await screen.findByText('Backup')
    expect(screen.queryByRole('button', { name: /back up receipts/i })).toBeNull()
    expect(screen.getByRole('button', { name: /back up now/i })).toBeInTheDocument()
  })
})

describe('restoring a backup', () => {
  async function chooseFile() {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const text = readFileSync(join(__dirname, '../test/fixtures/backups/v1.23.0.json'), 'utf8')
    const input = document.querySelector('input[accept="application/json,.json"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File([text], 'backup.json', { type: 'application/json' })] } })
    return screen.findByRole('dialog', { name: 'Restore this backup?' })
  }

  // The prompt used to be the browser's confirm box, where the line saying
  // records would be replaced looked like every other line.
  it('asks in a sheet, and Cancel changes nothing', async () => {
    const confirm = vi.spyOn(window, 'confirm')
    const { default: ReportList } = await import('./ReportList')
    render(<ReportList onOpenReport={vi.fn()} onEditExpense={vi.fn()} />)
    await screen.findByText('Backup')
    const sheet = await chooseFile()
    expect(confirm).not.toHaveBeenCalled()
    expect(sheet).toHaveTextContent('It holds 1 report and 2 expenses.')
    expect(sheet).toHaveTextContent('No report or expense already on this device will be replaced.')
    // Cancel comes first, so focus and Enter land on the safe answer.
    expect(document.activeElement).toHaveTextContent('Cancel')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await screen.findByText('Restore cancelled — nothing was changed')).toBeInTheDocument()
    expect(screen.queryByText('Sample workshop')).toBeNull()
    confirm.mockRestore()
  })

  it('restores from the sheet and says what came back', async () => {
    const { default: ReportList } = await import('./ReportList')
    render(<ReportList onOpenReport={vi.fn()} onEditExpense={vi.fn()} />)
    await screen.findByText('Backup')
    fireEvent.click(within(await chooseFile()).getByRole('button', { name: 'Restore' }))
    expect(await screen.findByText('Restored 1 report, 2 expenses')).toBeInTheDocument()
    expect(await screen.findByText('Sample workshop')).toBeInTheDocument()
  })

  it('names the replace when the file overwrites records on this device', async () => {
    const { default: ReportList } = await import('./ReportList')
    render(<ReportList onOpenReport={vi.fn()} onEditExpense={vi.fn()} />)
    await screen.findByText('Backup')
    fireEvent.click(within(await chooseFile()).getByRole('button', { name: 'Restore' }))
    await screen.findByText('Sample workshop')
    const sheet = await chooseFile()
    expect(sheet).toHaveTextContent("3 records already on this device will be replaced by the copy in the backup, even where this device's copy is newer. That can't be undone.")
    expect(within(sheet).getByRole('button', { name: 'Replace and restore' })).toBeInTheDocument()
  })
})
