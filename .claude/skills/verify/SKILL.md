---
name: verify
description: Build, run and drive Fareleaf end-to-end in headless Chromium
---

# Verifying Fareleaf

Fareleaf is a client-only React PWA (Vite). Surface = browser GUI.

## Build & serve

```bash
npm install          # also needed once for @tesseract.js-data/eng
npm run build        # prebuild copies OCR engine into public/tesseract/
npm run preview -- --port 4173 --strictPort   # serves dist/, run in background
```

## Drive with Playwright

Install `playwright-core` in a scratch dir and launch the pre-installed
Chromium at `/opt/pw-browsers/chromium-1194/chrome-linux/chrome` with
`--no-sandbox`. A 420x850 viewport approximates a phone.

A new browser profile opens on the welcome page (since 1.29.0): press
`.welcome-start`, then accept the terms with `button:has-text("I Agree")`.

Flows worth driving:
- Create report: `.btn:has-text("New report")` → `.new-report-form input`
  (name, two dates, all optional but the name) → `button[type=submit]`. It
  opens the new report at `#/report/<id>`.
- Scan from home: click `.fab:has-text("Scan receipt")`, satisfy the
  `filechooser` event with a receipt PNG. The editor opens with the receipt;
  wait for `.scan-banner.success` (OCR takes ~10-20s first run) and assert
  amount, date, time, merchant and the auto-picked report `select`.
  `.editor-actions .btn.primary` saves and returns home with an
  `.undo-toast`; its button opens the report.
- Add many: `button:has-text("Add many")`, on the home screen or in a report,
  and give the `filechooser` several files. Wait for `.import-done`; its
  `.import-open` button opens the report. One file alone opens the editor.
- Add expense inside a report: `.fab:has-text("Add Expense")` → `.capture-buttons .capture-btn:nth-child(2)`.
- Order: expenses sort by date, then time, then position. There are no move
  arrows; moving to another report is the editor's Report `select`.
- Delete: "Delete expense" in the editor, "Delete report" in the report menu
  (`[aria-label="Report menu"]`). No confirm; the `.undo-toast` button undoes.
- Export: `.export-menu-wrap > .btn.primary` opens the menu, then
  `button:has-text("Export as PDF")` fires a `download` event.
- Back up / restore: `button:has-text("Back up now")` fires a `download`;
  restore with `setInputFiles('input[accept="application/json,.json"]', file)`,
  then press Restore (or "Replace and restore") in the `.restore-sheet`
  dialog. Builds before 1.26.0 ask with the browser's `confirm` instead,
  so accept the `dialog` there. The result shows in a `[role=status]` line.

Restoring a live-version backup (AGENTS.md rule 12): build `origin/main` in a
worktree (`git worktree add --detach /tmp/live origin/main`, symlink
`node_modules` when the lockfiles match), serve it on another port, make data
there and back it up, then restore that file into this build. Restore a
backup from this build into the live one too, which must ignore new fields.

## Gotchas

- Routing is by hash (`#/`, `#/report/<id>`, `#/report/<id>/expense/<id>`),
  so `page.reload()` stays put and `page.goBack()` goes up one screen. Builds
  before 1.25.0 have no routing: there a reload returns to the reports list.
- OCR is self-hosted; if it fails with a jsdelivr/CDN error, the
  `prebuild` copy step didn't run or `public/tesseract/` is missing.
- A synthetic receipt renders fine for OCR: HTML with `Courier New` at
  ~22px, screenshotted at 480px wide via headless_shell `--screenshot`.
- To eyeball the exported PDF: `pdftoppm` is unavailable; render pages
  with `pdfjs-dist@4.10.38` (newer needs APIs this Chromium lacks) in a
  Playwright page served over `python3 -m http.server`.
