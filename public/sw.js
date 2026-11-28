// Deliberately caches nothing.
//
// This was an offline shell that cached index.html and the bundles. That is exactly how a stale
// build survives a deploy: the worker answers from its cache before the network is consulted, and
// "everyone is on the same build" becomes false while it looks true. It stays registered so the
// browser stops logging a MIME error, and lets every request reach the network.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', () => {})
