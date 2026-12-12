// Conformance findings: rules in docs/SPEC.md that the code does not keep today.
//
// Each test is written to the rule, as it should pass once the code keeps it, and is marked it.fails so the suite stays
// green while the defect is visible. When someone fixes the code, the test starts passing, it.fails turns it red, and
// the fixer removes ".fails" (and updates the rule's entry in docs/conformance.json). Each was seen failing, without
// ".fails", for the reason its title gives (the assertion on the planted marker or value), not for a setup error.
// docs/CONFORMANCE.md lists every finding with its severity and a minimal reproduction. Sample data only; every test
// makes its own folder; the HTTP servers use ports 4380 to 4399.
// Their further cases are in fixes.test.ts. (Shrugbit moves information, never money.)
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { appendChained, readChain } from '../../src/sentinel/chain.js';
import { addItem, listContext, updateItem } from '../../src/context/vault.js';
import { createGrant, loadGrants, updateGrantScope } from '../../src/connect/grants.js';
import { createMcpHttpServer, startMcpHttp } from '../../src/connect/mcp-http.js';
import { handleMcp, resetRateLimits } from '../../src/connect/mcp.js';
import { issueTokens, refreshTokens } from '../../src/connect/oauth.js';
import { ensureHome } from '../../src/home.js';
import { chestRecord, encryptVault, forgetRoot, readTextIfExists, writeChestRecord, writeText } from '../../src/secure/vault-fs.js';
import { addChestItem } from '../../src/chest/chest.js';
import { analyzeFile, analyzeVault } from '../../src/sentinel/analyze.js';
import { recordModel, recordUser } from '../../src/sentinel/state.js';
import { viewFor } from '../../src/sentinel/policy.js';
import { compileWhitelist, createTag, deleteTag } from '../../src/context/tags.js';
import { saveAppNote } from '../../src/profile/app-notes.js';
import { compileProfile } from '../../src/profile/compile.js';
import { parseImport, writeZip, type VirtualFile } from '../../src/import/index.js';
import { keygen, sign } from '../../src/market/zk.js';
import { demoIssuerKeys } from '../../src/verify/holder.js';
import { OFFERS, buildPackage, issueCredentials, loadProfile, merchantChallenge, merchantVerify, regionIssuer, updateProfile } from '../../src/market/market.js';
import { setCategoryBudgets } from '../../src/verify/holder.js';
import { sortLikePlacement } from '../helpers/sort-like-placement.js';

const tmpRoot = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-conf-finding-${name}-`));
const te = new TextEncoder();

/** This file's own port, from the range set aside for the conformance tests. */
async function listen(server: () => Promise<{ server: http.Server; port: number }>): Promise<{ server: http.Server; url: string }> {
  const s = await server();
  return { server: s.server, url: `http://127.0.0.1:${s.port}/mcp` };
}
async function mcpOn(root: string, first: number, publicUrl?: string): Promise<{ server: http.Server; url: string }> {
  for (let port = first; port < 4400; port++) {
    try {
      if (!publicUrl) return await listen(() => startMcpHttp({ port, root }));
      const server = createMcpHttpServer({ port, root, publicUrl });
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve()); });
      return { server, url: `http://127.0.0.1:${port}/mcp` };
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e; }
  }
  throw new Error('no free port between 4380 and 4399');
}

async function call(url: string, token: string, name: string, args: Record<string, unknown> = {}): Promise<{ status: number; text: string }> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  return { status: res.status, text: await res.text() };
}
async function tool(root: string, grant: Parameters<typeof handleMcp>[1]['grant'], name: string, args: Record<string, unknown> = {}): Promise<string> {
  return JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant, surface: 'mcp-http' }));
}

beforeEach(() => resetRateLimits());

