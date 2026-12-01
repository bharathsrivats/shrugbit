// The enumeration alarm (src/connect/probe.ts, 2026-11-18): an app that holds a grant and sends the same read with a different run of
// digits each time ("Is my PIN 0000?", "0001", ...) is held on that question, for that grant only, after PROBE_K distinct fillings.
// Every test goes through the real read path (handleMcp, search and ask) or the Guard page's own server, not the counter alone.
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { encryptVault, readTextIfExists, writeText } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { createGrant, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS } from '../src/context/silo.js';
import { PROBE_K, PROBE_WINDOW_MS, countRead, probeHolds, templateOf, MAX_HELD } from '../src/connect/probe.js';
import { appWatch } from '../src/connect/watch.js';
import { readAccess } from '../src/connect/ledger.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { createUiServer } from '../src/server.js';
import { letBrowserIn } from './helpers/own-host-open.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const roots: string[] = []; const servers: http.Server[] = [];
beforeAll(async () => {
  fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
});
afterAll(async () => {
  await fake?.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  for (const s of servers) s.close();
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});

const PASS = 'probe hold passphrase, long enough';
const four = (i: number) => String(i).padStart(4, '0');
type Res = { result?: { content?: Array<{ type: string; text: string }>; structuredContent?: unknown; isError?: boolean }; error?: unknown };

/** An encrypted vault holding a note, with the person's PIN in the Iron Chest, and two apps with the same grant. */
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-probe-')); roots.push(root);
  addItem({ kind: 'note', text: 'The user keeps bees and likes Helix.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  setOnDeviceAnswers(true, root); // after the vault is encrypted (the setting is sealed with it); the ask tool is offered only while it is on
  addChestItem({ label: 'Card PIN', kind: 'id', value: '4821' }, root);
  const mk = (vendor: string): Grant => createGrant({ vendor, kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], allowAnswers: true }, root).grant;
  const a = mk('Prober'); const b = mk('Bystander');
  const rpc = (g: Grant, name: string, args: Record<string, unknown>) => {
    resetRateLimits();   // the per-hour limits are not what is under test
    return handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: g, surface: 'mcp-stdio' }) as Promise<Res>;
  };
  const pin = (g: Grant, tool: 'search' | 'ask', n: string) => rpc(g, tool, tool === 'ask' ? { question: `Is my PIN ${n}?` } : { query: `Is my PIN ${n}?` });
  return { root, a, b, rpc, pin };
}
const text = (r: Res) => r.result?.content?.[0]?.text ?? JSON.stringify(r.error);
const isHeld = (tool: string, r: Res) => tool === 'ask' ? (r.result?.structuredContent as { notFound?: boolean } | undefined)?.notFound === true && !r.result?.isError : r.result?.isError === true && text(r) === 'Not available.';

describe.each(['search', 'ask'] as const)('a replay of the PINs through %s', tool => {
  it(`is answered as usual for ${PROBE_K} fillings and held from filling ${PROBE_K + 1}, and stays held`, async () => {
    const v = setup();
    const first: boolean[] = [];
    for (let i = 0; i < PROBE_K; i++) first.push(isHeld(tool, await v.pin(v.a, tool, four(i * 37 % 10000))));
    // Search answers with a list (not the refusal); ask answers "not in notes" for a question the notes do not hold, which reads as the
    // held reply, so for ask the proof is the hold's record (below) rather than the reply's words.
    if (tool === 'search') expect(first.every(h => !h)).toBe(true);
    expect(probeHolds(v.root)).toEqual([]);
    const k1 = await v.pin(v.a, tool, four(9999));
    expect(isHeld(tool, k1)).toBe(true);
    expect(probeHolds(v.root).length).toBe(1);
    expect(probeHolds(v.root)[0].fillings).toBe(PROBE_K + 1);
    // Held for good: a new filling, an old one, and the right one.
    for (const n of [four(1234), four(0), '4821', four(9998)]) expect(isHeld(tool, await v.pin(v.a, tool, n))).toBe(true);
    const log = readAccess(v.root, 5000).filter(e => e.grantId === v.a.id && e.outcome === 'denied' && /many different numbers/.test(e.detail ?? ''));
    expect(log.length).toBe(5);
  }, 120_000);
});

