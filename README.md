# Fareleaf

[![Build, test, and deploy](https://github.com/Jwtc2000/Receipts-Express/actions/workflows/deploy.yml/badge.svg)](https://github.com/Jwtc2000/Receipts-Express/actions/workflows/deploy.yml)

Scan receipts, organize expense reports, and export polished PDFs — all in your browser, all on your device.

**Live app: <https://fareleaf.com/>** (the original address, <https://jwtc2000.github.io/Receipts-Express/>, now sends people there)

Fareleaf, called Receipts Express before version 1.27.0, is a **Progressive Web App (PWA)**: it runs on iOS, Android, and desktop from a single codebase, can be installed to your home screen like a native app, and keeps working offline. No accounts, no servers — every receipt stays on your device.

---

## Pilot Program & Presentations

If you are a co-worker looking to help pilot Fareleaf, check out the following resources:
* **[Pilot Proposal (docs/PILOT.md)](./docs/PILOT.md)**: Standardized capture proposal for departments.
* **[Interactive Slide Deck (docs/pilot-deck.html)](./docs/pilot-deck.html)**: Interactive presentation slideshow for team meetings.
* **[Slide Deck Content (docs/PILOT_DECK.md)](./docs/PILOT_DECK.md)**: Markdown version of the presentation deck.
* **[Project Governance Review (docs/governance/REVIEW.md)](./docs/governance/REVIEW.md)**: Compliance checklist based on a publicly published pilot template, filled in as a self-assessment.
* **[Privacy Policy (docs/privacy.html)](./docs/privacy.html)**, **[Terms of Use (docs/terms.html)](./docs/terms.html)**, and **[Consumer Health Data Privacy Policy (docs/consumer-health-data.html)](./docs/consumer-health-data.html)**: The user-facing legal pages, linked from the app under Menu → About and acknowledged once on first launch.

---

## Welcome to GitHub

If you are new here, you might be wondering where you have landed. Here is a simple guide to what this page is and the tools we use:

* **What is GitHub?**: GitHub is a secure, cloud-based filing cabinet (code hosting platform) where developers store, share, and collaborate on software projects. You are currently looking at the main web interface for this project.
* **What is a Repository (Repo)?**: A repository is a project folder containing all the code files, assets, documentation, and the complete history of every change ever made to the project.
* **What is Git?**: Git is the underlying system (version control system) running behind the scenes. Think of it as a time machine for files. It takes snapshots of the project as it changes, allowing developers to track changes, see who made them, and revert to older versions if something breaks.
* **What is a Branch?**: A branch is an isolated playground (development sandbox). Developers create a branch to edit files or add features without messing up the working, live version of the software. Once the changes are tested, they are merged back into the main branch (the `main` line of code).
* **What is a Pull Request (PR)?**: A pull request is a request to merge changes from a separate branch into the main branch. It is a digital meeting room where other developers review the new code, discuss edits, and approve them before they are officially merged.
* **What is CI/CD (Continuous Integration/Continuous Deployment)?**: Think of this as an automated quality inspector. Every time a developer submits changes (a pull request), automatic scripts run to verify that the app still compiles, all automated tests pass, and no security issues exist before allowing the code to be merged.

---

## Why This Exists

Expense reports get filed late because filing them is tedious: receipts pile up loose — paper or camera-roll photos — until the trip is over, and then someone has to sit down and reconstruct merchants, dates, and totals from a stack of faded thermal paper. Fareleaf is built to make that fast and frictionless enough that reports actually get filed on time: scan each receipt as you go, organize them into a report as the trip happens, and export one polished PDF at the end, ready to hand to whatever fiscal or expense system your organization uses. That's the goal the app is designed around.

---

## The Problem with the Alternatives

Free receipt-scanner apps are commonly ad-supported, and commonly do their scanning on the vendor's servers (external cloud infrastructure) rather than on the phone. The point is not that any particular one of them mishandles your data — it's that from the outside you have no way to tell. An app store listing does not tell you which third-party advertising toolkits (ad SDKs) are embedded in the binary, what data-sharing arrangements come with them, where a receipt image travels once it leaves the phone, or who has looked at the server it lands on. Receipts often carry partial card numbers and a record of exactly where and when you were, and for data that sensitive, "take our word for it" is a bad trade. This project's answer is to leave nothing to take on faith: the work happens on your device, and the code that does it is here to read.

---

## Features

* <img src="./assets/camera.svg" width="18" height="18" align="center" /> **Scan receipts with your camera, or upload a photo or PDF** — single-page and multi-page PDF receipts are both supported, rasterized on-device page by page. The merchant, date, and total are filled in automatically — you just review and adjust. Receipts in French, Spanish, German, Italian, Portuguese and Dutch work too: the currency is filled in when it is shown, and the app asks when a date such as 03/11 could be read two ways. A PDF that carries its own text (an emailed or downloaded invoice) is read from that text, exactly and in a fraction of a second; a photo or a scanned PDF is read with on-device text recognition (Tesseract.js OCR).
* <img src="./assets/camera.svg" width="18" height="18" align="center" /> **Add many receipts at once** — choose a week of photos and PDFs together, even with no report started. They are read one by one on your device and filed by date, and a list at the end shows which ones to check: missing details, odd dates, possible duplicates and files that wouldn't open.
* <img src="./assets/reports.svg" width="18" height="18" align="center" /> **Multiple expense reports**, each with its own timeline of expenses.
* <img src="./assets/reorder.svg" width="18" height="18" align="center" /> **Always in order** — expenses sort themselves on the timeline by date, then by time of day (optional, and read from the receipt when it's printed there), and an expense can move to another report from its editor. Scan a receipt from the home screen and it is filed into the report whose trip dates cover it.
* <img src="./assets/pdf.svg" width="18" height="18" align="center" /> **One-tap PDF export** — a summary page listing every expense with the grand total, followed by a full page for each receipt image (one page per page, for multi-page PDF receipts), with the expense's title and details shown once, beneath the last page.
* <img src="./assets/lock.svg" width="18" height="18" align="center" /> **Private by design** — everything is stored in your browser's own storage sandbox (IndexedDB), which keeps it separate from other websites and other apps. Nothing leaves your device. The app does not encrypt it on top of that: what protects it at rest is your device's lock screen and disk encryption.

---

## Security Posture

Every claim below is something you can verify by reading this repository, not something you have to take on faith — with one exception, flagged where it appears:

* **On-device-only processing and storage.** See [SECURITY.md](./SECURITY.md) for the full data classification, including the limits of the controls described here.
* **A Content-Security-Policy (CSP) that constrains where the app can talk.** The deployed app carries a Content-Security-Policy that restricts fetch, XMLHttpRequest, WebSocket, EventSource and beacon requests to the app's own origin, and blocks form submissions to other origins. It is delivered in a `<meta>` tag, and does not govern top-level navigation — a compromised dependency could still navigate the page elsewhere. It is a strong control, not an absolute one. [`src/csp.test.ts`](./src/csp.test.ts) runs a real production build and asserts the policy is in the output, so it cannot go missing without the test suite failing.
* **Self-hosted text recognition (OCR).** Tesseract.js's engine, WebAssembly (WASM) core, and language data are bundled and served from this app's own origin — it never calls an external content delivery network (CDN). Tesseract.js's own default CDN URLs are still present as unused strings in the shipped files; [SECURITY.md](./SECURITY.md) says where, and why they are never requested.
* **Dual Continuous Integration (CI).** GitHub Actions runs typecheck, tests, and a blocking security vulnerability audit (`npm audit`); a separate Jenkins pipeline runs secrets scanning (gitleaks) and static application security testing (SAST via semgrep) on its own agent infrastructure. See [ci/README.md](./ci/README.md).
* **SHA-pinned supply chain.** Every GitHub Action is pinned to a full commit cryptographic hash (SHA) rather than a mutable tag, with Dependabot on a 7-day cooldown before it proposes an update.
* **Branch protection on `main`**, requiring both CI systems to pass before anything merges. This is the exception to the sentence above: branch protection is a setting on the GitHub repository, not a file inside it, so nothing here demonstrates that it is switched on. You have my description of it ([ci/README.md](./ci/README.md) records the exact required checks) and the merge history, not the setting itself.
* **Public code**, under the [Apache License 2.0 with the Commons Clause](./LICENSE): free to use, including at work, but not to sell. See [License](#license).

---

## Continuous Integration & Deployment (CI/CD)

**In plain terms:** two independent automated systems inspect a change before it's allowed anywhere near the live app. One lives on GitHub's own servers and handles "does it work" (does it compile, do the tests pass, is the deploy safe to run); it starts by itself on every push and every pull request. The other runs separately and handles "is it safe" (no leaked secrets, no risky code patterns, no vulnerable dependencies); its runs are started from the Jenkins side rather than by the push. Both have to say yes before a change can merge into `main`; if either says no — or hasn't reported yet — the merge is blocked.

**In technical terms:** the two pipelines are deliberately non-overlapping — neither repeats a check the other already owns. Full reasoning and configuration notes live in [ci/README.md](./ci/README.md); the summary below is what each one runs.

### GitHub Actions — [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml)

Hosted on GitHub's own runners. Every Action is pinned to a full 40-character commit SHA (not a mutable version tag like `@v4`), and Dependabot proposes updates to those pins weekly with a 7-day cooldown before a new release is trusted.

| Job | Runs on | What it does |
| --- | --- | --- |
| **`test`** | Every push to `main`, every pull request, and every manual run (`workflow_dispatch`), on whatever ref it was started from | Checks out the code, installs dependencies (`npm ci`), then runs `npm run typecheck` (TypeScript type checking), `npm test` (the Vitest test suite), and `npm audit --audit-level=high` (fails the build if any dependency has a known high-or-worse severity vulnerability). |
| **`build`** | Only a push to `main`, or a manual run (`workflow_dispatch`) whose ref is `main` — the job's `if` requires `refs/heads/main` either way | Runs `npm run build:old-address` to build the page that sends people from the app's first address to fareleaf.com, then hands it to GitHub Pages' `configure-pages`/`upload-pages-artifact` actions. Never runs on PRs or feature branches. |
| **`deploy`** | Same restriction as `build`, and only after `build` succeeds | Publishes that page to GitHub Pages using GitHub's official `deploy-pages` action, with `id-token: write` permission scoped to just this job. |

The app itself, at fareleaf.com, is deployed separately. Cloudflare builds each push to `main` itself and serves `dist/` as static files, as set out in [`wrangler.jsonc`](./wrangler.jsonc). The first address, on GitHub Pages, only sends people there. Installed copies of the app learn about the move from the `sw.js` it serves, and anyone who still has reports saved there is offered a backup before leaving. Do not set a custom domain on it or rename the repository: either would take that page away. To bring the app back there, revert the pull request that added `src/oldAddress.ts`; nothing stored in people's browsers is deleted by the move.

Permissions are minimal by default (`contents: read` at the workflow level), each job only gains the extra permission it needs, and `persist-credentials: false` on checkout means the GitHub token never lingers after the checkout step. Two jobs carry concurrency groups: `test` cancels a superseded run of itself on the same ref, and `deploy` shares a single repository-wide `pages` group, so a newer deploy cancels an in-flight one instead of racing it.

### Jenkins — [`Jenkinsfile`](./Jenkinsfile)

Runs separately from GitHub Actions. A Jenkins build is not triggered by the push itself: it starts when the multibranch job scans the repository — in practice a **Scan Repository Now**, which is why that step is in the working rhythm in [ci/README.md](./ci/README.md). Every stage below then runs against the branch being built, except the two marked main-only, which the `Jenkinsfile` gates with `when { branch 'main' }`:

| Stage | Tool | What it checks |
| --- | --- | --- |
| **Secrets scan** | [gitleaks](https://github.com/gitleaks/gitleaks) | Scans the working tree for accidentally committed credentials, tokens, and (via this repo's custom rules) contributor-identifying paths/hostnames. |
| **SAST** *(Static Application Security Testing)* | [semgrep](https://semgrep.dev/) | Pattern-matches the TypeScript/React source against known-bad code patterns, including the OWASP Top Ten. |
| **Workflow audit** | [zizmor](https://github.com/zizmorcore/zizmor) | Audits `.github/workflows/` itself for supply-chain and permissions issues — auditing the auditor, in effect. |
| **Dockerfile lint** | [hadolint](https://github.com/hadolint/hadolint) | Lints the Jenkins agent's own `ci/agent/Dockerfile` for unsafe or wasteful Docker practices. |
| **Supply chain** | [osv-scanner](https://github.com/google/osv-scanner) | Checks every dependency in `package-lock.json` against the OSV (Open Source Vulnerabilities) database. |
| **Secrets scan (full history)** — *main-only* | gitleaks | Scans every commit ever pushed to `main`, not just the current working tree — slower, so it's reserved for main rather than every PR. |
| **SBOM** — *main-only* | [syft](https://github.com/anchore/syft) | Generates a CycloneDX Software Bill of Materials listing every dependency, archived as a build artifact. |

Branch protection on `main` requires **both** systems to report success before a merge is allowed: GitHub Actions' `test` job, and Jenkins' `continuous-integration/jenkins/pr-merge` status check. Neither `build` nor `deploy` is a required check, since both intentionally skip on PRs — requiring them would deadlock every merge.

---

## How It Works Under the Hood

| Component | Technology | In Plain Terms |
| --- | --- | --- |
| **User Interface (UI)** | React 19 + TypeScript + Vite | **React** handles rendering the screens and components; **TypeScript** is a programming language that catches bugs early by checking code types; **Vite** is a packager (build tool) that compiles files for the web. |
| **Receipt OCR** | Tesseract.js (runs fully in-browser) | An offline engine that runs in-browser to transcribe text out of pictures using **WebAssembly (WASM)**, which lets native binary code run fast in the browser. |
| **PDF Receipt Rasterization** | PDF.js (runs fully in-browser) | Converts an uploaded PDF receipt into one image per page on-device, so it flows through the same storage/export path as a photographed receipt, and reads the PDF's own text where it has some, so OCR is only needed for scanned PDFs. |
| **Storage** | IndexedDB via `idb` | A local database inside your browser that holds reports, expenses, and receipt images. The browser keeps it sandboxed away from other sites; the app writes it unencrypted, so what guards it is the device's own lock screen and disk encryption. |
| **PDF Export** | jsPDF | A library that packages receipt details and images into a PDF file entirely on your machine. |
| **Offline Support** | `vite-plugin-pwa` service worker + manifest | Technology that allows the app to be installed onto your home screen and run offline without an internet connection (**Progressive Web App**). |

The text recognition engine (worker, WASM core, English language data) is **self-hosted**, and it includes LZW code from libtiff that was developed by the University of California, Berkeley. Self-hosted means the build process copies it from the program's library folder (`node_modules`) into the public distribution folder (`public/tesseract/`) automatically, so the app fetches it from its own origin and never calls a CDN. The PDF rasterization engine (PDF.js's worker, WASM codecs, standard fonts, and color profiles) is self-hosted the same way, into `public/pdfjs/` — see [`scripts/copy-pdfjs-assets.mjs`](./scripts/copy-pdfjs-assets.mjs).

Neither engine is part of the install-time precache. Both are excluded by `globIgnores` in [`vite.config.ts`](./vite.config.ts) because the files are large, and each is instead cached by the service worker on first use (`runtimeCaching`, cache-first, at a path that carries the engine's version, so an upgrade fetches a fresh copy). The practical consequence: installing the app does not by itself make scanning work offline. The text reader (engine, WASM core, and language data) is fetched in the background a few seconds after the terms are accepted (`src/readerSetup.ts`), or at the first scan on a connection set to save data. Your first PDF upload needs a connection to fetch the PDF worker. Once fetched, each works offline too. The rest of the app — the shell, the UI, your stored reports — is precached at install and available offline immediately.

---

## License

The code is public under the [Apache License 2.0 with the Commons Clause](./LICENSE).

* **Companies and their employees may use Fareleaf for work, free of charge.** Using it to do your own expense reports, or your company's, is not selling it.
* **You may read, change and share the code**, and run your own copy.
* **You may not sell it.** That means charging others for a product or service whose value comes entirely or substantially from Fareleaf, such as a paid or paywalled copy, or paid hosting or support for it.

This is a summary; the [LICENSE](./LICENSE) file is what applies. Because of the limit on selling, Fareleaf is not "open source" as that term is usually defined. Versions before 1.32.0 were released under the Apache License 2.0 alone and stay available on those terms. Third-party components keep their own licenses, listed in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

## Forks and the Fareleaf Name

You are welcome to fork this project, change it, and share your version under the [license](./LICENSE). The license covers the code. It does not include the Fareleaf™ name, or the use of the logo or app icon to identify your version (see section 6 of the Apache License).

If you publish a fork, please:

* **Give it its own name, logo, and icon**, so nobody mistakes your version for this one. That includes the former name, Receipts Express.
* **Don't suggest that this project made or endorses it.**

This is about what people see: the app's name, logo, and icon, and what you call it in a listing or release. The repository name GitHub gives a fork, and identifiers inside the code such as `receipts-express`, are fine.

You can still say truthfully where it came from, for example "based on Fareleaf", and you should keep the copyright and license notices the license asks for. This section adds no conditions to the license. The [Terms of Use](./docs/terms.html), section 18, say the same.

Fareleaf and the Fareleaf logo are trademarks of Jordan Campbell.

---

## Getting Started

If you are a developer looking to run this project locally, execute the following commands in your command-line interface (terminal):

> [!WARNING]
> **Local Development CSP Bypass & Data Privacy**: 
> In local development mode (`npm run dev`), the Content-Security-Policy (CSP) is bypassed to allow hot-reloading (HMR) of styling files. Therefore, browser-level network exfiltration blocks are NOT active in development mode.
> 
> **Never load or scan real corporate/personal receipt data when running the app locally in development mode.** Always use mock/synthetic receipts for testing features locally. For end-to-end testing with real files, build and run the production package locally using `npm run build` and `npm run preview` (where the full CSP is active).

1. **Install dependencies**: Downloads all the external libraries the app needs to run.
   ```bash
   npm install
   ```
2. **Start local dev server**: Spins up a local web server so you can view and test the application in your browser.
   ```bash
   npm run dev
   ```
3. **Build production bundle**: Compiles and optimizes the app into a `dist/` directory ready to be deployed to any static host.
   ```bash
   npm run build
   ```
4. **Preview production build**: Serves the compiled production code locally to test it before deploying.
   ```bash
   npm run preview
   ```
5. **Typecheck code**: Runs TypeScript's compiler to verify there are no syntax or type errors.
   ```bash
   npm run typecheck
   ```
6. **Run tests**: Executes the test runner (Vitest) to verify that all code behaves correctly.
   ```bash
   npm test
   ```

Open the dev server URL on your phone (same network) or deploy `dist/` to any static host (Netlify, Vercel, GitHub Pages, …). **Camera access requires HTTPS** (or localhost), so use a proper host or a tunneling tool when testing on a phone.

---

## Install as an App

* **iOS (Safari):** Share → *Add to Home Screen*
* **Android (Chrome):** Menu → *Install app*

---

## Disclaimer & Data Guidance

This is a personal project, built and maintained independently. It has no affiliation with, endorsement from, or approval by FedEx, and it is not a production system operated by or for any organization.

By design, all receipt data — images, extracted text, and report contents — stays on your device (see [SECURITY.md](./SECURITY.md) for exactly how). Exported PDFs, once you save or share them, are your responsibility to handle according to your own organization's data-handling rules — this app has no visibility into, or control over, what happens to a file after it leaves the app.

The user-facing versions of these commitments are published as three standalone pages, linked from the app under Menu → About. New users acknowledge the first two once, on first launch, before using the app:

* **[Privacy Policy (docs/privacy.html)](./docs/privacy.html)** — what is stored on your device, what is never collected, and the one network interaction that exists.
* **[Terms of Use (docs/terms.html)](./docs/terms.html)** — no affiliation, licensing, as-is with no warranty, Washington governing law, and what you're responsible for.
* **[Consumer Health Data Privacy Policy (docs/consumer-health-data.html)](./docs/consumer-health-data.html)** — a separate, distinctly-linked page, because Washington's My Health My Data Act treats that link as its own requirement and a scanned pharmacy receipt is the kind of thing it contemplates.

The Privacy Policy describes what this repository's code does, and says where something is outside it — GitHub's handling of the requests that serve the app is governed by GitHub's own privacy statement, not by this one. All three pages are deliberately self-contained — no external fonts, scripts, or styles — and so is the pilot deck, which used to load its fonts from Google's CDN. [`src/legalPages.test.ts`](./src/legalPages.test.ts) enforces that for all four, and also checks that the localStorage keys the policy enumerates are still the ones the app writes.

These pages are not a substitute for legal advice, and they have not been reviewed by an attorney.

## Versioning

The app's version lives in `package.json` (semver) and is shown in the app under Menu → About. See [CHANGELOG.md](./CHANGELOG.md) for release notes — bump the version there whenever a change lands on `main`.
