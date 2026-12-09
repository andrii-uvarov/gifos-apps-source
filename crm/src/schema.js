/* Nano CRM — schema, field definitions, seed data, migrations, and record operations (create/update/delete with
 * relationship handling and undo). Screens call NC.db.*; NC.db talks only to NC.storage. */
(function (NC) {
  'use strict';
  const U = NC.util;
  const SCHEMA_VERSION = 2;
  const DATA_COLLECTIONS = ['accounts', 'contacts', 'deals', 'tasks', 'notes', 'trials', 'products'];
  const COLLECTIONS = [...DATA_COLLECTIONS, 'settings', 'imports', 'config'];
  const PREFIX = { accounts: 'acc', contacts: 'con', deals: 'deal', tasks: 'task', notes: 'note', trials: 'trial', products: 'prod', imports: 'imp' };
  const LABEL = { accounts: 'Account', contacts: 'Contact', deals: 'Deal', tasks: 'Task', notes: 'Note', trials: 'Field trial', products: 'Product' };
  /** Deprecated (kept for old code paths): product choices now come from the workspace catalog. */
  const PRODUCT_CHOICES = { get length() { return NC.config.productChoices().length; } };

  // Runtime settings. Since schema 2, stages / picklists / owner live in the workspace config; legacy settings records
  // keep their old stages/picklists keys untouched (ignored) so old data stays byte-identical.
  const DEFAULT_SETTINGS = {
    id: 'settings',
    _legacy_stages: [
      { name: 'Lead', probability: 10, kind: 'open' },
      { name: 'Qualified', probability: 25, kind: 'open' },
      { name: 'Trial/Samples', probability: 40, kind: 'open' },
      { name: 'Proposal', probability: 60, kind: 'open' },
      { name: 'Negotiation', probability: 80, kind: 'open' },
      { name: 'Won', probability: 100, kind: 'won' },
      { name: 'Lost', probability: 0, kind: 'lost' },
    ],
    _legacy_picklists: {
      account_types: ['Grower', 'Distributor', 'Lab/Research', 'Retailer', 'Other'],
      account_statuses: ['Prospect', 'Active', 'Inactive', 'Lost'],
      contact_roles: ['Decision maker', 'Agronomist', 'Buyer', 'Technical', 'Other'],
      deal_sources: ['Referral', 'Event/Trade show', 'Inbound', 'Outbound', 'Distributor', 'Other'],
      task_types: ['Call', 'Email', 'Meeting', 'Sample shipment', 'Follow-up', 'Other'],
      priorities: ['Low', 'Normal', 'High'],
      trial_statuses: ['Planned', 'In progress', 'Completed', 'Cancelled'],
      note_kinds: ['Note', 'Call log', 'Email log', 'Meeting log', 'Stage change', 'System'],
      crops: ['Almonds', 'Citrus', 'Corn', 'Cotton', 'Grapes', 'Lettuce', 'Potatoes', 'Soybeans', 'Tomatoes', 'Wheat'],
    },
    last_backup_at: null,
    backup_reminder_days: 7,
    ui: {},
    import_mappings: {},
  };
  const SEED_PRODUCTS = [
    { name: 'Boreal', description: 'Liquid nano-delivery biostimulant.', active: true },
    { name: 'Auranova', description: 'Liquid nano-delivery biostimulant.', active: true },
  ];

  // Field definitions drive forms, validation and CSV columns. `csv` = exported column header (Zoho-style where practical).
  const FIELDS = {
    accounts: [
      { key: 'name', label: '{accounts} name', type: 'text', required: true, csv: 'Account Name' },
      { key: 'type', label: 'Type', type: 'select', options: 'account_types', csv: 'Account Type' },
      { key: 'status', label: 'Status', type: 'select', options: 'account_statuses', csv: 'Status', def: 'Prospect' },
      { key: 'country', label: 'Country', type: 'text', csv: 'Billing Country' },
      { key: 'region', label: 'Region / state', type: 'text', csv: 'Billing State' },
      { key: 'city', label: 'City', type: 'text', csv: 'Billing City' },
      { key: 'website', label: 'Website', type: 'url', csv: 'Website' },
      { key: 'phone', label: 'Phone', type: 'tel', csv: 'Phone' },
      { key: 'crops', label: 'Crops', type: 'tags', options: 'crops', csv: 'Crops' },
      { key: 'acreage', label: 'Acreage (acres)', type: 'number', min: 0, csv: 'Acreage' },
      { key: 'parent_account_id', label: 'Parent {accounts}', type: 'ref', ref: 'accounts', csv: 'Parent Account.id' },
      { key: 'description', label: 'Description', type: 'textarea', csv: 'Description' },
    ],
    contacts: [
      { key: 'first_name', label: 'First name', type: 'text', csv: 'First Name' },
      { key: 'last_name', label: 'Last name', type: 'text', required: true, csv: 'Last Name' },
      { key: 'account_id', label: 'Account', type: 'ref', ref: 'accounts', csv: 'Account Name.id' },
      { key: 'title', label: 'Title', type: 'text', csv: 'Title' },
      { key: 'email', label: 'Email', type: 'email', csv: 'Email' },
      { key: 'phone', label: 'Phone', type: 'tel', csv: 'Phone' },
      { key: 'mobile', label: 'Mobile', type: 'tel', csv: 'Mobile' },
      { key: 'role', label: 'Role', type: 'select', options: 'contact_roles', csv: 'Role' },
      { key: 'do_not_contact', label: 'Do not contact', type: 'bool', csv: 'Do Not Contact' },
      { key: 'description', label: 'Description', type: 'textarea', csv: 'Description' },
    ],
    deals: [
      { key: 'name', label: '{deals} name', type: 'text', required: true, csv: 'Deal Name' },
      { key: 'account_id', label: 'Account', type: 'ref', ref: 'accounts', required: true, csv: 'Account Name.id' },
      { key: 'primary_contact_id', label: 'Primary {contacts}', type: 'ref', ref: 'contacts', csv: 'Contact Name.id' },
      { key: 'stage', label: 'Stage', type: 'select', options: 'stages', required: true, csv: 'Stage' },
      { key: 'amount_usd', label: 'Amount ({currency})', type: 'number', min: 0, csv: 'Amount', def: 0 },
      { key: 'product', label: 'Product', type: 'select', options: 'products', required: true, csv: 'Product', def: 'Both' },
      { key: 'expected_close', label: 'Expected close', type: 'date', csv: 'Closing Date' },
      { key: 'probability', label: 'Probability (%)', type: 'number', min: 0, max: 100, csv: 'Probability (%)' },
      { key: 'source', label: 'Source', type: 'select', options: 'deal_sources', csv: 'Lead Source' },
      { key: 'lost_reason', label: 'Lost reason', type: 'text', csv: 'Reason For Loss' },
      { key: 'closed_at', label: 'Closed at', type: 'datetime', readonly: true, csv: 'Closed At' },
      { key: 'description', label: 'Description', type: 'textarea', csv: 'Description' },
    ],
    trials: [
      { key: 'name', label: '{trials} name', type: 'text', required: true, csv: 'Trial Name' },
      { key: 'account_id', label: 'Account', type: 'ref', ref: 'accounts', csv: 'Account Name.id' },
      { key: 'deal_id', label: 'Deal', type: 'ref', ref: 'deals', csv: 'Deal Name.id' },
      { key: 'crop', label: 'Crop', type: 'select', options: 'crops', allowOther: true, csv: 'Crop' },
      { key: 'product', label: 'Product', type: 'select', options: 'products', csv: 'Product', def: 'Both' },
      { key: 'status', label: 'Status', type: 'select', options: 'trial_statuses', csv: 'Status', def: 'Planned' },
      { key: 'location', label: 'Location', type: 'text', csv: 'Location' },
      { key: 'start_date', label: 'Start date', type: 'date', csv: 'Start Date' },
      { key: 'end_date', label: 'End date', type: 'date', csv: 'End Date' },
      { key: 'results_summary', label: 'Results summary', type: 'textarea', csv: 'Results Summary' },
    ],
    tasks: [
      { key: 'subject', label: 'Subject', type: 'text', required: true, csv: 'Subject' },
      { key: 'type', label: 'Type', type: 'select', options: 'task_types', csv: 'Task Type', def: 'Follow-up' },
      { key: 'due_date', label: 'Due date', type: 'date', csv: 'Due Date' },
      { key: 'due_time', label: 'Due time', type: 'time', csv: 'Due Time' },
      { key: 'priority', label: 'Priority', type: 'select', options: 'priorities', csv: 'Priority', def: 'Normal' },
      { key: 'done', label: 'Done', type: 'bool', csv: 'Done' },
      { key: 'done_at', label: 'Done at', type: 'datetime', readonly: true, csv: 'Done At' },
      { key: 'account_id', label: 'Account', type: 'ref', ref: 'accounts', csv: 'Account Name.id' },
      { key: 'contact_id', label: 'Contact', type: 'ref', ref: 'contacts', csv: 'Who Id' },
      { key: 'deal_id', label: 'Deal', type: 'ref', ref: 'deals', csv: 'What Id' },
      { key: 'trial_id', label: 'Field trial', type: 'ref', ref: 'trials', csv: 'Trial Id' },
      { key: 'description', label: 'Description', type: 'textarea', csv: 'Description' },
    ],
    notes: [
      { key: 'body', label: 'Note', type: 'textarea', required: true, csv: 'Note Content' },
      { key: 'kind', label: 'Kind', type: 'select', options: 'note_kinds', csv: 'Note Kind', def: 'Note' },
      { key: 'account_id', label: 'Account', type: 'ref', ref: 'accounts', csv: 'Account Id' },
      { key: 'contact_id', label: 'Contact', type: 'ref', ref: 'contacts', csv: 'Contact Id' },
      { key: 'deal_id', label: 'Deal', type: 'ref', ref: 'deals', csv: 'Deal Id' },
      { key: 'trial_id', label: 'Field trial', type: 'ref', ref: 'trials', csv: 'Trial Id' },
    ],
    products: [
      { key: 'name', label: 'Name', type: 'text', required: true, csv: 'Product Name' },
      { key: 'description', label: 'Description', type: 'textarea', csv: 'Description' },
      { key: 'active', label: 'Active', type: 'bool', csv: 'Active', def: true },
    ],
  };
  const BASE_FIELDS = ['id', 'created_at', 'updated_at', 'owner', 'zoho_id', 'source_import'];
  const LINK_FIELDS = ['account_id', 'contact_id', 'deal_id', 'trial_id'];

  // ---------- Settings helpers ----------
  function settings() { return NC.storage.get('settings', 'settings') || U.clone(DEFAULT_SETTINGS); }
  function defaultOwner() { return NC.config.get().default_owner || 'Me'; }
  async function saveSettings(patch) {
    const s = Object.assign(U.clone(settings()), patch, { id: 'settings', updated_at: U.nowIso() });
    await NC.storage.put('settings', s); return s;
  }
  /** Stages of the default pipeline (G2 adds per-deal pipelines). */
  function stages(pipelineId) { return NC.config.pipeline(pipelineId).stages; }
  function stage(name, pipelineId) { return stages(pipelineId).find((s) => s.name === name) || NC.config.allStages().find((s) => s.name === name); }
  function stageById(id) { return NC.config.allStages().find((s) => s.id === id); }
  function stageKind(name, pipelineId) { const s = stage(name, pipelineId); return s ? s.kind : 'open'; }
  function dealPipelineId(d) { return (d && d.pipeline_id && NC.config.pipelines().some((p) => p.id === d.pipeline_id)) ? d.pipeline_id : NC.config.pipelines()[0].id; }
  /** Does deal d sit in stage s (an entry of allStages(), carrying pipeline_id)? */
  function inStage(d, s) { return d.stage === s.name && dealPipelineId(d) === s.pipeline_id; }
  function stageNames(pipelineId) { return stages(pipelineId).map((s) => s.name); }
  function options(name, pipelineId) {
    if (Array.isArray(name)) return name;
    if (name === 'stages') return stageNames(pipelineId);
    if (name === 'pipelines') return NC.config.pipelines().map((p) => p.name);
    if (typeof name === 'string' && name.startsWith('pipe:')) return stageNames(name.slice(5));
    if (name === 'products') return NC.config.productChoices();
    return (NC.config.get().picklists || {})[name] || [];
  }

  // ---------- Seeding ----------
  /** Make sure the open workspace has settings + config (migrating a schema-1 database in place if needed). */
  async function ensureSeed(templateId, lang) {
    const now = U.nowIso();
    if (!NC.storage.get('config', 'config')) {
      const legacy = NC.storage.get('settings', 'settings');
      let cfg;
      if (legacy || NC.storage.count('products') || NC.storage.count('deals')) cfg = NC.config.fromLegacy(legacy, NC.storage.list('products'));
      else cfg = (NC.config.TEMPLATES[templateId || 'agriculture-nano'] || NC.config.TEMPLATES['agriculture-nano'])(lang);
      cfg.created_at = now; cfg.updated_at = now;
      if (NC.workspace && NC.workspace.current) cfg.workspace_id = NC.workspace.current.id;
      await NC.storage.put('config', cfg);
      await fillStageIds();
    }
    NC.config.applyLocale();
    if (!NC.storage.get('settings', 'settings')) {
      const s = U.clone(DEFAULT_SETTINGS); delete s._legacy_stages; delete s._legacy_picklists;
      await NC.storage.put('settings', Object.assign(s, { schema_version: SCHEMA_VERSION, created_at: now, updated_at: now }));
    }
    if (NC.storage.count('products') === 0 && NC.config.get().template === 'agriculture-nano') {
      // Nano template keeps its legacy products collection in step with the catalog (backward compatibility).
      for (const p of NC.config.catalogItems(true)) await NC.storage.put('products', withDefaults('products', { id: p.id, name: p.name, description: p.description || '', active: p.active !== false }));
    }
  }
  /** Give deals stage_id / pipeline_id from their stage name (migration 1 → 2). Does not change updated_at. */
  async function fillStageIds() {
    const upd = [];
    for (const d of NC.storage.list('deals')) {
      if (d.stage_id && d.pipeline_id) continue;
      const s = stage(d.stage); if (!s) continue;
      upd.push(Object.assign(U.clone(d), { stage_id: s.id, pipeline_id: s.pipeline_id || NC.config.pipelines()[0].id }));
    }
    await NC.storage.putMany('deals', upd);
  }

  // ---------- Validation ----------
  function validate(coll, r) {
    const errs = []; const t = (k, p) => NC.t(k, p);
    for (const f of visibleFields(coll)) {
      const v = r[f.key]; const lab = fieldLabel(coll, f);
      const empty = v == null || v === '' || (Array.isArray(v) && !v.length);
      if (f.required && empty) { errs.push(t('{field} is required', { field: lab })); continue; }
      if (empty) continue;
      if (f.type === 'number') {
        if (typeof v !== 'number' || !isFinite(v)) errs.push(t('{field} must be a number', { field: lab }));
        else { if (f.min != null && v < f.min) errs.push(t('{field} must be ≥ {min}', { field: lab, min: f.min })); if (f.max != null && v > f.max) errs.push(t('{field} must be ≤ {max}', { field: lab, max: f.max })); }
      }
      if (f.type === 'date' && !U.isYmd(v)) errs.push(t('{field} must be a date (YYYY-MM-DD)', { field: lab }));
      if (f.type === 'select' && !f.allowOther && !(f.options === 'products' ? NC.config.allProductNames() : options(f.options, r.pipeline_id)).includes(v)) errs.push(t('{field}: "{value}" is not an allowed value', { field: lab, value: v }));
      if (f.type === 'ref' && !NC.storage.get(f.ref, v)) errs.push(t('{field} points to a missing record', { field: lab }));
    }
    if (coll === 'deals' && stageKind(r.stage, r.pipeline_id) === 'lost' && !String(r.lost_reason || '').trim()) errs.push(t('A lost reason is required when the stage is lost'));
    if (coll === 'products' && r.name && !NC.config.catalogItems(true).some((i) => i.id === r.id || U.norm(i.name) === U.norm(r.name))) errs.push(t('Add new items in Settings → Catalog'));
    if (coll === 'notes' && !LINK_FIELDS.some((k) => r[k])) errs.push(t('A note must be linked to at least one record'));
    if (NC.customFields) errs.push(...NC.customFields.validate(coll, r));
    return errs;
  }

  /** Default of a select field that exists in this workspace's picklist (templates in other languages use other values). */
  function selectDefault(f) {
    if (f.type !== 'select' || !f.options) return f.def;
    if (f.options === 'products') { const pc = NC.config.productChoices(); return pc.includes(f.def) ? f.def : (pc[0] || null); }
    const opts = options(f.options); if (opts.includes(f.def)) return f.def;
    if (f.options === 'task_types') { const fu = NC.t('Follow-up'); if (opts.includes(fu)) return fu; }
    return opts[0] || null;
  }
  function followUpType() { const tt = options('task_types'); return tt.includes('Follow-up') ? 'Follow-up' : tt.includes(NC.t('Follow-up')) ? NC.t('Follow-up') : (tt[0] || null); }
  function withDefaults(coll, data) {
    const now = U.nowIso();
    const r = { id: data.id || U.newId(PREFIX[coll]), created_at: data.created_at || now, updated_at: data.updated_at || now,
      owner: data.owner || defaultOwner(), zoho_id: data.zoho_id || null, source_import: data.source_import || null };
    for (const f of FIELDS[coll] || []) {
      let v = data[f.key];
      if (v === undefined) v = f.def !== undefined ? selectDefault(f) : (f.type === 'bool' ? false : f.type === 'tags' ? [] : null);
      r[f.key] = v;
    }
    for (const k of Object.keys(data)) if (!(k in r)) r[k] = data[k]; // keep extra fields (forward compatible)
    if (coll === 'deals') {
      if (!r.stage && data.stage === undefined) r.stage = stageNames(r.pipeline_id)[0] || null; // new deals start in the first stage
      syncStageId(r);
      if (r.probability == null) { const s = stage(r.stage, r.pipeline_id); r.probability = s ? s.probability : 0; }
      if (stageKind(r.stage, r.pipeline_id) !== 'open' && !r.closed_at) r.closed_at = now;
    }
    if (coll === 'tasks' && r.done && !r.done_at) r.done_at = now;
    return r;
  }

  /** Keep stage_id / pipeline_id in step with the stage name (names are still written for old code and exports). */
  function syncStageId(r) {
    const s = stage(r.stage, r.pipeline_id);
    if (s) { r.stage_id = s.id; r.pipeline_id = s.pipeline_id || r.pipeline_id || NC.config.pipelines()[0].id; }
  }
  class ValidationError extends Error { constructor(errs) { super(errs.join('; ')); this.errors = errs; } }

  async function create(coll, data, opts = {}) {
    const r = withDefaults(coll, data);
    const errs = validate(coll, r); if (errs.length && !opts.skipValidation) throw new ValidationError(errs);
    await NC.storage.put(coll, r);
    if (coll === 'deals' && !opts.noHistory) await addNote({ kind: 'Stage change', body: NC.t('Created in stage {stage}', { stage: r.stage }), deal_id: r.id, account_id: r.account_id, to_stage: r.stage });
    return r;
  }

  /** Update a record. For deals, handles stage changes (probability default, closed_at, stage-history note). */
  async function update(coll, id, patch, opts = {}) {
    const old = NC.storage.get(coll, id); if (!old) throw new Error(NC.t('Record not found'));
    const r = Object.assign(U.clone(old), patch, { id, updated_at: U.nowIso() });
    let stageChanged = false;
    if (coll === 'deals') syncStageId(r);
    if (coll === 'deals' && patch.stage && (patch.stage !== old.stage || (patch.pipeline_id && patch.pipeline_id !== old.pipeline_id))) {
      stageChanged = true;
      const s = stage(r.stage, r.pipeline_id);
      if (!('probability' in patch) || patch.probability === old.probability) r.probability = s ? s.probability : r.probability;
      const k = stageKind(r.stage, r.pipeline_id);
      r.closed_at = k === 'open' ? null : U.nowIso();
      if (k !== 'lost') r.lost_reason = k === 'open' ? null : r.lost_reason;
    }
    if (coll === 'tasks' && 'done' in patch) r.done_at = r.done ? (old.done ? old.done_at : U.nowIso()) : null;
    const errs = validate(coll, r); if (errs.length && !opts.skipValidation) throw new ValidationError(errs);
    await NC.storage.put(coll, r);
    if (stageChanged) {
      await addNote({ kind: 'Stage change', body: NC.t('Stage: {from} → {to}', { from: old.stage, to: r.stage }) + (stageKind(r.stage, r.pipeline_id) === 'lost' && r.lost_reason ? ' ' + NC.t('(reason: {reason})', { reason: r.lost_reason }) : ''),
        deal_id: r.id, account_id: r.account_id, from_stage: old.stage, to_stage: r.stage });
    }
    return r;
  }
  function addNote(data) { return create('notes', data); }

  // ---------- Relationships & deletion ----------
  /** Records that reference (coll,id), as [{coll, rec, field}]. */
  function referencesTo(coll, id) {
    const out = [];
    const scan = (c, fields) => { for (const r of NC.storage.list(c)) for (const f of fields) if (r[f] === id) out.push({ coll: c, rec: r, field: f }); };
    if (coll === 'accounts') { scan('accounts', ['parent_account_id']); scan('contacts', ['account_id']); scan('deals', ['account_id']); scan('trials', ['account_id']); scan('tasks', ['account_id']); scan('notes', ['account_id']); }
    if (coll === 'contacts') { scan('deals', ['primary_contact_id']); scan('tasks', ['contact_id']); scan('notes', ['contact_id']); }
    if (coll === 'deals') { scan('trials', ['deal_id']); scan('tasks', ['deal_id']); scan('notes', ['deal_id']); }
    if (coll === 'trials') { scan('tasks', ['trial_id']); scan('notes', ['trial_id']); }
    // custom record types: linked to accounts; tasks and notes link to them through "<type id>_id"
    const cts = customColls();
    if (coll === 'accounts') for (const c of cts) scan(c, ['account_id']);
    if (cts.includes(coll)) { scan('tasks', [coll + '_id']); scan('notes', [coll + '_id']); }
    return out;
  }
  function summarizeRefs(refs) {
    const counts = {};
    const seen = new Set();
    for (const x of refs) { const k = x.coll + ':' + x.rec.id; if (seen.has(k)) continue; seen.add(k); counts[x.coll] = (counts[x.coll] || 0) + 1; }
    return counts;
  }

  /** Plan a delete. mode: 'cascade' (delete dependents), 'unlink' (clear references), or 'move' (re-point to targetId).
   * Returns {deletes: Map(coll->Set(id)), updates: Map(key->{coll, rec})}. Nothing is written. */
  function planDelete(coll, id, mode, targetId) {
    const deletes = new Map(); const updates = new Map();
    const del = (c, rid) => { if (!deletes.has(c)) deletes.set(c, new Set()); deletes.get(c).add(rid); };
    const isDel = (c, rid) => deletes.has(c) && deletes.get(c).has(rid);
    const upd = (c, rec) => { const k = c + ':' + rec.id; if (!updates.has(k)) updates.set(k, { coll: c, rec: U.clone(rec) }); return updates.get(k).rec; };
    const cascadeColls = { accounts: ['contacts', 'deals', 'trials', 'tasks', 'notes', ...customColls()], contacts: ['tasks', 'notes'], deals: ['tasks', 'notes'], trials: ['tasks', 'notes'] };
    for (const c of customColls()) cascadeColls[c] = ['tasks', 'notes'];
    const walk = (c, rid) => {
      if (isDel(c, rid)) return; del(c, rid);
      for (const ref of referencesTo(c, rid)) {
        if (isDel(ref.coll, ref.rec.id)) continue;
        if (mode === 'cascade' && (cascadeColls[c] || []).includes(ref.coll)) walk(ref.coll, ref.rec.id);
        else if (mode === 'move' && c === coll && targetId && ref.field !== 'parent_account_id') { upd(ref.coll, ref.rec)[ref.field] = targetId; }
        else {
          const r = upd(ref.coll, ref.rec); r[ref.field] = null;
          if (ref.coll === 'deals' && ref.field === 'account_id') { /* deals need an account: deleted in unlink mode */ updates.delete('deals:' + r.id); walk('deals', r.id); }
          else if (ref.coll === 'notes' && !LINK_FIELDS.some((f) => r[f])) {
            // keep the note attached to the parent's account when possible, otherwise it goes with the record
            const parent = NC.storage.get(c, rid); const acc = parent && parent.account_id && !isDel('accounts', parent.account_id) ? parent.account_id : null;
            if (acc) r.account_id = acc; else { updates.delete('notes:' + r.id); del('notes', r.id); }
          }
        }
      }
    };
    walk(coll, id);
    for (const [k, u] of updates) if (isDel(u.coll, u.rec.id)) updates.delete(k);
    return { deletes, updates };
  }
  function planCounts(plan) {
    const d = {}; for (const [c, s] of plan.deletes) d[c] = s.size;
    const u = {}; for (const { coll } of plan.updates.values()) u[coll] = (u[coll] || 0) + 1;
    return { deletes: d, updates: u };
  }
  /** Execute a plan; returns an undo token (snapshot of every touched record). */
  async function executePlan(plan) {
    const snapshot = [];
    const now = U.nowIso();
    for (const { coll, rec } of plan.updates.values()) { snapshot.push({ coll, rec: U.clone(NC.storage.get(coll, rec.id)) }); }
    for (const [c, ids] of plan.deletes) for (const id of ids) snapshot.push({ coll: c, rec: U.clone(NC.storage.get(c, id)) });
    const byColl = {};
    for (const { coll, rec } of plan.updates.values()) (byColl[coll] = byColl[coll] || []).push(Object.assign(rec, { updated_at: now }));
    for (const c of Object.keys(byColl)) await NC.storage.putMany(c, byColl[c]);
    for (const [c, ids] of plan.deletes) await NC.storage.deleteMany(c, [...ids]);
    return { snapshot };
  }
  async function undo(token) {
    const byColl = {};
    for (const { coll, rec } of token.snapshot) if (rec) (byColl[coll] = byColl[coll] || []).push(rec);
    for (const c of Object.keys(byColl)) await NC.storage.putMany(c, byColl[c]);
  }
  async function removeSimple(coll, id) { return executePlan(planDelete(coll, id, 'unlink')); }

  // ---------- Migrations ----------
  // Each entry upgrades a backup object from version N to N+1. Add one whenever SCHEMA_VERSION increases.
  const MIGRATIONS = {
    // 1 → 2: add the workspace config (built from settings + products) and stage ids on deals. Every record and id is kept.
    1: (data) => {
      const cols = data.collections;
      const settingsRec = (cols.settings || [])[0] || null;
      const cfg = NC.config.fromLegacy(settingsRec, cols.products || []);
      cfg.created_at = cfg.updated_at = data.exported_at || U.nowIso();
      cols.config = [cfg];
      const stageIdx = {}; for (const p of cfg.pipelines) for (const st of p.stages) stageIdx[st.name] = { id: st.id, pipeline_id: p.id };
      cols.deals = (cols.deals || []).map((d) => (stageIdx[d.stage] && !d.stage_id ? Object.assign({}, d, { stage_id: stageIdx[d.stage].id, pipeline_id: stageIdx[d.stage].pipeline_id }) : d));
      data.schema_version = 2; return data;
    },
  };
  function migrate(data) {
    let v = Number(data.schema_version || 1);
    if (v > SCHEMA_VERSION) throw new Error(NC.t('This backup was made by a newer version of the app (schema {v}). Please update the app.', { v }));
    while (v < SCHEMA_VERSION) {
      const fn = MIGRATIONS[v]; if (!fn) throw new Error(NC.t('No migration from schema {v}', { v }));
      data = fn(data); v = Number(data.schema_version);
    }
    return data;
  }

  // ---------- Display helpers ----------
  function displayName(coll, r) {
    if (!r) return '';
    if (coll === 'contacts') return U.fullName(r) || NC.t('(no name)');
    if (coll === 'tasks') return r.subject;
    if (coll === 'notes') return String(r.body || '').slice(0, 60);
    return r.name || NC.t('(no name)');
  }
  /** Translated field label; {accounts}/{deals}/… become the workspace's record names, {currency} the currency code. */
  function fieldLabel(coll, f) {
    if (!f) return '';
    const cfg = NC.config.get();
    if (f.key === 'product') return NC.t((cfg.catalog && cfg.catalog.label) || 'Product');
    let lab = f.type === 'ref' && !/\{/.test(f.label) ? NC.i18n.label(f.ref).one : NC.t(f.label);
    lab = lab.replace(/\{(\w+)\}/g, (m, k, pos) => {
      if (k === 'currency') return NC.util.currencyCode();
      const one = NC.i18n.label(k).one; return pos === 0 ? one : NC.i18n.lower(one);
    });
    return lab;
  }
  /** Built-in fields shown in this workspace (agriculture fields and the product field can be hidden). */
  function visibleFields(coll) {
    const noCatalog = !NC.config.catalogItems(true).length;
    const trialsOff = !NC.config.moduleOn('trials');
    return (FIELDS[coll] || []).filter((f) => NC.config.fieldVisible(coll, f.key) && !(f.key === 'product' && noCatalog) && !(trialsOff && f.key === 'trial_id'));
  }
  /** Custom record type collections that exist in this workspace (enabled or not). */
  function customColls() { return ((NC.config.get().custom_types) || []).map((t) => t.id).filter((c) => NC.storage.has(c)); }
  /** Every collection of the workspace, including custom record types. */
  function allCollections() { return [...COLLECTIONS, ...customColls()]; }
  function nameOf(coll, id) { const r = NC.storage.get(coll, id); return r ? displayName(coll, r) : ''; }

  NC.db = { SCHEMA_VERSION, COLLECTIONS, DATA_COLLECTIONS, FIELDS, BASE_FIELDS, LINK_FIELDS, LABEL, PREFIX, PRODUCT_CHOICES, DEFAULT_SETTINGS,
    selectDefault, followUpType, fieldLabel, visibleFields, settings, saveSettings, defaultOwner, stages, stage, stageById, stageKind, dealPipelineId, inStage, fillStageIds, syncStageId, stageNames, options, ensureSeed, validate, withDefaults, create, update, addNote,
    referencesTo, summarizeRefs, planDelete, planCounts, executePlan, undo, removeSimple, migrate, MIGRATIONS, displayName, nameOf, ValidationError, customColls, allCollections };
})(globalThis.NC = globalThis.NC || {});
