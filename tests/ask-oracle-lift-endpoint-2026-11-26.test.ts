// D-LIFT-1126, referee of 43bcbd3: an app path reads the model address once and uses that same one for the call; a model not on this Mac
// gets nothing of an app question through the real request path (handleMcp) while the chest holds an item. Made-up data only.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const seq: Array<{ url: string; local: boolean; remoteAllowed: boolean }> = [];
let fallback: { url: string; local: boolean; remoteAllowed: boolean } | undefined;
const reads = { n: 0 };
vi.mock('../src/understand/ollama.js', async orig => {
  const m = await orig<typeof import('../src/understand/ollama.js')>();
  return { ...m, endpoint: (env?: NodeJS.ProcessEnv) => { reads.n++; return seq.shift() ?? fallback ?? m.endpoint(env); } };
});
const { addItem } = await import('../src/context/vault.js');
const { analyzeVault } = await import('../src/sentinel/analyze.js');
const { recordUser } = await import('../src/sentinel/state.js');
const { buildIndex } = await import('../src/understand/indexer.js');
const { resetInteractive } = await import('../src/understand/ollama.js');
const { encryptVault } = await import('../src/secure/vault-fs.js');
const { addChestItem } = await import('../src/chest/chest.js');
const { createGrant } = await import('../src/connect/grants.js');
const { handleMcp, resetRateLimits } = await import('../src/connect/mcp.js');
const { KINDS } = await import('../src/context/doc.js');
const { SILOS, SUBS } = await import('../src/context/silo.js');
const { setOnDeviceAnswers } = await import('../src/connect/answers-setting.js');
const { startFakeOllama } = await import('./helpers/fake-ollama.js');
type Grant = import('../src/connect/grants.js').Grant;

let fake: Awaited<ReturnType<typeof startFakeOllama>>;
const roots: string[] = [];
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
// Each test has its own stand-in model server and starts with no scripted addresses, so neither leans on the other.
beforeEach(async () => {
  seq.length = 0; fallback = undefined;
  fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
});
afterEach(async () => { fallback = undefined; await fake.close(); });
afterAll(() => { if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

async function vault(): Promise<{ root: string; g: Grant }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lift-ep-')); roots.push(root);
  for (const t of ['I keep multiple notebooks.', 'Sclerosis research is a cause I donate to.', 'The garden needs water twice a week.']) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) if (!s.user?.silo && s.unit !== 'heading' && s.state !== 'secret') recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
  resetInteractive(); await buildIndex(root, {});
  encryptVault(root, { keychain: false, passphrase: 'lift endpoint test passphrase, long enough' });
  setOnDeviceAnswers(true, root);
  addChestItem({ label: 'Diagnosis', kind: 'text', value: 'multiple sclerosis' }, root);
  const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS], allowAnswers: true }, root).grant;
  return { root, g };
}
const call = (root: string, g: Grant, name: string, args: Record<string, unknown>) =>
  handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: g, surface: 'mcp-stdio' }) as Promise<{ result?: unknown }>;

describe('D-LIFT-1126 endpoint', () => {
  it('search: the address checked as this Mac is the one the call uses (a later read says another machine)', async () => {
    const V = await vault();
    resetRateLimits();
    const r0 = fake.received.length;
    // The first read (the this-Mac check) says local; every later read says another machine the person has not allowed.
    seq.length = 0; seq.push({ url: fake.url, local: true, remoteAllowed: false });
    fallback = { url: fake.url, local: false, remoteAllowed: false };
    await call(V.root, V.g, 'search', { query: 'multiple sclerosis treatment' });
    fallback = undefined;
    // With one decision, the embedder on this Mac read the query; with a re-read, the call would have gone by the other address.
    expect(fake.received.slice(r0).join('\n')).toContain('multiple sclerosis treatment');
  }, 120_000);

  it('ask through the real request path: a model not on this Mac gets nothing while the chest holds an item', async () => {
    const V = await vault();
    resetRateLimits();
    const r0 = fake.received.length; const c0 = fake.options.length;
    seq.length = 0; fallback = { url: fake.url, local: false, remoteAllowed: true };
    const res = await call(V.root, V.g, 'ask', { question: 'What does my doctor say about multiple sclerosis?' });
    const s2 = fake.received.slice(r0); const calls = fake.options.length - c0;
    resetRateLimits();
    const r1 = fake.received.length;
    await call(V.root, V.g, 'search', { query: 'multiple sclerosis treatment' });
    fallback = undefined;
    expect(JSON.stringify(res.result)).toContain('NOT IN MY NOTES');
    expect(s2).toEqual([]);
    expect(calls).toBe(0);
    expect(fake.received.slice(r1)).toEqual([]);
  }, 120_000);
});
