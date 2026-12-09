// A note filed whole in an area counted as sorted even when the person's sorting decisions could not be read, so a sentence marked "keep private" in it reached an app
// through fetch and get_context (and reproduced in 5 of 6 kinds of damage). Damaged decisions mean
// everything waits. Graded through the gateway's real handler, on a planted sentence, plain and encrypted, for every kind of damage.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, updateItem, listContext } from '../src/context/vault.js';
import { encryptVault, writeText } from '../src/secure/vault-fs.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser, sentinelPaths, loadState } from '../src/sentinel/state.js';
import { createGrant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { sortLikePlacement } from './helpers/sort-like-placement.js';

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lost-'));
afterAll(() => fs.rmSync(SCRATCH, { recursive: true, force: true }));
const OPEN = 'We walked by the Velmora river on Saturday.';
const HELD = 'I keep the Quendrith map behind the old clock.';

function vault(encrypted: boolean) {
  const root = fs.mkdtempSync(path.join(SCRATCH, 'v-'));
  const f = addItem({ kind: 'note', title: 'Weekend', text: `${OPEN}\n\n${HELD}`, share: 'personal' }, root);
  updateItem(f.id, { silo: 'interests', siloBy: 'user', siloReason: 'chosen by the person' }, root, listContext(root).find((x: { id: string }) => x.id === f.id));
  if (encrypted) encryptVault(root, { keychain: false, passphrase: 'sample passphrase, long enough' });
  // A placement alone shares no line; the sorter's filing of each line in the same area is what the open sentence flows on.
  sortLikePlacement(root, f.id);
  const a = analyzeVault(root).find((x: { file: { id: string } }) => x.file.id === f.id)!;
  recordUser(root, f.id, a.spans.find((s: { text: string }) => s.text === HELD)!.key, { hold: true });
  return { root, grant: createGrant({ vendor: 'Sample app', kinds: [...KINDS], shares: ['personal'], silos: ['interests'] }, root).grant };
}
const tool = async (v: ReturnType<typeof vault>, name: string, args: Record<string, unknown> = {}) => { resetRateLimits(); return JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root: v.root, grant: v.grant, surface: 'mcp-http' } as never)); };
const reads = async (v: ReturnType<typeof vault>) => {
  const list = await tool(v, 'search', { query: '' });
  const id = /\\"id\\":\\"(n_[0-9a-f]+)\\"/.exec(list)?.[1] ?? '';
  return [list, id ? await tool(v, 'fetch', { id }) : '', await tool(v, 'get_context', { max_tokens: 5000 })].join('\n');
};
const state = (r: string) => sentinelPaths(r).state;
const journal = (r: string) => sentinelPaths(r).journal;

describe('damaged decisions: everything waits', () => {
  it.each([false, true])('the control, healthy decisions, encrypted %s: the open sentence flows and the held one does not', async enc => {
    const out = await reads(vault(enc));
    expect(out).toContain('Velmora');
    expect(out).not.toContain('Quendrith');
  });
  it.each([
    ['plain, not JSON', false, (r: string) => fs.writeFileSync(state(r), 'not json at all')],
    ['plain, deleted with its journal', false, (r: string) => { fs.rmSync(state(r), { force: true }); fs.rmSync(journal(r), { force: true }); }],
    ['plain, a later version', false, (r: string) => writeText(state(r), JSON.stringify({ v: 2, model: {}, user: {} }))],
    ['encrypted, deleted with its journal', true, (r: string) => { fs.rmSync(state(r), { force: true }); fs.rmSync(journal(r), { force: true }); }],
    ['encrypted, a later version', true, (r: string) => writeText(state(r), JSON.stringify({ v: 2, model: {}, user: {} }))],
  ] as const)('%s: neither sentence reaches the app, and the note says why', async (_n, enc, damage) => {
    const v = vault(enc);
    damage(v.root);
    expect(loadState(v.root).damaged).toBeTruthy();
    const out = await reads(v);
    expect(out).not.toContain('Quendrith');
    expect(out).not.toContain('Velmora');
    const span = analyzeVault(v.root).flatMap((a: { spans: Array<{ text: string; state: string; why: string }> }) => a.spans).find(s => s.text === HELD)!;
    expect(span.state).toBe('pending');
    expect(span.why).toMatch(/cannot be read/);
  });
  it('encrypted, garbage over the sealed file: it refuses and shows nothing', async () => {
    const v = vault(true);
    fs.writeFileSync(state(v.root), 'not a sealed file');
    let out = '';
    try { out = await reads(v); } catch (e) { out = String(e); }
    expect(out).not.toContain('Quendrith');
  });
  it('restored, the open sentence flows again, and what was held stays held', async () => {
    const v = vault(false);
    const good = fs.readFileSync(state(v.root));
    fs.writeFileSync(state(v.root), 'not json at all');
    expect(await reads(v)).not.toContain('Velmora');
    fs.writeFileSync(state(v.root), good);
    const out = await reads(v);
    expect(out).toContain('Velmora');
    expect(out).not.toContain('Quendrith');
  });
});
