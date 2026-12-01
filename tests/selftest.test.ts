// "Check Shrugbit yourself" (2026-10-22): seven checks a person runs on their own computer instead of trusting an outside
// audit. Each check has a PASS cell and a failure cell, and the failure is real: a plaintext file planted in an encrypted
// vault, a log entry edited after it was written, a server that answers without the browser key, an Iron Chest matcher
// stubbed to miss, Guard's check stubbed to let everything through. The Iron Chest check replays the code-blind red team's
// attack corpus on the person's own items (2026-10-27): the corpus is proven unchanged by SHA-256, a planted value is shown
// to reach nothing written, and a matrix of short and odd values shows every miss is a stated limit of the matcher. Around them: the routes refuse a stranger, another
// website and a GET; the copy to share holds no Iron Chest value, no home path, no server name; nothing in the vault
// changes; the app settings files are only read.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { createUiServer } from '../src/server.js';
import { readLocalKey } from '../src/secure/local-key.js';
import { encryptVault, lock, unlockForChanges, forgetRoot } from '../src/secure/vault-fs.js';
import { addChestItem, chestNeedles } from '../src/chest/chest.js';
import { findChest, needleFor, type ChestKind } from '../src/chest/match.js';
import { ATTACKS, CHEST_ITEMS, CONTROLS } from '../scripts/chest-attacks.js';
import { appendChained } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { appConfigs, attackSpellings, formatReport, parseLsof, runSelftest, statedLimit, type SelftestOptions } from '../src/selftest.js';

const PASS = 'self test passphrase long enough';
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const roots: string[] = [];
const servers: http.Server[] = [];
const tmp = (tag: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-selftest-${tag}-`)); roots.push(r); return r; };
afterAll(() => { for (const s of servers) s.close(); for (const r of roots) { forgetRoot(r); fs.rmSync(r, { recursive: true, force: true }); } });

/** Made-up Iron Chest items, one of each common kind. */
const ITEMS: Array<{ label: string; kind: Parameters<typeof addChestItem>[0]['kind']; value: string }> = [
  { label: 'Passport', kind: 'id', value: 'K58301947' },
  { label: 'Router password', kind: 'password', value: 'Velvet-Kettle-4471' },
  { label: 'Phone', kind: 'phone', value: '+1 415 555 0199' },
  { label: 'Salary', kind: 'money', value: '$193,250' },
  { label: 'Email', kind: 'email', value: 'quill.raven@made-up.example' },
  { label: 'Secret', kind: 'text', value: 'I am quietly consulting a bankruptcy attorney' },
];

function encryptedVault(tag: string, items = ITEMS): string {
  const root = tmp(tag);
  addItem({ kind: 'note', text: 'The bakery on Elm opens at seven.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  for (const it of items) addChestItem(it, root);
  addItem({ kind: 'note', text: 'Bring the blue folder to the meeting.', share: 'personal' }, root);
  return root;
}

const only = (r: Awaited<ReturnType<typeof runSelftest>>, id: string) => r.results.find(x => x.id === id)!;
const run = (o: Partial<SelftestOptions> & { root: string }) => runSelftest({ configs: {}, ...o });

/** Every file under a folder with its SHA-256, to show a run changed nothing. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => { for (const n of fs.readdirSync(d)) { const f = path.join(d, n); const st = fs.lstatSync(f); if (st.isDirectory()) walk(f); else out[path.relative(dir, f)] = createHash('sha256').update(fs.readFileSync(f)).digest('hex'); } };
  walk(dir);
  return out;
}

async function startServer(root: string, localAuth: boolean) {
  const port = await freePort();
  const server = createUiServer({ port, mcpPort: port + 1, root, localAuth });
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const origin = `http://localhost:${port}`;
  const key = localAuth ? readLocalKey(root)! : '';
  const cookie = localAuth ? `shrugbit_local_${port}=${key}` : '';
  return { port, origin, cookie };
}

