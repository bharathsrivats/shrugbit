// Standby (docs/STANDBY.md): while the Mac is off, an app the person put on standby reads a read-only copy on their own server.
// Graded on the answers: the planted fact comes back through get_context, search and fetch; a held line, a secret and an Iron Chest
// value never appear in the copy, on the server's disk, or in any read; a connection the Mac ended never reads again once the news
// arrived; the key is never on the server's disk; nothing is written; `ask` is refused in plain words; the server's log comes back
// into the Mac's chained records and checks. Sample data only; fake time and an in-memory wire stand in for the clock and SSH.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { encryptVault, unlock, vaultStatus } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { createGrant, pauseAllGrants, resumeGrants, revokeGrant, type Grant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS, SUBS } from '../src/context/silo.js';
import { recordUser } from '../src/sentinel/state.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { readChain } from '../src/sentinel/chain.js';
import { readAccess } from '../src/connect/ledger.js';
import { addSlot, endLapsed, loadStandby, packKey, pullLog, pushNow, pushRevoked, removeSlot, saveStandby, standbyOn, standbySshOptions, startStandbySync, type StandbyWire } from '../src/standby/sync.js';
import { ASK_TEXT, ENDED_TEXT, LOCKED_TEXT, PAUSED_TEXT, READ_ONLY_TEXT, StandbyCore, TOO_OLD_TEXT, addressKey } from '../src/standby/core.js';
import { runStandby } from '../src/standby/command.js';
import { createUiServer } from '../src/server.js';
import { LOG_FILE, readsFile } from '../src/standby/log.js';
import { createStandbyHttp } from '../src/standby/http.js';
import { resolveClient } from '../src/connect/oauth.js';
import { buildPack } from '../src/standby/pack.js';
import { makeBackup, verifyBackup } from '../src/vault/backup.js';
import { freePort } from './helpers/ports.js';

const KDF = { t: 1, m: 8192, p: 1 }; // small for tests; the real one is 64 MiB
const PASS = 'standby test passphrase four words';
const FACT = 'My dentist is Dr Quillfeather on Larch Street';
const HELD = 'The surprise party for Ines is planned at the boathouse';
const SECRET_LINE = 'The gym login is jdoe / Sparrow#77.';
const CHEST = '987-65-4320';
const FORBIDDEN = [HELD, 'boathouse', 'Sparrow#77', CHEST, '987 65 4320', PASS];
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

/** Every folder a world made, removed when the file ends (thirteen or more worlds per run were left in the temp folder). */
const worldDirs: string[] = [];
afterAll(() => { for (const d of worldDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

/** Everything one test needs, built fresh: its own Mac vault, its own server folders, its own clock, wire and standby copy. No test reads what another left. */
type World = { root: string; server: string; inDir: string; outDir: string; now: () => Date; tick: (ms: number) => void; setClock: (ms: number) => void; clockMs: () => number; wire: StandbyWire; G: Grant; slotId: string };
async function makeWorld(): Promise<World> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-standby-mac-'));
  const server = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-standby-srv-'));
  worldDirs.push(root, server);
  const inDir = path.join(server, 'standby');
  const outDir = path.join(server, 'standby-log');
  let clock = Date.parse('2026-11-20T09:00:00Z');
  const now = () => new Date(clock);
  /** An in-memory stand-in for SSH: files land in the server's folders, exactly as the real wire puts them. */
  const wire: StandbyWire = {
    async upload(n, d) { fs.mkdirSync(inDir, { recursive: true }); fs.writeFileSync(path.join(inDir, n), d); },
    async sha256(n) { return sha(fs.readFileSync(path.join(inDir, n))); },
    async rename(a, b) { fs.renameSync(path.join(inDir, a), path.join(inDir, b)); },
    async remove(n) { fs.rmSync(path.join(inDir, n), { force: true }); },
    async list() { try { return fs.readdirSync(inDir); } catch { return []; } },
    async downloadLog(n) { try { return fs.readFileSync(path.join(outDir, n), 'utf8'); } catch { return null; } },
    async rotateLog(sfx) { for (const n of [LOG_FILE, 'standby-log.anchor']) if (fs.existsSync(path.join(outDir, n))) fs.renameSync(path.join(outDir, n), path.join(outDir, `broken-${sfx}-${n}`)); },
  };
  addItem({ kind: 'note', text: 'Vault for the standby test.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'standby mac vault passphrase' });
  addChestItem({ label: 'SSN', value: CHEST, kind: 'id' }, root);
  addItem({ kind: 'note', text: `${FACT}.\n\n${HELD}.`, share: 'personal' }, root);
  addItem({ kind: 'note', text: `${SECRET_LINE}\n\nThe gym is open until ten.`, share: 'personal' }, root);
  addItem({ kind: 'note', text: `For the lease form my SSN is ${CHEST}, send it Friday.\n\nThe lease starts in March.`, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) {
    if (s.unit === 'heading') continue;
    if (s.text.startsWith('My dentist') || s.text.startsWith('The gym is open') || s.text.startsWith('The lease starts') || s.text.startsWith('Vault for')) recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
    if (s.text.startsWith('The surprise party')) recordUser(root, a.file.id, s.key, { hold: true });
  }
  const G = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS], allowAnswers: true, allowSlice: true }, root).grant;
  const slotId = addSlot(root, G.id, 'My AI app on my phone', now()).id;
  await standbyOn(root, PASS, 'shrugbit-vault-test', wire, now(), KDF);
  return { root, server, inDir, outDir, now, tick: ms => { clock += ms; }, setClock: ms => { clock = ms; }, clockMs: () => clock, wire, G, slotId };
}

const call = (core: StandbyCore, slot: string, name: string, args: Record<string, unknown> = {}) => core.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, slot) as { result?: any; error?: { message: string } };
const everyServerByte = (w: World) => fs.readdirSync(w.server, { recursive: true }).map(String).filter(f => fs.statSync(path.join(w.server, f)).isFile()).map(f => fs.readFileSync(path.join(w.server, f))).reduce((a, b) => Buffer.concat([a, Buffer.from('\n'), b]), Buffer.alloc(0));
const openCore = (w: World, hours = 8) => { const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now }); core.unlock(PASS, hours); return core; };
function expectDiskClean(w: World) {
  const disk = everyServerByte(w);
  const key = packKey(w.root)!;
  for (const needle of [...FORBIDDEN, 'Quillfeather', Buffer.from(key).toString('hex'), Buffer.from(key).toString('base64'), Buffer.from(key).toString('base64url')]) {
    expect(disk.includes(Buffer.from(needle)), needle).toBe(false);
  }
  expect(disk.includes(Buffer.from(key))).toBe(false);
}

describe('what the copy holds', () => {
  it('the planted fact is in it; the held line, the secret and the Iron Chest value are not (checked in the plain pack before sealing)', async () => {
    const w = await makeWorld();
    const { pack } = buildPack(w.root, loadStandby(w.root).slots, [], { seq: 99, now: w.now() });
    const text = JSON.stringify(pack);
    expect(text).toContain('Quillfeather');
    for (const f of FORBIDDEN) expect(text, f).not.toContain(f);
    // The control: the ordinary sentence next to the secret did make it, so the gate is not simply empty.
    expect(text).toContain('open until ten');
  });
  it('the server\'s disk holds no fact, no held line, no secret, no chest value, no passphrase and no key (raw, hex, base64)', async () => {
    const w = await makeWorld();
    expect(fs.readdirSync(w.inDir).some(n => n.endsWith('.sbp'))).toBe(true); // the scan does cover a pushed copy
    expectDiskClean(w);
  });
});

