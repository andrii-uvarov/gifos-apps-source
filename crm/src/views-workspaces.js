/* CRM — workspaces (G3): switcher in the top bar (switch, new, rename, copy settings into a new workspace, delete) and
 * config export / import with a preview of the differences. Applying a config never deletes records. */
(function (NC) {
  'use strict';
  const U = NC.util; const S = NC.storage; const D = NC.db; const ui = NC.ui; const { html } = U;
  const T = (k, p) => NC.t(k, p); const Lb = (c) => NC.i18n.label(c); const lw = (s) => NC.i18n.lower(s);
  const C = () => NC.config.get();
  const safeLogo = (u) => (/^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(String(u)) ? u : '');
  const reload = () => { location.hash = '#/dashboard'; location.reload(); };

  // ---------- Switcher ----------
  let menuModal = null;
  async function menu() {
    const list = (await NC.workspace.list()).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const cur = NC.workspace.current || {};
    const tpl = (id) => { const ti = NC.config.TEMPLATE_INFO.find((x) => x.id === id); return ti ? T(ti.name) : id; };
    const body = html`<ul class="ws-list">${list.map((w) => html`<li class="${w.id === cur.id ? 'current' : ''}">
        <button type="button" class="ws-item" data-ws-open="${w.id}" ${w.id === cur.id ? 'aria-current="true" disabled' : ''}>${safeLogo(w.logo) ? html`<img class="ws-logo" src="${safeLogo(w.logo)}" alt="">` : html`<span class="ws-logo ws-letter" aria-hidden="true">${String(w.name || 'C').trim().charAt(0).toUpperCase()}</span>`}
        <span><b>${w.name || 'CRM'}</b><small class="muted">${tpl(w.template)}${w.id === cur.id ? ' · ' + T('open now') : ''}</small></span></button></li>`)}</ul>
      <div class="actions left ws-actions"><button type="button" class="btn primary" data-ws-new>${T('+ New workspace')}</button><button type="button" class="btn" data-ws-rename>${T('Rename…')}</button>
        <button type="button" class="btn" data-ws-dup>${T('Copy settings into a new workspace')}</button><button type="button" class="btn danger-outline" data-ws-delete>${T('Delete this workspace…')}</button></div>
      <p class="muted small">${T(S.onGifOS ? 'Each workspace is a separate company with its own data, saved on this device inside this app\'s GIF. Nothing is shared between workspaces.' : 'Each workspace is a separate company with its own data in this browser. Nothing is shared between workspaces.')}</p>`;
    menuModal = ui.openModal(body, { title: T('Workspaces'), onClose: () => { menuModal = null; } });
  }
  async function newWorkspace() {
    const w = await NC.setupUI.runWizard({ cancellable: true });
    if (!w) { NC.config.applyLocale(); NC.nav.render(); ui.render(); return; }
    await NC.workspace.create(w.template, w.patch); reload();
  }
  async function duplicate() {
    const cfg = U.clone(C()); const name = (cfg.company_name || cfg.app_name || 'CRM') + ' ' + T('(copy)');
    const n = await ui.prompt(T('Copy settings into a new workspace'), T('Name of the new workspace'), { value: name, ok: T('Create') }); if (!n || !n.trim()) return;
    const keep = Object.assign({}, cfg); for (const k of ['id', 'workspace_id', 'created_at', 'updated_at']) delete keep[k];
    keep.company_name = n.trim();
    await NC.workspace.create(cfg.template, keep);
    const extra = NC.workspace.collectionsFor(C()).filter((c) => !S.has(c)); if (extra.length) await S.addCollections(extra);
    reload();
  }
  async function rename() {
    const cfg = C(); const n = await ui.prompt(T('Rename workspace'), T('Company name'), { value: cfg.company_name || cfg.app_name || '', ok: T('Save') });
    if (!n || !n.trim()) return; await NC.config.save({ company_name: n.trim() }); await NC.workspace.syncRegistry(); ui.toast(T('Workspace renamed'));
  }
  async function remove() {
    const list = await NC.workspace.list(); const cur = NC.workspace.current; const name = C().company_name || C().app_name || cur.name;
    if (list.length < 2) return ui.toast(T('This is the only workspace. To start over, use Settings → Delete all data.'), { error: true });
    const c = await ui.choose(T('Delete workspace "{name}"?', { name }), html`<p>${T(S.onGifOS ? 'This deletes the workspace and all its data from this app\'s GIF for good.' : 'This deletes the workspace and all its data from this browser for good.')}</p><p><b>${T('Download a backup first?')}</b></p>`,
      [{ label: T('Cancel'), value: null }, { label: T('Download backup first'), value: 'backup', cls: 'primary' }, { label: T('Continue without backup'), value: 'go', cls: 'danger' }]);
    if (!c) return;
    if (c === 'backup') await NC.backup.downloadBackup();
    const typed = await ui.prompt(T('Are you absolutely sure?'), T('Type the workspace name ({name}) to confirm', { name }), { ok: T('Delete workspace') });
    if (!typed || typed.trim() !== name.trim()) { ui.toast(T('Nothing was deleted')); return; }
    const next = list.filter((w) => w.id !== cur.id).sort((a, b) => String(b.last_opened || '').localeCompare(String(a.last_opened || '')))[0];
    await S.registry.delete(cur.id); await S.registry.setMeta('current', next.id);
    NC.workspace.current = null; await S.deleteDatabase(cur.db_name);
    reload();
  }
  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-ws-menu]')) return menu();
    if (menuModal && e.target.closest('[data-ws-new],[data-ws-dup],[data-ws-rename],[data-ws-delete]')) { menuModal.close(); menuModal = null; }
    const o = e.target.closest('[data-ws-open]'); if (o && !o.disabled) { await S.registry.setMeta('current', o.dataset.wsOpen); return reload(); }
    if (e.target.closest('[data-ws-new]')) return newWorkspace();
    if (e.target.closest('[data-ws-dup]')) return duplicate();
    if (e.target.closest('[data-ws-rename]')) return rename();
    if (e.target.closest('[data-ws-delete]')) return remove();
  });

  // ---------- Config export / import ----------
  function exportConfig() {
    const cfg = U.clone(C()); delete cfg.workspace_id;
    U.download('crm-config-' + NC.backup.fileSlug() + '-' + U.localDate() + '.json', JSON.stringify(cfg, null, 1), 'application/json');
  }
  /** Read and check a config file. Throws a readable error. */
  function parseConfig(text) {
    let c; try { c = JSON.parse(String(text).replace(/^﻿/, '')); } catch (e) { throw new Error(NC.t('This file is not valid JSON.')); }
    if (c && c.collections && c.collections.config) c = c.collections.config[0]; // a full backup also works
    NC.config.validateFormat(c);
    if (!Array.isArray(c.pipelines) || !c.pipelines.length) throw new Error(T('This config has no pipeline.'));
    for (const p of c.pipelines) {
      const st = p.stages || []; const names = st.map((s) => s.name);
      if (!p.id || !st.length || st.filter((s) => s.kind === 'won').length !== 1 || st.filter((s) => s.kind === 'lost').length !== 1 || !st.some((s) => s.kind === 'open') || new Set(names).size !== names.length || st.some((s) => !s.id))
        throw new Error(T('Pipeline "{name}" in this config is not valid (it needs stage ids, unique names, one Won and one Lost stage).', { name: p.name || p.id }));
    }
    for (const t of c.custom_types || []) if (!/^ct_[a-z0-9_]+$/.test(t.id)) throw new Error(T('A record type in this config has an invalid id.'));
    try { c.logo = NC.theme.checkLogo(c.logo || null); } catch (e) { c.logo = null; }
    return c;
  }
  const byId = (list) => new Map((list || []).map((x) => [x.id, x]));
  /** Human-readable differences between the current config and an incoming one. */
  function diffConfig(cur, inc) {
    const out = []; const add = (group, text) => out.push({ group, text });
    for (const [k, l] of [['app_name', T('App name')], ['company_name', T('Company name')], ['currency', T('Currency')], ['language', T('Language')], ['locale', T('Number and date format')], ['default_owner', T('Default owner name')]])
      if ((cur[k] || '') !== (inc[k] || '')) add(T('General'), l + ': ' + (cur[k] || '—') + ' → ' + (inc[k] || '—'));
    if ((cur.logo || '') !== (inc.logo || '')) add(T('General'), T('Logo changes'));
    if (U.stableStringify(cur.theme) !== U.stableStringify(inc.theme)) add(T('General'), T('Colors change'));
    const types = new Set([...Object.keys(cur.labels || {}), ...Object.keys(inc.labels || {})]);
    for (const t of types) if (U.stableStringify((cur.labels || {})[t] || {}) !== U.stableStringify((inc.labels || {})[t] || {})) add(T('Record names'), (Lb(t).title || t) + ': ' + (((inc.labels || {})[t] || {}).many || ((inc.labels || {})[t] || {}).one || T('default')));
    const cp = byId(cur.pipelines); const ip = byId(inc.pipelines);
    for (const p of inc.pipelines) {
      const old = cp.get(p.id); if (!old) { add(T('Pipelines and stages'), T('New pipeline: {name} ({stages})', { name: p.name, stages: p.stages.map((s) => s.name).join(' → ') })); continue; }
      if (old.name !== p.name) add(T('Pipelines and stages'), T('Pipeline renamed: {from} → {to}', { from: old.name, to: p.name }));
      const os = byId(old.stages); const ns = byId(p.stages);
      for (const s of p.stages) { const o = os.get(s.id); if (!o) add(T('Pipelines and stages'), T('{pipeline}: new stage {stage}', { pipeline: p.name, stage: s.name })); else { if (o.name !== s.name) add(T('Pipelines and stages'), T('{pipeline}: stage renamed {from} → {to}', { pipeline: p.name, from: o.name, to: s.name })); if (o.kind !== s.kind || o.probability !== s.probability) add(T('Pipelines and stages'), T('{pipeline}: stage {stage} changes ({kind}, {p}%)', { pipeline: p.name, stage: s.name, kind: T(s.kind), p: s.probability })); } }
      for (const s of old.stages) if (!ns.has(s.id)) add(T('Pipelines and stages'), T('{pipeline}: stage {stage} removed', { pipeline: p.name, stage: s.name }));
      if (old.stages.map((s) => s.id).join() !== p.stages.map((s) => s.id).filter((id) => os.has(id)).join() && p.stages.every((s) => os.has(s.id)) && old.stages.every((s) => ns.has(s.id))) add(T('Pipelines and stages'), T('{pipeline}: stage order changes', { pipeline: p.name }));
    }
    for (const p of cur.pipelines) if (!ip.has(p.id)) add(T('Pipelines and stages'), T('Pipeline removed: {name}', { name: p.name }));
    const ci = byId((cur.catalog || {}).items); const ii = byId((inc.catalog || {}).items);
    for (const i of (inc.catalog || {}).items || []) { const o = ci.get(i.id); if (!o) add(T('Catalog'), T('New item: {name}', { name: i.name })); else if (o.name !== i.name) add(T('Catalog'), T('Item renamed: {from} → {to}', { from: o.name, to: i.name })); }
    for (const i of (cur.catalog || {}).items || []) if (!ii.has(i.id)) add(T('Catalog'), T('Item removed: {name}', { name: i.name }));
    for (const k of new Set([...Object.keys(cur.picklists || {}), ...Object.keys(inc.picklists || {})])) if (U.stableStringify((cur.picklists || {})[k] || []) !== U.stableStringify((inc.picklists || {})[k] || [])) add(T('Picklists'), k + ': ' + ((inc.picklists || {})[k] || []).join(', '));
    const colls = new Set([...Object.keys(cur.custom_fields || {}), ...Object.keys(inc.custom_fields || {})]);
    for (const c of colls) {
      const of = byId((cur.custom_fields || {})[c]); const nf = byId((inc.custom_fields || {})[c]); const lab = Lb(c).title || c;
      for (const f of nf.values()) if (!of.has(f.id)) add(T('Custom fields'), T('{type}: new field {field}', { type: lab, field: f.label })); else if (of.get(f.id).label !== f.label) add(T('Custom fields'), T('{type}: field renamed {from} → {to}', { type: lab, from: of.get(f.id).label, to: f.label }));
      for (const f of of.values()) if (!nf.has(f.id)) add(T('Custom fields'), T('{type}: field {field} removed (values kept, field hidden)', { type: lab, field: f.label }));
    }
    const ct = byId(cur.custom_types); const it = byId(inc.custom_types);
    for (const t of inc.custom_types || []) if (!ct.has(t.id)) add(T('Custom record types'), T('New record type: {name}', { name: t.label_many || t.id }));
    for (const t of cur.custom_types || []) if (!it.has(t.id)) add(T('Custom record types'), T('Record type removed: {name} (records kept, switched off)', { name: t.label_many || t.id }));
    for (const k of new Set([...Object.keys(cur.modules || {}), ...Object.keys(inc.modules || {})])) if ((cur.modules || {})[k] !== (inc.modules || {})[k]) add(T('Modules'), k + ': ' + ((inc.modules || {})[k] === false ? T('off') : T('on')));
    for (const k of new Set([...Object.keys(cur.builtin_fields || {}), ...Object.keys(inc.builtin_fields || {})])) if (U.stableStringify((cur.builtin_fields || {})[k]) !== U.stableStringify((inc.builtin_fields || {})[k])) add(T('Modules'), k + ': ' + (((inc.builtin_fields || {})[k] || {}).visible === false ? T('off') : T('on')));
    return out;
  }
  /** Apply an incoming config. Never deletes records: deals on removed stages are moved (the user picks where),
   * removed custom fields become hidden, removed record types with records stay (switched off), used catalog items stay inactive. */
  async function applyConfig(inc) {
    const cur = C(); const next = U.clone(inc);
    Object.assign(next, { id: 'config', workspace_id: cur.workspace_id, created_at: cur.created_at });
    // stages that still have deals
    const moves = [];
    for (const p of cur.pipelines) {
      const np = next.pipelines.find((x) => x.id === p.id) || next.pipelines[0];
      for (const s of p.stages) {
        if (np.id === p.id && np.stages.some((x) => x.id === s.id)) continue;
        const ds = S.list('deals').filter((d) => D.dealPipelineId(d) === p.id && (d.stage_id === s.id || d.stage === s.name)); if (!ds.length) continue;
        const target = await ui.choose(T('Move {deals} to…', { deals: lw(NC.i18n.labelN('deals', ds.length)) }), html`<p>${T('Stage "{stage}" is not in the new config. Pick the stage its {types} move to.', { stage: s.name, types: lw(Lb('deals').title) })}</p>`,
          [{ label: T('Cancel'), value: null }, ...np.stages.map((x) => ({ label: x.name, value: x.id }))]);
        if (!target) return false;
        moves.push({ ids: ds.map((d) => d.id), pipeline: np.id, stage: target });
      }
    }
    // custom fields: removed ones with values stay hidden
    next.custom_fields = Object.assign({}, next.custom_fields || {});
    for (const [coll, list] of Object.entries(cur.custom_fields || {})) {
      const nl = (next.custom_fields[coll] || []).slice();
      for (const f of list) if (!nl.some((x) => x.id === f.id) && S.has(coll) && S.list(coll).some((r) => r.custom && r.custom[f.id] != null && r.custom[f.id] !== '')) nl.push(Object.assign({}, f, { hidden: true }));
      next.custom_fields[coll] = nl;
    }
    // record types: removed ones with records stay, switched off
    next.custom_types = (next.custom_types || []).slice();
    for (const t of cur.custom_types || []) if (!next.custom_types.some((x) => x.id === t.id) && S.has(t.id) && S.count(t.id)) next.custom_types.push(Object.assign({}, t, { enabled: false }));
    // catalog: removed items that deals still use stay, inactive
    next.catalog = Object.assign({ items: [] }, next.catalog || {}); next.catalog.items = (next.catalog.items || []).slice();
    const oldItems = byId((cur.catalog || {}).items);
    for (const i of (cur.catalog || {}).items || []) if (!next.catalog.items.some((x) => x.id === i.id) && ['deals', 'trials'].some((c) => S.list(c).some((r) => r.product === i.name))) next.catalog.items.push(Object.assign({}, i, { active: false }));
    const extra = (next.custom_types || []).map((t) => t.id).filter((c) => !S.has(c)); if (extra.length) await S.addCollections(extra);
    await S.put('config', Object.assign(next, { updated_at: U.nowIso() }));
    NC.customFields.sync(); NC.config.applyLocale();
    // deals follow: stage renames (by id), moves, catalog renames (by id)
    const now = U.nowIso(); const upd = [];
    for (const d of S.list('deals')) {
      const st = d.stage_id && NC.config.allStages().find((x) => x.id === d.stage_id && x.pipeline_id === D.dealPipelineId(d));
      if (st && st.name !== d.stage && !moves.some((m) => m.ids.includes(d.id))) upd.push(Object.assign(U.clone(d), { stage: st.name, updated_at: now }));
    }
    await S.putMany('deals', upd);
    for (const m of moves) for (const id of m.ids) {
      const st = NC.config.allStages().find((x) => x.id === m.stage && x.pipeline_id === m.pipeline); const d = S.get('deals', id);
      const patch = { stage: st.name, pipeline_id: m.pipeline }; if (st.kind === 'lost' && !d.lost_reason) patch.lost_reason = T('Stage removed');
      await D.update('deals', id, patch, { skipValidation: true });
    }
    for (const coll of ['deals', 'trials']) {
      const u = [];
      for (const r of S.list(coll)) { const o = [...oldItems.values()].find((i) => i.name === r.product); const n = o && next.catalog.items.find((i) => i.id === o.id); if (n && n.name !== r.product) u.push(Object.assign(U.clone(r), { product: n.name, updated_at: now })); }
      await S.putMany(coll, u);
    }
    await NC.workspace.syncRegistry();
    return true;
  }
  async function importConfigText(text) {
    let inc; try { inc = parseConfig(text); } catch (e) { ui.toast(e.message, { error: true }); return; }
    const diff = diffConfig(C(), inc);
    if (!diff.length) { ui.toast(T('This config is the same as the current one.')); return; }
    const groups = [...new Set(diff.map((d) => d.group))];
    const body = html`<p>${T('These settings will change. Records are never deleted.')}</p>${groups.map((g) => html`<h3>${g}</h3><ul class="diff">${diff.filter((d) => d.group === g).map((d) => html`<li>${d.text}</li>`)}</ul>`)}`;
    const ok = await ui.choose(T('Import config — preview'), body, [{ label: T('Cancel'), value: false }, { label: T('Apply'), value: true, cls: 'primary' }]);
    if (!ok) return;
    if (await applyConfig(inc)) { ui.toast(T('Config applied')); ui.render(); }
  }
  function settingsSection() {
    return html`<section class="card section" id="settings-config"><h2>${T('Workspace settings file')}</h2>
      <p class="muted">${T('Export this workspace\'s setup (names, logo, stages, picklists, catalog, custom fields, record types, modules) without any records, to reuse it in another workspace or browser. Importing shows the changes first and never deletes records.')}</p>
      <div class="actions left"><button type="button" class="btn" data-config-export>⬇️ ${T('Export config')}</button><label class="btn file-btn">📂 ${T('Import config…')}<input type="file" accept=".json,application/json" data-config-file hidden></label></div></section>`;
  }
  document.addEventListener('click', (e) => { if (e.target.closest('[data-config-export]')) { exportConfig(); ui.toast(T('Config downloaded')); } });
  document.addEventListener('change', async (e) => { const f = e.target.closest('[data-config-file]'); if (!f || !f.files[0]) return; const text = await U.readFileText(f.files[0]); f.value = ''; importConfigText(text); });

  NC.wsUI = { menu, exportConfig, parseConfig, diffConfig, applyConfig, importConfigText, settingsSection };
})(globalThis.NC = globalThis.NC || {});
