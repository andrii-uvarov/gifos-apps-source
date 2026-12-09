/* CRM — workspaces. Each workspace (company) has its own IndexedDB database; the registry database lists them.
 * The legacy Nano database "nano-crm" becomes a workspace in place (migration 1 → 2), keeping every record and id. */
(function (NC) {
  'use strict';
  const U = NC.util; const S = NC.storage; const D = NC.db;

  function collectionsFor(cfg) { return [...D.COLLECTIONS, ...((cfg && cfg.custom_types) || []).map((t) => t.id)]; }

  const ws = {
    current: null,
    /** Open a workspace record {id, name, db_name, template}. */
    async open(w, opts = {}) {
      await S.init(D.COLLECTIONS, { dbName: w.db_name, memory: opts.memory });
      ws.current = w;
      await D.ensureSeed(w.template, opts.lang);
      const cfg = NC.config.get();
      if (!cfg.workspace_id) await NC.config.save({ workspace_id: w.id });
      const extra = collectionsFor(cfg).filter((c) => !S.has(c));
      if (extra.length) await S.addCollections(extra);
      if (NC.customFields) NC.customFields.sync();
      await S.registry.setMeta('current', w.id);
      await ws.syncRegistry({ last_opened: U.nowIso() });
      return w;
    },
    /** Keep the registry entry's name/logo in step with the workspace config. */
    async syncRegistry(extra) {
      if (!ws.current) return;
      const cfg = NC.config.get();
      const w = Object.assign({}, (await S.registry.get(ws.current.id)) || ws.current, { name: cfg.company_name || cfg.app_name || ws.current.name, logo: cfg.logo || null, template: cfg.template }, extra || {});
      ws.current = w; await S.registry.put(w);
    },
    list: () => S.registry.list(),
    /** Decide which workspace to open at startup. Returns {workspace} or {firstRun: true}. */
    async resolve(opts = {}) {
      let list = await S.registry.list();
      if (!list.length) {
        // Upgrade path: an existing Nano installation (database "nano-crm" with settings) becomes the default workspace.
        let legacy = 0; try { legacy = await S.peek(S.LEGACY_DB, 'settings'); } catch (e) { legacy = 0; }
        if (!legacy && opts.allowFirstRun) return { firstRun: true };
        const w = { id: 'ws_' + U.newId('n').slice(2), name: 'Nano CRM', db_name: S.LEGACY_DB, template: 'agriculture-nano', created_at: U.nowIso() };
        await S.registry.put(w); list = [w];
      }
      const cur = await S.registry.getMeta('current');
      const w = list.find((x) => x.id === cur) || list.slice().sort((a, b) => String(b.last_opened || '').localeCompare(String(a.last_opened || '')))[0];
      return { workspace: w };
    },
    /** Create a new empty workspace from a template (its own database). */
    async create(templateId, patch) {
      const id = 'ws_' + U.newId('n').slice(2);
      const w = { id, name: (patch && (patch.company_name || patch.app_name)) || 'CRM', db_name: 'crm-' + id.replace(/_/g, '-'), template: templateId, created_at: U.nowIso() };
      await S.registry.put(w);
      await ws.open(w, { lang: patch && patch.language });
      if (patch) { await NC.config.save(patch); await ws.syncRegistry(); }
      return w;
    },
    collectionsFor,
  };
  NC.workspace = ws;
})(globalThis.NC = globalThis.NC || {});
