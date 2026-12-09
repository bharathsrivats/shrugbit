// guard: every writer of a person's per-line answer goes through the one shared rule (src/sentinel/one-answer.ts
// recordAnswers), which refuses one answer that would also file a copy of the same sentence that may be private. A new route, tool or
// rule that calls recordUser or recordUserMany directly with anything but a stricter answer ("keep private" or no answer) fails here.
// Simulated notes, temporary vaults; no model, no network.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as tagsMod from '../src/context/tags.js';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { loadState } from '../src/sentinel/state.js';
import { OneAnswerRefused, oneAnswerCoversAll, recordAnswers, refusedAnswers, stricterOnly } from '../src/sentinel/one-answer.js';

process.env.CI = '1';
const SRC = path.join(__dirname, '..', 'src');
/** The two files allowed to call the low-level writers: their own module, and the shared rule. */
const OWNERS = new Set([path.join('sentinel', 'state.ts'), path.join('sentinel', 'one-answer.ts')]);

function tsFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) tsFiles(p, out); else if (/\.(ts|mts|tsx)$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}
/** The full text of each call of recordUser( or recordUserMany( in a source, to its closing parenthesis. */
function calls(src: string): string[] {
  const out: string[] = [];
  const re = /\brecordUser(?:Many)?\s*\(/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    let depth = 0, i = m.index + m[0].length - 1;
    for (; i < src.length; i++) { if (src[i] === '(') depth++; else if (src[i] === ')' && --depth === 0) break; }
    out.push(src.slice(m.index, i + 1));
  }
  return out;
}
/** A direct call is allowed only for a stricter answer: no answer (null) or "keep private", with nothing that files or releases. */
const stricterCall = (c: string): boolean => /(\bd:\s*null\b|,\s*null\s*[,)]|\bhold:\s*true\b)/.test(c) && !/\b(silo|sub|tags|area|release|bulk|rule)\s*:/.test(c);
/** Direct writes to the stored answers outside state.ts. */
const directWrite = (src: string): boolean => /\.user\[[^\]]+\]\s*=(?!=)/.test(src) || /\buser:\s*\{\s*\.\.\.\s*\w+\.user\b/.test(src);

function bypasses(): string[] {
  const bad: string[] = [];
  for (const f of tsFiles(SRC)) {
    const rel = path.relative(SRC, f);
    if (OWNERS.has(rel)) continue;
    const src = fs.readFileSync(f, 'utf8');
    for (const c of calls(src)) if (!stricterCall(c)) bad.push(`${rel}: ${c.replace(/\s+/g, ' ').slice(0, 160)}`);
    if (directWrite(src)) bad.push(`${rel}: writes the stored answers directly`);
  }
  return bad;
}

describe('guard: no writer of a per-line answer bypasses the shared rule', () => {
  it('the scanner itself catches a planted bypass, and passes a stricter one', () => {
    expect(calls(`x; recordUser(root, id, key, { silo: 'work', sub: 'projects' }); y;`).filter(c => !stricterCall(c))).toHaveLength(1);
    expect(calls(`recordUserMany(root, take.map(l => ({ ...l, d: { tags: [t] } })));`).filter(c => !stricterCall(c))).toHaveLength(1);
    expect(calls(`recordUserMany(root, items as never);`).filter(c => !stricterCall(c))).toHaveLength(1);
    expect(calls(`recordUser(root, f, k, { ...before, hold: true, release: true });`).filter(c => !stricterCall(c))).toHaveLength(1);
    expect(calls(`recordUserMany(root, lines.map(l => ({ ...l, d: { hold: true } })));`).filter(c => !stricterCall(c))).toHaveLength(0);
    expect(calls(`recordUser(root, fileId, key, null, now, c => !!c);`).filter(c => !stricterCall(c))).toHaveLength(0);
    expect(directWrite(`state.user[key] = { silo: 'work' };`)).toBe(true);
    expect(directWrite(`if (state.user[key] === x) {}`)).toBe(false);
  });

  it('every direct call in src/ is stricter only; everything else goes through recordAnswers', () => {
    expect(bypasses()).toEqual([]);
    // And the shared writer is in use where answers are filed (a rename that drops it everywhere would leave nothing to guard).
    const users = tsFiles(SRC).filter(f => /\brecordAnswers\(/.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(SRC, f)).sort();
    expect(users).toEqual(expect.arrayContaining(['server.ts', path.join('connect', 'caretaker.ts'), path.join('connect', 'helper-rule.ts')]));
  });
});

describe('the shared rule', () => {
  const roots: string[] = [];
  afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
  const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fixdup-guard-')); roots.push(r); (tagsMod as unknown as { setStrictFiling?: (on: boolean, root: string) => void }).setStrictFiling?.(false, r); return r; };
  const S = 'It came back positive.';

  it('refuses one answer for a sentence that also sits after a locked line; files nothing; keep private and no answer pass', () => {
    const root = vault();
    const id = addItem({ kind: 'note', text: `The demo for the client went well.\n${S}\n\nMy pregnancy test this morning.\n${S}`, share: 'personal' }, root).id;
    const a = analyzeVault(root).find(x => x.file.id === id)!;
    const key = a.spans.find(s => s.text === S)!.key;
    expect(oneAnswerCoversAll(a, key, new Map())).toBe(false);
    expect(() => recordAnswers(root, [{ fileId: id, key, d: { silo: 'work', sub: 'projects' } }], { refuse: 'all' })).toThrow(OneAnswerRefused);
    expect(loadState(root).state.user[key]).toBeUndefined();
    const skip = recordAnswers(root, [{ fileId: id, key, d: { tags: ['work'] } }], { refuse: 'skip' });
    expect(skip.filed).toHaveLength(0);
    expect(skip.refused).toHaveLength(1);
    expect(loadState(root).state.user[key]).toBeUndefined();
    expect(stricterOnly({ hold: true, silo: 'work' })).toBe(true);
    expect(stricterOnly(null)).toBe(true);
    expect(stricterOnly({})).toBe(false);
    expect(stricterOnly({ release: true })).toBe(false);
    recordAnswers(root, [{ fileId: id, key, d: { hold: true } }], { refuse: 'all' });
    expect(loadState(root).state.user[key]?.hold).toBe(true);
    recordAnswers(root, [{ fileId: id, key, d: null }], { refuse: 'all' });
    expect(loadState(root).state.user[key]).toBeUndefined();
  });

  it('allows the answer when the sentence occurs once, or twice in a note with no lock; refuses a note or line it cannot read', () => {
    const root = vault();
    const once = addItem({ kind: 'note', text: `The demo for the client went well.\n${S}`, share: 'personal' }, root).id;
    const twice = addItem({ kind: 'note', text: `Shipped the billing migration.\nIt went fine.\n\nThe sprint review was on Thursday.\nIt went fine.`, share: 'personal' }, root).id;
    const all = analyzeVault(root);
    const k1 = all.find(x => x.file.id === once)!.spans.find(s => s.text === S)!.key;
    const k2 = all.find(x => x.file.id === twice)!.spans.find(s => s.text === 'It went fine.')!.key;
    expect(refusedAnswers(root, [{ fileId: once, key: k1, d: { silo: 'work' } }, { fileId: twice, key: k2, d: { silo: 'work' } }, { fileId: 'no-such-note', key: k1, d: { silo: 'work' } }, { fileId: once, key: 'not-a-line', d: { silo: 'work' } }])).toEqual(new Set([2, 3]));
  });
});
