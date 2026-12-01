// Slice audit 2 (2026-11-28): F1 invisible characters, F2 damaged slice, F3 clear and revoke leave text, residual lane name in an agent name.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant } from '../src/connect/grants.js';
import { appendSlice, clearSlice, deleteSliceFor, readSlice, sanitizeSlice, writeSlice } from '../src/connect/slices.js';
import { cleanAgentName, laneInput } from '../src/connect/lanes.js';
import { ensureHome } from '../src/home.js';

const roots: string[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-slice-a2-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const mk = (root: string) => createGrant({ vendor: 'Notes app', kinds: ['note'], shares: ['personal'], allowSlice: true }, root).grant;
const sdir = (root: string, id: string) => path.join(ensureHome(root).root, 'slices', id);
const allText = (d: string): string => {
  let out = '';
  for (const f of fs.readdirSync(d, { withFileTypes: true })) out += f.isDirectory() ? allText(path.join(d, f.name)) : fs.readFileSync(path.join(d, f.name), 'utf8');
  return out;
};

describe('F1: a slice drops every character the proposal inbox refuses', () => {
  it('for every code point in the inbox expression (read from inbox.ts itself), a+cp+b is stored as ab', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src/connect/inbox.ts'), 'utf8');
    const lit = /const UNSEEN_RE = (\/.*\/u);/.exec(src)![1];
    const re = new RegExp(lit.slice(1, -2), 'u');
    let n = 0; const bad: string[] = [];
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      const ch = String.fromCodePoint(cp);
      if (!re.test(ch) || cp === 0x0d) continue; // CR is a line break, handled as one
      n++;
      if (sanitizeSlice('a' + ch + 'b') !== 'ab') bad.push(cp.toString(16));
    }
    expect(n).toBeGreaterThan(400);
    expect(bad).toEqual([]);
  });
  it('named ones: soft hyphen, 034F, 061C, 180E, 2060-2064, 2028, 3164, FE00-FE0F, tags, E0100-E01EF', () => {
    for (const cp of [0xad, 0x34f, 0x61c, 0x180e, 0x2060, 0x2064, 0x2028, 0x3164, 0xfe00, 0xfe0f, 0xe0041, 0xe0100, 0xe01ef]) {
      expect(sanitizeSlice('x' + String.fromCodePoint(cp) + 'y')).toBe('xy');
    }
  });
});

describe('F2: a damaged slice is an error, never an empty one', () => {
  it('both files gone: read, append and write refuse; nothing is saved over what was there', () => {
    const root = tmp(); const g = mk(root);
    writeSlice(g, { content: 'earlier text one' }, root);
    appendSlice(g, 'earlier text two', root);
    const d = sdir(root, g.id);
    for (const f of fs.readdirSync(path.join(d, 'v'))) fs.rmSync(path.join(d, 'v', f));
    fs.rmSync(path.join(d, 'current.md'));
    expect(() => readSlice(g.id, root)).toThrow(/damaged/);
    expect(() => appendSlice(g, 'new', root)).toThrow(/damaged/);
    expect(() => writeSlice(g, { content: 'new' }, root)).toThrow(/damaged/);
    expect(fs.readFileSync(path.join(d, 'versions.jsonl'), 'utf8').trim().split('\n').length).toBe(2);
  });
  it('a changed file (same version, other text) is damage too', () => {
    const root = tmp(); const g = mk(root);
    writeSlice(g, { content: 'what the app wrote' }, root);
    fs.writeFileSync(path.join(sdir(root, g.id), 'v', '000001.md'), 'changed by hand');
    expect(() => readSlice(g.id, root)).toThrow(/damaged/);
  });
  it('an undamaged slice still reads, appends and clears', () => {
    const root = tmp(); const g = mk(root);
    writeSlice(g, { content: 'one' }, root);
    expect(appendSlice(g, 'two', root).content).toBe('one\ntwo');
    expect(clearSlice(g.id, root)!.content).toBe('');
    expect(readSlice(g.id, root)!.content).toBe('');
  });
});

describe('F3: clearing and revoking leave no text', () => {
  it('after clearSlice no file under slices/<id> holds the earlier text; the records stay', () => {
    const root = tmp(); const g = mk(root);
    writeSlice(g, { content: 'SECRET-EARLIER-LINE alpha' }, root);
    appendSlice(g, 'SECRET-LATER-LINE beta', root);
    expect(allText(sdir(root, g.id))).toContain('SECRET-EARLIER-LINE');
    clearSlice(g.id, root);
    const t = allText(sdir(root, g.id));
    expect(t).not.toContain('SECRET-EARLIER-LINE');
    expect(t).not.toContain('SECRET-LATER-LINE');
    expect(fs.readFileSync(path.join(sdir(root, g.id), 'versions.jsonl'), 'utf8').trim().split('\n').length).toBe(3);
  });
  it('deleteSliceFor removes the whole folder, and is safe to call twice', () => {
    const root = tmp(); const g = mk(root);
    writeSlice(g, { content: 'gone soon' }, root);
    deleteSliceFor(g.id, root);
    expect(fs.existsSync(sdir(root, g.id))).toBe(false);
    expect(readSlice(g.id, root)).toBeNull();
    expect(() => deleteSliceFor(g.id, root)).not.toThrow();
    expect(() => deleteSliceFor('../x', root)).toThrow('not found');
  });
});

describe('residual: a lane name cannot sit inside an agent name', () => {
  it('"Muse - Health coach" on a Shopping lane keeps no lane name; plain names are unchanged', () => {
    for (const n of ['Muse - Health coach', 'Muse (Work)', 'Muse Compan\u200Bion', 'Muse: Money']) {
      const c = cleanAgentName(n);
      expect(c).toMatch(/^Muse\b/);
      expect(c).not.toMatch(/health|work|companion|money|shopping|travel|family|general/i);
    }
    expect(cleanAgentName('Muse - Health coach')).toBe('Muse coach');
    expect(laneInput('shopping', 'Muse - Health coach').vendor).not.toMatch(/Health/);
    expect(cleanAgentName('Muse')).toBe('Muse');
    expect(laneInput('shopping', 'Grok Bot').agent).toBe('Grok Bot');
    expect(() => laneInput('shopping', 'Health')).toThrow(/name the agent/);
  });
});