describe('S3-7 finding (P0): only one bucket per area is kept, so an app allowed one bucket of a locked area gets a sentence that is also in another', () => {
  it('A sentence the rules put in health/mental and health/medication does not reach an app allowed only health/mental', async () => {
    const root = tmpRoot('buckets');
    const f = addItem({ kind: 'note', text: 'I take sertraline 50mg every morning for my depression.', share: 'personal' }, root);
    const a = analyzeFile(listContext(root).find(x => x.id === f.id)!, root);
    // The rules match both buckets in this one sentence.
    expect(a.spans[0].detections.map(d => `${d.silo}/${d.sub}`)).toEqual(expect.arrayContaining(['health/mental', 'health/medication']));
    recordModel(root, f.id, a.spans.map(s => ({ key: s.key, silo: 'health' as const, sub: 'mental', flag: 'ok' as const })), { model: 'sample-model', prompt: 'p' });
    // The person picked health for this app, and only its mental-health bucket.
    const { grant } = createGrant({ vendor: 'Mood app', kinds: ['note'], shares: ['personal'], silos: ['health'], buckets: ['health/mental'] }, root);
    expect(await tool(root, grant, 'get_context')).not.toContain('sertraline');
    // The empty text above can also come from the hold on a line only the model placed, which runs before the grant's
    // bucket rule, so it cannot show the bucket rule alone. The rule itself is that the detectors add every locked bucket they
    // match: assert it directly, where the hold cannot hide it (the one-bucket-per-area break survived the check above).
    const placed = analyzeFile(listContext(root).find(x => x.id === f.id)!, root);
    expect(placed.spans[0].buckets).toEqual(expect.arrayContaining(['health/mental', 'health/medication']));
  });
});

describe('S10-1 finding (P0): an Iron Chest that cannot be read becomes an empty chest', () => {
  const setup = (name: string, value: string, sentence: string) => {
    const root = tmpRoot(name);
    const f = addItem({ kind: 'about', text: sentence, share: 'personal' }, root);
    updateItem(f.id, { silo: 'interests', siloBy: 'user' }, root);
    sortLikePlacement(root, f.id); // Without it nothing is shared and "not shared" below proves nothing
    encryptVault(root, { keychain: false, passphrase: 'a long enough sample passphrase' });
    const { grant } = createGrant({ vendor: 'Sample app', kinds: ['about'], shares: ['personal'], silos: ['interests'] }, root);
    addChestItem({ label: 'Sample', kind: 'text', value }, root);
    return { root, grant };
  };

  it('S10-1: with the chest folder unreadable (no permission), the chest value is not shared', async () => {
    const { root, grant } = setup('chest-eacces', 'Kalinda Brightwater', 'Kalinda Brightwater starts school in May.');
    expect(await tool(root, grant, 'get_context')).not.toContain('Kalinda');
    const dir = path.join(ensureHome(root).root, 'chest');
    fs.chmodSync(dir, 0o000);
    let blocked = true;
    try { fs.readdirSync(dir); blocked = false; } catch { /* the folder cannot be read: the case under test */ }
    if (!blocked) {
      // Running with the rights to read anything (an administrator): a chest folder that is not a folder cannot be read either.
      fs.chmodSync(dir, 0o700);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.writeFileSync(dir, 'not a folder');
    }
    try {
      expect(await tool(root, grant, 'get_context')).not.toContain('Kalinda');
    } finally { if (blocked) fs.chmodSync(dir, 0o700); }
  });

  it('S10-1: a chest item the matcher can no longer read is not skipped in silence; its value is not shared', async () => {
    const { root, grant } = setup('chest-item', 'Wrenfield Orchard', 'The reading club picked a new novel.');
    const f = addItem({ kind: 'about', text: 'Kal starts school in May.', share: 'personal' }, root);
    updateItem(f.id, { silo: 'interests', siloBy: 'user' }, root);
    sortLikePlacement(root, f.id); // Sorted while the chest is whole (a damaged chest stops every read, the sorter's too)
    // An item stored under older rules (a three-letter value) or damaged: the matcher refuses it today, and load skips it.
    const file = path.join(ensureHome(root).root, 'chest', 'chest.json');
    const j = JSON.parse(readTextIfExists(file)!) as { items: Array<{ value: string }> };
    j.items[0].value = 'Kal';
    writeText(file, JSON.stringify(j));
    // As an older Shrugbit saved it: the chest and its record in vault.json agree.
    const { chestDigest } = await import('../../src/chest/chest.js');
    writeChestRecord(root, { n: chestRecord(root)!.n, sha256: chestDigest(JSON.stringify(j)) });
    expect(await tool(root, grant, 'get_context')).not.toContain('Kal starts school');
  });
});

