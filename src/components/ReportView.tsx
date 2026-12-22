import { Fragment, useEffect, useId, useRef, useState } from 'react'
import type { Report, Expense } from '../types'
import {
  cardCharge,
  CURRENCY_CODE_MESSAGE,
  currencyOf,
  ENTRY_YEAR_MESSAGE,
  formatMoney,
  formatTotal,
  formatDate,
  formatShortDate,
  formatTime,
  formatTripRange,
  isoDateOf,
  dayLabel,
  dayNumbersByDate,
  isCurrencyCode,
  isEntryDate,
  tripRange,
  usdTotal,
} from '../types'
import { getReport, updateReport as updateStoredReport, listExpenses, deleteReport, getImage, snapshotReport, restoreSnapshot } from '../db'
import { exportReportPdf } from '../pdf'
import { exportReportCsv } from '../csv'
import { expenseMatches } from '../search'
import { foodUsedShare, formatFoodBalance, formatFoodShort, formatPersonalTotal, reportFoodBalance } from '../mealAllowance'
import { getProfile, type Profile } from '../profile'
import { MAX_STRING_LENGTH } from '../backup'
import { expenseIssues, ISSUE_LABEL, reportIssueLines } from '../readiness'
import { useModal } from '../hooks/useModal'
import { usePresence, DRAWER_EXIT_MS, POPOVER_EXIT_MS } from '../hooks/usePresence'
import Icon from './icons'
import DrawerSection from './DrawerSection'
import ProjectSelect from './ProjectSelect'
import { HeaderPlanes } from './decorative'
import { contrastText, dayColor, rgbToCss } from '../colors'

interface Props {
  reportId: string
  onBack: () => void
  onAddExpense: () => void
  /** Choose many photos or files for this report. */
  onAddMany?: () => void
  onEditExpense: (expenseId: string) => void
  /** The report was deleted; `undo` puts it back. */
  onDeleted: (message: string, undo: () => Promise<void>) => void
}

