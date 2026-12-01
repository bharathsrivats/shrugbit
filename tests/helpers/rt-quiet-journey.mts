// The stranger's-link journey in a real browser: Shrugbit with its browser key, a shop on another site, a stranger's page.
// Everything on this computer. Ports 4880 to 4882 only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
const WT = process.argv[2];
const OUT = process.argv[3];
const { createUiServer } = await import(path.join(WT, 'src/server.ts'));
const { createRequest, newAppKey, ageAtLeast, verifyResponse } = await import(path.join(WT, 'src/verify/protocol.ts'));
const { decide, submitRequest, getDemoCredentials, demoIssuersPublic } = await import(path.join(WT, 'src/verify/holder.ts'));
const { readLocalKey } = await import(path.join(WT, 'src/secure/local-key.ts'));

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-quiet-journey-'));
const SHOP = 'http://localhost:4881';
getDemoCredentials(root, { birthDate: '1988-04-12' }, 8);
const key = newAppKey();
const mk = () => createRequest({ rpId: SHOP, rpName: 'Maple & Pine', secretKeyHex: key.secretKeyHex, statements: [{ type: 'signin' }, ageAtLeast(21, new Date())], purpose: 'Sign in and age check', callback: `${SHOP}/verified` });
const first = decide(root, submitRequest(root, mk(), 'web').id, 'allow');
decide(root, submitRequest(root, mk(), 'web').id, 'allow', undefined, { always: true });
const strangers = mk();
const log = (o: unknown) => fs.appendFileSync(OUT, `${JSON.stringify(o)}\n`);

void readLocalKey;
const ui = createUiServer({ port: 4880, mcpPort: 4883, root });
ui.listen(4880, '127.0.0.1', () => { log({ up: true, stranger: 'http://localhost:4882/' }); });
// The shop: receives what the page posts back, checks it, and says whose session it now belongs to.
http.createServer((req, res) => {
  let b = '';
  req.on('data', d => { b += d; });
  req.on('end', () => {
    const q = new URLSearchParams(b);
    const request = JSON.parse(q.get('request') ?? 'null');
    const response = JSON.parse(q.get('response') ?? 'null');
    const check = request && response ? verifyResponse(response, request, { trustedIssuers: demoIssuersPublic(), seen: { nonces: new Set(), commitments: new Set() } }) : null;
    log({ shopGot: req.url, accepted: check?.ok ?? null, nonceIsStrangers: request?.nonce === strangers.nonce, personsPrivateName: check?.pseudonym === first.response.pseudonym, referer: req.headers.referer ?? null, secFetchSite: req.headers['sec-fetch-site'] ?? null });
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!doctype html><title>Shop</title><h1>Shop: proof received</h1>');
  });
}).listen(4881, '127.0.0.1');
// The stranger's page: no click on anything of Shrugbit's, it just goes there.
const link = `http://127.0.0.1:4880/verify?req=${Buffer.from(JSON.stringify(strangers)).toString('base64url')}`;
http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(`<!doctype html><title>A stranger's page</title><script>location.href=${JSON.stringify(link)}</script>`);
}).listen(4882, '127.0.0.1');
setTimeout(() => process.exit(0), 240_000);
