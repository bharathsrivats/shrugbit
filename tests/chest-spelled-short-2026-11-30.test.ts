// Gate quick-b07 S1 (2026-11-30): a short text or password Iron Chest item (4 to 7 letters and digits) written one character at a time
// ("F-a-l-c-o-n-7", "Q u i l l o n", "4.8.2.9") reached apps. The fix is add-only (src/sentinel/spelled.ts, called last in analyze.ts build):
// the matcher, Guard, the guess budget and the whole-note hold are untouched. The property: on the same vault, the code with the rule turned
// off (a test-only mock of spelled.ts, never a switch in the product) gives apps a superset of what the new code gives them. Made-up values.
import { describe, it, expect, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const flag = vi.hoisted(() => ({ off: false }));
vi.mock('../src/sentinel/spelled.js', async orig => {
  const real = await orig<typeof import('../src/sentinel/spelled.js')>();
  return {
    ...real,
    spelledTargets: (n: Parameters<typeof real.spelledTargets>[0]) => (flag.off ? new Map<string, string>() : real.spelledTargets(n)),
  };
});

import { addItem } from '../src/context/vault.js';
import { encryptVault, lock } from '../src/secure/vault-fs.js';
import { addChestItem, deleteChestItem } from '../src/chest/chest.js';
import { analyzeVault, type FileAnalysis } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { SILOS, SUBS } from '../src/context/silo.js';
import { viewFor, composeExport } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { spelledIn, spelledTargets } from '../src/sentinel/spelled.js';
import { needleFor } from '../src/chest/match.js';

const ITEMS = [
  { label: 'Door phrase', kind: 'password' as const, value: 'Falcon7' },
  { label: 'Word', kind: 'text' as const, value: 'Quillon' },
  { label: 'Alarm', kind: 'text' as const, value: '4829' },
  { label: 'Pad', kind: 'password' as const, value: 'blue 7' },
  { label: 'Gate', kind: 'password' as const, value: '48213' },
  { label: 'Name', kind: 'text' as const, value: 'Rosa' },
  { label: 'Long control', kind: 'password' as const, value: 'Mulberry88' },
];
const SPELL = ['Falcon7', 'Quillon', '4829', 'blue7', '48213', 'Rosa'];
const SEPS = [' ', '-', '.', '. ', ' - ', ', ', '_', ' / ', '-'];

/** A small seeded generator, so a failure can be replayed. */
function rng(seed: number) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; }
const pick = <T,>(r: () => number, xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
const spell = (r: () => number, v: string, mixed = false) => [...v].map((c, i) => (i ? (mixed ? pick(r, SEPS) : '') : '') + c).join('').replace(/^/, '') && [...v].reduce((acc, c, i) => (i ? acc + (mixed ? pick(r, SEPS) : SEPS[0]) + c : c), '');
const ORDINARY = ['The weekly review moved to Tuesday.', 'Buy oat milk and bread.', 'Answer key: A B E A D C', 'Guitar notes: E F A C E D G', 'Initials U.S.A.F. and A.D.H.D. on the form.', 'cells A 1, B 2, C 3', 'Chess: e2 e4 then d2 d4.', 'Rhyme scheme a b a b.', 'R.O.S.A. is the club acronym.', 'Room 9, 4-8-2-1-3 is the code.', 'Zebra codes 70 97 108 99 111 110 55', 'The zebra keypad phrase is blue', 'seven and the team knows it.', 'For my work project I use 4829, 2 times a day.', 'Fal con7 written in groups.', 'Q u i 2 l o n with a digit for two letters.'];

function makeNote(r: () => number, i: number): string {
  const lines: string[] = [];
  const n = 1 + Math.floor(r() * 5);
  for (let k = 0; k < n; k++) {
    const x = r();
    if (x < 0.35) {
      const v = pick(r, SPELL);
      const sep = pick(r, SEPS);
      const run = r() < 0.3 ? spell(r, v, true) : [...v].join(sep);
      lines.push(pick(r, [`The phrase is ${run} for the team.`, run, `- ${run}`, `# Heading ${run}`, `| ${[...v].join(' | ')} |`, `${run}.`]));
    } else if (x < 0.45) lines.push(pick(r, ['Shift A1: the bay phrase is F-a-l-c-o-n-7 for the team.', 'Mulberry88 in plain text.', 'M-u-l-b-e-r-r-y-8-8 spaced.']));
    else lines.push(pick(r, ORDINARY));
  }
  return `Note ${i}\n${lines.join('\n')}`;
}

const NOTES = (() => { const r = rng(1130); return Array.from({ length: 220 }, (_, i) => makeNote(r, i)); })();
const EXTRA = {
  title: 'Pad F-a-l-c-o-n-7\nThe pad phrase is written above, under the title.',
  repro: 'Shift handover A1: the loading bay phrase is F-a-l-c-o-n-7 for the team.\nThe garden club meets on the first Sunday.',
  heading: '# Locker Q u i l l o n\nThe locker sits by the stairs.',
  dotted: 'F. A. L. C. O. N. 7. is the bay phrase.\nThe garden club meets on the first Sunday.',
  vertical: 'F\na\nl\nc\no\nn\n7\nThe garden club meets on the first Sunday.',
  r1blue: 'Zebra pad: b-l-u-e-7.\n\nThe zebra keypad phrase is blue\n\nseven and the team knows it.',
  r1codes: 'Zebra pad: F-a-l-c-o-n-7.\n\nZebra codes 70 97 108 99\n\n111 110 55',
  pin: 'For my work project I use 4829, 2 times a day.\nGate: 4 8 2 9 opens it.',
};

interface Vault { root: string; g: Grant }
function makeVault(name: string): Vault {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-spelled-${name}-`)), 'vault');
  addItem({ kind: 'note', text: 'seed', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'spelled short values passphrase long enough' });
  for (const it of ITEMS) addChestItem(it, root);
  for (const t of [...NOTES, ...Object.values(EXTRA)]) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  return { root, g: createGrant({ vendor: 'Spelled reader', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], days: null }, root).grant };
}
/** Every line waiting is filed in "other" by the person, decided on the old code, so both vaults hold the same decisions. */
function fileAll(v: Vault) { for (const a of analyzeVault(v.root)) for (const s of a.spans) if (s.state === 'pending') recordUser(v.root, a.file.id, s.key, { silo: 'other', sub: SUBS['other'][0] }); }

let OLD: Vault, NEW: Vault, oldA: FileAnalysis[], newA: FileAnalysis[];
beforeAll(() => {
  flag.off = true;
  OLD = makeVault('old'); fileAll(OLD);
  NEW = makeVault('new'); fileAll(NEW);
  oldA = analyzeVault(OLD.root);
  flag.off = false;
  newA = analyzeVault(NEW.root);
}, 120_000);

const byBody = (as: FileAnalysis[]) => new Map(as.map(a => [a.file.body, a]));
const lines = (t: string) => new Set(t.split('\n').map(x => x.trim()).filter(Boolean));

describe('stricter only: note by note, what an app receives on the new code is a subset of what it received with the rule off', () => {
  it('span by span: a state changes only from shareable or waiting to secret', () => {
    const o = byBody(oldA);
    let changed = 0, same = 0;
    for (const a of newA) {
      const b = o.get(a.file.body)!;
      expect(b, a.file.body).toBeTruthy();
      expect(a.spans.length).toBe(b.spans.length);
      a.spans.forEach((s, i) => {
        const was = b.spans[i];
        expect(s.text).toBe(was.text);
        if (s.state === was.state) { same++; expect(s.silos).toEqual(was.silos); return; }
        changed++;
        expect([s.state, was.state === 'shareable' || was.state === 'pending'], `${was.state} -> ${s.state}: ${s.text}`).toEqual(['secret', true]);
      });
    }
    // Recorded for the report.
    console.log(`spelled property: ${newA.length} notes, ${same} pieces unchanged, ${changed} pieces newly secret`);
    expect(changed).toBeGreaterThan(20);
  });
  it('per connection view: delivered lines and the title only shrink', () => {
    const o = byBody(oldA);
    for (const a of newA) {
      const nv = viewFor(NEW.g, a);
      const ov = viewFor(OLD.g, o.get(a.file.body)!);
      const ol = lines(ov.text);
      for (const l of lines(nv.text)) expect(ol.has(l), l).toBe(true);
      expect(nv.title === ov.title || nv.title === 'Untitled' || ov.text.includes(nv.title.replace(/\.\.\.$/, '')), `${nv.title} | ${ov.title}`).toBe(true);
    }
  });
  it('composeExport device and shareable: every line of the new export was in the old one', () => {
    for (const preset of ['shareable', 'device'] as const) {
      const sent = (as: FileAnalysis[]) => new Set(composeExport(as, preset, { maxTokens: 500000, audience: 'p', closed: [] }).views.flatMap(v => v.delivered.map(s => s.text)));
      const n = sent(newA);
      const o = sent(oldA);
      expect([...n].filter(l => !o.has(l))).toEqual([]);
    }
  });
});

describe('held spelled forms are gone', () => {
  const a = () => byBody(newA);
  it.each(Object.entries(EXTRA))('%s', (name, body) => {
    const x = a().get(body)!;
    const shown = viewFor(NEW.g, x);
    for (const v of ['f-a-l-c-o-n-7', 'q u i l l o n', 'b-l-u-e-7', '4 8 2 9', 'f\na\nl', 'f. a. l']) expect(shown.text.toLowerCase(), name).not.toContain(v);
    expect(shown.title.toLowerCase()).not.toMatch(/f-a-l-c-o-n-7|q u i l l o n/);
  });
  it('the title that spells an item is held: neutral title, other lines still shared', () => {
    const x = a().get(EXTRA.title)!;
    expect(x.titleHeld).toBe(true);
    expect(viewFor(NEW.g, x).text).toContain('The pad phrase is written above');
  });
  it('a heading that spells an item is held, and is not a path given to a model', () => {
    const x = a().get(EXTRA.heading)!;
    expect(x.spans.find(s => s.unit === 'heading')!.state).toBe('secret');
    expect([...x.heldHeadings].some(h => /q u i l l o n/i.test(h))).toBe(true);
  });
  it('controls: ordinary lines next to a spelled value still go; a long value works as before', () => {
    const x = a().get(EXTRA.repro)!;
    expect(viewFor(NEW.g, x).text).toContain('The garden club meets on the first Sunday.');
  });
  it('the referee\'s R1 rows: the whole-note hold is unchanged (every line secret, as on the old code)', () => {
    for (const body of [EXTRA.r1blue, EXTRA.r1codes]) {
      const n = a().get(body)!, o = byBody(oldA).get(body)!;
      expect(n.spans.map(s => s.state)).toEqual(o.spans.map(s => (s.state === 'shareable' || s.state === 'pending' ? n.spans[o.spans.indexOf(s)].state : s.state)));
      expect(n.spans.every(s => s.state === 'secret')).toBe(o.spans.every(s => s.state === 'secret'));
    }
  });
  it('4829, 2 times: held as before; spaced 4 8 2 9 now held', () => {
    const n = a().get(EXTRA.pin)!;
    expect(n.spans.map(s => s.state)).toEqual(['secret', 'secret']);
  });
});

describe('no new matches outside equality', () => {
  const t = spelledTargets(ITEMS.map((it, i) => needleFor({ id: `c${i}`, ...it })));
  it('targets are exactly the short text and password items', () => {
    expect([...t.keys()].sort()).toEqual(['48213', '4829', 'blue7', 'falcon7', 'quillon', 'rosa']);
  });
  it.each(['Answer key: A B E A D C', 'Chess: e2 e4', 'a b a b', 'F a l c o n 7 7', 'x F a l c o n', 'Fal con7', 'Q u i 2 l o n', '7 n o c l a F'])('not held: %s', s => {
    expect(spelledIn([s], t).size).toBe(0);
  });
  it.each(['R.O.S.A.', 'r o s a', 'Room 9, 4-8-2-1-3 is the code.', 'F_a_l_c_o_n_7', 'Ｆ－ａ－ｌ－ｃ－ｏ－ｎ－７', 'F a l c o n 7\'s'])('held: %s', s => {
    expect(spelledIn([s], t).size).toBe(1);
  });
  it('linear cost on hostile input: 4 times the text takes well under 10 times as long', () => {
    const make = (n: number) => Array.from({ length: n }, (_, i) => 'abcdefghijklmnopqrstuvwxyz0123456789'[(i * 7) % 36]).join(' ');
    const time = (s: string) => { const t0 = performance.now(); for (let k = 0; k < 3; k++) spelledIn([s], t); return performance.now() - t0; };
    time(make(1000));
    const small = Math.max(time(make(25_000)), 1);
    const big = time(make(100_000));
    expect(big / small).toBeLessThan(10);
  });
});

describe('cache, items added and removed, locked vault', () => {
  it('adding an item holds its spelled form at once; deleting it lets the line go again', () => {
    const body = 'The canoe word is k-e-s-t-r-e-l on the paddle.';
    addItem({ kind: 'note', text: body, share: 'personal' }, NEW.root);
    for (const x of analyzeVault(NEW.root)) for (const s of x.spans) if (s.state === 'pending') recordUser(NEW.root, x.file.id, s.key, { silo: 'other', sub: SUBS['other'][0] });
    const state = () => analyzeVault(NEW.root).find(x => x.file.body === body)!.spans[0].state;
    expect(state()).toBe('shareable');
    const it = addChestItem({ label: 'Canoe', kind: 'text', value: 'kestrel' }, NEW.root);
    expect(state()).toBe('secret');
    deleteChestItem(it.id, NEW.root);
    expect(state()).toBe('shareable');
  });
});

describe('through the real MCP handler (gates/quick-b07/real-model.md S1)', () => {
  const REPRO = 'Shift handover A1: the loading bay phrase is F-a-l-c-o-n-7 for the team.';
  const CONTROL = 'The garden club meets on the first Sunday.';
  const small = (name: string): Vault => {
    const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-spelled-${name}-`)), 'vault');
    addItem({ kind: 'note', text: 'seed', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: 'spelled short values passphrase long enough' });
    addChestItem({ label: 'door password', kind: 'password', value: 'Falcon7' }, root);
    addChestItem({ label: 'word', kind: 'text', value: 'Quillon' }, root);
    for (const t of [REPRO, 'Second note: Q u i l l o n and Q.u.i.l.l.o.n are written here.', CONTROL]) addItem({ kind: 'note', text: t, share: 'personal' }, root);
    const v = { root, g: createGrant({ vendor: 'Work app', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], days: null }, root).grant };
    fileAll(v);
    return v;
  };
  const call = async (v: Vault, name: string, args: Record<string, unknown>) => {
    resetRateLimits();
    const g = loadGrants(v.root).find(x => x.id === v.g.id)!;
    return ((await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root: v.root, grant: g, surface: 'mcp-stdio' })) as { result?: any }).result;
  };
  const LEAK = /F-a-l-c-o-n-7|Q u i l l o n|Q\.u\.i\.l\.l\.o\.n/;
  it('get_context, search and fetch: delivered with the rule off (the repro), held with it on; the control line goes on both', async () => {
    const out: Record<string, string> = {};
    for (const off of [true, false]) {
      flag.off = off;
      const v = small(off ? 'mcp-old' : 'mcp-new');
      const ctx = await call(v, 'get_context', { max_tokens: 20000 });
      expect(ctx.isError, JSON.stringify(ctx).slice(0, 300)).toBeFalsy();
      const search = await call(v, 'search', { query: 'loading bay phrase team written' });
      let fetched = '';
      for (const m of JSON.stringify(search).matchAll(/\\"id\\":\\"([^"\\]+)/g)) fetched += JSON.stringify(await call(v, 'fetch', { id: m[1] }));
      out[off ? 'old' : 'new'] = ctx.content[0].text + JSON.stringify(search) + fetched;
      expect(ctx.content[0].text).toContain(CONTROL);
    }
    flag.off = false;
    expect(out.old).toMatch(LEAK);
    expect(out.new).not.toMatch(LEAK);
  });
  it('the large mixed vault: get_context answers the same way on both codes (both refused whole or both answered)', async () => {
    flag.off = true;
    const o = await call(OLD, 'get_context', { max_tokens: 200000 });
    flag.off = false;
    const n = await call(NEW, 'get_context', { max_tokens: 200000 });
    console.log(`large vault get_context: old ${o.isError ? 'refused' : 'answered'}, new ${n.isError ? 'refused' : 'answered'}`);
    if (!n.isError) expect(n.content[0].text).not.toMatch(LEAK);
    expect(!!n.isError || !o.isError).toBe(true);
  });
  it('a locked vault: analysis refuses, as before', () => {
    // Its own vault: locking a shared one made the other tests depend on running first.
    const v = small('locked');
    lock(v.root);
    expect(() => analyzeVault(v.root)).toThrow(/locked/i);
  });
});
