// A throwaway Shrugbit with lanes, for looking at the pages in a browser (how the 2026-10-28 browser check was done).
//
//   tsx scripts/lanes-look.ts pages    the Share page with three agents' lanes: http://127.0.0.1:4150/share (MCP on 4151)
//   tsx scripts/lanes-look.ts door     the real phone door on 4152, the approval page for a Health coach lane through a
//                                      stand-in for Tailscale on 4153 (it adds the public Host, and the public Origin a
//                                      phone's browser sends), and the agent's callback on 4154; prints the address to open
//
// The vault is made in the system's temporary folder and holds three made-up lines. Nothing here reaches a model server or
// the internet. Stop it with Ctrl+C. Ports 4150 to 4154 must be free.
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { createGrant } from '../src/connect/grants.js';
import { laneInput, softLanesInput } from '../src/connect/lanes.js';
import { Codes, registerClient } from '../src/connect/oauth.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { handleMcp } from '../src/connect/mcp.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { Sessions, TrustedDevices } from '../src/secure/session.js';
import { ConnectionWindow } from '../src/phone/window.js';
import { createPublicEntry } from '../src/phone/public-entry.js';
import { createUiServer } from '../src/server.js';
import type { Silo } from '../src/context/silo.js';

process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:9';
const mode = process.argv[2] === 'door' ? 'door' : 'pages';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lanes-look-'));
const lines: Array<[string, Silo, string]> = [
  ['Tamberlo line: I want a green rain jacket from a small outdoor brand.', 'shopping', 'wishlist'],
  ['Velmora line: the quarterly roadmap review moves to Thursday mornings.', 'work', 'meetings'],
  ['Brindlecap line: my physiotherapist suggested gentle stretching for my knee.', 'health', 'condition'],
  ['Fennimore line: I like short answers with bullet points.', 'style', 'answers'],
];
for (const [t] of lines) addItem({ kind: 'note', text: t, share: 'personal' }, root);
for (const a of analyzeVault(root)) for (const s of a.spans) { const l = lines.find(x => x[0] === s.text); if (l) recordUser(root, a.file.id, s.key, { silo: l[1], sub: l[2] }); }

if (mode === 'pages') {
  const shop = createGrant(laneInput('shopping', 'Muse'), root).grant;
  createGrant(laneInput('work', 'Muse'), root);
  createGrant(softLanesInput(['family', 'companion'], 'dots'), root);
  createGrant({ vendor: 'Cursor', kinds: ['note'], shares: ['personal'] }, root);
  await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }, { root, grant: shop, surface: 'mcp-http' });
  createUiServer({ port: 4150, mcpPort: 4151, root }).listen(4150, '127.0.0.1');
  createMcpHttpServer({ port: 4151, root }).listen(4151, '127.0.0.1');
  console.log(`Open http://127.0.0.1:4150/share (vault: ${root})`);
} else {
  const NAME = 'lanes-look.tail0000.ts.net';
  const PUBLIC = `https://${NAME}`;
  const PASS = 'lanes look passphrase, long enough';
  encryptVault(root, { keychain: false, passphrase: PASS });
  const window = new ConnectionWindow();
  window.open();
  const mcp = createMcpHttpServer({ port: 0, root, publicUrl: PUBLIC });
  createPublicEntry({ root, publicUrl: PUBLIC, window, mcp, limiter: new Sessions(), devices: new TrustedDevices(`${root}.phone-devices.json`), codes: new Codes(), probe: () => null }).listen(4152, '127.0.0.1');
  http.createServer((req, res) => {
    const headers = { ...req.headers, host: NAME, 'x-forwarded-proto': 'https', ...(req.headers.origin ? { origin: PUBLIC } : {}) };
    const up = http.request({ host: '127.0.0.1', port: 4152, method: req.method, path: req.url, headers }, r => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
    req.pipe(up);
  }).listen(4153, '127.0.0.1');
  http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end(`The agent received: ${req.url}`); }).listen(4154, '127.0.0.1');
  const c = registerClient({ client_name: 'Muse', redirect_uris: ['http://127.0.0.1:4154/callback'] }, root);
  const verifier = randomBytes(32).toString('base64url');
  const q = new URLSearchParams({ response_type: 'code', client_id: c.client_id, redirect_uri: 'http://127.0.0.1:4154/callback', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 'st', resource: `${PUBLIC}/mcp/lane/health` });
  console.log(`Open http://127.0.0.1:4153/oauth/authorize?${q}`);
  console.log(`Passphrase: ${PASS}`);
  console.log(`Then redeem the code: POST http://127.0.0.1:4152/oauth/token (Host: ${NAME}) with client_id=${c.client_id}, code_verifier=${verifier}, redirect_uri, code and resource=${PUBLIC}/mcp/lane/health`);
}
