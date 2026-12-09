// Minimal service worker so Phonon can be installed as an app. Nothing is cached: data stays on the server.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
