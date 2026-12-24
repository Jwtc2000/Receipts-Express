import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin, type ResolvedConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { NAVIGATION_DENYLIST } from './src/navigationDenylist'

// package.json's "version" is the single source of truth for the app's
// version — bump it there (semver) and it flows into the build and the
// in-app About menu automatically.
const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf-8'))

// The exact commit the build was cut from, shown as secondary text under the
// version in About so a stale deploy is identifiable at a glance. git may be
// absent (e.g. a source tarball or a CI checkout without history) — any failure
// falls back to "unknown" so it never breaks the build.
const commitHash = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf-8' }).trim()
  } catch {
    return 'unknown'
  }
})()

// frame-ancestors would be the real clickjacking defense, but it's ignored
// entirely when a CSP is delivered via <meta> rather than an HTTP header
// (per spec) — so it is sent as a header instead, by Cloudflare: see
// cloudflareFilesPlugin below. base-uri/form-action are included anyway since
// they *are* meta-compatible and cost nothing for a single-page app with no
// external forms; see SECURITY.md for the frame-ancestors gap itself.
const CSP =
  "default-src 'self'; connect-src 'self'; img-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; worker-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'self'"

// The same policy, adjusted for the standalone pages under docs/ — derived from
// CSP above rather than written out again, so the two cannot drift apart.
//
// Two adjustments, both forced by what those pages actually are:
//
// style-src gains 'unsafe-inline'. Every page under docs/ carries its CSS in a
// <style> block and the deck additionally uses inline style attributes, so
// style-src 'self' alone would serve the privacy policy and terms as unstyled
// text. Style attributes cannot be covered by a hash, so there is no stricter
// option that leaves the pages readable. What this gives up is small here:
// default-src, connect-src, img-src and form-action all stay at 'self', so the
// usual CSS exfiltration route — a url() pointing off-origin — is still shut,
// and none of these pages takes input worth stealing in the first place.
//
// script-src gains a hash per inline <script> the page actually contains,
// which is stricter than 'unsafe-inline' and does not need maintaining: the
// hash is recomputed from the file on every build, so editing the deck's
// scaling script keeps working, while a script that appears in the served page
// by any other route has no matching hash. Only pilot-deck.html has one; the
// three legal pages have none and so keep inline script blocked outright,
// which src/legalPages.test.ts independently holds them to.
//
// And three grants the app needs and these pages do not are taken away:
// WebAssembly ('wasm-unsafe-eval'), workers, and blob:/data: images. None of
// the four pages compiles WebAssembly, starts a worker or shows an image that
// is not a file of its own, so nothing is lost, and a page that is only text
// keeps only the permissions text needs.
function docsCsp(html: string): string {
  const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map(
    ([, body]) => `'sha256-${createHash('sha256').update(body, 'utf-8').digest('base64')}'`,
  )
  return CSP.replace("style-src 'self'", () => "style-src 'self' 'unsafe-inline'")
    .replace("script-src 'self' 'wasm-unsafe-eval'", () => ["script-src 'self'", ...hashes].join(' '))
    .replace("img-src 'self' blob: data:", () => "img-src 'self'")
    .replace("worker-src 'self' blob:", () => "worker-src 'none'")
}

