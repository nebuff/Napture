// Adds a PDF through Napture's real GrimoireLink, as the Add PDF button does, and waits for the
// Kindle's library to list it. usage: node pdf.js <kindle-port>
const fs = require('fs');
const path = require('path');

const ident = JSON.parse(fs.readFileSync(path.join(__dirname, 'ident.json'), 'utf8'));
const { GrimoireLink } = require('/home/nebuff/Documents/GitHub/Napture/napture/grimoire-link.js');

const store = new Map();
const settings = {
  get: (k, d) => (store.has(k) ? store.get(k) : d),
  set: (k, v) => store.set(k, v)
};
settings.set('grimoire_device_private_key', ident.priv);
settings.set('grimoire_device_id', ident.id);
settings.set('grimoire_device_name', 'SimPC');
settings.set('grimoire_links', [{
  id: ident.kindleId, name: 'Kindle', key: ident.linkKey,
  host: '127.0.0.1', port: ident.port, pairedAt: new Date().toISOString()
}]);

const at = () => new Date().toISOString().slice(11, 19);
const link = new GrimoireLink({ settings, cacheDir: '/tmp/pdf-repro-cache', log: (...a) => console.log('[link]', at(), ...a) });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const dir = '/tmp/grimoire-pdf-check';
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  // A name with a space, a `%` and a letter past ASCII: what a header cannot carry as it is.
  const file = path.join(dir, '2027 Planner 100% Café.pdf');
  fs.copyFileSync('/home/nebuff/Documents/GitHub/grimoire-scribe/tests/fixtures/pdf/planner/2027 Planner.pdf', file);

  const before = await link.getManifest(ident.kindleId, { force: true });
  const known = new Set(before.notebooks.map((nb) => nb.id));
  console.log('[pdf]', at(), 'library before:', before.notebooks.map((nb) => nb.name));

  const sent = await link.sendPdf(ident.kindleId, file);
  console.log('[pdf]', at(), 'sent', sent);

  for (let i = 0; i < 60; i += 1) {
    await sleep(500);
    const manifest = await link.getManifest(ident.kindleId, { force: true });
    const hit = manifest.notebooks.find((nb) => !known.has(nb.id) && /2027 Planner/.test(nb.name));
    if (hit) {
      console.log('[pdf]', at(), 'in the library:', hit.name, hit.pageCount + ' pages');
      console.log('[pdf]', at(), 'PASS');
      process.exit(0);
    }
  }
  const after = await link.getManifest(ident.kindleId, { force: true });
  console.log('[pdf]', at(), 'FAILED: not in the library after 30 s:', after.notebooks.map((nb) => nb.name));
  process.exit(1);
})().catch((err) => {
  console.error('[pdf] FAILED:', err.message);
  process.exit(1);
});
