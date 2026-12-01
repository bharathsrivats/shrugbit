// Conformance: the cases around eight findings fixed on 2026-10-27 (S5-5, S12a-3, S6-3, S7-8, S8-5, S9-5 (since removed with the simulated money), S11-3,
// S12a-4), beyond the one reproduction of each in findings.test.ts: the same rule held over a longer time, in an encrypted
// vault, after a stop mid-write, from another zip tool, on a partial answer, at every way a hosted vault starts. Sample
// data only; every test makes its own folder; nothing listens on a port unless a refusal it checks is missing (4500 to 4509).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { anchorFile, appendChained, canonical, readChain, sha256 } from '../../src/sentinel/chain.js';
import { sentinelPaths } from '../../src/sentinel/state.js';
import { addItem, updateItem } from '../../src/context/vault.js';
import { createGrant, loadGrants } from '../../src/connect/grants.js';
import { issueTokens, refreshTokens } from '../../src/connect/oauth.js';
import { startMcpHttp } from '../../src/connect/mcp-http.js';
import { startServer } from '../../src/server.js';
import { ensureHome } from '../../src/home.js';
import { encryptVault, forgetRoot, readTextIfExists, vaultStatus } from '../../src/secure/vault-fs.js';
import { parseImport, writeZip, type VirtualFile } from '../../src/import/index.js';
import { compileProfile } from '../../src/profile/compile.js';
import { startFakeOllama } from '../helpers/fake-ollama.js';

