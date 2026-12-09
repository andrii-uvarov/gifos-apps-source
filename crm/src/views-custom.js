/* CRM — custom fields, custom record types and modules (G2).
 * Custom field definitions live in config.custom_fields.<record type>; values on the record under `custom: {cf_x: value}`.
 * Custom record types live in config.custom_types[]; each has its own object store named by its id (ct_<slug>).
 * All user text (labels, options, values) is rendered through the escaping `html` template. */
(function (NC) {
  'use strict';
  const U = NC.util; const S = NC.storage; const D = NC.db; const ui = NC.ui; const { html, raw } = U;
  const V = ui.views;
  const T = (k, p) => NC.t(k, p); const Lb = (c) => NC.i18n.label(c); const lw = (s) => NC.i18n.lower(s);
  const C = () => NC.config.get();

  const TYPES = ['text', 'number', 'money', 'date', 'select', 'multiselect', 'checkbox', 'url'];
  const TYPE_LABEL = () => ({ text: T('Text'), number: T('Number'), money: T('Money'), date: T('Date'), select: T('Choice (one)'), multiselect: T('Choice (several)'), checkbox: T('Checkbox'), url: T('Web address') });
  const isEmpty = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);
  const slug = (s) => U.norm(s).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'x';

  // ---------- Definitions ----------
  function types(all) { return (C().custom_types || []).filter((t) => all || t.enabled !== false); }
  function defs(coll, includeHidden) { return (((C().custom_fields || {})[coll]) || []).filter((f) => includeHidden || !f.hidden); }
  const value = (r, f) => (r && r.custom ? r.custom[f.id] : undefined);

  /** Plain text of a value (search, CSV, report keys). */
  function plain(f, v) {
    if (isEmpty(v)) return '';
    if (f.type === 'multiselect') return [].concat(v).join('; ');
    if (f.type === 'checkbox') return v ? T('Yes') : T('No');
    if (f.type === 'money') return U.money(v);
    if (f.type === 'date') return U.fmtDate(v);
    if (f.type === 'number') return U.num(v);
    return String(v);
  }
  function csvValue(f, v) {
    if (f.type === 'checkbox') return v ? 'true' : 'false';
    if (isEmpty(v)) return '';
    if (f.type === 'multiselect') return [].concat(v).join('; ');
    return v;
  }
  /** Display value (escaped; URLs become safe links). */
  function show(f, v) {
    if (f.type === 'checkbox') return v ? '✓' : '';
    if (isEmpty(v)) return '';
    if (f.type === 'url') { const u = U.safeUrl(v); return u ? html`<a href="${u}" target="_blank" rel="noopener noreferrer">${v}</a>` : String(v); }
    return plain(f, v);
  }

  // ---------- Schema sync (dynamic fields, link fields, import order) ----------
  const BASE = { links: D.LINK_FIELDS.slice(), tasks: D.FIELDS.tasks.slice(), notes: D.FIELDS.notes.slice(), order: NC.importer.ENTITY_ORDER.slice() };
  function sync() {
    const all = types(true); const on = types(false);
    const firstPipe = (NC.config.pipelines()[0] || {}).id;
    for (const t of all) {
      D.PREFIX[t.id] = 'ct';
      D.FIELDS[t.id] = [
        { key: 'name', label: 'Name', type: 'text', required: true, csv: 'Name' },
        { key: 'account_id', label: 'Account', type: 'ref', ref: 'accounts', csv: 'Account Name.id' },
        ...(t.is_pipeline ? [{ key: 'stage', label: 'Stage', type: 'select', options: 'pipe:' + (NC.config.pipelines().some((p) => p.id === t.pipeline_id) ? t.pipeline_id : firstPipe), csv: 'Stage' }] : []),
        { key: 'description', label: 'Description', type: 'textarea', csv: 'Description' },
      ];
    }
    D.LINK_FIELDS.length = 0; D.LINK_FIELDS.push(...BASE.links, ...all.map((t) => t.id + '_id'));
    const linkDefs = on.map((t) => ({ key: t.id + '_id', label: t.id, type: 'ref', ref: t.id, csv: (t.label_one || t.id) + ' Id' }));
    const desc = BASE.tasks.findIndex((f) => f.key === 'description');
    D.FIELDS.tasks = [...BASE.tasks.slice(0, desc), ...linkDefs, ...BASE.tasks.slice(desc)];
    D.FIELDS.notes = [...BASE.notes, ...linkDefs];
    const O = NC.importer.ENTITY_ORDER; O.length = 0; O.push(BASE.order[0], ...on.map((t) => t.id), ...BASE.order.slice(1));
  }

  // ---------- Validation ----------
  function validate(coll, r) {
    const errs = [];
    for (const f of defs(coll)) {
      const v = value(r, f);
      if (isEmpty(v) || (f.type === 'checkbox' && !v)) { if (f.required && f.type !== 'checkbox') errs.push(T('{field} is required', { field: f.label })); continue; }
      if ((f.type === 'number' || f.type === 'money') && !(typeof v === 'number' && isFinite(v))) errs.push(T('{field} must be a number', { field: f.label }));
      if (f.type === 'date' && !U.isYmd(v)) errs.push(T('{field} must be a date (YYYY-MM-DD)', { field: f.label }));
      if (f.type === 'select' && !(f.options || []).includes(v)) errs.push(T('{field}: "{value}" is not an allowed value', { field: f.label, value: v }));
      if (f.type === 'multiselect') for (const x of [].concat(v)) if (!(f.options || []).includes(x)) errs.push(T('{field}: "{value}" is not an allowed value', { field: f.label, value: x }));
      if (f.type === 'url' && !U.safeUrl(v)) errs.push(T('{field} must be a web address (http/https)', { field: f.label }));
    }
    return errs;
  }

  // ---------- Forms ----------
  function input(f, v) {
    const id = 'f_' + f.id; const req = f.required ? 'required' : '';
    switch (f.type) {
      case 'number': case 'money': return html`<input id="${id}" name="${f.id}" type="number" inputmode="decimal" step="any" value="${v == null ? '' : v}" ${req}>`;
      case 'date': return html`<input id="${id}" name="${f.id}" type="date" value="${v || ''}" ${req}>`;
      case 'checkbox': return html`<input id="${id}" name="${f.id}" type="checkbox" ${v ? 'checked' : ''}>`;
      case 'url': return html`<input id="${id}" name="${f.id}" type="text" inputmode="url" autocapitalize="off" value="${v || ''}" ${req}>`;
      case 'select': { const o = f.options || []; const list = v && !o.includes(v) ? [...o, v] : o; return html`<select id="${id}" name="${f.id}" ${req}><option value="">—</option>${list.map((x) => html`<option value="${x}" ${x === v ? 'selected' : ''}>${x}</option>`)}</select>`; }
      case 'multiselect': { const vals = [].concat(v || []); return html`<div class="chips" role="group" id="${id}" aria-label="${f.label}">${(f.options || []).map((x) => html`<label class="chip"><input type="checkbox" name="${f.id}" value="${x}" ${vals.includes(x) ? 'checked' : ''}><span>${x}</span></label>`)}</div>`; }
      default: return html`<input id="${id}" name="${f.id}" type="text" value="${v == null ? '' : v}" ${req}>`;
    }
  }
  function formSection(coll, rec) {
    const fs = defs(coll); if (!fs.length) return '';
    return html`<fieldset class="span2 more-fields"><legend>${T('More fields')}</legend><div class="grid2">${fs.map((f) => html`<div class="field ${f.type === 'multiselect' ? 'span2' : ''} ${f.type === 'checkbox' ? 'bool' : ''}">
      <label for="f_${f.id}">${f.label}${f.required ? html`<span class="req" aria-hidden="true">*</span>` : ''}${f.type === 'money' ? ' (' + U.currencyCode() + ')' : ''}</label>${input(f, value(rec, f))}</div>`)}</div></fieldset>`;
  }
  /** Read custom values from a form; hidden fields keep their stored values. */
  function readForm(coll, form) {
    const rec = form.dataset.recId ? S.get(coll, form.dataset.recId) : null;
    const out = Object.assign({}, (rec && rec.custom) || {});
    for (const f of defs(coll)) {
      if (f.type === 'multiselect') { out[f.id] = Array.from(form.querySelectorAll('input[name="' + f.id + '"]:checked')).map((b) => b.value); continue; }
      const el = form.elements[f.id]; if (!el) continue;
      if (f.type === 'checkbox') { out[f.id] = el.checked; continue; }
      const s = el.value.trim();
      out[f.id] = s === '' ? null : (f.type === 'number' || f.type === 'money') ? Number(s) : s;
    }
    return out;
  }

  // ---------- List / detail hooks (called from views-records.js) ----------
  const hooks = {
    searchText: (coll, r) => defs(coll).filter((f) => f.searchable).map((f) => plain(f, value(r, f))).join(' '),
    match(coll, r, st) {
      for (const f of defs(coll).filter((x) => x.filterable)) {
        const want = st.f[f.id]; if (!want) continue; const v = value(r, f);
        if (f.type === 'multiselect' ? ![].concat(v || []).includes(want) : f.type === 'checkbox' ? (want === 'yes') !== !!v : String(v == null ? '' : v) !== want) return false;
      }
      return true;
    },
    sortGetter(coll, key) { const f = defs(coll).find((x) => x.id === key); return f ? (r) => { const v = value(r, f); return Array.isArray(v) ? v.join('; ') : typeof v === 'boolean' ? (v ? 1 : 0) : v; } : null; },
    filters(coll) {
      return defs(coll).filter((f) => f.filterable && ['select', 'multiselect', 'checkbox'].includes(f.type)).map((f) => (f.type === 'checkbox'
        ? ui.filterSelect(coll, f.id, f.label, ['yes', 'no'], (o) => (o === 'yes' ? T('Yes') : T('No')))
        : ui.filterSelect(coll, f.id, f.label, f.options || [])));
    },
    listHeads: (coll) => defs(coll).filter((f) => f.show_in_list).map((f) => ui.sortHeader(coll, f.id, f.label)),
    listCells: (coll, r) => defs(coll).filter((f) => f.show_in_list).map((f) => html`<td data-label="${f.label}" class="${f.type === 'number' || f.type === 'money' ? 'num' : ''}">${show(f, value(r, f))}</td>`),
    detail: (coll, r) => defs(coll).map((f) => ui.field(f.label, show(f, value(r, f)))),
    accountSections(a) {
      return types().filter((t) => S.has(t.id)).map((t) => {
        const list = S.list(t.id).filter((r) => r.account_id === a.id);
        return ui.section(Lb(t.id).title, list.length, list.length ? html`<ul class="mini">${list.map((r) => html`<li>${ui.link(t.id, r.id)}${r.stage ? html` ${ui.badge(r.stage)}` : ''}</li>`)}</ul>` : html`<p class="muted">${T('None yet.')}</p>`, ui.addBtn(t.id, { account_id: a.id }, false));
      });
    },
    taskLinks: (tk) => types().map((t) => tk[t.id + '_id'] && ui.link(t.id, tk[t.id + '_id'])).filter(Boolean),
    noteLinks: (n, ctx) => types().filter((t) => t.id !== ctx && n[t.id + '_id']).map((t) => ui.link(t.id, n[t.id + '_id'])).filter(Boolean),
  };

  // ---------- Reports: open pipeline grouped by a custom field ----------
  function reportFields() {
    const out = [];
    for (const coll of ['deals', 'accounts']) for (const f of defs(coll)) if (f.reportable && ['select', 'multiselect', 'checkbox'].includes(f.type)) out.push({ key: coll + ':' + f.id, coll, f, label: coll === 'accounts' ? Lb('accounts').one + ': ' + f.label : f.label });
    return out;
  }
  function byCustom(key) {
    const rf = reportFields().find((x) => x.key === key); if (!rf) return [];
    const m = new Map(); const none = T('(none)');
    const order = rf.f.type === 'checkbox' ? [T('Yes'), T('No')] : [...(rf.f.options || []), none];
    for (const d of S.list('deals')) {
      if (D.stageKind(d.stage, d.pipeline_id) !== 'open') continue;
      const src = rf.coll === 'accounts' ? S.get('accounts', d.account_id) : d; const v = value(src, rf.f);
      const keys = rf.f.type === 'checkbox' ? [v ? T('Yes') : T('No')] : rf.f.type === 'multiselect' ? ([].concat(v || []).length ? [].concat(v) : [none]) : [isEmpty(v) ? none : String(v)];
      for (const k of keys) { if (!m.has(k)) m.set(k, { key: k, count: 0, amount_usd: 0, weighted_usd: 0 }); const r = m.get(k); r.count++; r.amount_usd += d.amount_usd || 0; r.weighted_usd += (Number(d.amount_usd) || 0) * (Number(d.probability) || 0) / 100; }
    }
    return [...m.values()].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  }

  // ---------- Custom record type screens ----------
  V.ct = {
    get nav() { return 'ct/' + (ui.route && ui.route.id); },
    render(route) {
      const t = NC.config.customType(route.id);
      if (!t || t.enabled === false || !S.has(t.id)) return ui.empty(T('Not found'), T('This record type is switched off or was deleted.'), html`<a class="btn" href="#/dashboard">${T('Dashboard')}</a>`);
      return route.sub ? detail(t, route.sub) : list(t);
    },
  };
  function list(t) {
    const st = ui.listState(t.id, {}); const q = U.norm(st.q);
    const stageOpts = t.is_pipeline ? D.options(D.FIELDS[t.id].find((f) => f.key === 'stage').options) : null;
    let rows = S.list(t.id).filter((r) => (!st.f.stage || r.stage === st.f.stage) && hooks.match(t.id, r, st)
      && (!q || U.norm([r.name, r.description, D.nameOf('accounts', r.account_id), hooks.searchText(t.id, r)].join(' ')).includes(q)));
    rows = ui.sortBy(rows, st.sort || 'name', st.dir, st.sort === 'account' ? (r) => D.nameOf('accounts', r.account_id) : hooks.sortGetter(t.id, st.sort) || undefined);
    const shown = rows.slice(0, st.limit); const L = Lb(t.id);
    return html`<div class="page-head"><h1>${L.title} <span class="count">${U.num(rows.length)}</span></h1><div class="head-actions"><button type="button" class="btn primary" data-new="${t.id}">${T('+ New {type}', { type: lw(L.one) })}</button></div></div>
      <div class="toolbar"><input type="search" id="ct_q" data-search="${t.id}" value="${st.q}" placeholder="${T('Search…')}" aria-label="${T('Search')}">${stageOpts ? ui.filterSelect(t.id, 'stage', T('Stage'), stageOpts) : ''}${hooks.filters(t.id)}</div>
      ${!rows.length ? ui.empty(S.count(t.id) ? T('No matches') : T('No {types} yet', { types: lw(L.many) }), '', html`<button type="button" class="btn primary" data-new="${t.id}">${T('+ New {type}', { type: lw(L.one) })}</button>`)
        : html`<section class="card section"><div class="table-wrap"><table class="list"><thead><tr>${ui.sortHeader(t.id, 'name', T('Name'))}${ui.sortHeader(t.id, 'account', Lb('accounts').one)}${stageOpts ? ui.sortHeader(t.id, 'stage', T('Stage')) : ''}${hooks.listHeads(t.id)}</tr></thead>
          <tbody>${shown.map((r) => html`<tr><td data-label="${T('Name')}">${ui.link(t.id, r.id)}</td><td data-label="${Lb('accounts').one}">${r.account_id ? ui.link('accounts', r.account_id) : ''}</td>${stageOpts ? html`<td data-label="${T('Stage')}">${r.stage ? ui.badge(r.stage) : ''}</td>` : ''}${hooks.listCells(t.id, r)}</tr>`)}</tbody></table></div>${ui.moreButton(t.id, shown.length, rows.length)}</section>`}`;
  }
  function detail(t, id) {
    const r = S.get(t.id, id); const L = Lb(t.id);
    if (!r) return ui.empty(T('Not found'), T('It may have been deleted.'), html`<a class="btn" href="#/ct/${t.id}">${T('Back to {types}', { types: lw(L.title) })}</a>`);
    const link = { [t.id + '_id']: r.id }; if (r.account_id) link.account_id = r.account_id;
    const tasks = S.list('tasks').filter((x) => x[t.id + '_id'] === r.id); const notes = S.list('notes').filter((x) => x[t.id + '_id'] === r.id);
    return html`<div class="crumbs"><a href="#/ct/${t.id}">${L.title}</a> ›${r.account_id ? html` ${ui.link('accounts', r.account_id)} ›` : ''}</div>
      <div class="page-head"><div><h1>${r.name}</h1><div class="meta">${r.stage ? ui.badge(r.stage) : ''}</div></div>
        <div class="head-actions"><button type="button" class="btn" data-edit="${t.id}:${r.id}">${T('Edit')}</button><button type="button" class="btn danger-outline" data-delete="${t.id}:${r.id}">${T('Delete')}</button></div></div>
      <div class="quick-actions"><button type="button" class="btn" data-new="tasks" data-preset='${ui.linksAttr(Object.assign({ type: 'Follow-up' }, link))}'>⏰ ${T('Add follow-up')}</button></div>
      <div class="detail-grid"><div class="col-main">${ui.section(T('Timeline'), notes.length, html`${ui.quickNote(link)}${ui.timeline(notes, { ctx: t.id })}`)}</div>
      <div class="col-side"><section class="card section"><dl class="kvs">${ui.field(Lb('accounts').one, r.account_id ? ui.link('accounts', r.account_id) : '')}${ui.field(T('Stage'), r.stage)}${hooks.detail(t.id, r)}${ui.field(T('Owner'), r.owner)}${ui.field(T('Description'), r.description)}${ui.field(T('Updated'), U.fmtDateTime(r.updated_at))}</dl></section>
        ${ui.section(Lb('tasks').title, tasks.filter((x) => !x.done).length, ui.taskList(tasks), ui.addBtn('tasks', link))}</div></div>`;
  }

  // ---------- Settings: modules, custom fields, custom record types ----------
  const FIELD_COLLS = () => [['accounts', Lb('accounts').title], ['contacts', Lb('contacts').title], ['deals', Lb('deals').title], ['tasks', Lb('tasks').title],
    ...(NC.config.moduleOn('trials') ? [['trials', Lb('trials').title]] : []), ...types().map((t) => [t.id, Lb(t.id).title])];
  function fieldRow(f, i) {
    const TL = TYPE_LABEL(); const fixed = !!f.id;
    const chk = (k, l) => html`<label class="check"><input type="checkbox" name="${k}" ${f[k] ? 'checked' : ''}> ${l}</label>`;
    return html`<div class="cf-row ${f.hidden ? 'is-hidden' : ''}" data-i="${i}" data-id="${f.id || ''}">
      <input name="label" value="${f.label || ''}" aria-label="${T('Field name')}" placeholder="${T('Field name')}" required>
      <select name="type" aria-label="${T('Type')}" ${fixed ? 'disabled' : ''}>${TYPES.map((k) => html`<option value="${k}" ${k === f.type ? 'selected' : ''}>${TL[k]}</option>`)}</select>
      <input name="options" value="${(f.options || []).join('; ')}" aria-label="${T('Options (separate with ;)')}" placeholder="${T('Options (separate with ;)')}" ${f.type === 'select' || f.type === 'multiselect' ? '' : 'hidden'}>
      <div class="cf-flags">${chk('required', T('Required'))}${chk('show_in_list', T('List column'))}${chk('filterable', T('Filter'))}${chk('searchable', T('Search'))}${chk('reportable', T('Reports'))}</div>
      ${f.hidden ? html`<span class="badge">${T('Hidden')}</span> <button type="button" class="btn small" data-cf-restore="${i}">${T('Restore')}</button>` : html`<button type="button" class="btn small ghost" data-cf-del="${i}" aria-label="${T('Remove')}">✕</button>`}</div>`;
  }
  function settingsSections() {
    const cfg = C(); const mods = cfg.modules || {}; const bf = (k) => NC.config.fieldVisible(k.split('.')[0], k.split('.')[1]);
    const coll = ui.state.cfColl && FIELD_COLLS().some(([k]) => k === ui.state.cfColl) ? ui.state.cfColl : 'accounts';
    const fs = defs(coll, true); const ru = NC.i18n.lang === 'ru';
    // Agriculture modules are offered only where they make sense (agriculture template, or already in use).
    const agri = cfg.template === 'agriculture-nano' || mods.trials !== false || S.count('trials') > 0 || ['accounts.crops', 'accounts.acreage', 'trials.crop'].some(bf);
    const box = (name, checked, label, hint) => html`<label class="check mod"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}> <span><b>${label}</b>${hint ? html`<br><small class="muted">${hint}</small>` : ''}</span></label>`;
    return html`<form class="card section form" id="settings-modules"><h2>${T('Modules')}</h2><p class="muted">${T('Switching a module off hides it everywhere. Its data is kept and comes back when you switch it on.')}</p>
        <div class="grid2">${agri ? box('trials', mods.trials !== false, Lb('trials').title, T('Field trials with crop, location and results.')) : ''}${box('reports', mods.reports !== false, T('Reports'))}${box('calendar_ics', mods.calendar_ics !== false, T('Calendar export (.ics)'))}
          ${!agri ? '' : html`${box('bf:accounts.crops', bf('accounts.crops'), T('Crops'), T('Field on {types}', { types: lw(Lb('accounts').title) }))}${box('bf:accounts.acreage', bf('accounts.acreage'), T('Acreage (acres)'), T('Field on {types}', { types: lw(Lb('accounts').title) }))}${box('bf:trials.crop', bf('trials.crop'), T('Crop'), T('Field on {types}', { types: lw(Lb('trials').title) }))}`}</div>
        <div class="actions left"><button class="btn primary">${T('Save modules')}</button></div></form>
      <form class="card section form" id="settings-fields" data-coll="${coll}"><h2>${T('Custom fields')}</h2><p class="muted">${T('Extra fields for your records: shown in forms ("More fields"), detail pages and CSV files, and optionally as list columns, filters, search and reports.')}</p>
        <div class="toolbar"><label class="filter">${T('Record type')} <select data-cf-coll>${FIELD_COLLS().map(([k, l]) => html`<option value="${k}" ${k === coll ? 'selected' : ''}>${l}</option>`)}</select></label></div>
        <div class="cf-edit">${fs.map((f, i) => fieldRow(f, i))}</div>${fs.length ? '' : html`<p class="muted cf-none">${T('No custom fields yet.')}</p>`}
        <div class="actions left"><button type="button" class="btn" data-cf-add>${T('+ Add field')}</button><button class="btn primary">${T('Save fields')}</button></div></form>
      <form class="card section form" id="settings-types"><h2>${T('Custom record types')}</h2><p class="muted">${T('Your own kinds of records (e.g. Properties, Orders, Subscriptions), linked to {types}, with their own fields, tasks and notes.', { types: lw(Lb('accounts').title) })}</p>
        <div class="ct-edit">${types(true).map((t) => html`<div class="ct-row" data-id="${t.id}">
          <input name="icon" value="${t.icon || '📁'}" aria-label="${T('Icon')}" maxlength="4" class="ct-icon">
          <input name="label_one" value="${t.label_one || ''}" aria-label="${T('Singular')}" placeholder="${T('Singular')}" required>
          ${ru ? html`<input name="label_few" value="${t.label_few || ''}" aria-label="${T('2–4')}" placeholder="${T('2–4')}">` : ''}
          <input name="label_many" value="${t.label_many || ''}" aria-label="${ru ? T('5+') : T('Plural')}" placeholder="${ru ? T('5+') : T('Plural')}" required>
          <label class="check"><input type="checkbox" name="is_pipeline" ${t.is_pipeline ? 'checked' : ''}> ${T('Uses stages')}</label>
          <select name="pipeline_id" aria-label="${T('Pipeline')}">${NC.config.pipelines().map((p) => html`<option value="${p.id}" ${p.id === t.pipeline_id ? 'selected' : ''}>${p.name}</option>`)}</select>
          <label class="check"><input type="checkbox" name="enabled" ${t.enabled !== false ? 'checked' : ''}> ${T('On')}</label>
          <span class="muted small">${NC.i18n.labelN(t.id, S.has(t.id) ? S.count(t.id) : 0)}</span>
          <button type="button" class="btn small danger-outline" data-ct-del="${t.id}">${T('Delete')}</button></div>`)}</div>
        ${types(true).length ? '' : html`<p class="muted">${T('No custom record types yet.')}</p>`}
        <div class="actions left"><button type="button" class="btn" data-ct-add>${T('+ Add record type')}</button>${types(true).length ? html`<button class="btn primary">${T('Save record types')}</button>` : ''}</div></form>`;
  }
  function readFieldRows() {
    return Array.from(document.querySelectorAll('#settings-fields .cf-row')).map((r) => {
      const g = (n) => r.querySelector('[name=' + n + ']');
      return { id: r.dataset.id || '', label: g('label').value.trim(), type: g('type').value, options: [...new Set(g('options').value.split(/[;\n]/).map((x) => x.trim()).filter(Boolean))],
        required: g('required').checked, show_in_list: g('show_in_list').checked, filterable: g('filterable').checked, searchable: g('searchable').checked, reportable: g('reportable').checked, hidden: r.classList.contains('is-hidden') };
    });
  }
  async function saveFields(coll, rows) {
    const cf = Object.assign({}, C().custom_fields || {}); const used = new Set(rows.map((r) => r.id).filter(Boolean));
    const out = rows.map((r) => { let id = r.id; if (!id) { id = 'cf_' + slug(r.label); while (used.has(id)) id += '_2'; used.add(id); } return Object.assign({}, r, { id, options: r.type === 'select' || r.type === 'multiselect' ? r.options : [] }); });
    cf[coll] = out; await NC.config.save({ custom_fields: cf });
  }
  async function stripValues(coll, id) {
    if (!S.has(coll)) return;
    const upd = S.list(coll).filter((r) => r.custom && id in r.custom).map((r) => { const c = U.clone(r); delete c.custom[id]; c.updated_at = U.nowIso(); return c; });
    await S.putMany(coll, upd);
  }

  document.addEventListener('submit', async (e) => {
    const f = e.target;
    if (f.id === 'settings-modules') {
      e.preventDefault();
      const modules = Object.assign({}, C().modules, { trials: f.trials ? f.trials.checked : C().modules.trials, reports: f.reports.checked, calendar_ics: f.calendar_ics.checked });
      const builtin = Object.assign({}, C().builtin_fields);
      for (const k of ['accounts.crops', 'accounts.acreage', 'trials.crop']) if (f['bf:' + k]) builtin[k] = Object.assign({}, builtin[k], { visible: f['bf:' + k].checked });
      await NC.config.save({ modules, builtin_fields: builtin }); ui.toast(T('Modules saved')); ui.render({ keepScroll: true });
    } else if (f.id === 'settings-fields') {
      e.preventDefault();
      const rows = readFieldRows();
      if (rows.some((r) => !r.label)) return ui.toast(T('Every field needs a name.'), { error: true });
      if (new Set(rows.map((r) => U.norm(r.label))).size !== rows.length) return ui.toast(T('Field names must be unique.'), { error: true });
      if (rows.some((r) => (r.type === 'select' || r.type === 'multiselect') && !r.options.length)) return ui.toast(T('Choice fields need at least one option.'), { error: true });
      await saveFields(f.dataset.coll, rows); ui.toast(T('Fields saved')); ui.render({ keepScroll: true });
    } else if (f.id === 'settings-types') {
      e.preventDefault();
      const rows = Array.from(f.querySelectorAll('.ct-row')).map((r) => { const g = (n) => r.querySelector('[name=' + n + ']'); return { id: r.dataset.id, icon: g('icon').value.trim() || '📁', label_one: g('label_one').value.trim(), label_few: g('label_few') ? g('label_few').value.trim() : undefined, label_many: g('label_many').value.trim(), is_pipeline: g('is_pipeline').checked, pipeline_id: g('pipeline_id').value, enabled: g('enabled').checked }; });
      if (rows.some((r) => !r.label_one || !r.label_many)) return ui.toast(T('Every record type needs a singular and a plural name.'), { error: true });
      const list = types(true).map((t) => { const r = rows.find((x) => x.id === t.id); if (!r) return t; const n = Object.assign({}, t, r); if (r.label_few === undefined) delete n.label_few; n.label_title = n.label_few || n.label_many; return n; });
      await NC.config.save({ custom_types: list }); ui.toast(T('Record types saved')); ui.render({ keepScroll: true });
    }
  });
  document.addEventListener('change', (e) => {
    const c = e.target.closest('[data-cf-coll]'); if (c) { ui.state.cfColl = c.value; ui.render({ keepScroll: true }); return; }
    const ty = e.target.closest('#settings-fields .cf-row [name=type]');
    if (ty) { const o = ty.closest('.cf-row').querySelector('[name=options]'); o.hidden = !(ty.value === 'select' || ty.value === 'multiselect'); }
  });
  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-cf-add]')) {
      const box = document.querySelector('#settings-fields .cf-edit'); const none = document.querySelector('#settings-fields .cf-none'); if (none) none.remove();
      const rows = readFieldRows(); box.insertAdjacentHTML('beforeend', fieldRow({ label: '', type: 'text', searchable: true }, rows.length).s);
      box.querySelector('.cf-row:last-child [name=label]').focus();
    }
    const del = e.target.closest('[data-cf-del]'); const rest = e.target.closest('[data-cf-restore]');
    if (del || rest) {
      const form = document.getElementById('settings-fields'); const coll = form.dataset.coll; const rows = readFieldRows(); const i = +(del || rest).dataset[del ? 'cfDel' : 'cfRestore']; const row = rows[i];
      if (rest) { row.hidden = false; await saveFields(coll, rows); ui.toast(T('Field restored')); return ui.render({ keepScroll: true }); }
      if (!row.id) { rows.splice(i, 1); await saveFields(coll, rows.filter((r) => r.id)); return ui.render({ keepScroll: true }); }
      const n = S.has(coll) ? S.list(coll).filter((r) => r.custom && !isEmpty(r.custom[row.id])).length : 0;
      const c = await ui.choose(T('Remove field "{name}"?', { name: row.label }), html`<p>${T('{n} record(s) have a value in this field.', { n })}</p><p><b>${T('Hide')}</b> ${T('keeps the values and lets you restore the field later.')}<br><b>${T('Delete values')}</b> ${T('removes the field and its values for good.')}</p>`,
        [{ label: T('Cancel'), value: null }, { label: T('Hide (keep values)'), value: 'hide', cls: 'primary' }, { label: T('Delete values'), value: 'delete', cls: 'danger' }]);
      if (!c) return;
      if (c === 'hide') { row.hidden = true; await saveFields(coll, rows); ui.toast(T('Field hidden; values kept')); }
      else { rows.splice(i, 1); await saveFields(coll, rows); await stripValues(coll, row.id); ui.toast(T('Field and values deleted')); }
      ui.render({ keepScroll: true });
    }
    if (e.target.closest('[data-ct-add]')) {
      const name = await ui.prompt(T('New record type'), T('Plural name (e.g. Properties)'), { ok: T('Add') }); if (!name || !name.trim()) return;
      const plural = name.trim(); const one = plural.replace(/ies$/i, 'y').replace(/s$/i, '');
      const used = new Set(types(true).map((t) => t.id)); let id = 'ct_' + slug(plural); while (used.has(id)) id += '_2';
      await S.addCollections([id]);
      await NC.config.save({ custom_types: [...types(true), { id, label_one: one || plural, label_many: plural, label_title: plural, icon: '📁', is_pipeline: false, pipeline_id: NC.config.pipelines()[0].id, enabled: true }],
        custom_fields: Object.assign({}, C().custom_fields, { [id]: [] }) });
      ui.toast(T('Record type added')); ui.render({ keepScroll: true });
    }
    const cd = e.target.closest('[data-ct-del]');
    if (cd) {
      const t = NC.config.customType(cd.dataset.ctDel); const n = S.has(t.id) ? S.count(t.id) : 0;
      const c = await ui.choose(T('Delete record type "{name}"?', { name: Lb(t.id).title }), html`<p>${T('This deletes {n} record(s) of this type for good. Tasks and notes stay but lose the link.', { n })}</p><p><b>${T('Export a CSV first?')}</b></p>`,
        [{ label: T('Cancel'), value: null }, ...(n ? [{ label: T('Export CSV first'), value: 'export', cls: 'primary' }] : []), { label: T('Delete'), value: 'go', cls: 'danger' }]);
      if (!c) return;
      if (c === 'export') { U.download(NC.backup.fileSlug() + '-' + t.id.slice(3) + '-' + U.localDate() + '.csv', NC.importer.exportCsv(t.id), 'text/csv'); if (!(await ui.confirm(T('Delete now?'), T('The CSV was downloaded. Delete the record type?'), T('Delete'), 'danger'))) return; }
      if (S.has(t.id)) await S.clear(t.id);
      const cf = Object.assign({}, C().custom_fields); delete cf[t.id];
      await NC.config.save({ custom_types: types(true).filter((x) => x.id !== t.id), custom_fields: cf });
      ui.toast(T('Record type deleted')); ui.render({ keepScroll: true });
    }
  });

  NC.customFields = Object.assign({ TYPES, defs, types, sync, validate, formSection, readForm, plain, csvValue, show, reportFields, byCustom, settingsSections }, hooks);
})(globalThis.NC = globalThis.NC || {});