describe('reading while the Mac is off', () => {
  it('locked until the passphrase; then get_context, search and fetch bring back the planted fact, and nothing forbidden', async () => {
    const w = await makeWorld();
    const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
    expect(call(core, w.slotId, 'get_context').error?.message).toBe(LOCKED_TEXT);
    expect(core.unlock('not the passphrase at all')).toMatchObject({ ok: false });
    expect(core.unlock(PASS, 8)).toMatchObject({ ok: true });
    const ctx = call(core, w.slotId, 'get_context').result;
    expect(ctx.content[0].text).toContain('Quillfeather');
    expect(ctx.content[0].text).toMatch(/^> Standby copy made /);
    const found = call(core, w.slotId, 'search', { query: 'dentist' }).result.structuredContent.results;
    expect(found.length).toBeGreaterThan(0);
    const doc = call(core, w.slotId, 'fetch', { id: found.find((r: { id: string }) => !r.id.startsWith('profile/')).id }).result;
    expect(doc.structuredContent.text).toContain('Quillfeather');
    const all = JSON.stringify([ctx, found, doc, call(core, w.slotId, 'search', { query: '' }).result, call(core, w.slotId, 'get_offer').result]);
    for (const f of FORBIDDEN) expect(all, f).not.toContain(f);
  });
  it('ask is refused in plain words, never guessed', async () => {
    const w = await makeWorld();
    const core = openCore(w, 1);
    const r = call(core, w.slotId, 'ask', { question: 'Who is my dentist?' }).result;
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toBe(ASK_TEXT);
    expect(JSON.stringify(r)).not.toContain('Quillfeather');
  });
  it('read-only: tools that save are refused and nothing in the pushed folder changes', async () => {
    const w = await makeWorld();
    const core = openCore(w, 1);
    const before = fs.readdirSync(w.inDir).map(n => `${n}:${sha(fs.readFileSync(path.join(w.inDir, n)))}`).sort();
    expect(before.length).toBeGreaterThan(0); // the control: there is a pushed folder to compare
    for (const t of ['update_slice', 'append_slice', 'propose_memory', 'request_access']) {
      const r = call(core, w.slotId, t, { content: 'x', text: 'x' }).result;
      expect(r.isError, t).toBe(true);
      expect(r.content[0].text, t).toBe(READ_ONLY_TEXT);
    }
    expect(fs.readdirSync(w.inDir).map(n => `${n}:${sha(fs.readFileSync(path.join(w.inDir, n)))}`).sort()).toEqual(before);
  });
  it('a copy over a day old is labelled stale; over 30 days it is not served', async () => {
    const w = await makeWorld();
    const core = openCore(w, 12);
    const saved = w.clockMs();
    w.tick(25 * 3600_000);
    core.unlock(PASS, 12);
    const r = call(core, w.slotId, 'get_context').result;
    expect(r.structuredContent.standby.stale).toBe(true);
    expect(r.content[0].text).toContain('more than a day old');
    w.setClock(saved + 31 * 24 * 3600_000);
    core.unlock(PASS, 12);
    expect(call(core, w.slotId, 'get_context').error?.message).toBe(TOO_OLD_TEXT);
  });
  it('the lease ends by itself: the key is wiped and apps are told it is locked', async () => {
    const w = await makeWorld();
    const core = openCore(w, 1);
    expect(core.status().open).toBe(true); // the control: it was open before the lease ran out
    w.tick(3600_000 + 1);
    expect(core.status().open).toBe(false);
    expect(call(core, w.slotId, 'get_context').error?.message).toBe(LOCKED_TEXT);
  });
  it('ten wrong passphrases from one address pause that address for 15 minutes, the right one included; another address is not paused', async () => {
    const w = await makeWorld();
    const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
    for (let i = 0; i < 10; i++) core.unlock(`wrong passphrase number ${i}`, 8, '203.0.113.9');
    expect(core.unlock(PASS, 8, '203.0.113.9')).toMatchObject({ ok: false, why: expect.stringMatching(/15 minutes/) });
    expect(core.unlock(PASS, 8, '198.51.100.4')).toMatchObject({ ok: true });
    w.tick(15 * 60_000 + 1);
    expect(core.unlock(PASS, 8, '203.0.113.9')).toMatchObject({ ok: true });
  });
});

describe('ending a standby connection', () => {
  it('a connection revoked on the Mac never reads from the standby copy once the list arrived, even though the copy still lists it', async () => {
    const w = await makeWorld();
    const { root, inDir, outDir, wire, now } = w;
    const r2 = createGrant({ vendor: 'ChatGPT', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS] }, root).grant;
    const s2 = addSlot(root, r2.id, 'ChatGPT on my phone', now()).id;
    await pushNow(root, wire, now(), { force: true });
    const core = openCore(w);
    expect(call(core, s2, 'get_context').result.content[0].text).toContain('Quillfeather');
    const oldRevoked = fs.readFileSync(path.join(inDir, 'standby-revoked.json'));
    const oldPacks = fs.readdirSync(inDir).filter(n => n.endsWith('.sbp')).map(n => [n, fs.readFileSync(path.join(inDir, n))] as const);
    revokeGrant(r2.id, root, now());
    expect(endLapsed(root, now())).toBe(true);
    await pushRevoked(root, wire, now()); // only the list: the copy on the server still lists the connection
    expect(call(core, s2, 'get_context').error?.message).toBe(ENDED_TEXT);
    // Putting the old list back (fewer ids) changes nothing: the server only ever adds.
    fs.writeFileSync(path.join(inDir, 'standby-revoked.json'), oldRevoked);
    expect(call(core, s2, 'get_context').error?.message).toBe(ENDED_TEXT);
    // A new process on the server, with old files put back, still refuses: it remembers every ended id.
    for (const [n, b] of oldPacks) fs.writeFileSync(path.join(inDir, n), b);
    const fresh = new StandbyCore({ inDir, outDir, now });
    fresh.unlock(PASS, 8);
    expect(call(fresh, s2, 'search', { query: 'dentist' }).error?.message).toBe(ENDED_TEXT);
    // The other connection is unaffected.
    expect(call(fresh, w.slotId, 'get_context').result.content[0].text).toContain('Quillfeather');
  });
  it('removing a standby connection on the Mac ends it on the server', async () => {
    const w = await makeWorld();
    const { root, wire, now } = w;
    const r3 = createGrant({ vendor: 'Cursor', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS] }, root).grant;
    const s3 = addSlot(root, r3.id, 'Cursor on the laptop', now()).id;
    await pushNow(root, wire, now(), { force: true });
    const core = openCore(w);
    expect(call(core, s3, 'get_offer').result.isError).toBeUndefined();
    removeSlot(root, s3);
    await pushRevoked(root, wire, now());
    expect(call(core, s3, 'get_offer').error?.message).toBe(ENDED_TEXT);
  });
  it('an older copy put back is never loaded over a newer one', async () => {
    const w = await makeWorld();
    const { root, inDir, wire, now } = w;
    const first = fs.readdirSync(inDir).filter(n => n.endsWith('.sbp')).map(n => [n, fs.readFileSync(path.join(inDir, n))] as const);
    await pushNow(root, wire, now(), { force: true }); // a second copy; the Mac removes the first, so it is put back by hand
    for (const [n, b] of first) fs.writeFileSync(path.join(inDir, n), b);
    expect(fs.readdirSync(inDir).filter(n => n.endsWith('.sbp')).length).toBe(2);
    const core = openCore(w);
    const seq = core.status().seq;
    expect(seq).toBe(loadStandby(root).seq);
    const newest = `shrugbit-standby-${seq}.sbp`;
    const blob = fs.readFileSync(path.join(inDir, newest));
    fs.rmSync(path.join(inDir, newest));
    const later = new StandbyCore({ inDir, outDir: w.outDir, now });
    // Only older copies are left: it refuses to open rather than serve a copy from before the newest it saw.
    expect(later.unlock(PASS, 8)).toMatchObject({ ok: false });
    fs.writeFileSync(path.join(inDir, newest), blob);
  });
});