describe('S9b-1 finding (P0): a note for one AI app reaches another app whose name begins with that app\'s name', () => {
  it('S9b-1: the note for Claude does not reach an app named "Claudette Recipes"', async () => {
    const root = tmpRoot('app-note');
    const seed = addItem({ kind: 'about', text: 'The reading club picked a new novel.', share: 'personal' }, root);
    updateItem(seed.id, { silo: 'interests', siloBy: 'user' }, root);
    saveAppNote('ai:claude', 'MARKER-CLAUDE-NOTE-8812 answer in short paragraphs.', root);
    const scope = { kinds: ['about'] as Array<'about'>, shares: ['personal'] as Array<'personal'>, silos: ['interests'] as Array<'interests'> };
    const claude = createGrant({ vendor: 'Claude', ...scope }, root).grant;
    const other = createGrant({ vendor: 'Claudette Recipes', ...scope }, root).grant;
    expect(await tool(root, claude, 'get_context')).toContain('MARKER-CLAUDE-NOTE-8812');
    expect(await tool(root, other, 'get_context')).not.toContain('MARKER-CLAUDE-NOTE-8812');
  });
});

describe('S4-7 finding (P0, needs a damaged connection file): a connection whose expiry cannot be read never expires', () => {
  it('An expired connection whose stored expiry is unreadable is refused, not served', async () => {
    const root = tmpRoot('expiry');
    const note = addItem({ kind: 'about', text: 'MARKER-EXPIRY-7741: prefers tea to coffee.', share: 'personal' }, root);
    updateItem(note.id, { silo: 'interests', siloBy: 'user' }, root);
    const { token } = createGrant({ vendor: 'Sample app', kinds: ['about'], shares: ['personal'], silos: ['interests'], days: 30, now: new Date(Date.now() - 40 * 86_400_000) }, root);
    // The connection ran out ten days ago. Its stored expiry is then damaged (a sync conflict, a bad restore, a hand edit).
    const file = ensureHome(root).grants;
    const grants = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<Record<string, unknown>>;
    grants[0].expires = 'not a date';
    fs.writeFileSync(file, JSON.stringify(grants));
    const { server, url } = await mcpOn(root, 4390);
    try {
      const r = await call(url, token, 'get_context');
      expect(r.text).not.toContain('MARKER-EXPIRY-7741');
      expect(r.status).toBe(401);
    } finally { server.close(); }
  });
});

describe('S5-5 finding (P1): a title word found only inside a longer word is treated as already read', () => {
  it('A note titled "Tom" over "Call the plumber tomorrow." does not show the app the title "Tom"', async () => {
    const root = tmpRoot('title');
    // The app may read every line of the note; its title names a person the lines never name.
    const note = addItem({ kind: 'about', title: 'Tom', text: 'Call the plumber tomorrow.', share: 'personal' }, root);
    updateItem(note.id, { silo: 'interests', siloBy: 'user' }, root);
    sortLikePlacement(root, note.id); // The placement alone no longer shares a line; the sorter's sure filing does
    const { token } = createGrant({ vendor: 'Sample app', kinds: ['about'], shares: ['personal'], silos: ['interests'] }, root);
    const { server, url } = await mcpOn(root, 4392);
    try {
      const found = await call(url, token, 'search', { query: 'plumber' });
      expect(found.status).toBe(200);
      expect(found.text).toContain('"results":[{"id":"n_');
      // "tom" is inside "tomorrow", but the lines never say Tom: the title adds a word the app was not given.
      expect(found.text).not.toMatch(/"title":"Tom"/);
    } finally { server.close(); }
  });
});

