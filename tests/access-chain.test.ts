// The access log, chained (2026-11-21, ledger item T40). The README says the record of reads shows any later change; until this date
// only the log of what left this computer was chained, and every read by an app was a plain line anyone with the folder could edit or
// delete unseen. Each cell here edits, deletes or adds a line the way a person with the folder could, and requires the change to be
// named (which entry, why), on the Ledger page as well as in the status the page is built from. Plain and encrypted vaults.
// Also: lines written before the chain are kept byte for byte and sealed by a marked starting point; six processes writing at once
// leave one chain with one starting point; every reader still gets the same records.
import { describe, it, expect, afterAll, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { appendAccess, readAccess } from '../src/connect/ledger.js';
import { accessChainStatus, START_TYPE, ACCESS_TYPE } from '../src/connect/access-chain.js';
import { accessSince } from '../src/connect/access-since.js';
import { anchorFile, readChain } from '../src/sentinel/chain.js';
import { appendLine, encryptVault, forgetRoot, readLines, readText, registerRoot } from '../src/secure/vault-fs.js';
import { sqliteSnapshot } from '../src/understand/store.js';
import { createUiServer } from '../src/server.js';

const REPO = path.resolve(__dirname, '..');
const roots: string[] = [];
const servers: http.Server[] = [];
afterAll(() => {
  for (const s of servers) s.close();
  for (const r of roots) { try { forgetRoot(r); } catch { /* gone */ } fs.rmSync(r, { recursive: true, force: true }); }
});
afterEach(() => { vi.useRealTimers(); });

const read = (id: string, outcome: 'ok' | 'denied' = 'ok') => ({ grantId: 'g_0123456789ab', vendor: 'Made-up App', surface: 'mcp-http' as const, action: 'fetch', ids: [id], bytes: 120, outcome });
const raw = (f: string) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
const put = (f: string, ls: string[]) => fs.writeFileSync(f, `${ls.join('\n')}\n`);
/** The line holding a read's id: found by the id in a plain vault; in a sealed one, line 4 (the starting point, then the reads in order). */
const lineOf = (ls: string[], kind: 'plain' | 'sealed', id: string) => (kind === 'plain' ? ls.findIndex(l => l.includes(`"${id}"`)) : 3);

function vault(kind: 'plain' | 'sealed'): { root: string; log: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-access-chain-${kind}-`));
  roots.push(root);
  registerRoot(root);
  if (kind === 'sealed') encryptVault(root, { keychain: false, passphrase: 'correct horse battery', snapshot: sqliteSnapshot });
  return { root, log: path.join(root, 'access-log.jsonl') };
}

describe.each(['plain', 'sealed'] as const)('the access log is chained (%s vault)', kind => {
  it('each line carries the fingerprint of the line before it, the first is the marked starting point, and the anchor names the newest', () => {
    const { root, log } = vault(kind);
    for (let i = 0; i < 5; i++) appendAccess(read(`n_${i}`), root);
    const c = readChain(log);
    expect(c.ok, c.reason ?? '').toBe(true);
    expect(c.entries.map(e => e.type)).toEqual([START_TYPE, ACCESS_TYPE, ACCESS_TYPE, ACCESS_TYPE, ACCESS_TYPE, ACCESS_TYPE]);
    for (let i = 1; i < c.entries.length; i++) expect(c.entries[i].prev).toBe(c.entries[i - 1].h);
    expect(c.entries[0].data).toMatchObject({ unchainedBefore: 0 });
    const anchor = JSON.parse(readText(anchorFile(log))) as { seq: number; h: string };
    expect(anchor).toMatchObject({ seq: 6, h: c.entries[5].h });
    expect(anchorFile(log)).toBe(path.join(root, 'access-log.anchor'));
    // Every reader gets the same records as before: newest first, the marker never among them.
    expect(readAccess(root, 100).map(e => e.ids[0])).toEqual(['n_4', 'n_3', 'n_2', 'n_1', 'n_0']);
    expect(accessSince(root, 0).map(e => e.ids[0])).toEqual(['n_4', 'n_3', 'n_2', 'n_1', 'n_0']);
    expect(readAccess(root, 100).every(e => e.vendor === 'Made-up App' && typeof e.ts === 'string')).toBe(true);
    const s = accessChainStatus(root);
    expect(s).toMatchObject({ ok: true, started: true, reads: 5, entries: 6, before: 0, days: 1, brokenAt: null, reason: null, torn: false, skipped: 0 });
  });

  it('an old unchained log is never rewritten: its lines stay byte for byte, and the chain starts at a marked line that seals them', () => {
    const { root, log } = vault(kind);
    // Written exactly as appendAccess wrote them before the chain: one JSON line each, sealed in an encrypted vault.
    for (let i = 0; i < 3; i++) appendLine(log, JSON.stringify({ ...read(`old_${i}`), ts: `2026-11-0${i + 1}T10:00:00.000Z` }));
    const before = fs.readFileSync(log);
    expect(accessChainStatus(root)).toMatchObject({ ok: true, started: false, before: 3, reads: 0 });
    appendAccess(read('new_0'), root);
    appendAccess(read('new_1'), root);
    const after = fs.readFileSync(log);
    expect(after.subarray(0, before.length).equals(before), 'the old lines are untouched').toBe(true);
    const c = readChain(log);
    expect(c.ok, c.reason ?? '').toBe(true);
    expect(c.entries[0].type).toBe(START_TYPE);
    expect(c.entries[0].data).toMatchObject({ unchainedBefore: 3 });
    expect(readAccess(root, 100).map(e => e.ids[0])).toEqual(['new_1', 'new_0', 'old_2', 'old_1', 'old_0']);
    expect(accessChainStatus(root)).toMatchObject({ ok: true, started: true, before: 3, reads: 2, entries: 3 });
  });

  it('TAMPER: one line edited is named (which entry), and stays named after more reads', () => {
    const { root, log } = vault(kind);
    for (let i = 0; i < 6; i++) appendAccess(read(`n_${i}`), root);
    const ls = raw(log);
    // The third read's line (entry 4: entry 1 is the starting point), found by its id where the line is readable.
    const at = lineOf(ls, kind, 'n_2');
    if (kind === 'plain') ls[at] = ls[at].replace('"n_2"', '"n_X"');
    else ls[at] = `${ls[at].slice(0, -6)}${ls[at].slice(-6).split('').reverse().join('')}`;
    expect(ls[at]).not.toBe(raw(log)[at]);
    put(log, ls);
    const s = accessChainStatus(root);
    expect(s.ok).toBe(false);
    expect(s.brokenAt).toBe(4);
    expect(s.reason).toMatch(kind === 'plain' ? /entry 4 was changed after it was written/ : /entr(y|ies) 4/);
    appendAccess(read('later'), root);
    expect(accessChainStatus(root)).toMatchObject({ ok: false, brokenAt: 4 });
  });

  it('TAMPER: one line deleted from the middle is named', () => {
    const { root, log } = vault(kind);
    for (let i = 0; i < 6; i++) appendAccess(read(`n_${i}`), root);
    const ls = raw(log);
    ls.splice(lineOf(ls, kind, 'n_2'), 1);
    expect(raw(log).length - ls.length).toBe(1);
    put(log, ls);
    const s = accessChainStatus(root);
    expect(s.ok).toBe(false);
    expect(s.brokenAt).toBe(4);
    expect(s.reason).toMatch(/entr(y|ies) 4/);
    expect(readAccess(root, 100).map(e => e.ids[0])).not.toContain('n_2');
  });

  it('TAMPER: the newest line deleted is named by the anchor, even after the next read', () => {
    const { root, log } = vault(kind);
    for (let i = 0; i < 6; i++) appendAccess(read(`n_${i}`), root);
    put(log, raw(log).slice(0, -1));
    expect(accessChainStatus(root)).toMatchObject({ ok: false, brokenAt: 7 });
    expect(accessChainStatus(root).reason).toMatch(/entry 7 is missing from the end/);
    appendAccess(read('later'), root);
    expect(accessChainStatus(root)).toMatchObject({ ok: false, brokenAt: 7 });
  });

  it('TAMPER: a line written before the chain began, edited or deleted afterwards, is named at the starting point', () => {
    for (const how of ['edit', 'delete'] as const) {
      const { root, log } = vault(kind);
      for (let i = 0; i < 3; i++) appendLine(log, JSON.stringify({ ...read(`old_${i}`), ts: '2026-11-01T10:00:00.000Z' }));
      appendAccess(read('new_0'), root);
      const ls = raw(log);
      if (how === 'delete') ls.splice(1, 1);
      else if (kind === 'plain') ls[1] = ls[1].replace('Made-up App', 'Someone Else');
      else ls[1] = `${ls[1].slice(0, -6)}${ls[1].slice(-6).split('').reverse().join('')}`;
      put(log, ls);
      const s = accessChainStatus(root);
      expect(s.ok, how).toBe(false);
      expect(s.brokenAt, how).toBe(1);
      expect(s.reason, how).toMatch(/a line written before the chain began was changed, added or removed/);
    }
  });

  it('TAMPER: a whole line added after the chain began, without a fingerprint, is named', () => {
    const { root, log } = vault(kind);
    for (let i = 0; i < 3; i++) appendAccess(read(`n_${i}`), root);
    appendLine(log, JSON.stringify({ ...read('forged'), ts: new Date().toISOString() }));
    appendAccess(read('n_3'), root);
    const s = accessChainStatus(root);
    expect(s.ok).toBe(false);
    expect(s.reason).toMatch(/1 line was added after entry 4 without being chained/);
  });
});

describe.each(['plain', 'sealed'] as const)('audit R4-AC-1: the anchor deleted together with the newest lines (%s vault)', kind => {
  it('is named, not called intact', () => {
    const { root, log } = vault(kind);
    for (let i = 0; i < 6; i++) appendAccess(read(`n_${i}`), root);
    put(log, raw(log).slice(0, -3));
    fs.rmSync(anchorFile(log));
    const s = accessChainStatus(root);
    expect(s.ok).toBe(false);
    expect(s.reason).toMatch(/the record of the newest entry \(access-log\.anchor\) is missing/);
  });
  it('stays named after the next read, which would otherwise write a fresh anchor over the cut', () => {
    const { root, log } = vault(kind);
    for (let i = 0; i < 6; i++) appendAccess(read(`n_${i}`), root);
    put(log, raw(log).slice(0, -3));
    fs.rmSync(anchorFile(log));
    appendAccess(read('later'), root);
    appendAccess(read('later still'), root);
    const s = accessChainStatus(root);
    expect(s.ok).toBe(false);
    expect(s.brokenAt).toBe(5);
    expect(s.reason).toMatch(/the record of the newest entry was missing when entry 5 was written/);
    expect(readAccess(root, 100).map(e => e.ids[0])).toEqual(['later still', 'later', 'n_2', 'n_1', 'n_0']);
  });
  it('a log written before the chain, which never had an anchor, is not called broken', () => {
    const { root, log } = vault(kind);
    for (let i = 0; i < 3; i++) appendLine(log, JSON.stringify({ ...read(`old_${i}`), ts: '2026-11-01T10:00:00.000Z' }));
    expect(fs.existsSync(anchorFile(log))).toBe(false);
    expect(accessChainStatus(root)).toMatchObject({ ok: true, started: false, before: 3 });
    appendAccess(read('new_0'), root);
    expect(accessChainStatus(root)).toMatchObject({ ok: true, started: true, before: 3, reads: 1 });
  });
});

describe('the days the chain covers', () => {
  it('counts calendar days from the starting point to the newest entry', () => {
    const { root } = vault('plain');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T09:00:00Z'));
    appendAccess(read('first'), root);
    vi.setSystemTime(new Date('2026-11-12T08:00:00Z'));
    appendAccess(read('last'), root);
    vi.useRealTimers();
    expect(accessChainStatus(root)).toMatchObject({ ok: true, days: 11, reads: 2, since: '2026-11-01T09:00:00.000Z' });
  });
});

describe('two apps reading at once', () => {
  it('six processes appending at once leave one chain: one starting point, every read once, numbered once, the anchor at the end', async () => {
    const { root, log } = vault('plain');
    // An old line first, so every process races to open the chain: exactly one starting point may be written.
    appendLine(log, JSON.stringify({ ...read('old'), ts: '2026-11-01T10:00:00.000Z' }));
    const code = `import { appendAccess } from '${path.join(REPO, 'src/connect/ledger.ts')}'; let n = 0; for (let i = 0; i < 50; ) { try { appendAccess({ grantId: 'g_0123456789ab', vendor: 'App ' + process.env.W, surface: 'mcp-stdio', action: 'fetch', ids: ['w' + process.env.W + '_' + i], bytes: 1, outcome: 'ok' }, process.env.ROOT); n++; i++; } catch (e) { if (!/busy/.test(e.message)) throw e; } } process.stdout.write(String(n));`;
    const written = await Promise.all(Array.from({ length: 6 }, (_, w) => new Promise<number>((res, rej) => {
      const p = spawn(path.join(REPO, 'node_modules', '.bin', 'tsx'), ['-e', code], { env: { ...process.env, ROOT: root, W: String(w) }, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = ''; let err = '';
      p.stdout.on('data', d => { out += d; });
      p.stderr.on('data', d => { err += d; });
      p.on('exit', c => (c === 0 ? res(Number(out)) : rej(new Error(`writer ${w} failed: ${err.slice(0, 400)}`))));
    })));
    expect(written.reduce((a, b) => a + b, 0)).toBe(300);
    const c = readChain(log);
    expect(c.ok, c.reason ?? '').toBe(true);
    expect(c.entries.map(e => e.seq)).toEqual(Array.from({ length: 301 }, (_, i) => i + 1));
    expect(c.entries.filter(e => e.type === START_TYPE).length).toBe(1);
    expect(c.entries[0].type).toBe(START_TYPE);
    const ids = readAccess(root, 1000).map(e => e.ids[0]);
    expect(ids.length).toBe(301);
    expect(new Set(ids).size).toBe(301);
    expect(accessChainStatus(root)).toMatchObject({ ok: true, reads: 300, before: 1 });
    expect((JSON.parse(readText(anchorFile(log))) as { seq: number }).seq).toBe(301);
    expect(readLines(log).length).toBe(302);
  }, 240_000);
});

describe('the Ledger page', () => {
  async function serve(root: string) {
    const port: number = await new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const server = createUiServer({ port, mcpPort: port + 1, root });
    servers.push(server);
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    return (p: string) => new Promise<string>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: p, headers: { Host: `127.0.0.1:${port}` } }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', d => { t += d; }); res.on('end', () => resolve(t)); }).on('error', reject);
    });
  }
  const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

  it('says how many days the record of reads covers and that its chain is intact', async () => {
    const { root } = vault('plain');
    for (let i = 0; i < 4; i++) appendAccess(read(`n_${i}`), root);
    const page = text(await (await serve(root))('/ledger'));
    expect(page).toMatch(/What your apps read and tried to read: 1 day, chain intact \(4 entries since \d{4}-\d{2}-\d{2}\)/);
  });

  it('audit R4-AC-1: the anchor deleted with the newest lines: the page names the break', async () => {
    const { root, log } = vault('plain');
    for (let i = 0; i < 6; i++) appendAccess(read(`n_${i}`), root);
    put(log, raw(log).slice(0, -3));
    fs.rmSync(anchorFile(log));
    const page = text(await (await serve(root))('/ledger'));
    expect(page).toMatch(/What your apps read and tried to read: CHANGED AFTER IT WAS WRITTEN: .*access-log\.anchor\) is missing/);
    expect(page).not.toMatch(/chain intact/);
  });

  it('audit R4-AC-2: an unencrypted vault is told the chain shows accidents and plain edits, not a careful forger; an encrypted one is not', async () => {
    const LIMIT = /This vault is not encrypted, so these checks catch damage and plain edits, not a careful forger/;
    const plain = vault('plain');
    appendAccess(read('n_0'), plain.root);
    expect(text(await (await serve(plain.root))('/ledger'))).toMatch(LIMIT);
    const sealed = vault('sealed');
    appendAccess(read('n_0'), sealed.root);
    const page = text(await (await serve(sealed.root))('/ledger'));
    expect(page).toMatch(/What your apps read and tried to read: 1 day, chain intact/);
    expect(page).not.toMatch(LIMIT);
  });

  for (const how of ['edited', 'deleted'] as const) {
    it(`TAMPER: one access-log line ${how}: the page names the first broken line`, async () => {
      const { root, log } = vault('plain');
      for (let i = 0; i < 6; i++) appendAccess(read(`n_${i}`), root);
      const ls = raw(log);
      const at = lineOf(ls, 'plain', 'n_2');
      if (how === 'edited') ls[at] = ls[at].replace('"n_2"', '"n_X"'); else ls.splice(at, 1);
      expect(ls.join('\n')).not.toBe(raw(log).join('\n'));
      put(log, ls);
      const page = text(await (await serve(root))('/ledger'));
      expect(page).toMatch(/What your apps read and tried to read: CHANGED AFTER IT WAS WRITTEN: the first broken line is entry 4 \(the entry before it was written [\d-]+ [\d:]+ UTC\)/);
      expect(page).not.toMatch(/chain intact/);
    });
  }
});
