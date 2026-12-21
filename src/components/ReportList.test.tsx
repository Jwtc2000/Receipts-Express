// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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

  it('does not open the report when its delete button is pressed', async () => {
    const onOpenReport = await renderList()
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    fireEvent.click(screen.getByRole('button', { name: `Delete ${SAMPLE_REPORT.name}` }))
    expect(onOpenReport).not.toHaveBeenCalled()
  })
})