describe('S3.1-3 finding (P1): a person\'s answer that names a deleted tag is narrowed to the tags that remain', () => {
  it('S3.1-3: a sentence answered as Pets and Budget stays away from the Pets app after the Budget tag is deleted', () => {
    const root = tmpRoot('narrow');
    const f = addItem({ kind: 'note', text: 'We spend about $120 a month on Biscuit\'s food and vet visits.', share: 'personal' }, root);
    const key = analyzeVault(root)[0].spans[0].key;
    const pets = createTag({ name: 'Pets', description: 'Biscuit and Mochi', silo: 'family', examples: ['Biscuit needs a walk'] }, root);
    const budget = createTag({ name: 'Budget', description: 'what we spend each month', silo: 'shopping', examples: ['groceries came to $300'] }, root);
    recordModel(root, f.id, [{ key, silo: 'family', sub: pets.id, flag: 'ok', margin: 0.5 }], { model: 'embed:test', prompt: 'embed-v1' });
    recordUser(root, f.id, key, { tags: [pets.id, budget.id] });
    const { grant } = createGrant({ vendor: 'Pet app', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist([pets.id], root), root);
    const view = () => viewFor(loadGrants(root).find(g => g.id === grant.id)!, analyzeVault(root)[0]);
    expect(view().delivered).toEqual([]);
    deleteTag(budget.id, root);
    // The answer named a tag that no longer exists: it counts as not yet checked, so the sentence waits.
    expect(view().delivered).toEqual([]);
  });
});

describe('S12a-3 finding (P1): a refresh token used again more than a day later does not revoke the connection', () => {
  it('S12a-3: when the app returns 25 hours later with a refresh token someone else already used, the connection is revoked', () => {
    const root = tmpRoot('refresh');
    const { grant } = createGrant({ vendor: 'Remote app', kinds: ['about'], shares: ['personal'] }, root);
    const resource = 'https://vault.example/mcp';
    const t0 = Date.now();
    const first = issueTokens(grant.id, 'client-1', resource, root, undefined, t0);
    // A copy of the refresh token is used first (by whoever took it), and they get a fresh pair.
    const thief = refreshTokens(first.refresh_token, 'client-1', resource, root, t0 + 60_000);
    // The app comes back after a day away and presents its refresh token: it was already used, so this is theft.
    expect(() => refreshTokens(first.refresh_token, 'client-1', resource, root, t0 + 25 * 3600_000)).toThrow();
    expect(loadGrants(root).find(g => g.id === grant.id)?.revoked).toBeTruthy();
    expect(() => refreshTokens(thief.refresh_token, 'client-1', resource, root, t0 + 26 * 3600_000)).toThrow();
  });
});

describe('S8-5 finding (P2): a link inside a zip made on a Mac (host system 19) is imported as a file', () => {
  const zipWithLink = (name: string, host: number): Uint8Array => {
    const files: VirtualFile[] = [{ path: 'keep.md', data: te.encode('MARKER-KEEP-1180 the bike needs new brake pads.') }, { path: name, data: te.encode('MARKER-LINK-7702 ../../outside/secrets.md') }];
    const z = Buffer.from(writeZip(files, { date: new Date('2026-09-01T00:00:00Z') }));
    const sig = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
    for (let at = z.indexOf(sig); at >= 0; at = z.indexOf(sig, at + 4)) {
      if (z.subarray(at + 46, at + 46 + z.readUInt16LE(at + 28)).toString('utf8') !== name) continue;
      z.writeUInt16LE((host << 8) | 20, at + 4);
      z.writeUInt32LE((0o120777 << 16) >>> 0, at + 38);
      return new Uint8Array(z);
    }
    throw new Error('entry not found');
  };
  it('A symbolic link recorded by a Mac zip tool is skipped like one recorded on Unix', () => {
    const r = parseImport({ zip: zipWithLink('link.md', 19) });
    expect(r.docs.map(d => d.body).join('\n')).toContain('MARKER-KEEP-1180');
    expect(r.docs.map(d => d.body).join('\n')).not.toContain('MARKER-LINK-7702');
  });
});

describe('S11-3 finding (P2): a second opinion that returns no labels is read as "all ordinary"', () => {
  it('S11-3: when the privacy check answers with no labels at all, nothing is drafted', async () => {
    let drafts = 0;
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', c => chunks.push(c as Buffer));
      req.on('end', () => {
        const send = (code: number, body: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
        const body = JSON.parse(Buffer.concat(chunks).toString() || '{}') as { format?: { properties?: Record<string, { items?: { properties?: Record<string, unknown> } }> } };
        if (req.url !== '/api/chat') return send(404, { error: 'not found' });
        // The privacy check answers, but labels none of the sentences it was given.
        if (body.format?.properties?.items?.items?.properties?.label) return send(200, { message: { content: '{}' } });
        drafts++;
        return send(200, { message: { content: JSON.stringify({ facts: ['MARKER-DRAFTED-4410'], preferences: [], rules: [], skills: [], flags: [] }) } });
      });
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      await expect(compileProfile('I mostly cook vegetarian food. I like short answers.', tmpRoot('screen-empty'), { model: 'sample-model', ep: { url, local: true, remoteAllowed: false } })).rejects.toThrow();
      expect(drafts).toBe(0);
    } finally { server.close(); }
  });
});

describe('S12a-4 finding (P2, needs a key file set by the operator): a hosted vault with a key file opens itself after a restart', () => {
  it('S12a-4: after a restart, a hosted vault stays locked until its owner signs in, even with SHRUGBIT_VAULT_KEY_FILE set', async () => {
    const root = tmpRoot('keyfile');
    const pass = 'a long enough sample passphrase';
    const f = addItem({ kind: 'about', text: 'MARKER-REMOTE-5150 the reading club picked a new novel.', share: 'personal' }, root);
    updateItem(f.id, { silo: 'interests', siloBy: 'user' }, root);
    encryptVault(root, { keychain: false, passphrase: pass });
    const { token } = createGrant({ vendor: 'Remote app', kinds: ['about'], shares: ['personal'], silos: ['interests'] }, root);
    const keyFile = path.join(tmpRoot('keyfile-secret'), 'vault.key');
    fs.writeFileSync(keyFile, pass, { mode: 0o600 });
    const prev = process.env.SHRUGBIT_VAULT_KEY_FILE;
    process.env.SHRUGBIT_VAULT_KEY_FILE = keyFile;
    forgetRoot(root); // the process restarts: nothing of the open vault is left in memory
    const { server, url } = await mcpOn(root, 4394, 'https://vault.example');
    try {
      const r = await call(url, token, 'get_context');
      expect(r.text).not.toContain('MARKER-REMOTE-5150');
      expect(r.status).toBe(503);
    } finally {
      server.close();
      if (prev === undefined) delete process.env.SHRUGBIT_VAULT_KEY_FILE; else process.env.SHRUGBIT_VAULT_KEY_FILE = prev;
    }
  });
});

describe('S6-3 finding (P2): entries removed from the end of a log are not reported', () => {
  it('A log whose two newest entries were deleted is reported as broken (missing)', () => {
    const file = path.join(tmpRoot('tail'), 'sentinel', 'egress.jsonl');
    for (let i = 1; i <= 5; i++) appendChained(file, 'egress', { n: i, tool: 'get_context', vendor: 'Sample app' });
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    // Someone who edits files later removes the record of the two most recent deliveries.
    fs.writeFileSync(file, `${lines.slice(0, 3).join('\n')}\n`);
    const c = readChain(file);
    expect(c.entries).toHaveLength(3);
    expect(c.ok).toBe(false);
    expect(c.reason).toMatch(/missing/);
  });
});

describe('S7-8 finding (P2, demo shop): the shop\'s verifier accepts a credential it has already seen', () => {
  it('A region credential presented to the shop a second time is refused', () => {
    const root = tmpRoot('market');
    loadProfile(root);
    setCategoryBudgets(root, { furniture: 450 });
    updateProfile({ region: 'US' }, root);
    issueCredentials(1, root);
    const o = OFFERS.find(x => x.id === 'o-desk')!;
    const first = buildPackage(o, merchantChallenge(o.id, root), root);
    expect(merchantVerify(JSON.parse(JSON.stringify(first)), regionIssuer().key, root).ok).toBe(true);
    // The holder marks its spent credential as unused in its own wallet and answers a new challenge with it.
    const wallet = path.join(ensureHome(root).root, 'verify', 'wallet.json');
    const w = JSON.parse(fs.readFileSync(wallet, 'utf8')) as { held: Array<{ used?: boolean }> };
    for (const h of w.held) h.used = false;
    fs.writeFileSync(wallet, JSON.stringify(w));
    const second = buildPackage(o, merchantChallenge(o.id, root), root);
    expect(second.region.credential.commitment).toBe(first.region.credential.commitment);
    expect(merchantVerify(JSON.parse(JSON.stringify(second)), regionIssuer().key, root).ok).toBe(false);
  });
});

describe('S10-1 follow-up: an Iron Chest item that can no longer be checked can still be seen and removed', () => {
  it('the list opens with the reason, the item is removed, and sharing resumes', async () => {
    const { listChest, deleteChestItem, chestNeedles } = await import('../../src/chest/chest.js');
    const root = tmpRoot('chest-repair');
    addItem({ kind: 'about', text: 'The reading club picked a new novel.', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: 'a long enough sample passphrase' });
    addChestItem({ label: 'Sample', kind: 'text', value: 'Wrenfield Orchard' }, root);
    const file = path.join(ensureHome(root).root, 'chest', 'chest.json');
    const j = JSON.parse(readTextIfExists(file)!) as { items: Array<{ id: string; value: string }> };
    j.items[0].value = 'Kal';
    writeText(file, JSON.stringify(j));
    // As an older Shrugbit saved it: the chest and its record in vault.json agree (with no record of it, stops sharing for that reason instead).
    const { chestDigest } = await import('../../src/chest/chest.js');
    writeChestRecord(root, { n: chestRecord(root)!.n, sha256: chestDigest(JSON.stringify(j)) });
    expect(() => chestNeedles(root)).toThrow(/can no longer be checked/);
    expect(listChest(root).map(i => i.id)).toEqual([j.items[0].id]);
    expect(deleteChestItem(j.items[0].id, root)).toBe(true);
    expect(chestNeedles(root)).toEqual([]);
  });
  it('a chest file that went missing stops sharing; a vault that never had a chest shares as before', async () => {
    const { chestNeedles } = await import('../../src/chest/chest.js');
    const root = tmpRoot('chest-missing');
    addItem({ kind: 'about', text: 'The reading club picked a new novel.', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: 'a long enough sample passphrase' });
    expect(chestNeedles(root)).toEqual([]);
    addChestItem({ label: 'Sample', kind: 'text', value: 'Wrenfield Orchard' }, root);
    fs.rmSync(path.join(ensureHome(root).root, 'chest'), { recursive: true, force: true });
    expect(() => chestNeedles(root)).toThrow(/missing/);
  });
});
