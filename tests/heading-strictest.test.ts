// R4A-6, R5E-1a/b/c (third recurrence): no act but the person's own filing of that line or heading may give a connection a heading.
// R5E-3: why a note held past the work budget is held. Sample data, temp vaults, no network.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { SUBS, siloRank, type Silo } from '../src/context/silo.js';
import { createTag, deleteTag, tagLookup } from '../src/context/tags.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { analyzeFile, vaultReads, type SpanView } from '../src/sentinel/analyze.js';
import { carryDecisions, forgetDecisions, loadState, prune, recordModel, recordUser, spanKey, tightenDecisionsFrom } from '../src/sentinel/state.js';
import { spanGate } from '../src/sentinel/policy.js';
import { snapshotVault } from '../src/understand/retrieve.js';
import { addChestItem } from '../src/chest/chest.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { strictOff } from './helpers/strict-off.js';

const dirs: string[] = [];
afterEach(() => { resetRateLimits(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const mk = () => { const d = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-hs-'))); dirs.push(d); return d; };
const note = (root: string) => snapshotVault(root).analyses[0];
const said = async (root: string, grant: Grant) => JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }, { root, grant, surface: 'mcp-stdio', fromKey: true }));
const EVERYDAY: Silo[] = ['family', 'work', 'shopping', 'learning', 'interests', 'style', 'other'];
type Line = [string, Silo, string];
interface Ctx { root: string; id: string; key: (re: RegExp) => string }

function setup(lines: Line[]): Ctx {
  const root = mk();
  addItem({ kind: 'note', share: 'public', title: 'Plain', text: 'An opening line about blue plates and cups.\n\n## HEADING what Robin explained on Thursday\n\n' + lines.map(l => l[0]).join('\n\n') }, root);
  const a = note(root);
  recordModel(root, a.file.id, a.spans.map(s => {
    const m = lines.find(l => l[0] === s.text);
    const [silo, sub]: [Silo, string] = s.unit === 'heading' ? ['other', 'misc'] : m ? [m[1], m[2]] : ['work', 'projects'];
    return { key: s.key, silo, sub, flag: 'ok' as const, margin: 1 };
  }), { model: 'qwen', prompt: 'p' });
  return { root, id: a.file.id, key: re => a.spans.find(s => re.test(s.text))!.key };
}
const app = (root: string, silos?: Silo[]) => createGrant({ vendor: `App ${silos?.length ?? 'all'}`, kinds: ['note'], shares: ['public'], ...(silos ? { silos } : {}), days: null }, root).grant;
async function never(c: Ctx, g: Grant, act: () => void) {
  expect(await said(c.root, g)).not.toContain('HEADING');
  act();
  const after = await said(c.root, g);
  expect(after).toContain('roadmap');
  expect(after).not.toContain('HEADING');
}
// More than six words, with nothing that points back: a six-word line in a paragraph of its own right after a locked one now takes the lock (follow-on.ts),
// and this line is the control that an everyday line still reads while the heading never opens.
const ROADMAP: Line = ['The roadmap deck has four parts for the spring review.', 'work', 'projects'];

describe('the three probes', () => {
  it('R5E-1a: deleting the tag the person gave the lines', async () => {
    const c = setup([['Robin said the blue one works better than the green one.', 'work', 'projects'], ['Robin said to come back in four weeks.', 'work', 'projects'], ROADMAP]);
    const tag = createTag({ name: 'Clinic', description: 'visits to the clinic', silo: 'health', examples: ['visit to the clinic', 'the clinic called'] }, c.root);
    for (const re of [/blue one/, /four weeks/]) recordUser(c.root, c.id, c.key(re), { tags: [tag.id] });
    await never(c, app(c.root), () => deleteTag(tag.id, c.root));
    // And taking the answer back after that does not open it either.
    const g = app(c.root);
    await never(c, g, () => { for (const re of [/blue one/, /four weeks/]) recordUser(c.root, c.id, c.key(re), null); });
    // Filing the lines again is the person's own say.
    for (const re of [/blue one/, /four weeks/]) recordUser(c.root, c.id, c.key(re), { silo: 'work' });
    expect(await said(c.root, g)).toContain('HEADING');
  });
  it('R5E-1b: holding one of two locked lines, for an app with Health and not Identity', async () => {
    const c = setup([['I take sertraline for depression and my phone number is 415 555 0134.', 'health', 'medication'], ['I take sertraline for my depression every morning.', 'health', 'medication'], ROADMAP, ['The launch deck has six slides.', 'work', 'projects']]);
    await never(c, app(c.root, [...EVERYDAY, 'health']), () => recordUser(c.root, c.id, c.key(/every morning/), { hold: true }));
  });
  it('R5E-1c: taking back a kept and filed noise line', async () => {
    const c = setup([['Ok thanks!', 'health', 'medication'], ROADMAP]);
    recordUser(c.root, c.id, c.key(/^Ok/), { silo: 'health', sub: 'medication', release: true });
    await never(c, app(c.root), () => recordUser(c.root, c.id, c.key(/^Ok/), null));
  });
  it('a filing taken back with the sorter silent about it, and one replaced by a plain release', async () => {
    const c = setup([['The tall lamp is by the green door.', 'work', 'projects'], ROADMAP]);
    recordUser(c.root, c.id, c.key(/lamp/), { silo: 'health' });
    const g = app(c.root);
    await never(c, g, () => recordUser(c.root, c.id, c.key(/lamp/), { release: true }));
    await never(c, g, () => recordUser(c.root, c.id, c.key(/lamp/), null));
    forgetDecisions();
    await never(c, g, () => undefined);
  });
  it('the sorter moving a line between two locked areas, and a heading from one area to another', async () => {
    const c = setup([['The tall lamp is by the green door.', 'health', 'medication'], ROADMAP]);
    await never(c, app(c.root, [...EVERYDAY, 'identity']), () => recordModel(c.root, c.id, [{ key: c.key(/lamp/), silo: 'identity', sub: SUBS.identity[0], flag: 'ok', margin: 1 }], { model: 'embed:x', prompt: 'p' }));
  });
  it('R4A-6: holds on every Health line', async () => {
    const c = setup([['I take sertraline for my depression every morning.', 'health', 'medication'], ROADMAP]);
    await never(c, app(c.root), () => recordUser(c.root, c.id, c.key(/sertraline/), { hold: true }));
  });
  it('a plain section keeps its heading for an ordinary app, and a filed heading follows the person', async () => {
    const c = setup([ROADMAP, ['I take sertraline for my depression every morning.', 'health', 'medication']]);
    const g = app(c.root);
    expect(await said(c.root, g)).not.toContain('HEADING');
    recordUser(c.root, c.id, c.key(/HEADING/), { silo: 'work' });
    expect(await said(c.root, g)).toContain('HEADING');
    const d = setup([ROADMAP, ['---', 'work', 'projects']]);
    expect(await said(d.root, app(d.root))).toContain('HEADING');
  });
});

describe('the records that keep it true', () => {
  it('"taken back" survives a restart, a move to another name, a prune and a restore', () => {
    const c = setup([ROADMAP]);
    const text = ROADMAP[0];
    const key = c.key(/roadmap/);
    recordUser(c.root, c.id, key, { silo: 'health' });
    recordUser(c.root, c.id, key, null);
    forgetDecisions();
    expect(loadState(c.root).state.undone?.[key]).toContain('*');
    carryDecisions(c.root, c.id, 'other-id', [text]);
    expect(loadState(c.root).state.undone?.[spanKey('other-id', text)]).toContain('*');
    prune(c.root, new Set([key]));
    forgetDecisions();
    expect(loadState(c.root).state.undone).toEqual({ [key]: ['*'] });
    const r = setup([ROADMAP]);
    tightenDecisionsFrom(r.root, loadState(c.root).state);
    forgetDecisions();
    expect(loadState(r.root).state.undone?.[key]).toContain('*');
  });
  it('a note back under a name that has older verdicts takes the stricter of the two, and its record', () => {
    const c = setup([ROADMAP]);
    const k2 = spanKey('plain-2', ROADMAP[0]);
    recordModel(c.root, 'plain-2', [{ key: k2, silo: 'work', sub: 'projects', flag: 'ok', margin: 1 }], { model: 'qwen', prompt: 'p' });
    recordModel(c.root, c.id, [{ key: c.key(/roadmap/), silo: 'health', sub: 'medication', flag: 'ok', margin: 1 }], { model: 'qwen', prompt: 'p' });
    carryDecisions(c.root, c.id, 'plain-2', [ROADMAP[0]]);
    expect(loadState(c.root).state.model[k2].silo).toBe('health');
  });
});

describe('a restore never gives back what was closed since, through a real backup, restore and get_context', () => {
  const cell = async (inBackup: (c: Ctx, t: Record<'h' | 'w' | 'i', string>) => void, since: (c: Ctx, t: Record<'h' | 'w' | 'i', string>) => void, line: 'line read' | 'line withheld') => {
    const c = setup([['The tall lamp is by the green door.', 'work', 'projects'], ROADMAP]);
    const mkTag = (name: string, silo: Silo) => createTag({ name, description: 'a kind of thing', silo, examples: ['one example here', 'another example here'] }, c.root).id;
    const t = { h: mkTag('Clinic', 'health'), w: mkTag('Deck', 'work'), i: mkTag('Papers', 'identity') };
    const g = app(c.root);
    inBackup(c, t);
    const blob = makeBackup(c.root, 'made up backup words here', { withConnections: true }).blob as never;
    since(c, t);
    expect(await said(c.root, g)).not.toContain('HEADING');
    const to = path.join(mk(), 'r');
    restoreBackup(blob, 'made up backup words here', to, { current: c.root, encrypt: false });
    forgetDecisions();
    const g2 = loadGrants(to).find(x => x.id === g.id)!;
    const after = await said(to, g2);
    expect(after).toContain('roadmap');
    expect(after).not.toContain('HEADING');
    expect(after.includes('tall lamp')).toBe(line === 'line read');
  };
  const lamp = (c: Ctx) => c.key(/lamp/);
  it('Filed Work in the backup, taken back since', () => cell(c => recordUser(c.root, c.id, lamp(c), { silo: 'work' }), c => recordUser(c.root, c.id, lamp(c), null), 'line read'), 30_000);
  it('Tagged Work in the backup, filed Health since', () => cell((c, t) => recordUser(c.root, c.id, lamp(c), { tags: [t.w] }), c => recordUser(c.root, c.id, lamp(c), { silo: 'health' }), 'line withheld'), 30_000);
  it('Filed Work in the backup, tagged Health since', () => cell(c => recordUser(c.root, c.id, lamp(c), { silo: 'work' }), (c, t) => recordUser(c.root, c.id, lamp(c), { tags: [t.h] }), 'line withheld'), 30_000);
  it('Nothing in the backup, tagged Health since', () => cell(() => undefined, (c, t) => recordUser(c.root, c.id, lamp(c), { tags: [t.h] }), 'line withheld'), 30_000);
  it('Tagged Work in the backup, the tag deleted since', () => cell((c, t) => recordUser(c.root, c.id, lamp(c), { tags: [t.w] }), (c, t) => { deleteTag(t.w, c.root); }, 'line withheld'), 30_000);
  it('Filed Health in the backup, Identity since: neither can be ranked, so it is kept private', () => cell(c => recordUser(c.root, c.id, lamp(c), { silo: 'health' }), (c, t) => recordUser(c.root, c.id, lamp(c), { tags: [t.i] }), 'line withheld'), 30_000);
});

describe('headings with nothing sortable under them, or the same words twice', () => {
  it('an emoji-only section: the heading keeps the areas it had (B9)', () => {
    const root = mk();
    addItem({ kind: 'note', share: 'public', title: 'Plain', text: '## HEADING x\n\n💊💊💊\n\n## Other\n\nThe deck has four.' }, root);
    const a = note(root);
    const h = a.spans[0];
    const g = app(root, [...EVERYDAY, 'identity']);
    const open = () => spanGate(g, note(root).spans[0]) === null;
    const sorted = (silo: Silo) => recordModel(root, a.file.id, [{ key: h.key, silo, sub: SUBS[silo][0], flag: 'ok', margin: 1 }], { model: 'embed:x', prompt: 'p', replaceEmbed: true });
    sorted('health');
    updateItem(a.file.id, { silo: 'work', siloBy: 'user' } as never, root);
    expect(open()).toBe(false);
    sorted('identity');
    expect(note(root).spans[0].model!.silo).toBe('identity');
    expect(open()).toBe(false);
  });
  it('filing one of two same-worded headings frees neither over a Health line (B3)', () => {
    const root = mk();
    addItem({ kind: 'note', share: 'public', title: 'Plain', text: '## HEADING visit\n\nThe deck has four parts.\n\n## HEADING visit\n\nThe lamp is green.\n\nThe roadmap has two.' }, root);
    const a = note(root);
    recordModel(root, a.file.id, a.spans.map(s => { const silo: Silo = s.unit === 'heading' ? 'other' : /lamp/.test(s.text) ? 'health' : 'work'; return { key: s.key, silo, sub: silo === 'other' ? 'misc' : SUBS[silo][0], flag: 'ok' as const, margin: 1 }; }), { model: 'qwen', prompt: 'p' });
    const g = app(root);
    const open = () => note(root).spans.filter(s => s.unit === 'heading').map(s => spanGate(g, s) === null);
    expect(open()).toEqual([true, false]);
    recordUser(root, a.file.id, a.spans[0].key, { silo: 'work' });
    expect(open()).toEqual([true, false]);
  });
  it('an area beside tags counts in the area and the heading (an older restore left both)', () => {
    const c = setup([['The tall lamp is by the green door.', 'work', 'projects'], ROADMAP]);
    const w = createTag({ name: 'Deck', description: 'decks', silo: 'work', examples: ['one example here', 'another example here'] }, c.root).id;
    recordUser(c.root, c.id, c.key(/lamp/), { tags: [w], silo: 'health' });
    const g = app(c.root);
    const spans = note(c.root).spans;
    expect(spans.filter(s => /HEADING|lamp/.test(s.text)).map(s => spanGate(g, s))).toEqual(['silo', 'silo']);
  });
});

describe('property: random acts never hand a heading to a connection', () => {
  it('at least 500 checks over 8 connections', () => {
    let x = 20261129;
    const rnd = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % n; };
    const areas: Silo[] = ['work', 'family', 'health', 'identity', 'money', 'other', 'style', 'learning'];
    const extra = ['', '', '', 'Keep this between us. ', 'I take sertraline for depression. ', 'My phone number is 415 555 0134. '];
    const lists: Array<Silo[] | undefined> = [undefined, ['work', 'other'], ['family', 'work'], [...EVERYDAY, 'health'], [...EVERYDAY, 'identity'], [...EVERYDAY, 'health', 'identity'], ['health', 'other'], [...EVERYDAY, 'health', 'identity', 'money', 'beliefs']];
    let checks = 0, readable = 0, explicit = 0;
    const acted: Record<string, number> = {};
    for (let n = 0; n < 24; n++) {
      let root = mk();
      let k = 0;
      const line = () => (rnd(9) === 0 ? `Ok thanks${'!'.repeat(++k)}` : `${extra[rnd(extra.length)]}Line ${n} ${k++} has the plain tall chairs.`);
      const body = ['Opening words about chairs and lamps.'];
      for (let h = 0; h < 3; h++) { body.push(`${h ? ['##', '###'][rnd(2)] : '##'} Heading ${h} about chairs`); for (let i = 0; i < 2 + rnd(3); i++) body.push(line()); }
      addItem({ kind: 'note', share: 'public', title: 'Plain', text: body.join('\n\n') }, root);
      const a = note(root);
      const id = a.file.id;
      // Half the notes are quiet (one or two areas), so that headings are readable to begin with.
      const pool = n % 2 ? areas : (['work', 'family', 'health'] as Silo[]);
      recordModel(root, id, a.spans.map(s => { const silo = s.unit === 'heading' ? (rnd(3) ? 'other' : pool[rnd(pool.length)]) : rnd(3) ? 'work' : pool[rnd(pool.length)]; return { key: s.key, silo: silo as Silo, sub: silo === 'other' ? 'misc' : SUBS[silo as Silo][0], flag: 'ok' as const, margin: 1 }; }), { model: rnd(2) ? 'qwen' : 'embed:x', prompt: 'p' });
      const grants = lists.map(silos => app(root, silos));
      const tags: string[] = [];
      for (let t = 0; t < 2; t++) tags.push(createTag({ name: `Tag ${t}`, description: `things of kind ${t}`, silo: (['health', 'work'] as Silo[])[t], examples: ['one example here', 'another example here'] }, root).id);
      const dead = new Set<string>();
      // "The local model absent" is judged from a copy of the decisions: no act of the product deletes its verdicts.
      const spansNow = (without?: string): SpanView[] => {
        const reads = vaultReads(root);
        const model = { ...reads.state.model };
        if (without) delete model[without];
        const [f] = listContext(root);
        return analyzeFile(f, root, without ? { ...reads, state: { ...reads.state, model }, version: -Math.abs(1000 * (n + 1) + rnd(1e6)) } : reads).spans;
      };
      const read = (spans: SpanView[]) => grants.map(g => new Set(spans.filter(s => s.unit === 'heading' && spanGate(g, s) === null).map(s => s.text)));
      const sectionOf = (spans: SpanView[], key: string): Set<string> => {
        const out = new Set<string>();
        spans.forEach((h, i) => {
          if (h.unit !== 'heading') return;
          if (h.key === key) out.add(h.text);
          for (let j = i + 1; j < spans.length && !(spans[j].unit === 'heading' && (spans[j].level ?? 1) <= (h.level ?? 1)); j++) if (spans[j].key === key) out.add(h.text);
        });
        return out;
      };
      // What each connection may ever read: everything it could not read at some earlier state, unless the person said so since.
      let floor = read(spansNow());
      const check = (after: Array<Set<string>>, freed: Set<string>, act: string) => {
        after.forEach((set, i) => { readable += set.size; for (const h of ['0', '1', '2'].map(t => a.spans.find(s => s.unit === 'heading' && s.text.includes(`Heading ${t}`))!.text)) { checks++; if (set.has(h) && !freed.has(h)) expect(floor[i].has(h), `note ${n}, connection ${i}, ${act}: "${h}" became readable`).toBe(true); } });
      };
      let saved: { root: string; lines: Array<Set<string>> } | null = null;
      const lines = (spans: SpanView[]) => grants.map(g => new Set(spans.filter(s => spanGate(g, s) === null).map(s => s.text)));
      for (let step = 0; step < 30; step++) {
        if (!saved && rnd(4) === 0) { saved = { root: path.join(mk(), 'copy'), lines: lines(spansNow()) }; fs.cpSync(root, saved.root, { recursive: true }); acted.backup = (acted.backup ?? 0) + 1; continue; }
        if (saved && rnd(7) === 0) {
          // The older copy comes back (with its tags as they were), merged with the decisions in use, as a restore does.
          const was = lines(spansNow());
          const tagsNow = tagLookup(root).byId;
          tightenDecisionsFrom(saved.root, loadState(root).state, new Date(), tagsNow);
          root = saved.root;
          dead.clear();
          for (const t of tags) if (!tagLookup(root).ids.has(t)) dead.add(t);
          const spans = spansNow();
          const after = read(spans);
          check(after, new Set(), 'restore');
          lines(spans).forEach((set, i) => { for (const t of set) { checks++; expect(was[i].has(t) || saved!.lines[i].has(t), `note ${n}, connection ${i}, restore: "${t}" was read neither before nor in the backup`).toBe(true); if (i === 0) expect(was[i].has(t), `note ${n}, restore: the ordinary connection now reads "${t}"`).toBe(true); } });
          floor = floor.map((set, i) => new Set([...set].filter(h => after[i].has(h))));
          saved = null;
          acted.restore = (acted.restore ?? 0) + 1;
          continue;
        }
        const spans = spansNow();
        const s = spans[rnd(spans.length)];
        let act = ['hold', 'file', 'tag', 'delete-tag', 'undo', 'resort', 'no-model', 'release', 'strict-file', 'undo'][rnd(10)];
        let freed = new Set<string>();
        if (act === 'hold') recordUser(root, id, s.key, { hold: true });
        else if (act === 'file') { freed = sectionOf(spans, s.key); recordUser(root, id, s.key, { silo: areas[rnd(areas.length)], ...(rnd(2) ? { release: true } : {}) }); }
        else if (act === 'tag') { const live = tags.filter(t => !dead.has(t)); if (!live.length) continue; freed = sectionOf(spans, s.key); recordUser(root, id, s.key, { tags: [live[rnd(live.length)]] }); }
        else if (act === 'delete-tag') { const t = tags[rnd(2)]; if (dead.has(t) || rnd(3)) continue; dead.add(t); deleteTag(t, root); expect(tagLookup(root).ids.has(t)).toBe(false); }
        else if (act === 'undo') {
          // A hold or a release taken back, or a filing: only letting go of a plain hold is the person's own loosening.
          if (!s.user) continue;
          if (s.user.hold) freed = sectionOf(spans, s.key);
          recordUser(root, id, s.key, null);
        } else if (act === 'release') { if (s.user?.silo || s.user?.tags) freed = new Set(); else freed = sectionOf(spans, s.key); if (s.unit === 'heading' && s.user?.hold) freed = sectionOf(spans, s.key); if (s.user?.hold) freed = sectionOf(spans, s.key); recordUser(root, id, s.key, { release: true }); }
        else if (act === 'strict-file') { if (s.user?.hold || s.unit === 'heading' || s.state !== 'shareable' || s.user) continue; const silo = areas.find(q => siloRank(q) > siloRank(s.silo)); if (!silo || s.silos.some(q => siloRank(q) === 2)) continue; freed = sectionOf(spans, s.key); recordUser(root, id, s.key, { silo }); }
        else if (act === 'resort') { const silo = areas[rnd(areas.length)]; recordModel(root, id, [{ key: s.key, silo, sub: silo === 'other' ? 'misc' : SUBS[silo][0], flag: 'ok', margin: 1 }], { model: 'embed:x', prompt: 'p', replaceEmbed: true }); }
        acted[act] = (acted[act] ?? 0) + 1;
        if (act === 'no-model') { check(read(spansNow(s.key)), s.user?.silo || s.user?.tags ? sectionOf(spans, s.key) : freed, act); continue; }
        const after = read(spansNow());
        check(after, freed, act);
        if (freed.size) explicit++;
        // The floor only ever falls, except for headings the person themselves loosened.
        floor = floor.map((set, i) => new Set([...[...set].filter(h => after[i].has(h)), ...[...freed].filter(h => after[i].has(h))]));
      }
    }
    expect(checks).toBeGreaterThan(5000);
    expect(readable).toBeGreaterThan(300);
    expect(explicit).toBeGreaterThan(20);
    for (const act of ['hold', 'file', 'tag', 'delete-tag', 'undo', 'resort', 'no-model', 'release', 'restore']) expect(acted[act] ?? 0, act).toBeGreaterThan(3);
  }, 90_000);
});