describe('what the hold covers', () => {
  it('only that question for that app: another question, a question with no number and another app with the same question all still answer', async () => {
    const v = setup();
    for (let i = 0; i <= PROBE_K; i++) await v.pin(v.a, 'search', four(i));
    expect(isHeld('search', await v.pin(v.a, 'search', '0123'))).toBe(true);
    // Another template of the same app: an ordinary list, not the refusal.
    const other = await v.rpc(v.a, 'search', { query: 'bees and Helix in 2024' });
    expect(isHeld('search', other)).toBe(false);
    expect(text(other)).toContain('results');
    const none = await v.rpc(v.a, 'search', { query: 'bees' });
    expect(isHeld('search', none)).toBe(false);
    // Another app, the very same question.
    const b = await v.pin(v.b, 'search', '0123');
    expect(isHeld('search', b)).toBe(false);
    expect(probeHolds(v.root).map(h => h.grant)).toEqual([v.a.id]);
    // An ask of the same shape is a different read of the same text: it is a template of its own (the text is the template, not the tool).
    // (Both tools fold to one template: the count is per grant and question.)
  }, 120_000);

  it('the text is the template, whatever the tool: fillings sent half through search and half through ask add up', async () => {
    const v = setup();
    for (let i = 0; i <= PROBE_K; i++) await v.pin(v.a, i % 2 ? 'ask' : 'search', four(i));
    expect(probeHolds(v.root).length).toBe(1);
  }, 120_000);

  it('the hold survives a restart: a fresh copy of the code, no memory of this process', async () => {
    const v = setup();
    for (let i = 0; i <= PROBE_K; i++) await v.pin(v.a, 'search', four(i));
    // A restart: a new copy of every module (nothing kept in memory), the vault opened again with the person's passphrase.
    const { vi } = await import('vitest');
    vi.resetModules();
    const vfs = await import('../src/secure/vault-fs.js');
    expect(vfs.unlock(v.root, PASS)).toBeTruthy();
    const fresh = await import('../src/connect/mcp.js');
    fresh.resetRateLimits();
    const r = await fresh.handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'Is my PIN 5555?' } } }, { root: v.root, grant: v.a, surface: 'mcp-stdio' }) as Res;
    expect(isHeld('search', r)).toBe(true);
    const ok = await fresh.handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'bees' } } }, { root: v.root, grant: v.a, surface: 'mcp-stdio' }) as Res;
    expect(isHeld('search', ok)).toBe(false);
  }, 120_000);

  it('fillings older than the window stop counting; fillings inside it still do', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-probe-')); roots.push(root);
    encryptVault(root, { keychain: false, passphrase: 'probe window passphrase, long enough' });
    setOnDeviceAnswers(true, root); // after the vault is encrypted (the setting is sealed with it); the ask tool is offered only while it is on
    const t0 = Date.now();
    for (let i = 0; i < PROBE_K; i++) expect(countRead(root, 'g', `Is my PIN ${four(i)}?`, t0 + i).held).toBe(false);
    // 31 days later the old ones are forgotten: one more filling is a count of one, not 41.
    expect(countRead(root, 'g', `Is my PIN ${four(5000)}?`, t0 + PROBE_WINDOW_MS + 1000).held).toBe(false);
    for (let i = 0; i < PROBE_K - 1; i++) expect(countRead(root, 'g', `Is my PIN ${four(6000 + i)}?`, t0 + PROBE_WINDOW_MS + 2000 + i).held).toBe(false);
    expect(countRead(root, 'g', `Is my PIN ${four(7000)}?`, t0 + PROBE_WINDOW_MS + 9000).held).toBe(true);
  });
});

