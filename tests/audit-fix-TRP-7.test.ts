// Audit 2026-11-19, TRP-7, decision D24 (reading B): "Make a tag" never files a line the person chose to keep private, or a line
// locked in a locked area that the tag would move elsewhere, and the tag page never offers such a line to tick. The rule is
// `tagTickBlock` (src/sentinel/analyze.ts); the route that applies it (/api/tags/create and /api/tags/suggest in src/server.ts)
// is held by another fixer, so this file checks the rule and the filing it allows, the way the route files ticked lines.
// Made-up data only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { createTag } from '../src/context/tags.js';
import { analyzeVault, tagTickBlock, type SpanView } from '../src/sentinel/analyze.js';
import { viewFor } from '../src/sentinel/policy.js';
import { recordModel, recordUser, recordUserMany } from '../src/sentinel/state.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import type { Silo } from '../src/context/silo.js';

const made: string[] = [];
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-trp7-${tag}-`)); made.push(d); return d; };
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const analysisOf = (root: string, id: string) => analyzeVault(root).find(a => a.file.id === id)!;
const spanWith = (root: string, id: string, frag: string) => analysisOf(root, id).spans.find(s => s.text.includes(frag))!;
const everyday = (root: string) => createGrant({ vendor: 'Everyday app', kinds: [...KINDS], shares: ['personal'] }, root).grant;
const sortAll = (root: string, id: string, silo: Silo, sub: string) => recordModel(root, id, analysisOf(root, id).spans.map(s => ({ key: s.key, silo, sub, flag: 'ok' as const, margin: 0.5 })), { model: 'embed:test', prompt: 'embed-v1' });

/** What "Make a tag" does with the ticked lines once the rule is applied: files the lines it allows, skips the rest. */
function makeTag(root: string, name: string, area: Silo, ticked: Array<{ fileId: string; s: SpanView }>) {
  const allowed = ticked.filter(x => !tagTickBlock(x.s, area));
  const tag = createTag({ name, description: '', silo: area, examples: allowed.map(x => x.s.text) }, root);
  recordUserMany(root, allowed.map(x => ({ fileId: x.fileId, key: x.s.key, d: { silo: area, sub: tag.id } })));
  return { tag, filed: allowed.length, skipped: ticked.length - allowed.length };
}

describe('TRP-7: "Make a tag" and lines the person holds or the code locked', () => {
  it('a held line ticked into a new tag stays held and unread; the plain line ticked with it is filed and read (control)', () => {
    const root = tmp('held');
    const n = addItem({ kind: 'note', text: 'Zanzibar clause three needs a witness statement.\nWe rode the ferry to the island on Sunday.', share: 'personal' }, root);
    sortAll(root, n.id, 'work', 'role');
    recordUser(root, n.id, spanWith(root, n.id, 'Zanzibar').key, { hold: true });
    const r = makeTag(root, 'Island trips', 'interests', [{ fileId: n.id, s: spanWith(root, n.id, 'Zanzibar') }, { fileId: n.id, s: spanWith(root, n.id, 'ferry') }]);
    expect({ filed: r.filed, skipped: r.skipped }).toEqual({ filed: 1, skipped: 1 });
    expect(tagTickBlock(spanWith(root, n.id, 'Zanzibar'), 'interests')).toBe('you chose to keep it private');
    expect(spanWith(root, n.id, 'Zanzibar').user).toMatchObject({ hold: true });
    const read = viewFor(everyday(root), analysisOf(root, n.id)).delivered.map(x => x.text).join('\n');
    expect(read, 'control').toContain('ferry');
    expect(read).not.toContain('Zanzibar');
  });

  it('a sentence the code locked as Money stays locked when ticked into a tag under Interests; into a tag under Money it may be filed', () => {
    const root = tmp('money');
    const n = addItem({ kind: 'note', text: 'I sent 600 dollars to my brother by Wise.\nWe rode the ferry to the island on Sunday.', share: 'personal' }, root);
    sortAll(root, n.id, 'family', 'relatives');
    const m = spanWith(root, n.id, 'Wise');
    expect(m.silo, 'control: locked before').toBe('money');
    expect(tagTickBlock(m, 'interests')).toBe('it is locked as Money');
    expect(tagTickBlock(m, 'money'), 'a tag in the same locked area loosens nothing').toBeNull();
    const r = makeTag(root, 'Island trips', 'interests', [{ fileId: n.id, s: m }, { fileId: n.id, s: spanWith(root, n.id, 'ferry') }]);
    expect(r.skipped).toBe(1);
    expect(spanWith(root, n.id, 'Wise').silo).toBe('money');
    expect(viewFor(everyday(root), analysisOf(root, n.id)).delivered.map(x => x.text).join('\n')).not.toMatch(/Wise|600 dollars/);
  });

  it('a line in another locked area (Health) is skipped the same way', () => {
    const root = tmp('health');
    const n = addItem({ kind: 'note', text: 'My knee surgery follow-up is on Thursday.', share: 'personal' }, root);
    sortAll(root, n.id, 'health', 'care');
    expect(tagTickBlock(spanWith(root, n.id, 'knee'), 'interests')).toBe('it is locked as Health');
    expect(tagTickBlock(spanWith(root, n.id, 'knee'), 'health')).toBeNull();
  });

  it('the suggestions (no area chosen yet) skip a held line and a locked line, and offer a plain one (control)', () => {
    const root = tmp('suggest');
    const n = addItem({ kind: 'note', text: 'Zanzibar clause three needs a witness statement.\nZanzibar clause five needs a signature.\nI pay 900 dollars rent every month for the Zanzibar flat.', share: 'personal' }, root);
    sortAll(root, n.id, 'work', 'role');
    recordUser(root, n.id, spanWith(root, n.id, 'clause three').key, { hold: true });
    expect(tagTickBlock(spanWith(root, n.id, 'clause three'))).not.toBeNull();
    expect(tagTickBlock(spanWith(root, n.id, 'rent'))).not.toBeNull();
    expect(tagTickBlock(spanWith(root, n.id, 'clause five'))).toBeNull();
  });
});