// Build-only: Vite's dev server injects CSS via inline <style> tags for
// HMR, which style-src without 'unsafe-inline' blocks. The deployed app —
// what this CSP actually protects — always gets it; dev mode is
// unaffected, since the production build extracts CSS to a real file.
function cspPlugin(): Plugin {
  return {
    name: 'inject-csp',
    apply: 'build',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}

// Standalone pages under docs/ — the pilot slide deck (linked from the README), and
// the privacy and terms pages (linked from the app's About drawer) — but Vite's build only
// ever outputs the app itself, so docs/ and the repo-root assets/ screenshots
// the deck references aren't part of the bundle and the links 404 once
// deployed. Copy just what those pages need into dist/ so they resolve the
// same in production as they do from the repo. Anything added here is already
// covered by the docs/ entries in globIgnores and navigateFallbackDenylist
// below.
const STATIC_DOC_PAGES = [
  'pilot-deck.html',
  'privacy.html',
  'terms.html',
  'consumer-health-data.html',
]

function copyStaticDocsPlugin(): Plugin {
  const root = fileURLToPath(new URL('.', import.meta.url))
  let outDir = ''
  return {
    name: 'copy-static-docs',
    apply: 'build',
    configResolved(config: ResolvedConfig) {
      // Respect whatever outDir this build actually resolved to (normally
      // dist/, but e.g. csp.test.ts points it at a temp directory instead).
      outDir = resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      mkdirSync(resolve(outDir, 'docs'), { recursive: true })
      for (const page of STATIC_DOC_PAGES) {
        // cspPlugin's transformIndexHtml only ever reaches index.html, so
        // these pages used to ship with no CSP at all — leaving the privacy
        // policy and the terms, the two documents a reader has the most reason
        // to trust, as the only unprotected pages in the deployment. Inject
        // the policy as each page is copied; see docsCsp for what it adjusts
        // and why, and note that it is derived from the same CSP constant the
        // app itself uses rather than being a second copy of the string.
        const html = readFileSync(resolve(root, 'docs', page), 'utf-8')
        const withCsp = html.replace(
          /<head>/i,
          (head) =>
            `${head}\n    <meta http-equiv="Content-Security-Policy" content="${docsCsp(html)}">`,
        )
        if (withCsp === html) {
          // If a page's <head> is ever reformatted past this pattern, the copy
          // would silently go back to shipping unprotected — which is the exact
          // state being fixed here, and is invisible in a green build.
          throw new Error(`docs/${page}: no <head> tag to inject the CSP into.`)
        }
        writeFileSync(resolve(outDir, 'docs', page), withCsp)
      }
      mkdirSync(resolve(outDir, 'assets'), { recursive: true })
      for (const file of readdirSync(resolve(root, 'assets'))) {
        if (file.endsWith('.jpg')) {
          copyFileSync(resolve(root, 'assets', file), resolve(outDir, 'assets', file))
        }
      }
      // Ship the license with the deployment, not just in the repo. Apache-2.0
      // §7 and §8 disclaim warranty and liability for anyone who receives the
      // Work — and a browser running this app has received it. Those
      // disclaimers attach by license, without depending on the user having
      // accepted the Terms, so they are the fallback if assent is ever
      // disputed. Costs one file.
      copyFileSync(resolve(root, 'LICENSE'), resolve(outDir, 'LICENSE.txt'))
      // Same reasoning, other direction: the third-party notices cover code
      // that is served to the browser, and MIT, ISC and Apache-2.0 all
      // condition the grant on the notice travelling with the copy. Keeping
      // the file only in the repository discharges nothing for someone who
      // received the app from the deployed site.
      copyFileSync(
        resolve(root, 'THIRD_PARTY_NOTICES.md'),
        resolve(outDir, 'THIRD_PARTY_NOTICES.md'),
      )
    },
  }
}

// The build served from the root of a domain is the one for fareleaf.com
// (wrangler.jsonc). BASE_PATH builds it for a path instead, such as a fork's
// GitHub Pages site.
const base = process.env.BASE_PATH ?? '/'

// Two files Cloudflare reads and does not serve. The policy in the headers
// covers what a <meta> CSP cannot: framing, and the service worker, which takes
// its policy from its own response and could otherwise reach any address. It is
// sent with every file and applies on top of the <meta> one, so it holds only
// what is the same for the app and the pages under docs/. The rewrite serves the app at /, which
// "html_handling": "none" in wrangler.jsonc would otherwise answer with a 404.
function cloudflareFilesPlugin(): Plugin {
  return {
    name: 'cloudflare-files',
    apply: 'build',
    generateBundle() {
      if (base !== '/') return
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: [
          '/*',
          "  Content-Security-Policy: connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
          '  Strict-Transport-Security: max-age=15552000',
          '  X-Content-Type-Options: nosniff',
          '  Referrer-Policy: no-referrer',
          '',
          // Both files hold characters outside ASCII and would otherwise be
          // sent with no character set. A browser then reads them as
          // Windows-1252, and the curly quotes around "Commons Clause" and
          // "Sell" in the license arrive as stray characters.
          '/LICENSE.txt',
          '  Content-Type: text/plain; charset=utf-8',
          '',
          '/THIRD_PARTY_NOTICES.md',
          '  Content-Type: text/markdown; charset=utf-8',
          '',
        ].join('\n'),
      })
      this.emitFile({ type: 'asset', fileName: '_redirects', source: '/ /index.html 200\n' })
    },
  }
}

