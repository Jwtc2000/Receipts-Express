import { Fragment, useEffect, useId, useRef, useState } from 'react'
import type { Report, Expense } from '../types'
import {
  ENTRY_YEAR_MESSAGE,
  formatMoney,
  formatTotal,
  formatDate,
  dayLabel,
  dayNumbersByDate,
  isEntryDate,
  resolveDateAfterMove,
  todayIso,
  usdTotal,
} from '../types'
import {
  getReport,
  saveReport,
  listReports,
  listExpenses,
  saveExpense,
  saveExpenses,
  deleteExpense,
  getImage,
  nextPosition,
} from '../db'
import { exportReportPdf } from '../pdf'
import { exportReportCsv } from '../csv'
import { expenseMatches } from '../search'
import { contrastText, rgbToCss } from '../colors'
import { bannerColor, currentSeason } from '../season'
import { foodBalanceForDate, formatFoodBalance, formatPersonalTotal } from '../mealAllowance'
import { getProfile, type Profile } from '../profile'
import { MAX_STRING_LENGTH } from '../backup'
import { useModal } from '../hooks/useModal'
import { usePresence, DRAWER_EXIT_MS, POPOVER_EXIT_MS } from '../hooks/usePresence'
import Icon from './icons'
import DrawerSection from './DrawerSection'
import ProjectSelect from './ProjectSelect'
import { HeaderPlanes } from './decorative'

interface Props {
  reportId: string
  onBack: () => void
  onAddExpense: () => void
  onEditExpense: (expenseId: string) => void
}