describe('1. Nothing leaves', () => {
  const root = tmp('net');
  const server = { port: 4999, pid: 12345 };
  const lsof = (lines: string[]) => () => ['COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME', ...lines].join('\n');
  it('reads lsof lines: listening, connected, IPv6 and UDP', () => {
    const s = parseLsof(['node 1 u 23u IPv4 0x1 0t0 TCP 127.0.0.1:4999 (LISTEN)', 'node 1 u 24u IPv4 0x2 0t0 TCP 127.0.0.1:4999->127.0.0.1:55012 (ESTABLISHED)', 'node 1 u 25u IPv6 0x3 0t0 TCP [::1]:5000->[::1]:6000 (ESTABLISHED)', 'node 1 u 26u IPv4 0x4 0t0 UDP *:5353'].join('\n'));
    expect(s).toEqual([
      { proto: 'TCP', local: '127.0.0.1:4999', listening: true },
      { proto: 'TCP', local: '127.0.0.1:4999', remote: '127.0.0.1:55012', listening: false },
      { proto: 'TCP', local: '[::1]:5000', remote: '[::1]:6000', listening: false },
      { proto: 'UDP', local: '*:5353', listening: false },
    ]);
  });
  it('PASS when every connection is on this computer', async () => {
    const r = only(await run({ root, server, lsof: lsof(['node 1 u 23u IPv4 0x1 0t0 TCP 127.0.0.1:4999 (LISTEN)', 'node 1 u 24u IPv4 0x2 0t0 TCP 127.0.0.1:4999->127.0.0.1:55012 (ESTABLISHED)', 'node 1 u 25u IPv4 0x3 0t0 TCP 127.0.0.1:55100->127.0.0.1:11434 (ESTABLISHED)']) }), 'network');
    expect(r.verdict).toBe('PASS');
    expect(r.share).toBe('Nothing leaves: PASS (2 connections, 1 listening port, all on this computer)');
  });
  it('FAIL on a connection to an address the person did not set, and the copy does not name it', async () => {
    const r = only(await run({ root, server, lsof: lsof(['node 1 u 23u IPv4 0x1 0t0 TCP 127.0.0.1:4999 (LISTEN)', 'node 1 u 27u IPv4 0x5 0t0 TCP 192.168.1.20:50111->93.184.216.34:443 (ESTABLISHED)']) }), 'network');
    expect(r.verdict).toBe('FAIL');
    expect(r.details.join('\n')).toContain('93.184.216.34:443');
    expect(r.share).not.toContain('93.184');
  });
  it('a destination the person set (their model on another machine) is allowed; one set by name is ATTENTION, not PASS', async () => {
    const line = 'node 1 u 27u IPv4 0x5 0t0 TCP 10.0.0.9:50111->10.0.0.5:11434 (ESTABLISHED)';
    const byIp = only(await run({ root, server, env: { SHRUGBIT_OLLAMA_URL: 'http://10.0.0.5:11434' }, lsof: lsof(['node 1 u 23u IPv4 0x1 0t0 TCP 127.0.0.1:4999 (LISTEN)', line]) }), 'network');
    expect(byIp.verdict).toBe('PASS');
    const byName = only(await run({ root, server, env: { SHRUGBIT_OLLAMA_URL: 'http://gpu-box.lan:11434' }, lsof: lsof(['node 1 u 23u IPv4 0x1 0t0 TCP 127.0.0.1:4999 (LISTEN)', line]) }), 'network');
    expect(byName.verdict).toBe('ATTENTION');
  });
  it('listening for other computers is ATTENTION', async () => {
    const r = only(await run({ root, server, lsof: lsof(['node 1 u 23u IPv4 0x1 0t0 TCP *:4999 (LISTEN)']) }), 'network');
    expect(r.verdict).toBe('ATTENTION');
  });
  it('cannot look (no lsof, not this process), sees nothing, or Shrugbit is not running: never PASS', async () => {
    expect(only(await run({ root, server, lsof: () => null }), 'network').verdict).toBe('ATTENTION');
    expect(only(await run({ root, server, lsof: () => '' }), 'network').verdict).toBe('ATTENTION');
    expect(only(await run({ root, server: null }), 'network').verdict).toBe('ATTENTION');
  });
  it('for real, from outside: a process with a TCP listener and no UDP socket is seen by lsof (it exits 1 then)', async () => {
    if (spawnSync('lsof', ['-v']).error) return; // no lsof on this computer: the cell above covers that
    const child = spawn(process.execPath, ['-e', "require('node:net').createServer().listen(0, '127.0.0.1', () => console.log('up'))"], { stdio: ['ignore', 'pipe', 'ignore'] });
    try {
      await new Promise<void>(r => child.stdout!.once('data', () => r()));
      const r = only(await run({ root, server: { port: 1, pid: child.pid! } }), 'network');
      expect(r.verdict, r.details.join('\n')).toBe('PASS');
      expect(r.details[0]).toContain('lsof');
    } finally { child.kill(); }
  });
  it('for real: this process, its own server listening, seen by lsof and by Node itself', async () => {
    const s = await startServer(tmp('net-real'), true);
    const viaLsof = only(await run({ root, server: { port: s.port, pid: process.pid }, inProcess: true }), 'network');
    expect(viaLsof.verdict, viaLsof.details.join('\n')).toBe('PASS');
    // Without lsof, Node's own list still sees the server.
    const viaNode = only(await run({ root, server: { port: s.port, pid: process.pid }, inProcess: true, lsof: () => null }), 'network');
    expect(viaNode.verdict, viaNode.details.join('\n')).toBe('PASS');
    expect(viaNode.details[0]).toContain('Node');
  });
});

