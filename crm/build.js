#!/usr/bin/env node
/* Build the CRM into one self-contained HTML file: dist/nano-crm.html
 * Usage: node build.js
 * Inlines CSS + JS, computes the CSP script hash, and refuses to build if anything references a network URL in code. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SRC = path.join(__dirname, 'src');
const OUT = path.join(__dirname, 'dist', 'nano-crm.html');
// Order matters: later modules use earlier ones.
const JS_FILES = ['util.js', 'i18n.js', 'i18n/en.js', 'i18n/ru.js', 'storage.js', 'config.js', 'theme.js', 'schema.js', 'csv.js', 'backup.js', 'ics.js', 'importer.js', 'reports.js',
  'workspace.js', 'ui.js', 'nav.js', 'views-setup.js', 'views-records.js', 'views-custom.js', 'views-workspaces.js', 'views-work.js', 'views-import.js', 'views-reports.js', 'views-app.js', 'main.js'];

function build() {
  const present = JS_FILES.filter((f) => fs.existsSync(path.join(SRC, f)));
  const js = present.map((f) => '/* ==== ' + f + ' ==== */\n' + fs.readFileSync(path.join(SRC, f), 'utf8')).join('\n');
  const css = fs.readFileSync(path.join(SRC, 'styles.css'), 'utf8');
  if (/<\/script/i.test(js) || /<!--/.test(js)) throw new Error('JS must not contain "</script" or "<!--"');
  // Guard against accidental network use. data: and blob: are fine; links the USER clicks (mailto/tel/website) are built at runtime.
  const banned = js.match(/\b(fetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|new\s+Image\s*\(|\beval\s*\(|new\s+Function\s*\()/g);
  if (banned) throw new Error('Banned API in JS: ' + [...new Set(banned)].join(', '));
  const urls = (js + css).match(/https?:\/\/[^\s'"`)]+/g) || [];
  const allowed = urls.filter((u) => !/^https?:\/\/$/.test(u));
  if (allowed.length) throw new Error('Hard-coded URLs found (no network allowed): ' + allowed.join(', '));

  const hash = crypto.createHash('sha256').update(js, 'utf8').digest('base64');
  let html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
  html = html.replace('%%SCRIPT_HASH%%', () => 'sha256-' + hash).replace('%%CSS%%', () => css).replace('%%JS%%', () => js);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, html);
  console.log('Built ' + path.relative(process.cwd(), OUT) + ' (' + (html.length / 1024).toFixed(0) + ' KB) from ' + present.join(', '));
}
build();
