import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PDFJS_DIR, TESSERACT_DIR } from './engineDirs'

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf-8')

interface LockEntry {
  version?: string
  license?: string
  dev?: boolean
}

const lock = JSON.parse(read('package-lock.json')) as { packages: Record<string, LockEntry> }
const notices = read('THIRD_PARTY_NOTICES.md')

const installed = (name: string) => lock.packages[`node_modules/${name}`]

/*
 * Fareleaf's own license is Apache 2.0 with a condition that nobody else may
 * sell it. Licenses in the GPL family forbid adding a restriction like that
 * to a work that contains their code, so a single package under one of them
 * would leave the app with no terms it could be distributed under. Nothing
 * checked this: every package was acceptable only because nobody had added
 * one that was not.
 *
 * The list is the licenses that allow it and are in use, plus their closest
 * relatives. Anything else fails here and is decided on purpose. See
 * "What helps" in CONTRIBUTING.md.
 */
const ACCEPTED = ['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'Zlib', 'Apache-2.0']

// Development packages whose files are served all the same: the two webfonts
// that scripts/copy-font-assets.mjs copies, with their license text beside
// them (THIRD_PARTY_NOTICES.md, section 7).
const SHIPPED_DEVELOPMENT_PACKAGES: Record<string, string> = {
  '@fontsource-variable/inter': 'OFL-1.1',
  '@fontsource-variable/outfit': 'OFL-1.1',
}

/** "A OR B" passes when one side does. "A AND B" needs both. */
function acceptable(expression: string): boolean {
  const bare = expression.trim().replace(/^\((.*)\)$/, '$1')
  // Brackets inside brackets: read that one by hand and name it above.
  if (/[()]/.test(bare)) return false
  return bare
    .split(/\s+OR\s+/)
    .some((option) => option.split(/\s+AND\s+/).every((id) => ACCEPTED.includes(id.trim())))
}

describe('licenses of the packages that ship', () => {
  it('reads "OR" and "AND" the way the license expressions mean them', () => {
    expect(acceptable('MIT')).toBe(true)
    expect(acceptable('(MPL-2.0 OR Apache-2.0)')).toBe(true)
    expect(acceptable('(MIT AND Zlib)')).toBe(true)
    expect(acceptable('GPL-3.0-or-later')).toBe(false)
    expect(acceptable('(MIT AND GPL-2.0-only)')).toBe(false)
    expect(acceptable('LGPL-2.1-only OR GPL-3.0-only')).toBe(false)
    expect(acceptable('(MIT OR (Apache-2.0 AND GPL-3.0-only))')).toBe(false)
    expect(acceptable('SEE LICENSE IN LICENSE')).toBe(false)
  })

  it('every production package declares a license that allows the no-selling condition', () => {
    const production = Object.entries(lock.packages).filter(([path, entry]) => path !== '' && !entry.dev)
    // If the lock file changes shape and nothing is found, say so here.
    expect(production.length).toBeGreaterThan(40)
    const refused = production
      .filter(([, entry]) => !entry.license || !acceptable(entry.license))
      .map(([path, entry]) => `${path}: ${entry.license ?? 'no license declared'}`)
    expect(refused).toEqual([])
  })

  it('the two webfonts are under the SIL Open Font License', () => {
    for (const [name, license] of Object.entries(SHIPPED_DEVELOPMENT_PACKAGES)) {
      expect(installed(name)?.license, name).toBe(license)
    }
  })
})

/*
 * THIRD_PARTY_NOTICES.md says every version in it is the version as
 * installed, and it ships to every user. Nothing held it to that: an update
 * moved Inter and Outfit to 5.3.2 and 5.3.1 while the file went on saying
 * 5.3.0, and it named an engine folder the build no longer makes.
 *
 * When this fails after an update, read the package's copyright line again
 * before changing the number. The file quotes each one word for word:
 *
 *   grep -im1 copyright node_modules/<pkg>/LICEN[CS]E*
 */
describe('THIRD_PARTY_NOTICES.md', () => {
  /** Every row of every table that has a Version column, as package names and the version. */
  function listedVersions(): { names: string[]; version: string }[] {
    const rows: { names: string[]; version: string }[] = []
    let header: string[] | null = null
    for (const line of notices.split('\n')) {
      if (!line.startsWith('|')) {
        header = null
        continue
      }
      const cells = line.split('|').slice(1).map((cell) => cell.trim())
      if (!header) {
        header = cells
        continue
      }
      const versionAt = header.indexOf('Version')
      if (versionAt === -1 || /^-+$/.test(cells[0])) continue
      // The fonts table names the family first and the package second.
      const nameAt = Math.max(header.indexOf('Package'), 0)
      rows.push({ names: cells[nameAt].split(',').map((name) => name.trim()), version: cells[versionAt] })
    }
    return rows
  }

  it('lists every package at its installed version', () => {
    const rows = listedVersions()
    // If the tables change shape and nothing is found, say so here.
    expect(rows.length).toBeGreaterThan(30)
    const stale = rows.flatMap(({ names, version }) =>
      names
        .filter((name) => installed(name)?.version !== version)
        .map((name) => `${name}: listed at ${version}, installed at ${installed(name)?.version ?? 'nothing'}`),
    )
    expect(stale).toEqual([])
  })

  it('names the two engine folders the build makes', () => {
    for (const folder of [PDFJS_DIR, TESSERACT_DIR]) {
      expect(notices.includes(`\`${folder}/\``), `the file does not name ${folder}/`).toBe(true)
    }
  })
})
