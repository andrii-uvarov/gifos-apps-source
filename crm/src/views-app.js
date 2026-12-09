/* CRM — app shell: dashboard fallback, data (backup/restore), settings, global search, boot.
 * Settings edit the workspace config (stages, owners, picklists, catalog); runtime state stays in the settings record. */
(function (NC) {
  'use strict';
  const U = NC.util; const S = NC.storage; const D = NC.db; const ui = NC.ui; const B = NC.backup; const { html, raw } = U;
  const V = ui.views;
  const T = (k, p) => NC.t(k, p); const Lb = (c) => NC.i18n.label(c); const lw = (s) => NC.i18n.lower(s);
  const C = () => NC.config.get();

  // ---------- Backup status helpers ----------
  function backupDue() {
    const s = D.settings(); const days = Number(s.backup_reminder_days) || 7;
    const hasData = D.DATA_COLLECTIONS.some((c) => c !== 'products' && S.count(c) > 0);
    if (!hasData) return null;
    if (!s.last_backup_at) return { never: true, days: null };
    const age = Math.floor((Date.now() - new Date(s.last_backup_at).getTime()) / 86400000);
    return age >= days ? { never: false, days: age } : null;
  }
  ui.backupBanner = function () {
    const due = backupDue(); if (!due) return '';
    return html`<div class="banner warn" role="status"><span>💾 ${due.never ? T(S.onGifOS ? 'You have never backed up. Your data is saved on this device, inside this app\'s GIF.' : 'You have never backed up. Your data lives only in this browser.') : T('Last backup: {n} days ago.', { n: due.days })}</span>
      <button type="button" class="btn small primary" data-backup-now>${T('Export now')}</button></div>`;
  };
  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-backup-now]')) { const r = await B.downloadBackup(); ui.toast(T('Backup downloaded ({n} records)', { n: Object.values(r.counts).reduce((a, b) => a + b, 0) })); ui.render({ keepScroll: true }); }
  });

  // ---------- Storage estimate ----------
  let storageInfo = null;
  async function refreshStorage() {
    try {
      if (globalThis.gifos && typeof gifos.storage === 'function') {
        const e = await gifos.storage();
        storageInfo = { usage: e.usage || 0, quota: e.quota || 0 };
        return;
      }
      if (navigator.storage && navigator.storage.estimate) { const e = await navigator.storage.estimate(); storageInfo = { usage: e.usage || 0, quota: e.quota || 0 }; }
    } catch (err) { storageInfo = null; }
  }
  ui.storageWarning = function () {
    if (!storageInfo || !storageInfo.quota) return '';
    const pct = storageInfo.usage / storageInfo.quota;
    return pct > 0.8 ? html`<div class="banner danger" role="alert">⚠️ ${T('Browser storage is {pct}% full. Export a backup and consider deleting old notes.', { pct: Math.round(pct * 100) })}</div>` : '';
  };
  function storageLine() {
    if (!storageInfo || !storageInfo.quota) return T('Storage usage is not reported by this browser.');
    const mb = (b) => (b / 1048576).toFixed(1) + ' MB';
    return T('Using {used} of {quota} available ({pct}%).', { used: mb(storageInfo.usage), quota: mb(storageInfo.quota), pct: (100 * storageInfo.usage / storageInfo.quota).toFixed(1) });
  }
  const shownColls = () => D.DATA_COLLECTIONS.filter((k) => (k !== 'trials' || NC.config.moduleOn('trials') || S.count('trials')) && (k !== 'products' || NC.config.catalogItems(true).length || S.count('products')));
  const collName = (k) => (k === 'products' ? NC.config.get().catalog.label || T('Products') : Lb(k).title);

  // ---------- Dashboard fallback (the full dashboard lives in views-work.js) ----------
  if (!V.dashboard) V.dashboard = {
    render() {
      const notes = S.list('notes').sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 15);
      return html`${ui.backupBanner()}${ui.storageWarning()}<div class="page-head"><h1>${T('Dashboard')}</h1></div>
        <section class="card section"><div class="section-head"><h2>${T('Recent activity')}</h2></div>${ui.timeline(notes, { showAccount: true })}</section>`;
    },
  };

  // ---------- Data: backup / restore ----------
  async function handleRestoreText(text) {
    let data;
    try { data = B.parseBackup(text); } catch (e) { ui.toast(e.message, { error: true }); return; }
    const c = B.counts(data.collections);
    const summary = html`<p>${T('Backup from {date} (schema {v}):', { date: U.fmtDateTime(data.exported_at), v: data.schema_version })}</p>
      <ul>${shownColls().map((k) => html`<li>${collName(k)}: ${U.num(c[k])}</li>`)}</ul>
      <p><b>${T('Replace all data')}</b> ${T('wipes this workspace and loads the backup exactly.')}<br><b>${T('Merge')}</b> ${T('keeps both; when the same record exists in both, the newer one wins.')}</p>`;
    const mode = await ui.choose(T('Restore backup'), summary, [{ label: T('Cancel'), value: null }, { label: T('Merge (newer wins)'), value: 'merge' }, { label: T('Replace all data'), value: 'replace', cls: 'danger' }]);
    if (!mode) return;
    if (mode === 'replace' && !(await ui.confirm(T('Replace all data?'), T('Everything currently in this workspace will be replaced by the backup. Continue?'), T('Replace'), 'danger'))) return;
    const r = await B.restore(data, mode);
    const fp = B.fingerprint(B.currentCollections());
    ui.toast(T('Restored: {a} added, {u} updated', { a: r.created, u: r.updated }) + (mode === 'replace' ? ' · ' + T('fingerprint') + ' ' + fp : ''));
    ui.state.lastRestore = { mode, fingerprint: fp, backupFingerprint: B.fingerprint(data.collections), at: U.nowIso() };
    ui.render();
  }
  ui.handleRestoreText = handleRestoreText;

  V.data = {
    render() {
      const s = D.settings(); const lr = ui.state.lastRestore;
      const counts = B.counts(B.currentCollections());
      const app = C().app_name || 'CRM';
      return html`${ui.storageWarning()}<div class="page-head"><h1>${T('Import / Export')}</h1></div>
        <section class="card section"><h2>${T('Full backup')}</h2>
          <p>${T(S.onGifOS ? 'Your data is saved on this device, inside this app\'s GIF. Download a backup regularly and keep it somewhere safe (it contains your customer data).' : 'Your data lives only in this browser on this device. Download a backup regularly and keep it somewhere safe (it contains your customer data).')}</p>
          <p class="muted">${T('Last backup:')} ${s.last_backup_at ? U.fmtDateTime(s.last_backup_at) + ' (' + U.relDays(s.last_backup_at) + ')' : T('never')} · ${storageLine()}</p>
          <div class="actions left"><button type="button" class="btn primary" data-backup-now>⬇️ ${T('Download full backup (JSON)')}</button>
            <button type="button" class="btn" data-snapshot>⬇️ ${T('Download app + data in one file')}</button></div>
          <p class="muted small">${T('"App + data" saves a copy of {app} with your data inside. Opening it in another browser (e.g. on your phone) offers to load that data. It is a data file: handle it like a backup, never share it.', { app })}</p>
          <p class="muted small">${T('Current data:')} ${shownColls().map((k) => collName(k) + ' ' + U.num(counts[k])).join(' · ')} · ${T('fingerprint')} <code>${B.fingerprint(B.currentCollections())}</code></p></section>
        <section class="card section"><h2>${T('Restore from backup')}</h2>
          <p>${T('Choose a backup file ({name}). You will be asked whether to replace everything or merge.', { name: B.fileSlug() + '-backup-….json' })}</p>
          <div class="actions left"><label class="btn file-btn">📂 ${T('Choose backup file…')}<input type="file" accept=".json,application/json" data-restore-file hidden></label>
            <button type="button" class="btn" data-restore-paste>${T('Paste backup JSON…')}</button></div>
          ${lr ? html`<p class="muted small">${T('Last restore ({mode}) at {date}:', { mode: T(lr.mode === 'replace' ? 'replace' : 'merge'), date: U.fmtDateTime(lr.at) })} ${T('data fingerprint')} <code>${lr.fingerprint}</code>, ${T('backup fingerprint')} <code>${lr.backupFingerprint}</code> ${lr.mode === 'replace' ? (lr.fingerprint === lr.backupFingerprint ? html`<span class="badge won">${T('identical ✓')}</span>` : html`<span class="badge lost">${T('differs')}</span>`) : ''}</p>` : ''}</section>
        ${NC.importUI ? NC.importUI.sections() : ''}`;
    },
  };
  document.addEventListener('change', (e) => { const p = e.target.closest('[data-settings-pipe]'); if (p) { ui.state.settingsPipe = p.value; ui.render({ keepScroll: true }); } });
  document.addEventListener('change', async (e) => {
    const f = e.target.closest('[data-restore-file]'); if (!f || !f.files[0]) return;
    const text = await U.readFileText(f.files[0]); f.value = ''; handleRestoreText(text);
  });
  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-restore-paste]')) { const t = await ui.prompt(T('Paste backup JSON'), T('Backup JSON'), { multiline: true, ok: T('Continue') }); if (t) handleRestoreText(t); }
    if (e.target.closest('[data-snapshot]')) { try { await B.downloadSnapshot(); ui.toast(T('App + data file downloaded')); ui.render({ keepScroll: true }); } catch (err) { ui.toast(err.message, { error: true }); } }
  });

  // ---------- Settings ----------
  const PICKLISTS = () => {
    const out = { account_types: T('{type} types', { type: Lb('accounts').one }), account_statuses: T('{type} statuses', { type: Lb('accounts').one }), contact_roles: T('{type} roles', { type: Lb('contacts').one }),
      deal_sources: T('{type} sources', { type: Lb('deals').one }), task_types: T('{type} types', { type: Lb('tasks').one }) };
    if (NC.config.moduleOn('trials')) out.trial_statuses = T('{type} statuses', { type: Lb('trials').one });
    if (NC.config.fieldVisible('accounts', 'crops')) out.crops = T('Crops');
    return out;
  };
  const KINDS = () => [['open', T('open')], ['won', T('won')], ['lost', T('lost')]];
  function stageRow(st, i, inUse) {
    return html`<div class="stage-row" data-i="${i}"><input name="name" value="${st.name}" aria-label="${T('Stage name')}" required data-orig="${st.orig != null ? st.orig : st.name}" data-id="${st.id || ''}">
      <input name="prob" type="number" min="0" max="100" value="${st.probability}" aria-label="${T('Probability')}" required><select name="kind" aria-label="${T('Kind')}">${KINDS().map(([k, l]) => html`<option value="${k}" ${k === st.kind ? 'selected' : ''}>${l}</option>`)}</select>
      <button type="button" class="btn small ghost" data-stage-up="${i}" aria-label="${T('Move up')}">↑</button><button type="button" class="btn small ghost" data-stage-del="${i}" aria-label="${T('Remove')}" ${inUse ? raw('disabled title="' + U.esc(T('In use')) + '"') : ''}>✕</button></div>`;
  }
  function catalogRow(p, i) {
    return html`<div class="catalog-row" data-i="${i}"><input name="name" value="${p.name}" aria-label="${T('Name')}" required data-orig="${p.orig != null ? p.orig : p.name}" data-id="${p.id || ''}">
      <input name="desc" value="${p.description || ''}" aria-label="${T('Description')}" placeholder="${T('Description')}">
      <label class="check"><input type="checkbox" name="active" ${p.active !== false ? 'checked' : ''}> ${T('Active')}</label></div>`;
  }
  V.settings = {
    render() {
      const s = D.settings(); const cfg = C();
      const pipes = NC.config.pipelines(); const pipe = NC.config.pipeline(ui.state.settingsPipe);
      const items = NC.config.catalogItems(true);
      const PL = PICKLISTS();
      return html`<div class="page-head"><h1>${T('Settings')}</h1></div>
        ${NC.setupUI ? NC.setupUI.settingsSections() : ''}
        <form class="card section form" id="settings-general"><h2>${T('General')}</h2><div class="grid2">
          <div class="field"><label for="s_owner">${T('Default owner name')}</label><input id="s_owner" name="default_owner" value="${cfg.default_owner}" required></div>
          <div class="field"><label for="s_owners">${T('Owners (one per line)')}</label><textarea id="s_owners" name="owners" rows="3">${(cfg.owners || []).join('\n')}</textarea></div>
          <div class="field"><label for="s_rem">${T('Backup reminder (days)')}</label><input id="s_rem" name="backup_reminder_days" type="number" min="1" max="365" value="${s.backup_reminder_days}" required></div></div>
          <div class="actions left"><button class="btn primary">${T('Save')}</button></div></form>
        <form class="card section form" id="settings-stages" data-pipe="${pipe.id}"><h2>${T('Pipelines and stages')}</h2><p class="muted">${T('Order, names and default probabilities. Exactly one Won and one Lost stage per pipeline (call them what you like). Renaming a stage keeps its deals; removing a stage with deals asks where to move them.')}</p>
          <div class="toolbar">${pipes.length > 1 ? html`<label class="filter"><select data-settings-pipe aria-label="${T('Pipeline')}">${pipes.map((p) => html`<option value="${p.id}" ${p.id === pipe.id ? 'selected' : ''}>${p.name}</option>`)}</select></label>` : ''}
            <label class="filter">${T('Pipeline name')} <input name="pipe_name" value="${pipe.name}" required></label>
            <button type="button" class="btn small" data-pipe-add>${T('+ Add pipeline')}</button>${pipes.length > 1 ? html`<button type="button" class="btn small danger-outline" data-pipe-del="${pipe.id}">${T('Delete pipeline')}</button>` : ''}</div>
          <div class="stage-edit">${pipe.stages.map((st, i) => stageRow(st, i, false))}</div>
          <div class="actions left"><button type="button" class="btn" data-stage-add>${T('+ Add stage')}</button><button class="btn primary">${T('Save stages')}</button></div></form>
        <form class="card section form" id="settings-picklists"><h2>${T('Picklists')}</h2><p class="muted">${T('One value per line.')}</p><div class="grid2">
          ${Object.keys(PL).map((k) => html`<div class="field"><label for="pl_${k}">${PL[k]}</label><textarea id="pl_${k}" name="${k}" rows="5">${((cfg.picklists || {})[k] || []).join('\n')}</textarea></div>`)}</div>
          <div class="actions left"><button class="btn primary">${T('Save picklists')}</button></div></form>
        <form class="card section form" id="settings-catalog"><h2>${cfg.catalog.label ? T('{label} catalog', { label: cfg.catalog.label }) : T('Catalog')}</h2>
          <p class="muted">${items.length ? T('Renaming an item updates existing records. Inactive items stay on old records but are not offered for new ones.') : T('No catalog items. Add one to show a product field on deals.')}</p>
          <div class="catalog-edit">${items.map((p, i) => catalogRow(p, i))}</div>
          <div class="actions left"><button type="button" class="btn" data-catalog-add>${T('+ Add item')}</button><button class="btn primary">${T('Save catalog')}</button></div></form>
        ${NC.customFields ? NC.customFields.settingsSections() : ''}
        ${NC.wsUI ? NC.wsUI.settingsSection() : ''}
        ${NC.ics && NC.config.moduleOn('calendar_ics') ? html`<section class="card section"><h2>${T('Calendar')}</h2><p>${T('Download every open task as one calendar file. Re-importing updates events instead of duplicating them.')}</p><button type="button" class="btn" data-ics-all>📅 ${T('Export all open tasks (.ics)')}</button></section>` : ''}
        <section class="card section danger-zone"><h2>${T('Delete all data')}</h2><p>${T('Removes every record and import from this workspace. The workspace settings (names, stages, picklists, catalog) are kept.')}</p>
          <button type="button" class="btn danger" data-wipe>${T('Delete all data…')}</button></section>
        <p class="muted small">${cfg.app_name || 'CRM'} · ${T('schema v{v}', { v: D.SCHEMA_VERSION })} · ${T('storage: {kind}', { kind: S.backendKind === 'indexeddb' ? 'IndexedDB' : S.backendKind === 'gifos.db' ? 'GifOS' : S.backendKind })}${S.backendKind === 'memory' ? ' ' + T('(data will NOT survive a reload — this browser blocks local storage)') : ''}</p>`;
    },
  };
  function readStageRows() {
    return Array.from(document.querySelectorAll('#settings-stages .stage-row')).map((r) => { const n = r.querySelector('[name=name]'); return { id: n.dataset.id, name: n.value.trim(), orig: n.dataset.orig, probability: Number(r.querySelector('[name=prob]').value), kind: r.querySelector('[name=kind]').value }; });
  }
  function readCatalogRows() {
    return Array.from(document.querySelectorAll('#settings-catalog .catalog-row')).map((r) => { const n = r.querySelector('[name=name]'); return { id: n.dataset.id, name: n.value.trim(), orig: n.dataset.orig, description: r.querySelector('[name=desc]').value.trim(), active: r.querySelector('[name=active]').checked }; });
  }
  const lines = (v) => [...new Set(String(v || '').split('\n').map((x) => x.trim()).filter(Boolean))];
  document.addEventListener('submit', async (e) => {
    const f = e.target;
    if (f.id === 'settings-general') {
      e.preventDefault();
      const owner = f.default_owner.value.trim() || C().default_owner || 'Me';
      const owners = lines(f.owners.value); if (!owners.includes(owner)) owners.unshift(owner);
      await NC.config.save({ default_owner: owner, owners });
      await D.saveSettings({ backup_reminder_days: Math.max(1, Number(f.backup_reminder_days.value) || 7) });
      ui.toast(T('Settings saved'));
    } else if (f.id === 'settings-stages') {
      e.preventDefault();
      const rows = readStageRows();
      const names = rows.map((r) => r.name);
      const pipeName = f.pipe_name.value.trim();
      const err = !pipeName ? T('The pipeline needs a name.') : !rows.every((r) => r.name) ? T('Every stage needs a name.') : new Set(names).size !== names.length ? T('Stage names must be unique.')
        : rows.filter((r) => r.kind === 'won').length !== 1 || rows.filter((r) => r.kind === 'lost').length !== 1 ? T('Exactly one Won stage and one Lost stage are required.')
        : !rows.some((r) => r.kind === 'open') ? T('At least one open stage is required.') : rows.some((r) => !(r.probability >= 0 && r.probability <= 100)) ? T('Probabilities must be 0–100.') : '';
      if (err) return ui.toast(err, { error: true });
      const cfg = C(); const pipe = NC.config.pipeline(f.dataset.pipe);
      const dealsIn = (name) => S.list('deals').filter((d) => d.stage === name && D.dealPipelineId(d) === pipe.id);
      // Removed stages that still have deals: ask where to move them (never leave a deal on a missing stage).
      const keptIds = new Set(rows.map((r) => r.id).filter(Boolean));
      const moves = [];
      for (const old of pipe.stages.filter((x) => !keptIds.has(x.id))) {
        const ds = dealsIn(old.name); if (!ds.length) continue;
        const target = await ui.choose(T('Move {deals} to…', { deals: lw(NC.i18n.labelN('deals', ds.length)) }),
          html`<p>${T('Stage "{stage}" is being removed. Pick the stage its {types} move to.', { stage: old.name, types: lw(Lb('deals').title) })}</p>`,
          [{ label: T('Cancel'), value: null }, ...rows.map((r) => ({ label: r.name, value: r.name }))]);
        if (!target) return;
        moves.push({ deals: ds, to: target });
      }
      // Kind changes (e.g. open → won) on stages with deals: say how many deals are affected.
      const kindChanges = [];
      for (const r of rows) {
        const old = pipe.stages.find((x) => x.id === r.id); if (!old || old.kind === r.kind) continue;
        const ds = dealsIn(old.name); if (!ds.length) continue;
        kindChanges.push({ ids: ds.map((d) => d.id), from: old.kind, to: r.kind, name: r.name });
      }
      if (kindChanges.length && !(await ui.confirm(T('Change stage kind?'), html`${kindChanges.map((k) => html`<p>${T('{stage}: {from} → {to} affects {deals}.', { stage: k.name, from: T(k.from), to: T(k.to), deals: lw(NC.i18n.labelN('deals', k.ids.length)) })}</p>`)}`, T('Apply')))) return;
      const used = new Set(NC.config.allStages().map((x) => x.id));
      const stages = rows.map((r) => {
        let id = r.id;
        if (!id) { id = 'st_' + U.newId('s').slice(2); while (used.has(id)) id += 'x'; used.add(id); }
        return { id, name: r.name, probability: r.probability, kind: r.kind };
      });
      const pipelines = cfg.pipelines.map((p) => (p.id === pipe.id ? Object.assign({}, p, { name: pipeName, stages }) : p));
      await NC.config.save({ pipelines });
      // Renames: ids stay, deals just get the new name.
      const renames = rows.filter((r) => r.id && r.orig && r.orig !== r.name);
      if (renames.length) {
        const upd = [];
        for (const d of S.list('deals')) { const rn = renames.find((r) => r.orig === d.stage && D.dealPipelineId(d) === pipe.id); if (rn) upd.push(Object.assign(U.clone(d), { stage: rn.name, updated_at: U.nowIso() })); }
        await S.putMany('deals', upd);
      }
      for (const m of moves) {
        for (const d of m.deals) {
          const patch = { stage: m.to, pipeline_id: pipe.id };
          if (D.stageKind(m.to, pipe.id) === 'lost' && !d.lost_reason) patch.lost_reason = T('Stage removed');
          await D.update('deals', d.id, patch, { skipValidation: true });
        }
      }
      for (const k of kindChanges) {
        const now = U.nowIso();
        for (const id of k.ids) {
          const d = S.get('deals', id); if (!d) continue;
          await S.put('deals', Object.assign(U.clone(d), { closed_at: k.to === 'open' ? null : (d.closed_at || now), updated_at: now }));
          await D.addNote({ kind: 'Stage change', body: T('Stage "{stage}" changed from {from} to {to}', { stage: d.stage, from: T(k.from), to: T(k.to) }), deal_id: d.id, account_id: d.account_id, to_stage: d.stage });
        }
      }
      ui.toast(T('Stages saved')); ui.render({ keepScroll: true });
    } else if (f.id === 'settings-picklists') {
      e.preventDefault();
      const pl = Object.assign({}, C().picklists);
      for (const k of Object.keys(PICKLISTS())) { const vals = lines(f[k].value); if (vals.length || k === 'crops') pl[k] = vals; }
      await NC.config.save({ picklists: pl }); ui.toast(T('Picklists saved'));
    } else if (f.id === 'settings-catalog') {
      e.preventDefault();
      const rows = readCatalogRows();
      const names = rows.map((r) => r.name);
      if (!rows.every((r) => r.name)) return ui.toast(T('Every item needs a name.'), { error: true });
      if (new Set(names.map(U.norm)).size !== names.length) return ui.toast(T('Item names must be unique.'), { error: true });
      if (names.some((n) => U.norm(n) === 'both')) return ui.toast(T('"Both" is reserved.'), { error: true });
      const items = rows.map((r) => ({ id: r.id || 'prod_' + U.newId('p').slice(2), name: r.name, description: r.description, active: r.active }));
      await NC.config.save({ catalog: Object.assign({}, C().catalog, { items }) });
      // Keep the products collection in step (older backups and reports read it).
      if (S.count('products') || C().template === 'agriculture-nano') {
        const now = U.nowIso(); const keep = new Set(items.map((i) => i.id));
        await S.putMany('products', items.map((i) => Object.assign(U.clone(S.get('products', i.id) || D.withDefaults('products', { id: i.id })), { name: i.name, description: i.description, active: i.active, updated_at: now })));
        await S.deleteMany('products', S.list('products').filter((p) => !keep.has(p.id)).map((p) => p.id));
      }
      const renames = rows.filter((r) => r.orig && r.orig !== r.name);
      for (const coll of ['deals', 'trials']) {
        const upd = [];
        for (const r of S.list(coll)) { const rn = renames.find((x) => x.orig === r.product); if (rn) upd.push(Object.assign(U.clone(r), { product: rn.name, updated_at: U.nowIso() })); }
        await S.putMany(coll, upd);
      }
      ui.toast(T('Catalog saved')); ui.render({ keepScroll: true });
    }
  });
  document.addEventListener('click', async (e) => {
    const up = e.target.closest('[data-stage-up]'); const del = e.target.closest('[data-stage-del]'); const add = e.target.closest('[data-stage-add]');
    if (up || del || add) {
      const rows = readStageRows();
      if (up) { const i = +up.dataset.stageUp; if (i > 0) [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]]; }
      if (del) rows.splice(+del.dataset.stageDel, 1);
      if (add) { const firstClosed = rows.findIndex((r) => r.kind !== 'open'); rows.splice(firstClosed < 0 ? rows.length : firstClosed, 0, { id: '', name: T('New stage'), probability: 50, kind: 'open', orig: '' }); }
      document.querySelector('#settings-stages .stage-edit').innerHTML = rows.map((st, i) => stageRow(st, i, false).s).join('');
      ui.toast(T('Click "Save stages" to apply'));
    }
    if (e.target.closest('[data-pipe-add]')) {
      const name = await ui.prompt(T('New pipeline'), T('Pipeline name'), { ok: T('Add') }); if (!name || !name.trim()) return;
      const cfg = C(); const src = NC.config.pipeline(ui.state.settingsPipe);
      const used = new Set(NC.config.allStages().map((x) => x.id));
      const nid = (p) => { let id = p + U.newId('x').slice(2); while (used.has(id)) id += 'x'; used.add(id); return id; };
      const np = { id: nid('pipe_'), name: name.trim(), stages: src.stages.map((x) => ({ id: nid('st_'), name: x.name, probability: x.probability, kind: x.kind })) };
      await NC.config.save({ pipelines: [...cfg.pipelines, np] }); ui.state.settingsPipe = np.id;
      ui.toast(T('Pipeline added')); ui.render({ keepScroll: true });
    }
    const pd = e.target.closest('[data-pipe-del]');
    if (pd) {
      const p = NC.config.pipeline(pd.dataset.pipeDel); const n = S.list('deals').filter((d) => D.dealPipelineId(d) === p.id).length;
      if (n) return ui.toast(T('"{name}" still has {deals}. Move them to another pipeline first.', { name: p.name, deals: lw(NC.i18n.labelN('deals', n)) }), { error: true });
      if (!(await ui.confirm(T('Delete pipeline?'), T('Delete "{name}" and its stages?', { name: p.name }), T('Delete'), 'danger'))) return;
      await NC.config.save({ pipelines: C().pipelines.filter((x) => x.id !== p.id) }); ui.state.settingsPipe = null;
      ui.toast(T('Pipeline deleted')); ui.render({ keepScroll: true });
    }
    if (e.target.closest('[data-catalog-add]')) {
      const box = document.querySelector('#settings-catalog .catalog-edit');
      const rows = readCatalogRows(); rows.push({ id: '', name: '', description: '', active: true, orig: '' });
      box.innerHTML = rows.map((p, i) => catalogRow(p, i).s).join('');
      const last = box.querySelector('.catalog-row:last-child [name=name]'); if (last) last.focus();
    }
    if (e.target.closest('[data-wipe]')) {
      const c = await ui.choose(T('Delete all data'), html`<p>${T('This permanently deletes all records in this workspace.')}</p><p><b>${T('Download a backup first?')}</b></p>`, [
        { label: T('Cancel'), value: null }, { label: T('Download backup first'), value: 'backup', cls: 'primary' }, { label: T('Continue without backup'), value: 'go', cls: 'danger' }]);
      if (!c) return;
      if (c === 'backup') await B.downloadBackup();
      const word = T('DELETE');
      const typed = await ui.prompt(T('Are you absolutely sure?'), T('Type {word} to confirm', { word }), { ok: T('Delete everything') });
      if (typed !== word && typed !== 'DELETE') { ui.toast(T('Nothing was deleted')); return; }
      for (const col of S.collections()) if (col !== 'config') await S.clear(col);
      await D.ensureSeed(C().template); ui.state.lists = {};
      ui.toast(T('All data deleted')); ui.go('#/dashboard');
    }
  });

  // ---------- Global quick search ----------
  function quickSearch(q) {
    const nq = U.norm(q); if (nq.length < 1) return [];
    const out = [];
    const idx = NC.search.accountIndex();
    for (const a of S.list('accounts')) { if (U.norm(a.name).includes(nq) || idx.get(a.id).includes(nq)) { out.push({ k: Lb('accounts').one, href: '#/account/' + a.id, name: a.name, sub: [a.city, a.country].filter(Boolean).join(', ') }); if (out.length >= 8) break; } }
    let n = 0;
    for (const c of S.list('contacts')) { if (U.norm(U.fullName(c) + ' ' + (c.email || '')).includes(nq)) { out.push({ k: Lb('contacts').one, href: '#/contact/' + c.id, name: U.fullName(c), sub: D.nameOf('accounts', c.account_id) }); if (++n >= 6) break; } }
    n = 0;
    for (const d of S.list('deals')) { if (U.norm(d.name).includes(nq)) { out.push({ k: Lb('deals').one, href: '#/deal/' + d.id, name: d.name, sub: d.stage + ' · ' + U.money(d.amount_usd) }); if (++n >= 6) break; } }
    for (const ct of (C().custom_types || []).filter((x) => x.enabled !== false && S.has(x.id))) {
      n = 0;
      for (const r of S.list(ct.id)) { if (U.norm(r.name || '').includes(nq)) { out.push({ k: ct.label_one || ct.id, href: '#/ct/' + ct.id + '/' + r.id, name: r.name, sub: r.account_id ? D.nameOf('accounts', r.account_id) : '' }); if (++n >= 4) break; } }
    }
    return out;
  }
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'gsearch') return;
    const res = quickSearch(e.target.value); const box = document.getElementById('gsearch-results');
    box.innerHTML = e.target.value.trim() ? (res.length ? res.map((r) => html`<a class="gs-item" href="${r.href}"><span class="badge type">${r.k}</span> <b>${r.name}</b> <small>${r.sub}</small></a>`.s).join('') : html`<div class="muted pad">${T('No matches')}</div>`.s) : '';
    box.hidden = !e.target.value.trim();
  });
  document.addEventListener('click', (e) => {
    const box = document.getElementById('gsearch-results');
    if (e.target.closest('.gs-item')) { box.hidden = true; document.getElementById('gsearch').value = ''; document.body.classList.remove('search-open'); }
    else if (box && !e.target.closest('.gsearch')) box.hidden = true;
    if (e.target.closest('[data-toggle-search]')) { document.body.classList.toggle('search-open'); if (document.body.classList.contains('search-open')) document.getElementById('gsearch').focus(); }
    if (e.target.closest('[data-toggle-menu]')) document.body.classList.toggle('menu-open');
    else if (e.target.closest('.nav a')) document.body.classList.remove('menu-open');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.target.closest('input,textarea,select,[contenteditable]')) { e.preventDefault(); document.getElementById('gsearch').focus(); }
    if (e.key === 'Enter' && e.target.id === 'gsearch') { const first = document.querySelector('#gsearch-results .gs-item'); if (first) { e.preventDefault(); first.click(); location.hash = first.getAttribute('href'); } }
  });

  /** Static shell text (skip link, menu buttons) follows the workspace language. */
  function translateShell() {
    const set = (sel, attr, key) => { const el = document.querySelector(sel); if (el) { if (attr) el.setAttribute(attr, T(key)); else el.textContent = T(key); } };
    set('.skip', null, 'Skip to content'); set('.menu-btn', 'aria-label', 'Menu'); set('.search-btn', 'aria-label', 'Search');
    set('nav.nav', 'aria-label', 'Main'); set('nav.bottombar', 'aria-label', 'Quick');
    document.documentElement.lang = (C().language || 'en');
  }

  // ---------- Boot ----------
  async function boot() {
    B.capturePristine();
    if (/[?&]memory=1/.test(location.search)) S.setMemory(true);
    const r = await NC.workspace.resolve({ allowFirstRun: true });
    if (r.firstRun) {
      // Nothing here yet: a copy with embedded data restores into a workspace of its own template; "?setup=<template>"
      // (used by the automated tests) skips the questions; otherwise the first-run wizard asks.
      const emb = B.embeddedData(); const embCfg = emb && emb.collections && emb.collections.config && emb.collections.config[0];
      const q = (location.search.match(/[?&]setup=([a-z-]+)/) || [])[1];
      if (embCfg) await NC.workspace.create(NC.config.TEMPLATES[embCfg.template] ? embCfg.template : 'blank', { language: embCfg.language || 'en' });
      else if (emb) await NC.workspace.create('agriculture-nano');
      else if (q && NC.config.TEMPLATES[q]) await NC.workspace.create(q);
      else { const w = await NC.setupUI.runWizard(); await NC.workspace.create(w.template, w.patch); }
    } else await NC.workspace.open(r.workspace);
    translateShell(); NC.nav.render();
    S.subscribe('config', () => { if (NC.customFields) NC.customFields.sync(); NC.config.applyLocale(); translateShell(); NC.nav.render(); NC.workspace.syncRegistry(); });
    S.subscribe('*', () => ui.queueRender());
    window.addEventListener('hashchange', () => ui.render());
    // Day rollover: re-render when the local date changes (Today/Overdue lists stay correct around midnight).
    let day = U.localDate();
    setInterval(() => { if (U.localDate() !== day) { day = U.localDate(); ui.render({ keepScroll: true }); } }, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && U.localDate() !== day) { day = U.localDate(); ui.render({ keepScroll: true }); } });
    await refreshStorage();
    if (!S.onGifOS && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    try {
      if (globalThis.gifos && typeof gifos.onBack === 'function') {
        gifos.onBack(() => {
          if (document.querySelector('.modal-wrap')) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return; }
          if (document.body.classList.contains('menu-open') || document.body.classList.contains('search-open')) { document.body.classList.remove('menu-open', 'search-open'); return; }
          if (location.hash && location.hash !== '#/dashboard') location.hash = '#/dashboard';
        });
      }
    } catch (e) { /* Back stays with the OS when the call is refused */ }
    const ld = document.getElementById('loading'); if (ld) ld.remove();
    ui.render();
    // App+data snapshot: offer to load embedded data.
    const emb = B.embeddedData();
    if (emb) {
      const same = B.fingerprint(emb.collections) === B.fingerprint(B.currentCollections());
      if (!same) {
        const c = B.counts(emb.collections);
        const mode = await ui.choose(T('This file contains data'), html`<p>${T('This copy of the app has data inside, saved {date} ({a} {accounts}, {d} {deals}, {n} {notes}).', { date: U.fmtDateTime(emb.exported_at), a: c.accounts, accounts: lw(Lb('accounts').title), d: c.deals, deals: lw(Lb('deals').title), n: c.notes, notes: lw(Lb('notes').title) })}</p><p>${T('Load it into this browser?')}</p>`,
          [{ label: T('Not now'), value: null }, { label: T('Merge (newer wins)'), value: 'merge' }, { label: T('Replace all data'), value: 'replace', cls: 'danger' }]);
        if (mode) { await B.restore(emb, mode); ui.toast(T('Data loaded')); ui.render(); }
      }
    }
  }
  NC.boot = boot;
  ui.refreshStorage = refreshStorage; ui.translateShell = translateShell;
})(globalThis.NC = globalThis.NC || {});