describe('the record of reads comes back to the Mac', () => {
  it('merged as a stretch labelled "read while the Mac was off", and the Mac\'s chain checks', async () => {
    const w = await makeWorld();
    const core = openCore(w);
    call(core, w.slotId, 'get_context');
    const r = await pullLog(w.root, w.wire);
    expect(r.ok).toBe(true);
    expect(r.imported).toBeGreaterThan(0);
    expect(r.chainOk).toBe(true);
    const chain = readChain<{ label?: string }>(readsFile(w.root));
    expect(chain.ok).toBe(true);
    expect(chain.entries.some(e => e.type === 'standby-stretch' && e.data.label === 'read while the Mac was off')).toBe(true);
    expect(readAccess(w.root, 500).some(e => (e.detail ?? '').startsWith('read while the Mac was off'))).toBe(true);
    // Taking it back again imports nothing new.
    expect((await pullLog(w.root, w.wire)).imported).toBe(0);
  });
  it('a server log changed after it was written is not taken back as if whole', async () => {
    const w = await makeWorld();
    const core = openCore(w);
    call(core, w.slotId, 'get_context');
    expect((await pullLog(w.root, w.wire)).ok).toBe(true); // an earlier stretch already came back
    call(core, w.slotId, 'get_offer');
    call(core, w.slotId, 'get_offer');
    const file = path.join(w.outDir, LOG_FILE);
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    const saved = fs.readFileSync(file);
    lines.splice(lines.length - 2, 1); // remove one entry from the middle of the new stretch
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    const r = await pullLog(w.root, w.wire);
    expect(r.ok).toBe(false);
    expect(r.imported).toBe(0);
    expect(readChain(readsFile(w.root)).ok).toBe(true);
    fs.writeFileSync(file, saved);
  });
  it('a server log removed after reads were taken back is reported, not read as "nothing new"', async () => {
    const w = await makeWorld();
    const core = openCore(w);
    call(core, w.slotId, 'get_context');
    const first = await pullLog(w.root, w.wire);
    expect(first.ok).toBe(true);
    expect(first.imported).toBeGreaterThan(0); // reads really were taken back before the log went missing
    const file = path.join(w.outDir, LOG_FILE);
    const saved = fs.readFileSync(file);
    const anchor = fs.readFileSync(path.join(w.outDir, 'standby-log.anchor'));
    fs.rmSync(file);
    fs.rmSync(path.join(w.outDir, 'standby-log.anchor'));
    const r = await pullLog(w.root, w.wire);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/gone/);
    fs.writeFileSync(file, saved);
    fs.writeFileSync(path.join(w.outDir, 'standby-log.anchor'), anchor);
  });
});

