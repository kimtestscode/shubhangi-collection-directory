const DB_NAME = 'sc-share-target-db';
const STORE_NAME = 'shared-files';

function openDb(): Promise<IDBDatabase> {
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

export async function consumeSharedFiles(): Promise<File[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const items: Array<{ file: File }> = await new Promise((resolve, reject) => {
      const getReq = store.getAll();
      getReq.onsuccess = () => resolve(getReq.result || []);
      getReq.onerror = () => reject(getReq.error);
    });
    store.clear();
    return items.map((i) => i.file).filter(Boolean);
  } catch {
    return [];
  }
}
