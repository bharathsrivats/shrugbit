// A reply that waited on a model is judged again against every owner setting that can tighten it, as it is when
// the reply leaves. The re-check (connect/mcp.ts started / sinceThen) compared the tags, the strictness and the second opinion, but not
// strict filing, the zero-question layer, the whole-note reader or the RX release; turning strict filing on during a waiting search let
// that reply carry a line the sorter alone had placed in an everyday area. Each cell: the line is served before; the setting is
// tightened while the reply waits; that reply does not hold the line; a new request has none. Then the other tightenings the audit
// listed (closed area, pause, revoke, Iron Chest add, keep private, lock) as regression cells, and a guard that the re-check reads the
// same list of settings the analysis reads. Sample data only, temporary vaults, a stand-in model server on loopback.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, updateItem } from '../src/context/vault.js';
import { compileWhitelist, createTag, setStrictFiling, setStrictness, setZeroQuestion } from '../src/context/tags.js';
import { createGrant, loadGrants, pauseAllGrants, revokeGrant, updateGrantScope } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { buildIndex } from '../src/understand/indexer.js';
import { endpoint, resetInteractive } from '../src/understand/ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';
import { analysisSettings, analyzeVault, vaultReads } from '../src/sentinel/analyze.js';
import { recordModel, recordTags, recordUser, recordWholeNote } from '../src/sentinel/state.js';
import { WHOLE_NOTE_BY, disableWholeNote, enableWholeNote } from '../src/sentinel/whole-note.js';
import { noteHash, wholeNoteGeneration } from '../src/sentinel/whole-note-config.js';
import { closeAreas } from '../src/context/closed.js';
import { addChestItem } from '../src/chest/chest.js';
import { encryptVault, lock } from '../src/secure/vault-fs.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const LINE = 'The allotment gate sticks, lift it by the blue handle.';
const dirs: string[] = [];
let fake: FakeOllama;
let oldUrl: string | undefined;
beforeAll(async () => { fake = await startFakeOllama(); oldUrl = process.env.SHRUGBIT_OLLAMA_URL; process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => { if (oldUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = oldUrl; await fake.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

/** How the line reaches the app by the machine's own filing (strict filing off by the person's own setting), or by the person's own tag. */
type Path = 'tag layer' | 'zero-question' | 'whole-note' | 'your tag';
let words = 0;
async function world(how: Path, opts: { encrypted?: boolean } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-after-wait-settings-'));
  dirs.push(root);
  if (opts.encrypted) encryptVault(root, { keychain: false, passphrase: 'correct horse battery staple' });
  const note = addItem({ kind: 'note', text: LINE, share: 'personal' }, root);
  const tag = createTag({ name: 'Allotment', description: 'The allotment and its gate', silo: 'style', examples: ['The shed on the allotment'] }, root);
  const key = analyzeVault(root).find(a => a.file.id === note.id)!.spans.find(s => s.text === LINE)!.key;
  if (how === 'your tag') recordUser(root, note.id, key, { silo: 'style', sub: tag.id, tags: [tag.id] });
  else {
    setStrictFiling(false, root); // the person's own setting: the machine may file to an everyday tag by itself
    updateItem(note.id, { silo: 'style' }, root);
    recordModel(root, note.id, [{ key, silo: 'style', sub: 'tools', flag: 'ok', margin: 0.9 }], { model: 'embed:test', prompt: 'embed-v1' });
    if (how === 'tag layer') {
      setStrictness('relaxed', root);
      recordTags(root, note.id, [{ key, tag: tag.id, top: [tag.id], margin: 0.4, second: 0.28 }], 'sample-signature');
    } else if (how === 'zero-question') {
      setZeroQuestion(true, root);
      recordTags(root, note.id, [{ key, tag: null, top: [tag.id, 'media'], margin: 0.2, second: 0.1, zq: { none: false } }], 'sig-zq');
    } else {
      recordTags(root, note.id, [{ key, tag: null, top: [tag.id, 'media'], margin: 0.01, second: 0.3 }], 'sig-wn');
      enableWholeNote(root);
      const f = analyzeVault(root).find(a => a.file.id === note.id)!.file;
      recordWholeNote(root, note.id, [{ key, sig: 'sig-wn', h: 'h1', nh: noteHash(f.title, f.body), g: wholeNoteGeneration(root)!, tag: tag.id, chk: { mentions: [tag.id], own: true } }], WHOLE_NOTE_BY);
    }
  }
  setOnDeviceAnswers(true, root);
  const list = compileWhitelist([tag.id], root);
  const made = createGrant({ vendor: 'Example App', kinds: ['note'], shares: ['personal', 'public'], silos: ['style'], mode: 'read', allowAnswers: true }, root).grant;
  updateGrantScope(made.id, { silos: list.silos, tags: list.tags }, root);
  const grant = loadGrants(root).find(g => g.id === made.id)!;
  await buildIndex(root, { ep: endpoint() });
  resetInteractive();
  const call = async (tool: 'search' | 'ask'): Promise<string> => {
    resetRateLimits();
    words++;
    const args = tool === 'search' ? { query: `allotment gate handle ${'please '.repeat(words)}` } : { question: `How do I open the allotment gate${' please'.repeat(words)}?` };
    // fromKey: the transport's path, so the connection is read as it is on file (a pause, a revoke, a closed area).
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }, { root, grant, surface: 'mcp' } as never) as { result?: { structuredContent?: unknown }; error?: unknown };
    return JSON.stringify(r?.result?.structuredContent ?? r);
  };
  const during = async (tool: 'search' | 'ask', act: () => void, slow = false): Promise<string> => {
    fake.delay.embed = tool === 'search' ? (slow ? 4500 : 900) : 0; fake.delay.chat = tool === 'ask' ? 1500 : 0;
    let done = false;
    const p = call(tool).then(x => { done = true; return x; });
    await new Promise(r => setTimeout(r, slow ? 600 : 400));
    expect(done, 'the reply must still be waiting when the change is made').toBe(false);
    act();
    const reply = await p;
    fake.delay.embed = 0; fake.delay.chat = 0;
    if (slow) await new Promise(r => setTimeout(r, 1800));
    resetInteractive();
    return reply;
  };
  return { root, note, tag, grant, call, during };
}

const TIGHTEN: Array<[string, Path, (w: Awaited<ReturnType<typeof world>>) => void]> = [
  ['strict filing turned on (W2 R1)', 'tag layer', w => setStrictFiling(true, w.root)],
  ['strict filing turned on, zero-question filing', 'zero-question', w => setStrictFiling(true, w.root)],
  ['strict filing turned on, whole-note filing', 'whole-note', w => setStrictFiling(true, w.root)],
  // The zero-question layer turned off: no verdict found that it holds, so no cell here; it is in the
  // re-check's list all the same (the guard below).
  ['the whole-note reader turned off', 'whole-note', w => disableWholeNote(w.root)],
];

describe('Settings the re-check did not read, tightened during the wait', () => {
  for (const [what, how, change] of TIGHTEN) for (const mode of ['search', 'slow search', 'ask'] as const) {
    it(`${mode}: ${what}: the line is in a reply before, not in the waiting reply, and not in a new one`, async () => {
      const w = await world(how);
      const tool = mode === 'ask' ? 'ask' : 'search';
      expect(await w.call(tool), 'control: served before the change').toContain('blue handle');
      const reply = await w.during(tool, () => change(w), mode === 'slow search');
      if (mode === 'slow search') expect(reply).toContain('"mode":"keyword"');
      expect(reply).not.toContain('blue handle');
      expect(reply).not.toContain('allotment gate sticks');
      expect(await w.call(tool), 'the change itself holds the line').not.toContain('blue handle');
    }, 90_000);
  }
});

describe('the other tightenings, during the wait (regression cells: already honoured)', () => {
  const OTHER: Array<[string, (w: Awaited<ReturnType<typeof world>>) => void]> = [
    ['the area closed', w => { closeAreas(['style'], 'nothing about my style', w.root); }],
    ['every connection paused', w => { expect(pauseAllGrants(w.root)).toBeGreaterThan(0); }],
    ['the connection revoked', w => { revokeGrant(w.grant.id, w.root); }],
    ['the line kept private', w => { const key = analyzeVault(w.root).find(a => a.file.id === w.note.id)!.spans.find(s => s.text === LINE)!.key; recordUser(w.root, w.note.id, key, { hold: true }); }],
  ];
  for (const [what, change] of OTHER) for (const tool of ['search', 'ask'] as const) {
    it(`${tool}: ${what}: the waiting reply does not hold the line`, async () => {
      const w = await world('your tag');
      expect(await w.call(tool)).toContain('blue handle');
      const reply = await w.during(tool, () => change(w));
      expect(reply).not.toContain('blue handle');
      expect(reply).not.toContain('allotment gate sticks');
    }, 90_000);
  }
  for (const tool of ['search', 'ask'] as const) {
    it(`${tool}: an Iron Chest value the line holds, added during the wait: the waiting reply does not hold the line`, async () => {
      const w = await world('your tag', { encrypted: true });
      expect(await w.call(tool)).toContain('blue handle');
      const reply = await w.during(tool, () => { addChestItem({ label: 'Gate code', kind: 'text', value: 'lift it by the blue handle' }, w.root); });
      expect(reply).not.toContain('blue handle');
      expect(reply).not.toContain('allotment gate sticks');
    }, 90_000);
  }
  for (const tool of ['search', 'ask'] as const) {
    it(`${tool}: the vault locked during the wait: the waiting reply does not hold the line`, async () => {
      const w = await world('your tag', { encrypted: true });
      expect(await w.call(tool)).toContain('blue handle');
      const reply = await w.during(tool, () => lock(w.root));
      // Refused in words (before the fix the refusal's own log line threw, so the call threw and no reply came back).
      expect(reply).toMatch(/locked/i);
      expect(reply).not.toContain('blue handle');
      expect(reply).not.toContain('allotment gate sticks');
    }, 90_000);
  }
});

describe('one list: the re-check reads every setting the analysis reads', () => {
  it('analysisSettings holds every VaultReads field besides the decisions, tags and Iron Chest, and mcp.ts snapshots it', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-after-wait-list-')); dirs.push(root);
    enableWholeNote(root);
    const all = Object.keys(vaultReads(root)).filter(k => !['state', 'version', 'lost', 'tags', 'chest', 'needles'].includes(k)).sort();
    expect(Object.keys(analysisSettings(root)).sort()).toEqual(all);
    expect(all).toEqual(expect.arrayContaining(['strictFiling', 'rxRelease', 'zeroQuestion', 'wholeNote', 'strictness', 'secondOpinion']));
    const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'connect', 'mcp.ts'), 'utf8');
    expect(src).toMatch(/const tagSettings = [^\n]*analysisSettings\(root\)/);
    expect(src).toMatch(/tags: tagSettings\(root\)/);
  });
});
