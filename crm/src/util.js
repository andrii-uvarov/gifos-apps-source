/* Nano CRM — utilities: safe HTML templating, dates, formatting, downloads. */
(function (NC) {
  'use strict';

  // ---------- Safe HTML ----------
  class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
  const raw = (s) => new Raw(String(s));
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"'`]/g, (c) => ESC[c]); }
  function renderVal(v) {
    if (v instanceof Raw) return v.s;
    if (Array.isArray(v)) return v.map(renderVal).join('');
    if (v == null || v === false) return '';
    return esc(v);
  }
  /** Tagged template: every interpolation is escaped unless it is Raw (from html`` or raw()). */
  function html(strings, ...vals) {
    let out = strings[0];
    for (let i = 0; i < vals.length; i++) out += renderVal(vals[i]) + strings[i + 1];
    return new Raw(out);
  }

  // ---------- Safe links ----------
  function safeUrl(u) {
    u = String(u || '').trim();
    if (!u) return '';
    if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
    return /^https?:\/\//i.test(u) ? u : '';
  }
  function telHref(p) { const d = String(p || '').replace(/[^0-9+*#,]/g, ''); return d ? 'tel:' + d : ''; }
  function mailHref(e) {
    e = String(e || '').trim();
    return /^[^\s@<>"]+@[^\s@<>"]+$/.test(e) ? 'mailto:' + encodeURIComponent(e).replace(/%40/g, '@') : '';
  }

  // ---------- IDs ----------
  const B32 = '0123456789abcdefghjkmnpqrstvwxyz';
  function rand(n) {
    const a = new Uint8Array(n);
    (globalThis.crypto && crypto.getRandomValues) ? crypto.getRandomValues(a) : a.forEach((_, i) => { a[i] = Math.random() * 256; });
    let s = ''; for (const b of a) s += B32[b & 31]; return s;
  }
  /** Time-sortable id, ULID-like: prefix_<10 time chars><10 random chars> */
  function newId(prefix) {
    let t = Date.now(); let ts = '';
    for (let i = 0; i < 10; i++) { ts = B32[t % 32] + ts; t = Math.floor(t / 32); }
    return prefix + '_' + ts + rand(10);
  }

  // ---------- Dates ----------
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  function localDate(d = new Date()) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function nowIso() { return new Date().toISOString(); }
  function addDays(ymd, n) {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(y, m - 1, d + n);
    return localDate(dt);
  }
  function parseYmd(ymd) { const [y, m, d] = String(ymd).split('-').map(Number); return new Date(y, m - 1, d); }
  function isYmd(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
  // Formatting follows the workspace config (locale, currency, date format); see setFormat().
  const fmt = { locale: undefined, currency: 'USD', dateFormat: 'medium' };
  const DATE_OPTS = { short: { year: '2-digit', month: 'numeric', day: 'numeric' }, medium: { year: 'numeric', month: 'short', day: 'numeric' }, long: { year: 'numeric', month: 'long', day: 'numeric' } };
  function fmtDate(ymd) {
    if (!ymd) return '';
    if (!isYmd(ymd)) return fmtDateTime(ymd);
    if (fmt.dateFormat === 'iso') return ymd;
    return parseYmd(ymd).toLocaleDateString(fmt.locale, DATE_OPTS[fmt.dateFormat] || DATE_OPTS.medium);
  }
  function fmtDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso); if (isNaN(d)) return String(iso);
    if (fmt.dateFormat === 'iso') return localDate(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    return d.toLocaleString(fmt.locale, Object.assign({}, DATE_OPTS[fmt.dateFormat] || DATE_OPTS.medium, { hour: 'numeric', minute: '2-digit' }));
  }
  function daysBetween(fromYmd, toYmd) { return Math.round((parseYmd(toYmd) - parseYmd(fromYmd)) / 86400000); }
  function relDays(iso) {
    if (!iso) return NC.t('never');
    const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
    if (days <= 0) return NC.t('today');
    return NC.tp('{n} day ago|{n} days ago', days);
  }
  /** Convert a Zoho-style local datetime "2025-03-02 10:15:00" (or ISO) to UTC ISO. Returns null if unparseable. */
  function toUtcIso(s) {
    s = String(s || '').trim(); if (!s) return null;
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).toISOString();
    const d = new Date(s); return isNaN(d) ? null : d.toISOString();
  }
  /** Normalize various date inputs to YYYY-MM-DD, or null. */
  function toYmd(s) {
    s = String(s || '').trim(); if (!s) return null;
    const ok = (y, mo, d) => { const x = new Date(+y, mo - 1, d); return x.getFullYear() === +y && x.getMonth() === mo - 1 && x.getDate() === +d ? y + '-' + pad(+mo) + '-' + pad(+d) : null; };
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return ok(m[1], +m[2], +m[3]);
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // US M/D/YYYY
    if (m) return ok(m[3], +m[1], +m[2]);
    if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(s)) return null;
    const d = new Date(s); return isNaN(d) ? null : localDate(d);
  }

  // ---------- Formatting ----------
  let moneyFmt = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  let numFmt = new Intl.NumberFormat(undefined);
  /** Money in the workspace currency (the stored key stays `amount_usd` for compatibility; it is only a name). */
  const money = (n) => moneyFmt.format(Number(n) || 0);
  const usd = money;
  const num = (n) => numFmt.format(Number(n) || 0);
  function setFormat(o) {
    if (o.locale !== undefined) fmt.locale = o.locale || undefined;
    if (o.currency) fmt.currency = o.currency;
    if (o.dateFormat) fmt.dateFormat = o.dateFormat;
    try { moneyFmt = new Intl.NumberFormat(fmt.locale, { style: 'currency', currency: fmt.currency, maximumFractionDigits: 0 }); } catch (e) { moneyFmt = new Intl.NumberFormat(fmt.locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }); }
    try { numFmt = new Intl.NumberFormat(fmt.locale); } catch (e) { numFmt = new Intl.NumberFormat(undefined); }
  }
  const currencyCode = () => fmt.currency;
  function plural(n, word, pl) { return n + ' ' + (n === 1 ? word : (pl || word + 's')); }
  function norm(s) { return String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); }
  function fullName(c) { return c ? [c.first_name, c.last_name].filter(Boolean).join(' ') : ''; }

  // ---------- Download ----------
  function download(filename, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  function readFileText(file) {
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsText(file, 'utf-8'); });
  }

  /** Stable JSON (sorted keys) — used for hashing/comparison. */
  function stableStringify(v) {
    if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
    return JSON.stringify(v === undefined ? null : v);
  }
  /** cyrb53 — fast non-crypto hash, returned as hex. Good enough for "is this data identical?" fingerprints. */
  function hash(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }
  const clone = (o) => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));
  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

  NC.util = { Raw, raw, esc, html, safeUrl, telHref, mailHref, newId, localDate, nowIso, addDays, parseYmd, isYmd, fmtDate, fmtDateTime,
    daysBetween, relDays, toUtcIso, toYmd, usd, money, num, setFormat, currencyCode, fmt, plural, norm, fullName, download, readFileText, stableStringify, hash, clone, debounce, pad };
})(globalThis.NC = globalThis.NC || {});
