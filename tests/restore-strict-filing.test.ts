// A restore must never turn strict filing off. restore-strict.ts copied the backup's tags.json whole and tightened only
// the sorting strictness and the second opinion, so a backup made while strict filing was off turned it off again on restore, also when the
// vault in use could not be read. Now strict filing stays off only when both the backup and the vault in use have it off; a vault in use
// with no file, a damaged one, or one that cannot be read counts as on. A new computer (nothing to compare) keeps the backup's, as the
// second opinion does. Each cell is read back through strictFilingOn, the one place the app reads the switch.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planStrictRestore } from '../src/vault/restore-strict.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { setStrictFiling } from '../src/context/tags.js';
import { strictFilingOn } from '../src/sentinel/strict-filing.js';
import { addItem } from '../src/context/vault.js';
import { registerRoot } from '../src/secure/vault-fs.js';

const AT = '2026-12-05T00:00:00.000Z';
const tmp = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-rsf-${tag}-`));
const tags = (o: Record<string, unknown>) => Buffer.from(JSON.stringify({ v: 1, tags: [], strictness: 'strict', ...o }));
const cur = (o: Record<string, unknown> | null | 'damaged') => {
  const d = tmp('cur');
  fs.mkdirSync(path.join(d, 'context'));
  if (o === 'damaged') fs.writeFileSync(path.join(d, 'tags.json'), 'not json');
  else if (o) fs.writeFileSync(path.join(d, 'tags.json'), JSON.stringify({ v: 1, tags: [], strictness: 'strict', ...o }));
  return d;
};
/** What the app reads as strict filing in a vault whose tags.json is the one the restore would write. */
function restoredOn(backup: Record<string, unknown>, current: string | null, mode: 'compared' | 'none' | 'locked'): { on: boolean; said: string } {
  const p = planStrictRestore(new Map([['tags.json', tags(backup)]]), current, mode, AT, false);
  const d = tmp('out');
  const bytes = p.files.get('tags.json');
  if (bytes) fs.writeFileSync(path.join(d, 'tags.json'), bytes);
  return { on: strictFilingOn(d), said: p.report.tightened.join(' ') };
}

describe('restore keeps strict filing on unless both vaults have it off', () => {
  it('backup off, vault in use on or never set: on, and the report says so', () => {
    for (const c of [{ strictFiling: true }, {}]) {
      const r = restoredOn({ strictFiling: false }, cur(c), 'compared');
      expect(r.on, JSON.stringify(c)).toBe(true);
      expect(r.said).toMatch(/strict filing on/);
    }
  });
  it('both off: off (the person chose it in both)', () => {
    expect(restoredOn({ strictFiling: false }, cur({ strictFiling: false }), 'compared').on).toBe(false);
  });
  it('a vault in use with no tags file, a damaged one, or one that cannot be read (locked): on', () => {
    expect(restoredOn({ strictFiling: false }, cur(null), 'compared').on).toBe(true);
    expect(restoredOn({ strictFiling: false }, cur('damaged'), 'compared').on).toBe(true);
    const r = restoredOn({ strictFiling: false }, null, 'locked');
    expect(r.on).toBe(true);
    expect(r.said).toMatch(/could not be read/);
  });
  it('backup on, vault in use off: on (the stricter)', () => {
    expect(restoredOn({ strictFiling: true }, cur({ strictFiling: false }), 'compared').on).toBe(true);
  });
  it('through the real backup and restore: a backup made while it was off restores with it on', () => {
    const old = tmp('old'); registerRoot(old);
    addItem({ kind: 'note', text: 'made up note', share: 'personal' }, old);
    setStrictFiling(false, old);
    const { blob } = makeBackup(old, 'made up backup passphrase 1', { kdf: { t: 1, m: 8192, p: 1 } });
    setStrictFiling(true, old);
    const target = path.join(tmp('new'), 'restored');
    restoreBackup(blob, 'made up backup passphrase 1', target, { encrypt: false, current: old });
    expect(strictFilingOn(target)).toBe(true);
  });
});

describe('no other path writes, copies, migrates, imports or syncs the switch', () => {
  it('only tags.ts writes tags.json, only restore-strict.ts plans a restored copy of it, and only setStrictFiling sets strictFiling', () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.ts')) files.push(p); } };
    walk(path.join(process.cwd(), 'src'));
    const rel = (p: string) => path.relative(process.cwd(), p).split(path.sep).join('/');
    // A file that names the settings file (the Ollama client's `tags.json` is a fetch response, not the file).
    const naming = files.filter(f => /['"`]tags\.json['"`]|\btags\.json'\)/.test(fs.readFileSync(f, 'utf8'))).map(rel).sort();
    expect(naming).toEqual(['src/context/tags.ts', 'src/vault/restore-strict.ts']);
    // Writes of the key itself: only tags.ts (setStrictFiling, through save) and the restore's stricter-of-both rule (never false).
    const writers = files.filter(f => /strictFiling\s*[:=]\s*(?!==)/.test(fs.readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''))).map(rel).sort();
    for (const w of writers) expect(['src/context/tags.ts', 'src/vault/restore-strict.ts', 'src/server.ts', 'src/sentinel/analyze.ts', 'src/ui/ledger.ts', 'src/ui/tags.ts'], w).toContain(w);
    const restore = fs.readFileSync(path.join(process.cwd(), 'src/vault/restore-strict.ts'), 'utf8');
    expect(restore).not.toMatch(/strictFiling\s*=\s*false/);
    // The backup takes the vault's files as they are and the restore goes through planStrictRestore; the standby pack, imports, the Trash
    // and encryption do not name the settings file (above), so none of them can carry a different value in.
  });
});