describe('the real door: OAuth as the phone uses it, then MCP', () => {
  it('an app signs in with the standby passphrase, reads the planted fact, and is refused once its connection is ended', async () => {
    const w = await makeWorld();
    const { root, server, inDir, outDir, wire, now, slotId, G } = w;
    const core = new StandbyCore({ inDir, outDir, now });
    const publicUrl = 'https://standby.example.test';
    const srv = createStandbyHttp({ core, publicUrl, stateDir: path.join(server, 'door') });
    await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()));
    const port = (srv.address() as { port: number }).port;
    const req = (method: string, p: string, body?: string, headers: Record<string, string> = {}) => new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { Host: 'standby.example.test', ...headers } }, res => { let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: b })); });
      r.on('error', reject); if (body) r.write(body); r.end();
    });
    try {
      expect((await req('POST', '/mcp', '{}', { 'Content-Type': 'application/json' })).status).toBe(401);
      const reg = JSON.parse((await req('POST', '/oauth/register', JSON.stringify({ client_name: 'Example App', redirect_uris: ['https://app.example.test/cb'] }), { 'Content-Type': 'application/json' })).body);
      const verifier = randomBytes(32).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      const q = { response_type: 'code', client_id: reg.client_id, redirect_uri: 'https://app.example.test/cb', code_challenge: challenge, code_challenge_method: 'S256', state: 's1', resource: `${publicUrl}/mcp` };
      const formType = { 'Content-Type': 'application/x-www-form-urlencoded' };
      // The copy is open (opened at /open), and still no page shows the standby connections' names before the passphrase.
      expect((await req('POST', '/open', new URLSearchParams({ passphrase: PASS, hours: '1' }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded', Origin: publicUrl })).status).toBe(200);
      expect(core.status().open).toBe(true);
      const first = await req('GET', `/oauth/authorize?${new URLSearchParams(q)}`);
      expect(first.status).toBe(200);
      expect(first.body).not.toContain('My AI app on my phone');
      const openPage = await req('GET', '/open');
      expect(openPage.body).not.toContain('My AI app on my phone');
      expect(openPage.body).not.toMatch(/\d{4}-\d{2}-\d{2}T/); // no times to whoever reaches the page
      // A wrong or missing passphrase gets no ticket and no names, even while the copy is open.
      for (const bad of ['not the passphrase at all', '']) {
        const r = await req('POST', '/oauth/authorize', new URLSearchParams({ ...q, passphrase: bad, decision: 'allow' }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded', Origin: publicUrl });
        expect(r.status).toBe(401);
        expect(r.body).not.toContain('name="ticket"');
        expect(r.body).not.toContain('My AI app on my phone');
      }
      // A post from another site is refused.
      expect((await req('POST', '/oauth/authorize', new URLSearchParams({ ...q, passphrase: PASS, decision: 'allow' }).toString(), { ...formType, Origin: 'https://evil.example.test' })).status).toBe(403);
      // Step one: the passphrase. Step two: the choice, with the one-time ticket.
      const step1 = await req('POST', '/oauth/authorize', new URLSearchParams({ ...q, passphrase: PASS, decision: 'allow' }).toString(), { ...formType, Origin: publicUrl });
      expect(step1.status).toBe(200);
      expect(step1.body).toContain('My AI app on my phone');
      const ticket = /name="ticket" value="([^"]+)"/.exec(step1.body)![1];
      const ok = await req('POST', '/oauth/authorize', new URLSearchParams({ ...q, ticket, decision: 'allow', slot: slotId }).toString(), { ...formType, Origin: publicUrl });
      expect(ok.status).toBe(302);
      const code = new URL(ok.headers.location!).searchParams.get('code')!;
      const tok = JSON.parse((await req('POST', '/oauth/token', new URLSearchParams({ grant_type: 'authorization_code', code, client_id: reg.client_id, redirect_uri: q.redirect_uri, code_verifier: verifier, resource: `${publicUrl}/mcp` }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' })).body);
      expect(tok.access_token).toMatch(/^sbsa_/);
      const mcp = (name: string, args: Record<string, unknown> = {}) => req('POST', '/mcp', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }), { 'Content-Type': 'application/json', Authorization: `Bearer ${tok.access_token}` });
      const ctx = await mcp('get_context');
      expect(ctx.status).toBe(200);
      expect(JSON.parse(ctx.body).result.content[0].text).toContain('Quillfeather');
      for (const f of FORBIDDEN) expect(ctx.body, f).not.toContain(f);
      // Ended on the Mac, and the news arrives: the very next read is refused before anything is read.
      revokeGrant(G.id, root, now());
      endLapsed(root, now());
      await pushRevoked(root, wire, now());
      expect((await mcp('get_context')).status).toBe(401);
      // A ticket is used once.
      expect((await req('POST', '/oauth/authorize', new URLSearchParams({ ...q, ticket, decision: 'allow', slot: slotId }).toString(), { ...formType, Origin: publicUrl })).status).toBe(401);
      // The refresh token dies with it.
      const ref = await req('POST', '/oauth/token', new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: reg.client_id }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
      expect(ref.status).toBe(400);
      // The door's own files hold token hashes only.
      const door = fs.readFileSync(path.join(server, 'door', 'tokens.json'), 'utf8');
      expect(door).not.toContain(tok.access_token);
      expect(door).not.toContain(tok.refresh_token);
      // The whole server folder, the door's own files included, after the OAuth flow, the reads and the ending.
      expect(fs.existsSync(path.join(server, 'door', 'tokens.json'))).toBe(true); // the control: the scan covers the door's files
      expectDiskClean(w);
    } finally { srv.close(); core.lock(); }
  });
  // W6 F3 on the standby door: a code redeemed a second time ends the sign-in its first redemption made.
  it('a code used twice: the second use is refused and the tokens of the first stop; a code used once keeps working', async () => {
    const w = await makeWorld();
    const { server, inDir, outDir, now, slotId } = w;
    const core = new StandbyCore({ inDir, outDir, now });
    const publicUrl = 'https://standby.example.test';
    const srv = createStandbyHttp({ core, publicUrl, stateDir: path.join(server, 'door') });
    await new Promise<void>(r => srv.listen(3894, '127.0.0.1', () => r()));
    const req = (method: string, p: string, body?: string, headers: Record<string, string> = {}) => new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: 3894, method, path: p, headers: { Host: 'standby.example.test', ...headers } }, res => { let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: b })); });
      r.on('error', reject); if (body) r.write(body); r.end();
    });
    const formType = { 'Content-Type': 'application/x-www-form-urlencoded' };
    try {
      expect((await req('POST', '/open', new URLSearchParams({ passphrase: PASS, hours: '1' }).toString(), { ...formType, Origin: publicUrl })).status).toBe(200);
      const signIn = async () => {
        const reg = JSON.parse((await req('POST', '/oauth/register', JSON.stringify({ client_name: 'Example App', redirect_uris: ['https://app.example.test/cb'] }), { 'Content-Type': 'application/json' })).body);
        const verifier = randomBytes(32).toString('base64url');
        const q = { response_type: 'code', client_id: reg.client_id, redirect_uri: 'https://app.example.test/cb', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 's1', resource: `${publicUrl}/mcp` };
        const step1 = await req('POST', '/oauth/authorize', new URLSearchParams({ ...q, passphrase: PASS, decision: 'allow' }).toString(), { ...formType, Origin: publicUrl });
        const ticket = /name="ticket" value="([^"]+)"/.exec(step1.body)![1];
        const ok = await req('POST', '/oauth/authorize', new URLSearchParams({ ...q, ticket, decision: 'allow', slot: slotId }).toString(), { ...formType, Origin: publicUrl });
        expect(ok.status).toBe(302);
        const form = new URLSearchParams({ grant_type: 'authorization_code', code: new URL(ok.headers.location!).searchParams.get('code')!, client_id: reg.client_id, redirect_uri: q.redirect_uri, code_verifier: verifier, resource: `${publicUrl}/mcp` }).toString();
        const first = await req('POST', '/oauth/token', form, formType);
        expect(first.status).toBe(200);
        return { form, clientId: reg.client_id as string, tok: JSON.parse(first.body) as { access_token: string; refresh_token: string } };
      };
      const ping = (token: string) => req('POST', '/mcp', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }), { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` });
      const a = await signIn();
      expect((await ping(a.tok.access_token)).status).toBe(200);
      const again = await req('POST', '/oauth/token', a.form, formType);
      expect(JSON.parse(again.body).error).toBe('invalid_grant');
      expect((await ping(a.tok.access_token)).status).toBe(401);
      const ref = await req('POST', '/oauth/token', new URLSearchParams({ grant_type: 'refresh_token', refresh_token: a.tok.refresh_token, client_id: a.clientId }).toString(), formType);
      expect(JSON.parse(ref.body).error).toBe('invalid_grant');
      // Control: another sign-in on the same standby connection, its code used once, keeps reading.
      const b = await signIn();
      expect((await ping(b.tok.access_token)).status).toBe(200);
    } finally { srv.close(); core.lock(); }
  });
});

describe('after openings, reads and the log', () => {
  it('the server\'s disk still holds no fact, no forbidden text, no passphrase and no key, after openings, reads and the log', async () => {
    const w = await makeWorld();
    const core = openCore(w);
    for (const t of ['get_context', 'get_offer']) call(core, w.slotId, t);
    call(core, w.slotId, 'search', { query: 'dentist' });
    expect((await pullLog(w.root, w.wire)).ok).toBe(true);
    call(core, w.slotId, 'get_offer');
    expectDiskClean(w);
    expect(fs.existsSync(path.join(w.outDir, LOG_FILE))).toBe(true); // the scan did cover a written log
  });
  it('a Shrugbit backup of the Mac never carries the standby key', async () => {
    const w = await makeWorld();
    expect(packKey(w.root)).not.toBeNull();
    const { blob } = makeBackup(w.root, 'backup passphrase for the standby test', { kdf: { t: 1, m: 8192, p: 1 } });
    const files = verifyBackup(blob, 'backup passphrase for the standby test').manifest.files.map(f => f.path);
    expect(files.some(f => f.startsWith('standby/'))).toBe(true); // the control: the standby settings are backed up
    expect(files).not.toContain('standby/pack-key');
  });
});

// ---------- the adversarial audit of 2026-11-21 (AUD21-1, -2, -6, -7, -8, -9): each test builds its own world ----------

const MAC_PASS = 'standby mac vault passphrase';
/** The paused refusal, matched by its words so a missing constant can never pass as `undefined === undefined`. */
const PAUSED_RE = /^This standby connection is paused on its owner's Mac\. Nothing was read\./;
/** A wire whose server never answers (the commands hang), and one whose every command fails. */
const hangingWire = (): StandbyWire => { const never = () => new Promise<never>(() => {}); return { upload: never, sha256: never, rename: never, remove: never, list: never, downloadLog: never, rotateLog: never }; };
const failingWire = (): StandbyWire => { const no = async () => { throw new Error('The server did not answer.'); }; return { upload: no, sha256: no, rename: no, remove: no, list: no, downloadLog: no, rotateLog: no }; };

async function door(w: World, core: StandbyCore) {
  const publicUrl = 'https://standby.example.test';
  const srv = createStandbyHttp({ core, publicUrl, stateDir: path.join(w.server, 'door') });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()));
  const port = (srv.address() as { port: number }).port;
  const req = (method: string, p: string, body?: string, headers: Record<string, string> = {}) => new Promise<{ status: number; body: string }>((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { Host: 'standby.example.test', ...headers } }, res => { let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve({ status: res.statusCode!, body: b })); });
    r.on('error', reject); if (body) r.write(body); r.end();
  });
  const form = (fields: Record<string, string>, extra: Record<string, string> = {}) => ({ body: new URLSearchParams(fields).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: publicUrl, ...extra } });
  return { srv, req, form, publicUrl };
}

/** A port the system says is free (fixed ports collided when two suites ran at once on this Mac). */
/** The Mac's own page server, on a free port (its Host check names the port it was given). */
async function macUi(w: World, wire: () => StandbyWire) {
  const port = await freePort();
  const mcpPort = await freePort();
  const ui = createUiServer({ port, mcpPort, root: w.root, standbyWire: wire });
  await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
  const post = async (p: string, body: unknown = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => null) as any };
  };
  return { ui, post };
}

describe('closing the standby copy needs the passphrase or the close token (AUD21-2)', () => {
  it('a script that sets Origin to the server\'s own address cannot close it, with no proof or a wrong passphrase', async () => {
    const w = await makeWorld();
    const core = openCore(w, 8);
    const d = await door(w, core);
    try {
      expect(core.status().open).toBe(true); // the control: it is open before the attempt
      const bare = await d.req('POST', '/close', '', { Origin: d.publicUrl });
      expect(bare.status).toBe(401);
      expect(core.status().open).toBe(true);
      const f = d.form({ passphrase: 'not the passphrase at all' });
      expect((await d.req('POST', '/close', f.body, f.headers)).status).toBe(401);
      const t = d.form({ close_token: 'sample-token-xyz' });
      expect((await d.req('POST', '/close', t.body, t.headers)).status).toBe(401);
      expect(core.status().open).toBe(true);
      // Apps still read.
      expect(call(core, w.slotId, 'get_context').result.content[0].text).toContain('Quillfeather');
      // The page no longer says anyone can close it, and shows no close token to a stranger.
      const pageNow = await d.req('GET', '/open');
      expect(pageNow.body).not.toMatch(/Anyone who reaches this page can close it/);
      expect(pageNow.body).not.toContain('close_token');
      expectDiskClean(w); // Nothing about the person, the passphrase or the key on the server's disk after the close flow
    } finally { d.srv.close(); core.lock(); }
  });
  it('wrong close tries count toward the same pause as wrong passphrases', async () => {
    const w = await makeWorld();
    const core = openCore(w, 8);
    const d = await door(w, core);
    try {
      for (let i = 0; i < 10; i++) { const f = d.form({ passphrase: `wrong ${i}` }, { 'X-Forwarded-For': '203.0.113.7' }); expect((await d.req('POST', '/close', f.body, f.headers)).status).toBe(401); }
      const right = d.form({ passphrase: PASS }, { 'X-Forwarded-For': '203.0.113.7' });
      const r = await d.req('POST', '/close', right.body, right.headers);
      expect(r.status).toBe(401);
      expect(r.body).toMatch(/15 minutes/);
      expect(core.status().open).toBe(true);
      expect(core.unlock(PASS, 8, '203.0.113.7')).toMatchObject({ ok: false, why: expect.stringMatching(/15 minutes/) });
      expectDiskClean(w); // Nothing about the person, the passphrase or the key on the server's disk after the close flow
    } finally { d.srv.close(); core.lock(); }
  });
  it('the person who typed the passphrase closes it with Close now (close token), and the passphrase also closes it', async () => {
    const w = await makeWorld();
    const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
    const d = await door(w, core);
    try {
      const o = d.form({ passphrase: PASS, hours: '1' });
      const opened = await d.req('POST', '/open', o.body, o.headers);
      expect(opened.status).toBe(200);
      const token = /name="close_token" value="([^"]+)"/.exec(opened.body)![1];
      expect(token.length).toBeGreaterThan(20);
      const c = d.form({ close_token: token });
      expect((await d.req('POST', '/close', c.body, c.headers)).status).toBe(200);
      expect(core.status().open).toBe(false);
      // The token died with the opening: after opening again, the old token closes nothing.
      expect(core.unlock(PASS, 1)).toMatchObject({ ok: true });
      expect((await d.req('POST', '/close', c.body, c.headers)).status).toBe(401);
      expect(core.status().open).toBe(true);
      const p = d.form({ passphrase: PASS });
      expect((await d.req('POST', '/close', p.body, p.headers)).status).toBe(200);
      expect(core.status().open).toBe(false);
      expectDiskClean(w); // Nothing about the person, the passphrase or the key on the server's disk after the close flow
    } finally { d.srv.close(); core.lock(); }
  });
});

describe('"Pause all apps and lock" reaches the standby server; a pause is held, not ended (AUD21-1)', () => {
  it('through the real route: the server is told before the vault locks, its apps are refused as paused, and a resume lets them read again', async () => {
    const w = await makeWorld();
    const core = openCore(w, 8);
    expect(call(core, w.slotId, 'get_context').result.content[0].text).toContain('Quillfeather'); // the control
    const m = await macUi(w, () => w.wire);
    try {
      const r = await m.post('/api/panic');
      expect(r.status).toBe(200);
      expect(r.json.standby).toMatchObject({ told: true });
      expect(vaultStatus(w.root).unlocked).toBe(false);
      const after = call(core, w.slotId, 'get_context');
      expect(after.error?.message).toMatch(PAUSED_RE);
      expect(JSON.stringify(after)).not.toContain('Quillfeather');
      // Resume on the Mac: the next tick lifts the pause and sends a fresh copy; the connection reads again (not ended for ever).
      expect(unlock(w.root, MAC_PASS)).toBe(true);
      expect(loadStandby(w.root).removed).not.toContain(w.slotId);
      resumeGrants('all', w.root);
      const sync = startStandbySync(w.root, () => w.wire); // the real clock, as the route's own time stamp
      try { await sync.tickNow(); expect(sync.lastError()).toBeNull(); } finally { sync.stop(); }
      expect(call(core, w.slotId, 'get_context').result.content[0].text).toContain('Quillfeather');
      expectDiskClean(w); // After the pause list, the resume and the fresh copy
    } finally { m.ui.close(); core.lock(); }
  });
  it('a server that does not answer: the lock is not held up past the bound, the reply says plainly the server was not told, and the next opening tells it', async () => {
    const w = await makeWorld();
    const core = openCore(w, 8);
    const m = await macUi(w, hangingWire);
    try {
      const t0 = Date.now();
      const r = await m.post('/api/panic');
      expect(Date.now() - t0).toBeLessThan(2900); // within the time the command line waits
      expect(r.status).toBe(200);
      expect(r.json.standby.told).toBe(false);
      expect(r.json.standby.message).toContain('its copy stays readable until the opening ends or you press Close now there');
      expect(vaultStatus(w.root).unlocked).toBe(false);
      // Not told, so the copy still answers: that is what the message says.
      expect(call(core, w.slotId, 'get_context').result.content[0].text).toContain('Quillfeather');
      // The next opening: the mark was kept inside the vault, and the first tick tells the server.
      expect(unlock(w.root, MAC_PASS)).toBe(true);
      expect(loadStandby(w.root).revokePending).toBe(true);
      const sync = startStandbySync(w.root, () => w.wire); // the real clock, as the route's own time stamp
      try { await sync.tickNow(); expect(sync.lastError()).toBeNull(); } finally { sync.stop(); }
      expect(call(core, w.slotId, 'get_context').error?.message).toMatch(PAUSED_RE);
      expect(loadStandby(w.root).revokePending).toBe(false);
      expectDiskClean(w); // F1
    } finally { m.ui.close(); core.lock(); }
  }, 120_000);
  it('pause then resume of the Mac connection, with a fresh copy sent while paused, does not end the standby connection for ever', async () => {
    const w = await makeWorld();
    const core = openCore(w, 8);
    pauseAllGrants(w.root);
    expect(endLapsed(w.root, w.now())).toBe(true);
    await pushRevoked(w.root, w.wire, w.now());
    expect(call(core, w.slotId, 'get_context').error?.message).toMatch(PAUSED_RE);
    await pushNow(w.root, w.wire, w.now(), { force: true }); // a copy made while paused must not put it on the ended list
    expect(call(core, w.slotId, 'get_context').error?.message).toMatch(PAUSED_RE);
    expect(loadStandby(w.root).removed).not.toContain(w.slotId);
    resumeGrants('all', w.root);
    const sync = startStandbySync(w.root, () => w.wire, { now: w.now });
    try { await sync.tickNow(); expect(sync.lastError()).toBeNull(); } finally { sync.stop(); }
    expect(call(core, w.slotId, 'get_context').result.content[0].text).toContain('Quillfeather');
    // A server restarted with the files as they are now still serves it.
    const fresh = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
    fresh.unlock(PASS, 8);
    expect(call(fresh, w.slotId, 'get_context').result.content[0].text).toContain('Quillfeather');
    // A revoke still ends it for ever (the control: held is not a way around ended).
    revokeGrant(w.G.id, w.root, w.now());
    endLapsed(w.root, w.now());
    await pushRevoked(w.root, w.wire, w.now());
    expect(call(fresh, w.slotId, 'get_context').error?.message).toBe(ENDED_TEXT);
    expectDiskClean(w); // After pause, a copy made while paused, resume, restart and an ended list
  });
  it('an older list put back cannot lift a pause', async () => {
    const w = await makeWorld();
    const core = openCore(w, 8);
    await pushRevoked(w.root, w.wire, w.now());
    const before = fs.readFileSync(path.join(w.inDir, 'standby-revoked.json'));
    w.tick(1000);
    pauseAllGrants(w.root, w.now());
    endLapsed(w.root, w.now());
    await pushRevoked(w.root, w.wire, w.now());
    expect(call(core, w.slotId, 'get_offer').error?.message).toMatch(PAUSED_RE);
    fs.writeFileSync(path.join(w.inDir, 'standby-revoked.json'), before);
    expect(call(core, w.slotId, 'get_offer').error?.message).toMatch(PAUSED_RE);
    expectDiskClean(w); // F1
  });
});

describe('the smaller standby findings (AUD21-6, -7, -8, -9)', () => {
  it('after a restore, the next copy is numbered above every copy on the server, so the server loads it (AUD21-6)', async () => {
    const w = await makeWorld();
    for (let i = 0; i < 3; i++) await pushNow(w.root, w.wire, w.now(), { force: true });
    const high = loadStandby(w.root).seq;
    expect(high).toBeGreaterThan(2);
    saveStandby(w.root, { ...loadStandby(w.root), seq: 1 }); // the restored Mac's count is behind the server's
    const r = await pushNow(w.root, w.wire, w.now(), { force: true });
    expect(r.seq).toBeGreaterThan(high);
    const core = openCore(w, 8);
    expect(core.status().seq).toBe(r.seq);
  });
  it('a removal the server did not hear about is kept and sent by the next tick (AUD21-7)', async () => {
    const w = await makeWorld();
    const core = openCore(w, 8);
    const out: string[] = [];
    await runStandby(['remove', w.slotId], { root: w.root, home: w.root, input: null as never, out: l => { out.push(l); }, ensureOpen: async () => {}, wire: failingWire, now: w.now });
    expect(out.join('\n')).toMatch(/did not get the news/);
    expect(call(core, w.slotId, 'get_offer').result.isError).toBeUndefined(); // not told yet: the copy still answers
    expect(loadStandby(w.root).revokePending).toBe(true);
    const sync = startStandbySync(w.root, () => w.wire, { now: w.now });
    try { await sync.tickNow(); expect(sync.lastError()).toBeNull(); } finally { sync.stop(); }
    expect(call(core, w.slotId, 'get_offer').error?.message).toBe(ENDED_TEXT);
  });
  it('standby off with the server down says what is still on the server and to run it again (AUD21-7)', async () => {
    const w = await makeWorld();
    await expect(runStandby(['off'], { root: w.root, home: w.root, input: null as never, out: () => {}, ensureOpen: async () => {}, wire: failingWire, now: w.now }))
      .rejects.toThrow(/still holds the copies.*Run "shrugbit standby off" again/s);
    expect(loadStandby(w.root).revokePending).toBe(true);
  });
  it('a server log whose anchor was removed with its last lines is not taken back as whole, and the server does not open on it (AUD21-8)', async () => {
    const w = await makeWorld();
    const core = openCore(w);
    call(core, w.slotId, 'get_context');
    expect((await pullLog(w.root, w.wire)).ok).toBe(true);
    call(core, w.slotId, 'get_offer');
    call(core, w.slotId, 'get_offer');
    const file = path.join(w.outDir, LOG_FILE);
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    fs.writeFileSync(file, `${lines.slice(0, -1).join('\n')}\n`); // the last entry cut
    fs.rmSync(path.join(w.outDir, 'standby-log.anchor')); // and the anchor that would show it
    const r = await pullLog(w.root, w.wire);
    expect(r.ok).toBe(false);
    expect(r.imported).toBe(0);
    const fresh = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
    expect(fresh.unlock(PASS, 8)).toMatchObject({ ok: false });
  });
  it('reads made while the Mac was off show their notes\' titles on the Mac, not "removed" (AUD21-14)', async () => {
    const w = await makeWorld();
    const core = openCore(w);
    const found = call(core, w.slotId, 'search', { query: 'dentist' }).result.structuredContent.results.filter((r: { id: string }) => r.id.startsWith('n_'));
    expect(found.length).toBeGreaterThan(0); // the control: the read named a note
    expect((await pullLog(w.root, w.wire)).imported).toBeGreaterThan(0);
    const m = await macUi(w, () => w.wire);
    try {
      const r = await m.post('/api/live/apps', {});
      expect(r.status).toBe(200);
      const text = JSON.stringify(r.json);
      expect(text).toMatch(/dentist/i);
      expect(text).not.toMatch(/removed/i);
    } finally { m.ui.close(); }
  });
  // W6 F1 registration stores nothing (a signed id), so a flood has nothing to push out and is not counted
  // (was: 10 an hour per address, which a stranger could fill to keep the owner's app out).
  it('a flood of registrations from one address cannot push out an app that is still approving, nor keep the owner out (AUD21-11, part)', async () => {
    const w = await makeWorld();
    const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
    const d = await door(w, core);
    const reg = (from: string) => d.req('POST', '/oauth/register', JSON.stringify({ client_name: 'Example App', redirect_uris: ['https://app.example.test/cb'] }), { 'Content-Type': 'application/json', 'X-Forwarded-For': from });
    try {
      const first = await reg('203.0.113.50');
      expect(first.status).toBe(201);
      const firstId = JSON.parse(first.body).client_id as string;
      expect(firstId.startsWith('s.')).toBe(true);
      for (let i = 0; i < 300; i++) expect((await reg('203.0.113.50')).status).toBe(201);
      expect((await reg('198.51.100.60')).status).toBe(201); // another address still registers
      const oauthFile = path.join(w.server, 'door', 'oauth', 'connect', 'oauth.json');
      const kept = fs.existsSync(oauthFile) ? JSON.parse(fs.readFileSync(oauthFile, 'utf8')).clients : [];
      expect(kept, 'the flood stored no app').toEqual([]);
      expect(await resolveClient(firstId, path.join(w.server, 'door', 'oauth')), 'the first app still resolves').not.toBeNull();
    } finally { d.srv.close(); }
  });
  it('the shared SSH socket lives beside the key in the backup-server folder, never under /tmp (AUD21-9)', () => {
    const o = standbySshOptions({ ip: '192.0.2.10', user: 'shrugbit', keyFile: '/Users/sam/.shrugbit/backup-server/id_ed25519', knownHostsFile: '/Users/sam/.shrugbit/backup-server/known_hosts' });
    const cp = o.find(x => x.startsWith('ControlPath='))!;
    expect(cp).toBe('ControlPath=/Users/sam/.shrugbit/backup-server/sbs-%C');
    expect(o.join(' ')).not.toContain('/tmp/');
  });
});

// ---------- P-2: a pause is never ignored because of clock order, and "told" means the server holds it ----------

describe('pause lists are ordered by the Mac\'s list number, not its clock; "told" only after the server confirms (P-2)', () => {
  it('the Mac\'s clock steps back between a resume list and a pause: the pause still holds on the server', async () => {
    const w = await makeWorld();
    const core = openCore(w, 8);
    const t = w.clockMs();
    await pushRevoked(w.root, w.wire, new Date(t + 900)); // a list with nothing paused, stamped 0.9 s ahead (before a clock correction)
    expect(call(core, w.slotId, 'get_offer').result.isError).toBeUndefined(); // the control: it reads
    pauseAllGrants(w.root, w.now());
    expect(endLapsed(w.root, w.now())).toBe(true);
    await pushRevoked(w.root, w.wire, new Date(t + 200)); // the clock stepped back 0.7 s: the pause list carries an earlier time
    const r = call(core, w.slotId, 'get_offer');
    expect(r.error?.message).toMatch(PAUSED_RE);
    expect(r.result).toBeUndefined();
    // A server restarted on the same files agrees.
    const fresh = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
    fresh.unlock(PASS, 8);
    expect(call(fresh, w.slotId, 'get_offer').error?.message).toMatch(PAUSED_RE);
    core.lock(); fresh.lock();
  });
  it('a list numbered below the newest one seen can add a pause but never lift one; a newer list lifts it', async () => {
    const w = await makeWorld();
    const core = openCore(w, 8);
    const list = (n: number, at: string, paused: string[]) => fs.writeFileSync(path.join(w.inDir, 'standby-revoked.json'), JSON.stringify({ v: 1, n, at, revoked: [], paused }));
    list(5_000_000_000_000, '2026-11-20T09:00:05.000Z', []);
    expect(call(core, w.slotId, 'get_offer').result.isError).toBeUndefined(); // the control: it reads
    // A Mac restored from an old backup sends a lower number (and an earlier time): its pause is kept.
    list(4_000_000_000_000, '2026-11-20T09:00:04.000Z', [w.slotId]);
    expect(call(core, w.slotId, 'get_offer').error?.message).toMatch(PAUSED_RE);
    // An even older list with nothing paused does not lift it.
    list(3_000_000_000_000, '2026-11-20T09:00:03.000Z', []);
    expect(call(core, w.slotId, 'get_offer').error?.message).toMatch(PAUSED_RE);
    // A newer list (the resume) does.
    list(6_000_000_000_000, '2026-11-20T09:00:06.000Z', []);
    expect(call(core, w.slotId, 'get_offer').result.isError).toBeUndefined();
    // A damaged number serves nothing.
    fs.writeFileSync(path.join(w.inDir, 'standby-revoked.json'), JSON.stringify({ v: 1, n: -1, at: '2026-11-20T09:00:07.000Z', revoked: [], paused: [] }));
    expect(call(core, w.slotId, 'get_offer').error?.message).toMatch(/damaged/);
    core.lock();
  });
  it('a server that accepts the upload but does not put the list in place is not reported as told', async () => {
    const w = await makeWorld();
    const core = openCore(w, 8);
    pauseAllGrants(w.root, w.now());
    // The rename "succeeds" but nothing moves: the list never takes the real name on the server.
    const lying: StandbyWire = { ...w.wire, async rename() { /* says done, does nothing */ } };
    const { standbyPanic } = await import('../src/standby/sync.js');
    const r = await standbyPanic(w.root, () => lying, w.now());
    expect(r.on).toBe(true);
    expect(r.told).toBe(false);
    expect(r.message).toMatch(/Standby server not told/);
    expect(loadStandby(w.root).revokePending).toBe(true); // kept for the next opening
    expect(call(core, w.slotId, 'get_offer').result.isError).toBeUndefined(); // and indeed the server still serves it, as the message says
    // The control: with an honest wire the same call is told, and the server holds the pause.
    const ok = await standbyPanic(w.root, () => w.wire, w.now());
    expect(ok.told).toBe(true);
    expect(call(core, w.slotId, 'get_offer').error?.message).toMatch(PAUSED_RE);
    core.lock();
  });
});

// ---------- S-1: strangers cannot pause the owner's Close now ----------

describe('a stranger cannot pause the owner\'s Close now', () => {
  const flood = async (d: Awaited<ReturnType<typeof door>>, body: (i: number) => Record<string, string>, n: number) => {
    for (let i = 0; i < n; i++) {
      const f = d.form(body(i), { 'X-Forwarded-For': `203.0.${Math.floor(i / 250)}.${i % 250}` });
      expect((await d.req('POST', '/close', f.body, f.headers)).status).toBe(401);
    }
  };
  it('a hundred posts with no proof from a hundred addresses: nothing closes, and the owner\'s close token and passphrase still work', async () => {
    const w = await makeWorld();
    const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
    const d = await door(w, core);
    try {
      const o = d.form({ passphrase: PASS, hours: '1' }, { 'X-Forwarded-For': '198.51.100.20' });
      const token = /name="close_token" value="([^"]+)"/.exec((await d.req('POST', '/open', o.body, o.headers)).body)![1];
      await flood(d, () => ({}), 110);
      expect(core.status().open).toBe(true); // the control: no bare post closed it
      // The owner, from another address: opening tries are not paused, and Close now with the token works.
      expect(core.confirm(PASS, '198.51.100.21')).toMatchObject({ ok: true });
      const c = d.form({ close_token: token }, { 'X-Forwarded-For': '198.51.100.20' });
      const r = await d.req('POST', '/close', c.body, c.headers);
      expect(r.status).toBe(200);
      expect(core.status().open).toBe(false);
      expect(core.unlock(PASS, 1, '198.51.100.22')).toMatchObject({ ok: true });
      const p = d.form({ passphrase: PASS }, { 'X-Forwarded-For': '198.51.100.22' });
      expect((await d.req('POST', '/close', p.body, p.headers)).status).toBe(200);
      expectDiskClean(w);
    } finally { d.srv.close(); core.lock(); }
  });
  it('a hundred wrong close tokens from a hundred addresses: nothing closes, and the owner\'s token still closes it', async () => {
    const w = await makeWorld();
    const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
    const d = await door(w, core);
    try {
      const o = d.form({ passphrase: PASS, hours: '1' });
      const token = /name="close_token" value="([^"]+)"/.exec((await d.req('POST', '/open', o.body, o.headers)).body)![1];
      await flood(d, i => ({ close_token: `sample-token-${i}-${'x'.repeat(20)}` }), 110);
      expect(core.status().open).toBe(true);
      const c = d.form({ close_token: token });
      expect((await d.req('POST', '/close', c.body, c.headers)).status).toBe(200);
      expect(core.status().open).toBe(false);
    } finally { d.srv.close(); core.lock(); }
  });
  it('even while wrong passphrases have paused tries, the owner\'s own close token closes; a wrong passphrase still counts (the control)', async () => {
    const w = await makeWorld();
    const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
    const d = await door(w, core);
    try {
      const o = d.form({ passphrase: PASS, hours: '1' }, { 'X-Forwarded-For': '203.0.113.7' });
      const token = /name="close_token" value="([^"]+)"/.exec((await d.req('POST', '/open', o.body, o.headers)).body)![1];
      for (let i = 0; i < 10; i++) { const f = d.form({ passphrase: `wrong ${i}` }, { 'X-Forwarded-For': '203.0.113.7' }); expect((await d.req('POST', '/close', f.body, f.headers)).status).toBe(401); }
      const right = d.form({ passphrase: PASS }, { 'X-Forwarded-For': '203.0.113.7' });
      expect((await d.req('POST', '/close', right.body, right.headers)).body).toMatch(/15 minutes/); // wrong passphrases still pause
      expect(core.status().open).toBe(true);
      const c = d.form({ close_token: token }, { 'X-Forwarded-For': '203.0.113.7' });
      expect((await d.req('POST', '/close', c.body, c.headers)).status).toBe(200);
      expect(core.status().open).toBe(false);
    } finally { d.srv.close(); core.lock(); }
  });
});

// ---------- AUD21-17 case B: other people's wrong passphrases never refuse the owner's right one; IPv6 counted per /64 ----------

describe('a hundred strangers cannot keep the owner out (AUD21-17)', () => {
  const tryOpen = async (d: Awaited<ReturnType<typeof door>>, passphrase: string, from: string) => { const f = d.form({ passphrase, hours: '1' }, { 'X-Forwarded-For': from }); return d.req('POST', '/open', f.body, f.headers); };
  const tryClose = async (d: Awaited<ReturnType<typeof door>>, passphrase: string, from: string) => { const f = d.form({ passphrase }, { 'X-Forwarded-For': from }); return d.req('POST', '/close', f.body, f.headers); };
  it('after 100 wrong passphrases from 100 addresses, the owner\'s right passphrase opens it and then closes it', async () => {
    const w = await makeWorld();
    const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
    const d = await door(w, core);
    try {
      for (let i = 0; i < 100; i++) expect((await tryOpen(d, `wrong passphrase ${i}`, `203.0.113.${i}`)).status).toBe(401);
      expect(core.status().open).toBe(false); // the control: no wrong one opened it
      const opened = await tryOpen(d, PASS, '198.51.100.30');
      expect(opened.status).toBe(200);
      expect(core.status().open).toBe(true);
      // The 100 wrong tries above still stand in the 15-minute window (the old rule refused every passphrase because of them), so
      // a few more wrong ones at /close are enough to show none of them closes it, and the right one then does.
      for (let i = 0; i < 3; i++) expect((await tryClose(d, `wrong passphrase ${i}`, `192.0.2.${i}`)).status).toBe(401);
      expect(core.status().open).toBe(true); // no wrong one closed it
      expect((await tryClose(d, PASS, '198.51.100.31')).status).toBe(200);
      expect(core.status().open).toBe(false);
      expectDiskClean(w);
    } finally { d.srv.close(); core.lock(); }
 }, 180_000);
  it('ten wrong passphrases from one IPv6 /64, each from a different address in it, pause that /64; another /64 is not paused', async () => {
    const w = await makeWorld();
    const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
    const d = await door(w, core);
    try {
      for (let i = 1; i <= 10; i++) expect((await tryOpen(d, `wrong passphrase ${i}`, `2001:db8:1:2::${i.toString(16)}`)).status).toBe(401);
      const same = await tryOpen(d, PASS, '2001:db8:1:2:ffff:ffff:ffff:ff00');
      expect(same.status).toBe(401);
      expect(same.body).toMatch(/15 minutes/);
      expect(core.status().open).toBe(false);
      expect((await tryOpen(d, PASS, '2001:db8:1:3::1')).status).toBe(200);
      expect(core.status().open).toBe(true);
      w.tick(15 * 60_000 + 1);
      core.lock();
      expect((await tryOpen(d, PASS, '2001:db8:1:2::1')).status).toBe(200); // the pause ends after 15 minutes
    } finally { d.srv.close(); core.lock(); }
  });
  it('addresses are counted by IPv6 /64, and IPv4 (also written inside IPv6) as itself', () => {
    expect(addressKey('2001:DB8:0:0:1::1')).toBe('2001:db8:0:0::/64');
    expect(addressKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(addressKey('2001:db8::ffff:1')).toBe(addressKey('2001:db8:0:0:9:8:7:6'));
    expect(addressKey('[2001:db8:1:2::5]')).toBe('2001:db8:1:2::/64');
    expect(addressKey('fe80::1%en0')).toBe('fe80:0:0:0::/64');
    expect(addressKey('::ffff:198.51.100.4')).toBe('198.51.100.4');
    expect(addressKey('198.51.100.4')).toBe('198.51.100.4');
    expect(addressKey('2001:db8:1:2::5')).not.toBe(addressKey('2001:db8:1:3::5'));
    expect(addressKey('not an address')).toBe('not an address');
    expect(addressKey('1::2::3')).toBe('1::2::3');
  });
});

// ---------- AUD21-21: a resume whose fresh copy failed is retried ----------

describe('after a resume, a failed copy is sent again, not forgotten (AUD21-21)', () => {
  it('the list lifts the pause, the copy upload fails: the next tick sends the copy, and the resumed app never keeps the pre-pause copy', async () => {
    const w = await makeWorld();
    const core = openCore(w, 8);
    pauseAllGrants(w.root, w.now());
    expect(endLapsed(w.root, w.now())).toBe(true);
    await pushRevoked(w.root, w.wire, w.now());
    expect(call(core, w.slotId, 'get_offer').error?.message).toMatch(PAUSED_RE); // the control: held while paused
    resumeGrants('all', w.root);
    // A wire that takes the list and refuses the copy (only files named for a copy).
    const copyDown: StandbyWire = { ...w.wire, async upload(n, d) { if (/\.sbp(\.part)?$/.test(n)) throw new Error('The server did not answer.'); return w.wire.upload(n, d); } };
    let wire = copyDown;
    const sync = startStandbySync(w.root, () => wire, { now: w.now });
    try {
      const seqBefore = loadStandby(w.root).seq;
      await sync.tickNow();
      expect(sync.lastError()).toMatch(/did not answer/);
      expect(loadStandby(w.root).seq).toBe(seqBefore); // no new copy yet
      expect(sync.revokePending()).toBe(true); // still not finished: it says so
      // The server comes back: the next tick sends the copy, though the list went through earlier and the mark was clear.
      wire = w.wire;
      await sync.tickNow();
      expect(sync.lastError()).toBeNull();
      expect(loadStandby(w.root).seq).toBeGreaterThan(seqBefore);
      expect(sync.revokePending()).toBe(false);
      expect(call(core, w.slotId, 'get_offer').result.isError).toBeUndefined(); // the resumed app reads again
      expect(core.status().seq).toBeGreaterThan(seqBefore); // and the server loaded the new copy
    } finally { sync.stop(); core.lock(); }
  });
});
