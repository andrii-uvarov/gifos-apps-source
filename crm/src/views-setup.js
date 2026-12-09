/* CRM — workspace look and identity (Settings: company, logo, colors, theme, currency, locale, language, record names)
 * and the first-run wizard (language → template → company, logo, currency, color → owner). */
(function (NC) {
  'use strict';
  const U = NC.util; const ui = NC.ui; const { html, raw } = U;
  const T = (k, p) => NC.t(k, p); const Lb = (c) => NC.i18n.label(c);
  const C = () => NC.config.get();

  const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'RUB', 'UAH', 'KZT', 'PLN', 'TRY', 'AED', 'INR', 'CNY', 'JPY', 'BRL', 'MXN'];
  const LOCALES = ['en-US', 'en-GB', 'ru-RU', 'uk-UA', 'de-DE', 'fr-FR', 'es-ES', 'it-IT', 'pl-PL', 'pt-BR', 'kk-KZ', 'tr-TR', 'zh-CN', 'ja-JP'];
  const LANGS = [['en', 'English'], ['ru', 'Русский']];
  const LABEL_TYPES = () => ['accounts', 'contacts', 'deals', 'tasks', 'notes', ...(NC.config.moduleOn('trials') ? ['trials'] : [])];

  function validCurrency(c) { if (!/^[A-Z]{3}$/.test(c)) return false; try { new Intl.NumberFormat('en', { style: 'currency', currency: c }); return true; } catch (e) { return false; } }
  function validLocale(l) { if (!l) return true; try { return Intl.NumberFormat.supportedLocalesOf([l]).length > 0; } catch (e) { return false; } }
  function sampleDate(fmt, locale) { const prev = Object.assign({}, U.fmt); U.setFormat({ locale: locale || undefined, dateFormat: fmt, currency: U.fmt.currency }); const s = U.fmtDate('2026-03-14'); U.setFormat(prev); return s; }
  function sampleMoney(cur, locale) { try { return new Intl.NumberFormat(locale || undefined, { style: 'currency', currency: cur }).format(1234.5); } catch (e) { return ''; } }

  // ---------- Shared pieces (Settings + wizard) ----------
  function colorPicker(accent) {
    const a = NC.theme.normHex(accent) || NC.theme.DEFAULT_ACCENT;
    return html`<div class="swatches" role="group" aria-label="${T('Accent color')}">${NC.theme.PRESETS.map(([hex, name]) => html`<button type="button" class="swatch" data-accent="${hex}" style="background:${hex}" aria-pressed="${hex === a}" title="${T(name)}" aria-label="${T(name)}"></button>`)}</div>
      <div class="color-row"><input type="color" name="accent" value="${a}" aria-label="${T('Custom color')}"><input name="accent_hex" value="${a}" maxlength="7" aria-label="${T('Hex color')}" spellcheck="false"></div>
      <p class="muted contrast-note" data-contrast>${contrastNote(a)}</p>`;
  }
  function contrastNote(accent) {
    const p = NC.theme.derive(accent);
    const r = (x) => x.toFixed(1) + ':1';
    if (!p.adjusted) return T('Contrast with white text: {ratio}. Easy to read.', { ratio: r(p.contrastWhite) });
    return T('Contrast with white text is only {ratio}, so buttons and links use a darker shade ({hex}, {ratio2}).', { ratio: r(p.contrastWhite), hex: p.light['--brand'], ratio2: r(p.contrastUsed) });
  }
  function logoPicker(logo) {
    return html`<div class="logo-preview">${logo ? html`<img src="${logo}" alt="${T('Current logo')}">` : html`<span class="muted">${T('No logo')}</span>`}
      <label class="btn file-btn">🖼️ ${logo ? T('Change logo…') : T('Add logo…')}<input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,.svg" data-logo-file hidden></label>
      ${logo ? html`<button type="button" class="btn ghost" data-logo-remove>${T('Remove logo')}</button>` : ''}</div>
      <p class="muted small">${T('PNG, JPEG, WebP or SVG, up to 100 KB. It is stored inside your data; nothing is uploaded.')}</p>`;
  }
  function currencyField(id, cur) {
    return html`<input id="${id}" name="currency" value="${cur}" list="${id}_list" maxlength="3" required autocapitalize="characters" spellcheck="false"><datalist id="${id}_list">${CURRENCIES.map((c) => html`<option value="${c}"></option>`)}</datalist>`;
  }
  // live preview of the accent color while choosing
  function syncAccent(form, hex) {
    const a = NC.theme.normHex(hex); if (!a) return;
    form.querySelectorAll('[data-accent]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.accent === a)));
    if (form.accent && form.accent.value !== a) form.accent.value = a;
    if (form.accent_hex && document.activeElement !== form.accent_hex) form.accent_hex.value = a;
    const note = form.querySelector('[data-contrast]'); if (note) note.textContent = contrastNote(a);
    NC.theme.apply(Object.assign({}, C(), { theme: Object.assign({}, C().theme, { accent: a, mode: form.theme_mode ? form.theme_mode.value : (C().theme || {}).mode }) }, form.dataset.wizard ? { logo: wiz.logo } : {}));
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-accent]'); if (!b) return;
    syncAccent(b.closest('form'), b.dataset.accent);
  });
  document.addEventListener('input', (e) => {
    const f = e.target.closest && e.target.closest('form'); if (!f) return;
    if (e.target.name === 'accent') syncAccent(f, e.target.value);
    if (e.target.name === 'accent_hex' && NC.theme.normHex(e.target.value) && /^#?[0-9a-f]{6}$/i.test(e.target.value.trim())) syncAccent(f, e.target.value);
    if (e.target.name === 'theme_mode') syncAccent(f, f.accent.value);
    if (e.target.name === 'currency' || e.target.name === 'locale' || e.target.name === 'date_format') updatePreview(f);
  });
  function updatePreview(f) {
    const el = f.querySelector('[data-format-preview]'); if (!el) return;
    const cur = String(f.currency.value || '').toUpperCase(); const loc = f.locale ? f.locale.value : C().locale;
    el.textContent = validCurrency(cur) && validLocale(loc) ? T('Example: {money} · {date}', { money: sampleMoney(cur, loc || undefined), date: sampleDate(f.date_format ? f.date_format.value : C().date_format, loc) }) : T('Unknown currency or locale.');
  }

  // ---------- Settings sections ----------
  function settingsSections() {
    const c = C(); const th = c.theme || {};
    return html`<form class="card section form" id="settings-workspace"><h2>${T('Company and look')}</h2>
        <div class="grid2"><div class="field"><label for="w_app">${T('App name')}</label><input id="w_app" name="app_name" value="${c.app_name}" required maxlength="40"></div>
          <div class="field"><label for="w_co">${T('Company name')}</label><input id="w_co" name="company_name" value="${c.company_name || ''}" maxlength="80"></div></div>
        <div class="field"><span class="label">${T('Logo')}</span>${logoPicker(c.logo)}</div>
        <div class="field"><span class="label">${T('Accent color')}</span>${colorPicker(th.accent)}</div>
        <div class="field"><label for="w_mode">${T('Theme')}</label><select id="w_mode" name="theme_mode">${[['auto', T('Follow the device')], ['light', T('Light')], ['dark', T('Dark')]].map(([v, l]) => html`<option value="${v}" ${(th.mode || 'auto') === v ? 'selected' : ''}>${l}</option>`)}</select></div>
        <div class="grid2"><div class="field"><label for="w_cur">${T('Currency')}</label>${currencyField('w_cur', c.currency || 'USD')}</div>
          <div class="field"><label for="w_loc">${T('Number and date format')}</label><select id="w_loc" name="locale"><option value="">${T('Browser default')}</option>${LOCALES.map((l) => html`<option value="${l}" translate="no" ${c.locale === l ? 'selected' : ''}>${l}</option>`)}${c.locale && !LOCALES.includes(c.locale) ? html`<option value="${c.locale}" translate="no" selected>${c.locale}</option>` : ''}</select></div>
          <div class="field"><label for="w_df">${T('Date style')}</label><select id="w_df" name="date_format">${['short', 'medium', 'long', 'iso'].map((f) => html`<option value="${f}" ${(c.date_format || 'medium') === f ? 'selected' : ''}>${sampleDate(f, c.locale)}</option>`)}</select></div>
          <div class="field"><label for="w_lang">${T('Language')}</label><select id="w_lang" name="language">${LANGS.map(([v, l]) => html`<option value="${v}" lang="${v}" translate="no" ${(c.language || 'en') === v ? 'selected' : ''}>${l}</option>`)}</select></div></div>
        <p class="muted small" data-format-preview>${T('Example: {money} · {date}', { money: U.money(1234.5), date: U.fmtDate('2026-03-14') })}</p>
        <div class="actions left"><button class="btn primary">${T('Save')}</button></div></form>
      <form class="card section form" id="settings-labels"><h2>${T('Record names')}</h2>
        <p class="muted">${T('Rename record types, e.g. Account → Client or Deal → Opportunity. Leave a box empty to keep the default.')}</p>
        <div class="label-grid">${LABEL_TYPES().map((k) => labelRow(k))}</div>
        <div class="actions left"><button class="btn primary">${T('Save names')}</button><button type="button" class="btn ghost" data-labels-reset>${T('Reset to defaults')}</button></div></form>`;
  }
  function labelRow(k) {
    const cur = (C().labels || {})[k] || {}; const ru = NC.i18n.lang === 'ru'; const d = NC.i18n.defaultLabel(k);
    const inp = (name, ph, aria) => html`<input name="${k}.${name}" value="${cur[name] || ''}" placeholder="${ph}" aria-label="${aria}">`;
    return html`<div class="label-row"><b>${d.title}</b>${ru
      ? html`${inp('one', d.one, T('{type}: one', { type: d.one }))}${inp('few', d.few, T('{type}: 2–4', { type: d.one }))}${inp('many', d.many, T('{type}: 5 or more', { type: d.one }))}${inp('title', d.title, T('{type}: list title', { type: d.one }))}`
      : html`${inp('one', d.one, T('{type}: singular', { type: d.one }))}${inp('many', d.many, T('{type}: plural', { type: d.one }))}`}</div>`;
  }
  document.addEventListener('submit', async (e) => {
    const f = e.target;
    if (f.id === 'settings-workspace') {
      e.preventDefault();
      const cur = String(f.currency.value || '').trim().toUpperCase();
      if (!validCurrency(cur)) return ui.toast(T('"{code}" is not a currency code (use three letters, e.g. EUR).', { code: f.currency.value }), { error: true });
      if (!validLocale(f.locale.value)) return ui.toast(T('Unknown locale.'), { error: true });
      const accent = NC.theme.normHex(f.accent_hex.value) || NC.theme.normHex(f.accent.value) || NC.theme.DEFAULT_ACCENT;
      await NC.config.save({ app_name: f.app_name.value.trim() || 'CRM', company_name: f.company_name.value.trim(), currency: cur, locale: f.locale.value, date_format: f.date_format.value,
        language: f.language.value, theme: Object.assign({}, C().theme, { accent, mode: f.theme_mode.value }) });
      ui.toast(T('Saved')); ui.render({ keepScroll: true });
    } else if (f.id === 'settings-labels') {
      e.preventDefault();
      const labels = Object.assign({}, C().labels);
      for (const k of LABEL_TYPES()) {
        const o = {}; for (const n of ['one', 'few', 'many', 'title']) { const el = f.elements[k + '.' + n]; if (el && el.value.trim()) o[n] = el.value.trim(); }
        if (Object.keys(o).length) labels[k] = o; else delete labels[k];
      }
      await NC.config.save({ labels }); ui.toast(T('Names saved')); ui.render({ keepScroll: true });
    }
  });
  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-labels-reset]')) { await NC.config.save({ labels: {} }); ui.toast(T('Names reset')); ui.render({ keepScroll: true }); }
    if (e.target.closest('[data-logo-remove]')) {
      if (e.target.closest('[data-wizard]')) { wiz.logo = null; renderWizard(); return; }
      await NC.config.save({ logo: null }); ui.toast(T('Logo removed')); ui.render({ keepScroll: true });
    }
  });
  document.addEventListener('change', async (e) => {
    const f = e.target.closest('[data-logo-file]'); if (!f || !f.files[0]) return;
    const file = f.files[0]; f.value = '';
    let logo; try { logo = await NC.theme.readLogo(file); } catch (err) { ui.toast(err.message, { error: true }); return; }
    if (e.target.closest('[data-wizard]')) { wiz.logo = logo; renderWizard(); return; }
    await NC.config.save({ logo }); ui.toast(T('Logo saved ({size} KB)', { size: Math.ceil(logo.length / 1024) })); ui.render({ keepScroll: true });
  });

  // ---------- First-run wizard ----------
  const wiz = { step: 0, lang: 'en', template: 'blank', company: '', app: '', logo: null, currency: 'USD', accent: NC.theme.DEFAULT_ACCENT, owner: '', resolve: null };
  function renderWizard() {
    NC.i18n.setLang(wiz.lang);
    const main = document.getElementById('main'); const steps = [T('Language'), T('Template'), T('Company'), T('You')];
    const nav = html`<ol class="steps">${steps.map((l, j) => html`<li class="${j < wiz.step ? 'done' : j === wiz.step ? 'current' : ''}">${j + 1}. ${l}</li>`)}</ol>`;
    let body;
    if (wiz.step === 0) body = html`<h2>${T('Choose a language')}</h2><div class="choice-grid">${LANGS.map(([v, l]) => html`<button type="button" class="choice" data-wiz-lang="${v}" lang="${v}" translate="no" aria-pressed="${wiz.lang === v}"><b>${l}</b></button>`)}</div>`;
    else if (wiz.step === 1) body = html`<h2>${T('What kind of company is this?')}</h2><p class="muted">${T('A template fills in stages, picklists and record names. You can change everything later in Settings.')}</p>
      <div class="choice-grid">${NC.config.TEMPLATE_INFO.map((ti) => html`<button type="button" class="choice" data-wiz-template="${ti.id}" aria-pressed="${wiz.template === ti.id}"><b>${T(ti.name)}</b><span class="muted small">${T(ti.desc)}</span></button>`)}</div>`;
    else if (wiz.step === 2) body = html`<h2>${T('Your company')}</h2>
      <div class="field"><label for="wz_co">${T('Company name')}</label><input id="wz_co" name="company" value="${wiz.company}" maxlength="80" autocomplete="organization"></div>
      <div class="field"><label for="wz_app">${T('App name')}</label><input id="wz_app" name="app" value="${wiz.app}" maxlength="40" placeholder="${appDefault()}"></div>
      <div class="field"><span class="label">${T('Logo (optional)')}</span>${logoPicker(wiz.logo)}</div>
      <div class="field"><label for="wz_cur">${T('Currency')}</label>${currencyField('wz_cur', wiz.currency)}</div>
      <div class="field"><span class="label">${T('Accent color')}</span>${colorPicker(wiz.accent)}</div>`;
    else body = html`<h2>${T('Who is using this CRM?')}</h2>
      <div class="field"><label for="wz_owner">${T('Your name')}</label><input id="wz_owner" name="owner" value="${wiz.owner}" maxlength="60" required autocomplete="name"></div>
      <p class="muted small">${T(NC.storage.onGifOS ? 'New records get this name as owner. Your data is saved on this device, inside this app\'s GIF; back it up from Import / Export.' : 'New records get this name as owner. Your data stays in this browser on this device; back it up from Import / Export.')}</p>`;
    main.innerHTML = html`<form class="card section form wizard-card" data-wizard="1" id="wizard"><h1>${wiz.step === 0 ? 'Welcome · Добро пожаловать' : T('Set up your CRM')}</h1>${nav}${body}
      <div class="actions">${wiz.cancellable ? html`<button type="button" class="btn ghost" data-wiz-cancel>${T('Cancel')}</button>` : ''}${wiz.step > 0 ? html`<button type="button" class="btn" data-wiz-back>← ${T('Back')}</button>` : ''}<button class="btn primary">${wiz.step < 3 ? T('Next →') : T('Create workspace')}</button></div></form>`.s;
    const first = main.querySelector('input:not([type=hidden]):not([type=file]),button.choice[aria-pressed=true]'); if (first) first.focus();
  }
  function appDefault() { return wiz.template === 'agriculture-nano' ? 'Nano CRM' : (wiz.company ? wiz.company + ' CRM' : 'CRM'); }
  function readStep(f) {
    if (wiz.step === 2) { wiz.company = f.company.value.trim(); wiz.app = f.app.value.trim(); wiz.currency = String(f.currency.value || '').trim().toUpperCase(); wiz.accent = NC.theme.normHex(f.accent_hex.value) || wiz.accent; }
    if (wiz.step === 3) wiz.owner = f.owner.value.trim();
  }
  document.addEventListener('click', (e) => {
    const l = e.target.closest('[data-wiz-lang]'); if (l) { wiz.lang = l.dataset.wizLang; renderWizard(); return; }
    const t = e.target.closest('[data-wiz-template]'); if (t) { wiz.template = t.dataset.wizTemplate; if (wiz.template === 'agriculture-nano' && !wiz.company) wiz.company = 'Nano Ag Delivery'; renderWizard(); return; }
    if (e.target.closest('[data-wiz-cancel]')) { const done = wiz.resolve; wiz.resolve = null; if (done) done(null); return; }
    if (e.target.closest('[data-wiz-back]')) { readStep(document.getElementById('wizard')); wiz.step--; renderWizard(); }
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target; if (f.id !== 'wizard') return; e.preventDefault();
    readStep(f);
    if (wiz.step === 2 && !validCurrency(wiz.currency)) { ui.toast(T('"{code}" is not a currency code (use three letters, e.g. EUR).', { code: wiz.currency }), { error: true }); return; }
    if (wiz.step < 3) { wiz.step++; renderWizard(); return; }
    if (!wiz.owner) { ui.toast(T('Please enter your name.'), { error: true }); return; }
    const done = wiz.resolve; wiz.resolve = null; if (done) done(wizardPatch());
  });
  function wizardPatch() {
    const patch = { language: wiz.lang, company_name: wiz.company, app_name: wiz.app || appDefault(), logo: wiz.logo, currency: wiz.currency, theme: { accent: wiz.accent, mode: 'auto' }, owners: [wiz.owner], default_owner: wiz.owner };
    if (wiz.template === 'agriculture-nano') { const base = NC.config.TEMPLATES['agriculture-nano'](wiz.lang); if (!base.owners.includes(wiz.owner)) patch.owners = [wiz.owner]; }
    return { template: wiz.template, patch };
  }
  /** Show the wizard; resolves with {template, patch} once the user clicks "Create workspace". */
  function runWizard(opts = {}) {
    Object.assign(wiz, { template: 'blank', company: '', app: '', logo: null, currency: 'USD', accent: NC.theme.DEFAULT_ACCENT, owner: '', cancellable: !!opts.cancellable });
    document.body.classList.add('wizard');
    const nav = document.querySelector('nav.nav'); if (nav) nav.innerHTML = ''; const bb = document.querySelector('nav.bottombar'); if (bb) bb.innerHTML = '';
    const pl = (navigator.language || 'en').toLowerCase(); wiz.lang = pl.startsWith('ru') ? 'ru' : 'en'; wiz.step = 0; if (opts.cancellable) wiz.lang = NC.i18n.lang;
    const ld = document.getElementById('loading'); if (ld) ld.remove();
    return new Promise((res) => { wiz.resolve = (r) => { document.body.classList.remove('wizard'); res(r); }; renderWizard(); });
  }

  NC.setupUI = { settingsSections, runWizard, validCurrency, validLocale, contrastNote };
})(globalThis.NC = globalThis.NC || {});
