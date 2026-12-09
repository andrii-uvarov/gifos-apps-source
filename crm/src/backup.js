/* CRM — full JSON backup / restore (lossless), data fingerprint, app+data snapshot.
 * Backups hold one workspace: all collections including its config. "app" is "crm"; old "nano-crm" backups are accepted. */
(function (NC) {
  'use strict';
  const U = NC.util;

  function sortedById(list) { return list.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)); }

  /** Build the backup object (all collections incl. settings and import history). */
  function buildBackup() {
    const collections = {};
    for (const c of NC.db.allCollections()) collections[c] = sortedById(NC.storage.list(c));
    const cfg = NC.config.get();
    return { app: 'crm', schema_version: NC.db.SCHEMA_VERSION, exported_at: U.nowIso(), workspace: { id: cfg.workspace_id, name: cfg.company_name || cfg.app_name, template: cfg.template }, collections };
  }
  /** Fingerprint of the data content (ignores exported_at and settings.last_backup_at, which change on every backup). */
  /** Collections to compare: the fixed ones plus any non-empty custom record type. */
  const fpColls = (collections) => [...NC.db.COLLECTIONS, ...Object.keys(collections).filter((c) => /^ct_/.test(c) && (collections[c] || []).length).sort()];
  function fingerprint(collections) {
    const copy = {};
    for (const c of fpColls(collections)) {
      copy[c] = sortedById(collections[c] || []).map((r) => {
        if (c === 'config') { const s = Object.assign({}, r); delete s.updated_at; delete s.workspace_id; return s; }
        if (c !== 'settings') return r;
        const s = Object.assign({}, r); delete s.last_backup_at; delete s.updated_at; return s;
      });
    }
    return U.hash(U.stableStringify(copy));
  }
  /** Fingerprint of the RECORD collections only (accounts … imports; not settings/config), ignoring the deal keys
   * stage_id / pipeline_id added by migration 1 → 2. Equal for an old Nano backup and the same data after restore. */
  const RECORD_COLLECTIONS = ['accounts', 'contacts', 'deals', 'tasks', 'notes', 'trials', 'products', 'imports'];
  function recordFingerprint(collections) {
    const copy = {};
    for (const c of RECORD_COLLECTIONS) copy[c] = sortedById(collections[c] || []).map((r) => { if (c !== 'deals') return r; const d = Object.assign({}, r); delete d.stage_id; delete d.pipeline_id; return d; });
    return U.hash(U.stableStringify(copy));
  }
  function counts(collections) { const o = {}; for (const c of fpColls(collections)) o[c] = (collections[c] || []).length; return o; }
  function currentCollections() { const o = {}; for (const c of NC.db.allCollections()) o[c] = NC.storage.list(c); return o; }

  /** Download a full backup and record last_backup_at. */
  async function downloadBackup() {
    await NC.db.saveSettings({ last_backup_at: U.nowIso() });
    const b = buildBackup();
    const json = JSON.stringify(b, null, 1);
    U.download(fileSlug() + '-backup-' + U.localDate() + '.json', json, 'application/json');
    return { counts: counts(b.collections), fingerprint: fingerprint(b.collections), bytes: json.length };
  }

  /** Parse + validate + migrate a backup JSON string. Throws a readable error. */
  function parseBackup(text) {
    let data;
    try { data = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch (e) { throw new Error(NC.t('This file is not valid JSON.')); }
    if (!data || (data.app !== 'nano-crm' && data.app !== 'crm') || !data.collections) throw new Error(NC.t('This is not a CRM backup file.'));
    data = NC.db.migrate(data);
    if (data.collections.config && data.collections.config[0]) NC.config.validateFormat(data.collections.config[0]);
    for (const c of Object.keys(data.collections)) {
      if (!NC.db.COLLECTIONS.includes(c) && !/^ct_[a-z0-9_]+$/.test(c)) { delete data.collections[c]; continue; }
      if (!Array.isArray(data.collections[c])) throw new Error(NC.t('Backup collection "{c}" is malformed.', { c }));
      for (const r of data.collections[c]) if (!r || typeof r.id !== 'string') throw new Error(NC.t('A record in "{c}" has no id.', { c }));
    }
    return data;
  }

  /** Restore. mode 'replace' wipes everything first; 'merge' keeps the record with the newer updated_at. */
  async function restore(data, mode) {
    const stats = { created: 0, updated: 0, kept: 0 };
    const colls = [...NC.db.COLLECTIONS, ...Object.keys(data.collections).filter((c) => /^ct_/.test(c))];
    const missing = colls.filter((c) => !NC.storage.has(c)); if (missing.length) await NC.storage.addCollections(missing);
    if (mode === 'replace') {
      await NC.storage.clear();
      for (const c of colls) { const rows = data.collections[c] || []; await NC.storage.putMany(c, rows); stats.created += rows.length; }
    } else {
      for (const c of colls) {
        const toPut = [];
        for (const r of data.collections[c] || []) {
          const cur = NC.storage.get(c, r.id);
          if (!cur) { toPut.push(r); stats.created++; }
          else if (String(r.updated_at || '') > String(cur.updated_at || '')) {
            if (c === 'settings') { // never move last_backup_at backwards
              const keep = cur.last_backup_at; toPut.push(Object.assign({}, r, { last_backup_at: keep > (r.last_backup_at || '') ? keep : r.last_backup_at }));
            } else toPut.push(r);
            stats.updated++;
          } else stats.kept++;
        }
        await NC.storage.putMany(c, toPut);
      }
    }
    await NC.db.ensureSeed();
    // The config belongs to this workspace now.
    const cfg = NC.storage.get('config', 'config');
    if (cfg && NC.workspace && NC.workspace.current && cfg.workspace_id !== NC.workspace.current.id) await NC.storage.put('config', Object.assign(U.clone(cfg), { workspace_id: NC.workspace.current.id }));
    NC.config.applyLocale();
    if (NC.workspace && NC.workspace.syncRegistry) await NC.workspace.syncRegistry();
    return stats;
  }

  // ---------- App + data snapshot (one HTML file with data embedded) ----------
  let pristineHtml = null;
  function capturePristine() {
    // Called before the app renders: the DOM is still exactly the shipped file.
    if (pristineHtml) return;
    const clone = document.documentElement.cloneNode(true);
    const emb = clone.querySelector('#nc-embedded-data'); if (emb) emb.remove();
    pristineHtml = '<!DOCTYPE html>\n' + clone.outerHTML;
  }
  function embeddedData() {
    const el = document.getElementById('nc-embedded-data');
    if (!el) return null;
    try { return parseBackup(el.textContent); } catch (e) { console.warn(e); return null; }
  }
  async function downloadSnapshot() {
    if (!pristineHtml) throw new Error(NC.t('Snapshot not available in this environment.'));
    await NC.db.saveSettings({ last_backup_at: U.nowIso() });
    const json = JSON.stringify(buildBackup()).replace(/</g, '\\u003c');
    const tag = '<script type="application/json" id="nc-embedded-data">' + json + '<' + '/script>';
    const at = pristineHtml.lastIndexOf('</' + 'body>');
    const out = at >= 0 ? pristineHtml.slice(0, at) + tag + '\n' + pristineHtml.slice(at) : pristineHtml + tag;
    U.download(fileSlug() + '-WITH-DATA-' + U.localDate() + '.html', out, 'text/html');
  }

  /** File name prefix from the app name: "Nano CRM" → "nano-crm", default "crm". */
  function fileSlug() { const n = U.norm(NC.config.get().app_name || 'crm').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); return n || 'crm'; }
  NC.backup = { fileSlug, recordFingerprint, RECORD_COLLECTIONS, buildBackup, fingerprint, counts, currentCollections, downloadBackup, parseBackup, restore, capturePristine, embeddedData, downloadSnapshot };
})(globalThis.NC = globalThis.NC || {});
