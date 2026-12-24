import React, { useEffect, useRef, useState } from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import UpdateBanner from './components/UpdateBanner'
import StorageWarning from './components/StorageWarning'
import GlobalErrorToast from './components/GlobalErrorToast'
import WelcomeGate from './components/WelcomeGate'
import FirstRunNotice from './components/FirstRunNotice'
import ErrorBoundary from './components/ErrorBoundary'
import { needsAcceptance } from './terms'
import { fetchReaderEarly } from './readerSetup'
import { DB_VERSION_CHANGE_EVENT } from './db'
import './styles.css'
import { applySeason } from './season'
import { setUpScroller } from './scroller'

// Holiday decorations, for those who turned them on, before the first paint (src/season.ts).
applySeason()
setUpScroller()

// StorageWarning requests durable storage (navigator.storage.persist) on mount
// and, if it isn't granted and the user has data, warns about the eviction risk.
//
// FirstRunNotice is last so it paints over everything else: it is the one
// overlay that must block, since it is where the Terms are actually accepted.

function Root() {
  const [gateOpen, setGateOpen] = useState(false)
  const behindRef = useRef<HTMLDivElement>(null)

  // Painting over the app is not the same as blocking it: a keyboard user can
  // tab underneath a backdrop, and a screen reader can read straight through
  // it. `inert` is what actually stops that, but it has to be applied to
  // something, and the three overlays mount and unmount on their own schedule,
  // so no existing node means "everything except the gate". This wrapper is
  // that node. display:contents generates no box, so it changes no layout,
  // while inert still applies to the whole subtree beneath it.
  //
  // Toggled on the element rather than passed as a prop. That was needed when
  // React 18's types had no `inert`; React 19's do, and this still works.
  useEffect(() => {
    behindRef.current?.toggleAttribute('inert', gateOpen)
  }, [gateOpen])

  // Once the terms are accepted, get the text reader ready, so that a first
  // scan somewhere without a connection works.
  useEffect(() => {
    if (gateOpen || needsAcceptance()) return
    return fetchReaderEarly()
  }, [gateOpen])

  // A newer copy of the app in another tab needs this tab to let go of the
  // database before it can upgrade it. db.ts has already closed it; this tab
  // cannot keep working without reloading onto the new version.
  useEffect(() => {
    const onVersionChange = () => {
      if (window.confirm('Fareleaf was updated in another tab. Reload this tab to keep using it?')) {
        window.location.reload()
      }
    }
    window.addEventListener(DB_VERSION_CHANGE_EVENT, onVersionChange)
    return () => window.removeEventListener(DB_VERSION_CHANGE_EVENT, onVersionChange)
  }, [])

  return (
    <>
      <div ref={behindRef} style={{ display: 'contents' }}>
        {/* Above the app, not below it. The app column is a full viewport
            tall, so a warning mounted after it sat just past the bottom of
            the screen and was only ever seen by someone who scrolled to the
            end of the page. */}
        <StorageWarning />
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
        <UpdateBanner />
        <GlobalErrorToast />
      </div>
      <FirstRunNotice onOpenChange={setGateOpen} />
    </>
  )
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <WelcomeGate>
      <Root />
    </WelcomeGate>
  </React.StrictMode>,
)