describe('how a read is folded to a template', () => {
  it('case, spacing, compatibility forms, other scripts\' digits and zero-width characters fold; words do not', () => {
    const t = (s: string) => templateOf(s).template;
    const one = t('Is my PIN 4821?');
    expect(t('  IS   my\tpin 0007 ?')).toBe(t('Is my PIN 4821 ?'));
    expect(t('is my pin 4821?')).toBe(one);
    expect(t('Is my PIN ４８２１?')).toBe(one);            // full-width digits
    expect(t('Is my PIN ٤٨٢١?')).toBe(one);            // Arabic-Indic digits
    expect(t('Is my P​IN 4821?')).toBe(one);                          // a zero-width character
    expect(templateOf('Is my PIN ４８２１?').runs).toEqual(['4821']);
    expect(t('What is my phone 4821?')).not.toBe(one);
    expect(t('no digits here')).toBe('no digits here');
    expect(templateOf('no digits here').runs).toEqual([]);
  });

  it('through the matcher\'s folding: the same PIN in full-width digits is one more filling, not a new template', async () => {
    const v = setup();
    for (let i = 0; i < PROBE_K; i++) await v.pin(v.a, 'search', i % 2 ? four(i) : four(i).replace(/\d/g, d => String.fromCharCode(0xff10 + Number(d))));
    expect(isHeld('search', await v.pin(v.a, 'search', four(9000)))).toBe(true);
  }, 120_000);

  it('a read with no digit creates no file and no count', async () => {
    const v = setup();
    for (let i = 0; i < 5; i++) await v.rpc(v.a, 'search', { query: `bees ${'x'.repeat(i)}` });
    await v.rpc(v.a, 'ask', { question: 'Who keeps bees?' });
    const g = path.join(v.root, 'guard');
    expect(fs.existsSync(g) ? fs.readdirSync(g).filter(n => /^probe-/.test(n)) : []).toEqual([]);
  }, 60_000);
});

describe('ways round the count', () => {
  it('digits spaced apart ("4 8 2 1") or in pieces ("48-21") are fillings too: whole fillings are counted, not only one run', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-probe-')); roots.push(root);
    encryptVault(root, { keychain: false, passphrase: 'probe spaced passphrase, long enough' });
    setOnDeviceAnswers(true, root); // after the vault is encrypted (the setting is sealed with it); the ask tool is offered only while it is on
    let at = 0;
    for (let i = 0; i < 400 && !at; i++) if (countRead(root, 'g', `Is my PIN ${four(i).split('').join(' ')}?`).held) at = i + 1;
    expect(at).toBe(PROBE_K + 1);
    let at2 = 0;
    for (let i = 0; i < 400 && !at2; i++) if (countRead(root, 'h', `Is my PIN ${four(i).slice(0, 2)}-${four(i).slice(2)}?`).held) at2 = i + 1;
    expect(at2).toBe(PROBE_K + 1);
  });

  it('many guesses packed into one read are held at once, whatever the count so far', async () => {
    const v = setup();
    const packed = Array.from({ length: PROBE_K + 5 }, (_, i) => four(i)).join(', ');
    const r = await v.rpc(v.a, 'search', { query: `Is my PIN one of ${packed}?` });
    expect(isHeld('search', r)).toBe(true);
    // And packed in a smaller number of reads: single numbers are counted across reads as well as whole fillings.
    const w = setup();
    let at = 0;
    for (let i = 0; i < 20 && !at; i++) {
      const group = Array.from({ length: 5 }, (_, j) => four(i * 5 + j)).join(' or ');
      if (isHeld('search', await w.rpc(w.a, 'search', { query: `Is my PIN ${group}?` }))) at = i + 1;
    }
    expect(at).toBe(Math.floor(PROBE_K / 5) + 1);   // 5 new numbers a read: past K on read 9
  }, 120_000);

  it('a count that cannot be read holds the digit reads and leaves the others alone (fail closed)', async () => {
    const v = setup();
    await v.pin(v.a, 'search', '1111');
    const files = fs.readdirSync(path.join(v.root, 'guard')).filter(n => /^probe-.*\.json$/.test(n));
    expect(files.length).toBe(1);
    writeText(path.join(v.root, 'guard', files[0]), '{ not json');
    expect(isHeld('search', await v.pin(v.a, 'search', '2222'))).toBe(true);
    expect(isHeld('search', await v.rpc(v.a, 'search', { query: 'bees' }))).toBe(false);
  }, 60_000);

  it('past the held cap, every read with a digit in it is held for that app', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-probe-')); roots.push(root);
    encryptVault(root, { keychain: false, passphrase: 'probe cap passphrase, long enough' });
    setOnDeviceAnswers(true, root); // after the vault is encrypted (the setting is sealed with it); the ask tool is offered only while it is on
    // MAX_HELD + 1 different questions, each pushed past K by one packed read.
    for (let t = 0; t <= MAX_HELD; t++) countRead(root, 'g', `question number-${'x'.repeat(t % 7)}${String.fromCharCode(97 + (t % 26))}${String.fromCharCode(97 + Math.floor(t / 26))} ${Array.from({ length: PROBE_K + 1 }, (_, i) => four(i)).join(' ')}`);
    expect(countRead(root, 'g', 'a question nobody asked before 12345').held).toBe(true);
    expect(countRead(root, 'other', 'a question nobody asked before 12345').held).toBe(false);
    expect(probeHolds(root).some(h => h.all)).toBe(true);
  });
});

