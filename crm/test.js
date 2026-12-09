// Store-style checks for the GifOS port. No browser.
// The Playwright suites (tests/*.test.js) cover the CRM. This file covers the
// GIF, the manifest, and gifos.db (IndexedDB is off inside the sandbox).
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { packGifos, unpackGifos, iconGif, decodeGifFrame } = require('./gifpack.js');

const APP = __dirname;
let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS' : 'FAIL') + ' — ' + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra) : ''));
  if (!cond) failures++;
}

const manifest = JSON.parse(fs.readFileSync(path.join(APP, 'manifest.json'), 'utf8'));
check('appId crm, entry index.html, minBuild 947', manifest.appId === 'crm' && manifest.entry === 'index.html' && manifest.minBuild === 947 && manifest.gifos === '1.0');
check('db on, multiplayer off, no network', manifest.capabilities.db === true && manifest.capabilities.multiplayer === false && !manifest.capabilities.network && !manifest.capabilities.api);
check('every declared collection is private', Object.values(manifest.data).every((d) => d.visibility === 'private') && manifest.data['nano-crm__accounts'] && manifest.data['crm-workspaces__workspaces'] && manifest.data.__collections);
const listing = JSON.parse(fs.readFileSync(path.join(APP, 'listing.json'), 'utf8'));
check('listing author, MIT, categories, cover', listing.author.name === 'Andrii Uvarov' && listing.license === 'MIT' && listing.categories.includes('Productivity') && listing.categories.includes('Business') && listing.cover === 'screenshot.png' && !listing.gifUrl);
check('listing homepage is the public store directory', listing.homepage === 'https://github.com/nwcnwc/gifos-apps-source/tree/main/crm');
check('listing has no gif pin yet', listing.gifSha256 == null && listing.gifBytes == null);
const help = fs.readFileSync(path.join(APP, 'help.md'), 'utf8');
check('help.md is present and skips OS chrome', help.length > 400 && !/\b(Invite|remix|Steal|Abilities)\b/.test(help) && /backup/i.test(help));

const icon = iconGif();
const decoded = decodeGifFrame(icon, 0);
check('icon is a 64×64 animated GIF with transparency', icon.toString('ascii', 0, 6) === 'GIF89a' && decoded.width === 64 && decoded.height === 64 && decoded.frames === 4 && decoded.indices.includes(0) && decoded.indices.includes(3), { frames: decoded.frames, w: decoded.width });

const html = '<!DOCTYPE html><title>CRM</title>';
const packed = packGifos(icon, { 'manifest.json': JSON.stringify(manifest), 'index.html': html, 'help.md': help, 'llms.txt': 'guide' });
const unpacked = unpackGifos(packed);
check('pack then unpack returns the same files', !!(unpacked && unpacked.version === 1 && unpacked.files['index.html'].toString() === html && unpacked.files['llms.txt'].toString() === 'guide' && unpacked.files['manifest.json'].toString().includes('"appId":"crm"')));
check('GIFOS block sits before the trailer', packed.includes(Buffer.from('GIFOS1.0GOS')) && packed[packed.length - 1] === 0x3b);
const hostOnly = unpackGifos(packed).host;
check('remix keeps .state by leaving non-app bytes alone', hostOnly[0] === 0x47 && !hostOnly.includes(Buffer.from('GIFOS1.0GOS')));

