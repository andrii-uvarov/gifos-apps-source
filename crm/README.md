# CRM

A private CRM for GifOS. Accounts, contacts, deals, tasks and reports stay on the device. Several companies are several workspaces. English and Russian.

![screenshot](screenshot.png)

The agriculture template is the original Nano setup (products Boreal and Auranova, field trials). The other templates are generic. The cover is that template with fictional sample companies. This directory does not include those sample files, and it has no customer export.

## Files

```
manifest.json    appId crm, db only, multiplayer off, every collection private
listing.json     store text (author Andrii Uvarov, MIT). No gifUrl.
LICENSE          MIT, Andrii Uvarov, 2026
src/             the CRM. src/index.html is the shell build.js fills in
help.md          OS Help
screenshot.png   cover
llms.txt         GifOS guide, packed into the GIF
gifpack.js       GIFOS1.0 packer and the sticker icon
build.js         dist/nano-crm.html (CSP hash, no network)
build.mjs        dist/crm.gif (not committed; the store builds it)
test.js          what node test-all.js runs for this app
```

## capabilities

| capability | why |
|---|---|
| `db` | Records, workspace config, and the workspace registry. |
| `multiplayer: false` | CRM data is not shared through Invite. |

No `network`, no `api`, no `ai`. `minBuild` is 947. Every collection in `manifest.json` is `private`.

On GifOS, `src/storage.js` talks to `gifos.db`. Collection names are `database__store` so each workspace stays separate. A second workspace's name is not in `manifest.json`. An undeclared collection stays private and unsynced, and this app also turns multiplayer off. Outside GifOS the same calls use IndexedDB.

## Building

```bash
node build.mjs
node test.js
```

`build.mjs` writes `dist/crm.gif` and checks the manifest (database on, multiplayer off, no network, every collection private). `dist/` is not part of the listing. The catalog builds the GIF from this directory, so `listing.json` does not set `gifUrl`, `gifSha256` or `gifBytes`.

## Licence

MIT. Andrii Uvarov, 2026. See [LICENSE](LICENSE).
