import { useEffect, useState, type ReactNode } from 'react'
import { hasSavedReports, mayBeNewVisitor } from '../welcome'
import { scrollToTop } from '../scroller'
import Welcome from './Welcome'

/**
 * Shows the welcome page to someone who has never used the app, and the app,
 * with its terms, to everyone else. The app is not mounted behind the page:
 * nobody has agreed to anything yet, and there is nothing there to see.
 */
export default function WelcomeGate({ children }: { children: ReactNode }) {
  const [stage, setStage] = useState<'checking' | 'welcome' | 'app'>(() => (mayBeNewVisitor() ? 'checking' : 'app'))

  useEffect(() => {
    if (stage !== 'checking') return
    let cancelled = false
    void hasSavedReports().then((has) => {
      if (!cancelled) setStage(has ? 'app' : 'welcome')
    })
    return () => {
      cancelled = true
    }
  }, [stage])

  if (stage === 'checking') return null
  if (stage === 'welcome') {
    return (
      <Welcome
        onStart={() => {
          scrollToTop()
          setStage('app')
        }}
      />
    )
  }
  return children
}
