const FEEDBACK_EMAIL = 'feedback@fareleaf.com'

/**
 * Opens an email in the person's own mail app. It carries the app's version
 * and nothing else: the app itself sends nothing.
 */
export function feedbackHref(): string {
  return `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(`Fareleaf feedback (version ${__APP_VERSION__})`)}`
}
