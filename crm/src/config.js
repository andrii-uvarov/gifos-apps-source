/* CRM — workspace config (one record id "config" in the workspace's `config` collection) and templates.
 * Holds everything that makes a workspace "its own": names, logo, colors, currency, locale, language, owners,
 * catalog, pipelines + stages, picklists, custom fields, custom record types, modules, labels, built-in field visibility.
 * Runtime state (last backup time, remembered import mappings) stays in the `settings` record. */
(function (NC) {
  'use strict';
  const U = NC.util;
  const FORMAT = 'crm-workspace-config/1';
  const FORMAT_MAJOR = 1;

  const NANO_STAGES = [['st_lead', 'Lead', 10, 'open'], ['st_qualified', 'Qualified', 25, 'open'], ['st_trial', 'Trial/Samples', 40, 'open'], ['st_proposal', 'Proposal', 60, 'open'],
    ['st_negotiation', 'Negotiation', 80, 'open'], ['st_won', 'Won', 100, 'won'], ['st_lost', 'Lost', 0, 'lost']];
  const stagesOf = (rows) => rows.map(([id, name, probability, kind]) => ({ id, name, probability, kind }));
  const NANO_PICKLISTS = {
    account_types: ['Grower', 'Distributor', 'Lab/Research', 'Retailer', 'Other'],
    account_statuses: ['Prospect', 'Active', 'Inactive', 'Lost'],
    contact_roles: ['Decision maker', 'Agronomist', 'Buyer', 'Technical', 'Other'],
    deal_sources: ['Referral', 'Event/Trade show', 'Inbound', 'Outbound', 'Distributor', 'Other'],
    task_types: ['Call', 'Email', 'Meeting', 'Sample shipment', 'Follow-up', 'Other'],
    priorities: ['Low', 'Normal', 'High'],
    trial_statuses: ['Planned', 'In progress', 'Completed', 'Cancelled'],
    note_kinds: ['Note', 'Call log', 'Email log', 'Meeting log', 'Stage change', 'System'],
    crops: ['Almonds', 'Citrus', 'Corn', 'Cotton', 'Grapes', 'Lettuce', 'Potatoes', 'Soybeans', 'Tomatoes', 'Wheat'],
  };

  /** Seed values per language. Stage names, picklist values and catalog labels are data: stored as entered, never translated
   * at runtime. Priorities, note kinds and the task type "Follow-up" are system values (stored in English, shown translated). */
  const SEED = {
    en: {
      blankStages: [['st_lead', 'Lead', 10, 'open'], ['st_qualified', 'Qualified', 25, 'open'], ['st_proposal', 'Proposal', 50, 'open'], ['st_negotiation', 'Negotiation', 75, 'open'], ['st_won', 'Won', 100, 'won'], ['st_lost', 'Lost', 0, 'lost']],
      nanoStages: NANO_STAGES, pipeline: 'Sales', catalogLabel: 'Product', owner: 'Me',
      blankPick: { account_types: ['Customer', 'Prospect', 'Partner', 'Supplier', 'Other'], account_statuses: ['Prospect', 'Active', 'Inactive', 'Lost'], contact_roles: ['Decision maker', 'Buyer', 'Technical', 'Other'],
        deal_sources: ['Referral', 'Event/Trade show', 'Inbound', 'Outbound', 'Partner', 'Other'], task_types: ['Call', 'Email', 'Meeting', 'Follow-up', 'Other'], trial_statuses: ['Planned', 'In progress', 'Completed', 'Cancelled'], crops: [] },
      nanoPick: NANO_PICKLISTS, productDesc: 'Liquid nano-delivery biostimulant.',
    },
    ru: {
      blankStages: [['st_lead', 'Лид', 10, 'open'], ['st_qualified', 'Квалификация', 25, 'open'], ['st_proposal', 'Предложение', 50, 'open'], ['st_negotiation', 'Переговоры', 75, 'open'], ['st_won', 'Успешно', 100, 'won'], ['st_lost', 'Проиграна', 0, 'lost']],
      nanoStages: [['st_lead', 'Лид', 10, 'open'], ['st_qualified', 'Квалификация', 25, 'open'], ['st_trial', 'Испытание/образцы', 40, 'open'], ['st_proposal', 'Предложение', 60, 'open'],
        ['st_negotiation', 'Переговоры', 80, 'open'], ['st_won', 'Успешно', 100, 'won'], ['st_lost', 'Проиграна', 0, 'lost']],
      pipeline: 'Продажи', catalogLabel: 'Продукт', owner: 'Я',
      blankPick: { account_types: ['Клиент', 'Потенциальный клиент', 'Партнёр', 'Поставщик', 'Другое'], account_statuses: ['Потенциальный', 'Активный', 'Неактивный', 'Потерян'], contact_roles: ['Принимает решение', 'Закупщик', 'Технический специалист', 'Другое'],
        deal_sources: ['Рекомендация', 'Выставка/мероприятие', 'Входящий', 'Исходящий', 'Партнёр', 'Другое'], task_types: ['Звонок', 'Письмо', 'Встреча', 'Повторный контакт', 'Другое'], trial_statuses: ['Запланировано', 'Идёт', 'Завершено', 'Отменено'], crops: [] },
      nanoPick: { account_types: ['Хозяйство', 'Дистрибьютор', 'Лаборатория/наука', 'Розница', 'Другое'], account_statuses: ['Потенциальный', 'Активный', 'Неактивный', 'Потерян'],
        contact_roles: ['Принимает решение', 'Агроном', 'Закупщик', 'Технический специалист', 'Другое'], deal_sources: ['Рекомендация', 'Выставка/мероприятие', 'Входящий', 'Исходящий', 'Дистрибьютор', 'Другое'],
        task_types: ['Звонок', 'Письмо', 'Встреча', 'Отправка образцов', 'Повторный контакт', 'Другое'], trial_statuses: ['Запланировано', 'Идёт', 'Завершено', 'Отменено'],
        crops: ['Миндаль', 'Цитрусовые', 'Кукуруза', 'Хлопок', 'Виноград', 'Салат', 'Картофель', 'Соя', 'Томаты', 'Пшеница'] },
      productDesc: 'Жидкий биостимулятор с нанодоставкой.',
    },
  };
  const SYSTEM_PICKLISTS = { priorities: ['Low', 'Normal', 'High'], note_kinds: ['Note', 'Call log', 'Email log', 'Meeting log', 'Stage change', 'System'] };
  const seed = (lang) => SEED[lang] || SEED.en;

  function base(over, lang) {
    const S = seed(lang);
    return Object.assign({
      id: 'config', config_format: FORMAT, workspace_id: null, template: 'blank',
      app_name: 'CRM', company_name: '', logo: null, theme: { accent: '#1f5f3f', mode: 'auto' },
      currency: 'USD', locale: '', date_format: 'medium', language: lang === 'ru' ? 'ru' : 'en',
      owners: [S.owner], default_owner: S.owner,
      catalog: { label: S.catalogLabel, allow_both: false, default_item: null, items: [] },
      pipelines: [{ id: 'pipe_default', name: S.pipeline, stages: stagesOf(S.blankStages) }],
      picklists: Object.assign(U.clone(S.blankPick), U.clone(SYSTEM_PICKLISTS)),
      custom_fields: { accounts: [], contacts: [], deals: [], tasks: [], trials: [] },
      custom_types: [],
      modules: { trials: false, reports: true, calendar_ics: true },
      labels: {},
      builtin_fields: { 'accounts.crops': { visible: false }, 'accounts.acreage': { visible: false }, 'trials.crop': { visible: false } },
    }, over || {});
  }

  /** Templates: (lang) => config. `info` gives the wizard its name and description (translated at display time). */
  const TEMPLATES = {
    'agriculture-nano': (lang) => { const S = seed(lang); return base({
      template: 'agriculture-nano', app_name: 'Nano CRM', company_name: 'Nano Ag Delivery', owners: ['Andrii'], default_owner: 'Andrii',
      catalog: { label: S.catalogLabel, allow_both: true, default_item: null, items: [{ id: 'prod_boreal', name: 'Boreal', description: S.productDesc, active: true }, { id: 'prod_auranova', name: 'Auranova', description: S.productDesc, active: true }] },
      pipelines: [{ id: 'pipe_default', name: S.pipeline, stages: stagesOf(S.nanoStages) }],
      picklists: Object.assign(U.clone(S.nanoPick), U.clone(SYSTEM_PICKLISTS)),
      modules: { trials: true, reports: true, calendar_ics: true },
      builtin_fields: { 'accounts.crops': { visible: true }, 'accounts.acreage': { visible: true }, 'trials.crop': { visible: true } },
    }, lang); },
    blank: (lang) => base({}, lang),
    'real-estate': (lang) => { const R = lang === 'ru'; return base({
      template: 'real-estate', app_name: R ? 'CRM недвижимости' : 'Real Estate CRM',
      pipelines: [{ id: 'pipe_default', name: R ? 'Сделки' : 'Sales', stages: stagesOf(R
        ? [['st_new', 'Новый запрос', 10, 'open'], ['st_viewing', 'Просмотр', 30, 'open'], ['st_offer', 'Предложение', 60, 'open'], ['st_contract', 'Договор', 85, 'open'], ['st_won', 'Закрыта', 100, 'won'], ['st_lost', 'Проиграна', 0, 'lost']]
        : [['st_new', 'New inquiry', 10, 'open'], ['st_viewing', 'Viewing', 30, 'open'], ['st_offer', 'Offer', 60, 'open'], ['st_contract', 'Under contract', 85, 'open'], ['st_won', 'Closed', 100, 'won'], ['st_lost', 'Lost', 0, 'lost']]) }],
      picklists: Object.assign(U.clone(seed(lang).blankPick), U.clone(SYSTEM_PICKLISTS), R
        ? { account_types: ['Покупатель', 'Продавец', 'Арендатор', 'Арендодатель', 'Инвестор', 'Другое'], deal_sources: ['Рекомендация', 'Сайт', 'Портал', 'Вывеска', 'Повторный клиент', 'Другое'], task_types: ['Звонок', 'Письмо', 'Просмотр', 'Повторный контакт', 'Другое'] }
        : { account_types: ['Buyer', 'Seller', 'Tenant', 'Landlord', 'Investor', 'Other'], deal_sources: ['Referral', 'Website', 'Listing portal', 'Signboard', 'Repeat client', 'Other'], task_types: ['Call', 'Email', 'Viewing', 'Follow-up', 'Other'] }),
      labels: { accounts: R ? { one: 'Клиент', few: 'Клиента', many: 'Клиентов', title: 'Клиенты' } : { one: 'Client', many: 'Clients' } },
      custom_types: [{ id: 'ct_properties', label_one: R ? 'Объект' : 'Property', ...(R ? { label_few: 'Объекта' } : {}), label_many: R ? 'Объектов' : 'Properties', label_title: R ? 'Объекты' : 'Properties', icon: '🏠', is_pipeline: false, pipeline_id: 'pipe_default', enabled: true }],
      custom_fields: { accounts: [], contacts: [], deals: [], tasks: [], trials: [], ct_properties: [
        { id: 'cf_address', label: R ? 'Адрес' : 'Address', type: 'text', required: false, show_in_list: true, filterable: false, searchable: true, reportable: false },
        { id: 'cf_price', label: R ? 'Цена' : 'Price', type: 'money', required: false, show_in_list: true, filterable: false, searchable: false, reportable: false },
        { id: 'cf_status', label: R ? 'Статус' : 'Status', type: 'select', options: R ? ['В продаже', 'Под задатком', 'Продан', 'Снят'] : ['Available', 'Under offer', 'Sold', 'Withdrawn'], required: false, show_in_list: true, filterable: true, searchable: false, reportable: true }] },
    }, lang); },
    services: (lang) => { const R = lang === 'ru'; return base({
      template: 'services', app_name: R ? 'CRM агентства' : 'Agency CRM',
      pipelines: [{ id: 'pipe_default', name: R ? 'Продажи' : 'Sales', stages: stagesOf(R
        ? [['st_lead', 'Лид', 10, 'open'], ['st_discovery', 'Выявление потребностей', 25, 'open'], ['st_proposal', 'Предложение', 50, 'open'], ['st_negotiation', 'Переговоры', 75, 'open'], ['st_won', 'Успешно', 100, 'won'], ['st_lost', 'Проиграна', 0, 'lost']]
        : [['st_lead', 'Lead', 10, 'open'], ['st_discovery', 'Discovery', 25, 'open'], ['st_proposal', 'Proposal', 50, 'open'], ['st_negotiation', 'Negotiation', 75, 'open'], ['st_won', 'Won', 100, 'won'], ['st_lost', 'Lost', 0, 'lost']]) }],
      catalog: { label: R ? 'Услуга' : 'Service', allow_both: false, default_item: null, items: (R ? ['Консалтинг', 'Дизайн', 'Разработка', 'Сопровождение'] : ['Consulting', 'Design', 'Development', 'Support']).map((n, i) => ({ id: 'svc_' + (i + 1), name: n, description: '', active: true })) },
      custom_fields: { accounts: [], contacts: [], tasks: [], trials: [], deals: [
        { id: 'cf_project_type', label: R ? 'Тип проекта' : 'Project type', type: 'select', options: R ? ['Разовый проект', 'Абонемент', 'Консультация'] : ['One-off project', 'Retainer', 'Consulting'], required: false, show_in_list: true, filterable: true, searchable: false, reportable: true },
        { id: 'cf_retainer', label: R ? 'Абонемент в месяц' : 'Monthly retainer', type: 'money', required: false, show_in_list: false, filterable: false, searchable: false, reportable: false }] },
    }, lang); },
    distribution: (lang) => { const R = lang === 'ru'; return base({
      template: 'distribution', app_name: R ? 'CRM дистрибуции' : 'Distribution CRM',
      pipelines: [{ id: 'pipe_default', name: R ? 'Продажи' : 'Sales', stages: stagesOf(R
        ? [['st_lead', 'Лид', 10, 'open'], ['st_pricelist', 'Отправлен прайс', 25, 'open'], ['st_first_order', 'Первый заказ', 50, 'open'], ['st_repeat', 'Повторные заказы', 80, 'open'], ['st_won', 'Успешно', 100, 'won'], ['st_lost', 'Проиграна', 0, 'lost']]
        : [['st_lead', 'Lead', 10, 'open'], ['st_pricelist', 'Price list sent', 25, 'open'], ['st_first_order', 'First order', 50, 'open'], ['st_repeat', 'Repeat customer', 80, 'open'], ['st_won', 'Won', 100, 'won'], ['st_lost', 'Lost', 0, 'lost']]) }],
      picklists: Object.assign(U.clone(seed(lang).blankPick), U.clone(SYSTEM_PICKLISTS), { account_types: R ? ['Дистрибьютор', 'Розница', 'Конечный покупатель', 'Другое'] : ['Distributor', 'Retailer', 'End customer', 'Other'] }),
      custom_types: [{ id: 'ct_orders', label_one: R ? 'Заказ' : 'Order', ...(R ? { label_few: 'Заказа' } : {}), label_many: R ? 'Заказов' : 'Orders', label_title: R ? 'Заказы' : 'Orders', icon: '📦', is_pipeline: false, pipeline_id: 'pipe_default', enabled: true }],
      custom_fields: { accounts: [], contacts: [], deals: [], tasks: [], trials: [], ct_orders: [
        { id: 'cf_order_number', label: R ? 'Номер заказа' : 'Order number', type: 'text', required: false, show_in_list: true, filterable: false, searchable: true, reportable: false },
        { id: 'cf_amount', label: R ? 'Сумма' : 'Amount', type: 'money', required: false, show_in_list: true, filterable: false, searchable: false, reportable: false },
        { id: 'cf_order_date', label: R ? 'Дата заказа' : 'Order date', type: 'date', required: false, show_in_list: true, filterable: false, searchable: false, reportable: false }] },
    }, lang); },
  };
  const TEMPLATE_INFO = [
    { id: 'blank', name: 'Blank', desc: 'Generic sales pipeline, no catalog, no industry fields. Good for any company.' },
    { id: 'agriculture-nano', name: 'Agriculture (Nano Ag)', desc: 'Exactly the Nano CRM setup: Boreal and Auranova, a Trial/Samples stage, crops and field trials.' },
    { id: 'real-estate', name: 'Real estate', desc: 'Clients and Properties (address, price, status); stages from first inquiry to closing.' },
    { id: 'services', name: 'Services / agency', desc: 'A catalog of services; deals with project type and monthly retainer.' },
    { id: 'distribution', name: 'Distribution', desc: 'Distributors, retailers and end customers; Orders with number, amount and date.' },
  ];

  /** Build the config of a legacy (schema 1) Nano database from its settings + products records. Keeps product ids. */
  function fromLegacy(settings, products) {
    const c = TEMPLATES['agriculture-nano']();
    if (settings) {
      if (Array.isArray(settings.stages) && settings.stages.length) {
        const known = Object.fromEntries(NANO_STAGES.map(([id, name]) => [name, id]));
        const used = new Set();
        c.pipelines[0].stages = settings.stages.map((s) => {
          let id = known[s.name] || 'st_' + U.norm(s.name).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'st_x';
          while (used.has(id)) id += '_2'; used.add(id);
          return { id, name: s.name, probability: s.probability, kind: s.kind };
        });
      }
      if (settings.picklists) c.picklists = Object.assign(c.picklists, U.clone(settings.picklists));
      if (settings.default_owner) { c.default_owner = settings.default_owner; if (!c.owners.includes(settings.default_owner)) c.owners = [settings.default_owner, ...c.owners.filter((o) => o !== 'Andrii')]; }
    }
    if (products && products.length) {
      c.catalog.items = products.slice().sort((a, b) => (a.name === 'Boreal' ? -1 : b.name === 'Boreal' ? 1 : 0))
        .map((p) => ({ id: p.id, name: p.name, description: p.description || '', active: p.active !== false }));
    }
    return c;
  }

  // ---------- Current workspace config ----------
  let override = null; // used during migration before storage holds a config
  function get() { return (NC.storage.has('config') && NC.storage.get('config', 'config')) || override || TEMPLATES['agriculture-nano'](); }
  async function save(patch) {
    const c = Object.assign(U.clone(get()), patch, { id: 'config', updated_at: U.nowIso() });
    await NC.storage.put('config', c); applyLocale(c); return c;
  }
  function validateFormat(c) {
    const m = String((c && c.config_format) || '').match(/^crm-workspace-config\/(\d+)/);
    if (!m) throw new Error(NC.t('This is not a CRM workspace config.'));
    if (Number(m[1]) > FORMAT_MAJOR) throw new Error(NC.t('This config was made by a newer version of the app (format {v}). Please update the app.', { v: c.config_format }));
    return true;
  }
  function applyLocale(c) {
    c = c || get();
    if (NC.i18n) NC.i18n.setLang(c.language || 'en');
    if (U.setFormat) U.setFormat({ currency: c.currency || 'USD', locale: c.locale || (c.language === 'ru' ? 'ru-RU' : undefined), dateFormat: c.date_format || 'medium' });
  }

  // ---------- Accessors ----------
  function pipelines() { return get().pipelines || []; }
  function pipeline(id) { const p = pipelines(); return p.find((x) => x.id === id) || p[0]; }
  function allStages() { const out = []; for (const p of pipelines()) for (const s of p.stages) out.push(Object.assign({ pipeline_id: p.id }, s)); return out; }
  function catalogItems(includeInactive) { const items = (get().catalog && get().catalog.items) || []; return includeInactive ? items : items.filter((i) => i.active !== false); }
  /** Choices for the deal/trial product field (active items, plus "Both" when allowed). */
  function productChoices(current) {
    const c = get(); const names = catalogItems().map((i) => i.name);
    if (c.catalog && c.catalog.allow_both && names.length > 1) names.push('Both');
    if (current && !names.includes(current)) names.push(current); // keep inactive/legacy values on old records
    return names;
  }
  function allProductNames() { const c = get(); const n = catalogItems(true).map((i) => i.name); if (c.catalog && c.catalog.allow_both) n.push('Both'); return n; }
  function moduleOn(m) { const mods = get().modules || {}; return mods[m] !== false; }
  function fieldVisible(coll, key) { const b = (get().builtin_fields || {})[coll + '.' + key]; return !b || b.visible !== false; }
  function customType(id) { return (get().custom_types || []).find((t) => t.id === id); }

  NC.config = { FORMAT, TEMPLATES, TEMPLATE_INFO, SYSTEM_PICKLISTS, NANO_STAGES, NANO_PICKLISTS, base, fromLegacy, get, save, validateFormat, applyLocale, pipelines, pipeline, allStages, catalogItems, productChoices, allProductNames,
    moduleOn, fieldVisible, customType, setOverride: (c) => { override = c; } };
})(globalThis.NC = globalThis.NC || {});
