/* CRM — navigation rendered at runtime from the workspace config (modules on/off, renamed record types). */
(function (NC) {
  'use strict';
  const U = NC.util; const { html } = U; const t = (k, p) => NC.t(k, p);

  function items() {
    const C = NC.config; const L = (x) => NC.i18n.label(x).title;
    const out = [
      ['dashboard', '🏠', t('Dashboard'), t('Home')],
      ['accounts', '🏢', L('accounts')],
      ['contacts', '👤', L('contacts')],
      ['pipeline', '📊', t('Pipeline')],
      ['deals', '💼', L('deals')],
      ['tasks', '✅', L('tasks')],
    ];
    if (C.moduleOn('trials')) out.push(['trials', '🧪', L('trials')]);
    for (const ct of (C.get().custom_types || []).filter((x) => x.enabled !== false)) out.push(['ct/' + ct.id, ct.icon || '📁', NC.i18n.label(ct.id).title]);
    if (C.moduleOn('reports')) out.push(['reports', '📈', t('Reports')]);
    out.push(['data', '💾', t('Import / Export')], ['settings', '⚙️', t('Settings')], ['help', '❓', t('Help')]);
    return out.filter(([k]) => NC.ui.views[k.split('/')[0]]);
  }
  /** Only embedded images reach an <img src>. */
  function safeLogo(u) { return /^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(String(u)) ? u : ''; }
  function render() {
    const nav = document.querySelector('nav.nav'); const bottom = document.querySelector('nav.bottombar');
    if (!nav || !bottom) return;
    const list = items();
    nav.innerHTML = list.map(([k, i, l]) => html`<a href="#/${k}" data-nav="${k}"><span aria-hidden="true">${i}</span> ${l}${k === 'tasks' ? html` <span class="nav-badge" id="nav-due" hidden></span>` : ''}</a>`.s).join('');
    const B = ['dashboard', 'accounts', 'pipeline', 'tasks'];
    bottom.innerHTML = B.map((k) => list.find((x) => x[0] === k)).filter(Boolean).map(([k, i, l, short]) => html`<a href="#/${k}" data-nav="${k}"><span class="ico" aria-hidden="true">${i}</span>${short || l}${k === 'tasks' ? html`<span class="nav-badge" id="nav-due-b" hidden></span>` : ''}</a>`.s).join('')
      + html`<button type="button" data-toggle-menu><span class="ico" aria-hidden="true">☰</span>${t('More')}</button>`.s;
    // brand + document metadata
    const cfg = NC.config.get();
    const brand = document.querySelector('.brand');
    const co = cfg.company_name && cfg.company_name !== cfg.app_name ? cfg.company_name : '';
    if (brand) brand.innerHTML = html`${cfg.logo ? html`<img class="logo-img" src="${safeLogo(cfg.logo)}" alt="">` : cfg.template === 'agriculture-nano' ? html`<span class="logo" aria-hidden="true">🌱</span>` : ''}<span class="brand-text"><span class="brand-name">${cfg.app_name || 'CRM'}</span>${co ? html`<small class="brand-co">${co}</small>` : ''}</span>`.s;
    if (NC.theme) NC.theme.apply(cfg);
    const sw = document.querySelector('[data-ws-menu]'); if (sw) { sw.setAttribute('aria-label', t('Workspaces')); sw.title = t('Switch or add a workspace'); }
    const gs = document.getElementById('gsearch');
    if (gs) { gs.placeholder = t('Search {a}, {c}, {d}…', { a: NC.i18n.lower(NC.i18n.label('accounts').title), c: NC.i18n.lower(NC.i18n.label('contacts').title), d: NC.i18n.lower(NC.i18n.label('deals').title) }) + '  ( / )'; gs.setAttribute('aria-label', t('Quick search')); }
    const meta = document.querySelector('meta[name="apple-mobile-web-app-title"]'); if (meta) meta.content = cfg.app_name || 'CRM';
    NC.ui.updateTitle();
  }
  NC.nav = { items, render };
})(globalThis.NC = globalThis.NC || {});
