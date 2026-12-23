import { afterEach, describe, expect, it, vi } from 'vitest'
import { build } from 'vite'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The app is served at two addresses from two builds: fareleaf.com at the root
// of its domain (wrangler.jsonc) and the original GitHub Pages address under
// /Receipts-Express/. An install is recognised by its manifest id, so neither
// id may change once people have installed from that address.
describe('builds for the two addresses', () => {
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
    // A shared link shows a picture only if the address in the page is a real file.
    const page = readFileSync(join(outDir, 'index.html'), 'utf-8')
    const image = /property="og:image" content="https:\/\/fareleaf\.com\/([^"]+)"/.exec(page)?.[1]
    expect(image && existsSync(join(outDir, image))).toBe(true)
  }, 30_000)

  it('GitHub Pages: the original id, and no Cloudflare files', async () => {
    const manifest = await buildFor('/Receipts-Express/')
    expect(manifest.id).toBe('/Receipts-Express/')
    expect(manifest.start_url).toBe('/Receipts-Express/')
    expect(existsSync(join(outDir, '_headers'))).toBe(false)
    expect(existsSync(join(outDir, '_redirects'))).toBe(false)
  }, 30_000)
})
