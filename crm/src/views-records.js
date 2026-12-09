/* CRM — record screens: accounts, contacts, deals, trials (lists + detail), shared timeline/task components.
 * All UI text goes through NC.t(); record-type names come from the workspace labels (NC.i18n.label). */
(function (NC) {
  'use strict';
  const U = NC.util; const S = NC.storage; const D = NC.db; const ui = NC.ui; const { html, raw } = U;
  const V = ui.views;
  const T = (k, p) => NC.t(k, p); const Lb = (c) => NC.i18n.label(c); const lw = (s) => NC.i18n.lower(s);
  const one = (c) => lw(Lb(c).one); const many = (c) => lw(Lb(c).title); const gen = (c) => lw(Lb(c).many); // gen: "no deals" (Russian genitive plural)
  const FL = (coll, key) => D.fieldLabel(coll, D.FIELDS[coll].find((f) => f.key === key));
  const vis = (coll, key) => NC.config.fieldVisible(coll, key);
  const hasCatalog = () => NC.config.catalogItems(true).length > 0;
  const trialsOn = () => NC.config.moduleOn('trials');
  /** Custom-field hooks (implemented from G2; harmless no-ops before). */
  const CF = new Proxy({}, { get: (o, k) => (NC.customFields && NC.customFields[k]) || (() => '') });
  const followType = () => D.followUpType();
  const SYS_KINDS = ['Note', 'Call log', 'Email log', 'Meeting log', 'Stage change', 'System'];
  const KIND_LABEL = (k) => (SYS_KINDS.includes(k) ? T(k) : k);

  // ---------- Search indexes (rebuilt lazily when data changes) ----------
  const dirty = { accounts: true };
  let accIndex = new Map();
  S.subscribe('accounts', () => { dirty.accounts = true; });
  S.subscribe('contacts', () => { dirty.accounts = true; });
  S.subscribe('config', () => { dirty.accounts = true; });
  function accountIndex() {
    if (!dirty.accounts) return accIndex;
    const contactNames = new Map();
    for (const c of S.list('contacts')) if (c.account_id) contactNames.set(c.account_id, (contactNames.get(c.account_id) || '') + ' ' + U.fullName(c) + ' ' + (c.email || ''));
    accIndex = new Map();
    for (const a of S.list('accounts')) accIndex.set(a.id, U.norm([a.name, a.city, a.region, a.country, (a.crops || []).join(' '), contactNames.get(a.id) || '', CF.searchText('accounts', a)].join(' ')));
    dirty.accounts = false; return accIndex;
  }
  NC.search = { accountIndex };

  // ---------- Shared components ----------
  function taskRow(t, opts = {}) {
    const today = U.localDate();
    const overdue = !t.done && t.due_date && t.due_date < today;
    const ctx = [t.deal_id && ui.link('deals', t.deal_id), t.account_id && !opts.hideAccount && ui.link('accounts', t.account_id), t.contact_id && ui.link('contacts', t.contact_id), t.trial_id && trialsOn() && ui.link('trials', t.trial_id), ...[].concat(CF.taskLinks(t) || [])].filter(Boolean);
    return html`<li class="task-row ${t.done ? 'done' : ''} ${overdue ? 'overdue' : ''}">
      <label class="tick"><input type="checkbox" data-task-toggle="${t.id}" ${t.done ? 'checked' : ''} aria-label="${t.done ? T('Mark "{name}" not done', { name: t.subject }) : T('Mark "{name}" done', { name: t.subject })}"></label>
      <div class="task-main"><button type="button" class="linklike" data-edit="tasks:${t.id}">${t.subject}</button>
        <div class="meta">${ui.badge(t.type, 'type')} ${t.priority === 'High' ? ui.badge(T('High'), 'high') : ''}
          ${t.due_date ? html`<span class="${overdue ? 'od' : ''}">${overdue ? T('Overdue') + ' · ' : ''}${U.fmtDate(t.due_date)}${t.due_time ? ' ' + t.due_time : ''}</span>` : html`<span class="muted">${T('No due date')}</span>`}
          ${ctx.length ? html` · ${ctx.map((c, i) => html`${i ? ', ' : ''}${c}`)}` : ''}</div></div>
      <div class="row-actions">${NC.ics && NC.config.moduleOn('calendar_ics') ? html`<button type="button" class="btn small ghost" data-ics="${t.id}" title="${T('Add to calendar')}" aria-label="${T('Add to calendar')}">📅</button>` : ''}</div></li>`;
  }
  function taskList(tasks, opts = {}) {
    if (!tasks.length) return html`<p class="muted">${opts.emptyText || T('Nothing here yet.')}</p>`;
    const open = tasks.filter((t) => !t.done).sort((a, b) => String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')));
    const done = tasks.filter((t) => t.done).sort((a, b) => String(b.done_at || '').localeCompare(String(a.done_at || '')));
    return html`<ul class="tasks">${open.map((t) => taskRow(t, opts))}</ul>
      ${done.length ? html`<details class="done-tasks"><summary>${T('Completed: {n}', { n: U.num(done.length) })}</summary><ul class="tasks">${done.slice(0, 50).map((t) => taskRow(t, opts))}</ul></details>` : ''}`;
  }
  const KIND_ICON = { 'Note': '📝', 'Call log': '📞', 'Email log': '✉️', 'Meeting log': '🤝', 'Stage change': '➡️', 'System': '⚙️' };
  function timeline(notes, opts = {}) {
    const list = notes.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const limit = opts.limit || 100;
    if (!list.length) return html`<p class="muted">${T('No activity yet.')}</p>`;
    return html`<ol class="timeline">${list.slice(0, limit).map((n) => html`<li class="tl-item kind-${U.norm(n.kind).replace(/\s+/g, '-')}">
      <div class="tl-icon" aria-hidden="true">${KIND_ICON[n.kind] || '•'}</div>
      <div class="tl-body"><div class="tl-meta"><b>${KIND_LABEL(n.kind)}</b> · ${U.fmtDateTime(n.created_at)}
        ${[n.deal_id && opts.ctx !== 'deal' ? ui.link('deals', n.deal_id) : '', n.contact_id && opts.ctx !== 'contact' ? ui.link('contacts', n.contact_id) : '', n.trial_id && opts.ctx !== 'trial' && trialsOn() ? ui.link('trials', n.trial_id) : '', opts.showAccount && n.account_id ? ui.link('accounts', n.account_id) : '', ...[].concat(CF.noteLinks(n, opts.ctx) || [])].filter(Boolean).map((l) => html` · ${l}`)}
        ${n.kind !== 'Stage change' && n.kind !== 'System' ? html`<span class="tl-actions"><button type="button" class="btn tiny ghost" data-edit="notes:${n.id}">${T('Edit')}</button><button type="button" class="btn tiny ghost" data-delete="notes:${n.id}">${T('Delete')}</button></span>` : ''}</div>
        <div class="tl-text">${n.title ? html`<b>${n.title}</b> — ` : ''}${n.body}</div></div></li>`)}</ol>
      ${list.length > limit ? html`<p class="muted">${T('Showing latest {limit} of {n}.', { limit, n: U.num(list.length) })}</p>` : ''}`;
  }
  function quickNote(links) {
    return html`<form class="quick-note" data-quick-note='${JSON.stringify(links)}'>
      <label class="sr-only" for="qn_body">${T('Add a note')}</label>
      <textarea id="qn_body" name="body" rows="2" placeholder="${T('Add a note, call summary, meeting log…')}" required></textarea>
      <div class="qn-row"><select name="kind" aria-label="${T('Kind')}">${['Note', 'Call log', 'Email log', 'Meeting log'].map((k) => html`<option value="${k}">${T(k)}</option>`)}</select>
      <button class="btn primary">${T('Add')}</button></div></form>`;
  }
  ui.taskRow = taskRow; ui.taskList = taskList; ui.timeline = timeline; ui.quickNote = quickNote; ui.kindLabel = KIND_LABEL;

  function field(label, value) { return value == null || value === '' || (Array.isArray(value) && !value.length) ? '' : html`<div class="kv"><dt>${label}</dt><dd>${value}</dd></div>`; }
  function section(title, count, body, actions) {
    return html`<section class="card section"><div class="section-head"><h2>${title}${count != null ? html` <span class="count">${count}</span>` : ''}</h2><div class="section-actions">${actions || ''}</div></div>${body}</section>`;
  }
  ui.field = field; ui.section = section;
  const linksAttr = (o) => JSON.stringify(o);
  ui.linksAttr = linksAttr;
  const addBtn = (coll, preset, open) => html`<button type="button" class="btn small" data-new="${coll}" ${open === false ? raw('data-open="no"') : ''} data-preset='${linksAttr(preset)}'>${T('+ Add')}</button>`;
  ui.addBtn = addBtn;
  const none = () => html`<p class="muted">${T('None yet.')}</p>`;

  // Delegated actions shared by many screens
  const LOG_TITLE = { 'Call log': 'Log call', 'Email log': 'Log email', 'Meeting log': 'Log meeting' };
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-edit],[data-delete],[data-new],[data-log]');
    if (!t) return;
    if (t.dataset.edit) { const [c, id] = t.dataset.edit.split(':'); ui.editRecord(c, id); }
    else if (t.dataset.delete) {
      const [c, id] = t.dataset.delete.split(':');
      const back = { accounts: '#/accounts', contacts: '#/contacts', deals: '#/deals', trials: '#/trials' }[c] || (c.startsWith('ct_') ? '#/ct/' + c : null);
      const onDetail = ui.route.id === id || ui.route.sub === id;
      await ui.deleteRecord(c, id, { after: () => { if (onDetail && back) ui.go(back); } });
    } else if (t.dataset.new) {
      const c = t.dataset.new; const json = t.dataset.preset;
      const preset = json ? JSON.parse(json) : {};
      if (c === 'tasks' && preset.type === 'Follow-up') preset.type = followType();
      const route = { accounts: 'account', contacts: 'contact', deals: 'deal', trials: 'trial' }[c];
      const routeFn = route ? (r) => '#/' + route + '/' + r.id : (c.startsWith('ct_') ? (r) => '#/ct/' + c + '/' + r.id : null);
      ui.editRecord(c, null, preset, { openAfter: routeFn && t.dataset.open !== 'no' ? routeFn : null });
    } else if (t.dataset.log) {
      const links = JSON.parse(t.dataset.links || '{}');
      const body = await ui.prompt(T(LOG_TITLE[t.dataset.log] || 'Log'), T('What happened?'), { multiline: true, ok: T('Save') });
      if (body) { await D.addNote(Object.assign({ kind: t.dataset.log, body }, links)); ui.toast(T('{kind} saved', { kind: T(t.dataset.log) })); }
    }
  });
  document.addEventListener('change', async (e) => {
    const cb = e.target.closest('[data-task-toggle]'); if (!cb) return;
    const t = await D.update('tasks', cb.dataset.taskToggle, { done: cb.checked });
    ui.toast(t.done ? T('Task completed') : T('Task reopened'), { undo: () => D.update('tasks', t.id, { done: !t.done }) });
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-quick-note]'); if (!f) return;
    e.preventDefault();
    const body = f.body.value.trim(); if (!body) return;
    await D.addNote(Object.assign({ body, kind: f.kind.value }, JSON.parse(f.dataset.quickNote)));
    f.reset(); ui.toast(T('Note added'));
  });

  // ---------- Lists ----------
  function distinct(coll, key) { const s = new Set(); for (const r of S.list(coll)) if (r[key]) s.add(r[key]); return [...s].sort((a, b) => a.localeCompare(b)); }
  function filterSelect(list, key, label, options, display) {
    const st = ui.state.lists[list];
    return html`<label class="filter"><span class="sr-only">${label}</span><select data-filter="${list}:${key}" aria-label="${label}"><option value="">${T('{label}: all', { label })}</option>${options.map((o) => html`<option value="${o}" ${st.f[key] === o ? 'selected' : ''}>${display ? display(o) : o}</option>`)}</select></label>`;
  }
  ui.filterSelect = filterSelect;
  const productLabel = (o) => (o === 'Both' ? T('Both') : (o || ''));
  ui.productLabel = productLabel;
  document.addEventListener('change', (e) => {
    const s = e.target.closest('[data-filter]'); if (!s) return;
    const [list, key] = s.dataset.filter.split(':'); const st = ui.state.lists[list]; st.f[key] = s.value; st.limit = 100; ui.render({ keepScroll: true });
  });
  const renderSoon = U.debounce(() => ui.render({ keepScroll: true }), 120);
  document.addEventListener('input', (e) => {
    const s = e.target.closest && e.target.closest('[data-search]'); if (!s) return;
    const st = ui.state.lists[s.dataset.search]; st.q = s.value; st.limit = 100; renderSoon();
  });
  const countLine = (n, total) => html`<span class="count">${U.num(n)}${n !== total ? ' ' + T('of {total}', { total: U.num(total) }) : ''}</span>`;
  ui.countLine = countLine;
  const notFound = (back, coll) => ui.empty(T('Not found'), T('It may have been deleted.'), html`<a class="btn" href="${back}">${T('Back to {types}', { types: many(coll) })}</a>`);

  // ---------- Accounts ----------
  V.accounts = {
    render() {
      const st = ui.listState('accounts', { sort: 'name' });
      const idx = accountIndex(); const q = U.norm(st.q);
      const crop = vis('accounts', 'crops');
      let list = S.list('accounts').filter((a) => (!q || idx.get(a.id).includes(q)) && (!st.f.type || a.type === st.f.type) && (!st.f.status || a.status === st.f.status)
        && (!st.f.country || a.country === st.f.country) && (!st.f.region || a.region === st.f.region) && (!st.f.crop || !crop || (a.crops || []).includes(st.f.crop)) && CF.match('accounts', a, st) !== false);
      const contactCount = new Map(); for (const c of S.list('contacts')) if (c.account_id) contactCount.set(c.account_id, (contactCount.get(c.account_id) || 0) + 1);
      const openDeals = new Map(); for (const d of S.list('deals')) if (D.stageKind(d.stage, d.pipeline_id) === 'open') openDeals.set(d.account_id, (openDeals.get(d.account_id) || 0) + (d.amount_usd || 0));
      list = ui.sortBy(list, st.sort, st.dir, st.sort === 'pipeline' ? (a) => openDeals.get(a.id) || 0 : (CF.sortGetter('accounts', st.sort) || undefined));
      const total = S.count('accounts'); const shown = list.slice(0, st.limit);
      const crops = new Set(D.options('crops')); if (crop) for (const a of S.list('accounts')) (a.crops || []).forEach((c) => crops.add(c));
      const newBtn = html`<button type="button" class="btn primary" data-new="accounts">${T('+ New {type}', { type: one('accounts') })}</button>`;
      return html`<div class="page-head"><h1>${Lb('accounts').title} ${countLine(list.length, total)}</h1>${newBtn}</div>
        <div class="toolbar"><input type="search" id="acc_q" data-search="accounts" value="${st.q}" placeholder="${crop ? T('Search name, city, crop, contact…') : T('Search name, city, contact…')}" aria-label="${T('Search')}">
          ${filterSelect('accounts', 'type', FL('accounts', 'type'), D.options('account_types'))}${filterSelect('accounts', 'status', FL('accounts', 'status'), D.options('account_statuses'))}
          ${filterSelect('accounts', 'country', FL('accounts', 'country'), distinct('accounts', 'country'))}${filterSelect('accounts', 'region', FL('accounts', 'region'), distinct('accounts', 'region'))}
          ${crop ? filterSelect('accounts', 'crop', T('Crop'), [...crops].sort()) : ''}${CF.filters('accounts')}</div>
        ${!total ? ui.empty(T('No {types} yet', { types: gen('accounts') }), T('Add your first one, or import from Zoho in Import / Export.'), html`${newBtn} <a class="btn" href="#/data">${T('Import / Export')}</a>`)
        : !list.length ? ui.empty(T('No matches'), T('Try a different search or clear the filters.'))
        : html`<div class="table-wrap"><table class="list"><thead><tr>${ui.sortHeader('accounts', 'name', T('Name'))}${ui.sortHeader('accounts', 'type', FL('accounts', 'type'))}${ui.sortHeader('accounts', 'status', FL('accounts', 'status'))}${ui.sortHeader('accounts', 'region', T('Location'))}${crop ? html`<th scope="col">${FL('accounts', 'crops')}</th>` : ''}${ui.sortHeader('accounts', 'pipeline', T('Open pipeline'))}<th scope="col">${Lb('contacts').title}</th>${CF.listHeads('accounts')}</tr></thead>
          <tbody>${shown.map((a) => html`<tr><td data-label="${T('Name')}" class="primary-cell"><a href="#/account/${encodeURIComponent(a.id)}">${a.name}</a></td><td data-label="${FL('accounts', 'type')}">${a.type || ''}</td><td data-label="${FL('accounts', 'status')}">${ui.badge(a.status)}</td>
            <td data-label="${T('Location')}">${[a.city, a.region, a.country].filter(Boolean).join(', ')}</td>${crop ? html`<td data-label="${FL('accounts', 'crops')}">${(a.crops || []).join(', ')}</td>` : ''}
            <td data-label="${T('Open pipeline')}" class="num">${openDeals.get(a.id) ? U.money(openDeals.get(a.id)) : ''}</td><td data-label="${Lb('contacts').title}" class="num">${contactCount.get(a.id) || ''}</td>${CF.listCells('accounts', a)}</tr>`)}</tbody></table></div>
          ${ui.moreButton('accounts', shown.length, list.length)}`}`;
    },
  };

  V.account = {
    nav: 'accounts',
    render(route) {
      const a = S.get('accounts', route.id);
      if (!a) return notFound('#/accounts', 'accounts');
      const contacts = S.list('contacts').filter((c) => c.account_id === a.id);
      const deals = S.list('deals').filter((d) => d.account_id === a.id);
      const trials = S.list('trials').filter((t) => t.account_id === a.id);
      const ids = { c: new Set(contacts.map((c) => c.id)), d: new Set(deals.map((d) => d.id)), t: new Set(trials.map((t) => t.id)) };
      const tasks = S.list('tasks').filter((t) => t.account_id === a.id || ids.c.has(t.contact_id) || ids.d.has(t.deal_id) || ids.t.has(t.trial_id));
      const notes = S.list('notes').filter((n) => n.account_id === a.id || ids.c.has(n.contact_id) || ids.d.has(n.deal_id) || ids.t.has(n.trial_id));
      const subs = S.list('accounts').filter((x) => x.parent_account_id === a.id);
      const L = { account_id: a.id };
      const web = U.safeUrl(a.website);
      return html`<div class="crumbs"><a href="#/accounts">${Lb('accounts').title}</a> ›</div>
        <div class="page-head"><div><h1>${a.name}</h1><div class="meta">${ui.badge(a.type, 'type')} ${ui.badge(a.status)} ${[a.city, a.region, a.country].filter(Boolean).join(', ')}</div></div>
          <div class="head-actions"><button type="button" class="btn" data-edit="accounts:${a.id}">${T('Edit')}</button><button type="button" class="btn danger-outline" data-delete="accounts:${a.id}">${T('Delete')}</button></div></div>
        <div class="quick-actions">${a.phone ? html`<a class="btn" href="${U.telHref(a.phone)}">📞 ${T('Call')}</a>` : ''}${web ? html`<a class="btn" href="${web}" target="_blank" rel="noopener noreferrer">🌐 ${T('Website')}</a>` : ''}
          <button type="button" class="btn" data-new="tasks" data-preset='${linksAttr(Object.assign({ type: 'Follow-up' }, L))}'>⏰ ${T('Add follow-up')}</button>
          <button type="button" class="btn" data-log="Call log" data-links='${linksAttr(L)}'>${T('Log call')}</button><button type="button" class="btn" data-log="Email log" data-links='${linksAttr(L)}'>${T('Log email')}</button>
          <button type="button" class="btn" data-new="deals" data-preset='${linksAttr(L)}'>+ ${Lb('deals').one}</button></div>
        <div class="detail-grid"><div class="col-main">
          ${section(T('Timeline'), notes.length, html`${quickNote(L)}${timeline(notes, { ctx: 'account' })}`)}
        </div><div class="col-side">
          <section class="card section"><dl class="kvs">${field(FL('accounts', 'phone'), a.phone ? html`<a href="${U.telHref(a.phone)}">${a.phone}</a>` : '')}${field(FL('accounts', 'website'), web ? html`<a href="${web}" target="_blank" rel="noopener noreferrer">${a.website}</a>` : a.website)}
            ${vis('accounts', 'crops') ? field(FL('accounts', 'crops'), (a.crops || []).join(', ')) : ''}${vis('accounts', 'acreage') ? field(FL('accounts', 'acreage'), a.acreage != null ? U.num(a.acreage) : '') : ''}${field(FL('accounts', 'parent_account_id'), a.parent_account_id ? ui.link('accounts', a.parent_account_id) : '')}
            ${field(T('Linked {types}', { types: many('accounts') }), subs.length ? subs.map((s, i) => html`${i ? ', ' : ''}${ui.link('accounts', s.id)}`) : '')}${CF.detail('accounts', a)}${field(T('Owner'), a.owner)}${field(FL('accounts', 'description'), a.description)}
            ${field(T('Zoho ID'), a.zoho_id)}${field(T('Updated'), U.fmtDateTime(a.updated_at))}</dl></section>
          ${section(Lb('contacts').title, contacts.length, contacts.length ? html`<ul class="mini">${contacts.map((c) => html`<li><a href="#/contact/${encodeURIComponent(c.id)}">${U.fullName(c)}</a> <span class="muted">${[c.title, c.role].filter(Boolean).join(' · ')}</span><div class="links">${ui.contactLinks(c)}</div></li>`)}</ul>` : none(),
            addBtn('contacts', L, false))}
          ${section(Lb('deals').title, deals.length, deals.length ? html`<ul class="mini">${deals.sort((x, y) => String(y.updated_at).localeCompare(String(x.updated_at))).map((d) => html`<li><a href="#/deal/${encodeURIComponent(d.id)}">${d.name}</a> ${ui.stageBadge(d.stage, d.pipeline_id)}<div class="muted">${U.money(d.amount_usd)}${d.product ? ' · ' + productLabel(d.product) : ''}${d.expected_close ? ' · ' + T('close {date}', { date: U.fmtDate(d.expected_close) }) : ''}</div></li>`)}</ul>` : none(),
            addBtn('deals', L))}
          ${trialsOn() ? section(Lb('trials').title, trials.length, trials.length ? html`<ul class="mini">${trials.map((t) => html`<li><a href="#/trial/${encodeURIComponent(t.id)}">${t.name}</a> ${ui.badge(t.status)}<div class="muted">${[t.crop, t.product && productLabel(t.product), t.location].filter(Boolean).join(' · ')}</div></li>`)}</ul>` : none(),
            addBtn('trials', L, false)) : ''}
          ${CF.accountSections(a)}
          ${section(Lb('tasks').title, tasks.filter((t) => !t.done).length, taskList(tasks, { hideAccount: true }), addBtn('tasks', L))}
        </div></div>`;
    },
  };

  // ---------- Contacts ----------
  V.contacts = {
    render() {
      const st = ui.listState('contacts', { sort: 'last_name' });
      const q = U.norm(st.q);
      let list = S.list('contacts').filter((c) => (!st.f.role || c.role === st.f.role) && (!st.f.account || c.account_id === st.f.account) && CF.match('contacts', c, st) !== false
        && (!q || U.norm([c.first_name, c.last_name, c.email, c.title, c.phone, c.mobile, D.nameOf('accounts', c.account_id), CF.searchText('contacts', c)].join(' ')).includes(q)));
      list = ui.sortBy(list, st.sort, st.dir, st.sort === 'account' ? (c) => D.nameOf('accounts', c.account_id) : (CF.sortGetter('contacts', st.sort) || undefined));
      const total = S.count('contacts'); const shown = list.slice(0, st.limit);
      const newBtn = html`<button type="button" class="btn primary" data-new="contacts">${T('+ New {type}', { type: one('contacts') })}</button>`;
      return html`<div class="page-head"><h1>${Lb('contacts').title} ${countLine(list.length, total)}</h1>${newBtn}</div>
        <div class="toolbar"><input type="search" id="con_q" data-search="contacts" value="${st.q}" placeholder="${T('Search name, email, company…')}" aria-label="${T('Search')}">
          ${filterSelect('contacts', 'role', FL('contacts', 'role'), D.options('contact_roles'))}
          ${st.f.account ? html`<span class="chip on">${Lb('accounts').one}: ${D.nameOf('accounts', st.f.account)} <button type="button" class="btn tiny ghost" data-clear-account aria-label="${T('Clear filter')}">✕</button></span>` : html`<button type="button" class="btn" data-pick-account-filter>${T('Filter by {type}…', { type: one('accounts') })}</button>`}${CF.filters('contacts')}</div>
        ${!total ? ui.empty(T('No {types} yet', { types: gen('contacts') }), T('Add people, or import them from Zoho.'), newBtn)
        : !list.length ? ui.empty(T('No matches'), T('Try a different search.'))
        : html`<div class="table-wrap"><table class="list"><thead><tr>${ui.sortHeader('contacts', 'last_name', T('Name'))}${ui.sortHeader('contacts', 'account', Lb('accounts').one)}${ui.sortHeader('contacts', 'title', FL('contacts', 'title'))}${ui.sortHeader('contacts', 'role', FL('contacts', 'role'))}<th scope="col">${FL('contacts', 'email')}</th><th scope="col">${FL('contacts', 'phone')}</th>${CF.listHeads('contacts')}</tr></thead>
          <tbody>${shown.map((c) => html`<tr><td data-label="${T('Name')}" class="primary-cell"><a href="#/contact/${encodeURIComponent(c.id)}">${U.fullName(c)}</a>${c.do_not_contact ? html` ${ui.badge(T('Do not contact'), 'lost')}` : ''}</td>
            <td data-label="${Lb('accounts').one}">${c.account_id ? ui.link('accounts', c.account_id) : ''}</td><td data-label="${FL('contacts', 'title')}">${c.title || ''}</td><td data-label="${FL('contacts', 'role')}">${c.role || ''}</td>
            <td data-label="${FL('contacts', 'email')}">${c.email ? (c.do_not_contact ? c.email : html`<a href="${U.mailHref(c.email)}">${c.email}</a>`) : ''}</td>
            <td data-label="${FL('contacts', 'phone')}">${c.phone ? html`<a href="${U.telHref(c.phone)}">${c.phone}</a>` : ''}${c.mobile ? html`${c.phone ? html`<br>` : ''}<a href="${U.telHref(c.mobile)}">${c.mobile}</a>` : ''}</td>${CF.listCells('contacts', c)}</tr>`)}</tbody></table></div>
          ${ui.moreButton('contacts', shown.length, list.length)}`}`;
    },
  };
  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-clear-account]')) { ui.state.lists.contacts.f.account = ''; ui.render({ keepScroll: true }); }
    if (e.target.closest('[data-pick-account-filter]')) { const id = await ui.pickRecord('accounts', T('Filter by {type}…', { type: one('accounts') })); if (id) { ui.state.lists.contacts.f.account = id; ui.render(); } }
  });

  V.contact = {
    nav: 'contacts',
    render(route) {
      const c = S.get('contacts', route.id);
      if (!c) return notFound('#/contacts', 'contacts');
      const L = { contact_id: c.id, account_id: c.account_id || null };
      const deals = S.list('deals').filter((d) => d.primary_contact_id === c.id);
      const tasks = S.list('tasks').filter((t) => t.contact_id === c.id);
      const notes = S.list('notes').filter((n) => n.contact_id === c.id);
      return html`<div class="crumbs"><a href="#/contacts">${Lb('contacts').title}</a> ›</div>
        <div class="page-head"><div><h1>${U.fullName(c)}</h1><div class="meta">${[c.title, c.role].filter(Boolean).join(' · ')}${c.account_id ? html` · ${ui.link('accounts', c.account_id)}` : ''} ${c.do_not_contact ? ui.badge(T('Do not contact'), 'lost') : ''}</div></div>
          <div class="head-actions"><button type="button" class="btn" data-edit="contacts:${c.id}">${T('Edit')}</button><button type="button" class="btn danger-outline" data-delete="contacts:${c.id}">${T('Delete')}</button></div></div>
        <div class="quick-actions">${ui.contactLinks(c)}
          <button type="button" class="btn" data-log="Email log" data-links='${linksAttr(L)}'>${T('Log email')}</button><button type="button" class="btn" data-log="Call log" data-links='${linksAttr(L)}'>${T('Log call')}</button>
          <button type="button" class="btn" data-new="tasks" data-preset='${linksAttr(Object.assign({ type: 'Follow-up' }, L))}'>⏰ ${T('Add follow-up')}</button></div>
        <div class="detail-grid"><div class="col-main">${section(T('Timeline'), notes.length, html`${quickNote(L)}${timeline(notes, { ctx: 'contact' })}`)}</div>
        <div class="col-side"><section class="card section"><dl class="kvs">${field(FL('contacts', 'email'), c.email)}${field(FL('contacts', 'phone'), c.phone)}${field(FL('contacts', 'mobile'), c.mobile)}${CF.detail('contacts', c)}${field(T('Owner'), c.owner)}${field(FL('contacts', 'description'), c.description)}${field(T('Zoho ID'), c.zoho_id)}</dl></section>
          ${section(T('{types} where primary', { types: Lb('deals').title }), deals.length, deals.length ? html`<ul class="mini">${deals.map((d) => html`<li>${ui.link('deals', d.id)} ${ui.stageBadge(d.stage, d.pipeline_id)}</li>`)}</ul>` : none())}
          ${section(Lb('tasks').title, tasks.filter((t) => !t.done).length, taskList(tasks), addBtn('tasks', L))}</div></div>`;
    },
  };

  // ---------- Deals ----------
  V.deals = {
    nav: 'pipeline',
    render() {
      const st = ui.listState('deals', { sort: 'expected_close', f: { status: 'open' } });
      const q = U.norm(st.q);
      let list = S.list('deals').filter((d) => (!st.f.stage || d.stage === st.f.stage) && (!st.f.product || d.product === st.f.product)
        && (!st.f.status || (st.f.status === 'open' ? D.stageKind(d.stage, d.pipeline_id) === 'open' : D.stageKind(d.stage, d.pipeline_id) !== 'open')) && CF.match('deals', d, st) !== false
        && (!q || U.norm(d.name + ' ' + D.nameOf('accounts', d.account_id) + ' ' + CF.searchText('deals', d)).includes(q)));
      list = ui.sortBy(list, st.sort, st.dir, st.sort === 'account' ? (d) => D.nameOf('accounts', d.account_id) : st.sort === 'stage' ? (d) => D.stageNames().indexOf(d.stage) : (CF.sortGetter('deals', st.sort) || undefined));
      const shown = list.slice(0, st.limit); const today = U.localDate();
      const sum = list.reduce((a, d) => a + (d.amount_usd || 0), 0);
      const cat = hasCatalog();
      const newBtn = html`<button type="button" class="btn primary" data-new="deals">${T('+ New {type}', { type: one('deals') })}</button>`;
      return html`<div class="page-head"><h1>${Lb('deals').title} <span class="count">${U.num(list.length)} · ${U.money(sum)}</span></h1>
        <div class="head-actions"><a class="btn" href="#/pipeline">${T('Kanban view')}</a>${newBtn}</div></div>
        <div class="toolbar"><input type="search" id="deal_q" data-search="deals" value="${st.q}" placeholder="${T('Search…')}" aria-label="${T('Search')}">
          <label class="filter"><select data-filter="deals:status" aria-label="${T('Open or closed')}"><option value="">${T('Open + closed')}</option><option value="open" ${st.f.status === 'open' ? 'selected' : ''}>${T('Open only')}</option><option value="closed" ${st.f.status === 'closed' ? 'selected' : ''}>${T('Closed only')}</option></select></label>
          ${filterSelect('deals', 'stage', FL('deals', 'stage'), D.stageNames())}${cat ? filterSelect('deals', 'product', FL('deals', 'product'), NC.config.allProductNames(), productLabel) : ''}${CF.filters('deals')}</div>
        ${!S.count('deals') ? ui.empty(T('No {types} yet', { types: gen('deals') }), T('Create one from a {type} page, or import from Zoho.', { type: one('accounts') }), newBtn)
        : !list.length ? ui.empty(T('No matches'), T('Try different filters.'))
        : html`<div class="table-wrap"><table class="list"><thead><tr>${ui.sortHeader('deals', 'name', Lb('deals').one)}${ui.sortHeader('deals', 'account', Lb('accounts').one)}${ui.sortHeader('deals', 'stage', FL('deals', 'stage'))}${ui.sortHeader('deals', 'amount_usd', T('Amount'))}${cat ? ui.sortHeader('deals', 'product', FL('deals', 'product')) : ''}${ui.sortHeader('deals', 'expected_close', FL('deals', 'expected_close'))}${ui.sortHeader('deals', 'probability', T('Prob.'))}${CF.listHeads('deals')}</tr></thead>
          <tbody>${shown.map((d) => html`<tr><td data-label="${Lb('deals').one}" class="primary-cell"><a href="#/deal/${encodeURIComponent(d.id)}">${d.name}</a></td><td data-label="${Lb('accounts').one}">${ui.link('accounts', d.account_id)}</td>
            <td data-label="${FL('deals', 'stage')}">${ui.stageBadge(d.stage, d.pipeline_id)}</td><td data-label="${T('Amount')}" class="num">${U.money(d.amount_usd)}</td>${cat ? html`<td data-label="${FL('deals', 'product')}">${productLabel(d.product)}</td>` : ''}
            <td data-label="${FL('deals', 'expected_close')}" class="${D.stageKind(d.stage, d.pipeline_id) === 'open' && d.expected_close && d.expected_close < today ? 'od' : ''}">${U.fmtDate(d.expected_close)}</td><td data-label="${T('Prob.')}" class="num">${d.probability}%</td>${CF.listCells('deals', d)}</tr>`)}</tbody></table></div>
          ${ui.moreButton('deals', shown.length, list.length)}`}`;
    },
  };

  /** Change a deal's stage with the required confirmations (Won confirm, Lost reason). Used by kanban + deal page. */
  async function changeStage(dealId, newStage) {
    const d = S.get('deals', dealId); if (!d || d.stage === newStage) return false;
    const kind = D.stageKind(newStage, d.pipeline_id); const patch = { stage: newStage };
    if (kind === 'won' && !(await ui.confirm(T('Mark as Won?'), T('Move "{name}" ({amount}) to {stage}?', { name: d.name, amount: U.money(d.amount_usd), stage: newStage }), T('Mark Won')))) return false;
    if (kind === 'lost') {
      const reason = await ui.prompt(T('Mark as Lost'), T('Why was "{name}" lost? (required)', { name: d.name }), { ok: T('Mark Lost') });
      if (!reason) return false; patch.lost_reason = reason;
    }
    const before = U.clone(d);
    await D.update('deals', dealId, patch);
    ui.toast(d.name + ' → ' + newStage, { undo: async () => { await S.put('deals', before); const n = S.list('notes').filter((x) => x.deal_id === dealId && x.kind === 'Stage change').sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]; if (n) await S.delete('notes', n.id); } });
    return true;
  }
  ui.changeStage = changeStage;
  function moveMenu(d) {
    return html`<label class="move-to"><span class="sr-only">${T('Move "{name}" to stage', { name: d.name })}</span><select data-move-deal="${d.id}" aria-label="${T('Move to stage')}"><option value="">${T('Move to…')}</option>${D.stageNames(d.pipeline_id).filter((s) => s !== d.stage).map((s) => html`<option value="${s}">${s}</option>`)}</select></label>`;
  }
  ui.moveMenu = moveMenu;
  document.addEventListener('change', async (e) => {
    const s = e.target.closest('[data-move-deal]'); if (!s || !s.value) return;
    const v = s.value; s.value = ''; await changeStage(s.dataset.moveDeal, v);
  });

  V.deal = {
    nav: 'pipeline',
    render(route) {
      const d = S.get('deals', route.id);
      if (!d) return notFound('#/deals', 'deals');
      const L = { deal_id: d.id, account_id: d.account_id };
      const tasks = S.list('tasks').filter((t) => t.deal_id === d.id);
      const notes = S.list('notes').filter((n) => n.deal_id === d.id);
      const trials = S.list('trials').filter((t) => t.deal_id === d.id);
      const k = D.stageKind(d.stage, d.pipeline_id); const today = U.localDate();
      const stages = D.stageNames(d.pipeline_id);
      return html`<div class="crumbs"><a href="#/deals">${Lb('deals').title}</a> › ${ui.link('accounts', d.account_id)} ›</div>
        <div class="page-head"><div><h1>${d.name}</h1><div class="meta">${NC.config.pipelines().length > 1 ? html`<span class="muted">${NC.config.pipeline(D.dealPipelineId(d)).name} ·</span> ` : ''}${ui.stageBadge(d.stage, d.pipeline_id)} <b>${U.money(d.amount_usd)}</b>${d.product ? ' · ' + productLabel(d.product) : ''} · ${d.probability}%${d.expected_close ? html` · ${T('close')} <span class="${k === 'open' && d.expected_close < today ? 'od' : ''}">${U.fmtDate(d.expected_close)}</span>` : ''}</div></div>
          <div class="head-actions"><button type="button" class="btn" data-edit="deals:${d.id}">${T('Edit')}</button><button type="button" class="btn danger-outline" data-delete="deals:${d.id}">${T('Delete')}</button></div></div>
        <nav class="stagebar" aria-label="${FL('deals', 'stage')}">${stages.map((s) => html`<button type="button" class="stage-step ${s === d.stage ? 'current' : ''} kind-${D.stageKind(s, d.pipeline_id)}" data-set-stage="${d.id}" data-stage="${s}" ${s === d.stage ? raw('aria-current="step"') : ''}>${s}</button>`)}</nav>
        <div class="quick-actions"><button type="button" class="btn" data-new="tasks" data-preset='${linksAttr(Object.assign({ type: 'Follow-up' }, L))}'>⏰ ${T('Add follow-up')}</button>
          <button type="button" class="btn" data-log="Call log" data-links='${linksAttr(L)}'>${T('Log call')}</button><button type="button" class="btn" data-log="Email log" data-links='${linksAttr(L)}'>${T('Log email')}</button>
          ${trialsOn() ? html`<button type="button" class="btn" data-new="trials" data-open="no" data-preset='${linksAttr({ deal_id: d.id, account_id: d.account_id, product: d.product })}'>+ ${Lb('trials').one}</button>` : ''}</div>
        <div class="detail-grid"><div class="col-main">${section(T('Timeline'), notes.length, html`${quickNote(L)}${timeline(notes, { ctx: 'deal' })}`)}</div>
        <div class="col-side"><section class="card section"><dl class="kvs">${field(Lb('accounts').one, ui.link('accounts', d.account_id))}${field(FL('deals', 'primary_contact_id'), d.primary_contact_id ? ui.link('contacts', d.primary_contact_id) : '')}
          ${field(FL('deals', 'source'), d.source)}${field(T('Weighted'), U.money((d.amount_usd || 0) * (d.probability || 0) / 100))}${field(FL('deals', 'lost_reason'), d.lost_reason)}${field(T('Closed'), U.fmtDateTime(d.closed_at))}
          ${CF.detail('deals', d)}${field(T('Owner'), d.owner)}${field(FL('deals', 'description'), d.description)}${field(T('Zoho ID'), d.zoho_id)}${field(T('Created'), U.fmtDateTime(d.created_at))}</dl></section>
          ${section(Lb('tasks').title, tasks.filter((t) => !t.done).length, taskList(tasks), addBtn('tasks', L))}
          ${trialsOn() ? section(Lb('trials').title, trials.length, trials.length ? html`<ul class="mini">${trials.map((t) => html`<li>${ui.link('trials', t.id)} ${ui.badge(t.status)}</li>`)}</ul>` : none()) : ''}</div></div>`;
    },
  };
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-set-stage]'); if (b) changeStage(b.dataset.setStage, b.dataset.stage); });

  // ---------- Trials ----------
  V.trials = {
    render() {
      if (!trialsOn()) return ui.empty(T('This module is switched off'), T('Turn it on in Settings → Modules. Its data is kept.'), html`<a class="btn" href="#/settings">${T('Settings')}</a>`);
      const st = ui.listState('trials', { sort: 'start_date', dir: 'desc' });
      const q = U.norm(st.q); const cat = hasCatalog(); const crop = vis('trials', 'crop');
      let list = S.list('trials').filter((t) => (!st.f.status || t.status === st.f.status) && (!st.f.product || t.product === st.f.product) && CF.match('trials', t, st) !== false
        && (!q || U.norm([t.name, t.crop, t.location, D.nameOf('accounts', t.account_id), CF.searchText('trials', t)].join(' ')).includes(q)));
      list = ui.sortBy(list, st.sort, st.dir, st.sort === 'account' ? (t) => D.nameOf('accounts', t.account_id) : (CF.sortGetter('trials', st.sort) || undefined));
      const shown = list.slice(0, st.limit);
      const newBtn = html`<button type="button" class="btn primary" data-new="trials">${T('+ New {type}', { type: one('trials') })}</button>`;
      return html`<div class="page-head"><h1>${Lb('trials').title} <span class="count">${U.num(list.length)}</span></h1>${newBtn}</div>
        <div class="toolbar"><input type="search" id="trial_q" data-search="trials" value="${st.q}" placeholder="${T('Search…')}" aria-label="${T('Search')}">
          ${filterSelect('trials', 'status', FL('trials', 'status'), D.options('trial_statuses'))}${cat ? filterSelect('trials', 'product', FL('trials', 'product'), NC.config.allProductNames(), productLabel) : ''}${CF.filters('trials')}</div>
        ${!S.count('trials') ? ui.empty(T('No {types} yet', { types: gen('trials') }), T('Track trials you run with customers.'), newBtn)
        : !list.length ? ui.empty(T('No matches'), '')
        : html`<div class="table-wrap"><table class="list"><thead><tr>${ui.sortHeader('trials', 'name', Lb('trials').one)}${ui.sortHeader('trials', 'account', Lb('accounts').one)}${crop ? ui.sortHeader('trials', 'crop', FL('trials', 'crop')) : ''}${cat ? ui.sortHeader('trials', 'product', FL('trials', 'product')) : ''}${ui.sortHeader('trials', 'status', FL('trials', 'status'))}${ui.sortHeader('trials', 'start_date', FL('trials', 'start_date'))}${ui.sortHeader('trials', 'end_date', FL('trials', 'end_date'))}${CF.listHeads('trials')}</tr></thead>
          <tbody>${shown.map((t) => html`<tr><td data-label="${Lb('trials').one}" class="primary-cell"><a href="#/trial/${encodeURIComponent(t.id)}">${t.name}</a></td><td data-label="${Lb('accounts').one}">${t.account_id ? ui.link('accounts', t.account_id) : ''}</td>
            ${crop ? html`<td data-label="${FL('trials', 'crop')}">${t.crop || ''}</td>` : ''}${cat ? html`<td data-label="${FL('trials', 'product')}">${productLabel(t.product)}</td>` : ''}<td data-label="${FL('trials', 'status')}">${ui.badge(t.status)}</td><td data-label="${FL('trials', 'start_date')}">${U.fmtDate(t.start_date)}</td><td data-label="${FL('trials', 'end_date')}">${U.fmtDate(t.end_date)}</td>${CF.listCells('trials', t)}</tr>`)}</tbody></table></div>
          ${ui.moreButton('trials', shown.length, list.length)}`}`;
    },
  };
  V.trial = {
    nav: 'trials',
    render(route) {
      const t = S.get('trials', route.id);
      if (!t) return notFound('#/trials', 'trials');
      const L = { trial_id: t.id, account_id: t.account_id || null, deal_id: t.deal_id || null };
      const tasks = S.list('tasks').filter((x) => x.trial_id === t.id);
      const notes = S.list('notes').filter((n) => n.trial_id === t.id);
      return html`<div class="crumbs"><a href="#/trials">${Lb('trials').title}</a> ›</div>
        <div class="page-head"><div><h1>${t.name}</h1><div class="meta">${ui.badge(t.status)} ${[t.crop, t.product && productLabel(t.product), t.location].filter(Boolean).join(' · ')}</div></div>
          <div class="head-actions"><button type="button" class="btn" data-edit="trials:${t.id}">${T('Edit')}</button><button type="button" class="btn danger-outline" data-delete="trials:${t.id}">${T('Delete')}</button></div></div>
        <div class="quick-actions"><button type="button" class="btn" data-new="tasks" data-preset='${linksAttr(Object.assign({ type: 'Follow-up' }, L))}'>⏰ ${T('Add follow-up')}</button></div>
        <div class="detail-grid"><div class="col-main">${t.results_summary ? section(FL('trials', 'results_summary'), null, html`<p class="pre">${t.results_summary}</p>`) : ''}${section(T('Timeline'), notes.length, html`${quickNote(L)}${timeline(notes, { ctx: 'trial' })}`)}</div>
        <div class="col-side"><section class="card section"><dl class="kvs">${field(Lb('accounts').one, t.account_id ? ui.link('accounts', t.account_id) : '')}${field(Lb('deals').one, t.deal_id ? ui.link('deals', t.deal_id) : '')}
          ${field(FL('trials', 'start_date'), U.fmtDate(t.start_date))}${field(FL('trials', 'end_date'), U.fmtDate(t.end_date))}${CF.detail('trials', t)}${field(T('Owner'), t.owner)}</dl></section>
          ${section(Lb('tasks').title, tasks.filter((x) => !x.done).length, taskList(tasks), addBtn('tasks', L))}</div></div>`;
    },
  };

  V.notfound = { render: () => ui.empty(T('Page not found'), '', html`<a class="btn" href="#/dashboard">${T('Go to dashboard')}</a>`) };
})(globalThis.NC = globalThis.NC || {});
