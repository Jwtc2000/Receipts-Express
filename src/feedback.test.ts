import { expect, it, vi } from 'vitest'
import { feedbackHref } from './feedback'

it('opens an email that says the version and nothing else', () => {
  vi.stubGlobal('__APP_VERSION__', '9.9.9')
  expect(feedbackHref()).toBe('mailto:feedback@fareleaf.com?subject=Fareleaf%20feedback%20(version%209.9.9)')
})