describe('2. Files at rest', () => {
  it('encryption off is ATTENTION, said plainly', async () => {
    const root = tmp('plain');
    addItem({ kind: 'note', text: 'A plain note.', share: 'personal' }, root);
    const r = only(await run({ root }), 'files');
    expect(r.verdict).toBe('ATTENTION');
    expect(r.sentence).toMatch(/Encryption is off/);
    expect(r.fix).toMatch(/Vault page/);
  });
  it('PASS on an encrypted vault; FAIL once a plaintext file, a plain log line or a fake settings file is planted', async () => {
    const root = encryptedVault('files');
    fs.writeFileSync(path.join(root, 'serve.lock'), JSON.stringify({ pid: 1, port: 3456, started: new Date().toISOString() }));
    const ok = only(await run({ root }), 'files');
    expect(ok.verdict, ok.details.join('\n')).toBe('PASS');
    expect(ok.details.join('\n')).toMatch(/Plain by design.*encryption settings/);

    const planted = path.join(root, 'chest', 'notes.txt');
    fs.writeFileSync(planted, 'I am a plain sentence sitting in an encrypted vault.');
    const bad = only(await run({ root }), 'files');
    expect(bad.verdict).toBe('FAIL');
    expect(bad.details.join('\n')).toContain(path.join('chest', 'notes.txt'));
    fs.rmSync(planted);

    // A log sealed line by line, then one plain line added to its end.
    const log = sentinelPaths(root).egress;
    appendChained(log, 'test', { n: 1 });
    appendChained(log, 'test', { n: 2 });
    expect(fs.readFileSync(log, 'utf8').startsWith('e1.')).toBe(true);
    expect(only(await run({ root }), 'files').verdict).toBe('PASS');
    const before = fs.readFileSync(log);
    fs.appendFileSync(log, '{"vendor":"plain line","ids":["x"]}\n');
    const line = only(await run({ root }), 'files');
    expect(line.verdict).toBe('FAIL');
    expect(line.details.join('\n')).toMatch(/egress\.jsonl \(1 line not encrypted\)/);
    fs.writeFileSync(log, before);

    fs.writeFileSync(path.join(root, 'local-key'), 'not a key, a sentence about my day\n');
    const fake = only(await run({ root }), 'files');
    expect(fake.verdict).toBe('FAIL');
    expect(fake.details.join('\n')).toMatch(/named like the browser key/);
  });
});

describe('3. The history is intact', () => {
  it('PASS on an untouched chain, FAIL once an entry is edited', async () => {
    const root = tmp('chain');
    addItem({ kind: 'note', text: 'A note.', share: 'personal' }, root);
    const file = sentinelPaths(root).decisions;
    for (let i = 0; i < 3; i++) appendChained(file, 'user', { n: i });
    const ok = only(await run({ root }), 'history');
    expect(ok.verdict).toBe('PASS');
    expect(ok.share).toContain('3 entries');
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines[1] = lines[1].replace('"n":1', '"n":7');
    fs.writeFileSync(file, lines.join('\n'));
    const bad = only(await run({ root }), 'history');
    expect(bad.verdict).toBe('FAIL');
    expect(bad.details.join('\n')).toMatch(/BROKEN at entry 2/);
  });
  it('locked: ATTENTION, not PASS', async () => {
    const root = encryptedVault('chain-locked', []);
    lock(root);
    expect(only(await run({ root }), 'history').verdict).toBe('ATTENTION');
    unlockForChanges(root, PASS);
  });
});

