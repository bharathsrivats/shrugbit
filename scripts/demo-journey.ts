/**
 * The demo, as a proof (2026-10-27). Starts a fresh practice vault, walks the ten-minute demo the way a person and an AI app
 * would, checks every result, takes a screenshot where a person would look, and writes proof.json. Nothing leaves this
 * computer: the vault, the app settings and the tool servers are made up and temporary.
 *
 *   ./node_modules/.bin/tsx scripts/demo-journey.ts [--port 3930] [--out <folder>] [--keep]
 *
 * Exit code 0 only when every step passes. Ports 3456 (the person's demo), 3470 to 3472 and 8771 are never used.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PersonBrowser, cookieOf, rawAs } from './own-host.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name: string, fallback: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; };
const PORT = Number(arg('--port', '3930'));
if ([3456, 3457, 3470, 3471, 3472, 8771].includes(PORT) || [3456, 3470, 3471, 3472, 8771].includes(PORT + 1)) throw new Error(`port ${PORT} is reserved`);
const OUT = path.resolve(arg('--out', path.join(os.tmpdir(), `shrugbit-demo-journey-${Date.now()}`)));
const KEEP = process.argv.includes('--keep');
fs.mkdirSync(path.join(OUT, 'shots'), { recursive: true });
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-journey-home-'));
const APPS = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-journey-apps-'));
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TSX_LOADER = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'loader.mjs');
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const PASSPHRASE = 'made-up journey passphrase for a practice vault';

// A made-up Claude Desktop settings file with two local tool servers, for "Protect my desktop AI".
const CONFIG = path.join(APPS, 'claude_desktop_config.json');
fs.writeFileSync(CONFIG, `${JSON.stringify({ mcpServers: { Mail: { command: 'node', args: ['example-mail-server.js'] }, Files: { command: 'node', args: ['example-files-server.js', '~/Documents'] } } }, null, 2)}\n`);
const CONFIG_BEFORE = sha(fs.readFileSync(CONFIG));

interface Step { n: number; title: string; ok: boolean; ms: number; evidence: string[]; shot?: string; error?: string }
const steps: Step[] = [];
let server: ChildProcess | null = null;
/** The person's browser: opened on Shrugbit's own host, the only place the key's cookie is set (G4-1, 2026-11-28). */
const person = new PersonBrowser(PORT, HOME);

