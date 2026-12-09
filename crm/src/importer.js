/* Nano CRM — import engine (Zoho CSV or Nano CSV) and per-entity CSV export.
 * Pure logic, no DOM: plan() is a dry run that writes nothing; execute() writes one batch with an undo record.
 * Import order: Accounts → Contacts → Deals → Tasks → Notes (→ Trials). Parents are linked by Zoho ID / Nano ID columns,
 * or by exact name when only a name is present. Dedupe: Nano id → Zoho id → natural key, also within the same file. */
(function (NC) {
  'use strict';
  const U = NC.util; const S = NC.storage; const D = NC.db;
  const ENTITY_ORDER = ['accounts', 'contacts', 'deals', 'tasks', 'notes', 'trials'];
  const REF_ROUTE = { accounts: 'account_id', contacts: 'contact_id', deals: 'deal_id', trials: 'trial_id' };

  // ---------- Built-in value synonyms (Zoho → Nano) ----------
  const SYN = {
    stage: { 'qualification': 'Qualified', 'needs analysis': 'Qualified', 'id. decision makers': 'Qualified', 'identify decision makers': 'Qualified', 'value proposition': 'Proposal',
      'perception analysis': 'Proposal', 'proposal/price quote': 'Proposal', 'proposal': 'Proposal', 'price quote': 'Proposal', 'negotiation/review': 'Negotiation', 'negotiation': 'Negotiation',
      'closed won': 'Won', 'closed-won': 'Won', 'won': 'Won', 'closed lost': 'Lost', 'closed-lost': 'Lost', 'closed lost to competition': 'Lost', 'closed-lost to competition': 'Lost', 'lost': 'Lost',
      'trial/samples': 'Trial/Samples', 'trial': 'Trial/Samples', 'samples': 'Trial/Samples', 'lead': 'Lead', 'new': 'Lead', 'qualified': 'Qualified' },
    source: { 'trade show': 'Event/Trade show', 'tradeshow': 'Event/Trade show', 'event': 'Event/Trade show', 'seminar partner': 'Event/Trade show', 'seminar': 'Event/Trade show', 'webinar': 'Event/Trade show',
      'employee referral': 'Referral', 'external referral': 'Referral', 'partner': 'Referral', 'referral': 'Referral', 'advertisement': 'Inbound', 'web download': 'Inbound', 'web research': 'Inbound',
      'online store': 'Inbound', 'chat': 'Inbound', 'website': 'Inbound', 'web': 'Inbound', 'inbound': 'Inbound', 'cold call': 'Outbound', 'outbound': 'Outbound', 'email': 'Outbound', 'distributor': 'Distributor', 'reseller': 'Distributor', 'other': 'Other', '-none-': null },
    type: { 'reseller': 'Distributor', 'distributor': 'Distributor', 'grower': 'Grower', 'farm': 'Grower', 'customer': 'Grower', 'lab': 'Lab/Research', 'research': 'Lab/Research', 'lab/research': 'Lab/Research',
      'university': 'Lab/Research', 'retailer': 'Retailer', 'retail': 'Retailer', 'other': 'Other', '-none-': null },
    priority: { 'highest': 'High', 'high': 'High', 'normal': 'Normal', 'medium': 'Normal', 'low': 'Low', 'lowest': 'Low' },
    done: { 'completed': 'Done', 'complete': 'Done', 'done': 'Done', 'true': 'Done', 'yes': 'Done', '1': 'Done', 'closed': 'Done',
      'not started': 'Not done', 'in progress': 'Not done', 'deferred': 'Not done', 'waiting for input': 'Not done', 'waiting on someone else': 'Not done', 'false': 'Not done', 'no': 'Not done', '0': 'Not done', 'open': 'Not done', '': 'Not done' },
    status: { 'active': 'Active', 'customer': 'Active', 'prospect': 'Prospect', 'inactive': 'Inactive', 'lost': 'Lost', 'planned': 'Planned', 'in progress': 'In progress', 'completed': 'Completed', 'cancelled': 'Cancelled', 'canceled': 'Cancelled' },
    product: { 'boreal': 'Boreal', 'auranova': 'Auranova', 'both': 'Both', 'boreal + auranova': 'Both', 'boreal & auranova': 'Both' },
  };

  // ---------- Target definitions ----------
  const COMMON = [
    { key: 'id', label: 'App Id (re-import of an exported CSV)', kind: 'meta', aliases: ['Nano Id'] },
    { key: 'zoho_id', label: 'Zoho Record Id', kind: 'meta', aliases: ['Record Id', 'Id', 'Zoho Id', 'Record ID'] },
    { key: 'owner', label: 'Owner', kind: 'meta', aliases: ['Owner', 'Account Owner', 'Contact Owner', 'Deal Owner', 'Task Owner', 'Note Owner'] },
    { key: 'created_at', label: 'Created time', kind: 'meta', type: 'datetime', aliases: ['Created Time', 'Created At', 'Created'] },
    { key: 'updated_at', label: 'Modified time', kind: 'meta', type: 'datetime', aliases: ['Modified Time', 'Updated At', 'Modified'] },
  ];
  const EXTRA = {
    accounts: [{ key: 'parent_name', label: 'Parent {accounts} (by name)', kind: 'refname', field: 'parent_account_id', colls: ['accounts'], aliases: ['Parent Account'] }],
    contacts: [{ key: 'account_name', label: '{accounts} (by name)', kind: 'refname', field: 'account_id', colls: ['accounts'], aliases: ['Account Name', 'Account'] }],
    deals: [{ key: 'account_name', label: '{accounts} (by name)', kind: 'refname', field: 'account_id', colls: ['accounts'], aliases: ['Account Name', 'Account'] },
      { key: 'contact_name', label: 'Primary {contacts} (by name)', kind: 'refname', field: 'primary_contact_id', colls: ['contacts'], aliases: ['Contact Name'] }],
    tasks: [{ key: 'what_ref', label: 'Related record (Zoho What Id: {deals} or {accounts})', kind: 'anyref', colls: ['deals', 'accounts', 'trials', 'contacts'], aliases: ['What Id', 'Related To.id', 'Parent Id'] },
      { key: 'what_name', label: 'Related to (by name)', kind: 'refname', colls: ['deals', 'accounts'], aliases: ['Related To'] },
      { key: 'contact_name', label: '{contacts} (by name)', kind: 'refname', field: 'contact_id', colls: ['contacts'], aliases: ['Contact Name', 'Who'] }],
    notes: [{ key: 'parent_ref', label: 'Parent record (Zoho Parent Id)', kind: 'anyref', colls: ['accounts', 'contacts', 'deals', 'trials'], aliases: ['Parent Id', 'Parent ID', 'Related To.id'] },
      { key: 'title', label: 'Note title', kind: 'meta', aliases: ['Note Title', 'Title'] }],
    trials: [{ key: 'account_name', label: '{accounts} (by name)', kind: 'refname', field: 'account_id', colls: ['accounts'], aliases: ['Account Name', 'Account'] },
      { key: 'deal_name', label: '{deals} (by name)', kind: 'refname', field: 'deal_id', colls: ['deals'], aliases: ['Deal Name'] }],
  };
  const FIELD_ALIASES = {
    accounts: { name: ['Account Name', 'Name', 'Company'], type: ['Account Type', 'Type'], status: ['Status', 'Account Status'], country: ['Billing Country', 'Country', 'Shipping Country'],
      region: ['Billing State', 'State', 'Region', 'Province', 'Shipping State'], city: ['Billing City', 'City', 'Shipping City'], crops: ['Crops', 'Crop'], acreage: ['Acreage', 'Acres'], parent_account_id: ['Parent Account.id'] },
    contacts: { account_id: ['Account Name.id', 'Account Id', 'Account ID'], role: ['Role', 'Contact Role'], do_not_contact: ['Do Not Contact', 'Email Opt Out'], mobile: ['Mobile'], title: ['Title', 'Job Title'] },
    deals: { name: ['Deal Name', 'Potential Name', 'Name'], account_id: ['Account Name.id', 'Account Id'], primary_contact_id: ['Contact Name.id', 'Contact Id'], amount_usd: ['Amount', 'Amount (USD)'],
      expected_close: ['Closing Date', 'Expected Close', 'Close Date'], source: ['Lead Source', 'Source'], probability: ['Probability (%)', 'Probability'], lost_reason: ['Reason For Loss', 'Lost Reason'] },
    tasks: { subject: ['Subject'], due_date: ['Due Date'], done: ['Status', 'Done'], account_id: ['Account Name.id', 'Account Id'], contact_id: ['Who Id', 'Contact Name.id', 'Contact Id'], deal_id: ['Deal Id', 'Deal Name.id'], trial_id: ['Trial Id'], type: ['Task Type', 'Type'] },
    notes: { body: ['Note Content', 'Content', 'Note', 'Body'], kind: ['Note Kind', 'Kind'], account_id: ['Account Id'], contact_id: ['Contact Id'], deal_id: ['Deal Id'], trial_id: ['Trial Id'] },
    trials: { name: ['Trial Name', 'Name'], account_id: ['Account Name.id', 'Account Id'], deal_id: ['Deal Name.id', 'Deal Id'] },
  };
  const VALUEMAP_KIND = { stage: 'stage', source: 'source', type: 'type', priority: 'priority', done: 'done', status: 'status', product: 'product', role: null, kind: null, crop: null };

  function targets(entity) {
    const out = [];
    const lbl = (t) => Object.assign({}, t, { label: NC.t(t.label, { accounts: NC.i18n.lower(NC.i18n.label('accounts').one), contacts: NC.i18n.lower(NC.i18n.label('contacts').one), deals: NC.i18n.lower(NC.i18n.label('deals').one) }) });
    for (const t of COMMON) out.push(lbl(t));
    for (const f of D.FIELDS[entity]) {
      if (f.readonly) continue;
      const aliases = [f.csv, f.label, f.key, ...((FIELD_ALIASES[entity] || {})[f.key] || [])].filter(Boolean);
      const t = { key: f.key, label: f.label, kind: f.type === 'ref' ? 'ref' : 'field', field: f.key, colls: f.type === 'ref' ? [f.ref] : null, type: f.type, options: f.options, aliases, required: f.required };
      if (entity === 'tasks' && f.key === 'deal_id') t.aliases = t.aliases.filter((a) => a !== 'What Id'); // Zoho What Id may be a deal OR account → what_ref
      t.label = D.fieldLabel(entity, f);
      if (entity === 'tasks' && f.key === 'done') { t.type = 'select'; t.options = ['Done', 'Not done']; t.boolSelect = true; t.label = NC.t('Status / done'); }
      out.push(t);
    }
    for (const t of EXTRA[entity] || (entity.startsWith('ct_') ? EXTRA.trials.slice(0, 1) : [])) out.push(lbl(t));
    for (const f of (NC.customFields ? NC.customFields.defs(entity) : [])) out.push({ key: f.id, label: f.label, kind: 'custom', def: f, aliases: [f.label, f.id], required: f.required });
    return out;
  }
  const hnorm = (h) => String(h || '').toLowerCase().replace(/[\s_]+/g, ' ').trim();

  /** Suggest a mapping {header: targetKey|''} from headers + remembered mapping. */
  function suggestMapping(entity, headers) {
    const remembered = (D.settings().import_mappings || {})[entity] || {};
    const ts = targets(entity); const used = new Set(); const map = {};
    for (const h of headers) if (remembered[h] !== undefined && (remembered[h] === '' || ts.some((t) => t.key === remembered[h]))) { map[h] = remembered[h]; if (remembered[h]) used.add(remembered[h]); }
    // exact alias matches first (in target order so e.g. "Account Name" → name for accounts)
    for (const t of ts) {
      if (used.has(t.key)) continue;
      const h = headers.find((x) => map[x] === undefined && t.aliases.some((a) => hnorm(a) === hnorm(x)));
      if (h) { map[h] = t.key; used.add(t.key); }
    }
    for (const h of headers) if (map[h] === undefined) map[h] = '';
    return map;
  }

  // ---------- Value parsing ----------
  function cleanText(v) { let s = String(v == null ? '' : v).trim(); if (/^'[=+\-@]/.test(s)) s = s.slice(1); return s; }
  function parseNumber(v) { const s = cleanText(v).replace(/[$,\s]/g, '').replace(/USD/i, ''); if (!s) return null; const n = Number(s); return isFinite(n) ? n : NaN; }
  function parseBool(v) { return /^(true|yes|y|1|x|checked)$/i.test(cleanText(v)); }
  function parseTime(v) { const m = cleanText(v).match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]m)?$/i); if (!m) return null; let h = +m[1]; if (m[3]) { if (/pm/i.test(m[3]) && h < 12) h += 12; if (/am/i.test(m[3]) && h === 12) h = 0; } return U.pad(h) + ':' + m[2]; }

  /** Distinct values per select-type mapped header, with auto mapping. Returns {targetKey: {header, values: {raw: mapped|null}, unmapped: [raw]}} */
  function suggestValueMaps(entity, parsed, mapping, previous) {
    const out = {};
    const ts = targets(entity);
    const remembered = ((D.settings().import_mappings || {})['values:' + entity]) || {};
    for (const h of Object.keys(mapping)) {
      const t = ts.find((x) => x.key === mapping[h]); if (!t || t.type !== 'select') continue;
      const opts = t.boolSelect ? ['Done', 'Not done'] : D.options(t.options);
      let syn = SYN[t.boolSelect ? 'done' : (t.key === 'stage' ? 'stage' : t.key)] || {};
      if (t.key === 'stage') { // synonyms point at the built-in stage ids, so they work for renamed/Russian stages too
        const ID = { 'Lead': 'st_lead', 'Qualified': 'st_qualified', 'Trial/Samples': 'st_trial', 'Proposal': 'st_proposal', 'Negotiation': 'st_negotiation', 'Won': 'st_won', 'Lost': 'st_lost' };
        const stages = (NC.config.pipeline() || { stages: [] }).stages; const ex = {};
        for (const [k, v] of Object.entries(syn)) { const st = stages.find((x) => x.id === ID[v]) || (v === 'Won' || v === 'Lost' ? stages.find((x) => x.kind === v.toLowerCase()) : null); ex[k] = st ? st.name : v; }
        syn = ex;
      }
      if (t.key === 'product') { const ex = {}; for (const i of NC.config.catalogItems(true)) ex[i.name.toLowerCase()] = i.name; Object.assign(ex, syn); for (const k of Object.keys(ex)) if (ex[k] && !opts.includes(ex[k])) delete ex[k]; syn = ex; }
      const vals = {}; const unmapped = [];
      for (const r of parsed.records) {
        const raw = cleanText(r[h]); if (raw in vals) continue;
        let m;
        const prev = previous && previous[t.key] && previous[t.key].values;
        if (prev && raw in prev) m = prev[raw];
        else if (remembered[t.key] && raw in remembered[t.key]) m = remembered[t.key][raw];
        else if (raw === '' && !t.boolSelect) m = null;
        else {
          m = opts.find((o) => o.toLowerCase() === raw.toLowerCase());
          if (m === undefined && raw.toLowerCase() in syn) { const s = syn[raw.toLowerCase()]; m = s === null || opts.includes(s) ? s : undefined; }
        }
        if (m === undefined) { unmapped.push(raw); m = t.allowOther || t.options === 'crops' ? raw : null; }
        vals[raw] = m;
      }
      out[t.key] = { header: h, options: opts, values: vals, unmapped, allowOther: t.options === 'crops' };
    }
    return out;
  }

  // ---------- Indexes for linking/dedupe ----------
  function buildIndex() {
    const idx = { zoho: {}, name: {}, natural: {} };
    for (const c of ENTITY_ORDER) {
      const z = new Map(); const n = new Map(); const nat = new Map();
      for (const r of S.list(c)) indexRecord(c, r, z, n, nat);
      idx.zoho[c] = z; idx.name[c] = n; idx.natural[c] = nat;
    }
    return idx;
  }
  function naturalKey(c, r) {
    if (c === 'accounts') return r.name ? 'n:' + U.norm(r.name) + '|' + U.norm(r.country) : null;
    if (c === 'contacts') return null; // contacts use multiple keys, see contactKeys
    if (c === 'deals') return r.name && r.account_id ? 'n:' + U.norm(r.name) + '|' + r.account_id : null;
    if (c === 'tasks') return r.subject ? 'n:' + U.norm(r.subject) + '|' + (r.due_date || '') + '|' + (r.deal_id || r.account_id || r.contact_id || '') : null;
    if (c === 'notes') return r.body ? 'n:' + U.norm(r.body).slice(0, 200) + '|' + (r.deal_id || r.account_id || r.contact_id || r.trial_id || '') : null;
    if (c === 'trials' || c.startsWith('ct_')) return r.name ? 'n:' + U.norm(r.name) + '|' + (r.account_id || '') : null;
    return null;
  }
  function contactKeys(r) {
    const keys = [];
    if (r.email) keys.push('e:' + String(r.email).trim().toLowerCase());
    if (r.last_name) keys.push('p:' + U.norm(r.first_name) + '|' + U.norm(r.last_name) + '|' + (r.account_id || ''));
    return keys;
  }
  function indexRecord(c, r, z, n, nat) {
    if (r.zoho_id) z.set(String(r.zoho_id), r.id);
    for (const alt of r.zoho_alt_ids || []) z.set(String(alt), r.id);
    const nm = D.displayName(c, r); if (nm) { const k = U.norm(nm); if (!n.has(k)) n.set(k, []); n.get(k).push(r.id); }
    if (c === 'contacts') for (const k of contactKeys(r)) { if (!nat.has(k)) nat.set(k, r.id); }
    else { const k = naturalKey(c, r); if (k && !nat.has(k)) nat.set(k, r.id); }
  }

  /** Resolve an id-like value (Nano id or Zoho id) against collections. Returns {coll, id} or null. */
  function resolveId(value, colls, idx, pending) {
    const v = cleanText(value); if (!v) return null;
    for (const c of colls) {
      if (S.get(c, v) || (pending[c] && pending[c].has(v))) return { coll: c, id: v };
      const z = idx.zoho[c].get(v); if (z) return { coll: c, id: z };
    }
    return null;
  }
  function resolveName(value, colls, idx) {
    const v = U.norm(cleanText(value)); if (!v) return { none: true };
    for (const c of colls) { const ids = idx.name[c].get(v); if (ids && ids.length) return ids.length === 1 ? { coll: c, id: ids[0] } : { coll: c, id: ids[0], ambiguous: ids.length }; }
    return null;
  }

  // ---------- Plan (dry run) ----------
  /**
   * @param entity one of ENTITY_ORDER
   * @param parsed {headers, records} from NC.csv.parse
   * @param mapping {header: targetKey}
   * @param valueMaps from suggestValueMaps (possibly edited by the user)
   * @param opts {productMode: 'derive'|'Boreal'|'Auranova'|'Both', lostReason}
   * @returns {rows:[{row, action, id, data, errors, warnings, raw}], counts}
   */
  function plan(entity, parsed, mapping, valueMaps, opts = {}) {
    const ts = targets(entity); const byKey = Object.fromEntries(ts.map((t) => [t.key, t]));
    const idx = buildIndex();
    const missingRefMsgs = new Set(D.FIELDS[entity].filter((f) => f.type === 'ref').map((f) => NC.t('{field} points to a missing record', { field: D.fieldLabel(entity, f) })));
    const pending = { [entity]: new Map() }; // id -> planned record (creates + updates) within this file
    const rows = [];
    const counts = { create: 0, update: 0, unchanged: 0, skip: 0, error: 0, warnings: 0 };
    const headerFor = {}; for (const h of Object.keys(mapping)) if (mapping[h]) headerFor[mapping[h]] = h;
    const fieldDefs = Object.fromEntries(D.FIELDS[entity].map((f) => [f.key, f]));

    parsed.records.forEach((raw, i) => {
      const rowNum = i + 2; // header is row 1
      const errors = []; const warnings = []; const data = {}; let explicitId = null;
      const allEmpty = Object.values(raw).every((v) => !String(v).trim());
      if (allEmpty) { rows.push({ row: rowNum, action: 'skip', errors: [], warnings: [NC.t('Empty row')], raw }); counts.skip++; return; }
      for (const [key, h] of Object.entries(headerFor)) {
        const t = byKey[key]; if (!t) continue;
        const v = raw[h]; const s = cleanText(v);
        if (t.kind === 'meta') {
          if (key === 'id') explicitId = s || null;
          else if (key === 'created_at' || key === 'updated_at') { if (s) { const iso = U.toUtcIso(s); if (iso) data[key] = iso; else warnings.push(NC.t('{col}: unreadable date "{value}"', { col: h, value: s })); } }
          else if (s) data[key] = s;
          continue;
        }
        if (t.kind === 'ref' || t.kind === 'anyref') {
          if (!s) continue;
          const r = resolveId(s, t.colls, idx, pending);
          if (r) { data[t.kind === 'ref' ? t.field : REF_ROUTE[r.coll]] = r.id; }
          else { data['__orphan_' + key] = s; }
          continue;
        }
        if (t.kind === 'refname') continue; // handled after ids (id columns win)
        if (t.kind === 'custom') { const r = parseCustom(t.def, v, h); if (r.error) errors.push(r.error); if (r.warning) warnings.push(r.warning); if (r.set) (data.custom = data.custom || {})[t.def.id] = r.value; continue; }
        // plain field
        if (t.type === 'select') {
          const vm = valueMaps[key];
          let m = vm && s in vm.values ? vm.values[s] : (s || null);
          if (vm && vm.unmapped.includes(s) && s !== '' && (m == null || m === '')) warnings.push(NC.t('{col}: value "{value}" not mapped (left empty)', { col: h, value: s }));
          if (t.boolSelect) { data.done = m === 'Done'; continue; }
          data[key] = m == null || m === '' ? null : m;
        } else if (t.type === 'number') { const n = parseNumber(v); if (Number.isNaN(n)) errors.push(NC.t('{col}: "{value}" is not a number', { col: h, value: s })); else data[key] = n; }
        else if (t.type === 'date') { if (s) { const d = U.toYmd(s); if (d) data[key] = d; else errors.push(NC.t('{col}: "{value}" is not a date', { col: h, value: s })); } else data[key] = null; }
        else if (t.type === 'time') { if (s) { const tm = parseTime(s); if (tm) data[key] = tm; else warnings.push(NC.t('{col}: unreadable time "{value}"', { col: h, value: s })); } }
        else if (t.type === 'bool') data[key] = parseBool(v);
        else if (t.type === 'tags') data[key] = s ? s.split(/[;,|]/).map((x) => x.trim()).filter(Boolean) : [];
        else data[key] = s || null;
      }
      // name-based links (only when no id link resolved)
      for (const [key, h] of Object.entries(headerFor)) {
        const t = byKey[key]; if (!t || t.kind !== 'refname') continue;
        const s = cleanText(raw[h]); if (!s) continue;
        const field = t.field;
        if (field && data[field]) continue;
        if (!field && LINKS_SET(data)) continue;
        const r = resolveName(s, t.colls, idx);
        if (r && !r.none) {
          data[field || REF_ROUTE[r.coll]] = r.id;
          if (r.ambiguous) warnings.push(NC.t('{col}: "{value}" matches {n} records; linked to the first', { col: h, value: s, n: r.ambiguous }));
          for (const k of Object.keys(data)) if (k.startsWith('__orphan_')) delete data[k];
        } else if (!Object.keys(data).some((k) => k.startsWith('__orphan_'))) data['__orphan_' + key] = s;
      }
      const orphanVals = Object.keys(data).filter((k) => k.startsWith('__orphan_')).map((k) => { const v = data[k]; delete data[k]; return v; });
      // entity-specific defaults
      if (entity === 'deals') {
        if (!data.product && !headerFor.product) data.product = derivedProduct(data.name, opts.productMode);
        if (data.stage && D.stageKind(data.stage, data.pipeline_id) === 'lost' && !data.lost_reason) data.lost_reason = opts.lostReason || NC.t('Imported — unknown');
        if (data.stage && D.stageKind(data.stage, data.pipeline_id) !== 'open' && !data.closed_at) data.closed_at = data.expected_close ? U.toUtcIso(data.expected_close + ' 12:00') : (data.updated_at || U.nowIso());
        if (data.stage && data.probability == null && !headerFor.probability) { const st = D.stage(data.stage); if (st) data.probability = st.probability; }
      }
      if (entity === 'tasks' && data.done && !data.done_at) data.done_at = data.updated_at || U.nowIso();
      if (entity === 'notes' && data.title && data.body && !headerFor.kind) data.kind = 'Note';
      if (orphanVals.length) {
        const hard = entity === 'deals' ? !data.account_id : entity === 'notes' ? !D.LINK_FIELDS.some((k) => data[k]) : false;
        (hard ? errors : warnings).push(NC.t(hard ? 'Parent not found: {names}' : 'Parent not found: {names} (imported unlinked)', { names: orphanVals.join(', ') }));
      }
      // match existing
      let matchId = null; let how = '';
      if (explicitId && (S.get(entity, explicitId) || pending[entity].has(explicitId))) { matchId = explicitId; how = 'Nano id'; }
      if (!matchId && data.zoho_id) { const z = idx.zoho[entity].get(String(data.zoho_id)); if (z) { matchId = z; how = 'Zoho id'; } }
      if (!matchId) {
        if (entity === 'contacts') { for (const k of contactKeys(data)) { const m = idx.natural.contacts.get(k); if (m) { matchId = m; how = k.startsWith('e:') ? 'email' : 'name + account'; break; } } }
        else { const k = naturalKey(entity, data); const m = k && idx.natural[entity].get(k); if (m) { matchId = m; how = 'name'; } }
      }
      const existing = matchId ? (pending[entity].get(matchId) || S.get(entity, matchId)) : null;
      let action; let record;
      if (existing) {
        // Merge: only non-empty incoming values overwrite. Keep original id, zoho_id (alt ids remembered), earliest created_at.
        record = U.clone(existing);
        const changed = [];
        if (data.custom && existing.custom) data.custom = Object.assign({}, existing.custom, data.custom); // keep values of fields not in this file
        // A duplicate (matched by alt Zoho id, email or name) only fills empty fields; the primary record's values win.
        const fillOnly = !(how === 'Nano id' || (how === 'Zoho id' && String(existing.zoho_id) === String(data.zoho_id)));
        for (const [k, v] of Object.entries(data)) {
          if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
          if (k === 'zoho_id') { if (record.zoho_id && record.zoho_id !== v) { const alts = new Set(record.zoho_alt_ids || []); if (!alts.has(v)) { alts.add(v); record.zoho_alt_ids = [...alts]; changed.push('zoho_alt_ids'); } } else if (!record.zoho_id) { record.zoho_id = v; changed.push(k); } continue; }
          if (k === 'created_at') { if (!record.created_at || v < record.created_at) { record.created_at = v; changed.push(k); } continue; }
          if (k === 'updated_at') continue;
          if ((k === 'done_at' || k === 'closed_at') && record[k]) continue; // keep the original completion/close time
          if (fillOnly && record[k] != null && record[k] !== '' && !(Array.isArray(record[k]) && !record[k].length)) continue;
          if (k === 'email' && String(record[k] || '').toLowerCase() === String(v).toLowerCase()) continue;
          if (U.stableStringify(record[k]) !== U.stableStringify(v)) { record[k] = v; changed.push(k); }
        }
        if (entity === 'deals' && changed.includes('stage') && !changed.includes('probability') && !headerFor.probability) { const st = D.stage(record.stage); if (st) record.probability = st.probability; }
        if (how !== 'Zoho id' && how !== 'Nano id' && (how === 'email' || how === 'name + account' || how === 'name')) warnings.push(NC.t('Matched existing record by {how}', { how: NC.t(how) }));
        const isPendingCreate = pending[entity].has(matchId) && pending[entity].get(matchId).__create;
        action = isPendingCreate ? 'merge' : changed.length ? 'update' : 'unchanged';
        if (changed.length) record.updated_at = data.updated_at && data.updated_at > (existing.updated_at || '') ? data.updated_at : U.nowIso();
        record.__changed = changed;
      } else {
        const withId = Object.assign({}, data); if (explicitId) withId.id = explicitId;
        record = D.withDefaults(entity, withId);
        record.__create = true; action = 'create';
        if (!data.updated_at && data.created_at) record.updated_at = data.created_at;
      }
      // validate final record
      const clean = stripInternal(record);
      for (const e of D.validate(entity, clean)) {
        if (missingRefMsgs.has(e) && pendingHas(pending, clean)) continue;
        if (!errors.includes(e)) errors.push(e);
      }
      for (const [k, f] of Object.entries(fieldDefs)) if (f.type === 'ref' && clean[k] && !S.get(f.ref, clean[k]) && !(pending[f.ref] && pending[f.ref].has(clean[k]))) { /* reported by validate */ }
      if (errors.length) { rows.push({ row: rowNum, action: 'error', errors, warnings, raw }); counts.error++; return; }
      if (action === 'create' || action === 'merge' || action === 'update') {
        pending[entity].set(record.id, record);
        indexRecord(entity, clean, idx.zoho[entity], idx.name[entity], idx.natural[entity]);
      }
      rows.push({ row: rowNum, action, id: record.id, how, errors, warnings, raw });
      counts[action === 'merge' ? 'update' : action]++;
      if (warnings.length) counts.warnings++;
    });
    return { entity, rows, counts, records: pending[entity] };
  }
  function LINKS_SET(data) { return D.LINK_FIELDS.some((k) => data[k]); }
  function pendingHas(pending, rec) { return Object.keys(pending).some((c) => D.FIELDS[c] && D.FIELDS[c].some((f) => f.type === 'ref' && rec[f.key] && pending[f.ref] && pending[f.ref].has(rec[f.key]))); }
  function stripInternal(r) { const o = {}; for (const k of Object.keys(r)) if (!k.startsWith('__')) o[k] = r[k]; return o; }
  /** Product for a deal imported without a product column: a fixed choice, or derived from the deal name using the catalog. */
  function derivedProduct(name, mode) {
    if (mode && mode !== 'derive') return mode;
    const items = NC.config.catalogItems().map((i) => i.name); if (!items.length) return null;
    const n = U.norm(name); const hits = items.filter((i) => n.includes(U.norm(i)));
    if (hits.length === 1) return hits[0];
    const cat = NC.config.get().catalog;
    if (cat.allow_both && items.length > 1) return 'Both'; // Nano rule: unclear → Both
    const def = cat.default_item && NC.config.catalogItems().find((i) => i.id === cat.default_item || i.name === cat.default_item);
    return hits[0] || (def ? def.name : null); // otherwise first hit, then the workspace default, else blank
  }

  /** Parse one custom-field cell. Returns {set, value, error, warning}. */
  function parseCustom(f, v, h) {
    const s = cleanText(v); const o = f.options || [];
    if (!s) return { set: false }; // empty cells never overwrite (same rule as built-in fields)
    const pick = (x) => o.find((y) => y.toLowerCase() === x.toLowerCase());
    switch (f.type) {
      case 'number': case 'money': { const n = parseNumber(s); return Number.isNaN(n) ? { error: NC.t('{col}: "{value}" is not a number', { col: h, value: s }) } : { set: true, value: n }; }
      case 'date': { const d = U.toYmd(s); return d ? { set: true, value: d } : { error: NC.t('{col}: "{value}" is not a date', { col: h, value: s }) }; }
      case 'checkbox': return { set: true, value: parseBool(s) };
      case 'url': return U.safeUrl(s) ? { set: true, value: s } : { error: NC.t('{col}: "{value}" is not a web address (http/https)', { col: h, value: s }) };
      case 'select': { const m = pick(s); return m ? { set: true, value: m } : { set: true, value: null, warning: NC.t('{col}: "{value}" is not one of the options (left empty; add it in Settings → Custom fields)', { col: h, value: s }) }; }
      case 'multiselect': {
        const parts = s.split(/[;|]/).map((x) => x.trim()).filter(Boolean); const ok = parts.map(pick).filter(Boolean); const bad = parts.filter((x) => !pick(x));
        return { set: true, value: ok, warning: bad.length ? NC.t('{col}: "{value}" is not one of the options (left empty; add it in Settings → Custom fields)', { col: h, value: bad.join('; ') }) : null };
      }
      default: return { set: true, value: s };
    }
  }

  // ---------- Execute ----------
  async function execute(p, meta = {}) {
    const batch = U.newId('imp');
    const creates = []; const updates = []; const snapshots = [];
    for (const r of p.records.values()) {
      const clean = stripInternal(r);
      if (r.__create) { clean.source_import = batch; creates.push(clean); }
      else { const prev = S.get(p.entity, r.id); if (prev) snapshots.push(U.clone(prev)); updates.push(clean); }
    }
    await S.putMany(p.entity, creates);
    await S.putMany(p.entity, updates);
    const report = p.rows.filter((r) => r.errors.length || r.warnings.length).map((r) => ({ row: r.row, action: r.action, errors: r.errors, warnings: r.warnings }));
    const rec = { id: batch, entity: p.entity, file: meta.file || null, at: U.nowIso(), created_at: U.nowIso(), updated_at: U.nowIso(), owner: D.settings().default_owner,
      counts: Object.assign({}, p.counts, { created: creates.length, updated: updates.length }), created_ids: creates.map((r) => r.id), snapshots, report, undone: false };
    await S.put('imports', rec);
    return rec;
  }
  /** Undo an import: delete records it created (and their dependents' links are left for the user), restore records it updated. */
  async function undoImport(batchId) {
    const imp = S.get('imports', batchId); if (!imp || imp.undone) return null;
    const present = imp.created_ids.filter((id) => S.get(imp.entity, id));
    // Unlink anything that now points at records we're removing (e.g. contacts imported later that link to these accounts).
    const updates = new Map();
    const removing = new Set(present);
    for (const id of present) for (const ref of D.referencesTo(imp.entity, id)) {
      if (ref.coll === imp.entity && removing.has(ref.rec.id)) continue;
      const k = ref.coll + ':' + ref.rec.id; const r = updates.get(k) || { coll: ref.coll, rec: U.clone(ref.rec) }; r.rec[ref.field] = null; updates.set(k, r);
    }
    const blocked = [];
    for (const { coll, rec } of updates.values()) {
      if ((coll === 'deals' && !rec.account_id) || (coll === 'notes' && !D.LINK_FIELDS.some((f) => rec[f]))) blocked.push(coll + ' ' + D.displayName(coll, rec));
    }
    if (blocked.length) throw new Error(NC.t('Undo the later imports first: {n} record(s) depend on this import (e.g. {examples}).', { n: blocked.length, examples: blocked.slice(0, 3).join('; ') }));
    for (const { coll, rec } of updates.values()) await S.put(coll, Object.assign(rec, { updated_at: U.nowIso() }));
    await S.deleteMany(imp.entity, present);
    await S.putMany(imp.entity, imp.snapshots || []);
    await S.put('imports', Object.assign(U.clone(imp), { undone: true, undone_at: U.nowIso(), updated_at: U.nowIso() }));
    return { deleted: present.length, restored: (imp.snapshots || []).length, unlinked: updates.size };
  }
  async function rememberMapping(entity, mapping, valueMaps) {
    const s = D.settings(); const im = Object.assign({}, s.import_mappings || {});
    im[entity] = mapping;
    const vm = {}; for (const [k, v] of Object.entries(valueMaps || {})) vm[k] = v.values;
    im['values:' + entity] = Object.assign({}, im['values:' + entity] || {}, vm);
    await D.saveSettings({ import_mappings: im });
  }

  function errorCsv(parsed, p) {
    const headers = ['Row', 'Problem', ...parsed.headers];
    const rows = p.rows.filter((r) => r.errors.length || r.warnings.length).map((r) => [r.row, [...r.errors.map((e) => 'ERROR: ' + e), ...r.warnings.map((w) => 'Warning: ' + w)].join(' | '), ...parsed.headers.map((h) => r.raw[h])]);
    return NC.csv.stringify(headers, rows);
  }

  // ---------- CSV export ----------
  const NAME_COLS = { account_id: ['Account Name', 'accounts'], primary_contact_id: ['Contact Name', 'contacts'], deal_id: ['Deal Name', 'deals'], contact_id: ['Contact Name', 'contacts'], trial_id: ['Trial Name', 'trials'], parent_account_id: ['Parent Account', 'accounts'] };
  function exportColumns(entity) {
    const cols = [{ h: 'Nano Id', get: (r) => r.id }, { h: 'Record Id', get: (r) => r.zoho_id || '' }];
    for (const f of D.FIELDS[entity]) {
      if (entity === 'tasks' && f.key === 'done') { cols.push({ h: 'Status', get: (r) => (r.done ? 'Completed' : 'Not Started') }); continue; }
      cols.push({ h: f.csv, get: (r) => { const v = r[f.key]; return f.type === 'bool' ? (v ? 'true' : 'false') : v == null ? '' : v; } });
      if (f.type === 'ref' && NAME_COLS[f.key] && !(entity === 'notes')) {
        const [h, c] = NAME_COLS[f.key];
        if (entity === 'tasks' && f.key === 'deal_id') cols.push({ h: 'Related To', get: (r) => D.nameOf('deals', r.deal_id) });
        else if (entity === 'tasks' && f.key === 'contact_id') cols.push({ h: 'Contact Name', get: (r) => D.nameOf('contacts', r.contact_id) });
        else if (entity !== 'tasks' || f.key === 'account_id') cols.push({ h, get: (r) => D.nameOf(c, r[f.key]) });
      }
    }
    if (entity === 'notes') cols.push({ h: 'Note Title', get: (r) => r.title || '' });
    for (const f of (NC.customFields ? NC.customFields.defs(entity) : [])) cols.push({ h: f.label, get: (r) => NC.customFields.csvValue(f, r.custom && r.custom[f.id]) });
    cols.push({ h: 'Owner', get: (r) => r.owner || '' }, { h: 'Created Time', get: (r) => r.created_at || '' }, { h: 'Modified Time', get: (r) => r.updated_at || '' });
    // de-duplicate header names (e.g. two "Account Name")
    const seen = {}; for (const c of cols) { if (seen[c.h]) c.h = c.h + ' (' + (++seen[c.h]) + ')'; else seen[c.h] = 1; }
    return cols;
  }
  function exportCsv(entity) {
    const cols = exportColumns(entity);
    const list = S.list(entity).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || a.id.localeCompare(b.id));
    return NC.csv.stringify(cols.map((c) => c.h), list.map((r) => cols.map((c) => c.get(r))));
  }

  NC.importer = { ENTITY_ORDER, SYN, targets, suggestMapping, suggestValueMaps, plan, execute, undoImport, rememberMapping, errorCsv, exportCsv, exportColumns, derivedProduct, cleanText };
})(globalThis.NC = globalThis.NC || {});
