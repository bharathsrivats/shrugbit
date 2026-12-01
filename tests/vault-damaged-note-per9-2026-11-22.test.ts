// One note file that is not valid UTF-8 (2026-11-22, persona lane PER-9). A stray Latin-1 byte (0xE9), a Devanagari word cut in
// the middle of a character, or random bytes in one note made the whole listing throw, so get_context and search answered
// "Internal error" to every app and the Me page was a blank 500. Now that one note is left out of every read with no text at
// all (never decoded some other way), the owner is told in plain words, and every other note reads exactly as before.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, forgetParsed, listContext, DAMAGED_NOTE } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { ensureHome } from '../src/home.js';

const DAMAGE: Record<string, (b: Buffer) => Buffer> = {
  // "café" written by an editor set to Latin-1: the é is the single byte 0xE9.
  latin1: b => Buffer.concat([b, Buffer.from('\nMet Ana at the caf'), Buffer.from([0xe9]), Buffer.from(' near the trail.\n')]),
  // "हिंदी" cut after the first byte of its last character (a half-copied file).
  'cut-mid-character': b => Buffer.concat([b, Buffer.from('\nहिंद'), Buffer.from('ी').subarray(0, 1)]),
  // Random bytes from a disk fault or a sync conflict, with no valid UTF-8 run long enough to matter.
  garbage: b => Buffer.concat([b.subarray(0, 20), Buffer.from([0xff, 0xfe, 0x80, 0xc3, 0x28, 0xa0, 0xa1, 0xe2, 0x28, 0xa1, 0xf0, 0x28, 0x8c, 0xbc])]),
};

let root = '';
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-per9-')); });
afterEach(() => { forgetParsed(root); fs.rmSync(root, { recursive: true, force: true }); });

function vault() {
  const a = addItem({ kind: 'note', text: 'The corner bakery on Wexley Road opens at seven.', share: 'personal' }, root);
  const b = addItem({ kind: 'note', text: 'I go hiking on the Morrow trail on Sundays with my secret-keeper friend Odalys.', share: 'personal' }, root);
  const c = addItem({ kind: 'note', text: 'My favourite tea is a smoky lapsang.', share: 'personal' }, root);
  return { a, b, c, dir: ensureHome(root).context };
}
/** What every note but `skip` reads as, analysed, as plain data. */
const view = (skip: string) => {
  const files = listContext(root).filter(f => f.file !== skip);
  return JSON.stringify({ files: files.map(f => ({ file: f.file, id: f.id, body: f.body, meta: f.meta, warnings: f.warnings })), analysis: analyzeVault(root, files).map(x => ({ file: x.file.file, spans: x.spans })) });
};

describe('a note file that is not valid UTF-8 (PER-9)', () => {
  for (const [kind, damage] of Object.entries(DAMAGE)) {
    it(`${kind}: the listing still works, the note has no text and a plain warning, the others are unchanged`, () => {
      const { b, dir } = vault();
      const before = view(b.file);
      const file = path.join(dir, b.file);
      fs.writeFileSync(file, damage(fs.readFileSync(file)));
      forgetParsed(root);
      const all = listContext(root);
      expect(all.map(f => f.file).sort()).toHaveLength(3);
      const hurt = all.find(f => f.file === b.file)!;
      expect(hurt.body).toBe('');
      expect(hurt.warnings).toContain(DAMAGED_NOTE);
      // Nothing of the damaged note's own text reaches anyone, in any decoding.
      const json = JSON.stringify(all) + JSON.stringify(analyzeVault(root));
      for (const leak of ['Morrow', 'Odalys', 'caf', 'हिंद', '�', 'é']) expect(json.includes(leak), leak).toBe(false);
      expect(view(b.file)).toBe(before);
    });
  }
  it('a repaired file is read again on the next listing', () => {
    const { b, dir } = vault();
    const file = path.join(dir, b.file);
    const good = fs.readFileSync(file);
    fs.writeFileSync(file, DAMAGE.latin1(good));
    expect(listContext(root).find(f => f.file === b.file)!.body).toBe('');
    fs.writeFileSync(file, Buffer.concat([good, Buffer.from('\nFixed.\n')]));
    expect(listContext(root).find(f => f.file === b.file)!.body).toContain('Morrow');
  });
});

describe('the Me page names the damaged note in plain words (PER-9)', () => {
  it('shows the message in the simple view, not only in the advanced footer', async () => {
    const { b, dir } = vault();
    const file = path.join(dir, b.file);
    fs.writeFileSync(file, DAMAGE.latin1(fs.readFileSync(file)));
    const { renderMe } = await import('../src/ui/me.js');
    const html = renderMe(listContext(root), [], dir, 'nonce');
    expect(html).toContain('One note could not be read: its file is damaged.');
    expect(html).toContain('Wexley Road');
    for (const leak of ['Morrow', 'Odalys', '\ufffd']) expect(html.includes(leak), leak).toBe(false);
  });
});
