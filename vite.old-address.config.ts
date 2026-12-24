import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

// The page that replaced the app on GitHub Pages, its first address
// (`npm run build:old-address`; the app itself is built by vite.config.ts).

// Served in place of every page people may have a link to. GitHub Pages
// answers any other path with 404.html.
const COPIES = [
  '404.html',
  'docs/privacy.html',
  'docs/terms.html',
  'docs/consumer-health-data.html',
  'docs/pilot-deck.html',
]

function copiesPlugin(): Plugin {
  let outDir = ''
  return {
    name: 'old-address-copies',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      for (const copy of COPIES) {
        mkdirSync(dirname(resolve(outDir, copy)), { recursive: true })
        copyFileSync(resolve(outDir, 'index.html'), resolve(outDir, copy))
      }
    },
  }
}

export default defineConfig({
  root: fileURLToPath(new URL('./old-address', import.meta.url)),
  // Absolute, because the same page is served from several folders.
  base: process.env.BASE_PATH ?? '/Receipts-Express/',
  build: { outDir: '../dist-old-address', emptyOutDir: true },
  plugins: [copiesPlugin()],
})
