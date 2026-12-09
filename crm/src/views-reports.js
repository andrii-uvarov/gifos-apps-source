/* CRM — reports screen (tables + minimal inline SVG bars, CSV download) and help page. */
(function (NC) {
  'use strict';
  const U = NC.util; const ui = NC.ui; const R = NC.reports; const { html, raw } = U;
  const V = ui.views;
  const T = (k, p) => NC.t(k, p); const Lb = (c) => NC.i18n.label(c); const lw = (s) => NC.i18n.lower(s);

  /** Horizontal single-series bar chart (one hue, rounded data end, value labels, native tooltip). */
  function barChart(rows, label, value, fmt, title) {
    const data = rows.filter((r) => value(r) > 0);
    if (!data.length) return '';
    const max = Math.max(...data.map(value));
    const rowH = 30; const labelW = 130; const valueW = 80; const W = 520; const plotW = W - labelW - valueW;
    const h = data.length * rowH + 4;
    const bars = data.map((r, i) => {
      const w = Math.max(3, plotW * value(r) / max); const y = i * rowH + 6; const bh = rowH - 12; const rr = Math.min(4, w / 2);
      // rounded only at the data end (right), anchored square at the baseline (left)
      const d = `M${labelW},${y} h${(w - rr).toFixed(1)} a${rr},${rr} 0 0 1 ${rr},${rr} v${(bh - 2 * rr).toFixed(1)} a${rr},${rr} 0 0 1 -${rr},${rr} h-${(w - rr).toFixed(1)} z`;
      const lab = String(label(r)); const short = lab.length > 22 ? lab.slice(0, 21) + '…' : lab;
      return `<g><title>${U.esc(lab + ': ' + fmt(value(r)))}</title><text x="${labelW - 8}" y="${y + bh / 2 + 4}" text-anchor="end" class="ax">${U.esc(short)}</text>`
        + `<path d="${d}" class="mark"/><text x="${labelW + w + 6}" y="${y + bh / 2 + 4}" class="val">${U.esc(fmt(value(r)))}</text></g>`;
    }).join('');
    return raw(`<svg class="chart" viewBox="0 0 ${W} ${h}" role="img" aria-label="${U.esc(title)}"><line x1="${labelW}" x2="${labelW}" y1="0" y2="${h}" class="base"/>${bars}</svg>`);
  }

  function range() {
    const st = ui.listState('reports', { f: { preset: 'year' } });
    const today = U.localDate(); const y = today.slice(0, 4);
    const p = st.f.preset;
    if (p === 'year') return { from: y + '-01-01', to: y + '-12-31' };
    if (p === '12m') return { from: U.addDays(today, -365), to: today };
    if (p === 'next12') return { from: today, to: U.addDays(today, 365) };
    if (p === 'custom') return { from: st.f.from || '', to: st.f.to || '' };
    return { from: '', to: '' };
  }
  const CSV = {};
  function table(id, title, cols, rows, chart, note) {
    CSV[id] = { cols, rows, title };
    const totals = cols.map((c) => (c.sum ? rows.reduce((a, r) => a + (c.get(r) || 0), 0) : null));
    return html`<section class="card section report-card" id="rep-${id}"><div class="section-head"><h2>${title}</h2><button type="button" class="btn small" data-report-csv="${id}">⬇️ CSV</button></div>
      ${note ? html`<p class="muted small">${note}</p>` : ''}
      ${!rows.length ? html`<p class="muted">${T('No data for this period.')}</p>` : html`${chart || ''}
      <div class="table-wrap"><table class="report"><thead><tr>${cols.map((c) => html`<th class="${c.num ? 'num' : ''}">${c.h}</th>`)}</tr></thead>
      <tbody>${rows.map((r) => html`<tr>${cols.map((c) => html`<td class="${c.num ? 'num' : ''}">${c.fmt ? c.fmt(c.get(r)) : c.get(r)}</td>`)}</tr>`)}</tbody>
      ${totals.some((t) => t != null) ? html`<tfoot><tr>${cols.map((c, i) => html`<td class="${c.num ? 'num' : ''}">${i === 0 ? T('Total') : totals[i] == null ? '' : c.fmt ? c.fmt(totals[i]) : totals[i]}</td>`)}</tr></tfoot>` : ''}</table></div>`}</section>`;
  }
  const monthLabel = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString(U.fmt.locale || undefined, { year: 'numeric', month: 'short' }); };
  const cur = () => U.currencyCode();
  const pipeCols = (h) => [{ h, get: (r) => r.key }, { h: Lb('deals').title, get: (r) => r.count, num: true, sum: true }, { h: T('Amount ({currency})', { currency: cur() }), get: (r) => r.amount_usd, num: true, sum: true, fmt: U.money }, { h: T('Weighted ({currency})', { currency: cur() }), get: (r) => r.weighted_usd, num: true, sum: true, fmt: U.money }];
  const productKey = (k) => (k === 'Both' ? T('Both') : k);

  V.reports = {
    render() {
      const st = ui.listState('reports', { f: { preset: 'year' } });
      const { from, to } = range();
      const wl = R.wonLostByMonth(from, to);
      const cat = NC.config.catalogItems(true).length > 0; const catLabel = NC.config.get().catalog.label || T('Product');
      const prod = cat ? R.byProduct(from, to).map((r) => Object.assign({}, r, { key: productKey(r.key) })) : [];
      const stage = R.byStage(from, to); const country = R.byCountry(from, to); const region = R.byRegion(from, to);
      const cfRep = NC.customFields ? NC.customFields.reportFields() : []; const cfSel = cfRep.find((x) => x.key === st.f.cf) || cfRep[0]; const cfKey = cfSel && cfSel.key;
      const cfRows = cfSel ? NC.customFields.byCustom(cfKey) : [];
      const presets = [['year', T('This year')], ['12m', T('Last 12 months')], ['next12', T('Next 12 months')], ['all', T('All time')], ['custom', T('Custom…')]];
      const pnote = T('All open deals right now, whatever their expected close date. The period filter applies to Won / Lost only.');
      return html`<div class="page-head"><h1>${T('Reports')}</h1></div>
        <div class="toolbar"><label class="filter"><span class="sr-only">${T('Period')}</span><select data-filter="reports:preset" aria-label="${T('Period')}">${presets.map(([k, l]) => html`<option value="${k}" ${st.f.preset === k ? 'selected' : ''}>${l}</option>`)}</select></label>
          ${st.f.preset === 'custom' ? html`<label class="filter">${T('From')} <input type="date" data-rep-date="from" value="${st.f.from || ''}"></label><label class="filter">${T('To')} <input type="date" data-rep-date="to" value="${st.f.to || ''}"></label>` : ''}
          <span class="muted small">${from || to ? (from ? U.fmtDate(from) : '…') + ' – ' + (to ? U.fmtDate(to) : '…') : T('All dates')}</span></div>
        ${table('won-lost', T('Won / Lost by month'), [{ h: T('Month'), get: (r) => r.month, fmt: monthLabel }, { h: T('Won'), get: (r) => r.won_count, num: true, sum: true }, { h: T('Won ({currency})', { currency: cur() }), get: (r) => r.won_usd, num: true, sum: true, fmt: U.money },
          { h: T('Lost'), get: (r) => r.lost_count, num: true, sum: true }, { h: T('Lost ({currency})', { currency: cur() }), get: (r) => r.lost_usd, num: true, sum: true, fmt: U.money }, { h: T('Win rate'), get: (r) => (r.won_count + r.lost_count ? Math.round(100 * r.won_count / (r.won_count + r.lost_count)) + '%' : '') }],
          wl, barChart(wl, (r) => monthLabel(r.month), (r) => r.won_usd, U.money, T('Won by month')), T('By the date each deal was closed. Chart: won amount.'))}
        <div class="report-grid">
        ${table('by-stage', T('Pipeline by stage'), pipeCols(T('Stage')), stage, barChart(stage, (r) => r.key, (r) => r.amount_usd, U.money, T('Pipeline by stage')), pnote)}
        ${cat ? table('by-product', T('Pipeline by {label}', { label: lw(catLabel) }), pipeCols(catLabel), prod, barChart(prod, (r) => r.key, (r) => r.amount_usd, U.money, T('Pipeline by {label}', { label: lw(catLabel) })), pnote) : ''}
        ${table('by-country', T('Pipeline by country'), pipeCols(T('Country')), country, barChart(country.slice(0, 12), (r) => r.key, (r) => r.amount_usd, U.money, T('Pipeline by country')), pnote)}
        ${table('by-region', T('Pipeline by region'), pipeCols(T('Region')), region, barChart(region.slice(0, 12), (r) => r.key, (r) => r.amount_usd, U.money, T('Pipeline by region')), pnote)}
        ${cfRep.length ? html`<div class="span-all"><div class="toolbar"><label class="filter">${T('Group by field')} <select data-filter="reports:cf">${cfRep.map((x) => html`<option value="${x.key}" ${x.key === cfKey ? 'selected' : ''}>${x.label}</option>`)}</select></label></div>
          ${table('by-field', T('Pipeline by {label}', { label: lw(cfSel.label) }), pipeCols(cfSel.label), cfRows, barChart(cfRows, (r) => r.key, (r) => r.amount_usd, U.money, T('Pipeline by {label}', { label: lw(cfSel.label) })), pnote)}</div>` : ''}
        </div>`;
    },
  };
  document.addEventListener('change', (e) => {
    const d = e.target.closest('[data-rep-date]'); if (!d) return;
    ui.state.lists.reports.f[d.dataset.repDate] = d.value; ui.render({ keepScroll: true });
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-report-csv]'); if (!b) return;
    const r = CSV[b.dataset.reportCsv];
    const text = NC.csv.stringify(r.cols.map((c) => c.h), r.rows.map((row) => r.cols.map((c) => { const v = c.get(row); return typeof v === 'number' ? Math.round(v * 100) / 100 : v; })));
    U.download(NC.backup.fileSlug() + '-report-' + b.dataset.reportCsv + '-' + U.localDate() + '.csv', text, 'text/csv;charset=utf-8');
  });

  // ---------- Help ----------
  V.help = {
    render() {
      const app = NC.config.get().app_name || 'CRM';
      const A = lw(Lb('accounts').title); const Co = lw(Lb('contacts').title); const De = lw(Lb('deals').title); const Ta = lw(Lb('tasks').title); const No = lw(Lb('notes').title);
      const cat = NC.config.catalogItems().map((i) => i.name);
      return html`<div class="page-head"><h1>${T('Help')}</h1></div><div class="prose help">
        <section class="card section"><h2>${T('Where is my data?')}</h2><p>${NC.storage.onGifOS
          ? T('Saved on this device, inside this app\'s GIF. Nothing is sent anywhere: the app makes no network requests. Back up regularly (Import / Export → Download full backup). The Dashboard reminds you every {n} days.', { n: NC.db.settings().backup_reminder_days })
          : T('Only in this browser on this device (IndexedDB). Nothing is sent anywhere: the app makes no network requests. Clearing website data in your browser settings deletes it, so back up regularly (Import / Export → Download full backup). The Dashboard reminds you every {n} days.', { n: NC.db.settings().backup_reminder_days })}</p>
          <p>${T('Phone and laptop each keep their own copy. To move data, download a backup on one and restore it on the other (Replace or Merge), or use "Download app + data in one file".')}</p></section>
        <section class="card section"><h2>${T('Daily routine')}</h2><ol><li>${T('Dashboard: {tasks} due today and overdue, pipeline totals, recent activity.', { tasks: Ta })}</li><li>${T('Tick {tasks} as you finish them. Use ⏰ Add follow-up on any {a}, {c} or {d} page to schedule the next step.', { tasks: Ta, a: lw(Lb('accounts').one), c: lw(Lb('contacts').one), d: lw(Lb('deals').one) })}</li>
          <li>${T('After a call or email, use Log call / Log email, or type in the timeline box.')}</li><li>${T('Pipeline: drag {deals} between stages, or use Move to… on a phone. Won asks to confirm; Lost asks for a reason.', { deals: De })}</li>
          ${NC.config.moduleOn('calendar_ics') ? html`<li>${T('📅 on a task downloads a calendar event; "Export open tasks" adds them all (re-importing updates instead of duplicating).')}</li>` : ''}</ol></section>
        <section class="card section"><h2>${T('Moving from Zoho CRM')}</h2><ol><li data-zoho-names>${T('Zoho CRM → Setup → Data Administration → Export. Export Accounts, Contacts, Deals, Tasks, Notes as CSV with All fields (the ZIP link is valid 7 days).')}</li>
          <li>${T('Unzip. In {app} go to Import / Export and import in order: {a} → {c} → {d} → {t} → {n}.', { app, a: A, c: Co, d: De, t: Ta, n: No })}</li><li>${T('Check the column and value matching, read the dry run, then click Import. You can undo any import.')}</li>
          <li>${T('Running the same import again updates records; it never duplicates them.')}</li></ol></section>
        <section class="card section"><h2>${T('Make it yours')}</h2><ul>
          <li>${T('Settings → Workspace: company name, logo, colors, light or dark theme, currency, number and date format, language (English or Russian).')}</li>
          <li>${T('Settings → Record names: call {a} "Clients", {d} "Opportunities", or whatever fits your business.', { a: A, d: De })}</li>
          <li>${T('Settings → Pipelines and stages: several pipelines, each with its own stages. Removing a stage asks where its {deals} go.', { deals: De })}</li>
          <li>${T('Settings → Custom fields: extra fields (text, number, money, date, choice, checkbox, web address) shown in forms, lists, filters, search, reports and CSV files.')}</li>
          <li>${T('Settings → Custom record types: your own kinds of records, such as Properties or Orders, linked to {a}.', { a: A })}</li>
          <li>${T('Settings → Modules: switch parts of the app off; their data is kept.')}</li>
          <li>${T('Settings → Workspace settings file: export the setup (no records) and import it into another workspace; you see the changes before they apply.')}</li></ul></section>
        <section class="card section"><h2>${T('Several companies')}</h2><p>${T('Use ⇅ next to the app name to switch between workspaces, add a new one from a template, rename it, copy its settings into a new empty workspace, or delete it. Each workspace keeps its own data; searches, reports and exports never mix them.')}</p></section>
        <section class="card section"><h2>${T('Keyboard')}</h2><p><kbd>/</kbd> ${T('quick search')} · <kbd>Enter</kbd> ${T('saves a form')} · <kbd>Esc</kbd> ${T('closes a dialog')}.</p></section>
        <section class="card section"><h2>${T('Limits')}</h2><ul><li>${T('Single user; no sync between devices (use backups).')}</li><li>${T('No file attachments, email sending or automations.')}</li>
          <li>${cat.length ? T('Catalog: {items}. Currency: {currency}. Change them in Settings.', { items: cat.join(', '), currency: U.currencyCode() }) : T('Currency: {currency}. Change it in Settings.', { currency: U.currencyCode() })}</li></ul></section></div>`;
    },
  };
})(globalThis.NC = globalThis.NC || {});