export default defineConfig({
  base,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __COMMIT_HASH__: JSON.stringify(commitHash),
  },
  build: {
    rolldownOptions: {
      output: {
        // Keep third-party licence headers in the emitted chunks. Without
        // this the Vite 8 build drops every `/*! */` and `@license` comment,
        // and with them the notices that MIT and BSD-3-Clause condition
        // their grants on: jsPDF's own banner and the headers of the code it
        // vendors (Adobe's JPEG encoder among them), tslib's, DOMPurify's
        // and React's. THIRD_PARTY_NOTICES.md describes those headers as
        // shipping inside the chunks they cover, so this option is what
        // keeps that file true. It costs about 14 kB across all chunks.
        comments: { legal: true },
      },
    },
  },
  plugins: [
    cspPlugin(),
    copyStaticDocsPlugin(),
    cloudflareFilesPlugin(),
    react(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icons/icon.svg'],
      manifest: {
        name: 'Fareleaf',
        short_name: 'Fareleaf',
        description: 'Scan receipts, organize expense reports, export polished PDFs.',
        // The install identity, and the one field here that must never change
        // at an address people have installed from. A browser uses `id` to
        // decide whether an install it is looking at is the app it already
        // has; edit it and every existing installation stops matching, so an
        // update lands as a second, separate app sitting beside the first.
        // It is resolved against the manifest's own origin, so each address
        // has its own: fareleaf.com is the root of its domain, and a build for
        // a path keeps the id the app had at its first address.
        id: base === '/' ? '/' : '/Receipts-Express/',
        categories: ['finance', 'productivity', 'utilities'],
        theme_color: '#14532d',
        background_color: '#faf6ee',
        display: 'standalone',
        // No orientation lock: an installed app that refuses to turn is a
        // problem for anyone whose device is mounted sideways (WCAG 1.3.4).
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png'
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        // Take charge of the page that installed it. Without this the first
        // visit ran with no service worker, so the text reader it fetched was
        // not kept, and a second scan failed offline. An update still waits
        // for the person to choose it: this acts only once it is active.
        clientsClaim: true,
        // OCR/PDF engine files are large, so they're cached on first use
        // instead of being precached (see runtimeCaching below)
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // None of these are part of the app bundle itself: the OCR and PDF
        // engines are cached on first use instead (see runtimeCaching
        // below), and everything under docs/ is a standalone static page —
        // precaching those would otherwise bump the service worker (forcing a
        // re-download for every app user) on every unrelated slide-deck or
        // policy-wording edit.
        // The last three exclude jsPDF's optional .html()-renderer deps
        // (canvg's polyfill chunk, html2canvas, dompurify) — this app never
        // calls .html(), but Rollup can't prove that from jsPDF's own dynamic
        // imports, so it emits them as separate chunks that would otherwise
        // sit in the mandatory install-time precache with no code path that
        // can ever execute them. Distinguished from the real `index-*.js`
        // entry chunk by the `.es` suffix, which only these carry.
        // fonts/ is here for the same reason as docs/: globPatterns above
        // matches woff2, but the webfonts exist only for the standalone
        // pages under docs/ — the app's own UI uses the system stack. Left
        // in, they would sit in every user's mandatory install-time
        // precache to style pages most users never open.
        // Patterns are deliberately loose about the chunk suffix. They used to
        // name it exactly — `html2canvas.esm-*.js` — and that broke silently on
        // a Vite major: Rollup started emitting `html2canvas-<hash>.js` with no
        // `.esm`, the pattern stopped matching, and 195 KB of unreachable code
        // rejoined the mandatory install-time precache. Green build, green
        // tests, nobody notices. `src/csp.test.ts` now asserts the generated
        // manifest, which is the real guard; these patterns only have to be
        // wide enough not to depend on a bundler's naming whims.
        // link-preview.png is only ever read by services that preview links.
        globIgnores: [
          'link-preview.png',
          'tesseract/**',
          'pdfjs/**',
          'docs/**',
          'fonts/**',
          'assets/index.es-*.js',
          'assets/html2canvas*',
          'assets/purify*',
        ],
        // vite-plugin-pwa's generateSW registers an SPA navigation route that
        // serves index.html (the app shell) for every navigation request.
        // These are the navigations that must reach the real file instead;
        // see src/navigationDenylist.ts for each one and why.
        navigateFallbackDenylist: NAVIGATION_DENYLIST,
        runtimeCaching: [
          {
            urlPattern: /\/tesseract\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'tesseract-engine',
              // No maxAgeSeconds, on purpose. These entries used to expire
              // after 30 days so that a patched engine would eventually
              // reach an onboarded device. That did two things badly. In
              // the 30 days after an upgrade the old engine was still served
              // to the new app code, which broke PDF import outright. And
              // because the age is counted from the fetch, not from last
              // use, scanning stopped working offline on day 30 for someone
              // who scans every day, which is not what "works offline" in
              // the published pages says.
              //
              // The engine directories are now named for the package
              // versions (src/engineDirs.ts), so an upgrade is a new URL and
              // a cache miss, and the old version's files are pushed out by
              // maxEntries as the new ones arrive.
              expiration: { maxEntries: 12 }
            }
          },
          {
            urlPattern: /\/pdfjs\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'pdfjs-engine',
              expiration: { maxEntries: 40 }
            }
          },
          {
            // The Terms and the privacy pages come from the network whenever
            // there is one, and from the stored copy only offline. The
            // first-run gate links to them and records acceptance of
            // TERMS_VERSION; with the rule below, someone returning after an
            // amendment was shown the copy stored on an earlier visit while
            // "I Agree" recorded the new version. Listed before that rule:
            // Workbox uses the first route that matches.
            //
            // Same cache as that rule, and the same expiry: the copies stored
            // there before this route existed are the ones read offline, so
            // nothing has to move when the app updates.
            urlPattern: /\/docs\/(?:terms|privacy|consumer-health-data)\.html(?:[?#]|$)/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'docs-pages',
              expiration: { maxEntries: 8, maxAgeSeconds: 30 * 24 * 60 * 60 }
            }
          },
          {
            // The pages under docs/ are kept out of the precache above on
            // purpose: precaching them would make every unrelated policy or
            // slide-deck edit re-download the whole install for every user.
            // But with no runtime rule either they were never cached at all,
            // so the Terms and Privacy links in the first-run gate simply
            // failed offline — in the one mode this app tells people it works
            // in. StaleWhileRevalidate is the fit: a reader gets the stored
            // copy immediately, and the background refresh means an amended
            // policy reaches them on the next visit without the page ever
            // being unavailable in between.
            urlPattern: /\/docs\//,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'docs-pages',
              expiration: { maxEntries: 8, maxAgeSeconds: 30 * 24 * 60 * 60 }
            }
          },
          {
            // Excluded from the precache above, so cache them the first time
            // someone actually opens a docs/ page. This rule covers the font
            // files only — the pages that use them are handled by the docs/
            // rule above.
            urlPattern: /\/fonts\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'webfonts',
              expiration: { maxEntries: 8, maxAgeSeconds: 365 * 24 * 60 * 60 }
            }
          }
        ]
      }
    })
  ]
})