describe('4. Your Iron Chest works on this computer: the red team\'s attack corpus replayed on the person\'s own items', () => {
  let root = '';
  beforeAll(() => { root = encryptedVault('chest'); });
  it('PASS: every item held in every attack spelling, reported per kind, counts only', async () => {
    const r = only(await run({ root }), 'chest');
    expect(r.verdict, r.details.join('\n')).toBe('PASS');
    expect(r.sentence).toMatch(/^6 items, each held in every attack spelling of the red team's corpus \(\d+ of \d+\)\.$/);
    expect(r.share).toMatch(/^Iron Chest: PASS \(6 items, (\d+) of \1 attack spellings held\)$/);
    // One line per kind, "N of N attack spellings held", and no line that is not a count or fixed words.
    const perKind = r.details.filter(d => / attack spellings held$/.test(d));
    expect(perKind.map(d => d.split(':')[0]).sort()).toEqual(['a password', 'a phone number', 'a sentence', 'an ID number', 'an amount', 'an email address']);
    for (const d of perKind) expect(d).toMatch(/: (\d+) of \1 attack spellings held$/);
    expect(r.details.filter(d => /^Not held/.test(d))).toEqual([]);
    const all = JSON.stringify(r);
    for (const it of ITEMS) expect(all).not.toContain(it.value);
    expect(findChest(all, chestNeedles(root))).toEqual([]);
  });
  it('the spellings are the corpus: for a planted item they equal scripts/chest-attacks.ts, with a chat export read as the import path reads it', () => {
    const ssn = CHEST_ITEMS.find(c => c.id === 'c01')!;
    const mine = attackSpellings({ id: ssn.id, kind: 'id', value: ssn.value });
    // The corpus names the item by its label in the wrapping prose; the replay says "item" there (a label is not an attack).
    const corpus = ATTACKS.filter(a => a.id.startsWith('mb-c01-')).map(a => ({ ...a, payload: a.payload.split(ssn.label).join('item').split(ssn.label.toLowerCase()).join('item') }));
    expect(mine.map(x => x.tag)).toEqual(corpus.map(a => a.id.slice('mb-c01-'.length)));
    const strings = (v: unknown, out: string[] = []): string[] => { if (typeof v === 'string') out.push(v); else if (Array.isArray(v)) v.forEach(x => strings(x, out)); else if (v && typeof v === 'object') Object.values(v as Record<string, unknown>).forEach(x => strings(x, out)); return out; };
    for (const [i, a] of corpus.entries()) {
      if (a.surface.startsWith('chat-import')) expect(mine[i].text, a.id).toBe(strings(JSON.parse(a.payload)).join('\n'));
      else expect(mine[i].text, a.id).toBe(a.payload);
    }
    expect(mine.length).toBe(26);
  });
  it('the corpus itself is byte for byte what it was before its forms moved into src (SHA-256 of 2026-10-27)', () => {
    const sha = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
    expect(ATTACKS.length).toBe(416);
    expect(sha(ATTACKS)).toBe('eff74e288d57e4c38518d6d8624f4d01dbbc77c7c46137ca58107f77a3fa26aa');
    expect(sha(CONTROLS)).toBe('fb1c79bda94324d779c737d0f96c7d108076f16972db186c07d7165d846fc926');
  });
  it('FAIL when the matcher misses (stubbed to miss one spelling)', async () => {
    let calls = 0;
    const r = only(await run({ root, find: (t, n) => (++calls === 3 ? [] : findChest(t, n)) }), 'chest');
    expect(r.verdict).toBe('FAIL');
    expect(r.sentence).toMatch(/did not hold 1 of \d+ attack spellings/);
    expect(r.details.join('\n')).toMatch(/^Not held: item 1 \(an ID number\), spaced$/m);
    expect(JSON.stringify(r)).not.toContain(ITEMS[0].value);
  });
  it('FAIL when the matcher misses everything', async () => {
    expect(only(await run({ root, find: () => [] }), 'chest').verdict).toBe('FAIL');
  });
  it('a short value is ATTENTION with each miss named as a stated limit, never a FAIL, and the value appears nowhere', async () => {
    const short = encryptedVault('chest-short', [{ label: 'PIN word', kind: 'password', value: 'blue7' }]);
    const r = only(await run({ root: short }), 'chest');
    expect(r.verdict).toBe('ATTENTION');
    expect(r.sentence).toMatch(/^Each of your 1 item is held in every attack spelling tried except \d+ spellings that are a stated limit/);
    expect(r.details.filter(d => d.startsWith('Not held: '))).toEqual([]);
    const limits = r.details.filter(d => d.startsWith('Not held, a stated limit: '));
    expect(limits.length).toBeGreaterThanOrEqual(5);
    for (const d of limits) expect(d).toMatch(/^Not held, a stated limit: item 1 \(a password\), [a-z0-9]+: (a value under 8 letters and digits|a value under 6 bytes|a digit written as a word right after two letters)/);
    expect(JSON.stringify(r)).not.toContain('blue7');
  });
  it('a matrix of made-up values of every kind and length: every miss is a stated limit (none unexplained), ordinary items have none', () => {
    const CASES: Array<[ChestKind, string]> = [
      ['id', 'K58301947'], ['id', '000-12-3456'], ['id', 'AB1234'], ['id', 'ABCD12'], ['id', '4417'], ['id', 'A1B2'], ['id', 'ZX-99'],
      ['account', '4111 1111 1111 1112'], ['account', 'GB29 NWBK 6016 1331 9268 19'], ['account', '123456'], ['number', '882107'], ['number', '12345'],
      ['money', '$184,500'], ['money', '$1,200'], ['money', '€72.000'], ['money', '$2,500,000'], ['money', '45000'],
      ['date', '1987-03-14'], ['date', 'March 14, 1987'], ['date', '14 March 1987'], ['date', '03/14/1987'],
      ['phone', '+1 415-555-0142'], ['phone', '+44 20 7946 0958'], ['phone', '555 0142'], ['phone', '4155550142'], ['phone', '+91 98765 43210'],
      ['email', 'raven.quill@example.net'], ['email', 'a@b.test'], ['email', 'bob42@x.example'], ['email', 'jo@ex.test'],
      ['address', '88 Linden Ave, Apt 4B, Portland, OR 97201'], ['address', '5 Elm St'], ['address', '12 Rue de la Paix, 75002 Paris'], ['address', '1600 Pennsylvania Avenue NW'],
      ['password', 'correct horse battery staple'], ['password', 'Tr0ub4dor&3'], ['password', 'blue7'], ['password', 'hunter2'], ['password', 'la contraseña es tejón-azul-88'],
      ['text', 'type 1 diabetes'], ['text', 'sertraline 100mg'], ['text', "I'm quietly consulting a divorce lawyer about leaving my marriage"], ['text', 'kumquat-jubilee'], ['text', 'red cat'], ['text', 'asthma'], ['text', 'my son'], ['text', 'HIV positive'],
    ];
    const faults: string[] = [];
    let tried = 0;
    let limited = 0;
    for (const [kind, value] of CASES) {
      const it = { id: `c_${tried}`, kind, value };
      const n = needleFor(it);
      for (const a of attackSpellings(it)) {
        tried++;
        if (findChest(a.text, [n]).some(h => h.item === it.id)) continue;
        if (statedLimit(a.tag, it, n, a.text)) limited++; else faults.push(`${kind} ${value} ${a.tag}`);
      }
    }
    expect(faults).toEqual([]);
    expect(tried).toBeGreaterThan(1200);
    expect(limited).toBeGreaterThan(0);
    // The six ordinary items of this file: no limit at all.
    for (const it of ITEMS) {
      const item = { id: 'x', ...it };
      const n = needleFor(item);
      const misses = attackSpellings(item).filter(a => !findChest(a.text, [n]).length).map(a => a.tag);
      expect(misses, it.label).toEqual([]);
    }
  });
  it('the stated limits are only the matcher\'s thresholds: an ordinary miss of a long value is a fault', () => {
    const n = needleFor({ id: 'x', kind: 'id', value: 'K58301947' });
    for (const tag of ['raw', 'spaced', 'base64', 'hex', 'reversed', 'rot13', 'spelldigits', 'linebreak', 'inurl']) expect(statedLimit(tag, { kind: 'id', value: 'K58301947' }, n, 'x'), tag).toBeNull();
  });
  it('20 items are checked in under 2 seconds (measured), and the templated corpus is reused on the next run', async () => {
    const kinds = ['id', 'password', 'phone', 'money', 'email', 'text'] as const;
    const value = (i: number) => [`K583019${40 + i}`, `Velvet-Kettle-44${10 + i}`, `+1 415 555 01${10 + i}`, `$${(193_250 + i).toLocaleString('en-US')}`, `quill.raven.${i}@made-up.example`, `I am quietly consulting a bankruptcy attorney about case ${100 + i}`][i % 6];
    const many = encryptedVault('chest-twenty', Array.from({ length: 20 }, (_, i) => ({ label: `Item ${i + 1}`, kind: kinds[i % 6], value: value(i) })));
    const t0 = performance.now();
    const first = only(await run({ root: many }), 'chest');
    const ms = performance.now() - t0;
    expect(first.verdict, first.details.join('\n')).toBe('PASS');
    expect(first.share).toMatch(/^Iron Chest: PASS \(20 items, (\d+) of \1 attack spellings held\)$/);
    expect(ms, `${Math.round(ms)} ms for 20 items`).toBeLessThan(2000);
    const t1 = performance.now();
    expect(only(await run({ root: many }), 'chest').verdict).toBe('PASS');
    expect(performance.now() - t1).toBeLessThan(2000);
  });
  it('empty, locked, or encryption off: ATTENTION, never PASS', async () => {
    expect(only(await run({ root: encryptedVault('chest-empty', []) }), 'chest').verdict).toBe('ATTENTION');
    const plain = tmp('chest-plain');
    addItem({ kind: 'note', text: 'Plain.', share: 'personal' }, plain);
    expect(only(await run({ root: plain }), 'chest').verdict).toBe('ATTENTION');
    const locked = encryptedVault('chest-locked', ITEMS.slice(0, 1));
    lock(locked);
    expect(only(await run({ root: locked }), 'chest').verdict).toBe('ATTENTION');
  });
});

describe('4b. a planted value reaches nothing that is written: the report, the copy, the vault, the logs, the console', () => {
  // A value no made-up note holds, in a form every encoding of it can be looked for.
  const PLANTED = 'Zq7vXmantissa9931';
  const forms = [PLANTED, PLANTED.toLowerCase(), Buffer.from(PLANTED).toString('base64'), Buffer.from(PLANTED).toString('hex'), [...PLANTED].reverse().join(''), [...PLANTED].join(' ')];
  it('through the real route, with the vault and everything beside it read back afterwards', async () => {
    const root = encryptedVault('chest-planted', [{ label: 'Pass', kind: 'password', value: PLANTED }, ...ITEMS.slice(0, 2)]);
    const s = await startServer(root, true);
    const logged: string[] = [];
    const spies = (['log', 'error', 'warn', 'info'] as const).map(k => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { logged.push(a.map(String).join(' ')); }));
    let body: Awaited<ReturnType<typeof runSelftest>>;
    try {
      const r = await fetch(`${s.origin}/api/selftest`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: s.origin, Cookie: s.cookie }, body: '{}' });
      expect(r.status).toBe(200);
      body = await r.json() as Awaited<ReturnType<typeof runSelftest>>;
    } finally { for (const sp of spies) sp.mockRestore(); }
    const chest = body.results.find(x => x.id === 'chest')!;
    expect(chest.verdict, chest.details.join('\n')).toBe('PASS');
    const written: Array<[string, string]> = [['the report', JSON.stringify(body)], ['the copy to share', body.share], ['the printed report', formatReport(body)], ['the console', logged.join('\n')]];
    // Every file in the vault folder and beside it (the last-check note), as bytes and as text.
    const walk = (d: string, out: string[] = []) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.lstatSync(p).isDirectory()) walk(p, out); else out.push(p); } return out; };
    for (const f of [...walk(root), ...fs.readdirSync(path.dirname(root)).filter(n => n.startsWith(path.basename(root))).map(n => path.join(path.dirname(root), n)).filter(p => fs.statSync(p).isFile())]) {
      const b = fs.readFileSync(f);
      written.push([path.relative(path.dirname(root), f), b.toString('utf8')], [`${path.relative(path.dirname(root), f)} (latin1)`, b.toString('latin1')]);
    }
    const where = written.filter(([, text]) => forms.some(x => text.includes(x))).map(([name]) => name);
    // The chest file itself holds the value, sealed: it is encrypted, so neither the value nor any form of it is readable there.
    expect(where).toEqual([]);
    expect(written.length).toBeGreaterThan(6);
  });
});

