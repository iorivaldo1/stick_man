const DB_NAME = 'cubebox-model-thumbnails';
const DB_VERSION = 1;
const STORE_NAME = 'thumbnails';

interface ThumbnailRecord {
  key: string;
  dataUrl: string;
  updatedAt: number;
}

// Fast in-memory layer so reopening the picker is synchronous-feel
const memoryCache = new Map<string, string>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openThumbnailDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export function getMemoryCachedThumbnail(key: string): string | null {
  return memoryCache.get(key) ?? null;
}

export async function getCachedThumbnail(key: string): Promise<string | null> {
  const mem = memoryCache.get(key);
  if (mem) return mem;

  const db = await openThumbnailDb();
  if (!db) return null;

  try {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const record = (await idbRequest(tx.objectStore(STORE_NAME).get(key))) as
      | ThumbnailRecord
      | undefined;
    if (record && typeof record.dataUrl === 'string' && record.dataUrl.startsWith('data:image/')) {
      memoryCache.set(key, record.dataUrl);
      return record.dataUrl;
    }
    return null;
  } catch {
    return null;
  }
}

export async function putCachedThumbnail(key: string, dataUrl: string): Promise<void> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return;
  memoryCache.set(key, dataUrl);

  const db = await openThumbnailDb();
  if (!db) return;

  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const record: ThumbnailRecord = {
      key,
      dataUrl,
      updatedAt: Date.now(),
    };
    tx.objectStore(STORE_NAME).put(record);
    await txDone(tx);
  } catch {
    // Ignore quota or private browsing errors gracefully
  }
}

export async function deleteCachedThumbnail(key: string): Promise<void> {
  memoryCache.delete(key);
  const db = await openThumbnailDb();
  if (!db) return;

  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(key);
    await txDone(tx);
  } catch {
    // Ignore deletion errors
  }
}

export async function clearAllCachedThumbnails(): Promise<void> {
  memoryCache.clear();
  const db = await openThumbnailDb();
  if (!db) return;

  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    await txDone(tx);
  } catch {
    // Ignore clear errors
  }
}