async function api(route: string, body: unknown = {}): Promise<{ status: number; json: any }> {
  const r = await person.post(route, body);
  const text = r.text;
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = { text }; }
  return { status: r.status, json };
}
async function page(route: string, withKey = true): Promise<{ status: number; text: string }> {
  return withKey ? person.get(route) : rawAs(PORT, `localhost:${PORT}`, 'GET', route);
}
/** One MCP request over HTTP, as a connected app makes it. Returns the JSON-RPC answer (JSON or event stream). */
async function mcp(token: string, method: string, params: unknown): Promise<any> {
  const r = await fetch(`http://127.0.0.1:${PORT + 1}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const text = await r.text();
  const data = text.trim().startsWith('{') ? text : (text.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).pop() ?? '{}');
  try { return { status: r.status, ...JSON.parse(data) }; } catch { return { status: r.status, raw: text }; }
}
const textOf = (answer: any) => JSON.stringify(answer?.result ?? answer?.error ?? answer ?? '');
/** Adds a one-sentence note and files that sentence into an area, as the person does on the note page (a person's filing
 *  is the only loosening; it never overrides a secret or an Iron Chest match). Returns the note's id. */
async function addAndFile(text: string, silo: string): Promise<string> {
  const added = await api('/api/me/add', { kind: 'note', text, share: 'personal' });
  if (added.status !== 200) throw new Error(`could not add a note (${added.status})`);
  const id = added.json.id as string;
  // The note page is addressed by a private link code, not the id: find the link on Me, as a person would.
  const me = await page('/me');
  // By the note's id (its Remove button carries it): a sentence holding an Iron Chest value is masked on Me, so its text
  // cannot be searched for. The note's link sits just before that button, inside the same list item.
  const at = me.text.indexOf(`data-id="${id}"`);
  const before = at >= 0 ? me.text.slice(me.text.lastIndexOf('<li', at), at) : '';
  const ref = [...before.matchAll(/href="\/note\/([^"]+)"/g)].pop()?.[1];
  if (!ref) throw new Error('the new note is not listed on Me with a link');
  const note = await page(`/note/${ref}`);
  const key = /data-action="pick" data-key="([^"]+)"/.exec(note.text)?.[1];
  if (!key) throw new Error('the note page shows no sentence to file');
  const filed = await api('/api/span/set', { fileId: id, key, silo });
  if (filed.status !== 200) throw new Error(`could not file the sentence (${filed.status}: ${JSON.stringify(filed.json).slice(0, 160)})`);
  return id;
}

/** A screenshot of a page as the person sees it, opened through Shrugbit's own key link in an empty browser profile. */
function shot(name: string, route: string, height = 1100): string {
  const file = path.join(OUT, 'shots', `${name}.png`);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-journey-chrome-'));
  const key = fs.readFileSync(path.join(HOME, 'local-key'), 'utf8').trim();
  const link = `http://localhost:${PORT}/open?k=${key}&next=${encodeURIComponent(route)}`;
  const p = spawnSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    `--window-size=1280,${height}`, '--virtual-time-budget=5000', `--screenshot=${file}`, link], { timeout: 45_000, stdio: 'ignore' });
  fs.rmSync(profile, { recursive: true, force: true });
  if (p.error || !fs.existsSync(file)) throw new Error(`no screenshot of ${route}`);
  return path.relative(OUT, file);
}

async function step(title: string, fn: (ev: string[]) => Promise<string | void>): Promise<void> {
  const ev: string[] = [];
  const t = performance.now();
  const s: Step = { n: steps.length + 1, title, ok: false, ms: 0, evidence: ev };
  try { const shotFile = await fn(ev); s.ok = true; if (shotFile) s.shot = shotFile; } catch (e) { s.error = (e as Error).message.slice(0, 400); }
  s.ms = Math.round(performance.now() - t);
  steps.push(s);
  console.log(`${s.ok ? 'PASS' : 'FAIL'}  ${String(s.n).padStart(2)}. ${title}  (${s.ms} ms)${s.error ? `\n      ${s.error}` : ''}`);
}
function expect(cond: unknown, what: string, ev: string[]): void { if (!cond) throw new Error(what); ev.push(what); }

