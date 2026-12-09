/* CRM — storage layer.
 * The ONLY module that touches browser storage. All app code uses this interface:
 *   await storage.init(collections, {dbName})     open one workspace database (creates missing object stores)
 *   storage.list(collection) -> array (synchronous, from in-memory cache)
 *   storage.get(collection, id) -> record | undefined
 *   await storage.put(collection, record) / putMany(collection, records)
 *   await storage.delete(collection, id) / deleteMany(collection, ids)
 *   await storage.clear(collection?)               (no arg = everything in this workspace)
 *   await storage.addCollections([names])          (custom record types: creates stores on the fly)
 *   storage.subscribe(collection | '*', cb) -> unsubscribe fn
 *   storage.registry.*                             workspace registry (database "crm-workspaces")
 *   await storage.databaseExists(name) / deleteDatabase(name) / peek(dbName, collection)
 * Backends: gifos.db when the page is a GifOS app (IndexedDB and localStorage are disabled
 * in that sandbox; gifos.db is what the GIF keeps, including across a remix), otherwise
 * IndexedDB, otherwise an in-memory fallback. Swap by writing another backend with
 * the same async methods: getAll(c), putMany(c, recs), deleteMany(c, ids), clear(c), ensureStores(names), close().
 * Records are cloned on write; treat records returned by list/get as read-only.
 * On GifOS each workspace database is a prefix of collection names (`dbName__store`), because
 * gifos.db has collections, not separate databases. The registry uses the same prefix.
 */
