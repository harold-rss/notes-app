// Tiny promise wrapper around IndexedDB, the browser's on-device database.
// Stores: notes (by id), assets (images, by name), meta (key/value settings).

const DB_NAME = 'notes-app';
const DB_VERSION = 1;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('notes', { keyPath: 'id' });
        db.createObjectStore('assets', { keyPath: 'name' });
        db.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function done(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name, mode = 'readonly') {
  return (await open()).transaction(name, mode).objectStore(name);
}

export const db = {
  async all(name) { return done((await store(name)).getAll()); },
  async get(name, key) { return done((await store(name)).get(key)); },
  async put(name, value, key) { return done((await store(name, 'readwrite')).put(value, key)); },
  async del(name, key) { return done((await store(name, 'readwrite')).delete(key)); },

  // Write many records in one transaction (much faster for big pulls).
  async putMany(name, values) {
    const tx = (await open()).transaction(name, 'readwrite');
    const s = tx.objectStore(name);
    for (const v of values) s.put(v);
    return new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
  },

  meta: {
    get: (key) => db.get('meta', key),
    set: (key, value) => db.put('meta', value, key),
  },

  async wipe() {
    for (const name of ['notes', 'assets', 'meta']) await done((await store(name, 'readwrite')).clear());
  },
};