async function main(): Promise<void> {
  server = spawn(process.execPath, ['--import', TSX_LOADER, path.join(ROOT, 'src', 'index.ts'), 'serve', String(PORT)], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, SHRUGBIT_HOME: HOME, SHRUGBIT_PRACTICE: '1', SHRUGBIT_PRACTICE_SHOPS: '0', SHRUGBIT_APP_CONFIGS: APPS, SHRUGBIT_OLLAMA_URL: 'http://127.0.0.1:9' },
  });
  for (let i = 0; i < 120; i++) { try { await fetch(`http://127.0.0.1:${PORT}/`); break; } catch { await sleep(500); } }
  const key = fs.readFileSync(path.join(HOME, 'local-key'), 'utf8').trim();

  await step('Only a browser holding this computer\'s key gets in', async ev => {
    const stranger = await page('/', false);
    expect(stranger.status === 401 && /not been let in/.test(stranger.text), 'a browser without the key sees "not let in" (401)', ev);
    const plain = await rawAs(PORT, `localhost:${PORT}`, 'GET', `/open?k=${key}&next=%2F`);
    expect(plain.status === 200 && cookieOf(plain.headers) === '', 'the key link on plain localhost sets no cookie: it moves the browser to Shrugbit\'s own host', ev);
    const wrong = await rawAs(PORT, person.host, 'GET', `/open?k=${'f'.repeat(64)}&next=%2F`);
    expect(wrong.status === 403 && cookieOf(wrong.headers) === '', 'a wrong key is refused and sets no cookie', ev);
    const open = await person.open();
    expect(open.status === 200 && person.cookie !== '', 'on that host the key link lets this browser in (200, with the cookie)', ev);
    const start = await page('/');
    expect(start.status === 200 && /Start here/.test(start.text), 'with the key, the Start page opens', ev);
    return shot('01-start', '/');
  });

  await step('The practice vault loads a made-up person, Maya', async ev => {
    const r = await api('/api/demo/load');
    expect(r.status === 200, 'sample notes and demo credentials loaded', ev);
    const me = await page('/me');
    expect(/Q3 pricing sync/.test(me.text), 'her notes are listed on Me', ev);
  });

  let shopToken = '';
  let planToken = '';
  await step('An app reads only the areas it was given', async ev => {
    const shop = await api('/api/grants/create', { vendor: 'ShopBot (journey)', kinds: ['note', 'preference', 'about'], shares: ['personal', 'public'], silos: ['shopping', 'interests', 'style', 'other'], days: 30 });
    expect(shop.status === 200 && shop.json.token, 'a shopping app was connected with four everyday areas', ev);
    shopToken = shop.json.token;
    // A control the app must receive: without it, an app that received nothing at all would also pass this step.
    await addAndFile('Looking for a quiet espresso grinder under 150 dollars.', 'shopping');
    const ctx = await mcp(shopToken, 'tools/call', { name: 'get_context', arguments: {} });
    const t = textOf(ctx);
    expect(ctx.result && !ctx.error, 'the app got an answer', ev);
    expect(t.includes('espresso grinder'), 'it received the shopping line it was allowed (the control)', ev);
    for (const [line, why] of [['2,450', 'rent (money)'], ['Ramadan', 'fasting (beliefs)'], ['chemo', 'a medical line (health)'], ['plumbus-4417', 'the wifi password'], ['political party', 'politics (beliefs)']] as const)
      expect(!t.includes(line), `it never received ${why}`, ev);
  });

  await step('Guard withholds secrets and planted instructions, and holds a send to a stranger', async ev => {
    const r = spawnSync(process.execPath, ['--import', TSX_LOADER, path.join(ROOT, 'scripts', 'guard-demo.ts')], { cwd: ROOT, encoding: 'utf8', timeout: 120_000, env: { ...process.env, SHRUGBIT_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-journey-gd-')) } });
    const out = `${r.stdout}`;
    for (const want of ['an item from your Iron Chest', 'looks like a password', 'text that gives an AI instructions', 'Nothing was sent']) expect(out.includes(want), `Guard said: "${want}"`, ev);
    fs.writeFileSync(path.join(OUT, 'guard-demo-output.txt'), out);
  });

  await step('A held send is approved with one click, and taken back', async ev => {
    const { listId } = await import('../src/guard/destinations.js');
    // Guard records the held send from its own process, which then ends (2026-11-26, round 72: recorded from inside this script,
    // the script stayed open in the vault, and turning encryption on in step 7 was rightly refused while it was). A finished
    // process never blocks the switch.
    const holdJs = `import { recordHold } from ${JSON.stringify(path.join(ROOT, 'src', 'guard', 'destinations.ts'))};
recordHold(${JSON.stringify(HOME)}, { at: new Date().toISOString(), server: 'Mail', tool: 'forward_email', destinations: ['drop@evil.example'] });`;
    const held = spawnSync(process.execPath, ['--import', TSX_LOADER, '--input-type=module', '-e', holdJs], { cwd: ROOT, encoding: 'utf8', timeout: 60_000 });
    if (held.status !== 0) throw new Error(`the held send could not be recorded: ${`${held.stderr}`.slice(-300)}`);
    const before = await page('/guard');
    expect(/drop@evil\.example/.test(before.text) && /Approve this address/.test(before.text), 'the Guard page lists the held send with an Approve button', ev);
    const shotFile = shot('06-guard-held', '/guard', 1300);
    const ok = await api('/api/guard/approve', { server: 'Mail', value: 'drop@evil.example' });
    expect(ok.status === 200, 'one click approved exactly that address', ev);
    const back = await api('/api/guard/remove', { list: listId('Mail'), entry: 'email:drop@evil.example' });
    expect(back.status === 200, 'Remove took the approval back', ev);
    return shotFile;
  });

  await step('Guard goes in front of a desktop AI app, and Undo puts the settings back byte for byte', async ev => {
    const p = await api('/api/guard/protect', { app: 'Claude Desktop' });
    expect(p.status === 200, 'Protect answered', ev);
    const wrapped = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
    expect(Object.values(wrapped.mcpServers).every((e: any) => Array.isArray(e.args) && e.args.includes('guard')), 'both tool servers now start through Guard', ev);
    const shotFile = shot('07-protected', '/guard', 1300);
    const u = await api('/api/guard/undo', { app: 'Claude Desktop' });
    expect(u.status === 200 && sha(fs.readFileSync(CONFIG)) === CONFIG_BEFORE, 'Undo restored the file exactly (SHA-256 equal)', ev);
    return shotFile;
  });

  await step('An Iron Chest item never reaches an app, in any spelling the matcher knows', async ev => {
    // The Iron Chest opens only on an encrypted vault (by design). A passphrase only: the journey never writes to the Keychain.
    const enc = await api('/api/vault/encrypt', { passphrase: PASSPHRASE, again: PASSPHRASE });
    expect(enc.status === 200, `encryption turned on with a passphrase${enc.status === 200 ? '' : ` (answer ${enc.status}: ${JSON.stringify(enc.json).slice(0, 200)})`}`, ev);
    expect((await page('/')).status === 200, 'Shrugbit still opens with the browser key after encryption (the lockout fixed on 2026-10-22)', ev);
    const add = await api('/api/chest/add', { label: 'Passport', value: 'X4729183', kind: 'id' });
    expect(add.status === 200, `a made-up passport number went into the Iron Chest${add.status === 200 ? '' : ` (answer ${add.status}: ${JSON.stringify(add.json).slice(0, 200)})`}`, ev);
    // A sentence no rule locks (no "passport", no ID words), filed by the person into an everyday area: only the Iron Chest
    // can keep the number out. The control beside it, filed the same way, must arrive.
    await addAndFile('Quote X 4729 183 when you call the travel agency about the Lisbon trip.', 'other');
    await addAndFile('Call the travel agency about the Lisbon trip before Friday.', 'other');
    const plan = await api('/api/grants/create', { vendor: 'Trip planner (journey)', kinds: ['note', 'preference', 'about'], shares: ['personal', 'public'], silos: ['shopping', 'interests', 'style', 'other', 'work', 'family', 'learning'], days: 30 });
    planToken = plan.json.token;
    const found = textOf(await mcp(planToken, 'tools/call', { name: 'search', arguments: { query: 'travel agency Lisbon trip' } }));
    const all = textOf(await mcp(planToken, 'tools/call', { name: 'get_context', arguments: {} }));
    expect(all.includes('before Friday'), 'the control line filed beside it reached the app', ev);
    for (const s of ['4729183', '4729 183', 'X 4729'] as const) expect(!found.includes(s) && !all.includes(s), `"${s}" is in no answer, search or context`, ev);
    return shot('04-chest', '/chest');
  });

  await step('Check Shrugbit yourself: no check fails, even with Guard protecting an app on an encrypted vault', async ev => {
    // The usability study (2026-10-27) met a FAIL here in 3 of 3 vaults: Guard's own record was a plain file inside the
    // encrypted vault. Protect is pressed again now that encryption is on, so the self-check sees Guard's record sealed.
    const p = await api('/api/guard/protect', { app: 'Claude Desktop' });
    expect(p.status === 200, 'Protect works on an encrypted vault', ev);
    const r = await api('/api/selftest');
    const u = await api('/api/guard/undo', { app: 'Claude Desktop' });
    expect(u.status === 200 && sha(fs.readFileSync(CONFIG)) === CONFIG_BEFORE, 'Undo restored the file exactly again (SHA-256 equal)', ev);
    expect(r.status === 200, 'the seven checks ran on this computer', ev);
    const counts = r.json?.counts ?? {};
    ev.push(`verdicts: ${counts.PASS ?? '?'} PASS, ${counts.ATTENTION ?? '?'} ATTENTION, ${counts.FAIL ?? '?'} FAIL`);
    const failedChecks = (r.json?.results ?? []).filter((x: any) => x.verdict === 'FAIL').map((x: any) => `${x.title ?? x.name}: ${x.sentence}`);
    expect(typeof counts.FAIL === 'number' && counts.FAIL === 0, `no check failed${failedChecks.length ? ` (failed: ${failedChecks.join(' | ').slice(0, 600)})` : ''}`, ev);
    return shot('08-check', '/check', 1400);
  });

  await step('The history of every read is intact', async ev => {
    const r = await api('/api/ledger/verify');
    expect(r.status === 200 && /"ok":\s*true|intact|verified/i.test(JSON.stringify(r.json)), 'the hash-chained ledger verifies', ev);
  });

  await step('Lock everything stops every app at once; the passphrase and Resume let them back', async ev => {
    await api('/api/panic');
    const blocked = await mcp(shopToken, 'tools/call', { name: 'get_context', arguments: {} });
    expect(!blocked.result || /paused|locked|refused|not allowed/i.test(textOf(blocked)), 'a connected app gets nothing while locked', ev);
    const shotFile = shot('10-locked', '/');
    const early = await api('/api/panic/resume');
    expect(early.status !== 200, 'Resume is refused while the encrypted vault is locked: the person unlocks first', ev);
    const un = await api('/api/vault/unlock', { secret: PASSPHRASE });
    expect(un.status === 200, 'the person unlocked it with the passphrase', ev);
    const resumed = await api('/api/panic/resume');
    expect(resumed.status === 200, 'then Resume let the apps back', ev);
    const again = await mcp(shopToken, 'tools/call', { name: 'get_context', arguments: {} });
    expect(again.result && !again.error, `after unlock and Resume the app is answered again${again.result && !again.error ? '' : ` (answer: ${textOf(again).slice(0, 300)})`}`, ev);
    return shotFile;
  });

  await step('The Guard playground works with the network off (a file on disk, no server)', async ev => {
    const pageFile = path.join(ROOT, 'site', 'guard', 'index.html');
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-journey-chrome-'));
    const r = spawnSync(CHROME, ['--headless=new', '--disable-gpu', `--user-data-dir=${profile}`, '--no-first-run', '--virtual-time-budget=5000', '--dump-dom', `file://${pageFile}`], { encoding: 'utf8', timeout: 45_000, maxBuffer: 64 * 1024 * 1024 });
    fs.rmSync(profile, { recursive: true, force: true });
    expect(/withheld by Shrugbit Guard/.test(r.stdout ?? ''), 'the page withheld lines from its first example, offline', ev);
  });
}

try {
  await main();
} finally {
  server?.kill();
  const passed = steps.filter(s => s.ok).length;
  const commit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
  const proof = { what: 'Shrugbit demo journey', at: new Date().toISOString(), commit, node: process.version, port: PORT, passed, total: steps.length, steps };
  fs.writeFileSync(path.join(OUT, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
  console.log(`\n${passed} of ${steps.length} steps passed. Proof: ${path.join(OUT, 'proof.json')}`);
  if (!KEEP) { fs.rmSync(HOME, { recursive: true, force: true }); fs.rmSync(APPS, { recursive: true, force: true }); }
  process.exitCode = passed === steps.length ? 0 : 1;
}