export default function ReportView({ reportId, onBack, onAddExpense, onEditExpense }: Props) {
  const [report, setReport] = useState<Report | null>(null)
  // The latest report, including changes whose write has not finished. Each
  // save replaces the whole record, so two saves started from the same
  // render (a rate and the meal allowance, both committed as the drawer
  // closes) used to have the second write put the first one's field back.
  // Saves now run one after another, each applied to the latest report.
  const reportRef = useRef<Report | null>(null)
  const saveChain = useRef<Promise<void>>(Promise.resolve())
  useEffect(() => {
    reportRef.current = report
  }, [report])
  const updateReport = (change: (latest: Report) => Report | null): Promise<void> => {
    const run = async () => {
      const latest = reportRef.current
      if (!latest) return
      const updated = change(latest)
      if (!updated) return
      reportRef.current = updated
      setReport(updated)
      try {
        await saveReport(updated)
      } catch (err) {
        // Put back what is actually stored, so the screen does not show a
        // change that was never saved and the same edit can be tried again.
        if (reportRef.current === updated) {
          reportRef.current = latest
          setReport(latest)
        }
        throw err
      }
    }
    const next = saveChain.current.then(run, run)
    saveChain.current = next.catch(() => {})
    return next
  }
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [thumbs, setThumbs] = useState<Map<string, string>>(new Map())
  const [otherReports, setOtherReports] = useState<Report[]>([])
  const [movingId, setMovingId] = useState<string | null>(null)
  const [exporting, setExporting] = useState<'pdf' | 'csv' | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [reorderError, setReorderError] = useState<string | null>(null)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [tripStartDraft, setTripStartDraft] = useState('')
  const [tripEndDraft, setTripEndDraft] = useState('')
  const [mealAllowanceDraft, setMealAllowanceDraft] = useState('')
  // A trip date with a year outside what the app takes (see isEntryDate).
  const [tripDateError, setTripDateError] = useState<string | null>(null)
  const tripDateErrorId = useId()
  // As on an expense, a date saved by an earlier version keeps saving while it
  // is left alone, even with a year that could not be typed now; only a date
  // typed here is held to the range. Otherwise an old mistyped start stopped a
  // correction to the end from saving.
  const tripDateOk = (draft: string, stored: string | undefined) => !draft || isEntryDate(draft) || draft === stored
  const tripStartBad = !!tripDateError && !tripDateOk(tripStartDraft, report?.startDate)
  const tripEndBad = !!tripDateError && !tripDateOk(tripEndDraft, report?.endDate)
  const [profile, setProfile] = useState<Profile>(() => getProfile())
  const [exchangeRateDrafts, setExchangeRateDrafts] = useState<Record<string, string>>({})
  const dragIndex = useRef<number | null>(null)
  const thumbsRef = useRef<Map<string, string>>(new Map())
  const tripStartInput = useRef<HTMLInputElement>(null)
  const tripEndInput = useRef<HTMLInputElement>(null)
  // Fields in the drawer save when they lose focus. Closing it with Escape,
  // the backdrop or the close button used to remove the field without it
  // ever losing focus, so the edit was dropped. Blur it first.
  const closeMenu = () => {
    const active = document.activeElement
    if (active instanceof HTMLElement && menuRef.current?.contains(active)) active.blur()
    // Closing saves, and a trip date with a year that can't be used is not
    // saved. The message saying so closed with the menu, and reopening showed
    // the old date, so the change vanished without a word. Ask first; staying
    // leaves the menu open on the date.
    const startOk = tripDateOk(tripStartDraft, report?.startDate)
    if (!startOk || !tripDateOk(tripEndDraft, report?.endDate)) {
      const close = window.confirm(
        `${ENTRY_YEAR_MESSAGE} Close the menu and keep the trip dates already saved?`,
      )
      if (!close) {
        setTripDateError(ENTRY_YEAR_MESSAGE)
        ;(startOk ? tripEndInput : tripStartInput).current?.focus()
        return
      }
    }
    setMenuOpen(false)
  }
  const menuRef = useModal<HTMLElement>(menuOpen, () => closeMenu())
  // Kept on screen for the slide-out after menuOpen goes false; see usePresence.
  const menuShown = usePresence(menuOpen, DRAWER_EXIT_MS)
  // modal: false — the export menu is a two-item popover hanging off its own
  // button, not a surface that covers the app. It keeps Escape and the focus
  // move; trapping Tab inside it and freezing the page scroll behind it were
  // both wrong for something this size.
  const exportMenuRef = useModal<HTMLDivElement>(
    exportMenuOpen,
    () => setExportMenuOpen(false),
    { modal: false },
  )
  const exportMenuShown = usePresence(exportMenuOpen, POPOVER_EXIT_MS)

  const refresh = async () => {
    const r = await getReport(reportId)
    if (!r) {
      onBack()
      return
    }
    setReport(r)
    const list = await listExpenses(reportId)
    setExpenses(list)
    setOtherReports((await listReports()).filter((x) => x.id !== reportId))

    const next = new Map<string, string>()
    for (const e of list) {
      if (!e.imageId) continue
      const existing = thumbsRef.current.get(e.imageId)
      if (existing) {
        next.set(e.imageId, existing)
      } else {
        const img = await getImage(e.imageId)
        if (img) next.set(e.imageId, URL.createObjectURL(img.blob))
      }
    }
    // Revoke thumbnails no longer in use
    for (const [id, url] of thumbsRef.current) {
      if (!next.has(id)) URL.revokeObjectURL(url)
    }
    thumbsRef.current = next
    setThumbs(next)
  }

  useEffect(() => {
    void refresh()
    return () => {
      for (const url of thumbsRef.current.values()) URL.revokeObjectURL(url)
      thumbsRef.current = new Map()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportId])

  const totalDisplay = formatTotal(expenses)
  const personalTotal = formatPersonalTotal(expenses)

  // ---- FOREIGN -> USD conversion (manually-entered rates; see Report Menu) ----

  const foreignCurrencies = [
    ...new Set(expenses.map((e) => e.currency.trim().toUpperCase()).filter((c) => c && c !== 'USD')),
  ].sort()
  const usdConversion = usdTotal(expenses, report?.exchangeRates)

  // ---- Search ----

  const query = searchQuery.trim()
  const searching = searchOpen && query.length > 0
  const visibleIndices: number[] = []
  expenses.forEach((e, i) => {
    if (!searching || expenseMatches(e, query)) visibleIndices.push(i)
  })
  const lastVisibleIndex = visibleIndices[visibleIndices.length - 1]

  const toggleSearch = () => {
    if (searchOpen) setSearchQuery('')
    setSearchOpen((v) => !v)
  }

  // ---- Day grouping ----
  // "Day N" is the chronological rank of an expense's calendar date across
  // the whole report, so it stays correct regardless of manual reordering
  // or search filtering. A divider is shown above the first visible
  // expense of each date.

  const dayNumberByDate = dayNumbersByDate(expenses, report?.startDate)
  const dayDividerAt = new Set<number>()
  {
    let previousDate: string | null = null
    for (const i of visibleIndices) {
      const date = expenses[i].date
      if (date && dayNumberByDate.has(date) && date !== previousDate) dayDividerAt.add(i)
      if (date) previousDate = date
    }
  }

  // ---- Reordering ----

  const persistOrder = async (list: Expense[]) => {
    const renumbered = list.map((e, i) => ({ ...e, position: i }))
    const previous = expenses
    setExpenses(renumbered)
    try {
      await saveExpenses(renumbered)
      setReorderError(null)
    } catch {
      // The optimistic reorder above already changed what's on screen —
      // revert it so the displayed order matches what's actually persisted,
      // instead of looking successfully reordered when it silently wasn't.
      setExpenses(previous)
      setReorderError("Couldn't save the new order — please try again.")
    }
  }

  const moveBy = (index: number, delta: number) => {
    const target = index + delta
    if (target < 0 || target >= expenses.length) return
    const list = [...expenses]
    ;[list[index], list[target]] = [list[target], list[index]]
    // Since the list is sorted by date, moving an expense past the edge of
    // its day group means it's now part of the adjacent day — adopt that
    // day's date so the sort order and the date stay consistent.
    list[target] = { ...list[target], date: resolveDateAfterMove(list, target) }
    void persistOrder(list)
  }

  const handleDrop = (dropIndex: number) => {
    const from = dragIndex.current
    dragIndex.current = null
    if (from === null || from === dropIndex) return
    const list = [...expenses]
    const [moved] = list.splice(from, 1)
    list.splice(dropIndex, 0, moved)
    list[dropIndex] = { ...moved, date: resolveDateAfterMove(list, dropIndex) }
    void persistOrder(list)
  }

  // ---- Move to another report ----

  const moveToReport = async (expense: Expense, targetReportId: string) => {
    const position = await nextPosition(targetReportId)
    await saveExpense({ ...expense, reportId: targetReportId, position })
    setMovingId(null)
    await refresh()
  }

  const removeExpense = async (expense: Expense) => {
    if (!window.confirm(`Delete "${expense.title || 'this expense'}" and its receipt? This can't be undone.`)) return
    await deleteExpense(expense.id)
    await refresh()
  }

  const doExportPdf = async () => {
    if (!report || expenses.length === 0) return
    setExportMenuOpen(false)
    setExportError(null)
    setExporting('pdf')
    try {
      await exportReportPdf(report, expenses)
    } catch {
      // A swallowed export error looks identical to success; surface it so the
      // user doesn't walk away believing they have a PDF they don't.
      setExportError("Couldn't create the PDF — please try again.")
    } finally {
      setExporting(null)
    }
  }

  const doExportCsv = async () => {
    if (!report || expenses.length === 0) return
    setExportMenuOpen(false)
    setExportError(null)
    setExporting('csv')
    try {
      await exportReportCsv(report, expenses)
    } catch {
      setExportError("Couldn't create the CSV — please try again.")
    } finally {
      setExporting(null)
    }
  }

  const saveRename = async () => {
    if (!report) return
    const name = nameDraft.trim()
    setRenaming(false)
    await updateReport((latest) => (name && name !== latest.name ? { ...latest, name } : null))
  }

  const openMenu = () => {
    if (!report) return
    setTripStartDraft(report.startDate || todayIso())
    setTripEndDraft(report.endDate || todayIso())
    setMealAllowanceDraft(report.dailyMealAllowance ? String(report.dailyMealAllowance) : '')
    setTripDateError(null)
    // Re-read in case the saved project list was edited since this screen opened.
    setProfile(getProfile())
    const drafts: Record<string, string> = {}
    for (const currency of foreignCurrencies) {
      const rate = report.exchangeRates?.[currency]
      drafts[currency] = rate !== undefined ? String(rate) : ''
    }
    setExchangeRateDrafts(drafts)
    setMenuOpen(true)
  }

  const saveExchangeRate = async (currency: string, value: string) => {
    if (!report) return
    const rate = parseFloat(value)
    await updateReport((latest) => {
      const current = { ...latest.exchangeRates }
      if (Number.isFinite(rate) && rate > 0) {
        current[currency] = rate
      } else {
        // An empty/invalid entry clears the rate rather than storing 0/NaN —
        // that currency's total goes back to "missing" instead of $0.
        delete current[currency]
      }
      return { ...latest, exchangeRates: current }
    })
  }

  const saveProjectNumber = async (projectNumber: string) => {
    if (!report) return
    await updateReport((latest) => ({ ...latest, projectNumber }))
  }

  const saveTripSettings = async () => {
    if (!report) return
    const dailyMealAllowance = Math.max(0, parseFloat(mealAllowanceDraft)) || 0
    // A mistyped year is not saved, and the message stays until it is
    // corrected. The allowance beside it still saves.
    const datesOk = tripDateOk(tripStartDraft, report.startDate) && tripDateOk(tripEndDraft, report.endDate)
    setTripDateError(datesOk ? null : ENTRY_YEAR_MESSAGE)
    if (!datesOk) {
      await updateReport((latest) =>
        dailyMealAllowance !== (latest.dailyMealAllowance ?? 0) ? { ...latest, dailyMealAllowance } : null,
      )
      return
    }
    const startDate = tripStartDraft
    // The end is held to the start only when both have years that can be
    // typed. An old start of 20266 would otherwise drag a corrected end with
    // it, and an old end of 0026 would be moved without anyone touching it.
    const endDate =
      isEntryDate(startDate) && isEntryDate(tripEndDraft) && tripEndDraft < startDate ? startDate : tripEndDraft
    setTripEndDraft(endDate)
    await updateReport((latest) =>
      startDate !== latest.startDate ||
      endDate !== latest.endDate ||
      dailyMealAllowance !== (latest.dailyMealAllowance ?? 0)
        ? { ...latest, startDate, endDate, dailyMealAllowance }
        : null,
    )
  }

  if (!report) return <p className="muted center">Loading…</p>

  return (
    <>
      <header className="topbar">
        <HeaderPlanes />
        <button className="icon-btn" onClick={onBack} aria-label="Back">
          <Icon name="chevron-left" size={22} />
        </button>
        {renaming ? (
          <form
            className="rename-form"
            onSubmit={(e) => {
              e.preventDefault()
              void saveRename()
            }}
          >
            {/* Capped like every other free-text field that reaches a stored
                record, at the app's limit on typed text, which is kept below
                what a restore accepts. */}
            <input
              autoFocus
              aria-label="Report name"
              maxLength={MAX_STRING_LENGTH}
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={() => void saveRename()}
            />
          </form>
        ) : (
          <>
            {/* The heading stays a heading. Tapping it still starts a rename,
                since that gesture is what people already use, but the control
                a keyboard or screen reader gets is the button beside it — a
                heading with a click handler is reachable by neither. */}
            <h1
              className="report-title"
              onClick={() => {
                setNameDraft(report.name)
                setRenaming(true)
              }}
              title="Tap to rename"
            >
              {report.name}
            </h1>
            {/* Icon-only, like every other control in this bar. A text label
                here costs ~78px of fixed width, which at 320px crushed the
                title to nothing and pushed the menu button off-screen. */}
            <button
              className="icon-btn"
              aria-label={`Rename report "${report.name}"`}
              onClick={() => {
                setNameDraft(report.name)
                setRenaming(true)
              }}
            >
              <Icon name="edit" />
            </button>
          </>
        )}
        {expenses.length > 0 && (
          <button
            className="icon-btn"
            aria-label={searchOpen ? 'Close search' : 'Search expenses'}
            onClick={toggleSearch}
          >
            <Icon name={searchOpen ? 'close' : 'search'} size={20} />
          </button>
        )}
        <div className="export-menu-wrap">
          {/* The popover itself is an unnamed container, so what tells a
              screen reader it exists and whether it is showing is the trigger,
              not the box. */}
          <button
            className="btn primary small"
            aria-haspopup="true"
            aria-expanded={exportMenuOpen}
            onClick={() => setExportMenuOpen((v) => !v)}
            disabled={exporting !== null || expenses.length === 0}
          >
            {exporting === 'pdf' ? 'Exporting PDF…' : exporting === 'csv' ? 'Exporting CSV…' : 'Export'}
          </button>
          {exportMenuShown && (
            <>
              {exportMenuOpen && <div className="export-menu-backdrop" onClick={() => setExportMenuOpen(false)} />}
              <div
                className={`export-menu${exportMenuOpen ? '' : ' is-closing'}`}
                ref={exportMenuRef}
                inert={!exportMenuOpen || undefined}
              >
                <button className="btn ghost small" onClick={() => void doExportPdf()}>
                  Export as PDF
                </button>
                <button className="btn ghost small" onClick={() => void doExportCsv()}>
                  Export as CSV
                </button>
              </div>
            </>
          )}
        </div>
        <button className="icon-btn" aria-label="Menu" onClick={openMenu}>
          <Icon name="menu" size={20} />
        </button>
      </header>

      {menuShown && (
        <div className={`drawer-backdrop${menuOpen ? '' : ' is-closing'}`} onClick={closeMenu}>
          <aside
            ref={menuRef}
            className="drawer"
            inert={!menuOpen || undefined}
            role="dialog"
            aria-modal="true"
            aria-labelledby="report-menu-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="drawer-header">
              <h2 id="report-menu-title">Report Menu</h2>
              <button className="icon-btn" aria-label="Close menu" onClick={closeMenu}>
                <Icon name="close" />
              </button>
            </div>

            <div className="drawer-section">
              {foreignCurrencies.length > 0 && (
                <DrawerSection title="Total (USD)">
                  <p className="muted">
                    Manually-entered rates — 1 unit of foreign currency in US dollars. This app makes no
                    network calls, so there's no live rate to fetch automatically. Used for this total and
                    the PDF export's summary page.
                  </p>
                  <div className="usd-total-display">
                    <strong>{formatMoney(usdConversion.total, 'USD')}</strong>
                    {usdConversion.missingRates.length > 0 && (
                      <span className="usd-total-note">
                        excludes {usdConversion.missingRates.join(', ')} — no rate set
                      </span>
                    )}
                  </div>
                  <div className="field-grid">
                    {foreignCurrencies.map((currency) => (
                      <label className="field" key={currency}>
                        <span>1 {currency} =</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.0001"
                          min="0"
                          placeholder="e.g. 1.08"
                          value={exchangeRateDrafts[currency] ?? ''}
                          onChange={(e) =>
                            setExchangeRateDrafts((d) => ({ ...d, [currency]: e.target.value }))
                          }
                          onBlur={(e) => void saveExchangeRate(currency, e.target.value)}
                        />
                      </label>
                    ))}
                  </div>
                </DrawerSection>
              )}
              <DrawerSection title="Trip Dates">
                <p className="muted">
                  Sets Day 1 for this report's timeline and PDF export — expenses are grouped by the
                  number of days since the trip start.
                </p>
                <div className="field-grid">
                  <label className="field">
                    <span>Trip start</span>
                    <input
                      ref={tripStartInput}
                      type="date"
                      aria-invalid={tripStartBad || undefined}
                      aria-describedby={tripStartBad ? tripDateErrorId : undefined}
                      value={tripStartDraft}
                      onChange={(e) => {
                        setTripStartDraft(e.target.value)
                        // As on save: an end saved with a mistyped year by an
                        // earlier version is not moved along with the start.
                        const start = e.target.value
                        if (isEntryDate(start) && isEntryDate(tripEndDraft) && tripEndDraft < start) {
                          setTripEndDraft(start)
                        }
                      }}
                      onBlur={() => void saveTripSettings()}
                    />
                  </label>
                  <label className="field">
                    <span>Trip end</span>
                    <input
                      ref={tripEndInput}
                      type="date"
                      min={tripStartDraft}
                      aria-invalid={tripEndBad || undefined}
                      aria-describedby={tripEndBad ? tripDateErrorId : undefined}
                      value={tripEndDraft}
                      onChange={(e) => setTripEndDraft(e.target.value)}
                      onBlur={() => void saveTripSettings()}
                    />
                  </label>
                  <label className="field span-2">
                    <span>Daily meal allowance</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={mealAllowanceDraft}
                      onChange={(e) => setMealAllowanceDraft(e.target.value)}
                      onBlur={() => void saveTripSettings()}
                    />
                  </label>
                </div>
                {tripDateError && (
                  <div className="scan-banner warn" role="alert" id={tripDateErrorId}>
                    {tripDateError}
                  </div>
                )}
              </DrawerSection>

              <DrawerSection title="Project Number">
                <p className="muted">
                  {profile.projects.length > 0
                    ? "Which project this report is charged to — it's printed on the PDF summary page."
                    : 'Save project numbers in the home screen menu to charge reports to different projects.'}
                </p>
                {/* Also when the list is empty but this report still has a
                    number, so it can be changed or cleared. */}
                {(profile.projects.length > 0 || !!report.projectNumber) && (
                  <div className="field-grid">
                    <ProjectSelect
                      value={report.projectNumber ?? ''}
                      projects={
                        report.projectNumber && !profile.projects.includes(report.projectNumber)
                          ? [...profile.projects, report.projectNumber]
                          : profile.projects
                      }
                      defaultProject={profile.projectNumber}
                      onChange={(value) => void saveProjectNumber(value)}
                      label="Charge to"
                    />
                  </div>
                )}
              </DrawerSection>
            </div>
          </aside>
        </div>
      )}

      {searchOpen && (
        <div className="search-bar">
          <Icon name="search" size={16} />
          <input
            autoFocus
            type="text"
            inputMode="search"
            aria-label="Search expenses in this report"
            placeholder="Search title, merchant, or amount…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button className="icon-btn" aria-label="Clear search" onClick={() => setSearchQuery('')}>
              <Icon name="close" size={14} />
            </button>
          )}
        </div>
      )}

      <div className="report-summary-bar">
        <span>
          {searching
            ? `${visibleIndices.length} of ${expenses.length} match${expenses.length === 1 ? '' : 'es'}`
            : `${expenses.length} expense${expenses.length === 1 ? '' : 's'}`}
          {!searching && report.projectNumber ? ` · ${report.projectNumber}` : ''}
        </span>
        <strong>{totalDisplay}</strong>
      </div>

      {personalTotal && (
        <div className="report-payback-bar">
          <Icon name="warning" size={14} />
          <span>
            Employee pays credit card company: <strong>{personalTotal}</strong>
          </span>
        </div>
      )}

      {exportError && (
        <div className="report-export-error" role="alert">
          <Icon name="warning" size={14} />
          <span>{exportError}</span>
          <button className="icon-btn" aria-label="Dismiss" onClick={() => setExportError(null)}>
            <Icon name="close" size={14} />
          </button>
        </div>
      )}

      {reorderError && (
        <div className="report-export-error" role="alert">
          <Icon name="warning" size={14} />
          <span>{reorderError}</span>
          <button className="icon-btn" aria-label="Dismiss" onClick={() => setReorderError(null)}>
            <Icon name="close" size={14} />
          </button>
        </div>
      )}

      <main className="content">
        {expenses.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Icon name="camera" size={52} />
            </div>
            <h2>No expenses yet</h2>
            <p className="muted">Scan your first receipt to get started.</p>
          </div>
        ) : searching && visibleIndices.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Icon name="search" size={52} />
            </div>
            <h2>No matches</h2>
            <p className="muted">Try a different title, merchant, or amount.</p>
          </div>
        ) : (
          <ol className="timeline">
            {expenses.map((expense, index) => {
              if (searching && !expenseMatches(expense, query)) return null
              const dayNumber = dayDividerAt.has(index) ? dayNumberByDate.get(expense.date) : undefined
              const dayBg = dayNumber !== undefined ? bannerColor(dayNumber, currentSeason()) : null
              const foodBalance = report.dailyMealAllowance
                ? foodBalanceForDate(expenses, expense.date, report.dailyMealAllowance)
                : null
              return (
              <Fragment key={expense.id}>
              {dayNumber !== undefined && dayBg && (
                <li
                  className="day-divider"
                  style={{ backgroundColor: rgbToCss(dayBg), color: rgbToCss(contrastText(dayBg)) }}
                >
                  <div className="day-divider-top">
                    <span className="day-divider-label">{dayLabel(dayNumber)}</span>
                    <span className="day-divider-date">{formatDate(expense.date)}</span>
                  </div>
                  {foodBalance && (
                    <div className="day-divider-food">
                      {foodBalance.over && <Icon name="warning" size={12} />}
                      {formatFoodBalance(foodBalance)}
                    </div>
                  )}
                </li>
              )}
              <li
                className="timeline-item"
                draggable={!searching}
                onDragStart={() => {
                  dragIndex.current = index
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => handleDrop(index)}
              >
                <div className="timeline-marker">
                  <span className="timeline-dot" />
                  {index !== lastVisibleIndex && <span className="timeline-line" />}
                </div>

                <div className="expense-card">
                  {/* The title is a real button, so opening an expense no
                      longer needs a pointer. The button sits inside the <h3>
                      rather than around the whole row: a heading nested in a
                      button is not exposed as a heading, and wrapping the row
                      cost this screen every expense heading it had. Its
                      ::after is stretched across .expense-card-body (see
                      styles.css), so the tap target is still the whole row.
                      The row's other controls are in .expense-actions below,
                      outside the button — one may not contain another. */}
                  <div className="expense-card-body">
                    {expense.imageId && thumbs.get(expense.imageId) ? (
                      <img className="expense-thumb" src={thumbs.get(expense.imageId)} alt="" />
                    ) : (
                      <div className="expense-thumb placeholder">
                        <Icon name="receipt" size={24} />
                      </div>
                    )}
                    <div className="expense-info">
                      <h3>
                        <button
                          type="button"
                          className="expense-open"
                          onClick={() => onEditExpense(expense.id)}
                        >
                          <span className="expense-open-label">
                            {expense.title || expense.merchant || 'Untitled expense'}
                          </span>
                        </button>
                      </h3>
                      <p className="muted">
                        {expense.date || 'No date'} · {expense.category}
                      </p>
                    </div>
                    <span className="expense-amount">
                      {formatMoney(expense.amount, expense.currency)}
                    </span>
                  </div>

                  <div className="expense-actions">
                    {!searching && (
                      <>
                        <button className="icon-btn" onClick={() => moveBy(index, -1)} disabled={index === 0} aria-label="Move up">
                          <Icon name="chevron-up" size={18} />
                        </button>
                        <button
                          className="icon-btn"
                          onClick={() => moveBy(index, 1)}
                          disabled={index === expenses.length - 1}
                          aria-label="Move down"
                        >
                          <Icon name="chevron-down" size={18} />
                        </button>
                      </>
                    )}
                    {otherReports.length > 0 && (
                      <button
                        className="icon-btn"
                        onClick={() => setMovingId(movingId === expense.id ? null : expense.id)}
                        aria-label="Move to another report"
                      >
                        <Icon name="swap" size={16} />
                      </button>
                    )}
                    <button className="icon-btn danger" onClick={() => void removeExpense(expense)} aria-label="Delete">
                      <Icon name="trash" size={17} />
                    </button>
                  </div>

                  {movingId === expense.id && (
                    <div className="move-picker">
                      <span className="muted">Move to:</span>
                      {otherReports.map((r) => (
                        <button key={r.id} className="btn ghost small" onClick={() => void moveToReport(expense, r.id)}>
                          {r.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </li>
              </Fragment>
              )
            })}
          </ol>
        )}

        <button className="fab" onClick={onAddExpense}>
          <Icon name="plus" size={20} />
          Add Expense
        </button>
      </main>
    </>
  )
}