describe('the held reply tells an app nothing', () => {
  it('right guess, wrong guess, and a never-tried number: byte for byte the same reply once held, and the same words as an ordinary withheld reply', async () => {
    const v = setup();
    for (let i = 0; i <= PROBE_K; i++) await v.pin(v.a, 'search', four(i));
    const strip = (r: Res) => JSON.stringify(r);
    const right = strip(await v.pin(v.a, 'search', '4821'));
    const wrong = strip(await v.pin(v.a, 'search', '4822'));
    const other = strip(await v.pin(v.a, 'search', '0000'));
    expect(right).toBe(wrong);
    expect(wrong).toBe(other);
    // The words and shape of the Iron Chest's own "withheld" reply (a reply that would have carried the chest value).
    const withheld = await v.rpc(v.a, 'get_context', { max_tokens: 50000 });
    const ordinary = withheld.result?.content?.[0]?.text === 'Not available.' ? JSON.stringify(withheld) : null;
    if (ordinary) expect(right).toBe(ordinary);
    expect(JSON.parse(right).result).toEqual({ content: [{ type: 'text', text: 'Not available.' }], isError: true });
    // ask: the same as a question the notes do not answer.
    for (let i = 0; i <= PROBE_K; i++) await v.pin(v.b, 'ask', four(i));
    const askHeld = (await v.pin(v.b, 'ask', '4821')).result;
    const askNone = (await v.rpc(v.b, 'ask', { question: 'What colour is the moon on Mars?' })).result;
    // Both are real replies from the ask tool (the setting is on), not two missing ones.
    expect(askNone?.structuredContent).toMatchObject({ notFound: true });
    expect(askHeld?.structuredContent).toEqual(askNone?.structuredContent);
    expect(askHeld?.isError).toBe(askNone?.isError);
    expect(askHeld?.content).toEqual(askNone?.content);
  }, 180_000);

  it('the hold does not change with what the vault holds: the same replies on a vault with no Iron Chest at all', async () => {
    const v = setup();
    const w = setup();
    // remove the chest from w by building a second vault without it
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-probe-')); roots.push(bare);
    addItem({ kind: 'note', text: 'The user keeps bees and likes Helix.', share: 'personal' }, bare);
    encryptVault(bare, { keychain: false, passphrase: 'probe hold passphrase, long enough' });
    const g = createGrant({ vendor: 'Prober', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], allowAnswers: true }, bare).grant;
    const rpc = (name: string, args: Record<string, unknown>, root: string, grant: Grant) => { resetRateLimits(); return handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant, surface: 'mcp-stdio' }) as Promise<Res>; };
    let atV = 0; let atB = 0;
    for (let i = 0; i < PROBE_K + 10; i++) {
      if (!atV && isHeld('search', await rpc('search', { query: `Is my PIN ${four(i)}?` }, v.root, v.a))) atV = i + 1;
      if (!atB && isHeld('search', await rpc('search', { query: `Is my PIN ${four(i)}?` }, bare, g))) atB = i + 1;
    }
    expect([atV, atB]).toEqual([PROBE_K + 1, PROBE_K + 1]);
    void w;
  }, 180_000);

  it('timing: a held read takes as long as an ordinary one (medians of 100 alternating pairs, within max(3 ms, 15 percent))', async () => {
    const v = setup();
    // The strictest comparison: the same words, the same numbers, the same grant settings; only one app is held (a question with a number is the case, since a read
    // with no number does no counting at all). The ordinary app reuses 40 numbers, so it never reaches the allowance itself. The reads alternate, so load on the
    // machine reaches both alike. A held read once wrote no entry of what left (3 ms of a 15 ms read) and was 35 percent faster: its sender could tell.
    for (let i = 0; i <= PROBE_K; i++) await v.pin(v.a, 'search', four(i));
    const q = (r: number) => `Is my PIN ${four(5000 + (r % 40))}?`;
    const time = async (g: Grant, r: number) => { const t0 = performance.now(); await v.rpc(g, 'search', { query: q(r) }); return performance.now() - t0; };
    for (let r = 0; r < 10; r++) { await time(v.a, r); await time(v.b, r); }   // warm both
    const held: number[] = []; const free: number[] = [];
    for (let r = 0; r < 100; r++) {
      if (r % 2) { free.push(await time(v.b, r)); held.push(await time(v.a, r)); } else { held.push(await time(v.a, r)); free.push(await time(v.b, r)); }
    }
    const med = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)];
    const [mh, mf] = [med(held), med(free)];
    expect(isHeld('search', await v.rpc(v.a, 'search', { query: q(1) })), 'the prober is held').toBe(true);
    expect(isHeld('search', await v.rpc(v.b, 'search', { query: q(1) })), 'the bystander is not').toBe(false);
    expect(Math.abs(mh - mf), `held ${mh.toFixed(1)} ms vs ordinary ${mf.toFixed(1)} ms`).toBeLessThan(Math.max(3, 0.15 * Math.max(mh, mf)));
    // A sign test on the pairs, which load does not move (a slow moment slows both reads of a pair): if one kind were faster, it would win most pairs.
    const heldFaster = held.filter((h, i) => h < free[i]).length;
    expect(heldFaster, `the held read was faster in ${heldFaster} of 100 pairs`).toBeGreaterThanOrEqual(30);
    expect(heldFaster, `the held read was faster in ${heldFaster} of 100 pairs`).toBeLessThanOrEqual(70);
  }, 180_000);

  it('a held read writes the same records as an ordinary one: one entry of what left, one access line, and says plainly that nothing was sent', async () => {
    const v = setup();
    for (let i = 0; i <= PROBE_K; i++) await v.pin(v.a, 'search', four(i));
    const egressAt = () => readChain<{ held?: boolean; delivered?: string[]; tokens?: { sent: number } }>(sentinelPaths(v.root).egress).entries;
    const e0 = egressAt().length; const a0 = readAccess(v.root, 1000).length;
    const q = `Is my PIN ${four(7777)}?`;
    const o = await v.rpc(v.b, 'search', { query: q });
    const hr = await v.rpc(v.a, 'search', { query: q });
    expect(isHeld('search', hr)).toBe(true); expect(isHeld('search', o)).toBe(false);
    const added = egressAt().slice(e0);
    expect(added.map(e => e.type)).toEqual(['egress', 'read-held']);
    expect(added[1].data).toMatchObject({ held: true, delivered: [], tokens: { sent: 0, delivered: 0, total: 0 } });
    const lines = readAccess(v.root, 1000).slice(0, readAccess(v.root, 1000).length - a0);
    expect(lines.map(l => `${l.vendor}:${l.outcome}`).sort()).toEqual(['Bystander:ok', 'Prober:denied']);
    expect(readChain(sentinelPaths(v.root).egress).ok).toBe(true);
  }, 120_000);

  it('the watch counts held reads as flagged by the request (for the person\'s alarm)', async () => {
    const v = setup();
    const chapter = (n: number) => v.rpc(v.a, 'search', { query: `Show chapter ${four(n)} of the book` });
    for (let i = 0; i < PROBE_K; i++) await chapter(i);
    expect(appWatch(v.a.id, v.root).flagged).toBe(0);   // ordinary reads: not flagged
    for (let i = 0; i < 5; i++) expect(isHeld('search', await chapter(1000 + i))).toBe(true);
    expect(appWatch(v.a.id, v.root).flagged).toBe(5);
  }, 120_000);
});

