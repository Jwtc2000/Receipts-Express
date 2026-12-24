import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { build } from 'vite'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The app is served from fareleaf.com, at the root of its domain
// (wrangler.jsonc). It can also be built for a path, as it was at its first
// address, /Receipts-Express/ on GitHub Pages; bringing that address back needs
// the same id. An install is recognised by its manifest id, so neither may change.
describe('builds for a domain and for a path', () => {
  let outDir = ''

  async function buildFor(basePath: string | undefined) {
    outDir = mkdtempSync(join(tmpdir(), 'hosting-build-'))
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('BASE_PATH', basePath)
    vi.resetModules()
    await build({ logLevel: 'silent', build: { outDir, emptyOutDir: true } })
    return JSON.parse(readFileSync(join(outDir, 'manifest.webmanifest'), 'utf-8'))
  }

  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(outDir, { recursive: true, force: true })
  })

  it('fareleaf.com: root id, start page rewrite and response headers', async () => {
    const manifest = await buildFor(undefined)
    expect(manifest.id).toBe('/')
    expect(manifest.start_url).toBe('/')
    expect(readFileSync(join(outDir, '_redirects'), 'utf-8')).toBe('/ /index.html 200\n')
    const headers = readFileSync(join(outDir, '_headers'), 'utf-8')
    expect(headers).toContain("frame-ancestors 'none'")
    // The service worker has no policy but this one.
    expect(headers).toMatch(/^\/\*\n {2}Content-Security-Policy: connect-src 'self';/)
    expect(headers).toContain('Strict-Transport-Security: max-age=')
    // The license has curly quotes and the notices have dashes. Sent without a
    // character set, a browser shows stray characters in their place.
    expect(headers).toContain('\n/LICENSE.txt\n  Content-Type: text/plain; charset=utf-8\n')
    expect(headers).toContain('\n/THIRD_PARTY_NOTICES.md\n  Content-Type: text/markdown; charset=utf-8\n')
    // A shared link shows a picture only if the address in the page is a real file.
    const page = readFileSync(join(outDir, 'index.html'), 'utf-8')
    const image = /property="og:image" content="https:\/\/fareleaf\.com\/([^"]+)"/.exec(page)?.[1]
    expect(image && existsSync(join(outDir, image))).toBe(true)
  }, 30_000)

  it('under a path: the original id, and no Cloudflare files', async () => {
    const manifest = await buildFor('/Receipts-Express/')
    expect(manifest.id).toBe('/Receipts-Express/')
    expect(manifest.start_url).toBe('/Receipts-Express/')
    expect(existsSync(join(outDir, '_headers'))).toBe(false)
    expect(existsSync(join(outDir, '_redirects'))).toBe(false)
  }, 30_000)
})

describe('the build for the old address', () => {
  let outDir = ''
  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'old-address-'))
    vi.stubEnv('NODE_ENV', 'production')
    await build({
      configFile: fileURLToPath(new URL('../vite.old-address.config.ts', import.meta.url)),
      logLevel: 'silent',
      build: { outDir, emptyOutDir: true },
    })
  }, 30_000)
  afterAll(() => {
    vi.unstubAllEnvs()
    rmSync(outDir, { recursive: true, force: true })
  })

  // Installed copies only ever look here for a new version.
  it('has a worker at the address of the old one that the update banner can start', () => {
    const sw = readFileSync(join(outDir, 'sw.js'), 'utf-8')
    expect(sw).toContain('SKIP_WAITING')
    expect(sw).not.toMatch(/addEventListener\('fetch'/)
  })

  it('answers every old link with the same page', () => {
    const page = readFileSync(join(outDir, 'index.html'), 'utf-8')
    expect(page).toContain('src="/Receipts-Express/assets/')
    for (const copy of ['404.html', 'docs/privacy.html', 'docs/terms.html', 'docs/consumer-health-data.html', 'docs/pilot-deck.html'])
      expect(readFileSync(join(outDir, copy), 'utf-8'), copy).toBe(page)
  })
})