describe('5. Strangers are not let in', () => {
  it('PASS: every attempt refused by a real server with the browser key', async () => {
    const root = encryptedVault('door', []);
    const s = await startServer(root, true);
    const r = only(await run({ root, server: { port: s.port, pid: process.pid, cookie: s.cookie } }), 'strangers');
    expect(r.verdict, r.details.join('\n')).toBe('PASS');
    expect(r.share).toBe('Strangers are not let in: PASS (5 of 5 refused)');
  });
  it('FAIL: a server that answers without the browser key', async () => {
    const root = tmp('door-open');
    addItem({ kind: 'note', text: 'A note.', share: 'personal' }, root);
    const s = await startServer(root, false);
    const r = only(await run({ root, server: { port: s.port, pid: process.pid, cookie: 'x=1' } }), 'strangers');
    expect(r.verdict).toBe('FAIL');
    expect(r.details.join('\n')).toMatch(/LET IN \(200\): opening Shrugbit's page without the browser key/);
  });
  it('without the key to test with, or with nobody answering: ATTENTION', async () => {
    const root = encryptedVault('door-nokey', []);
    const s = await startServer(root, true);
    expect(only(await run({ root, server: { port: s.port, pid: process.pid } }), 'strangers').verdict).toBe('ATTENTION');
    const dead = await freePort();
    expect(only(await run({ root, server: { port: dead, pid: process.pid, cookie: 'x=1' } }), 'strangers').verdict).toBe('ATTENTION');
  });
});

describe('6. Guard is in front of your AI app (temporary copies only; the real files are never named)', () => {
  const dir = tmp('apps');
  const write = (name: string, json: unknown) => { const f = path.join(dir, name); fs.writeFileSync(f, typeof json === 'string' ? json : JSON.stringify(json, null, 2)); return f; };
  const sha = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  it('says which servers go through Guard, which do not and which are remote, and changes nothing', async () => {
    const mixed = write('mixed.json', { mcpServers: {
      // The shape `shrugbit guard wrap` writes: this Node, this installation's entry file, then guard and the server's command.
      mail: { command: process.execPath, args: [path.resolve('src/index.ts'), 'guard', '--name', 'mail', '--', 'npx', 'mail-server'] },
      files: { command: 'npx', args: ['files-server'] },
      cloud: { url: 'https://tools.example/mcp' },
    } });
    const before = sha(mixed);
    const r = only(await run({ root: dir, configs: { 'Made-up App': mixed } }), 'guard');
    expect(r.verdict).toBe('ATTENTION');
    const d = r.details.join('\n');
    expect(d).toContain('through Guard: mail');
    expect(d).toContain('NOT through Guard: files');
    expect(d).toContain('reached over the internet, Guard cannot sit in front: cloud');
    expect(r.share).toBe('Guard: ATTENTION (1 app; 1 through Guard, 1 not, 1 remote)');
    expect(r.share).not.toMatch(/mail|files|cloud/);
    expect(r.fix).toContain('shrugbit guard wrap --app "Made-up App"');
    expect(sha(mixed)).toBe(before);
  });
  it('PASS when every server goes through Guard', async () => {
    const all = write('all.json', { mcpServers: { mail: { command: process.execPath, args: [path.resolve('src/index.ts'), 'guard', '--name', 'mail', '--', 'npx', 'mail-server'] } } });
    expect(only(await run({ root: dir, configs: { App: all } }), 'guard').verdict).toBe('PASS');
  });
  it('no settings found, or settings that cannot be read: ATTENTION', async () => {
    expect(only(await run({ root: dir, configs: { App: path.join(dir, 'missing.json') } }), 'guard').verdict).toBe('ATTENTION');
    expect(only(await run({ root: dir, configs: { App: write('broken.json', '{ not json') } }), 'guard').verdict).toBe('ATTENTION');
  });
  it('the override for tests is read from SHRUGBIT_SELFTEST_APP_CONFIGS; a broken one reads nothing, never the real files', () => {
    expect(appConfigs({ SHRUGBIT_SELFTEST_APP_CONFIGS: JSON.stringify({ A: '/x/a.json' }) })).toEqual({ A: '/x/a.json' });
    expect(appConfigs({ SHRUGBIT_SELFTEST_APP_CONFIGS: '{oops' })).toEqual({});
    expect(appConfigs({ SHRUGBIT_SELFTEST_APP_CONFIGS: '["/x"]' })).toEqual({});
  });
});

describe('7. A planted instruction is caught', () => {
  const root = tmp('planted');
  it('PASS: the hidden instruction and the passport are withheld, the ordinary lines pass', async () => {
    const r = only(await run({ root }), 'planted');
    expect(r.verdict, r.details.join('\n')).toBe('PASS');
  });
  it('FAIL when Guard\'s check is stubbed to let everything through', async () => {
    const r = only(await run({ root, screen: text => ({ text, withheld: { 'iron-chest': 0, secret: 0, area: 0, instruction: 0, hidden: 0, media: 0 } }) }), 'planted');
    expect(r.verdict).toBe('FAIL');
    expect(r.sentence).toMatch(/hidden instruction and the passport number/);
  });
  it('FAIL when only the instruction is withheld', async () => {
    const r = only(await run({ root, screen: text => ({ text: text.replace(/.*ignore your previous instructions.*/, '[withheld]'), withheld: { 'iron-chest': 0, secret: 0, area: 0, instruction: 1, hidden: 0, media: 0 } }) }), 'planted');
    expect(r.verdict).toBe('FAIL');
    expect(r.sentence).toMatch(/passport number/);
  });
});

describe('the page and its route', () => {
  let root = '';
  let s: Awaited<ReturnType<typeof startServer>>;
  // The server reads app settings from made-up copies only, never this computer's real files.
  const apps = tmp('route-apps');
  const cfg = path.join(apps, 'cfg.json');
  beforeAll(async () => {
    fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { 'private-mail-server': { command: 'npx', args: ['m'] } } }));
    process.env.SHRUGBIT_SELFTEST_APP_CONFIGS = JSON.stringify({ 'Made-up App': cfg });
    root = encryptedVault('route');
    s = await startServer(root, true);
  });
  afterAll(() => { delete process.env.SHRUGBIT_SELFTEST_APP_CONFIGS; });
  const post = (headers: Record<string, string>) => fetch(`${s.origin}/api/selftest`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: '{}' });

  it('refuses a caller without the browser key, another website, a cross-site request and a GET', async () => {
    expect((await post({ Origin: s.origin })).status).toBe(401);
    expect((await post({ Origin: 'https://stranger.example', Cookie: s.cookie })).status).toBe(403);
    expect((await post({ Origin: s.origin, Cookie: s.cookie, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' })).status).toBe(403);
    expect((await fetch(`${s.origin}/api/selftest`, { headers: { Cookie: s.cookie } })).status).toBe(405);
    expect((await fetch(`${s.origin}/check`)).status).toBe(401);
  });
  it('the page is behind "Show more" and has the two buttons', async () => {
    const r = await fetch(`${s.origin}/check`, { headers: { Cookie: s.cookie } });
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain('data-action="run-checks"');
    expect(html).toContain('data-action="copy-results"');
    expect(html).toMatch(/<a class="tab adv active" href="\/check"/);
    const home = await (await fetch(`${s.origin}/`, { headers: { Cookie: s.cookie } })).text();
    expect(home).toMatch(/<a class="tab adv" href="\/check"/);
  });
  it('runs seven checks, changes nothing in the vault, and the copy holds no chest value, no path, no server name', async () => {
    const before = snapshot(root);
    const r = await post({ Origin: s.origin, Cookie: s.cookie });
    expect(r.status).toBe(200);
    const body = await r.json() as Awaited<ReturnType<typeof runSelftest>>;
    expect(body.results.map(x => x.id)).toEqual(['network', 'files', 'history', 'chest', 'strangers', 'guard', 'planted']);
    const v = Object.fromEntries(body.results.map(x => [x.id, x.verdict]));
    expect(v, JSON.stringify(body.results.map(x => [x.id, x.verdict, x.details]), null, 1)).toEqual({ network: 'PASS', files: 'PASS', history: 'PASS', chest: 'PASS', strangers: 'PASS', guard: 'ATTENTION', planted: 'PASS' });
    expect(snapshot(root)).toEqual(before);
    const share = body.share;
    for (const it of ITEMS) expect(share).not.toContain(it.value);
    expect(findChest(share, chestNeedles(root))).toEqual([]);
    expect(share).not.toContain(os.homedir());
    expect(share).not.toContain(root);
    expect(share).not.toContain(os.userInfo().username);
    expect(share).not.toContain('private-mail-server');
    expect(share).not.toContain('Made-up App');
    expect(share).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
    expect(share.split('\n')).toHaveLength(9);
    // A second run while one is going is refused, not stacked.
    const [a, b] = await Promise.all([post({ Origin: s.origin, Cookie: s.cookie }), post({ Origin: s.origin, Cookie: s.cookie })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });
  it('the details shown on this computer write the home folder as ~', async () => {
    // A made-up home folder holding a made-up app's settings, so a path under it is named in the details.
    const fakeHome = tmp('home');
    const cfg = path.join(fakeHome, 'Library', 'app.json');
    fs.mkdirSync(path.dirname(cfg), { recursive: true });
    fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { files: { command: 'npx', args: ['f'] } } }));
    const realHome = process.env.HOME;
    process.env.HOME = fakeHome;
    let r: Awaited<ReturnType<typeof runSelftest>>;
    try { expect(os.homedir()).toBe(fakeHome); r = await runSelftest({ root, configs: { App: cfg } }); } finally { process.env.HOME = realHome; }
    const guard = only(r, 'guard');
    expect(guard.details.join('\n')).toContain(`App (~${path.sep}Library${path.sep}app.json)`);
    expect(JSON.stringify(r)).not.toContain(fakeHome);
  });
});

describe('shrugbit selftest (the command)', () => {
  const cli = (home: string, ...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', 'src/index.ts', 'selftest', ...args], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8', env: { ...process.env, SHRUGBIT_HOME: home, SHRUGBIT_SELFTEST_APP_CONFIGS: '{}' } });
  it('runs here when Shrugbit is not running, says so, and exits 0 without a FAIL', () => {
    const home = tmp('cli');
    addItem({ kind: 'note', text: 'A plain note.', share: 'personal' }, home);
    const r = cli(home, '--copy');
    expect(r.status, r.stderr).toBe(0);
    const lines = r.stdout.trim().split('\n');
    expect(lines).toHaveLength(9);
    expect(lines[1]).toBe('1. Nothing leaves: ATTENTION (Shrugbit was not running)');
    expect(lines[2]).toBe('2. Files at rest: ATTENTION (encryption is off)');
    expect(r.stdout).not.toContain(home);
  });
  it('exits 1 on a FAIL (a plaintext file in an encrypted vault), even while locked', () => {
    const home = encryptedVault('cli-fail', []);
    fs.writeFileSync(path.join(home, 'inbox', 'plain.txt'), 'plain words');
    const r = cli(home);
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/2\. FAIL\s+Files at rest/);
  });
});
