const DB_NAME = 'cubebox-glb-cache';
const DB_VERSION = 1;
const STORE_NAME = 'assets';
const MAX_CACHE_BYTES = 500 * 1024 * 1024; // 500 MB LRU budget

interface CachedRecord {
  key: string;
  data: ArrayBuffer;
  sizeBytes: number;
  lastAccessedAt: number;
}

export interface CacheStats {
  totalBytes: number;
  entryCount: number;
  cachedKeys: Set<string>;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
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
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
            store.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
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

export async function getCachedGlb(key: string): Promise<ArrayBuffer | null> {
  const db = await openCacheDb();
  if (!db) return null;

  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const record = (await idbRequest(store.get(key))) as CachedRecord | undefined;
    if (!record || !(record.data instanceof ArrayBuffer)) {
      return null;
    }
    record.lastAccessedAt = Date.now();
    store.put(record);
    await txDone(tx);
    // Return a fresh copy so callers transferring/detaching buffers won't corrupt stored state
    return record.data.slice(0);
  } catch {
    return null;
  }
}

export async function putCachedGlb(key: string, buffer: ArrayBuffer): Promise<void> {
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_CACHE_BYTES) {
    return;
  }
  const db = await openCacheDb();
  if (!db) return;

  try {
    // Evict least-recently-used entries if adding this asset would exceed MAX_CACHE_BYTES
    const listTx = db.transaction(STORE_NAME, 'readonly');
    const listStore = listTx.objectStore(STORE_NAME);
    const entries: Array<{ key: string; sizeBytes: number; lastAccessedAt: number }> = [];

    await new Promise<void>((resolve, reject) => {
      const cursorReq = listStore.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) {
          resolve();
          return;
        }
        const val = cursor.value as CachedRecord;
        if (val.key !== key) {
          entries.push({
            key: val.key,
            sizeBytes: val.sizeBytes || val.data?.byteLength || 0,
            lastAccessedAt: val.lastAccessedAt || 0,
          });
        }
        cursor.continue();
      };
      cursorReq.onerror = () => reject(cursorReq.error);
    });

    entries.sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
    let projectedTotal =
      entries.reduce((sum, item) => sum + item.sizeBytes, 0) + buffer.byteLength;
    const keysToEvict: string[] = [];

    for (const item of entries) {
      if (projectedTotal <= MAX_CACHE_BYTES) break;
      keysToEvict.push(item.key);
      projectedTotal -= item.sizeBytes;
    }

    const writeTx = db.transaction(STORE_NAME, 'readwrite');
    const writeStore = writeTx.objectStore(STORE_NAME);
    for (const oldKey of keysToEvict) {
      writeStore.delete(oldKey);
    }

    const record: CachedRecord = {
      key,
      data: buffer.slice(0),
      sizeBytes: buffer.byteLength,
      lastAccessedAt: Date.now(),
    };
    writeStore.put(record);
    await txDone(writeTx);
  } catch {
    // QuotaExceededError or private-mode restrictions should fail silently
  }
}

export async function deleteCachedGlb(key: string): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(key);
    await txDone(tx);
  } catch {
    // Ignore deletion errors
  }
}

export async function clearAllCachedGlbs(): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    await txDone(tx);
  } catch {
    // Ignore clear errors
  }
}

export async function getCacheStats(): Promise<CacheStats> {
  const cachedKeys = new Set<string>();
  const db = await openCacheDb();
  if (!db) {
    return { totalBytes: 0, entryCount: 0, cachedKeys };
  }

  try {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    let totalBytes = 0;

    await new Promise<void>((resolve, reject) => {
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) {
          resolve();
          return;
        }
        const val = cursor.value as CachedRecord;
        cachedKeys.add(val.key);
        totalBytes += val.sizeBytes || val.data?.byteLength || 0;
        cursor.continue();
      };
      cursorReq.onerror = () => reject(cursorReq.error);
    });

    return { totalBytes, entryCount: cachedKeys.size, cachedKeys };
  } catch {
    return { totalBytes: 0, entryCount: 0, cachedKeys };
  }
}
