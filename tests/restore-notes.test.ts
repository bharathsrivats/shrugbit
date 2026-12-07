// A restore never gives a connection a note that was closed since the backup: made private,
// filed whole under a stricter area, put in the Trash, back under another name, gone. Real backup, restore and get_context; sample data.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, getContext, listContext, listTrash, restoreItem, trashItem, trashedNotes, updateItem } from '../src/context/vault.js';
import { parseDoc, serializeDoc, type Share } from '../src/context/doc.js';
import type { Silo } from '../src/context/silo.js';
import { createTag } from '../src/context/tags.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { forgetDecisions, loadState, recordModel, recordUser, sentinelPaths } from '../src/sentinel/state.js';
import { viewFor } from '../src/sentinel/policy.js';
import { snapshotVault } from '../src/understand/retrieve.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { planStrictRestore } from '../src/vault/restore-strict.js';
import { encryptVault, readText, writeText } from '../src/secure/vault-fs.js';
import { strictOff } from './helpers/strict-off.js';

const dirs: string[] = [];
afterEach(() => { resetRateLimits(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const mk = () => { const d = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-rn-'))); dirs.push(d); return d; };
const PW = 'made up backup words here';
const BODY = 'An opening line about blue plates.\n\n## HEADING what Robin said\n\nThe tall lamp is by the green door.\n\nThe roadmap deck has four parts.';
const sort = (root: string) => { for (const a of snapshotVault(root).analyses) recordModel(root, a.file.id, a.spans.map(s => ({ key: s.key, silo: (s.unit === 'heading' ? 'other' : 'work') as Silo, sub: s.unit === 'heading' ? 'misc' : 'projects', flag: 'ok' as const, margin: 1 })), { model: 'qwen', prompt: 'p' }); };
const make = (encrypted = false) => {
  const root = mk();
  if (encrypted) encryptVault(root, { keychain: false, passphrase: 'made up words for this test' });
  addItem({ kind: 'note', share: 'public', title: 'Other', text: 'The kettle is on the shelf.' }, root);
  const id = addItem({ kind: 'note', share: 'public', title: 'Plain', text: BODY }, root).id;
  sort(root);
  return { root, id, g: createGrant({ vendor: 'App', kinds: ['note'], shares: ['public'], days: null }, root).grant, key: (re: RegExp, of = id) => snapshotVault(root).analyses.find(a => a.file.id === of)!.spans.find(s => re.test(s.text))!.key };
};
type C = ReturnType<typeof make>;
const said = async (root: string, grant: Grant) => JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }, { root, grant, surface: 'mcp-stdio', fromKey: true }));
const backup = (root: string) => makeBackup(root, PW, { withConnections: true }).blob;
const restore = (blob: Uint8Array, current: string | null, encrypt = false) => {
  const to = path.join(mk(), 'r');
  const r = restoreBackup(blob as never, PW, to, { current, encrypt, ...(encrypt ? { passphrase: 'other made up words here' } : {}) });
  forgetDecisions();
  return { to, strict: r.strict };
};
/** The line is withheld in use, and is withheld after the restore; the other note is still read. Returns the report. */
async function closed(c: C, act: () => void, report: RegExp | null, encrypt = false) {
  const blob = backup(c.root);
  expect(await said(c.root, c.g)).toContain('tall lamp');
  act();
  expect(await said(c.root, c.g)).not.toContain('tall lamp');
  const { to, strict } = restore(blob, c.root, encrypt);
  const g2 = loadGrants(to).find(x => x.id === c.g.id)!;
  expect(g2.paused, 'the connection is live').toBeFalsy();
  const after = await said(to, g2);
  expect(after).toContain('kettle');
  expect(after).not.toContain('tall lamp');
  expect(after).not.toContain('HEADING');
  if (report) expect(strict.tightened.join('\n')).toMatch(report);
  for (const w of ['tall lamp', 'HEADING', 'roadmap', BODY]) expect(strict.tightened.join('\n')).not.toContain(w);
  return { to, strict };
}
const edit = (root: string, id: string, f: (body: string) => string) => {
  const p = path.join(root, 'context', getContext(id, root)!.file);
  const d = parseDoc(readText(p));
  writeText(p, serializeDoc(d.meta, f(d.body)));
};

describe('a note closed since the backup stays closed', () => {
  it('The whole note filed Health since', async () => {
    const c = make();
    const { to } = await closed(c, () => updateItem(c.id, { silo: 'health', siloBy: 'user' }, c.root), /1 note keeps the area you gave the whole note since the backup: [-0-9a-z]*plain[-0-9a-z]*\.?/);
    expect(getContext(c.id, to)).toMatchObject({ silo: 'health', siloBy: 'user', share: 'public' });
  }, 30_000);
  it('The note made private since', async () => {
    const c = make();
    await closed(c, () => updateItem(c.id, { share: 'private' }, c.root), /1 note keeps the stricter sharing level set since the backup: [-0-9a-z]*plain[-0-9a-z]*\.?/);
  }, 30_000);
  it('N1 and N1b in an encrypted vault, restored encrypted', async () => {
    const c = make(true);
    await closed(c, () => updateItem(c.id, { share: 'private' }, c.root), /stricter sharing level/, true);
    const d = make(true);
    await closed(d, () => updateItem(d.id, { silo: 'health', siloBy: 'user' }, d.root), /area you gave/, true);
  }, 60_000);
  it('personal since, for an app that reads public only', async () => {
    const c = make();
    await closed(c, () => updateItem(c.id, { share: 'personal' }, c.root), /stricter sharing level/);
  }, 30_000);
  it('a level taken out of the file since counts as private', async () => {
    const c = make();
    await closed(c, () => { const p = path.join(c.root, 'context', getContext(c.id, c.root)!.file); writeText(p, readText(p).replace(/\n\s*share: public/, '')); }, /stricter sharing level/);
  }, 30_000);
  it('edited since and made private; edited since with the changed line held', async () => {
    const c = make();
    await closed(c, () => { edit(c.root, c.id, b => `${b}\n\nA new line about chairs.`); updateItem(c.id, { share: 'private' }, c.root); }, /stricter sharing level/);
    const d = make();
    await closed(d, () => { edit(d.root, d.id, b => b.replace('The tall lamp is by the green door.', 'A lamp, tall, is by the green door.')); recordUser(d.root, d.id, d.key(/A lamp, tall/), { hold: true }); }, /1 note edited since, with a line you held or filed since, comes back private/);
  }, 60_000);
  it('in the Trash since: back in the Trash, private if it was private', async () => {
    const c = make();
    const { to } = await closed(c, () => { updateItem(c.id, { share: 'private' }, c.root); trashItem(c.id, c.root); }, /1 note in the Trash now comes back in the Trash: [-0-9a-z]*plain[-0-9a-z]*\.?/);
    expect(getContext(c.id, to)).toBeNull();
    expect(listTrash(to).length).toBe(1);
    expect(trashedNotes(to).notes[0]).toMatchObject({ share: 'private', id: c.id });
    expect(restoreItem(listTrash(to)[0].name, to)).toBe(c.id);
  }, 30_000);
  it('gone from the folder since: private', async () => {
    const c = make();
    await closed(c, () => fs.rmSync(path.join(c.root, 'context', getContext(c.id, c.root)!.file)), /1 note not in the Shrugbit you use now comes back private until you choose: [-0-9a-z]*plain[-0-9a-z]*\.?/);
  }, 30_000);
  it('Back from the Trash under another name and filed Health there', async () => {
    for (const other of ['Something else about cups.', 'Nothing here but spoons.']) {
      const c = make();
      const { to } = await closed(c, () => {
        trashItem(c.id, c.root);
        addItem({ kind: 'note', share: 'public', title: 'Plain', text: other }, c.root);
        const id2 = restoreItem(listTrash(c.root)[0].name, c.root)!;
        recordUser(c.root, id2, c.key(/lamp/, id2), { silo: 'health' });
        if (other.startsWith('Nothing')) edit(c.root, id2, b => `${b}\n\nOne more line.`); // the words no longer match: the log says where it went
      }, /1 note now under another name comes back private under the old one: [-0-9a-z]*plain[-0-9a-z]*\.?/);
      expect(getContext(c.id, to)!.share).toBe('private');
    }
  }, 60_000);
  it('a whole-note area taken back since, or another of the same strictness: private', async () => {
    const c = make();
    updateItem(c.id, { silo: 'work', siloBy: 'user' }, c.root);
    const blob = backup(c.root);
    updateItem(c.id, { silo: null }, c.root);
    const r = restore(blob, c.root);
    expect(getContext(c.id, r.to)!.share).toBe('private');
    expect(r.strict.tightened.join()).toMatch(/taken back since, comes back private until you choose: [-0-9a-z]*plain[-0-9a-z]*\.?/);
    const d = make();
    updateItem(d.id, { silo: 'health', siloBy: 'user' }, d.root);
    const b2 = backup(d.root);
    updateItem(d.id, { silo: 'money', siloBy: 'user' }, d.root);
    expect(getContext(d.id, restore(b2, d.root).to)!.share).toBe('private');
  }, 30_000);
});

describe('what is not closed is not touched', () => {
  it('an unchanged vault restores byte for byte, with nothing said; a stricter backup stays; a fresh computer is as backed up', () => {
    const c = make();
    const raw = fs.readFileSync(path.join(c.root, 'context', getContext(c.id, c.root)!.file), 'utf8');
    const r = restore(backup(c.root), c.root);
    expect(fs.readFileSync(path.join(r.to, 'context', getContext(c.id, r.to)!.file), 'utf8')).toBe(raw);
    expect(r.strict.tightened.join()).not.toMatch(/note/);
    expect(getContext(c.id, restore(backup(c.root), null).to)!.share).toBe('public');
    updateItem(c.id, { share: 'private' }, c.root);
    const blob = backup(c.root);
    updateItem(c.id, { share: 'public' }, c.root);
    expect(getContext(c.id, restore(blob, c.root).to)!.share).toBe('private');
  }, 30_000);
  it('a vault in use that never held a note keeps the backup\'s levels, and says so; one with any trace of notes follows the rule', () => {
    const c = make();
    updateItem(c.id, { silo: 'health', siloBy: 'user' }, c.root);
    const raw = fs.readFileSync(path.join(c.root, 'context', getContext(c.id, c.root)!.file), 'utf8');
    const blob = backup(c.root);
    const fresh = (encrypted = false) => { const d = mk(); fs.mkdirSync(path.join(d, 'context')); if (encrypted) encryptVault(d, { keychain: false, passphrase: 'made up words for this test' }); return d; };
    for (const d of [fresh(), fresh(true)]) {
      const r = restore(blob, d);
      expect(fs.readFileSync(path.join(r.to, 'context', getContext(c.id, r.to)!.file), 'utf8')).toBe(raw);
      expect(listContext(r.to).map(f => f.share)).toEqual(['public', 'public']);
      expect(r.strict.mayLoosen.join('\n')).toMatch(/has never held a note, so the notes come back with the sharing levels and areas they had in the backup/);
      expect(r.strict.tightened.join()).not.toMatch(/private until you choose/);
    }
    const traces: Array<(d: string) => void> = [
      d => { addItem({ kind: 'note', share: 'public', title: 'Else', text: 'A spoon.' }, d); },
      d => { trashItem(addItem({ kind: 'note', share: 'public', title: 'Else', text: 'A spoon.' }, d).id, d); },
      d => { const f = addItem({ kind: 'note', share: 'public', title: 'Else', text: 'A spoon.' }, d); recordUser(d, f.id, snapshotVault(d).analyses[0].spans[0].key, { hold: true }); fs.rmSync(path.join(d, 'context', f.file)); },
      d => fs.writeFileSync(path.join(d, 'context', 'odd.md'), Buffer.from([0xff, 0xfe, 0x41])),
      d => { fs.mkdirSync(path.join(d, 'sentinel'), { recursive: true }); fs.writeFileSync(path.join(d, 'sentinel', 'decisions.jsonl'), ''); },
    ];
    traces.forEach((t, i) => {
      const d = fresh();
      t(d);
      const r = restore(blob, d);
      expect(listContext(r.to).map(f => f.share), `trace ${i}`).toEqual(['private', 'private']);
      expect(r.strict.mayLoosen.join(), `trace ${i}`).not.toMatch(/never held a note/);
      expect(r.strict.tightened.join(), `trace ${i}`).toMatch(/private until you choose/);
    });
  }, 60_000);
  it('a vault in use that cannot be read: said', () => {
    const files = new Map([['context/plain.md', Buffer.from('---\nshrugbit:\n  share: public\n---\n\nThe lamp.\n')]]);
    const p = planStrictRestore(files, mk(), 'locked', '2026-11-29T00:00:00.000Z', false);
    expect(p.report.mayLoosen.join()).toMatch(/^Notes: the sharing levels/);
  });
});

describe('N2 and N7', () => {
  it('A tag made since never gives its id to a new tag of the same name', async () => {
    const c = make();
    const blob = backup(c.root);
    const t = createTag({ name: 'Clinic', description: 'visits', silo: 'health', examples: ['a clinic visit'] }, c.root);
    recordUser(c.root, c.id, c.key(/lamp/), { tags: [t.id] });
    const { to } = restore(blob, c.root);
    const t2 = createTag({ name: 'Clinic', description: 'visits', silo: 'work', examples: ['a clinic visit'] }, to);
    expect(t2.id).not.toBe(t.id);
    const after = await said(to, loadGrants(to).find(x => x.id === c.g.id)!);
    expect(after).toContain('roadmap');
    expect(after).not.toContain('tall lamp');
    expect(after).not.toContain('HEADING');
  }, 30_000);
  it('A record in another shape opens, and reads as taken back', async () => {
    for (const bad of [true, 'x', 7, null, [3], ['nonsense/x']]) {
      const c = make();
      const f = sentinelPaths(c.root).state;
      const j = JSON.parse(readText(f)) as Record<string, unknown>;
      const key = c.key(/lamp/);
      writeText(f, JSON.stringify({ ...j, undone: { [key]: bad } }));
      forgetDecisions();
      expect(loadState(c.root).state.undone).toEqual({ [key]: ['*'] });
      const t = await said(c.root, c.g);
      expect(t).toContain('roadmap');
      expect(t).not.toContain('HEADING');
    }
  }, 30_000);
});

describe('property: random acts on notes, then a restore', () => {
  it('no connection reads a line it did not read before the restore, or in the backup where the stricter area is the backup\'s', () => {
    let x = 20261130;
    const rnd = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % n; };
    const E: Silo[] = ['family', 'work', 'shopping', 'learning', 'interests', 'style', 'other'];
    const lists: Array<[Silo[] | undefined, Share[]]> = [[undefined, ['public']], [undefined, ['public', 'personal']], [[...E, 'health'], ['public', 'personal']], [['work', 'family'], ['public']], [[...E, 'health', 'identity', 'money', 'beliefs'], ['public', 'personal']], [['health', 'other'], ['public']]];
    let checks = 0, readAfter = 0, closedNow = 0;
    const acted: Record<string, number> = {};
    for (let n = 0; n < 24; n++) {
      const root = mk();
      const shares: Share[] = ['public', 'public', 'personal', 'private'];
      const areas: Array<Silo | null> = ['work', 'family', 'health', 'money', null];
      for (let i = 0; i < 5; i++) {
        const f = addItem({ kind: 'note', share: shares[rnd(4)], title: `Note ${i}`, text: `Opening ${n} ${i} about chairs.\n\n## Heading ${n} ${i}\n\nLine ${n} ${i} a about lamps.\n\nLine ${n} ${i} b about plates.` }, root);
        if (rnd(3) === 0) updateItem(f.id, { silo: areas[rnd(4)], siloBy: 'user' }, root);
      }
      sort(root);
      const gs = lists.map(([silos, sh], i) => createGrant({ vendor: `App ${i}`, kinds: ['note'], shares: sh, ...(silos ? { silos } : {}), days: null }, root).grant);
      const read = (r: string) => { const a = snapshotVault(r).analyses; return gs.map(g => new Set(a.flatMap(f => viewFor(g, f).delivered.map(s => s.text)))); };
      const then = read(root);
      const blob = backup(root);
      for (let k = 0; k < 4; k++) {
        const all = listContext(root);
        if (!all.length) break;
        const f = all[rnd(all.length)];
        const act = ['share', 'area', 'clear', 'trash', 'rename', 'edit', 'remove'][rnd(7)];
        if (act === 'share') updateItem(f.id, { share: shares[rnd(4)] }, root);
        else if (act === 'area') updateItem(f.id, { silo: areas[rnd(4)], siloBy: 'user' }, root);
        else if (act === 'clear') updateItem(f.id, { silo: null }, root);
        else if (act === 'trash') trashItem(f.id, root);
        else if (act === 'rename') {
          trashItem(f.id, root);
          addItem({ kind: 'note', share: 'public', title: f.title, text: `Filler ${n} ${k} in its place.` }, root);
          const nm = listTrash(root).find(t => t.name.endsWith(`Z-${f.file}`))!;
          restoreItem(nm.name, root);
        } else if (act === 'edit') edit(root, f.id, b => `${b}\n\nAdded ${n} ${k}.`);
        else fs.rmSync(path.join(root, 'context', f.file));
        acted[act] = (acted[act] ?? 0) + 1;
      }
      sort(root);
      const before = read(root);
      const { to } = restore(blob, root);
      const after = read(to);
      const stricterInBackup = new Map<string, boolean>();
      for (const f of listContext(to)) { const c = getContext(f.id, root); for (const l of f.body.split('\n').filter(Boolean)) stricterInBackup.set(l, !!c && f.siloBy === 'user' && f.silo !== c.silo); }
      after.forEach((set, i) => {
        closedNow += [...then[i]].filter(t => !before[i].has(t)).length;
        for (const t of set) {
          checks++; readAfter++;
          expect(before[i].has(t) || (then[i].has(t) && stricterInBackup.get(t) === true && lists[i][0] !== undefined), `vault ${n}, connection ${i}: "${t}" became readable`).toBe(true);
        }
        checks += then[i].size;
      });
      for (const g of [0, 1]) for (const t of after[g]) expect(before[g].has(t), `vault ${n}, ordinary ${g}: "${t}"`).toBe(true);
    }
    expect(readAfter).toBeGreaterThan(200);
    expect(closedNow).toBeGreaterThan(100);
    for (const a of ['share', 'area', 'clear', 'trash', 'rename', 'edit', 'remove']) expect(acted[a] ?? 0, a).toBeGreaterThan(3);
    expect(checks).toBeGreaterThan(500);
  }, 120_000);
});
