// Replaces the app's service worker at the address the app has left. Installed
// copies look for a new version at this exact URL, so this file has to stay
// here: it is how they find out about the move. It answers no requests, so
// once it takes over the next page comes from the network, and that page
// (src/oldAddress.ts) unregisters it.
//
// It waits like any new version of the app does, until the person presses
// Refresh or the app has been closed, so it never interrupts an unsaved receipt.
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting()
})