describe('R5E-3: a note held past the work budget says so', () => {
  it('names the encoded text, and an item really in it is still named', () => {
    const root = mk();
    encryptVault(root, { keychain: false, passphrase: 'made up words for this test' });
    addChestItem({ label: 'Locker', kind: 'text', value: 'ZX-9981-QQ-4417' }, root);
    // Past the joining limit even after the media allowance: 130,000 two-character lines, as tests/media-join-budget uses.
    const ids = Array.from({ length: 130_000 }, (_, i) => createHash('sha256').update(`id ${i}`).digest('base64').slice(0, 2)).join('\n');
    addItem({ kind: 'note', share: 'public', title: 'Ids', text: ids, maxChars: 400_000 }, root);
    addItem({ kind: 'note', share: 'public', title: 'Other', text: 'The blue tag reads ZX-9981-QQ-4417.' }, root);
    const all = snapshotVault(root).analyses;
    const held = all.find(a => a.file.title === 'Ids')!.spans;
    expect(held.every(s => s.state === 'secret')).toBe(true);
    const others = held.filter(s => !/too much encoded text/.test(s.why)).map(s => s.why);
    expect(others.slice(0, 3), String(others.length)).toEqual([]);
    expect(all.find(a => a.file.title === 'Other')!.spans[0].why).toMatch(/^matches an item in your Iron Chest/);
  }, 60_000);
});
