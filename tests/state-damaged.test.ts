// A damaged decisions file is never saved over (2026-10-10). sentinel/state.json holds every sorting decision and the
// person's own: "keep private" holds, releases, tags. An unreadable file, or one from another version, was read as an empty
// one, "nothing is sorted yet", and the next sort saved its new decisions over it: the person's holds were gone for good,
// and the lines they had kept private were filed like any other, shared to apps allowed that area. Now nothing is saved over
// it until it is restored, so every line stays held and the person's decisions survive. Found by the red-team lens of the
// 2026-10-10 improvement pass.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { loadState, recordModel, recordUser, sentinelPaths, spanKey } from '../src/sentinel/state.js';

function vaultWithHold() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-state-damaged-'));
  const line = 'Planning to leave the job in spring.';
  const f = addItem({ kind: 'note', title: 'Plans', text: line, share: 'personal' }, root);
  const key = spanKey(f.id, line);
  recordUser(root, f.id, key, { hold: true });
  return { root, f, key, file: sentinelPaths(root).state };
}
const model = { model: 'test-model', prompt: 'p' };

describe('a damaged decisions file is never saved over', () => {
  for (const [what, damage] of [['from a later version', (t: string) => t.replace('"v":1', '"v":2')], ['unreadable', () => '{"v":1,"model":{"x"']] as const) {
    it(`${what}: the sorter's next decisions are refused, and the file and the person's hold are kept`, () => {
      const { root, f, key, file } = vaultWithHold();
      expect(loadState(root).state.user[key]?.hold).toBe(true);
      fs.writeFileSync(file, damage(fs.readFileSync(file, 'utf8')));
      const damaged = fs.readFileSync(file);
      expect(() => recordModel(root, f.id, [{ key, silo: 'work', sub: 'role', margin: 0.9, flag: 'ok' } as never], model)).toThrow(/damaged/);
      expect(() => recordUser(root, f.id, key, { silo: 'work', sub: 'role' })).toThrow(/damaged/);
      expect(Buffer.compare(fs.readFileSync(file), damaged)).toBe(0);
    });
  }
});