function boot(withGifos) {
  const sandbox = {
    console, queueMicrotask, Map, Set, Promise, Uint8Array,
    crypto: globalThis.crypto,
  };
  sandbox.globalThis = sandbox;
  if (withGifos) {
    const cols = new Map();
    sandbox.gifos = {
      db(name) {
        if (!cols.has(name)) cols.set(name, new Map());
        const m = cols.get(name);
        return {
          async getAll() { return [...m.values()].map((r) => JSON.parse(JSON.stringify(r))); },
          async get(id) { return m.has(id) ? JSON.parse(JSON.stringify(m.get(id))) : null; },
          async put(rec) { const c = JSON.parse(JSON.stringify(rec)); if (!c.id) c.id = name + '_' + (m.size + 1); m.set(c.id, c); return c; },
          async delete(id) { m.delete(id); return true; },
        };
      },
      cols,
    };
  }
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(APP, 'src', 'util.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(APP, 'src', 'storage.js'), 'utf8'), sandbox);
  return sandbox;
}

(async () => {
  const g = boot(true);
  const S = g.NC.storage;
  check('GifOS backend is selected when gifos.db exists', (await (async () => { await S.init(['accounts', 'deals'], { dbName: 'nano-crm' }); return S.backendKind === 'gifos.db' && S.onGifOS && S.dbName === 'nano-crm'; })()));
  await S.put('accounts', { id: 'acc_1', name: 'Northwind' });
  await S.put('deals', { id: 'deal_1', name: 'Spring', account_id: 'acc_1' });
  await S.init(['accounts'], { dbName: 'crm-ws-other' });
  check('a second workspace database does not see the first', S.backendKind === 'gifos.db' && S.count('accounts') === 0 && S.dbName === 'crm-ws-other');
  await S.put('accounts', { id: 'acc_9', name: 'Other Co' });
  await S.addCollections(['ct_properties']);
  await S.put('ct_properties', { id: 'p1', name: 'Lot 4' });
  await S.init(['accounts', 'deals'], { dbName: 'nano-crm' });
  check('switching back restores the first workspace', S.get('accounts', 'acc_1').name === 'Northwind' && S.get('deals', 'deal_1').name === 'Spring' && !S.has('ct_properties'));
  check('peek counts records and misses empty stores', (await S.peek('nano-crm', 'accounts')) === 1 && (await S.peek('nano-crm', 'settings')) === 0 && (await S.peek('missing-db', 'accounts')) === 0);
  await S.registry.put({ id: 'ws_a', name: 'Northwind', db_name: 'nano-crm' });
  await S.registry.setMeta('current', 'ws_a');
  check('registry survives on gifos.db', (await S.registry.list()).length === 1 && (await S.registry.getMeta('current')) === 'ws_a');
  await S.deleteDatabase('crm-ws-other');
  await S.init(['accounts', 'ct_properties'], { dbName: 'crm-ws-other' });
  check('deleteDatabase drops that workspace only', S.count('accounts') === 0 && S.count('ct_properties') === 0);
  await S.init(['accounts'], { dbName: 'nano-crm' });
  check('the other workspace is still there after a delete', S.get('accounts', 'acc_1').name === 'Northwind' && (await S.registry.get('ws_a')).name === 'Northwind');

  // A real second workspace uses workspace.js's database name: 'crm-' + id with '_' turned into '-'.
  // That name is not in manifest.data. The guide still allows it: an undeclared collection does
  // not sync, and private is the default. Isolation is per collection, not per declaration.
  const secondId = 'ws_second';
  const secondDb = 'crm-' + secondId.replace(/_/g, '-');
  check('second workspace db name matches workspace.js', secondDb === 'crm-ws-second');
  await S.registry.put({ id: secondId, name: 'Second Co', db_name: secondDb, template: 'blank' });
  await S.init(['accounts', 'deals', 'config'], { dbName: secondDb });
  await S.put('accounts', { id: 'acc_second', name: 'Only in the second workspace' });
  await S.put('config', { id: 'workspace', company_name: 'Second Co' });
  const secondKey = secondDb + '__accounts';
  const secondNames = [...g.gifos.cols.get(secondKey).values()].map((r) => r.name);
  const firstNames = [...g.gifos.cols.get('nano-crm__accounts').values()].map((r) => r.name);
  check('second workspace writes an undeclared collection', manifest.data[secondKey] == null && secondNames.join() === 'Only in the second workspace', secondNames);
  check('second workspace does not appear in the first', firstNames.includes('Northwind') && !firstNames.includes('Only in the second workspace'), firstNames);
  await S.init(['accounts', 'deals'], { dbName: 'nano-crm' });
  check('reopening the first workspace hides the second', S.list('accounts').map((a) => a.id).sort().join() === 'acc_1' && !S.get('accounts', 'acc_second'));
  await S.init(['accounts', 'config'], { dbName: secondDb });
  check('reopening the second workspace hides the first', S.get('accounts', 'acc_second').name === 'Only in the second workspace' && !S.get('accounts', 'acc_1') && S.get('config', 'workspace').company_name === 'Second Co');
  await S.init(['accounts'], { dbName: 'nano-crm' });

  const keys = [...g.gifos.cols.keys()];
  check('collection names are db__store and the defaults are declared private', keys.includes('nano-crm__accounts') && keys.includes('crm-ws-second__accounts') && keys.includes('crm-workspaces__workspaces') && keys.includes('__collections') && manifest.data['nano-crm__accounts'].visibility === 'private' && !manifest.data['crm-ws-second__accounts']);

  const plain = boot(false);
  await plain.NC.storage.init(['accounts'], { dbName: 'nano-crm' });
  check('outside GifOS, with no IndexedDB, storage falls back to memory', plain.NC.storage.backendKind === 'memory' && plain.NC.storage.onGifOS === false);

  // Option (a): the store builds the GIF from this directory. No committed GIF, no gifUrl.
  const { spawnSync } = require('child_process');
  const built = spawnSync(process.execPath, [path.join(APP, 'build.mjs')], { cwd: APP, stdio: 'inherit' });
  check('node build.mjs packs a GIF from this directory', built.status === 0);
  if (built.status === 0) {
    const pin = JSON.parse(fs.readFileSync(path.join(APP, 'dist', 'PIN.json'), 'utf8'));
    const gif = fs.readFileSync(path.join(APP, 'dist', 'crm.gif'));
    const crypto = require('crypto');
    const sha = crypto.createHash('sha256').update(gif).digest('hex');
    check('dist/crm.gif matches dist/PIN.json', sha === pin.gifSha256 && gif.length === pin.gifBytes && gif.includes(Buffer.from('GIFOS1.0GOS')));
    const live = unpackGifos(gif);
    check('built GIF carries manifest, help, llms and the built app', !!live && live.files['manifest.json'].toString().includes('"multiplayer": false') && live.files['help.md'].length > 400 && live.files['llms.txt'].includes('gifos.db') && live.files['index.html'].includes('connect-src \'none\''));
    check('built GIF carries the MIT license', !!(live && live.files['LICENSE'] && live.files['LICENSE'].includes('MIT License') && live.files['LICENSE'].includes('Andrii Uvarov')));
    check('listing still has no gif pin', listing.gifUrl == null && listing.gifSha256 == null && listing.gifBytes == null);
  }

  console.log('\n' + (failures ? failures + ' failed' : 'all passed'));
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
