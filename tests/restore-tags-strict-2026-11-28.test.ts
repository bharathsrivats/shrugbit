// S-1 (2026-11-28): a restore wrote the backup's tags.json as it was, so a backup saying "relaxed" with the second opinion off
// replaced a "strict" setting with the second opinion on, and the restore report said nothing. Now: the stricter of both, said in
// plain words. Graded by what the app reads back from the restored vault (getStrictness, the stored second-opinion flag).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planStrictRestore } from '../src/vault/restore-strict.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { getStrictness, setStrictness } from '../src/context/tags.js';
import { addItem } from '../src/context/vault.js';
import { forgetRoot, registerRoot } from '../src/secure/vault-fs.js';

const AT = '2026-11-28T00:00:00.000Z';
const tmp = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-tagsr-${tag}-`));
const tags = (o: Record<string, unknown>) => Buffer.from(JSON.stringify({ v: 1, tags: [], ...o }));
const cur = (o: Record<string, unknown> | null) => {
  const d = tmp('cur');
  fs.mkdirSync(path.join(d, 'context'));
  if (o) fs.writeFileSync(path.join(d, 'tags.json'), JSON.stringify({ v: 1, tags: [], ...o }));
  return d;
};
const plan = (backup: Record<string, unknown>, current: string | null, mode: 'compared' | 'none' | 'locked') => {
  const p = planStrictRestore(new Map([['tags.json', tags(backup)]]), current, mode, AT, false);
  return { t: JSON.parse(p.files.get('tags.json')!.toString('utf8')), rep: p.report };
};

describe('restore keeps the stricter sorting setting (S-1)', () => {
  it('backup relaxed with the second opinion off, vault now strict with it on: strict, on, and said', () => {
    const { t, rep } = plan({ strictness: 'relaxed', secondOpinion: false }, cur({ strictness: 'strict' }), 'compared');
    expect(t.strictness).toBe('strict');
    expect(t.secondOpinion).toBeUndefined();
    expect(rep.tightened.join(' ')).toMatch(/Tags: strictness strict .*second opinion on/);
  });

  it.each([
    ['relaxed', 'balanced', 'balanced'], ['balanced', 'strict', 'strict'], ['relaxed', 'strict', 'strict'],
    ['strict', 'relaxed', 'strict'], ['balanced', 'relaxed', 'balanced'], ['relaxed', 'relaxed', 'relaxed'],
  ])('backup %s, now %s: %s', (b, c, want) => {
    expect(plan({ strictness: b }, cur({ strictness: c }), 'compared').t.strictness).toBe(want);
  });

  it('the second opinion stays off only when both have it off', () => {
    expect(plan({ strictness: 'strict', secondOpinion: false }, cur({ strictness: 'strict', secondOpinion: false }), 'compared').t.secondOpinion).toBe(false);
    expect(plan({ strictness: 'strict', secondOpinion: false }, cur({ strictness: 'strict' }), 'compared').t.secondOpinion).toBeUndefined();
  });

  it('a vault now with no tags file, a damaged one, or one that cannot be read counts as strict with the second opinion on', () => {
    for (const c of [cur(null), (() => { const d = cur(null); fs.writeFileSync(path.join(d, 'tags.json'), 'not json'); return d; })()]) {
      const { t } = plan({ strictness: 'relaxed', secondOpinion: false }, c, 'compared');
      expect(t.strictness).toBe('strict'); expect(t.secondOpinion).toBeUndefined();
    }
    const { t, rep } = plan({ strictness: 'relaxed', secondOpinion: false }, null, 'locked');
    expect(t.strictness).toBe('strict'); expect(t.secondOpinion).toBeUndefined();
    expect(rep.tightened.join(' ')).toMatch(/could not be read/);
  });

  it('tag ids retired in either vault stay retired', () => {
    expect(plan({ strictness: 'strict', retired: ['a'] }, cur({ strictness: 'strict', retired: ['b'] }), 'compared').t.retired.sort()).toEqual(['a', 'b']);
  });

  it('a new computer (nothing to compare) keeps the backup as it was', () => {
    const p = planStrictRestore(new Map([['tags.json', tags({ strictness: 'relaxed', secondOpinion: false })]]), null, 'none', AT, false);
    expect(JSON.parse(p.files.get('tags.json')!.toString('utf8')).strictness).toBe('relaxed');
  });

  it('through the real backup and restore: the restored vault reads strict', () => {
    const old = tmp('old'); registerRoot(old);
    addItem({ kind: 'note', text: 'made up note', share: 'personal' }, old);
    setStrictness('relaxed', old);
    const { blob } = makeBackup(old, 'made up backup passphrase 1', { kdf: { t: 1, m: 8192, p: 1 } });
    setStrictness('strict', old);
    const target = path.join(tmp('new'), 'restored');
    const r = restoreBackup(blob, 'made up backup passphrase 1', target, { encrypt: false, current: old });
    expect(getStrictness(target)).toBe('strict');
    expect(r.strict.tightened.join(' ')).toMatch(/Tags:/);
    forgetRoot(old); forgetRoot(target);
  });
});
