/* CRM — import wizard UI (map columns → map values → dry run → import → summary), CSV export, import history. */
(function (NC) {
  'use strict';
  const U = NC.util; const S = NC.storage; const D = NC.db; const ui = NC.ui; const I = NC.importer; const { html, raw } = U;
  const V = ui.views;
  const T = (k, p) => NC.t(k, p); const lw = (s) => NC.i18n.lower(s);
  const ENT_LABEL = new Proxy({}, { get: (o, k) => NC.i18n.label(k).title });
  const app = () => NC.config.get().app_name || 'CRM';
  const slug = () => NC.backup.fileSlug();
  const W = () => ui.state.wizard;

  NC.importUI = {
    sections() {
      const imports = S.list('imports').sort((a, b) => String(b.at).localeCompare(String(a.at)));
      return html`<section class="card section"><h2>${T('Import from Zoho CRM (CSV)')}</h2>
        <p>${T('In Zoho CRM: Setup → Data Administration → Export, pick a module, choose All fields, CSV, and download the ZIP. Unzip it, then import here in this order so links work:')}</p>
        <div class="actions left">${I.ENTITY_ORDER.filter((e) => e !== 'trials' || NC.config.moduleOn('trials')).map((e, i) => html`<a class="btn ${i < 5 ? '' : 'ghost'}" href="#/import/${e}">${i < 5 ? (i + 1) + '. ' : ''}${ENT_LABEL[e]}</a>`)}</div>
        <p class="muted small">${T('Every import starts with a dry run and writes nothing until you click Import. Re-importing the same file updates records instead of duplicating them. Each import can be undone.')}</p></section>
        <section class="card section"><h2>${T('Export CSV')}</h2><p>${T('One spreadsheet per record type. These files re-import through the wizard above.')}</p>
        <div class="actions left">${I.ENTITY_ORDER.filter((e) => e !== 'trials' || NC.config.moduleOn('trials')).map((e) => html`<button type="button" class="btn" data-export-csv="${e}">⬇️ ${ENT_LABEL[e]} (${U.num(S.count(e))})</button>`)}</div></section>
        <section class="card section"><h2>${T('Import history')}</h2>${imports.length ? html`<div class="table-wrap"><table class="list"><thead><tr><th>${T('When')}</th><th>${T('Type')}</th><th>${T('File')}</th><th>${T('Created')}</th><th>${T('Updated')}</th><th>${T('Errors')}</th><th></th></tr></thead><tbody>
          ${imports.map((m) => html`<tr><td data-label="${T('When')}">${U.fmtDateTime(m.at)}</td><td data-label="${T('Type')}">${ENT_LABEL[m.entity]}</td><td data-label="${T('File')}">${m.file || T('pasted text')}</td><td data-label="${T('Created')}" class="num">${m.counts.created}</td><td data-label="${T('Updated')}" class="num">${m.counts.updated}</td><td data-label="${T('Errors')}" class="num">${m.counts.error}</td>
            <td data-label="">${m.undone ? html`<span class="badge lost">${T('Undone')}</span>` : html`<button type="button" class="btn small danger-outline" data-undo-import="${m.id}">${T('Undo this import')}</button>`}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">${T('No imports yet.')}</p>`}</section>`;
    },
  };

  document.addEventListener('click', async (e) => {
    const ex = e.target.closest('[data-export-csv]');
    if (ex) { const ent = ex.dataset.exportCsv; U.download(slug() + '-' + ent + '-' + U.localDate() + '.csv', I.exportCsv(ent), 'text/csv;charset=utf-8'); ui.toast(T('{type} CSV downloaded', { type: ENT_LABEL[ent] })); }
    const un = e.target.closest('[data-undo-import]');
    if (un) {
      const imp = S.get('imports', un.dataset.undoImport);
      if (!(await ui.confirm(T('Undo import?'), T('This deletes the {c} {types} created by this import and restores the {u} it updated.', { c: imp.counts.created, types: lw(ENT_LABEL[imp.entity]), u: imp.counts.updated }), T('Undo import'), 'danger'))) return;
      try { const r = await I.undoImport(imp.id); if (W() && W().result && W().result.id === imp.id) ui.state.wizard = null; ui.toast(T('Import undone: {d} deleted, {r} restored', { d: r.deleted, r: r.restored })); } catch (err) { ui.toast(err.message, { error: true }); }
      ui.render({ keepScroll: true });
    }
  });

  // ---------- Wizard ----------
  function startWizard(entity, text, fileName) {
    const parsed = NC.csv.parse(text);
    if (!parsed.headers.length || !parsed.records.length) { ui.toast(T('No rows found in that CSV'), { error: true }); return; }
    const mapping = I.suggestMapping(entity, parsed.headers);
    ui.state.wizard = { entity, fileName, parsed, mapping, valueMaps: I.suggestValueMaps(entity, parsed, mapping), opts: { productMode: 'derive', lostReason: 'Imported — unknown' }, step: 'map', plan: null, result: null };
    ui.render();
  }
  /** Product options for deals imported without a product column: derive from the name, or a fixed catalog item. */
  function productOpts() {
    const names = NC.config.catalogItems().map((i) => i.name); if (!names.length) return [];
    const both = NC.config.get().catalog.allow_both && names.length > 1;
    return [['derive', T('From the record name ({names}{both})', { names: names.join(' / '), both: both ? ', ' + T('else Both') : '' })], ...names.map((n) => [n, n]), ...(both ? [['Both', T('Both')]] : [])];
  }
  function stepNav(cur) {
    const steps = [['map', T('Columns')], ['values', T('Values')], ['dry', T('Dry run')], ['done', T('Done')]];
    const i = steps.findIndex((s) => s[0] === cur);
    return html`<ol class="steps">${steps.map(([k, l], j) => html`<li class="${j < i ? 'done' : j === i ? 'current' : ''}">${j + 1}. ${l}</li>`)}</ol>`;
  }

  V.import = {
    nav: 'data',
    render(route) {
      const entity = route.id;
      if (!I.ENTITY_ORDER.includes(entity)) return ui.empty(T('Unknown import type'), '', html`<a class="btn" href="#/data">${T('Back')}</a>`);
      let w = W();
      if (w && w.entity !== entity) { ui.state.wizard = null; w = null; }
      const head = html`<div class="crumbs"><a href="#/data">${T('Import / Export')}</a> ›</div><div class="page-head"><h1>${T('Import {types}', { types: ENT_LABEL[entity] })}</h1>${w ? html`<button type="button" class="btn" data-wiz-reset>${T('Start over')}</button>` : ''}</div>`;
      if (!w) {
        const prereq = { contacts: ['accounts'], deals: ['accounts', 'contacts'], tasks: ['accounts', 'contacts', 'deals'], notes: ['accounts', 'contacts', 'deals'], trials: ['accounts', 'deals'] }[entity] || [];
        const missing = prereq.filter((c) => !S.count(c));
        return html`${head}${missing.length ? html`<div class="banner warn">${T('Tip: import {types} first so these records can be linked to them. Unlinked rows are listed in the report.', { types: missing.map((c) => ENT_LABEL[c]).join(', ') })}</div>` : ''}
          <section class="card section"><h2>${T('1. Choose the CSV')}</h2><p>${T('Use the {types} CSV from the Zoho export ZIP (UTF-8), or a CSV exported from {app}.', { types: ENT_LABEL[entity], app: app() })}</p>
            <label class="btn primary file-btn">📂 ${T('Choose CSV file…')}<input type="file" accept=".csv,text/csv,text/plain" data-wiz-file hidden></label></section>
          <section class="card section"><h2>${T('…or paste CSV text')}</h2><form data-wiz-paste class="form"><label class="sr-only" for="wiz_paste">${T('CSV text')}</label><textarea id="wiz_paste" name="csv" rows="8" placeholder="Record Id,Account Name,…" required></textarea>
            <div class="actions left"><button class="btn">${T('Continue with pasted text')}</button></div></form></section>`;
      }
      const ts = I.targets(entity);
      if (w.step === 'map') {
        const sample = (h) => w.parsed.records.slice(0, 3).map((r) => r[h]).filter((v) => v !== '').join(' · ').slice(0, 90);
        const used = {}; Object.values(w.mapping).forEach((k) => { if (k) used[k] = (used[k] || 0) + 1; });
        const dup = Object.keys(used).filter((k) => used[k] > 1);
        const missingReq = ts.filter((t) => t.required && !Object.values(w.mapping).includes(t.key) && !(t.kind === 'ref' && Object.values(w.mapping).some((k) => (ts.find((x) => x.key === k) || {}).field === t.key)));
        return html`${head}${stepNav('map')}<section class="card section"><h2>${T('Match columns')}</h2>
          <p class="muted">${w.fileName ? html`<b>${w.fileName}</b> · ` : ''}${T('{rows}, {cols}.', { rows: NC.tp('{n} row|{n} rows', w.parsed.records.length), cols: NC.tp('{n} column|{n} columns', w.parsed.headers.length) })} ${T('Suggestions come from Zoho column names and your last import; columns set to "Ignore" are skipped.')}</p>
          ${dup.length ? html`<div class="banner danger">${T('Two columns map to the same field: {fields}.', { fields: dup.join(', ') })}</div>` : ''}
          ${missingReq.length ? html`<div class="banner warn">${T('Required field not mapped: {fields}. Rows without it will be errors.', { fields: missingReq.map((t) => t.label).join(', ') })}</div>` : ''}
          <div class="table-wrap"><table class="list map-table"><thead><tr><th>${T('CSV column')}</th><th>${T('Sample values')}</th><th>${T('{app} field', { app: app() })}</th></tr></thead><tbody>
          ${w.parsed.headers.map((h, i) => html`<tr><td data-label="${T('CSV column')}" class="primary-cell">${h}</td><td data-label="${T('Sample values')}" class="muted small">${sample(h)}</td>
            <td data-label="${T('Field')}"><select data-wiz-map="${i}" aria-label="${T('Field for {col}', { col: h })}"><option value="">— ${T('Ignore')} —</option>${ts.map((t) => html`<option value="${t.key}" ${w.mapping[h] === t.key ? 'selected' : ''}>${t.label}${t.required ? ' *' : ''}</option>`)}</select></td></tr>`)}</tbody></table></div>
          ${entity === 'deals' ? html`<div class="grid2 wiz-opts">${productOpts().length > 1 ? html`<div class="field"><label for="wiz_product">${T('{label} when there is no {label} column', { label: NC.config.get().catalog.label || T('Product') })}</label><select id="wiz_product" data-wiz-opt="productMode">${productOpts().map(([v, l]) => html`<option value="${v}" ${w.opts.productMode === v ? 'selected' : ''}>${l}</option>`)}</select></div>` : ''}
            <div class="field"><label for="wiz_lost">${T('Lost reason for lost records without one')}</label><input id="wiz_lost" data-wiz-opt="lostReason" value="${w.opts.lostReason}"></div></div>` : ''}
          <div class="actions"><button type="button" class="btn primary" data-wiz-step="values" ${dup.length ? 'disabled' : ''}>${T('Next: values →')}</button></div></section>`;
      }
      if (w.step === 'values') {
        const vms = Object.entries(w.valueMaps);
        return html`${head}${stepNav('values')}<section class="card section"><h2>${T('Match values')}</h2>
          ${!vms.length ? html`<p class="muted">${T('No picklist columns to match.')}</p>` : html`<p class="muted">${T('Each value found in the file is matched to an {app} value. Highlighted values had no automatic match: choose one, or they will be left empty and flagged in the report.', { app: app() })}</p>
          ${vms.map(([key, vm]) => html`<h3>${(ts.find((t) => t.key === key) || {}).label} <span class="muted small">(${T('column "{name}"', { name: vm.header })})</span></h3>
            <div class="table-wrap"><table class="list vmap"><tbody>${Object.entries(vm.values).map(([rawv, m]) => html`<tr class="${vm.unmapped.includes(rawv) ? 'unmapped' : ''}"><td data-label="${T('In file')}">${rawv === '' ? html`<i class="muted">(${T('empty')})</i>` : rawv}</td><td data-label="→">→</td>
              <td data-label="${app()}"><select data-wiz-vmap="${key}" data-raw="${rawv}" aria-label="${T('Value for {raw}', { raw: rawv })}"><option value="">${vm.unmapped.includes(rawv) ? '⚠️ ' + T('Not mapped (leave empty)') : T('(leave empty)')}</option>
              ${(vm.allowOther && rawv && !vm.options.includes(rawv) ? [...vm.options, rawv] : vm.options).map((o) => html`<option value="${o}" ${o === m ? 'selected' : ''}>${o === 'Both' ? T('Both') : o}</option>`)}</select></td></tr>`)}</tbody></table></div>`)}`}
          <div class="actions"><button type="button" class="btn" data-wiz-step="map">← ${T('Back')}</button><button type="button" class="btn primary" data-wiz-step="dry">${T('Run dry run →')}</button></div></section>`;
      }
      if (w.step === 'dry') {
        const p = w.plan; const c = p.counts;
        const preview = p.rows.slice(0, 25);
        const problems = p.rows.filter((r) => r.errors.length || r.warnings.length);
        return html`${head}${stepNav('dry')}<section class="card section"><h2>${T('Dry run — nothing has been written yet')}</h2>
          <div class="tiles"><div class="tile"><div class="tile-n">${c.create}</div><div class="tile-l">${T('to create')}</div></div><div class="tile"><div class="tile-n">${c.update}</div><div class="tile-l">${T('to update')}</div></div>
            <div class="tile"><div class="tile-n">${c.unchanged + c.skip}</div><div class="tile-l">${T('to skip (unchanged / empty)')}</div></div><div class="tile ${c.error ? 'alert' : ''}"><div class="tile-n">${c.error}</div><div class="tile-l">${T('errors (not imported)')}</div></div></div>
          ${problems.length ? html`<p>${NC.tp('{n} row with errors or warnings.|{n} rows with errors or warnings.', problems.length)} <button type="button" class="btn small" data-wiz-errors>⬇️ ${T('Download error CSV')}</button></p>` : html`<p class="muted">${T('No errors or warnings.')}</p>`}
          <h3>${T('Preview (first {n} rows)', { n: preview.length })}</h3>
          <div class="table-wrap"><table class="list"><thead><tr><th>${T('Row')}</th><th>${T('Action')}</th><th>${T('Record')}</th><th>${T('Notes')}</th></tr></thead><tbody>
            ${preview.map((r) => html`<tr><td data-label="${T('Row')}">${r.row}</td><td data-label="${T('Action')}">${ui.badge(T(r.action === 'merge' ? 'merge duplicate' : r.action), r.action === 'error' ? 'lost' : r.action === 'create' ? 'won' : 'type')}</td>
              <td data-label="${T('Record')}">${r.id && p.records.get(r.id) ? D.displayName(entity, p.records.get(r.id)) : r.id && S.get(entity, r.id) ? D.displayName(entity, S.get(entity, r.id)) : ''}</td>
              <td data-label="${T('Notes')}" class="small">${[...r.errors.map((x) => html`<div class="od">${x}</div>`), ...r.warnings.map((x) => html`<div class="muted">${x}</div>`)]}</td></tr>`)}</tbody></table></div>
          <div class="actions"><button type="button" class="btn" data-wiz-step="values">← ${T('Back')}</button><button type="button" class="btn primary" data-wiz-import ${c.create + c.update === 0 ? 'disabled' : ''}>${T('Import {n} record(s)', { n: c.create + c.update })}</button></div></section>`;
      }
      if (w.step === 'done') {
        const r = w.result;
        return html`${head}${stepNav('done')}<section class="card section"><h2>✅ ${T('Import complete')}</h2>
          <div class="tiles"><div class="tile"><div class="tile-n">${r.counts.created}</div><div class="tile-l">${T('created')}</div></div><div class="tile"><div class="tile-n">${r.counts.updated}</div><div class="tile-l">${T('updated')}</div></div>
            <div class="tile"><div class="tile-n">${r.counts.unchanged + r.counts.skip}</div><div class="tile-l">${T('skipped')}</div></div><div class="tile ${r.counts.error ? 'alert' : ''}"><div class="tile-n">${r.counts.error}</div><div class="tile-l">${T('errors')}</div></div></div>
          ${r.report.length ? html`<h3>${T('Rows to review')}</h3><ul class="mini">${r.report.slice(0, 100).map((x) => html`<li>${T('Row {n}', { n: x.row })}: ${[...x.errors, ...x.warnings].join('; ')}</li>`)}</ul><button type="button" class="btn small" data-wiz-errors>⬇️ ${T('Download error CSV')}</button>` : ''}
          <div class="actions left"><a class="btn primary" href="#/${entity === 'notes' ? 'dashboard' : entity}">${T('View {types}', { types: ENT_LABEL[entity] })}</a>
            ${I.ENTITY_ORDER[I.ENTITY_ORDER.indexOf(entity) + 1] ? html`<a class="btn" href="#/import/${I.ENTITY_ORDER[I.ENTITY_ORDER.indexOf(entity) + 1]}">${T('Next: import {types} →', { types: ENT_LABEL[I.ENTITY_ORDER[I.ENTITY_ORDER.indexOf(entity) + 1]] })}</a>` : ''}
            <button type="button" class="btn danger-outline" data-undo-import="${r.id}">${T('Undo this import')}</button></div></section>`;
      }
      return head;
    },
  };

  document.addEventListener('change', async (e) => {
    const f = e.target.closest('[data-wiz-file]');
    if (f && f.files[0]) { const file = f.files[0]; const text = await U.readFileText(file); f.value = ''; startWizard(ui.route.id, text, file.name); return; }
    const m = e.target.closest('[data-wiz-map]');
    if (m) { const w = W(); const h = w.parsed.headers[+m.dataset.wizMap]; w.mapping[h] = m.value; w.valueMaps = I.suggestValueMaps(w.entity, w.parsed, w.mapping, w.valueMaps); ui.render({ keepScroll: true }); return; }
    const v = e.target.closest('[data-wiz-vmap]');
    if (v) { const w = W(); const vm = w.valueMaps[v.dataset.wizVmap]; vm.values[v.dataset.raw] = v.value || null; if (v.value) vm.unmapped = vm.unmapped.filter((x) => x !== v.dataset.raw); return; }
    const o = e.target.closest('[data-wiz-opt]');
    if (o) { W().opts[o.dataset.wizOpt] = o.value; }
  });
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-wiz-paste]'); if (!f) return;
    e.preventDefault(); startWizard(ui.route.id, f.csv.value, null);
  });
  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-wiz-reset]')) { ui.state.wizard = null; ui.render(); return; }
    const st = e.target.closest('[data-wiz-step]');
    if (st) {
      const w = W(); w.step = st.dataset.wizStep;
      if (w.step === 'dry') w.plan = I.plan(w.entity, w.parsed, w.mapping, w.valueMaps, w.opts);
      ui.render(); return;
    }
    if (e.target.closest('[data-wiz-errors]')) { const w = W(); U.download(slug() + '-import-errors-' + w.entity + '-' + U.localDate() + '.csv', I.errorCsv(w.parsed, w.plan), 'text/csv;charset=utf-8'); return; }
    const imp = e.target.closest('[data-wiz-import]');
    if (imp) {
      const w = W(); imp.disabled = true;
      w.plan = I.plan(w.entity, w.parsed, w.mapping, w.valueMaps, w.opts); // re-plan against current data
      w.result = await I.execute(w.plan, { file: w.fileName });
      await I.rememberMapping(w.entity, w.mapping, w.valueMaps);
      w.step = 'done'; ui.render();
    }
  });
})(globalThis.NC = globalThis.NC || {});
