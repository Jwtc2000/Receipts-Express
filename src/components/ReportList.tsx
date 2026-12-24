import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { Expense, Report } from '../types'
import {
  CURRENCY_CODE_MESSAGE,
  ENTRY_YEAR_MESSAGE,
  compareIsoDates,
  daysBetween,
  formatMoney,
  formatShortDate,
  formatTime,
  formatTotal,
  formatTripRange,
  isCurrencyCode,
  isEntryDate,
  isoDateOf,
  newId,
  todayIso,
  tripRange,
} from '../types'
import {
  isPrivateWindowError,
  listHiddenExpenses,
  listReports,
  listExpenses,
  recoverHiddenExpenses,
  saveReport,
  getReport,
} from '../db'
import { makeRecoveredReport } from '../filing'
import { salvageBackup } from '../salvage'
import {
  BACKED_UP_EVENT,
  backupResult,
  exportBackup,
  validateBackup,
  commitBackup,
  lastBackupAt,
  backupIsStale,
  dismissBackupWarning,
  addedSinceBackup,
  backupNudgeDue,
  MAX_STRING_LENGTH,
  BackupTooLargeError,
  type BackupPlan,
} from '../backup'
import { addProject, getProfile, removeProject, saveProfile, type Profile } from '../profile'
import { expenseMatches } from '../search'
import { dropDraft, listDrafts, type KeptDraft } from '../draftStore'
import { feedbackHref } from '../feedback'
import { inWebKitTab, shouldInstallFirst } from '../welcome'
import { useModal } from '../hooks/useModal'
import { usePresence, DRAWER_EXIT_MS } from '../hooks/usePresence'
import Icon from './icons'
import DrawerSection from './DrawerSection'
import ProjectSelect from './ProjectSelect'
import RestoreSheet, { notRecovered } from './RestoreSheet'
import { ArrowDivider, HeaderPlanes, SeasonGreeting } from './decorative'
import { LogoTitle } from './LogoTitle'
import { applySeason, decorationsOn, setDecorations } from '../season'

interface ReportSummary {
  report: Report
  count: number
  totalDisplay: string
  /** The trip's first and last day: its dates, or its receipts'. */
  start: string
  end: string
}

interface Props {
  /** Changes when an Undo puts records back, so the list is read again. */
  dataVersion?: number
  onOpenReport: (id: string) => void
  onEditExpense: (reportId: string, expenseId: string) => void
  /** Open the camera for a receipt that files itself by date. */
  onScan?: () => void
  /** Choose many photos or files, each filed by its date. */
  onAddMany?: () => void
  /** Open the editor on a receipt that wasn't saved. */
  onContinueDraft?: (id: string, reportId?: string) => void
}

/** Newest trip first; a report with no dates at all by when it was made. */
function byTrip(a: ReportSummary, b: ReportSummary): number {
  if (a.start && b.start) return compareIsoDates(b.start, a.start) || b.report.createdAt - a.report.createdAt
  if (a.start || b.start) return a.start ? 1 : -1
  return b.report.createdAt - a.report.createdAt
}

/** What a card says about where the report stands, if anything. */
function reportStatus({ report, count, end }: ReportSummary): { text: string; tone: 'filed' | 'done' | 'due' } | null {
  if (report.filedAt) return { text: `Filed ${formatShortDate(isoDateOf(report.filedAt))}`, tone: 'filed' }
  if (report.exportedAt) return { text: `Exported ${formatShortDate(isoDateOf(report.exportedAt))}`, tone: 'done' }
  if (count > 0 && end && isEntryDate(end)) {
    const ago = daysBetween(end, todayIso())
    if (ago >= 1) return { text: `Not exported · ended ${ago === 1 ? 'yesterday' : `${ago} days ago`}`, tone: 'due' }
  }
  return null
}

/** The meal allowance of the newest report that had one, and its currency, to start a new report with. */
function lastAllowance(summaries: ReportSummary[]): { amount: string; currency: string } {
  const latest = [...summaries]
    .filter((s) => (s.report.dailyMealAllowance ?? 0) > 0)
    .sort((a, b) => b.report.createdAt - a.report.createdAt)[0]
  return {
    amount: latest ? String(latest.report.dailyMealAllowance) : '',
    currency: latest?.report.mealAllowanceCurrency || 'USD',
  }
}

