/**
 * Lightweight IndexedDB cache with lastAccess + idle TTL eviction.
 * Used by Files (dir listings / LQIP thumbs) and other dashboard pages.
 */
(function (global) {
  const DB_NAME = 'maximus-page-cache';
  const DB_VER = 1;
  const STORE = 'entries';
  const DEFAULT_IDLE_MS = 24 * 60 * 60 * 1000;

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error('no indexedDB'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const os = db.createObjectStore(STORE, { keyPath: 'key' });
          os.createIndex('lastAccess', 'lastAccess', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('idb open failed'));
    });
    return dbPromise;
  }

  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('aborted'));
    });
  }

  async function get(key) {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  async function set(key, value, extra = {}) {
    try {
      const db = await openDb();
      const row = {
        key,
        value,
        lastAccess: Date.now(),
        ...extra,
      };
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(row);
      await txDone(tx);
      return true;
    } catch {
      return false;
    }
  }

  async function touch(key) {
    const row = await get(key);
    if (!row) return false;
    row.lastAccess = Date.now();
    try {
      const db = await openDb();
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(row);
      await txDone(tx);
      return true;
    } catch {
      return false;
    }
  }

  async function del(key) {
    try {
      const db = await openDb();
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(key);
      await txDone(tx);
      return true;
    } catch {
      return false;
    }
  }

  /** Delete entries whose lastAccess is older than idleMs (default 24h). */
  async function evictStale(idleMs = DEFAULT_IDLE_MS, prefix = '') {
    try {
      const db = await openDb();
      const cutoff = Date.now() - idleMs;
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      await new Promise((resolve, reject) => {
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) {
            resolve();
            return;
          }
          const row = cursor.value;
          if ((!prefix || String(row.key).startsWith(prefix)) && (row.lastAccess || 0) < cutoff) {
            cursor.delete();
          }
          cursor.continue();
        };
        req.onerror = () => reject(req.error);
      });
      await txDone(tx);
      return true;
    } catch {
      return false;
    }
  }

  global.PageCache = {
    DEFAULT_IDLE_MS,
    get,
    set,
    touch,
    del,
    evictStale,
  };
})(typeof window !== 'undefined' ? window : globalThis);