const tmpRoot = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-conf-fix-${name}-`));
const te = new TextEncoder();
const DAY = 86_400_000;
const PASS = 'a long enough sample passphrase';

function fiveEntries(name: string): { file: string; lines: string[] } {
  const file = path.join(tmpRoot(name), 'sentinel', 'egress.jsonl');
  for (let i = 1; i <= 5; i++) appendChained(file, 'egress', { n: i, tool: 'get_context', vendor: 'Sample app' });
  return { file, lines: fs.readFileSync(file, 'utf8').trim().split('\n') };
}

describe('S6-3: entries removed from the end of a log, checked against the log\'s anchor', () => {
  it('the gap stays reported after the next entry is written: it does not paper over the removed ones', () => {
    const { file, lines } = fiveEntries('gap');
    fs.writeFileSync(file, `${lines.slice(0, 3).join('\n')}\n`);
    const next = appendChained(file, 'egress', { n: 6, tool: 'search', vendor: 'Sample app' });
    expect(next.seq).toBe(6);
    const c = readChain(file);
    expect(c.entries.map(e => e.seq)).toEqual([1, 2, 3, 6]);
    expect(c.ok).toBe(false);
    expect(c.brokenAt).toBe(4);
    expect(c.reason).toMatch(/entries 4 to 5 are missing/);
  });

  it('newest entries cut and written again, with hashes computed again, are reported as changed', () => {
    const { file, lines } = fiveEntries('replaced');
    const e3 = JSON.parse(lines[2]) as { h: string; ts: string };
    const forged: string[] = [];
    let prev = e3.h;
    for (const seq of [4, 5]) {
      const base = { seq, ts: e3.ts, type: 'egress', data: { n: seq * 10, tool: 'get_context', vendor: 'Sample app' }, prev };
      const h = sha256(canonical(base));
      forged.push(JSON.stringify({ ...base, h }));
      prev = h;
    }
    fs.writeFileSync(file, `${[...lines.slice(0, 3), ...forged].join('\n')}\n`);
    const c = readChain(file);
    expect(c.entries).toHaveLength(5);
    expect(c.ok).toBe(false);
    expect(c.brokenAt).toBe(5);
    expect(c.reason).toMatch(/changed/);
  });

  it('an anchor that cannot be read is reported, never taken as no anchor', () => {
    const { file } = fiveEntries('unreadable');
    fs.writeFileSync(anchorFile(file), 'not an anchor');
    const c = readChain(file);
    expect(c.ok).toBe(false);
    expect(c.reason).toMatch(/cannot be read/);
  });

  it('a stop between an entry and its anchor (the anchor one entry behind) is not a break, and the log carries on', () => {
    const file = path.join(tmpRoot('stop'), 'sentinel', 'egress.jsonl');
    for (let i = 1; i <= 3; i++) appendChained(file, 'egress', { n: i });
    const behind = fs.readFileSync(anchorFile(file));
    appendChained(file, 'egress', { n: 4 });
    fs.writeFileSync(anchorFile(file), behind);
    expect(readChain(file)).toMatchObject({ ok: true, brokenAt: null });
    expect(appendChained(file, 'egress', { n: 5 }).seq).toBe(5);
    expect(readChain(file)).toMatchObject({ ok: true, brokenAt: null });
  });

  it('a log written before anchors existed reads as before; its next entry anchors it, and a cut after that is reported', () => {
    const file = path.join(tmpRoot('legacy'), 'sentinel', 'egress.jsonl');
    for (let i = 1; i <= 3; i++) appendChained(file, 'egress', { n: i });
    fs.rmSync(anchorFile(file));
    expect(readChain(file)).toMatchObject({ ok: true, brokenAt: null });
    expect(appendChained(file, 'egress', { n: 4 }).seq).toBe(4);
    expect(JSON.parse(fs.readFileSync(anchorFile(file), 'utf8'))).toMatchObject({ seq: 4 });
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    fs.writeFileSync(file, `${lines.slice(0, 3).join('\n')}\n`);
    expect(readChain(file)).toMatchObject({ ok: false, brokenAt: 4 });
  });

  it('an empty log with no anchor is still an intact empty log; a deleted log that had entries is reported', () => {
    const empty = path.join(tmpRoot('empty'), 'sentinel', 'egress.jsonl');
    expect(readChain(empty)).toMatchObject({ ok: true, entries: [] });
    const { file } = fiveEntries('deleted');
    fs.rmSync(file);
    expect(readChain(file)).toMatchObject({ ok: false, brokenAt: 1 });
    expect(readChain(file).reason).toMatch(/entries 1 to 5 are missing/);
  });

  it('in an encrypted vault the anchor is sealed like the log, and a cut is reported', () => {
    const root = tmpRoot('sealed');
    ensureHome(root);
    encryptVault(root, { keychain: false, passphrase: PASS });
    const file = sentinelPaths(root).egress;
    for (let i = 1; i <= 5; i++) appendChained(file, 'egress', { n: i, vendor: 'Sample app' });
    const last = readChain(file).entries.at(-1)!;
    const raw = fs.readFileSync(anchorFile(file));
    expect(raw.toString('latin1')).not.toContain(last.h);
    expect(raw.toString('latin1')).not.toContain('"seq"');
    expect(readChain(file)).toMatchObject({ ok: true });
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    fs.writeFileSync(file, `${lines.slice(0, 3).join('\n')}\n`);
    expect(readChain(file)).toMatchObject({ ok: false, brokenAt: 4 });
  });
});

describe('S12a-3: a used refresh token is recognised for as long as its family can be used', () => {
  it('an app that keeps refreshing for 100 days: the first token, brought back on day 101, still revokes the connection', () => {
    const root = tmpRoot('family');
    const { grant } = createGrant({ vendor: 'Remote app', kinds: ['about'], shares: ['personal'], days: null }, root);
    const resource = 'https://vault.example/mcp';
    const t0 = Date.now();
    const first = issueTokens(grant.id, 'client-1', resource, root, undefined, t0);
    // Whoever copied the first refresh token uses it at once, then refreshes every 20 days, inside the 30-day life of each.
    let cur = refreshTokens(first.refresh_token, 'client-1', resource, root, t0 + 60_000);
    for (let d = 20; d <= 100; d += 20) cur = refreshTokens(cur.refresh_token, 'client-1', resource, root, t0 + d * DAY);
    expect(() => refreshTokens(first.refresh_token, 'client-1', resource, root, t0 + 101 * DAY)).toThrow(/already used/);
    expect(loadGrants(root).find(g => g.id === grant.id)?.revoked).toBeTruthy();
    expect(() => refreshTokens(cur.refresh_token, 'client-1', resource, root, t0 + 101 * DAY + 1)).toThrow();
  });

  it('a family that runs out is forgotten whole: its used tokens do not pile up after it can no longer be used', () => {
    const root = tmpRoot('family-end');
    const scope = { kinds: ['about'] as Array<'about'>, shares: ['personal'] as Array<'personal'>, days: null };
    const a = createGrant({ vendor: 'Remote app', ...scope }, root).grant;
    const b = createGrant({ vendor: 'Other app', ...scope }, root).grant;
    const resource = 'https://vault.example/mcp';
    const t0 = Date.now();
    let cur = issueTokens(a.id, 'client-1', resource, root, undefined, t0);
    for (let d = 1; d <= 3; d++) cur = refreshTokens(cur.refresh_token, 'client-1', resource, root, t0 + d * DAY);
    // Thirty-one days after the last refresh, any write of the token file drops the whole family.
    issueTokens(b.id, 'client-2', resource, root, undefined, t0 + 34 * DAY + 1);
    const store = JSON.parse(readTextIfExists(path.join(ensureHome(root).root, 'connect', 'oauth.json'))!) as { tokens: Array<{ grantId: string }> };
    expect(store.tokens.filter(t => t.grantId === a.id)).toEqual([]);
    expect(store.tokens.filter(t => t.grantId === b.id)).toHaveLength(2);
  });
});

describe('S12a-4: a hosted vault refuses SHRUGBIT_VAULT_KEY_FILE', () => {
  const withEnv = async (vars: Record<string, string>, fn: () => Promise<void> | void) => {
    const prev = Object.fromEntries(Object.keys(vars).map(k => [k, process.env[k]]));
    Object.assign(process.env, vars);
    try { await fn(); } finally {
      for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  };
  const hostedVault = () => {
    const root = tmpRoot('hosted');
    const f = addItem({ kind: 'about', text: 'MARKER-HOSTED-6620 the reading club picked a new novel.', share: 'personal' }, root);
    updateItem(f.id, { silo: 'interests', siloBy: 'user' }, root);
    encryptVault(root, { keychain: false, passphrase: PASS });
    const keyFile = path.join(tmpRoot('hosted-secret'), 'vault.key');
    fs.writeFileSync(keyFile, PASS, { mode: 0o600 });
    forgetRoot(root); // a restart: nothing of the open vault is left in memory
    return { root, keyFile };
  };

  it('shrugbit serve on a hosted vault does not start, says why in plain words, and has not opened the vault', async () => {
    const { root, keyFile } = hostedVault();
    let started: http.Server | null = null;
    let error: Error | null = null;
    await withEnv({ SHRUGBIT_HOME: root, SHRUGBIT_PUBLIC_URL: 'https://vault.example', SHRUGBIT_VAULT_KEY_FILE: keyFile }, () => {
      try { started = startServer(4500, 4501); } catch (e) { error = e as Error; }
    });
    (started as http.Server | null)?.close();
    expect((error as Error | null)?.message).toMatch(/SHRUGBIT_VAULT_KEY_FILE cannot be used with SHRUGBIT_PUBLIC_URL.*signs in.*Remove SHRUGBIT_VAULT_KEY_FILE/);
    // Asked with the variable gone: had the refused start read the vault's status first, the key file would have opened it.
    expect(vaultStatus(root).unlocked).toBe(false);
  });

  it('the MCP endpoint started for a hosted vault refuses it too', async () => {
    const { root, keyFile } = hostedVault();
    await withEnv({ SHRUGBIT_VAULT_KEY_FILE: keyFile }, async () => {
      const p = startMcpHttp({ port: 4502, root, publicUrl: 'https://vault.example' });
      try { await expect(p).rejects.toThrow(/SHRUGBIT_VAULT_KEY_FILE cannot be used with SHRUGBIT_PUBLIC_URL/); } finally { await p.then(s => s.server.close(), () => undefined); }
    });
    expect(vaultStatus(root).unlocked).toBe(false);
  });
});

describe('S8-5: a link inside a zip is a link whichever system the zip names as its maker', () => {
  const zipWithLink = (host: number): Uint8Array => {
    const files: VirtualFile[] = [{ path: 'keep.md', data: te.encode('MARKER-KEEP-1180 the bike needs new brake pads.') }, { path: 'link.md', data: te.encode('MARKER-LINK-7702 ../../outside/secrets.md') }];
    const z = Buffer.from(writeZip(files, { date: new Date('2026-09-01T00:00:00Z') }));
    const sig = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
    for (let at = z.indexOf(sig); at >= 0; at = z.indexOf(sig, at + 4)) {
      if (z.subarray(at + 46, at + 46 + z.readUInt16LE(at + 28)).toString('utf8') !== 'link.md') continue;
      z.writeUInt16LE((host << 8) | 20, at + 4);
      z.writeUInt32LE((0o120777 << 16) >>> 0, at + 38);
      return new Uint8Array(z);
    }
    throw new Error('entry not found');
  };
  // MS-DOS (0), Unix (3), Windows NTFS (10), VFAT (14), OS X (19).
  for (const host of [0, 3, 10, 14, 19]) it(`host ${host}: the link is skipped and named, the file beside it is read`, () => {
    const r = parseImport({ zip: zipWithLink(host) });
    const text = r.docs.map(d => d.body).join('\n');
    expect(text).toContain('MARKER-KEEP-1180');
    expect(text).not.toContain('MARKER-LINK-7702');
  });
});

describe('S11-3: a privacy check that labels only some of the sentences', () => {
  it('stops the draft with a plain reason; the drafting call is never made', async () => {
    const fake = await startFakeOllama(['qwen3:1.7b']);
    try {
      let drafts = 0;
      fake.profile = text => { drafts++; return { facts: text.split('\n').filter(Boolean), preferences: [], rules: [], skills: [], flags: [] }; };
      // Two sentences shown; the answer labels the first only.
      fake.screen = lines => lines.slice(0, 1).map((_, i) => ({ n: i + 1, label: 'ordinary', quote: '' }));
      const ep = { url: fake.url, local: true, remoteAllowed: false };
      await expect(compileProfile('I mostly cook vegetarian food. I like short answers.', tmpRoot('screen-partial'), { model: 'qwen3:1.7b', ep })).rejects.toThrow(/labelled 1 of the 2 sentences.*Nothing was drafted/);
      expect(drafts).toBe(0);
      // A label outside the list counts as no label.
      fake.screen = lines => lines.map((_, i) => ({ n: i + 1, label: i === 0 ? 'ordinary' : 'fine', quote: '' }));
      await expect(compileProfile('I mostly cook vegetarian food. I like short answers.', tmpRoot('screen-unknown'), { model: 'qwen3:1.7b', ep })).rejects.toThrow(/Nothing was drafted/);
      expect(drafts).toBe(0);
      // Every sentence labelled: the draft goes ahead, as before.
      fake.screen = lines => lines.map((_, i) => ({ n: i + 1, label: 'ordinary', quote: '' }));
      const ok = await compileProfile('I mostly cook vegetarian food. I like short answers.', tmpRoot('screen-whole'), { model: 'qwen3:1.7b', ep });
      expect(drafts).toBe(1);
      expect(JSON.stringify(ok.files)).toContain('vegetarian');
    } finally { await fake.close(); }
  });
});