/** What bringing hidden expenses back did, naming the ones whose photo is gone. */
export function recoveredNote(moved: Expense[], photoLost: Expense[], reportName: string): { text: string; ok: boolean } {
  const n = moved.length
  const back = `Brought back ${n} expense${n === 1 ? '' : 's'}, in a new report called "${reportName}".`
  if (photoLost.length === 0) return { text: back, ok: true }
  const names = photoLost.slice(0, 3).map((e) => e.title || e.merchant || 'Untitled expense')
  const more = photoLost.length - names.length
  return {
    text:
      `${back} ${n === 1 ? 'It has' : `${photoLost.length} of them ${photoLost.length === 1 ? 'has' : 'have'}`} lost a receipt photo that is no longer on ` +
      `this device: ${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}. Photograph ${photoLost.length === 1 ? 'that receipt' : 'those receipts'} again if you can.`,
    ok: false,
  }
}

export default function ReportList({ dataVersion, onOpenReport, onEditExpense, onScan, onAddMany, onContinueDraft }: Props) {
  const [summaries, setSummaries] = useState<ReportSummary[] | null>(null)
  const [allExpenses, setAllExpenses] = useState<Expense[]>([])
  const [reportNames, setReportNames] = useState<Map<string, string>>(new Map())
  // A new receipt that wasn't saved before the app closed (see draftStore.ts).
  const [unsaved, setUnsaved] = useState<KeptDraft | null>(null)
  const findUnsaved = async () => setUnsaved((await listDrafts())[0] ?? null)
  useEffect(() => void findUnsaved(), [])
  const continueUnsaved = async (draft: KeptDraft) => {
    // Its report may have been deleted since; then it is filed by its date.
    const report = draft.reportId ? await getReport(draft.reportId) : undefined
    onContinueDraft?.(draft.id, report?.id)
  }
  const discardUnsaved = async (draft: KeptDraft) => {
    if (!window.confirm('Discard this receipt? Its details and photo will be lost.')) return
    await dropDraft(draft.id)
    await findUnsaved()
  }
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  // Blank by default: a report made after the trip would otherwise start as
  // today, and Day 1 would be wrong. Left blank, the report goes by the dates
  // on its receipts (see tripRange).
  const [newStartDate, setNewStartDate] = useState('')
  const [newEndDate, setNewEndDate] = useState('')
  const [newMealAllowance, setNewMealAllowance] = useState('')
  const [newAllowanceCurrency, setNewAllowanceCurrency] = useState('USD')
  // A trip date with a year outside what the app takes (see isEntryDate).
  const [newDateError, setNewDateError] = useState<string | null>(null)
  const newDateErrorId = useId()
  const newStartDateBad = !!newDateError && !!newStartDate && !isEntryDate(newStartDate)
  const newEndDateBad = !!newDateError && !!newEndDate && !isEntryDate(newEndDate)
  const [backupBusy, setBackupBusy] = useState(false)
  const [backupNote, setBackupNote] = useState<{ text: string; ok: boolean } | null>(null)
  const [backupTick, setBackupTick] = useState(0)
  // The weekly ask for a backup. Once up it stays for this visit, so that the
  // result of the backup shows where the button was.
  const [nudging, setNudging] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [profile, setProfile] = useState<Profile>(() => getProfile())
  const [newProject, setNewProject] = useState('')
  const [decorations, setDecorationsShown] = useState(decorationsOn)
  const [newReportProject, setNewReportProject] = useState('')
  // Expenses stored without a report, and what came of bringing them back.
  const [hiddenCount, setHiddenCount] = useState(0)
  const [recovering, setRecovering] = useState(false)
  const [recoverNote, setRecoverNote] = useState<{ text: string; ok: boolean } | null>(null)
  const restoreInput = useRef<HTMLInputElement>(null)
  // A checked backup file waiting on the person's answer in the restore sheet.
  const [restorePlan, setRestorePlan] = useState<BackupPlan | null>(null)
  // Fields in the drawer save when they lose focus. Closing it with Escape,
  // the backdrop or the close button used to remove the field without it
  // ever losing focus, so the edit was dropped. Blur it first.
  const closeMenu = () => {
    const active = document.activeElement
    if (active instanceof HTMLElement && menuRef.current?.contains(active)) active.blur()
    setMenuOpen(false)
  }
  const menuRef = useModal<HTMLElement>(menuOpen, () => closeMenu())
  // Kept on screen for the slide-out after menuOpen goes false; see usePresence.
  const menuShown = usePresence(menuOpen, DRAWER_EXIT_MS)

  const setProfileField = (patch: Partial<Profile>) => setProfile((p) => ({ ...p, ...patch }))
  const persistProfile = () => saveProfile(profile)
  // The project list is edited by button, not by typing, so it's saved
  // immediately rather than on blur like the free-text fields above.
  const updateProfile = (next: Profile) => {
    setProfile(next)
    saveProfile(next)
  }

  const refresh = async () => {
    const reports = await listReports()
    const result: ReportSummary[] = []
    const flatExpenses: Expense[] = []
    const names = new Map<string, string>()
    for (const report of reports) {
      const expenses = await listExpenses(report.id)
      flatExpenses.push(...expenses)
      names.set(report.id, report.name)
      result.push({
        report,
        count: expenses.length,
        totalDisplay: formatTotal(expenses),
        ...tripRange(report, expenses),
      })
    }
    result.sort(byTrip)
    const hidden = await listHiddenExpenses()
    setHiddenCount(hidden.length)
    setSummaries(result)
    setAllExpenses(flatExpenses)
    setReportNames(names)
  }

  useEffect(() => {
    void refresh()
  }, [dataVersion])

  const query = searchQuery.trim()
  const searchResults = query ? allExpenses.filter((e) => expenseMatches(e, query)) : []

  const toggleSearch = () => {
    if (searchOpen) setSearchQuery('')
    setSearchOpen((v) => !v)
  }

  // Held while a new report saves: a double tap on Create made two.
  const creatingRef = useRef(false)
  const createReport = async () => {
    const name = newName.trim()
    if (!name || creatingRef.current) return
    if ([newStartDate, newEndDate].some((d) => d && !isEntryDate(d))) {
      setNewDateError(ENTRY_YEAR_MESSAGE)
      return
    }
    const startDate = newStartDate
    const endDate = startDate && newEndDate && newEndDate < startDate ? startDate : newEndDate
    const dailyMealAllowance = Math.max(0, parseFloat(newMealAllowance)) || 0
    const allowanceCurrency = newAllowanceCurrency.trim().toUpperCase() || 'USD'
    if (dailyMealAllowance && !isCurrencyCode(allowanceCurrency)) {
      setNewDateError(CURRENCY_CODE_MESSAGE)
      return
    }
    const report: Report = {
      id: newId(),
      name,
      createdAt: Date.now(),
      startDate,
      endDate,
      dailyMealAllowance,
      ...(dailyMealAllowance ? { mealAllowanceCurrency: allowanceCurrency } : {}),
      ...(newReportProject ? { projectNumber: newReportProject } : {}),
    }
    creatingRef.current = true
    try {
      await saveReport(report)
    } finally {
      creatingRef.current = false
    }
    setNewName('')
    setNewStartDate('')
    setNewEndDate('')
    setNewMealAllowance('')
    setNewAllowanceCurrency('USD')
    setNewReportProject('')
    setNewDateError(null)
    setCreating(false)
    onOpenReport(report.id)
  }

  // Checked again on coming back to the app: an installed app can stay open in
  // the background for weeks. A Safari tab has its own reminder (StorageWarning).
  // Before paint, so the card isn't seen to jump up from the end of the list.
  useLayoutEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible' && !inWebKitTab() && backupNudgeDue(allExpenses)) setNudging(true)
    }
    check()
    document.addEventListener('visibilitychange', check)
    return () => document.removeEventListener('visibilitychange', check)
  }, [allExpenses])

  // A backup can also be made from the reminder above the app (StorageWarning).
  useEffect(() => {
    const onBackedUp = () => setBackupTick((t) => t + 1)
    window.addEventListener(BACKED_UP_EVENT, onBackedUp)
    return () => window.removeEventListener(BACKED_UP_EVENT, onBackedUp)
  }, [])

  const doBackup = async () => {
    setBackupBusy(true)
    setBackupNote(null)
    try {
      const done = await exportBackup()
      // Not "Backup saved": the download path can only confirm the browser
      // accepted the file, not that it was kept (see the caveat on
      // shareOrDownloadFile in share.ts). Saying "saved" would tell the user
      // they have a copy that may not exist.
      if (done) setBackupNote(backupResult(done))
    } catch (err) {
      // A library too large for the file format says so in its own words;
      // "try again" would be advice that cannot work.
      setBackupNote({ text: err instanceof BackupTooLargeError ? err.message : 'Backup failed — try again', ok: false })
    } finally {
      setBackupBusy(false)
      setBackupTick((t) => t + 1)
    }
  }

  const doRecover = async () => {
    setRecovering(true)
    setRecoverNote(null)
    try {
      const report = makeRecoveredReport()
      const { moved, photoLost } = await recoverHiddenExpenses(report)
      await refresh()
      if (moved.length > 0) setRecoverNote(recoveredNote(moved, photoLost, report.name))
    } catch {
      setRecoverNote({ text: "Couldn't bring them back. Nothing was changed. Try again.", ok: false })
    } finally {
      setRecovering(false)
    }
  }

  // A restore writes with `put`, so a record in the backup replaces the record
  // on this device that shares its id — including one edited since the backup
  // was taken — and nothing can undo that. So the file is validated first,
  // which touches nothing, and the restore sheet shows what the restore would
  // do before any of it happens.
  const doRestore = async (file: File | undefined) => {
    if (!file) return
    setBackupBusy(true)
    setBackupNote(null)
    try {
      setRestorePlan(
        await validateBackup(file).catch(async (err: unknown) => {
          // A damaged backup can still hold most of its receipts. Offer what
          // can be read; with nothing to offer, say what was wrong.
          const partial = await salvageBackup(file).catch(() => null)
          if (!partial) throw err
          return partial
        }),
      )
    } catch (err) {
      // validateBackup names what it rejected — which record, or which limit.
      // Showing that beats collapsing every failure into one guess about the
      // file, which left a user with a genuine backup no way to tell whether
      // they picked the wrong file or hit a size limit.
      setBackupNote({
        text:
          err instanceof Error && err.message
            ? `Couldn't restore: ${err.message}`
            : "Couldn't read that file — is it a Fareleaf backup?",
        ok: false,
      })
    } finally {
      setBackupBusy(false)
      if (restoreInput.current) restoreInput.current.value = ''
    }
  }

  const cancelRestore = () => {
    setRestorePlan(null)
    setBackupNote({ text: 'Restore cancelled — nothing was changed', ok: true })
  }

  const confirmRestore = async () => {
    const plan = restorePlan
    if (!plan) return
    setRestorePlan(null)
    setBackupBusy(true)
    try {
      const committed = await commitBackup(plan)
      // A backup can carry a profile, and commitBackup writes it straight to
      // localStorage — so `profile` in this component is now the pre-restore
      // copy. Left alone, the next blur on any profile field would save that
      // stale copy back over the one the restore just wrote, losing it with no
      // sign anything happened. Re-read from storage rather than trusting
      // plan.profile, so this matches what actually landed in every case: the
      // file carried none, it was written, or the write failed.
      setProfile(getProfile())
      const { reports, expenses } = plan.counts
      const restored = `Restored ${reports} report${reports === 1 ? '' : 's'}, ${expenses} expense${expenses === 1 ? '' : 's'}`
      const lost = plan.damage ? ` from a damaged file. ${notRecovered(plan)}` : ''
      setBackupNote(
        committed.profile === 'failed'
          ? {
              text: lost
                ? `${restored}${lost} The profile in the backup couldn't be saved either, so this device's own is unchanged.`
                : `${restored} — but the profile in the backup couldn't be saved, so this device's own is unchanged`,
              ok: false,
            }
          : { text: `${restored}${lost}`, ok: !plan.damage },
      )
      await refresh()
    } catch (err) {
      setBackupNote({
        text:
          (err as DOMException)?.name === 'QuotaExceededError'
            ? "Couldn't restore: this device's storage is full. Nothing was changed. Free up space, then restore again."
            : isPrivateWindowError(err)
              ? "Couldn't restore: this looks like a private window, and Safari doesn't keep photos in one. Nothing was changed. Open Fareleaf in a normal window and restore there."
              : err instanceof Error && err.message
              ? `Couldn't restore: ${err.message}`
              : "Couldn't restore — try again",
        ok: false,
      })
    } finally {
      setBackupBusy(false)
    }
  }

  void backupTick // re-read localStorage after each backup
  const lastBackup = lastBackupAt()
  const lastBackupDay =
    lastBackup && new Date(lastBackup).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  const added = addedSinceBackup(allExpenses)
  // Still at the top once the backup is made, but no longer asking for one.
  const asking = nudging && backupIsStale()
  // One card, in one of two places: at the end of the list, where it only
  // offers a backup or a restore, and once a week at the top, where it asks.
  const backupCard = (
    <section className={`backup-card${nudging ? ' nudge' : ''}`}>
      <div className="backup-info">
        <h3>{asking ? 'Time for a weekly backup?' : 'Backup'}</h3>
        <p className="muted">
          {asking
            ? `${
                lastBackupDay
                  ? `${added} expense${added === 1 ? '' : 's'} added since your last backup on ${lastBackupDay}.`
                  : 'No backup yet.'
              } A backup file keeps a copy if you lose or change this device.`
            : lastBackupDay
              ? `Last backup ${lastBackupDay}`
              : allExpenses.length > 0
                ? 'A backup file keeps a copy if you lose or change this device.'
                : 'Backs up all reports and receipt photos to a file'}
        </p>
        {/* The result of a backup or a restore, on a line of its own rather
            than in place of the line above. A live region, because it is
            otherwise only reported by the text quietly changing here, and
            already on screen before it has a message, because one that appears
            together with its message is usually not announced at all. */}
        <p className={`backup-result${backupNote ? (backupNote.ok ? ' ok' : ' error') : ''}`} role="status">
          {backupNote?.text}
        </p>
      </div>
      <div className="backup-actions">
        <button className="btn primary small" onClick={() => void doBackup()} disabled={backupBusy}>
          {backupBusy ? 'Working…' : 'Back up now'}
        </button>
        {asking ? (
          <button
            className="btn ghost small"
            onClick={() => {
              dismissBackupWarning()
              setBackupNote(null)
              setNudging(false)
            }}
          >
            Not now
          </button>
        ) : (
          <button className="btn ghost small" onClick={() => restoreInput.current?.click()} disabled={backupBusy}>
            Restore
          </button>
        )}
      </div>
      <input
        ref={restoreInput}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => void doRestore(e.target.files?.[0])}
      />
    </section>
  )

  return (
    <>
      <header className="topbar">
        <HeaderPlanes />
        <div className="topbar-title">
          <h1 className="logo-heading" title="Fareleaf">
            <LogoTitle />
          </h1>
        </div>
        <button
          className="icon-btn"
          aria-label={searchOpen ? 'Close search' : 'Search expenses'}
          onClick={toggleSearch}
        >
          <Icon name={searchOpen ? 'close' : 'search'} size={22} />
        </button>
        <button className="icon-btn menu-btn" aria-label="Menu" onClick={() => setMenuOpen(true)}>
          <Icon name="menu" size={22} />
        </button>
      </header>

      {searchOpen && (
        <div className="search-bar">
          <Icon name="search" size={16} />
          <input
            autoFocus
            type="text"
            inputMode="search"
            aria-label="Search all expenses"
            placeholder="Search all expenses by title, merchant, or amount…"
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

      {menuShown && (
        <div className={`drawer-backdrop${menuOpen ? '' : ' is-closing'}`} onClick={closeMenu}>
          <aside
            ref={menuRef}
            className="drawer"
            inert={!menuOpen || undefined}
            role="dialog"
            aria-modal="true"
            aria-labelledby="home-menu-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="drawer-header">
              <h2 id="home-menu-title">Menu</h2>
              <button className="icon-btn" aria-label="Close menu" onClick={closeMenu}>
                <Icon name="close" />
              </button>
            </div>

            <div className="drawer-section">
              <DrawerSection title="Profile">
                <p className="muted">
                  Optional — fill in what applies and it'll appear on the summary page of your PDF
                  exports.
                </p>
                <div className="field-grid">
                  <label className="field span-2">
                    <span>Name</span>
                    {/* maxLength on every free-text field here, and on the
                        report name below: MAX_STRING_LENGTH is the app's limit
                        on typed text, kept below what a restore accepts, so
                        whatever is typed here can be restored. */}
                    <input
                      maxLength={MAX_STRING_LENGTH}
                      placeholder="Jane Doe"
                      value={profile.name}
                      onChange={(e) => setProfileField({ name: e.target.value })}
                      onBlur={persistProfile}
                    />
                  </label>
                  <label className="field">
                    <span>Employee ID</span>
                    <input
                      maxLength={MAX_STRING_LENGTH}
                      placeholder="E12345"
                      value={profile.employeeId}
                      onChange={(e) => setProfileField({ employeeId: e.target.value })}
                      onBlur={persistProfile}
                    />
                  </label>
                  <label className="field">
                    <span>Cost Center</span>
                    <input
                      maxLength={MAX_STRING_LENGTH}
                      placeholder="CC-100"
                      value={profile.costCenter}
                      onChange={(e) => setProfileField({ costCenter: e.target.value })}
                      onBlur={persistProfile}
                    />
                  </label>
                </div>
              </DrawerSection>

              <ArrowDivider />

              <DrawerSection title="Project Numbers">
                <p className="muted">
                  Save the projects you charge to, then pick one per report — each report's PDF
                  prints its own project number.
                </p>
                {profile.projects.length > 0 && (
                  <ul className="project-list">
                    {profile.projects.map((code) => (
                      <li key={code} className={code === profile.projectNumber ? 'is-default' : ''}>
                        <span className="project-code">{code}</span>
                        {code === profile.projectNumber ? (
                          <span className="project-default-tag">Default</span>
                        ) : (
                          <button
                            className="btn ghost small"
                            onClick={() => updateProfile({ ...profile, projectNumber: code })}
                          >
                            Make default
                          </button>
                        )}
                        <button
                          className="icon-btn danger"
                          aria-label={`Remove project ${code}`}
                          onClick={() => updateProfile(removeProject(profile, code))}
                        >
                          <Icon name="trash" size={16} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <form
                  className="project-add"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (!newProject.trim()) return
                    updateProfile(addProject(profile, newProject))
                    setNewProject('')
                  }}
                >
                  <input
                    aria-label="Project number to add"
                    maxLength={MAX_STRING_LENGTH}
                    placeholder="PRJ-42"
                    value={newProject}
                    onChange={(e) => setNewProject(e.target.value)}
                  />
                  <button type="submit" className="btn primary small" disabled={!newProject.trim()}>
                    Add
                  </button>
                </form>
                {profile.projects.length > 0 && (
                  <p className="muted">
                    New reports start on the default and can be switched from the report's own menu.
                  </p>
                )}
              </DrawerSection>

              <ArrowDivider />

              <DrawerSection title="Appearance">
                <label className="toggle-row">
                  <input
                    type="checkbox"
                    checked={decorations}
                    onChange={(e) => {
                      const on = e.target.checked
                      setDecorations(on)
                      applySeason(document, new Date(), on)
                      setDecorationsShown(on)
                    }}
                  />
                  Holiday decorations
                </label>
                <p className="muted">
                  Lights, snow and a greeting on the app's screens from November 15 to January 6.
                  Exported PDFs never show them.
                </p>
              </DrawerSection>

              <ArrowDivider />

              <DrawerSection title="Feedback">
                <p>
                  Something not working, or missing?{' '}
                  <a className="drawer-link" href={feedbackHref()}>
                    Send feedback
                  </a>
                </p>
                <p className="muted">
                  Opens an email in your mail app, with the app's version in the subject. Leave out receipts you don't want
                  to share.
                </p>
              </DrawerSection>

              <ArrowDivider />

              <DrawerSection title="About">
                <p>
                  Fareleaf scans your receipts with on-device OCR, organizes them into expense
                  reports, and exports polished PDFs.
                </p>
                <p>
                  Everything stays on your device — receipts and reports are stored locally and are
                  never uploaded anywhere. Use the Backup card on the home screen to keep an
                  off-device copy.
                </p>
                <p className="muted">
                  There is no copy on a server, so back up now and then. Clearing this site's data,
                  deleting the app or changing devices can leave you without your receipts. A browser
                  can also clear saved data to free up space or, in a Safari tab, after about a week
                  without a visit.
                </p>
                <p>
                  <a
                    className="drawer-link"
                    href="./docs/privacy.html"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Privacy Policy
                  </a>
                  <span aria-hidden="true"> · </span>
                  <a
                    className="drawer-link"
                    href="./docs/terms.html"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Terms of Use
                  </a>
                </p>
                {/* Its own link, not folded into the line above: RCW
                    19.373.020(1)(b) and the Washington AG's guidance call for
                    a separate and distinct link to the consumer health data
                    policy, and for an app the "homepage" for that purpose
                    includes the About screen. */}
                <p>
                  <a
                    className="drawer-link"
                    href="./docs/consumer-health-data.html"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Consumer Health Data Privacy Policy
                  </a>
                </p>
                <p>
                  Free, with no ads. The code is public, so anyone can check what the app does.{' '}
                  <a
                    className="drawer-link"
                    href="https://github.com/Jwtc2000/Receipts-Express"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View the source code
                  </a>
                </p>
                <p className="muted">Fareleaf was called Receipts Express before version 1.27.0.</p>
                <p className="muted">
                  Version {__APP_VERSION__}{' '}
                  <span style={{ fontSize: '0.8em', opacity: 0.7 }}>({__COMMIT_HASH__})</span>
                </p>
              </DrawerSection>
            </div>

            <footer className="drawer-footer">
              <p>Exported PDFs are your responsibility once saved or shared outside this app.</p>
            </footer>
          </aside>
        </div>
      )}

      <main className="content">
        {!query && <SeasonGreeting />}
        {!query && unsaved && (
          <section className="backup-card unsaved-card">
            <div className="backup-info">
              <h3>Unsaved receipt</h3>
              <p className="muted">
                {[
                  unsaved.fields.merchant || unsaved.fields.title,
                  unsaved.fields.amount && `${unsaved.fields.amount} ${unsaved.fields.currency}`,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'A receipt'}{' '}
                was still open when the app closed.
              </p>
            </div>
            <div className="backup-actions">
              <button className="btn primary small" onClick={() => void continueUnsaved(unsaved)}>
                Continue
              </button>
              <button className="btn ghost small" onClick={() => void discardUnsaved(unsaved)}>
                Discard
              </button>
            </div>
          </section>
        )}
        {!query && nudging && backupCard}
        {query ? (
          searchResults.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon">
                <Icon name="search" size={52} />
              </div>
              <h2>No matches</h2>
              <p className="muted">Try a different title, merchant, or amount.</p>
            </div>
          ) : (
            <ul className="report-list">
              {searchResults.map((expense) => (
                <li key={expense.id} className="report-card">
                  <button
                    type="button"
                    className="report-card-main"
                    onClick={() => onEditExpense(expense.reportId, expense.id)}
                  >
                    <span className="report-card-text">
                      <h3>{expense.title || expense.merchant || 'Untitled expense'}</h3>
                      <p className="muted">
                        {[
                          reportNames.get(expense.reportId) ?? 'Unknown report',
                          expense.date ? formatShortDate(expense.date) : 'No date',
                          formatTime(expense.time),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </span>
                    <span className="report-total">{formatMoney(expense.amount, expense.currency)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : summaries === null ? (
          <p className="muted center">Loading…</p>
        ) : summaries.length === 0 && !creating ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Icon name="receipt" size={52} />
            </div>
            <h2>No reports yet</h2>
            <p className="muted">
              Scan a receipt and it starts a report for you. Already have photos of them? Tap Add many and choose
              them all at once.
            </p>
            {shouldInstallFirst() && (
              <section className="install-first" aria-labelledby="install-first-title">
                <h3 id="install-first-title">Install Fareleaf first</h3>
                <p>
                  Add Fareleaf to your Home Screen before your first receipt. Receipts you scan in Safari don't move
                  over by themselves.
                </p>
                <ol>
                  <li>Open Safari's menu beside the address, then tap Share.</li>
                  <li>Tap Add to Home Screen. It may be under View More.</li>
                  <li>Open Fareleaf from its new icon.</li>
                </ol>
              </section>
            )}
          </div>
        ) : (
          <>
            {(() => {
              const open = summaries.filter((s) => !s.report.filedAt)
              const filed = summaries.filter((s) => s.report.filedAt)
              const card = (summary: ReportSummary) => {
                const { report, count, totalDisplay, start, end } = summary
                const status = reportStatus(summary)
                const range = formatTripRange(start, end)
                return (
                  // The whole card is the button. Deleting moved into the
                  // report's own menu, with Undo: a bin on every card, beside
                  // the total, was one tap from losing a trip.
                  <li key={report.id} className="report-card">
                    <button type="button" className="report-card-main" onClick={() => onOpenReport(report.id)}>
                      <span className="report-card-text">
                        <h3>{report.name}</h3>
                        <p className="muted">
                          {[range, `${count} expense${count === 1 ? '' : 's'}`, report.projectNumber]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {status && <span className={`status-chip ${status.tone}`}>{status.text}</span>}
                      </span>
                      <span className="report-total">{totalDisplay}</span>
                    </button>
                  </li>
                )
              }
              return (
                <>
                  {(open.length > 0 || creating) && (
                    <div className="list-heading">
                      <h2>Reports</h2>
                      {!creating && (
                        <button
                          type="button"
                          className="btn ghost small with-icon"
                          onClick={() => {
                            setNewReportProject(profile.projectNumber)
                            const last = lastAllowance(summaries)
                            setNewMealAllowance(last.amount)
                            setNewAllowanceCurrency(last.currency)
                            setCreating(true)
                          }}
                        >
                          <Icon name="plus" size={16} /> New report
                        </button>
                      )}
                    </div>
                  )}
                  {open.length > 0 && <ul className="report-list">{open.map(card)}</ul>}
                  {filed.length > 0 && (
                    <details className="filed-reports">
                      <summary>
                        Filed <span className="muted">({filed.length})</span>
                      </summary>
                      <ul className="report-list">{filed.map(card)}</ul>
                    </details>
                  )}
                </>
              )
            })()}
          </>
        )}

        {!query && summaries !== null && (hiddenCount > 0 || recoverNote) && (
          <section className={`backup-card recover-card${hiddenCount > 0 ? ' stale' : ''}`}>
            <div className="backup-info">
              <h3>
                {hiddenCount > 0 && <Icon name="warning" size={16} />}
                {hiddenCount > 0
                  ? `${hiddenCount} hidden expense${hiddenCount === 1 ? '' : 's'} found`
                  : 'Hidden expenses'}
              </h3>
              {hiddenCount > 0 && (
                <p className="muted">
                  {hiddenCount === 1 ? 'It was' : 'They were'} saved into a report that had been deleted in another
                  tab, so the app couldn't show {hiddenCount === 1 ? 'it' : 'them'}. Bring {hiddenCount === 1 ? 'it' : 'them'}{' '}
                  back in a new report, then keep or delete {hiddenCount === 1 ? 'it' : 'them'} there.
                </p>
              )}
              <p className={`backup-result${recoverNote ? (recoverNote.ok ? ' ok' : ' error') : ''}`} role="status">
                {recoverNote?.text}
              </p>
            </div>
            <div className="backup-actions">
              {hiddenCount > 0 ? (
                <button className="btn primary small" onClick={() => void doRecover()} disabled={recovering}>
                  {recovering ? 'Working…' : `Bring ${hiddenCount === 1 ? 'it' : 'them'} back`}
                </button>
              ) : (
                <button className="btn ghost small" onClick={() => setRecoverNote(null)}>
                  OK
                </button>
              )}
            </div>
          </section>
        )}

        {!query && summaries !== null && !nudging && backupCard}

        {!query && summaries !== null && summaries.length === 0 && !creating && (
          <p className="center">
            <button
              type="button"
              className="btn ghost small with-icon"
              onClick={() => {
                setNewReportProject(profile.projectNumber)
                setCreating(true)
              }}
            >
              <Icon name="plus" size={16} /> New report
            </button>
          </p>
        )}
        {!query &&
          (creating ? (
            <form
              className="new-report-form"
              onSubmit={(e) => {
                e.preventDefault()
                void createReport()
              }}
            >
              <input
                autoFocus
                aria-label="Report name"
                maxLength={MAX_STRING_LENGTH}
                placeholder="Report name — e.g. NYC Trip July"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <p className="muted form-hint">
                Trip dates and meal allowance are optional. With no dates, the report uses the dates on its receipts.
              </p>
              <div className="field-grid">
                <label className="field">
                  <span>Trip start</span>
                  <input
                    type="date"
                    aria-invalid={newStartDateBad || undefined}
                    aria-describedby={newStartDateBad ? newDateErrorId : undefined}
                    value={newStartDate}
                    onChange={(e) => {
                      setNewDateError(null)
                      setNewStartDate(e.target.value)
                      if (newEndDate && newEndDate < e.target.value) setNewEndDate(e.target.value)
                    }}
                  />
                </label>
                <label className="field">
                  <span>Trip end</span>
                  <input
                    type="date"
                    min={newStartDate || undefined}
                    aria-invalid={newEndDateBad || undefined}
                    aria-describedby={newEndDateBad ? newDateErrorId : undefined}
                    value={newEndDate}
                    onChange={(e) => {
                      setNewDateError(null)
                      setNewEndDate(e.target.value)
                    }}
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
                    value={newMealAllowance}
                    onChange={(e) => setNewMealAllowance(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Allowance currency</span>
                  <input
                    maxLength={3}
                    autoCapitalize="characters"
                    autoCorrect="off"
                    placeholder="USD"
                    value={newAllowanceCurrency}
                    onChange={(e) => {
                      setNewDateError(null)
                      setNewAllowanceCurrency(e.target.value.toUpperCase())
                    }}
                  />
                </label>
                {profile.projects.length > 0 && (
                  <ProjectSelect
                    value={newReportProject}
                    projects={profile.projects}
                    defaultProject={profile.projectNumber}
                    onChange={setNewReportProject}
                  />
                )}
              </div>
              {newDateError && (
                <div className="scan-banner warn" role="alert" id={newDateErrorId}>
                  {newDateError}
                </div>
              )}
              <div className="form-actions">
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => {
                    setNewDateError(null)
                    setCreating(false)
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="btn primary" disabled={!newName.trim()}>
                  Create
                </button>
              </div>
            </form>
          ) : (
            // The app's main job, one tap from opening it: the camera opens at
            // once and the receipt files itself into the report its date
            // falls in (filing.ts). It used to take a report first, then five
            // taps.
            <div className="fab-pair">
              <button className="fab" onClick={() => onScan?.()}>
                <Icon name="camera" size={20} />
                Scan receipt
              </button>
              <button className="fab second" onClick={() => onAddMany?.()}>
                <Icon name="image" size={20} />
                Add many
              </button>
            </div>
          ))}
      </main>
      {restorePlan && (
        <RestoreSheet plan={restorePlan} onRestore={() => void confirmRestore()} onCancel={cancelRestore} />
      )}
    </>
  )
}