(function (NC) {
  'use strict';
  const LEGACY_DB = 'nano-crm';
  const REGISTRY_DB = 'crm-workspaces';

  function openRaw(name, version, upgrade) {
    return new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) return reject(new Error('IndexedDB not available'));
      let req;
      try { req = version ? indexedDB.open(name, version) : indexedDB.open(name); } catch (e) { return reject(e); }
      req.onupgradeneeded = () => { if (upgrade) upgrade(req.result); };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('IndexedDB blocked: close other tabs of this app and reload'));
      req.onsuccess = () => resolve(req.result);
    });
  }
  /** Open a database making sure every named object store exists (bumps the version only when a store is missing). */
  async function openWithStores(name, stores) {
    let db = await openRaw(name, null, (d) => { for (const s of stores) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }); });
    const missing = stores.filter((s) => !db.objectStoreNames.contains(s));
    if (missing.length) {
      const v = db.version + 1; db.close();
      db = await openRaw(name, v, (d) => { for (const s of stores) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }); });
    }
    db.onversionchange = () => db.close();
    return db;
  }
  function tx(db, c, mode, fn) {
    return new Promise((res, rej) => {
      const t = db.transaction(c, mode); const s = t.objectStore(c); let out;
      const r = fn(s); if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('aborted'));
    });
  }

  async function idbBackend(name, collections) {
    let db = await openWithStores(name, collections);
    return {
      kind: 'indexeddb', name,
      getAll: (c) => tx(db, c, 'readonly', (s) => s.getAll()),
      putMany: (c, recs) => tx(db, c, 'readwrite', (s) => { for (const r of recs) s.put(r); }),
      deleteMany: (c, ids) => tx(db, c, 'readwrite', (s) => { for (const id of ids) s.delete(id); }),
      clear: (c) => tx(db, c, 'readwrite', (s) => s.clear()),
      async ensureStores(names) { const miss = names.filter((n) => !db.objectStoreNames.contains(n)); if (!miss.length) return; const all = [...db.objectStoreNames, ...miss]; db.close(); db = await openWithStores(name, all); },
      close() { db.close(); },
    };
  }

  function memoryBackend(name) {
    const m = {};
    const st = (c) => (m[c] = m[c] || new Map());
    return {
      kind: 'memory', name,
      getAll: async (c) => Array.from(st(c).values()),
      putMany: async (c, recs) => { for (const r of recs) st(c).set(r.id, r); },
      deleteMany: async (c, ids) => { for (const id of ids) st(c).delete(id); },
      clear: async (c) => st(c).clear(),
      ensureStores: async () => {},
      close() {},
    };
  }

  // GifOS sandbox: one flat collection space inside the app GIF. Prefix keeps workspaces apart.
  // The guide says an undeclared collection does not sync, and "private" is the default
  // ("an invite shares NOTHING unless you declare it"). Extra workspaces (crm-<id>) and
  // custom types therefore use their own dbName__store names without a manifest entry.
  // capabilities.multiplayer is false, so declared collections do not sync either.
  const GIFOS_INDEX = '__collections';
  function gifosHost() {
    try { const g = globalThis.gifos; if (g && typeof g.db === 'function') return g; } catch (e) { /* not in GifOS */ }
    return null;
  }
  const gifosHandles = new Map();
  function gifosHandle(key) {
    let h = gifosHandles.get(key);
    if (!h) { h = gifosHost().db(key); gifosHandles.set(key, h); }
    return h;
  }
  function storeKey(dbName, store) { return dbName + '__' + store; }
  async function gifosRows(dbName, store) {
    const rows = await gifosHandle(storeKey(dbName, store)).getAll();
    return (Array.isArray(rows) ? rows : []).map((r) => NC.util.clone(r));
  }
  async function rememberStore(dbName, store) {
    await gifosHandle(GIFOS_INDEX).put({ id: storeKey(dbName, store), db: dbName, store });
  }
  function gifosBackend(name) {
    const known = new Set();
    async function track(c) { if (known.has(c)) return; known.add(c); await rememberStore(name, c); }
    return {
      kind: 'gifos.db', name,
      getAll: async (c) => { await track(c); return gifosRows(name, c); },
      putMany: async (c, recs) => { await track(c); const h = gifosHandle(storeKey(name, c)); for (const r of recs) await h.put(r); },
      deleteMany: async (c, ids) => { const h = gifosHandle(storeKey(name, c)); for (const id of ids) await h.delete(id); },
      clear: async (c) => { const h = gifosHandle(storeKey(name, c)); for (const r of await gifosRows(name, c)) await h.delete(r.id); },
      ensureStores: async (names) => { for (const n of names) await track(n); },
      close() {},
    };
  }
  async function gifosDeleteDatabase(name) {
    const idx = gifosHandle(GIFOS_INDEX);
    const rows = await idx.getAll();
    for (const row of rows || []) {
      if (!row || row.db !== name) continue;
      const h = gifosHandle(row.id);
      for (const r of (await h.getAll()) || []) if (r && r.id != null) await h.delete(r.id);
      await idx.delete(row.id);
    }
  }

  let cache = {};
  const subs = new Map(); // collection -> Set(cb)
  let backend = null;
  let collections = [];
  let pending = new Set();
  let flushScheduled = false;
  let memoryMode = false;

  function emit(c) {
    pending.add(c);
    if (flushScheduled) return;
    flushScheduled = true;
    queueMicrotask(() => {
      const changed = pending; pending = new Set(); flushScheduled = false;
      const called = new Set();
      for (const col of changed) {
        for (const cb of subs.get(col) || []) if (!called.has(cb)) { called.add(cb); try { cb(col); } catch (e) { console.error(e); } }
      }
      for (const cb of subs.get('*') || []) if (!called.has(cb)) { called.add(cb); try { cb([...changed]); } catch (e) { console.error(e); } }
    });
  }
  function need(c) { if (!cache[c]) throw new Error('Unknown collection: ' + c); return cache[c]; }

  // ---------- Registry (list of workspaces) ----------
  const memRegistry = new Map();
  let regDb = null;
  async function reg() {
    if (memoryMode) return null;
    if (gifosHost()) return { kind: 'gifos' };
    if (!regDb) { try { regDb = await openWithStores(REGISTRY_DB, ['workspaces', 'meta']); regDb.onversionchange = () => { if (regDb) regDb.close(); regDb = null; }; } catch (e) { console.warn('Registry unavailable, using memory:', e); memoryMode = true; return null; } }
    return regDb;
  }
  const registry = {
    async list() {
      const db = await reg();
      if (!db) return [...memRegistry.values()];
      if (db.kind === 'gifos') return gifosRows(REGISTRY_DB, 'workspaces');
      return tx(db, 'workspaces', 'readonly', (s) => s.getAll());
    },
    async get(id) { return (await registry.list()).find((w) => w.id === id); },
    async put(w) {
      const db = await reg();
      if (!db) { memRegistry.set(w.id, w); return w; }
      if (db.kind === 'gifos') { await rememberStore(REGISTRY_DB, 'workspaces'); await gifosHandle(storeKey(REGISTRY_DB, 'workspaces')).put(NC.util.clone(w)); return w; }
      await tx(db, 'workspaces', 'readwrite', (s) => { s.put(w); }); return w;
    },
    async delete(id) {
      const db = await reg();
      if (!db) { memRegistry.delete(id); return; }
      if (db.kind === 'gifos') { await gifosHandle(storeKey(REGISTRY_DB, 'workspaces')).delete(id); return; }
      await tx(db, 'workspaces', 'readwrite', (s) => { s.delete(id); });
    },
    async getMeta(key) {
      const db = await reg();
      if (!db) return memRegistry.get('meta:' + key);
      if (db.kind === 'gifos') { const r = (await gifosRows(REGISTRY_DB, 'meta')).find((x) => x.id === key); return r ? r.value : undefined; }
      const r = await tx(db, 'meta', 'readonly', (s) => s.get(key)); return r ? r.value : undefined;
    },
    async setMeta(key, value) {
      const db = await reg();
      if (!db) { memRegistry.set('meta:' + key, value); return; }
      if (db.kind === 'gifos') { await rememberStore(REGISTRY_DB, 'meta'); await gifosHandle(storeKey(REGISTRY_DB, 'meta')).put({ id: key, value }); return; }
      await tx(db, 'meta', 'readwrite', (s) => { s.put({ id: key, value }); });
    },
  };

  const storage = {
    LEGACY_DB, REGISTRY_DB,
    get backendKind() { return backend ? backend.kind : 'none'; },
    get onGifOS() { return !!(backend && backend.kind === 'gifos.db'); },
    get dbName() { return backend ? backend.name : null; },
    get memoryMode() { return memoryMode; },
    setMemory(on) { memoryMode = !!on; },
    async init(cols, opts = {}) {
      if (backend) { backend.close(); backend = null; }
      memoryMode = !!opts.memory || memoryMode;
      collections = cols.slice(); cache = {};
      const name = opts.dbName || LEGACY_DB;
      if (!memoryMode && gifosHost()) {
        try { backend = gifosBackend(name); } catch (e) { console.warn('GifOS storage failed, trying IndexedDB:', e); }
      }
      if (!memoryMode && !backend) {
        try { backend = await idbBackend(name, collections); } catch (e) { console.warn('Falling back to in-memory storage:', e); memoryMode = true; }
      }
      if (!backend) backend = memoryBackend(name);
      for (const c of collections) {
        const rows = await backend.getAll(c);
        cache[c] = new Map(rows.map((r) => [r.id, r]));
      }
      for (const c of collections) emit(c);
    },
    async addCollections(names) {
      const add = names.filter((n) => !cache[n]); if (!add.length) return;
      await backend.ensureStores([...collections, ...add]);
      for (const c of add) { collections.push(c); cache[c] = new Map((await backend.getAll(c)).map((r) => [r.id, r])); }
    },
    collections: () => collections.slice(),
    has: (c) => !!cache[c],
    list(c) { return Array.from(need(c).values()); },
    count(c) { return need(c).size; },
    get(c, id) { return id == null ? undefined : need(c).get(id); },
    async put(c, rec) { return storage.putMany(c, [rec]).then(() => need(c).get(rec.id)); },
    async putMany(c, recs) {
      if (!recs.length) return;
      const m = need(c);
      const copies = recs.map((r) => { if (!r || !r.id) throw new Error('Record needs an id'); return NC.util.clone(r); });
      for (const r of copies) m.set(r.id, r);
      emit(c);
      await backend.putMany(c, copies);
    },
    async delete(c, id) { return storage.deleteMany(c, [id]); },
    async deleteMany(c, ids) {
      if (!ids.length) return;
      const m = need(c); for (const id of ids) m.delete(id);
      emit(c);
      await backend.deleteMany(c, ids);
    },
    async clear(c) {
      const list = c ? [c] : collections;
      for (const col of list) { need(col).clear(); emit(col); await backend.clear(col); }
    },
    subscribe(c, cb) {
      if (!subs.has(c)) subs.set(c, new Set());
      subs.get(c).add(cb);
      return () => subs.get(c).delete(cb);
    },
    registry,
    /** Does a database exist (and contain the given store with at least one record)? Never creates it if the browser can tell. */
    async peek(dbName, store) {
      if (memoryMode) return 0;
      if (gifosHost()) { try { return (await gifosRows(dbName, store)).length; } catch (e) { return 0; } }
      if (!globalThis.indexedDB) return 0;
      if (indexedDB.databases) { const dbs = await indexedDB.databases(); if (!dbs.some((d) => d.name === dbName)) return 0; }
      const db = await openRaw(dbName, null, null);
      try { if (!db.objectStoreNames.contains(store)) return 0; return await tx(db, store, 'readonly', (s) => s.count()); } finally { db.close(); }
    },
    async deleteDatabase(name) {
      if (backend && backend.name === name) { backend.close(); backend = null; }
      if (memoryMode) return;
      if (gifosHost()) { await gifosDeleteDatabase(name); return; }
      if (!globalThis.indexedDB) return;
      await new Promise((res, rej) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = res; r.onerror = () => rej(r.error); r.onblocked = res; });
    },
  };

  NC.storage = storage;
})(globalThis.NC = globalThis.NC || {});
