/* Nano CRM — UI core: router, rendering, modal, toast, generic forms, ref picker, delete flow. */
(function (NC) {
  'use strict';
  const U = NC.util; const S = NC.storage; const D = NC.db; const { html, raw } = U;
  const t = (k, p) => NC.t(k, p); const L = (c) => NC.i18n.label(c); const lw = (x) => NC.i18n.lower(x);

  const views = {};          // name -> {title, render(route) -> Raw, after?(root, route)}
  const ui = { views, state: { lists: {} } };

  // ---------- Router ----------
  function parseHash() {
    const h = (location.hash || '#/dashboard').replace(/^#\/?/, '');
    const [path, query] = h.split('?');
    const parts = path.split('/').map(decodeURIComponent);
    const q = {}; (query || '').split('&').filter(Boolean).forEach((kv) => { const [k, v] = kv.split('='); q[decodeURIComponent(k)] = decodeURIComponent(v || ''); });
    return { name: parts[0] || 'dashboard', id: parts[1] || null, sub: parts[2] || null, q };
  }
  function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }
  ui.go = go;
  ui.route = parseHash();

  // ---------- Render ----------
  let renderQueued = false;
  function render(opts = {}) {
    const main = document.getElementById('main'); if (!main) return;
    const route = parseHash(); const changedRoute = route.name !== ui.route.name || route.id !== ui.route.id;
    ui.route = route;
    const v = views[route.name] || views.notfound;
    // preserve focus + caret + scroll for in-place re-renders
    const act = document.activeElement; const focusId = act && act.id && main.contains(act) ? act.id : null;
    const sel = focusId && typeof act.selectionStart === 'number' ? [act.selectionStart, act.selectionEnd] : null;
    const scroll = window.scrollY;
    let out;
    try { out = v.render(route); } catch (e) { console.error(e); out = html`<div class="card error"><h2>Something went wrong</h2><pre>${e && e.stack || e}</pre></div>`; }
    main.innerHTML = out.s;
    document.querySelectorAll('.nav a[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === (v.nav || route.name)));
    if (v.after) v.after(main, route);
    if (focusId) { const el = document.getElementById(focusId); if (el) { el.focus(); if (sel && el.setSelectionRange) try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { /* not text */ } } }
    if (changedRoute && !opts.keepScroll) window.scrollTo(0, 0); else window.scrollTo(0, scroll);
    updateTitle();
  }
  function queueRender() {
    if (renderQueued) return; renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; render({ keepScroll: true }); });
  }
  ui.render = render; ui.queueRender = queueRender;

  function updateTitle() {
    const today = U.localDate();
    const due = S.list('tasks').filter((t) => !t.done && t.due_date && t.due_date <= today).length;
    document.title = (due ? '(' + due + ') ' : '') + (NC.config.get().app_name || 'CRM');
    for (const id of ['nav-due', 'nav-due-b']) { const b = document.getElementById(id); if (b) { b.textContent = due ? String(due) : ''; b.hidden = !due; } }
  }
  ui.updateTitle = updateTitle;

  // ---------- Toast ----------
  let toastTimer = null;
  function toast(msg, opts = {}) {
    const el = document.getElementById('toast');
    clearTimeout(toastTimer);
    el.innerHTML = html`<span>${msg}</span>${opts.undo ? html`<button type="button" class="btn small" data-toast-undo>${t('Undo')}</button>` : ''}<button type="button" class="btn small ghost" data-toast-close aria-label="${t('Dismiss')}">✕</button>`.s;
    el.hidden = false; el.className = 'toast' + (opts.error ? ' error' : '');
    const close = () => { el.hidden = true; el.innerHTML = ''; };
    el.querySelector('[data-toast-close]').onclick = close;
    if (opts.undo) el.querySelector('[data-toast-undo]').onclick = async () => { close(); await opts.undo(); toast(t('Undone')); };
    toastTimer = setTimeout(close, opts.undo ? 10000 : (opts.error ? 8000 : 3500));
  }
  ui.toast = toast;

  // ---------- Modal ----------
  let modalStack = [];
  function openModal(content, opts = {}) {
    const root = document.getElementById('modal-root');
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = html`<div class="modal ${opts.wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${opts.title || t('Dialog')}">
      <div class="modal-head"><h2>${opts.title || ''}</h2><button type="button" class="btn ghost icon" data-close aria-label="${t('Close')}">✕</button></div>
      <div class="modal-body">${content}</div></div>`.s;
    root.appendChild(wrap);
    document.body.classList.add('modal-open');
    const prevFocus = document.activeElement;
    const api = {
      el: wrap.querySelector('.modal'),
      close() { wrap.remove(); modalStack = modalStack.filter((m) => m !== api); if (!modalStack.length) document.body.classList.remove('modal-open'); if (prevFocus && prevFocus.focus) prevFocus.focus(); if (opts.onClose) opts.onClose(); },
    };
    modalStack.push(api);
    wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) api.close(); });
    const first = api.el.querySelector('[autofocus], .modal-body input:not([type=hidden]), .modal-body select, .modal-body textarea, .modal-body button');
    if (first && !matchMedia('(pointer: coarse)').matches) setTimeout(() => first.focus(), 0);
    return api;
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalStack.length) { e.preventDefault(); modalStack[modalStack.length - 1].close(); }
  });
  ui.openModal = openModal;

  /** Promise-based choice dialog. buttons: [{label, value, cls}] → resolves value (or null if dismissed). */
  function choose(title, body, buttons) {
    return new Promise((resolve) => {
      let done = false;
      const m = openModal(html`<div class="prose">${body}</div><div class="actions stack-mobile">${buttons.map((b, i) => html`<button type="button" class="btn ${b.cls || ''}" data-choice="${i}">${b.label}</button>`)}</div>`,
        { title, onClose: () => { if (!done) resolve(null); } });
      m.el.querySelectorAll('[data-choice]').forEach((btn) => btn.addEventListener('click', () => { done = true; const v = buttons[+btn.dataset.choice].value; m.close(); resolve(v); }));
    });
  }
  function confirm(title, body, okLabel, cls = 'primary') { return choose(title, body, [{ label: t('Cancel'), value: false }, { label: okLabel || t('OK'), value: true, cls }]).then(Boolean); }
  ui.choose = choose; ui.confirm = confirm;

  /** Ask for a single text value. */
  function prompt(title, label, opts = {}) {
    return new Promise((resolve) => {
      let done = false;
      const m = openModal(html`<form class="form" data-prompt>
        <label class="field"><span>${label}</span>${opts.multiline ? html`<textarea name="v" rows="4" required>${opts.value || ''}</textarea>` : html`<input name="v" value="${opts.value || ''}" ${opts.required !== false ? 'required' : ''} autofocus>`}</label>
        <div class="actions"><button type="button" class="btn" data-close>${t('Cancel')}</button><button class="btn primary">${opts.ok || t('OK')}</button></div></form>`,
      { title, onClose: () => { if (!done) resolve(null); } });
      m.el.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); done = true; const v = e.target.v.value.trim(); m.close(); resolve(v); });
    });
  }
  ui.prompt = prompt;

  // ---------- Generic form ----------
  function fieldInput(coll, f, val, rec) {
    const id = 'f_' + f.key; const req = f.required ? 'required' : '';
    switch (f.type) {
      case 'textarea': return html`<textarea id="${id}" name="${f.key}" rows="3" ${req}>${val || ''}</textarea>`;
      case 'select': {
        const opts = f.options === 'products' ? NC.config.productChoices(val) : D.options(f.options, rec && rec.pipeline_id); const list = val && !opts.includes(val) ? [...opts, val] : opts;
        return html`<select id="${id}" name="${f.key}" ${req}>${f.required ? '' : html`<option value="">—</option>`}${list.map((o) => html`<option value="${o}" ${o === val ? 'selected' : ''}>${f.options === 'products' && o === 'Both' ? t('Both') : (f.options === 'note_kinds' || f.options === 'priorities') && NC.config.SYSTEM_PICKLISTS[f.options].includes(o) ? t(o) : o}</option>`)}</select>`;
      }
      case 'number': return html`<input id="${id}" name="${f.key}" type="number" inputmode="decimal" step="any" ${f.min != null ? raw('min="' + f.min + '"') : ''} ${f.max != null ? raw('max="' + f.max + '"') : ''} value="${val == null ? '' : val}" ${req}>`;
      case 'date': return html`<input id="${id}" name="${f.key}" type="date" value="${val || ''}" ${req}>`;
      case 'time': return html`<input id="${id}" name="${f.key}" type="time" value="${val || ''}">`;
      case 'bool': return html`<input id="${id}" name="${f.key}" type="checkbox" ${val ? 'checked' : ''}>`;
      case 'email': return html`<input id="${id}" name="${f.key}" type="email" autocomplete="off" value="${val || ''}" ${req}>`;
      case 'tel': return html`<input id="${id}" name="${f.key}" type="tel" value="${val || ''}" ${req}>`;
      case 'url': return html`<input id="${id}" name="${f.key}" type="text" inputmode="url" autocapitalize="off" value="${val || ''}" ${req}>`;
      case 'tags': {
        const known = D.options(f.options); const vals = Array.isArray(val) ? val : [];
        const other = vals.filter((v) => !known.includes(v));
        return html`<div class="chips" role="group" aria-label="${f.label}">${known.map((o) => html`<label class="chip"><input type="checkbox" name="${f.key}" value="${o}" ${vals.includes(o) ? 'checked' : ''}><span>${o}</span></label>`)}</div>
          <input id="${id}" name="${f.key}__other"  placeholder="${t('Other (comma-separated)')}" value="${other.join(', ')}">`;
      }
      case 'ref': return refPicker(f.key, f.ref, val, { required: f.required, id, exclude: f.ref === coll && rec ? rec.id : null });
      case 'datetime': return html`<div class="readonly">${val ? U.fmtDateTime(val) : '—'}</div>`;
      default: return html`<input id="${id}" name="${f.key}" type="text" value="${val == null ? '' : val}" ${req}>`;
    }
  }
  function refPicker(name, coll, val, o = {}) {
    const label = val ? D.nameOf(coll, val) : '';
    return html`<div class="ref" data-ref="${coll}" ${o.exclude ? raw('data-exclude="' + U.esc(o.exclude) + '"') : ''}>
      <input type="hidden" name="${name}" value="${val || ''}" ${o.required ? 'data-required' : ''}>
      <input type="search" id="${o.id || 'ref_' + name}" class="ref-q" value="${label}" placeholder="${t('Search…')}" autocomplete="off" aria-label="${L(coll).one}">
      <div class="ref-list" role="listbox"></div></div>`;
  }
  ui.refPicker = refPicker;

  function refSearch(coll, q, ctx) {
    const nq = U.norm(q); const out = [];
    let list = S.list(coll);
    if (coll === 'contacts' && ctx.account) list = list.slice().sort((a, b) => (b.account_id === ctx.account) - (a.account_id === ctx.account));
    for (const r of list) {
      if (r.id === ctx.exclude) continue;
      const name = D.displayName(coll, r);
      if (!nq || U.norm(name).includes(nq)) {
        let sub = '';
        if (coll === 'contacts' || coll === 'deals' || coll === 'trials') sub = D.nameOf('accounts', r.account_id);
        if (coll === 'accounts') sub = [r.city, r.region, r.country].filter(Boolean).join(', ');
        out.push({ id: r.id, name, sub });
        if (out.length >= 12) break;
      }
    }
    return out;
  }
  // Ref picker behaviour (delegated)
  document.addEventListener('input', (e) => {
    const q = e.target.closest('.ref-q'); if (!q) return;
    const box = q.closest('.ref'); const hidden = box.querySelector('input[type=hidden]'); const listEl = box.querySelector('.ref-list');
    if (!q.value.trim()) hidden.value = '';
    const form = q.closest('form'); const acc = form && form.querySelector('input[name=account_id]');
    const items = refSearch(box.dataset.ref, q.value, { exclude: box.dataset.exclude, account: acc && acc.value });
    listEl.innerHTML = items.length ? items.map((it) => html`<button type="button" class="ref-item" data-id="${it.id}" data-name="${it.name}"><b>${it.name}</b>${it.sub ? html`<small>${it.sub}</small>` : ''}</button>`.s).join('') : html`<div class="muted pad">${t('No matches')}</div>`.s;
    listEl.classList.add('open');
  });
  document.addEventListener('focusin', (e) => { const q = e.target.closest && e.target.closest('.ref-q'); if (q) q.dispatchEvent(new Event('input', { bubbles: true })); });
  document.addEventListener('click', (e) => {
    const it = e.target.closest('.ref-item');
    if (it) {
      const box = it.closest('.ref'); box.querySelector('input[type=hidden]').value = it.dataset.id; box.querySelector('.ref-q').value = it.dataset.name;
      box.querySelector('.ref-list').classList.remove('open');
      box.dispatchEvent(new CustomEvent('refchange', { bubbles: true, detail: { id: it.dataset.id } }));
      return;
    }
    document.querySelectorAll('.ref-list.open').forEach((l) => { if (!l.parentElement.contains(e.target)) l.classList.remove('open'); });
  });

  function formHtml(coll, rec, opts = {}) {
    const fields = D.visibleFields(coll).filter((f) => !(opts.hide || []).includes(f.key) && !(f.readonly && !rec.id));
    return html`<form class="form" data-coll="${coll}" data-rec-id="${rec.id || ''}" novalidate>
      <div class="form-errors" role="alert" hidden></div>
      <div class="grid2">${coll === 'deals' && NC.config.pipelines().length > 1 ? html`<div class="field"><label for="f_pipeline_id">${t('Pipeline')}</label><select id="f_pipeline_id" name="pipeline_id">${NC.config.pipelines().map((p) => html`<option value="${p.id}" ${p.id === D.dealPipelineId(rec) ? 'selected' : ''}>${p.name}</option>`)}</select></div>` : ''}${fields.map((f) => html`<div class="field ${f.type === 'textarea' || f.type === 'tags' ? 'span2' : ''} ${f.type === 'bool' ? 'bool' : ''}">
        <label for="f_${f.key}">${D.fieldLabel(coll, f)}${f.required ? html`<span class="req" aria-hidden="true">*</span>` : ''}</label>${fieldInput(coll, f, rec[f.key], rec)}</div>`)}${NC.customFields ? NC.customFields.formSection(coll, rec) : ''}</div>
      <div class="actions"><button type="button" class="btn" data-close>${t('Cancel')}</button><button class="btn primary" type="submit">${opts.submitLabel || t('Save')}</button></div></form>`;
  }
  function readForm(coll, form) {
    const out = {};
    if (coll === 'deals' && form.elements.pipeline_id) out.pipeline_id = form.elements.pipeline_id.value;
    if (NC.customFields && NC.customFields.defs(coll, true).length) out.custom = NC.customFields.readForm(coll, form);
    for (const f of D.FIELDS[coll]) {
      if (f.readonly) continue;
      const el = form.elements[f.key];
      if (f.type === 'tags') {
        if (!form.elements[f.key + '__other']) continue;
        const boxes = form.querySelectorAll('input[name="' + f.key + '"]:checked');
        const vals = Array.from(boxes).map((b) => b.value);
        const other = form.elements[f.key + '__other'];
        if (other) other.value.split(',').map((s) => s.trim()).filter(Boolean).forEach((s) => { if (!vals.includes(s)) vals.push(s); });
        out[f.key] = vals; continue;
      }
      if (!el) continue;
      if (f.type === 'bool') { out[f.key] = el.checked; continue; }
      const v = el.value.trim();
      if (f.type === 'number') out[f.key] = v === '' ? null : Number(v);
      else out[f.key] = v === '' ? null : v;
    }
    return out;
  }

  /** Open create/edit modal for a record. Resolves the saved record or null. */
  function editRecord(coll, id, preset = {}, opts = {}) {
    return new Promise((resolve) => {
      const rec = id ? S.get(coll, id) : Object.assign({}, preset);
      if (id && !rec) { toast(t('Record not found'), { error: true }); return resolve(null); }
      if (!id && coll === 'tasks' && rec.due_date === undefined) rec.due_date = U.localDate();
      if (!id && coll === 'deals') { if (!rec.pipeline_id && ui.state.pipelineId) rec.pipeline_id = ui.state.pipelineId; if (!rec.stage) rec.stage = D.stageNames(rec.pipeline_id)[0]; if (rec.product === undefined) { const pc = NC.config.productChoices(); rec.product = pc.includes('Both') ? 'Both' : (pc[0] || null); } }
      let saved = null;
      const m = openModal(formHtml(coll, rec, opts), { title: id ? t('Edit — {type}', { type: lw(L(coll).one) }) : t('New — {type}', { type: lw(L(coll).one) }), wide: true, onClose: () => resolve(saved) });
      const form = m.el.querySelector('form');
      if (coll === 'deals') {
        // Stage change in the form updates probability to the stage default, and shows lost reason only when relevant.
        const st = form.elements.stage; const pr = form.elements.probability; const lr = form.querySelector('#f_lost_reason');
        const pp = form.elements.pipeline_id; const sync = () => { lr.closest('.field').hidden = D.stageKind(st.value, pp && pp.value) !== 'lost'; };
        st.addEventListener('change', () => { const s = D.stage(st.value, pp && pp.value); if (s) pr.value = s.probability; sync(); });
        if (pp) pp.addEventListener('change', () => { const names = D.stageNames(pp.value); st.innerHTML = names.map((n) => html`<option value="${n}">${n}</option>`.s).join(''); st.dispatchEvent(new Event('change')); });
        sync();
      }
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const data = readForm(coll, form);
        const missingRef = Array.from(form.querySelectorAll('input[type=hidden][data-required]')).find((h) => !h.value);
        const errBox = form.querySelector('.form-errors');
        try {
          if (missingRef) throw new D.ValidationError([t('{field} is required', { field: D.fieldLabel(coll, D.FIELDS[coll].find((f) => f.key === missingRef.name)) })]);
          if (id && coll === 'deals' && data.stage !== rec.stage && D.stageKind(data.stage, data.pipeline_id || rec.pipeline_id) === 'won' && !(await confirm(t('Mark as Won?'), t('Move "{name}" to {stage}?', { name: data.name || rec.name, stage: data.stage }), t('Mark Won')))) return;
          saved = id ? await D.update(coll, id, data) : await D.create(coll, Object.assign({}, preset, data));
          m.close(); toast(id ? t('Saved: {name}', { name: D.displayName(coll, saved) }) : t('Created: {name}', { name: D.displayName(coll, saved) }));
          if (opts.openAfter && !id) go(opts.openAfter(saved));
        } catch (err) {
          errBox.hidden = false; errBox.innerHTML = html`<b>${t('Please fix:')}</b><ul>${(err.errors || [err.message]).map((x) => html`<li>${x}</li>`)}</ul>`.s;
          errBox.scrollIntoView({ block: 'nearest' });
        }
      });
    });
  }
  ui.editRecord = editRecord;

  // ---------- Delete flow ----------
  function countsText(c) { return Object.keys(c).map((k) => NC.i18n.labelN(k, c[k])).join(', '); }
  async function deleteRecord(coll, id, opts = {}) {
    const rec = S.get(coll, id); if (!rec) return false;
    const name = D.displayName(coll, rec);
    const refs = D.referencesTo(coll, id);
    let plan;
    if (!refs.length) {
      if (!opts.skipConfirm && !(await confirm(t('Delete — {type}?', { type: lw(L(coll).one) }), html`${t('Delete')} <b>${name}</b>? ${t('You can undo for 10 seconds.')}`, t('Delete'), 'danger'))) return false;
      plan = D.planDelete(coll, id, 'unlink');
    } else {
      const linked = countsText(D.summarizeRefs(refs));
      if (coll === 'accounts') {
        const unlinkPlan = D.planCounts(D.planDelete(coll, id, 'unlink'));
        const gone = Object.fromEntries(Object.entries(unlinkPlan.deletes).filter(([k]) => k !== 'accounts'));
        const extra = Object.keys(gone).length ? ' ' + t('({deals} always need a {account}, so {list} would still be deleted)', { deals: lw(L('deals').title), account: lw(L('accounts').one), list: countsText(gone) }) : '';
        const choice = await choose(t('Delete — {type}?', { type: lw(L('accounts').one) }), html`<p><b>${name}</b> ${t('has linked records:')} ${linked}.</p><p>${t('What should happen to them?')}</p>`, [
          { label: t('Cancel'), value: null },
          { label: t('Move them to another record ({type})…', { type: lw(L('accounts').one) }), value: 'move' },
          { label: t('Keep them, unlinked') + extra, value: 'unlink' },
          { label: t('Delete {type} and all linked records', { type: lw(L('accounts').one) }), value: 'cascade', cls: 'danger' },
        ]);
        if (!choice) return false;
        if (choice === 'move') {
          const target = await pickRecord('accounts', t('Move linked records to…'), id);
          if (!target) return false;
          plan = D.planDelete(coll, id, 'move', target);
        } else plan = D.planDelete(coll, id, choice);
      } else {
        const choice = await choose(t('Delete — {type}?', { type: lw(L(coll).one) }), html`<p><b>${name}</b> ${t('has linked records:')} ${linked}.</p>`, [
          { label: t('Cancel'), value: null },
          { label: t('Delete, keep linked records (unlink)'), value: 'unlink' },
          { label: t('Delete with its {tasks} and {notes}', { tasks: lw(L('tasks').title), notes: lw(L('notes').title) }), value: 'cascade', cls: 'danger' },
        ]);
        if (!choice) return false;
        plan = D.planDelete(coll, id, choice);
      }
    }
    const token = await D.executePlan(plan);
    const pc = D.planCounts(plan);
    const total = Object.values(pc.deletes).reduce((a, b) => a + b, 0);
    toast(total > 1 ? NC.tp('Deleted {name} and {n} linked record|Deleted {name} and {n} linked records', total - 1, { name }) : t('Deleted {name}', { name }), { undo: () => D.undo(token) });
    if (opts.after) opts.after();
    return true;
  }
  ui.deleteRecord = deleteRecord;

  function pickRecord(coll, title, exclude) {
    return new Promise((resolve) => {
      let done = false;
      const m = openModal(html`<form class="form">${refPicker('target', coll, null, { required: true, id: 'pick_target' })}
        <div class="actions"><button type="button" class="btn" data-close>${t('Cancel')}</button><button class="btn primary">${t('Choose')}</button></div></form>`, { title, onClose: () => { if (!done) resolve(null); } });
      if (exclude) m.el.querySelector('.ref').dataset.exclude = exclude;
      m.el.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); const v = e.target.target.value; if (!v) return; done = true; m.close(); resolve(v); });
    });
  }
  ui.pickRecord = pickRecord;

  // ---------- Shared small components ----------
  ui.empty = (title, text, action) => html`<div class="empty"><div class="empty-icon" aria-hidden="true">🌱</div><h3>${title}</h3><p>${text || ''}</p>${action || ''}</div>`;
  ui.badge = (text, kind) => text ? html`<span class="badge ${kind || U.norm(text).replace(/[^a-z0-9]+/g, '-')}">${text}</span>` : '';
  /** Badge for a stage, colored by its kind (won/lost/open) rather than its name. */
  ui.stageBadge = (name, pid) => name ? html`<span class="badge stage kind-${D.stageKind(name, pid)}">${name}</span>` : '';
  ui.link = (coll, id) => {
    const r = S.get(coll, id); if (!r) return '';
    const route = { accounts: 'account', contacts: 'contact', deals: 'deal', trials: 'trial' }[coll];
    if (!route && coll.startsWith('ct_')) return html`<a href="#/ct/${encodeURIComponent(coll)}/${encodeURIComponent(id)}">${D.displayName(coll, r)}</a>`;
    return html`<a href="#/${route}/${encodeURIComponent(id)}">${D.displayName(coll, r)}</a>`;
  };
  ui.contactLinks = (r) => html`${r.phone ? html`<a class="btn small" href="${U.telHref(r.phone)}">📞 ${r.phone}</a>` : ''}${r.mobile ? html`<a class="btn small" href="${U.telHref(r.mobile)}">📱 ${r.mobile}</a>` : ''}${r.email && !r.do_not_contact ? html`<a class="btn small" href="${U.mailHref(r.email)}">✉️ ${r.email}</a>` : (r.email ? html`<span class="badge lost">${t('Do not contact')}</span> <span class="muted">${r.email}</span>` : '')}`;

  /** Sort helper used by list screens. */
  ui.sortBy = (list, key, dir, getter) => {
    const g = getter || ((r) => r[key]);
    const m = dir === 'desc' ? -1 : 1;
    return list.slice().sort((a, b) => {
      let x = g(a), y = g(b);
      if (x == null || x === '') return 1; if (y == null || y === '') return -1;
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * m;
      return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' }) * m;
    });
  };
  ui.listState = (name, defaults) => (ui.state.lists[name] = ui.state.lists[name] || Object.assign({ q: '', sort: null, dir: 'asc', limit: 100, f: {} }, defaults));
  ui.sortHeader = (name, key, label) => {
    const st = ui.state.lists[name];
    const arrow = st.sort === key ? (st.dir === 'asc' ? ' ▲' : ' ▼') : '';
    return html`<th scope="col"><button type="button" class="th-sort" data-sort="${name}:${key}" aria-sort="${st.sort === key ? (st.dir === 'asc' ? 'ascending' : 'descending') : 'none'}">${label}${arrow}</button></th>`;
  };
  ui.moreButton = (name, shown, total) => shown < total ? html`<div class="more"><button type="button" class="btn" data-more="${name}">${t('Show more ({n} more)', { n: U.num(total - shown) })}</button></div>` : '';

  document.addEventListener('click', (e) => {
    const s = e.target.closest('[data-sort]');
    if (s) { const [name, key] = s.dataset.sort.split(':'); const st = ui.state.lists[name]; if (st.sort === key) st.dir = st.dir === 'asc' ? 'desc' : 'asc'; else { st.sort = key; st.dir = 'asc'; } render({ keepScroll: true }); return; }
    const mb = e.target.closest('[data-more]');
    if (mb) { ui.state.lists[mb.dataset.more].limit += 200; render({ keepScroll: true }); }
  });

  NC.ui = ui;
})(globalThis.NC = globalThis.NC || {});
