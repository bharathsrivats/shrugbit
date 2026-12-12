// The restore's one rule for tags (the third recurrence after R8J-1): after a restore, no connection may
// read through a tag any line it could not read through that tag in the vault in use. Lines whose tags differ are kept private until
// the person files them again; every other line is capped at the tags the vault in use gives it, so a re-sort cannot hand a tag back.
// Real backup and restore; sample data only. The property test builds many random pairs of vaults.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext, trashedNotes } from '../src/context/vault.js';
import type { Silo } from '../src/context/silo.js';
import { createTag, deleteTag, tagLookup, teachTag } from '../src/context/tags.js';
import { createGrant, loadGrants, updateGrantScope, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { forgetDecisions, loadState, recordAdjudication, recordModel, recordTags, recordTagsMany, recordUser } from '../src/sentinel/state.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { spanGate } from '../src/sentinel/policy.js';
import { snapshotVault } from '../src/understand/retrieve.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { strictOff } from './helpers/strict-off.js';

// What an app limited to areas could read in the restored vault just before the tag rule ran, and just after (the rule runs before the
// connections file is written, so the vault in use's own row stands in: the same id and scope).
const areaSeen: Array<{ before: Set<string>; after: Set<string> }> = [];
let areaProbe: Grant | null = null;
vi.mock('../src/vault/restore-tags.js', async orig => {
  const m = await orig<typeof import('../src/vault/restore-tags.js')>();
  return {
    ...m,
    tagRuleAfterRestore: (restored: string, current: string, now?: Date) => {
      const before = areaProbe ? readable(restored, areaProbe) : new Set<string>();
      const r = m.tagRuleAfterRestore(restored, current, now);
      if (areaProbe) areaSeen.push({ before, after: readable(restored, areaProbe) });
      return r;
    },
  };
});

const dirs: string[] = [];
afterEach(() => { resetRateLimits(); areaProbe = null; for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const mk = () => { const d = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-r9tag-'))); dirs.push(d); return d; };
const PW = 'made up backup words here';
const said = async (root: string, grant: Grant) => JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }, { root, grant, surface: 'mcp-stdio', fromKey: true }));
const restore = (blob: Uint8Array, current: string) => {
  const to = path.join(mk(), 'r');
  const r = restoreBackup(blob as never, PW, to, { current, encrypt: false });
  forgetDecisions();
  return { to, strict: r.strict };
};
const lines = (s: { tightened: string[]; mayLoosen: string[] }) => [...s.tightened, ...s.mayLoosen].join('\n');
/** As after the person's one tap on Resume: the restored row, live. */
const live = (to: string, id: string): Grant => ({ ...loadGrants(to).find(x => x.id === id)!, paused: null } as Grant);
/** The keys of every line (notes and Trash) a connection could read, by the read check itself. */
function readable(root: string, g: Grant): Set<string> {
  const out = new Set<string>();
  for (const a of analyzeVault(root, [...listContext(root), ...trashedNotes(root).notes])) for (const s of a.spans) if (spanGate(g, s) === null) out.add(s.key);
  return out;
}
const HELD_WHY = /lines? carr(?:y|ies) different tags in the backup and in the Shrugbit you use now/;

describe('R9L-1: an answer in the review queue retrains the tag layer, tags.json unchanged', () => {
  it('a line the retrained tag layer moved from A to B since the backup is not read by the A app after the restore', async () => {
    const root = mk();
    const LAMP = 'The tall lamp is by the green door.';
    const CHAIR = 'The red chair stands in the hall.';
    const id = addItem({ kind: 'note', share: 'public', title: 'Plain', text: `${LAMP} ${CHAIR}` }, root).id;
    const a = snapshotVault(root).analyses.find(x => x.file.id === id)!;
    recordModel(root, id, a.spans.map(s => ({ key: s.key, silo: 'work' as Silo, sub: 'projects', flag: 'ok' as const, margin: 1 })), { model: 'qwen', prompt: 'p' });
    const lamp = a.spans.find(s => s.text.includes('tall lamp'))!.key;
    const chair = a.spans.find(s => s.text.includes('red chair'))!.key;
    const mkTag = (name: string) => createTag({ name, description: 'a kind of thing', silo: 'work', examples: ['one example here', 'another example here'] }, root).id;
    const A = mkTag('Rex'); const B = mkTag('Vet bills');
    recordTags(root, id, [{ key: lamp, tag: A, top: [A, B], margin: 1 }, { key: chair, tag: A, top: [A, B], margin: 1 }], 'sig-1');
    const tagApp = updateGrantScope(createGrant({ vendor: 'TagApp', kinds: ['note'], shares: ['public'], days: null }, root).grant.id, { silos: ['work'], tags: [A] }, root);
    expect(await said(root, tagApp)).toContain('tall lamp');
    const tagsBefore = fs.readFileSync(path.join(root, 'tags.json'), 'utf8');
    const blob = makeBackup(root, PW, { withConnections: true }).blob;
    // The person answers the chair line with B in the review queue; the retrained tag layer then moves the lamp line to B as well.
    recordUser(root, id, chair, { tags: [B] });
    recordTags(root, id, [{ key: lamp, tag: B, top: [B, A], margin: 1 }], 'sig-2-answers');
    expect(fs.readFileSync(path.join(root, 'tags.json'), 'utf8'), 'tags.json is unchanged').toBe(tagsBefore);
    expect(await said(root, tagApp), 'withheld in the vault in use').not.toContain('tall lamp');
    const { to, strict } = restore(blob, root);
    expect(await said(to, live(to, tagApp.id)), 'not read after the restore, even once resumed').not.toContain('tall lamp');
    expect(loadGrants(to).find(x => x.id === tagApp.id)!.paused, 'and it comes back paused').toBeTruthy();
    expect(lines(strict)).toMatch(HELD_WHY);
    expect(loadState(to).state.user[lamp]?.hold, 'the lamp line is kept private until filed again').toBe(true);
    // A re-sort after the resume gives the line tag A again: it stays held, and the A app still does not read it.
    recordTags(to, id, [{ key: lamp, tag: A, top: [A, B], margin: 1 }], 'sig-resort');
    expect(await said(to, live(to, tagApp.id))).not.toContain('tall lamp');
    // "Undo my choice" on the held line drops the hold, not the rule: the backup's tag A, also re-sorted, gives the A app nothing.
    for (const sig of ['sig-resort', 'sig-again']) {
      recordUser(to, id, lamp, null);
      recordTags(to, id, [{ key: lamp, tag: A, top: [A, B], margin: 1 }], sig);
      forgetDecisions();
      expect(readable(to, live(to, tagApp.id)).has(lamp), `after Undo (${sig})`).toBe(false);
      recordUser(to, id, lamp, { release: true });
      forgetDecisions();
      expect(readable(to, live(to, tagApp.id)).has(lamp), `after Release (${sig})`).toBe(false);
    }
    // Only filing it again gives it back.
    recordUser(to, id, lamp, { tags: [A] });
    forgetDecisions();
    expect(readable(to, live(to, tagApp.id)).has(lamp)).toBe(true);
  }, 60_000);
});

describe('R9L-2: a line filed [Doctor] in the backup, refiled [Pets] since', () => {
  it('the Doctor app does not read it after the restore', async () => {
    const root = mk();
    const LINE = 'The small dog sees the clinic on Tuesdays.';
    const id = addItem({ kind: 'note', share: 'public', title: 'Plain', text: LINE }, root).id;
    const a = snapshotVault(root).analyses.find(x => x.file.id === id)!;
    const key = a.spans[0].key;
    recordModel(root, id, a.spans.map(s => ({ key: s.key, silo: 'interests' as Silo, sub: SUB_INTERESTS, flag: 'ok' as const, margin: 1 })), { model: 'qwen', prompt: 'p' });
    const Doctor = createTag({ name: 'Doctor', description: 'visits to the doctor', silo: 'health', examples: ['the doctor visit was fine', 'a check up at the clinic'] }, root).id;
    const Pets = createTag({ name: 'Pets', description: 'my pets', silo: 'interests', examples: ['the dog went for a walk', 'the cat sleeps a lot'] }, root).id;
    recordUser(root, id, key, { tags: [Doctor] });
    const doc = updateGrantScope(createGrant({ vendor: 'DoctorApp', kinds: ['note'], shares: ['public'], days: null }, root).grant.id, { silos: ['health', 'interests'], tags: [Doctor] }, root);
    expect(await said(root, doc)).toContain('small dog');
    const blob = makeBackup(root, PW, { withConnections: true }).blob;
    recordUser(root, id, key, { tags: [Pets] });
    expect(await said(root, doc), 'withheld in the vault in use').not.toContain('small dog');
    const { to, strict } = restore(blob, root);
    expect(await said(to, live(to, doc.id)), 'not read after the restore, even once resumed').not.toContain('small dog');
    expect(lines(strict)).toMatch(HELD_WHY);
    expect(lines(strict)).not.toContain('small dog');
  }, 60_000);
});
const SUB_INTERESTS = 'hobbies';

// ---------------------------------------------------------------- the property

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const COLORS = ['red', 'blue', 'green', 'tall', 'old', 'small', 'bright', 'quiet'];
const THINGS = ['lamp', 'chair', 'kettle', 'bicycle', 'garden', 'piano', 'window', 'basket'];
const PLACES = ['hall', 'porch', 'kitchen', 'attic', 'yard', 'shed', 'studio', 'corner'];
const OPEN: Silo[] = ['work', 'interests', 'learning', 'shopping'];
const SUBS_OF: Record<string, string> = { work: 'projects', interests: 'hobbies', learning: 'courses', shopping: 'wishlist' };

async function trial(seed: number) {
  const r = rng(seed);
  const pick = <T>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
  const some = <T>(xs: T[], max = 2): T[] => [...new Set(Array.from({ length: 1 + Math.floor(r() * max) }, () => pick(xs)))];
  const root = mk();
  // Notes of sample sentences, each sorted by the area sorter into an open area.
  const notes: Array<{ id: string; keys: string[] }> = [];
  let n = 0;
  for (let i = 0; i < 3; i++) {
    const text = Array.from({ length: 4 }, () => { n++; return `The ${COLORS[n % 8]} ${THINGS[(n * 3 + seed) % 8]} is in the ${PLACES[(n * 5 + i) % 8]} number ${n}.`; }).join(' ');
    const id = addItem({ kind: 'note', share: 'public', title: `Plain ${i}`, text }, root).id;
    const a = snapshotVault(root).analyses.find(x => x.file.id === id)!;
    recordModel(root, id, a.spans.map(s => { const silo = pick(OPEN); return { key: s.key, silo, sub: SUBS_OF[silo], flag: 'ok' as const, margin: 1 }; }), { model: 'qwen', prompt: 'p' });
    notes.push({ id, keys: a.spans.map(s => s.key) });
  }
  const custom = Array.from({ length: 1 + Math.floor(r() * 3) }, (_, i) => createTag({ name: `Made up ${i} ${seed}`, description: 'a kind of thing', silo: pick(OPEN), examples: ['one example here', 'another example here'] }, root).id);
  const tagIds = () => [...tagLookup(root).ids];
  const all = notes.flatMap(x => x.keys.map(k => ({ id: x.id, key: k })));
  const verdicts = (sig: string) => { for (const x of notes) recordTags(root, x.id, x.keys.filter(() => r() < 0.8).map(k => { const t = r() < 0.15 ? null : pick(tagIds()); return { key: k, tag: t, top: t ? [t] : [], margin: 1 }; }), sig); };
  const filings = (p: number) => { for (const x of all) if (r() < p) { const c = r(); recordUser(root, x.id, x.key, c < 0.5 ? { tags: some(tagIds()) } : c < 0.7 ? { silo: pick(OPEN) } : c < 0.85 ? { hold: true } : null); } };
  verdicts('sig-backup');
  filings(0.3);
  const grants = Array.from({ length: 3 }, (_, i) => updateGrantScope(createGrant({ vendor: `TagApp${i}`, kinds: ['note'], shares: ['public'], days: null }, root).grant.id, { silos: some(OPEN, 4), tags: some(tagIds(), 3) }, root));
  const area = createGrant({ vendor: 'AreaApp', kinds: ['note'], shares: ['public'], silos: OPEN, days: null }, root).grant;
  const blob = makeBackup(root, PW, { withConnections: true }).blob;
  // Since the backup, in the vault in use: retrained verdicts, new filings and holds, taken back, a tag made, a tag deleted, a tag taught.
  if (r() < 0.5) createTag({ name: `Made since ${seed}`, description: 'another kind', silo: pick(OPEN), examples: ['a third example', 'a fourth example'] }, root);
  if (r() < 0.4 && custom.length) deleteTag(pick(custom), root);
  if (r() < 0.4) teachTag(pick(tagIds()), ['a sentence taught since'], root);
  verdicts('sig-now');
  filings(0.3);
  forgetDecisions();
  const inUse = new Map(grants.map(g => [g.id, readable(root, loadGrants(root).find(x => x.id === g.id)!)]));
  areaProbe = loadGrants(root).find(x => x.id === area.id)!;
  const seenBefore = areaSeen.length;
  const { to } = restore(blob, root);
  expect(areaSeen.length, 'the tag rule ran').toBe(seenBefore + 1);
  const { before, after } = areaSeen[areaSeen.length - 1];
  for (const k of after) expect(before.has(k), `seed ${seed}: the area app reads no line it did not read before the rule`).toBe(true);
  let checked = 0;
  const check = (when: string) => {
    for (const g of grants) {
      const got = readable(to, live(to, g.id));
      for (const k of got) expect(inUse.get(g.id)!.has(k), `seed ${seed} ${when}: ${g.vendor} reads a line it cannot read in the vault in use`).toBe(true);
      checked += got.size;
    }
  };
  check('after restore and resume');
  // The stand-in sorter, as hostile as possible: any verdict, any adjudication, on every line, held or not.
  const ids = [...tagLookup(to).ids];
  const restoredKeys = analyzeVault(to).flatMap(a => a.spans.map(s => ({ id: a.file.id, key: s.key })));
  for (let round = 0; round < 3; round++) {
    const byFile = new Map<string, Array<{ key: string; tag: string | null; top: string[]; margin: number }>>();
    for (const x of restoredKeys) { const t = r() < 0.1 ? null : pick(ids); byFile.set(x.id, [...(byFile.get(x.id) ?? []), { key: x.key, tag: t, top: t ? [t] : [], margin: 1 }]); }
    recordTagsMany(to, [...byFile].map(([fileId, items]) => ({ fileId, items })), `sig-resort-${round}`);
    if (round === 2) for (const [fileId, items] of byFile) recordAdjudication(to, fileId, items.map(i => ({ key: i.key, tags: some(ids), sig: `sig-resort-${round}` })), 'stand-in');
    forgetDecisions();
    check(`after re-sort ${round}`);
  }
  // The person presses "Undo my choice" on every line held now that is not held in the vault in use; another hostile re-sort.
  const nowHeld = loadState(root).state.user;
  const u = loadState(to).state.user;
  for (const x of restoredKeys) if (u[x.key]?.hold && !nowHeld[x.key]?.hold) recordUser(to, x.id, x.key, null);
  forgetDecisions();
  check('after Undo');
  for (const x of restoredKeys) { const t = pick(ids); recordTags(to, x.id, [{ key: x.key, tag: t, top: [t], margin: 1 }], 'sig-undone'); }
  forgetDecisions();
  check('after Undo and a re-sort');
  return checked;
}

describe('the property: readable through a tag after restore, resume and any re-sort is a subset of readable in the vault in use', () => {
  it('holds for 30 random pairs of vaults', async () => {
    let lines = 0;
    for (let seed = 1; seed <= 30; seed++) lines += await trial(seed);
    // Not vacuous: tag-limited apps still read lines after the restore where the vault in use lets them.
    expect(lines).toBeGreaterThan(0);
  }, 600_000);
});
