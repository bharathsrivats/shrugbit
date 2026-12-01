/**
 * R6F-1 (2026-11-29): a line given a tag made since the backup waits after a restore (the tag is not in the restored vault), but the
 * report said it "keeps the stricter area you filed it under". The line was held all along; only the sentence was wrong.
 */
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { createTag } from '../src/context/tags.js';
import type { Silo } from '../src/context/silo.js';
import { forgetDecisions, recordModel, recordUser } from '../src/sentinel/state.js';
import { snapshotVault } from '../src/understand/retrieve.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';

const WORDS = 'made up backup words here';
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-p2wa-tag-')); dirs.push(d); return d; };
const tag = (root: string, name: string, silo: Silo) => createTag({ name, description: 'a kind of thing', silo, examples: ['one example here', 'another example here'] }, root).id;

function run(inBackup: (root: string, id: string, key: string) => void, since: (root: string, id: string, key: string) => void) {
  const root = mk();
  addItem({ kind: 'note', share: 'public', title: 'Plain', text: 'The tall lamp is by the green door.' }, root);
  const a = snapshotVault(root).analyses[0];
  const key = a.spans.find(s => /lamp/.test(s.text))!.key;
  recordModel(root, a.file.id, a.spans.map(s => ({ key: s.key, silo: 'work' as Silo, sub: 'projects', flag: 'ok' as const, margin: 1 })), { model: 'qwen', prompt: 'p' });
  inBackup(root, a.file.id, key);
  const { blob } = makeBackup(root, WORDS, { kdf: { t: 1, m: 8192, p: 1 } });
  since(root, a.file.id, key);
  const to = path.join(mk(), 'r');
  const r = restoreBackup(blob, WORDS, to, { current: root, encrypt: false });
  forgetDecisions();
  return { span: snapshotVault(to).analyses[0].spans.find(s => /lamp/.test(s.text))!, said: r.strict.tightened.join(' ') };
}
const WAITS = /1 line you gave a tag made since the backup waits for you to file it again/;
const FILED = /keeps the stricter area you filed it under/;

describe('R6F-1: the restore report says what happened to a line', () => {
  it('a tag made since the backup: the line waits, and that is what the report says', () => {
    const { span, said } = run(() => undefined, (root, id, key) => recordUser(root, id, key, { tags: [tag(root, 'Clinic', 'health')] }));
    expect(span.state).toBe('pending');
    expect(said).toMatch(WAITS);
    expect(said).not.toMatch(FILED);
  });

  it('filed Work in the backup, then given a stricter tag made since: the same', () => {
    const { span, said } = run((root, id, key) => recordUser(root, id, key, { silo: 'work', sub: 'projects' }), (root, id, key) => recordUser(root, id, key, { tags: [tag(root, 'Clinic', 'health')] }));
    expect(span.state).toBe('pending');
    expect(said).toMatch(WAITS);
    expect(said).not.toMatch(FILED);
  });

  it('a tag that is in the backup too, or an area: filed, and the report says so as before', () => {
    let t = '';
    const one = run(root => { t = tag(root, 'Clinic', 'health'); }, (root, id, key) => recordUser(root, id, key, { tags: [t] }));
    const two = run(() => undefined, (root, id, key) => recordUser(root, id, key, { silo: 'health', sub: 'medication' }));
    for (const x of [one, two]) { expect(x.said).toMatch(FILED); expect(x.said).not.toMatch(WAITS); expect(x.span.state).not.toBe('pending'); }
  });
});
