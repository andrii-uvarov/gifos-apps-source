/* CRM — internationalisation.
 * Keys are the English source text (gettext style): t('Delete {type}?', {type: 'deal'}).
 * Plurals: tp('{n} deal|{n} deals', n). English keys hold "one|other"; Russian values hold "one|few|many".
 * Dictionaries: NC.i18n.dict.en (overrides, normally empty) and NC.i18n.dict.ru (src/i18n/ru.js).
 * Record-type names come from the workspace config labels via label(type) / labelN(type, n). */
(function (NC) {
  'use strict';
  const dict = { en: {}, ru: {} };
  let lang = 'en';
  const missing = new Set();
  const CAT = { en: { one: 0, other: 1 }, ru: { one: 0, few: 1, many: 2, other: 2 } };
  const rules = {};
  function pr(l) { return rules[l] || (rules[l] = new Intl.PluralRules(l)); }

  function fill(s, params) {
    if (!params) return s;
    return s.replace(/\{(\w+)\}/g, (m, k) => (params[k] !== undefined && params[k] !== null ? String(params[k]) : m));
  }
  function lookup(key) {
    const d = dict[lang] || {};
    if (Object.prototype.hasOwnProperty.call(d, key)) return d[key];
    if (lang !== 'en') missing.add(key);
    return Object.prototype.hasOwnProperty.call(dict.en, key) ? dict.en[key] : key;
  }
  /** Translate. */
  function t(key, params) { return fill(lookup(key), params); }
  /** Pick the plural form index for n in the current language. */
  function formIndex(n, l) { const c = pr(l || lang).select(Number(n) || 0); const m = CAT[l || lang] || CAT.en; return c in m ? m[c] : m.other; }
  /** Plural translate: key "one|other" (English). */
  function tp(key, n, params) {
    const forms = lookup(key).split('|');
    const i = Math.min(formIndex(n, Object.prototype.hasOwnProperty.call(dict[lang] || {}, key) ? lang : 'en'), forms.length - 1);
    return fill(forms[i], Object.assign({ n: NC.util ? NC.util.num(n) : n }, params));
  }

  // Record type labels (from workspace config; defaults per language)
  const DEFAULT_LABELS = {
    en: { accounts: ['Account', 'Accounts'], contacts: ['Contact', 'Contacts'], deals: ['Deal', 'Deals'], tasks: ['Task', 'Tasks'], notes: ['Note', 'Notes'], trials: ['Field trial', 'Field trials'], products: ['Product', 'Products'] },
    ru: { accounts: ['Компания', 'Компании', 'Компаний'], contacts: ['Контакт', 'Контакта', 'Контактов'], deals: ['Сделка', 'Сделки', 'Сделок'], tasks: ['Задача', 'Задачи', 'Задач'], notes: ['Заметка', 'Заметки', 'Заметок'], trials: ['Полевое испытание', 'Полевых испытания', 'Полевых испытаний'], products: ['Продукт', 'Продукта', 'Продуктов'] },
  };
  // Russian list headings use nominative plural, which differs from the genitive "many" form.
  const RU_PLURAL_TITLE = { accounts: 'Компании', contacts: 'Контакты', deals: 'Сделки', tasks: 'Задачи', notes: 'Заметки', trials: 'Полевые испытания', products: 'Продукты' };
  function cfgLabel(type) { const c = NC.config && NC.config.get && NC.config.get(); return c && c.labels && c.labels[type]; }
  /** {one, many, few?} for a record type. */
  function defaultLabel(type) { const d = (DEFAULT_LABELS[lang] || DEFAULT_LABELS.en)[type] || [type, type, type]; return lang === 'ru' ? { one: d[0], few: d[1], many: d[2], title: RU_PLURAL_TITLE[type] || d[1] } : { one: d[0], few: null, many: d[1], title: d[1] }; }
  function label(type) {
    const c = cfgLabel(type);
    const def = defaultLabel(type);
    const ct = NC.config && NC.config.customType && NC.config.customType(type);
    if (c && (c.one || c.many || c.few || c.title)) {
      if (lang === 'ru') return { one: c.one || def.one, few: c.few || c.many || def.few, many: c.many || c.few || def.many, title: c.title || c.few || def.title };
      return { one: c.one || def.one, few: null, many: c.many || def.many, title: c.title || c.many || def.title };
    }
    if (ct) return { one: ct.label_one || ct.id, many: ct.label_many || ct.id, few: ct.label_few || ct.label_many, title: ct.label_title || ct.label_many || ct.id };
    return def;
  }
  /** "3 deals" with the right plural form of the (possibly renamed) record label. */
  function labelN(type, n) {
    const L = label(type); const i = formIndex(n);
    const w = lang === 'ru' ? [L.one, L.few || L.many, L.many][i] : (i === 0 ? L.one : L.many);
    return (NC.util ? NC.util.num(n) : n) + ' ' + lower(w);
  }
  const lower = (s) => String(s || '').toLocaleLowerCase(lang);

  NC.i18n = {
    dict, t, tp, label, labelN, defaultLabel, lower, formIndex, missing, DEFAULT_LABELS,
    get lang() { return lang; },
    setLang(l) { lang = dict[l] ? l : 'en'; if (typeof document !== 'undefined') document.documentElement.lang = lang; },
  };
  NC.t = t; NC.tp = tp;
})(globalThis.NC = globalThis.NC || {});