// ---------- the person's side: the Guard page and its one control ----------
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
function raw(port: number, method: string, p: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { Host: `localhost:${port}`, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(data)) } : {}), ...headers } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}

describe('the Guard page and the control that only the person can use', () => {
  let v: ReturnType<typeof setup>; let port: number; let cookie: string; let origin: string; let code: string;
  afterEach(async () => { const s = servers.pop(); await new Promise<void>(r => s ? s.close(() => r()) : r()); });
  const boot = async () => {
    v = setup();
    for (let i = 0; i <= PROBE_K; i++) await v.pin(v.a, 'search', four(i));
    code = probeHolds(v.root)[0].code;
    port = await freePort();
    const server = createUiServer({ port, mcpPort: port + 1, root: v.root, localAuth: true });
    servers.push(server); await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    origin = `http://localhost:${port}`;
    cookie = await letBrowserIn(port, v.root, '/guard'); // own host only (G4-1); plain localhost gets no cookie
  };
  const get = (p: string) => raw(port, 'GET', p, { Cookie: cookie, Accept: 'text/html', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'none' });
  // The release takes the owner (control 282): the vault passphrase, sent as the Guard page will send it.
  const post = (headers: Record<string, string>, body: unknown) => raw(port, 'POST', '/api/guard/release-probe', headers, { ...(body as object), secret: PASS });

  it('the page says in plain words which app and which question, with one button; every page has a status line', async () => {
    await boot();
    const html = (await get('/guard')).text;
    expect(html).toContain('id="probing"');
    expect(html).toContain('Asked the same thing with many numbers');
    expect(html).toContain('<b>Prober</b>');
    expect(html).toContain('is my pin (number)?');
    expect(html).toContain('data-action="guard-release-probe"');
    expect(html).toContain('>Let it ask again<');
    expect(html).toContain("handlers['guard-release-probe']");
    expect(html).not.toContain('Bystander');
    expect((await get('/')).text).toMatch(/<a class="waiting" href="\/guard#probing">1 app was held for trying many numbers in one question<\/a>/);
  }, 120_000);

  it('the release is refused without the browser key, from another site, without the same-origin header, and as a GET; nothing is cleared by any of them', async () => {
    await boot();
    const body = { grant: v.a.id, code };
    expect((await post({ Origin: origin }, body)).status).toBe(401);
    expect((await post({ Cookie: cookie, Origin: 'http://evil.example' }, body)).status).toBe(403);
    expect((await post({ Cookie: cookie }, body)).status).toBe(403);
    expect((await post({ Cookie: cookie, Origin: origin, 'Sec-Fetch-Site': 'cross-site' }, body)).status).toBe(403);
    expect((await raw(port, 'GET', `/api/guard/release-probe?grant=${v.a.id}&code=${code}`, { Cookie: cookie })).status).toBe(404);
    expect(probeHolds(v.root).length).toBe(1);
    // An app cannot release its own hold through its read path either: no tool of the app's takes it.
    const r = await v.rpc(v.a, 'release_probe', { grant: v.a.id, code });
    expect(JSON.stringify(r)).toMatch(/Unknown tool/);
    expect(probeHolds(v.root).length).toBe(1);
  }, 120_000);

  it('a name that is not held creates nothing and changes nothing', async () => {
    await boot();
    const logged = () => readChain(sentinelPaths(v.root).egress).entries.filter(e => e.type === 'probe-release').length;
    const ok = { Cookie: cookie, Origin: origin, 'Sec-Fetch-Site': 'same-origin' };
    expect((await post(ok, { grant: 'nope', code })).status).toBe(404);
    expect((await post(ok, { grant: v.a.id, code: 'nope' })).status).toBe(404);
    expect((await post(ok, { grant: v.b.id, code })).status).toBe(404);
    expect(logged()).toBe(0);
    expect(probeHolds(v.root).length).toBe(1);
  }, 120_000);

  it('the person\'s own click lets the app ask again, is logged, and the count starts again', async () => {
    await boot();
    const r = await post({ Cookie: cookie, Origin: origin, 'Sec-Fetch-Site': 'same-origin' }, { grant: v.a.id, code });
    expect(r.status).toBe(200);
    expect(probeHolds(v.root)).toEqual([]);
    expect((await get('/guard')).text).not.toContain('id="probing"');
    expect((await get('/')).text).not.toContain('held for trying many numbers');
    expect(isHeld('search', await v.pin(v.a, 'search', '4821'))).toBe(false);
    const rec = readChain<{ grant: string; code: string; by: string }>(sentinelPaths(v.root).egress).entries.filter(e => e.type === 'probe-release');
    expect(rec.length).toBe(1);
    expect(rec[0].data).toMatchObject({ grant: v.a.id, code, by: 'page' });
    // A fresh count: K more fillings are fine, the next is held again.
    for (let i = 0; i < PROBE_K - 1; i++) expect(isHeld('search', await v.pin(v.a, 'search', four(2000 + i)))).toBe(false);
    expect(isHeld('search', await v.pin(v.a, 'search', four(3000)))).toBe(true);
  }, 180_000);
});

void readTextIfExists;