export default function ReportView({ reportId, onBack, onAddExpense, onAddMany, onEditExpense, onDeleted }: Props) {
  const [report, setReport] = useState<Report | null>(null)
  // Each save replaces the whole record, so two saves started from the same
  // render (a rate and the meal allowance, both committed as the drawer
  // closes) used to have the second write put the first one's field back, and
  // a save here undid whatever another tab had changed. Saves run one after
  // another, each applied to the report as it is stored at that moment.
  const saveChain = useRef<Promise<void>>(Promise.resolve())
  const updateReport = (change: (latest: Report) => Report | null): Promise<void> => {
    const run = async () => {
      // Shown only once it is stored, so a failed save leaves the screen as
      // it was and the same edit can be tried again.
      const stored = await updateStoredReport(reportId, change)
      if (stored) setReport(stored)
      // Deleted in another tab: there is nothing left to show.
      else onBack()
    }
    const next = saveChain.current.then(run, run)
    saveChain.current = next.catch(() => {})
    return next
  }
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [thumbs, setThumbs] = useState<Map<string, string>>(new Map())
  const [exporting, setExporting] = useState<'pdf' | 'csv' | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [tripStartDraft, setTripStartDraft] = useState('')
  const [tripEndDraft, setTripEndDraft] = useState('')
  const [mealAllowanceDraft, setMealAllowanceDraft] = useState('')
  const [allowanceCurrencyDraft, setAllowanceCurrencyDraft] = useState('')
  // A trip date with a year outside what the app takes (see isEntryDate).
  const [tripDateError, setTripDateError] = useState<string | null>(null)
  const tripDateErrorId = useId()
  const [allowanceCurrencyBad, setAllowanceCurrencyBad] = useState(false)
  const allowanceCurrencyErrorId = useId()
  // As on an expense, a date saved by an earlier version keeps saving while it
  // is left alone, even with a year that could not be typed now; only a date
  // typed here is held to the range. Otherwise an old mistyped start stopped a
  // correction to the end from saving.
  const tripDateOk = (draft: string, stored: string | undefined) => !draft || isEntryDate(draft) || draft === stored
  const tripStartBad = !!tripDateError && !tripDateOk(tripStartDraft, report?.startDate)
  const tripEndBad = !!tripDateError && !tripDateOk(tripEndDraft, report?.endDate)
  const [profile, setProfile] = useState<Profile>(() => getProfile())
  const [exchangeRateDrafts, setExchangeRateDrafts] = useState<Record<string, string>>({})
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
  // modal: false — the export menu is a small popover hanging off its own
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
    ...new Set(expenses.map((e) => currencyOf(e.currency)).filter((c) => c !== 'USD')),
  ].sort()
  // The allowance's own currency needs a rate too: a meal in another currency
  // is converted to it through US dollars.
  const allowanceCurrency = report?.dailyMealAllowance ? (report.mealAllowanceCurrency ?? 'USD') : 'USD'
  const rateCurrencies =
    allowanceCurrency === 'USD' ? foreignCurrencies : [...new Set([...foreignCurrencies, allowanceCurrency])].sort()
  const usdConversion = usdTotal(expenses, report?.exchangeRates)

  // ---- Search ----

  const query = searchQuery.trim()
  const searching = searchOpen && query.length > 0
  const visible = searching ? expenses.filter((e) => expenseMatches(e, query)) : expenses

  const toggleSearch = () => {
    if (searchOpen) setSearchQuery('')
    setSearchOpen((v) => !v)
  }

  // ---- Day grouping ----
  // "Day N" is the calendar offset of an expense's date from the trip start
  // (or its rank among the report's dates), so it stays the same under
  // search. The list is in date and time order (listExpenses), so each date
  // is one run; a banner opens each run, and one "No date" banner opens the
  // undated expenses at the end.
  const dayNumberByDate = dayNumbersByDate(expenses, report?.startDate)
  const lastVisibleIndex = visible.length - 1

  const doExport = async (kind: 'pdf' | 'csv') => {
    if (!report || expenses.length === 0) return
    setExportMenuOpen(false)
    setExportError(null)
    setExporting(kind)
    try {
      const handedOver = await (kind === 'pdf' ? exportReportPdf(report, expenses) : exportReportCsv(report, expenses))
      // Recorded only when the browser took the file, so "Exported" on the
      // home screen means there is a file somewhere, not that one was built.
      if (handedOver) await updateReport((latest) => ({ ...latest, exportedAt: Date.now() }))
    } catch {
      // A swallowed export error looks identical to success; surface it so the
      // user doesn't walk away believing they have a file they don't.
      setExportError(`Couldn't create the ${kind.toUpperCase()} — please try again.`)
    } finally {
      setExporting(null)
    }
  }

  // Set once the rename is saved or cancelled: taking the focused field off
  // the page can fire its blur, which would save again.
  const renameEnded = useRef(false)
  const startRename = () => {
    if (!report) return
    renameEnded.current = false
    setNameDraft(report.name)
    setRenaming(true)
  }

  const saveRename = async () => {
    if (!report || renameEnded.current) return
    renameEnded.current = true
    const name = nameDraft.trim()
    setRenaming(false)
    await updateReport((latest) => (name && name !== latest.name ? { ...latest, name } : null))
  }

  const cancelRename = () => {
    renameEnded.current = true
    setRenaming(false)
  }

  const openMenu = async () => {
    // Read again: the fields save as a set when the menu closes, so filled from
    // what this screen last read they put back whatever another tab changed.
    const report = await getReport(reportId)
    if (!report) {
      onBack()
      return
    }
    setReport(report)
    // A report may have no trip dates (they are optional since 1.25.0, and
    // the card then shows its receipts' dates), so a blank stays blank
    // rather than turning into today the moment the menu is closed.
    setTripStartDraft(report.startDate ?? '')
    setTripEndDraft(report.endDate ?? '')
    setMealAllowanceDraft(report.dailyMealAllowance ? String(report.dailyMealAllowance) : '')
    // Blank for an allowance saved before 1.31.0, which has no currency and
    // keeps its reading until one is typed. A first allowance starts in USD.
    setAllowanceCurrencyDraft(report.mealAllowanceCurrency ?? (report.dailyMealAllowance ? '' : 'USD'))
    setTripDateError(null)
    setAllowanceCurrencyBad(false)
    // Re-read in case the saved project list was edited since this screen opened.
    setProfile(getProfile())
    const drafts: Record<string, string> = {}
    for (const currency of rateCurrencies) {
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

  const setFiled = async (filed: boolean) => {
    await updateReport((latest) => {
      if (filed) return { ...latest, filedAt: Date.now() }
      const { filedAt: _filed, ...rest } = latest
      return rest
    })
  }

  // A second tap took a second snapshot, after the delete had started, and its
  // Undo replaced the first one's: it put back the report without its photos,
  // or nothing at all.
  const deletingRef = useRef(false)
  const removeReport = async () => {
    if (!report || deletingRef.current) return
    deletingRef.current = true
    // Kept in memory until the toast's Undo has gone: a question before the
    // delete is answered by habit, an Undo after it by someone who can see
    // what went.
    try {
      const snapshot = await snapshotReport(report.id)
      await deleteReport(report.id)
      setMenuOpen(false)
      onDeleted(`Deleted "${report.name}"`, () => restoreSnapshot(snapshot))
    } catch (err) {
      deletingRef.current = false
      throw err
    }
  }

  const saveTripSettings = async () => {
    if (!report) return
    const dailyMealAllowance = Math.max(0, parseFloat(mealAllowanceDraft)) || 0
    // Saved only as a code, or left as it was. No allowance, no currency to set.
    const typedCurrency = allowanceCurrencyDraft.trim().toUpperCase()
    const mealAllowanceCurrency = dailyMealAllowance && isCurrencyCode(typedCurrency) ? typedCurrency : undefined
    setAllowanceCurrencyBad(!!typedCurrency && !isCurrencyCode(typedCurrency))
    const withAllowance = (latest: Report): Report => ({
      ...latest,
      dailyMealAllowance,
      ...(mealAllowanceCurrency ? { mealAllowanceCurrency } : {}),
    })
    const allowanceChanged = (latest: Report) =>
      dailyMealAllowance !== (latest.dailyMealAllowance ?? 0) ||
      (mealAllowanceCurrency !== undefined && mealAllowanceCurrency !== latest.mealAllowanceCurrency)
    // A mistyped year is not saved, and the message stays until it is
    // corrected. The allowance beside it still saves.
    const datesOk = tripDateOk(tripStartDraft, report.startDate) && tripDateOk(tripEndDraft, report.endDate)
    setTripDateError(datesOk ? null : ENTRY_YEAR_MESSAGE)
    if (!datesOk) {
      await updateReport((latest) => (allowanceChanged(latest) ? withAllowance(latest) : null))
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
      startDate !== (latest.startDate ?? '') ||
      endDate !== (latest.endDate ?? '') ||
      allowanceChanged(latest)
        ? { ...withAllowance(latest), startDate, endDate }
        : null,
    )
  }

  if (!report) return <p className="muted center">Loading…</p>

  const range = tripRange(report, expenses)
  const issueLines = reportIssueLines(report, expenses)
  const details = [
    formatTripRange(range.start, range.end),
    // An allowance from before 1.31.0 has no currency (see mealAllowance.ts),
    // so it is shown as the plain number that was typed.
    report.dailyMealAllowance
      ? `Meals ${
          report.mealAllowanceCurrency
            ? formatMoney(report.dailyMealAllowance, report.mealAllowanceCurrency)
            : report.dailyMealAllowance.toLocaleString()
        }/day`
      : '',
    report.projectNumber ?? '',
  ].filter(Boolean)
  const status = report.filedAt
    ? `Filed ${formatShortDate(isoDateOf(report.filedAt))}`
    : report.exportedAt
      ? `Exported ${formatShortDate(isoDateOf(report.exportedAt))}`
      : ''

  return (
    <>
      <header className="topbar">
        <HeaderPlanes />
        <button className="icon-btn" onClick={onBack} aria-label="Back to reports">
          <Icon name="chevron-left" size={22} />
        </button>
        {/* The report's name is the page heading below the bar, where it has
            the width to be read in full. In the bar it was cut to
            "Memphi…" on a 390px phone, and at 320px the bar wrapped. */}
        <span className="topbar-spacer" />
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
                {issueLines.length > 0 ? (
                  <div className="export-check">
                    <p className="export-check-title">
                      <Icon name="warning" size={14} /> Before you export
                    </p>
                    <ul>
                      {issueLines.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="export-check ok">Every expense has a date, an amount and a receipt.</p>
                )}
                <button className="btn ghost small" onClick={() => void doExport('pdf')}>
                  Export as PDF
                </button>
                <button className="btn ghost small" onClick={() => void doExport('csv')}>
                  Export as CSV
                </button>
              </div>
            </>
          )}
        </div>
        <button className="icon-btn" aria-label="Report menu" onClick={openMenu}>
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
              {rateCurrencies.length > 0 && (
                <DrawerSection title="Exchange rates">
                  <p className="muted">
                    1 unit of each currency in US dollars. This app makes no network calls, so there's no
                    live rate to look up. Used for the US dollar amounts here and in the PDF and CSV, except on
                    an expense where you entered what your card was charged.
                  </p>
                  <div className="usd-total-display">
                    <strong>{formatMoney(usdConversion.total, 'USD')}</strong>
                    {usdConversion.missingRates.length > 0 && (
                      <span className="usd-total-note">
                        excludes {usdConversion.leftOut.join(', ')} — no rate set
                      </span>
                    )}
                  </div>
                  <div className="field-grid">
                    {rateCurrencies.map((currency) => (
                      <label className="field" key={currency}>
                        <span>1 {currency} =</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.0001"
                          min="0"
                          placeholder="e.g. 1.08"
                          value={exchangeRateDrafts[currency] ?? ''}
                          onChange={(e) => {
                            // Read now: React may run the function below after
                            // it has put the field's old value back.
                            const { value } = e.target
                            setExchangeRateDrafts((d) => ({ ...d, [currency]: value }))
                          }}
                          onBlur={(e) => void saveExchangeRate(currency, e.target.value)}
                        />
                      </label>
                    ))}
                  </div>
                </DrawerSection>
              )}
              <DrawerSection title="Trip Dates">
                <p className="muted">
                  Sets Day 1 for this report's timeline and PDF. Left blank, the report uses the dates on
                  its receipts.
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
                      min={tripStartDraft || undefined}
                      aria-invalid={tripEndBad || undefined}
                      aria-describedby={tripEndBad ? tripDateErrorId : undefined}
                      value={tripEndDraft}
                      onChange={(e) => setTripEndDraft(e.target.value)}
                      onBlur={() => void saveTripSettings()}
                    />
                  </label>
                  <label className="field">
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
                  <label className="field">
                    <span>Allowance currency</span>
                    <input
                      maxLength={3}
                      autoCapitalize="characters"
                      autoCorrect="off"
                      placeholder="Not set"
                      aria-invalid={allowanceCurrencyBad || undefined}
                      aria-describedby={allowanceCurrencyBad ? allowanceCurrencyErrorId : undefined}
                      value={allowanceCurrencyDraft}
                      onChange={(e) => setAllowanceCurrencyDraft(e.target.value.toUpperCase())}
                      onBlur={() => void saveTripSettings()}
                    />
                  </label>
                </div>
                {allowanceCurrencyBad && (
                  <div className="scan-banner warn" role="alert" id={allowanceCurrencyErrorId}>
                    {CURRENCY_CODE_MESSAGE}
                  </div>
                )}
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

              <DrawerSection title="Status">
                <p className="muted">
                  {report.exportedAt
                    ? `Last exported ${new Date(report.exportedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.`
                    : 'Not exported yet.'}{' '}
                  Mark the report filed once it's in your expense system. Filed reports move to the bottom
                  of the home screen.
                </p>
                <label className="toggle-row">
                  <input type="checkbox" checked={!!report.filedAt} onChange={(e) => void setFiled(e.target.checked)} />
                  <span>Filed</span>
                </label>
              </DrawerSection>

              <DrawerSection title="Delete">
                <p className="muted">
                  Removes this report with all its expenses and receipts. You can undo it for a few
                  seconds afterwards; after that it's gone unless you have a backup.
                </p>
                <button type="button" className="btn ghost small danger-btn" onClick={() => void removeReport()}>
                  <Icon name="trash" size={16} /> Delete report
                </button>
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

      <section className="report-heading">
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
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !e.nativeEvent.isComposing) cancelRename()
              }}
            />
          </form>
        ) : (
          // The heading holds a real button, so renaming needs no pointer; the
          // button inside a heading keeps the heading a heading.
          <h1 className="report-title">
            <button type="button" className="report-title-btn" onClick={startRename}>
              {report.name}
              <span className="report-title-edit" aria-hidden="true">
                <Icon name="edit" size={16} />
              </span>
              <span className="sr-only"> (rename)</span>
            </button>
          </h1>
        )}
        {(details.length > 0 || status) && (
          <button type="button" className="report-details" onClick={openMenu}>
            {details.join(' · ')}
            {status && <span className={`status-chip${report.filedAt ? ' filed' : ''}`}>{status}</span>}
          </button>
        )}
      </section>

      <div className="report-summary-bar">
        <span>
          {searching
            ? `${visible.length} of ${expenses.length} match${expenses.length === 1 ? '' : 'es'}`
            : `${expenses.length} expense${expenses.length === 1 ? '' : 's'}`}
        </span>
        <span className="report-summary-totals">
          <strong>{totalDisplay}</strong>
          {/* The figure the PDF prints for a report in more than one
              currency. It was only inside the menu, so a report in pounds and
              dollars showed "£14.20 + $0.00" here and nothing in dollars. */}
          {foreignCurrencies.length > 0 && (
            <button type="button" className="usd-line" onClick={openMenu}>
              {usdConversion.missingRates.length > 0
                ? `USD total needs a rate for ${usdConversion.missingRates.join(', ')}`
                : `${formatMoney(usdConversion.total, 'USD')} in USD`}
            </button>
          )}
        </span>
      </div>

      {personalTotal && (
        <div className="report-payback-bar">
          <span>
            Personal charges to repay: <strong>{personalTotal}</strong>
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

      <main className="content">
        {expenses.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Icon name="camera" size={52} />
            </div>
            <h2>No expenses yet</h2>
            <p className="muted">Scan your first receipt, or tap Add many to choose photos you already have.</p>
          </div>
        ) : searching && visible.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Icon name="search" size={52} />
            </div>
            <h2>No matches</h2>
            <p className="muted">Try a different title, merchant, or amount.</p>
          </div>
        ) : (
          <ol className="timeline">
            {visible.map((expense, index) => {
              const previous = visible[index - 1]
              const opensDay = !!expense.date && expense.date !== previous?.date
              const opensUndated = !expense.date && (index === 0 || !!previous?.date)
              const dayNumber = opensDay ? dayNumberByDate.get(expense.date) : undefined
              const foodBalance =
                opensDay ? reportFoodBalance(report, expenses, expense.date) : null
              const issues = expenseIssues(expense, report)
              const time = formatTime(expense.time)
              const charged = cardCharge(expense)
              return (
                <Fragment key={expense.id}>
                  {dayNumber !== undefined && (
                    <li
                      className="day-divider"
                      style={{
                        background: rgbToCss(dayColor(dayNumber)),
                        color: rgbToCss(contrastText(dayColor(dayNumber))),
                      }}
                    >
                      <div className="day-divider-top">
                        <span className="day-divider-label">{dayLabel(dayNumber)}</span>
                        <span className="day-divider-date">{formatDate(expense.date)}</span>
                      </div>
                      {foodBalance && (
                        <>
                          <span className={`food-left${foodBalance.over ? ' over' : ''}`} title={formatFoodBalance(foodBalance)}>
                            <Icon name={foodBalance.over ? 'warning' : 'meal'} size={13} />
                            <span aria-hidden="true">{formatFoodShort(foodBalance)}</span>
                            <span className="sr-only">{formatFoodBalance(foodBalance)}</span>
                          </span>
                          {/* Along the bottom edge of the header: how much of the allowance is gone. */}
                          <span
                            className="food-used"
                            aria-hidden="true"
                            style={{ width: `${foodUsedShare(foodBalance) * 100}%` }}
                          />
                        </>
                      )}
                    </li>
                  )}
                  {opensUndated && (
                    <li className="day-divider undated">
                      <div className="day-divider-top">
                        <span className="day-divider-label">No date</span>
                        <span className="day-divider-date">Add a date so it lands on the right day</span>
                      </div>
                    </li>
                  )}
                  <li className="timeline-item">
                    <div className="timeline-marker">
                      <span className="timeline-dot" />
                      {index !== lastVisibleIndex && <span className="timeline-line" />}
                    </div>

                    <div className="expense-card">
                      {/* The title is a real button, so opening an expense
                          needs no pointer. Its ::after is stretched across
                          the card (see styles.css), so the tap target is the
                          whole card. Moving and deleting live in the editor,
                          which the card opens: the row of arrows that used
                          to sit under every card took 40% of its height and
                          was easy to hit by accident. */}
                      <div className="expense-card-body">
                        {expense.imageId && thumbs.get(expense.imageId) ? (
                          <img className="expense-thumb" src={thumbs.get(expense.imageId)} alt="" />
                        ) : (
                          <div className="expense-thumb placeholder">
                            <Icon name="receipt" size={22} />
                          </div>
                        )}
                        <div className="expense-info">
                          <h3>
                            <button type="button" className="expense-open" onClick={() => onEditExpense(expense.id)}>
                              <span className="expense-open-label">
                                {expense.title || expense.merchant || 'Untitled expense'}
                              </span>
                            </button>
                          </h3>
                          <p className="muted">{[time, expense.category].filter(Boolean).join(' · ')}</p>
                          {issues.length > 0 && (
                            <p className="expense-flags">
                              {issues.map((issue) => (
                                <span key={issue} className="flag">
                                  {ISSUE_LABEL[issue]}
                                </span>
                              ))}
                            </p>
                          )}
                        </div>
                        <span className="expense-amount">
                          {formatMoney(expense.amount, expense.currency)}
                          {charged !== null && (
                            <span className="expense-charged">{formatMoney(charged, 'USD')} charged</span>
                          )}
                        </span>
                      </div>
                    </div>
                  </li>
                </Fragment>
              )
            })}
          </ol>
        )}

        <div className="fab-pair">
          <button className="fab" onClick={onAddExpense}>
            <Icon name="plus" size={20} />
            Add Expense
          </button>
          <button className="fab second" onClick={() => onAddMany?.()}>
            <Icon name="image" size={20} />
            Add many
          </button>
        </div>
      </main>
    </>
  )
}

