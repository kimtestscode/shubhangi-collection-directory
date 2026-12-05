// Shubhangi Collection Admin Service Worker (Share Target + Install Support)
// Registered only on /admin pages. Never caches API responses.

const DB_NAME = 'sc-share-target-db';
const STORE_NAME = 'shared-files';

function openShareDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function storeSharedFiles(files) {
  const db = await openShareDb();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  const store = tx.objectStore(STORE_NAME);
  store.clear();
  for (const file of files) {
    store.add({ file, createdAt: Date.now() });
  }
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Intercept Android Web Share Target POST to /admin/stock-in?share-target=1
  if (
    event.request.method === 'POST' &&
    url.pathname === '/admin/stock-in' &&
    url.searchParams.get('share-target') === '1'
  ) {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          const files = formData.getAll('media').filter((f) => f && typeof f === 'object');
          if (files.length > 0) {
            await storeSharedFiles(files);
          }
        } catch (err) {
          console.error('[SW] Share target error:', err);
        }
        return Response.redirect('/admin/stock-in?shared=1', 303);
      })()
    );
    return;
  }

  // Never intercept or cache /api/* calls
  if (url.pathname.startsWith('/api/')) {
    return;
  }
});
