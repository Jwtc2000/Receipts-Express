import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { LEAF_PATH, STEM_PATH, VEINS_PATH, WORDMARK_PATH } from './pdfLogo'

it('draws the same logo in the PDF as in the app header', () => {
  const header = readFileSync(new URL('./components/LogoTitle.tsx', import.meta.url), 'utf-8')
  for (const path of [LEAF_PATH, VEINS_PATH, STEM_PATH, WORDMARK_PATH]) expect(header).toContain(`"${path}"`)
})
