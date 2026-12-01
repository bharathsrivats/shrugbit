// K-1 (2026-11-29): a suggestion that lands after its app was revoked was written to disk, then hidden for ever (a revoked app's
// suggestions are not listed, and the revoke's discard had already run). Now it is refused, before the write and, for a revoke that
// lands during the write, after it, and no file is left. Made-up data.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const hook: { after?: () => void } = {};
vi.mock('../src/home.js', async (orig) => {
  const m = await orig<typeof import('../src/home.js')>();
  return { ...m, writePrivate: (...a: Parameters<typeof m.writePrivate>) => { const r = m.writePrivate(...a); const f = hook.after; hook.after = undefined; f?.(); return r; } };
});
const { createGrant, revokeGrant } = await import('../src/connect/grants.js');
const { listProposals, proposeMemory } = await import('../src/connect/inbox.js');
const { ensureHome } = await import('../src/home.js');
const { encryptVault } = await import('../src/secure/vault-fs.js');

const dirs: string[] = [];
afterEach(() => { hook.after = undefined; for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-r8k1-')); dirs.push(d); return d; };
const files = (root: string) => fs.readdirSync(ensureHome(root).inbox).filter(n => /^p_/.test(n));
const app = (root: string) => createGrant({ vendor: 'App', kinds: ['note'], shares: ['public'], days: null, allowProposals: true } as never, root).grant;

describe('K-1: a suggestion from a revoked connection is refused and leaves no file', () => {
  it('revoked before the call (a stale connection object): refused, no file', () => {
    const root = mk();
    const g = app(root);
    revokeGrant(g.id, root);
    expect(() => proposeMemory(g, { text: 'a made-up suggestion' }, root)).toThrow(/ended/);
    expect(files(root)).toEqual([]);
  });

  it('revoked while the file is being written (after the revoke discarded the others): refused, the file removed', () => {
    const root = mk();
    const g = app(root);
    hook.after = () => revokeGrant(g.id, root);
    expect(() => proposeMemory(g, { text: 'a made-up suggestion' }, root)).toThrow(/ended/);
    expect(files(root)).toEqual([]);
  });

  // M9-5: the same two on an encrypted vault, where the file is sealed.
  for (const when of ['before', 'during'] as const) it(`encrypted vault, revoked ${when} the write: refused, no file`, () => {
    const root = mk();
    encryptVault(root, { keychain: false, passphrase: 'made up vault words here' });
    const g = app(root);
    if (when === 'before') revokeGrant(g.id, root); else hook.after = () => revokeGrant(g.id, root);
    expect(() => proposeMemory(g, { text: 'a made-up suggestion' }, root)).toThrow(/ended/);
    expect(files(root)).toEqual([]);
  });

  for (const sealed of [false, true]) it(`the write lands after the revoke's own discard (${sealed ? 'encrypted' : 'plain'}): the file is removed`, () => {
    const root = mk();
    if (sealed) encryptVault(root, { keychain: false, passphrase: 'made up vault words here' });
    const g = app(root);
    hook.after = () => { const dir = ensureHome(root).inbox; const n = files(root)[0]; const was = fs.readFileSync(path.join(dir, n)); revokeGrant(g.id, root); fs.writeFileSync(path.join(dir, n), was); };
    expect(() => proposeMemory(g, { text: 'a made-up suggestion' }, root)).toThrow(/ended/);
    expect(files(root)).toEqual([]);
  });

  it('a live connection still suggests, and the page lists it', () => {
    const root = mk();
    const g = app(root);
    const p = proposeMemory(g, { text: 'a made-up suggestion' }, root);
    expect(listProposals(root).map(x => x.id)).toEqual([p.id]);
    expect(files(root)).toEqual([`${p.id}.json`]);
  });
});
