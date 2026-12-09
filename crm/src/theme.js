/* CRM — brand look: accent color (with automatic contrast correction), light / dark / auto theme, favicon,
 * and safe logo handling (embedded data: URL only, 100 KB limit, SVG cleaned and shown only through <img>). */
(function (NC) {
  'use strict';
  const DEFAULT_ACCENT = '#1f5f3f';
  /** Preset accents; every one passes 4.5:1 with white text. */
  const PRESETS = [['#1f5f3f', 'Green'], ['#1d4e89', 'Blue'], ['#5b3cc4', 'Violet'], ['#a3124d', 'Raspberry'], ['#b3261e', 'Red'], ['#9a4a00', 'Amber'], ['#0b6e6e', 'Teal'], ['#37474f', 'Slate']];
  const SVG_NS = 'http' + '://www.w3.org/2000/svg'; // XML namespace name, not a network address
  const LIGHT_CARD = '#ffffff'; const DARK_CARD = '#1b221e'; const DARK_BG = '#121714';

  // ---------- Color math (sRGB, WCAG 2 contrast) ----------
  function parseHex(h) {
    const m = String(h || '').trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i); if (!m) return null;
    let x = m[1]; if (x.length === 3) x = x.split('').map((c) => c + c).join('');
    return [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16)];
  }
  const toHex = (rgb) => '#' + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  const normHex = (h) => { const p = parseHex(h); return p ? toHex(p) : null; };
  function mix(a, b, t) { const A = parseHex(a); const B = parseHex(b); return toHex(A.map((v, i) => v + (B[i] - v) * t)); }
  function luminance(h) { const c = parseHex(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
  function contrast(a, b) { const x = luminance(a); const y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  /** Move `color` toward `toward` in small steps until it reaches `ratio` against `against`. */
  function ensure(color, against, ratio, toward) { let c = color; for (let i = 0; i < 24 && contrast(c, against) < ratio; i++) c = mix(c, toward, 0.08); return c; }

  /** Derive the light and dark palettes from one accent. */
  function derive(accent) {
    const a = normHex(accent) || DEFAULT_ACCENT;
    const brand = ensure(a, LIGHT_CARD, 4.5, '#000000');
    const light = { '--brand': brand, '--brand-2': mix(brand, '#ffffff', 0.18), '--brand-soft': mix(a, '#ffffff', 0.9), '--on-brand': '#ffffff', '--topbar-bg': brand, '--on-topbar': '#ffffff' };
    const dBrand = ensure(mix(a, '#ffffff', 0.35), DARK_CARD, 4.5, '#ffffff');
    const onDark = contrast('#0d1a12', dBrand) >= 4.5 ? '#0d1a12' : '#ffffff';
    const dark = { '--brand': dBrand, '--brand-2': mix(dBrand, '#ffffff', 0.2), '--brand-soft': mix(a, DARK_CARD, 0.78), '--on-brand': onDark, '--topbar-bg': mix(a, DARK_BG, 0.72), '--on-topbar': '#ffffff' };
    return { accent: a, light, dark, adjusted: brand !== a, contrastWhite: contrast(a, '#ffffff'), contrastUsed: contrast(brand, '#ffffff') };
  }

  // ---------- Apply to the page ----------
  function cssVars(o) { return Object.entries(o).map(([k, v]) => k + ': ' + v + ';').join(' '); }
  function apply(cfg) {
    cfg = cfg || NC.config.get();
    const theme = cfg.theme || {}; const mode = ['light', 'dark'].includes(theme.mode) ? theme.mode : 'auto';
    const root = document.documentElement;
    if (mode === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', mode);
    let el = document.getElementById('theme-vars');
    const accent = normHex(theme.accent) || DEFAULT_ACCENT;
    const p = derive(accent);
    const css = accent === DEFAULT_ACCENT ? '' // the built-in stylesheet already holds the default (Nano) look
      : ':root { ' + cssVars(p.light) + ' }\n:root[data-theme="dark"] { ' + cssVars(p.dark) + ' }\n@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ' + cssVars(p.dark) + ' } }';
    if (!el) { el = document.createElement('style'); el.id = 'theme-vars'; document.head.appendChild(el); }
    if (el.textContent !== css) el.textContent = css;
    const dark = mode === 'dark' || (mode === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = dark ? (accent === DEFAULT_ACCENT ? '#16251c' : p.dark['--topbar-bg']) : p.light['--topbar-bg'];
    setFavicon(cfg, p.light['--brand']);
  }
  let lastIcon = null;
  function setFavicon(cfg, color) {
    let href;
    if (cfg.logo) href = cfg.logo;
    else if (cfg.template === 'agriculture-nano' && normHex((cfg.theme || {}).accent || DEFAULT_ACCENT) === DEFAULT_ACCENT) href = null; // keep the built-in leaf icon
    else {
      const letter = (String(cfg.app_name || cfg.company_name || 'C').trim()[0] || 'C').toUpperCase().replace(/[<>&"']/g, '');
      const svg = "<svg xmlns='" + SVG_NS + "' viewBox='0 0 32 32'><rect width='32' height='32' rx='7' fill='" + color + "'/><text x='16' y='22.5' font-family='Arial,Helvetica,sans-serif' font-size='19' font-weight='700' text-anchor='middle' fill='#fff'>" + letter + '</text></svg>';
      href = 'data:image/svg+xml,' + encodeURIComponent(svg);
    }
    const link = document.querySelector('link[rel="icon"]'); if (!link) return;
    if (!lastIcon) lastIcon = link.getAttribute('href');
    const want = href || lastIcon; if (link.getAttribute('href') !== want) link.setAttribute('href', want);
  }

  // ---------- Logo ----------
  const LOGO_LIMIT = 100 * 1024;
  const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
  /** Remove scripts, event handlers, foreignObject and anything that could load an outside resource. Returns clean SVG text. */
  function sanitizeSvg(text) {
    // Neutralise event attributes before parsing: Chrome fires SVG load events even in a DOMParser document.
    const pre = String(text).replace(/([\s"'\/])on([a-z]+\s*=)/gi, '$1x-blocked-on$2');
    const doc = new DOMParser().parseFromString(pre, 'image/svg+xml');
    const svg = doc.documentElement;
    if (!svg || svg.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) throw new Error(NC.t('This SVG file could not be read.'));
    for (const bad of [...doc.querySelectorAll('script, foreignObject, iframe, object, embed, audio, video, handler, listener')]) bad.remove();
    const safeRef = (v) => /^\s*#/.test(v) || /^\s*data:image\/(png|jpe?g|webp|gif);base64,/i.test(v);
    for (const el of [svg, ...svg.querySelectorAll('*')]) {
      for (const at of [...el.attributes]) {
        const n = at.name.toLowerCase(); const v = at.value;
        if (n.startsWith('on') || n.startsWith('x-blocked-on')) el.removeAttribute(at.name);
        else if ((n === 'href' || n === 'xlink:href' || n === 'src') && !safeRef(v)) el.removeAttribute(at.name);
        else if (/url\s*\(/i.test(v) && !/url\(\s*['"]?#/i.test(v)) el.removeAttribute(at.name);
        else if (/javascript:/i.test(v)) el.removeAttribute(at.name);
      }
      if (el.nodeName.toLowerCase() === 'style') el.textContent = el.textContent.replace(/@import[^;]*;?/gi, '').replace(/url\(\s*(?!['"]?#)[^)]*\)/gi, 'none');
    }
    return new XMLSerializer().serializeToString(svg);
  }
  function utf8Base64(s) { const bytes = new TextEncoder().encode(s); let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(bin); }
  /** Read a user-chosen file into a logo data: URL, or throw a clear error. */
  async function readLogo(file) {
    const type = (file.type || '').toLowerCase() || (/\.svg$/i.test(file.name) ? 'image/svg+xml' : '');
    if (!LOGO_TYPES.includes(type)) throw new Error(NC.t('Use a PNG, JPEG, WebP or SVG image.'));
    let url;
    if (type === 'image/svg+xml') url = 'data:image/svg+xml;base64,' + utf8Base64(sanitizeSvg(await file.text()));
    else url = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(file); });
    return checkLogo(url);
  }
  /** Validate a logo data: URL (also used for logos arriving in imported configs and backups). */
  function checkLogo(url) {
    if (url == null || url === '') return null;
    const m = String(url).match(/^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,[A-Za-z0-9+/=]+$/);
    if (!m) throw new Error(NC.t('The logo must be an embedded PNG, JPEG, WebP or SVG image.'));
    if (url.length > LOGO_LIMIT) throw new Error(NC.t('The logo is {size} KB after encoding; the limit is 100 KB. Please use a smaller image.', { size: Math.ceil(url.length / 1024) }));
    if (m[1] === 'image/svg+xml') {
      const text = new TextDecoder().decode(Uint8Array.from(atob(url.split(',')[1]), (c) => c.charCodeAt(0)));
      const clean = sanitizeSvg(text); const again = 'data:image/svg+xml;base64,' + utf8Base64(clean);
      if (again.length > LOGO_LIMIT) throw new Error(NC.t('The logo is {size} KB after encoding; the limit is 100 KB. Please use a smaller image.', { size: Math.ceil(again.length / 1024) }));
      return again;
    }
    return url;
  }

  NC.theme = { DEFAULT_ACCENT, PRESETS, LOGO_LIMIT, parseHex, normHex, mix, contrast, derive, apply, sanitizeSvg, readLogo, checkLogo };
})(globalThis.NC = globalThis.NC || {});
