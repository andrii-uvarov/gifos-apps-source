// Pack crm/ into dist/crm.gif. The store builds this GIF from the directory.
// There is no gifUrl: the bytes are produced here, not pinned to a Release.
// The HTML inside the GIF is the same self-contained file the browser tests open
// (CSP script hash, no network). GifOS mounts that file as index.html.
// Run from crm/:  node build.mjs
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { packGifos, unpackGifos, iconGif } = require('./gifpack.js');

const dir = dirname(fileURLToPath(import.meta.url));

const built = spawnSync(process.execPath, [join(dir, 'build.js')], { cwd: dir, stdio: 'inherit' });
if (built.status) process.exit(built.status || 1);

const html = readFileSync(join(dir, 'dist', 'nano-crm.html'));
const manifestText = readFileSync(join(dir, 'manifest.json'), 'utf8');
const manifest = JSON.parse(manifestText);
if (!manifest.capabilities || manifest.capabilities.db !== true) throw new Error('manifest must declare capabilities.db');
if (manifest.capabilities.multiplayer !== false) throw new Error('manifest must set capabilities.multiplayer to false');
if (manifest.capabilities.network || manifest.capabilities.api || manifest.capabilities.ai) {
  throw new Error('manifest must not ask for a network, an API or a model');
}
for (const [name, spec] of Object.entries(manifest.data || {})) {
  if (!spec || spec.visibility !== 'private') throw new Error('collection ' + name + ' must be private');
}
if (manifest.minBuild !== 947) throw new Error('minBuild must be 947 (store baseline; this app only needs gifos.db)');
const help = readFileSync(join(dir, 'help.md'), 'utf8');
if (help.trim().length < 400) throw new Error('help.md is too short');
if (/\b(Invite|remix|Steal|Abilities)\b/.test(help)) throw new Error('help.md must not document OS chrome');
const llms = readFileSync(join(dir, 'llms.txt'));
if (!llms.includes('pack_gifos')) throw new Error('llms.txt does not look like the GifOS guide');
const license = readFileSync(join(dir, 'LICENSE'));
if (!license.includes('MIT License') || !license.includes('Andrii Uvarov')) {
  throw new Error('LICENSE must be the MIT notice for Andrii Uvarov');
}

const icon = iconGif();
const files = {
  'manifest.json': manifestText,
  'index.html': html,
  'help.md': help,
  'llms.txt': llms,
  'LICENSE': license,
};
const gif = packGifos(icon, files);
const back = unpackGifos(gif);
if (!back || back.version !== 1) throw new Error('packed GIF did not unpack');
if (!back.files['index.html'].equals(html)) throw new Error('index.html did not survive packing');
if (!back.files['llms.txt'].equals(llms)) throw new Error('llms.txt did not survive packing');
if (!back.files['LICENSE'].equals(license)) throw new Error('LICENSE did not survive packing');
if (back.host[back.host.length - 1] !== 0x3b) throw new Error('host GIF lost its trailer');

// Build output only. The store listing does not commit the GIF and does not set gifUrl.
const outDir = join(dir, 'dist');
mkdirSync(outDir, { recursive: true });
const out = join(outDir, 'crm.gif');
writeFileSync(out, gif);
const sha = createHash('sha256').update(gif).digest('hex');
writeFileSync(join(outDir, 'PIN.json'), JSON.stringify({
  file: 'dist/crm.gif',
  gifSha256: sha,
  gifBytes: gif.length,
}, null, 2) + '\n');
console.log('wrote dist/crm.gif —', gif.length, 'bytes, sha256', sha);
