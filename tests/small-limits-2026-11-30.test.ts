// Small limits closed before launch (2026-11-30): pages that counted a stopped app, a suggestion shown as damaged for one viewing, the
// wording of a suggestion. Made-up data.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listTrash, restoreItem, trashItem } from '../src/context/vault.js';
import { applyRestoreTagRule, forgetDecisions, loadState, spanKey } from '../src/sentinel/state.js';

const read = (f: string) => fs.readFileSync(path.join(import.meta.dirname, '..', f), 'utf8');

describe('an app stopped on this computer is not counted as active', () => {
  it.each([
    ['src/server.ts', /grantActive\(g\) && !stoppedHere\(g\)\)\.map\(g => \(\{ id: g\.id, vendor: g\.vendor, mode/], // a note's page
    ['src/server.ts', /grantActive\(g\) && !stoppedHere\(g\)\)\.map\(g => \{\s+const reads/], // the per-app totals
    ['src/server.ts', /grantActive\(g\) && !stoppedHere\(g\) && !g\.scope\.tags/], // the area card's numbers
    ['src/ui/share.ts', /grantActive\(g\) && !stoppedHere\(g\) && !g\.scope\.tags/], // the area card
    ['src/tour.ts', /activeConnections: loadGrants\(root\)\.filter\(g => grantActive\(g\) && !stoppedHere\(g\)\)/],
  ] as const)('%s %s', (f, shape) => expect(read(f)).toMatch(shape));
});

describe('suggestions', () => {
  it('the files are listed before the lists of apps are read (COV-1)', () => {
    const s = read('src/connect/inbox.ts');
    const body = s.slice(s.indexOf('export function listProposals'));
    const at = (x: string) => { const i = body.indexOf(x); expect(i).toBeGreaterThan(0); return i; };
    expect(at('listNames(p.inbox)')).toBeLessThan(at('loadGrants(root)'));
    expect(at('loadGrants(root)')).toBeLessThan(at('liveGrantIds(root)'));
  });
  it('the page does not call a whole suggestion only damaged', () => expect(read('src/ui/me.ts')).toContain('or came from an app that is not in your list'));
});

describe('a restore\'s tag limit under a reused name', () => {
  it.each([[['x']], [[]]])('stays on the line of a note put back there: %j', cap => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-small-'));
    try {
      const LINE = 'Collect the parcel for Marta at the kiosk.';
      const n = addItem({ kind: 'note', title: 'Shopping list', text: LINE, share: 'personal' }, root).id;
      const back = `${n}-2`;
      applyRestoreTagRule(root, [], new Map([[spanKey(back, LINE), cap]]));
      trashItem(n, root);
      fs.writeFileSync(path.join(root, 'context', `${n}.md`), '# Shopping list\n\nBin bags.\n');
      forgetDecisions();
      expect(restoreItem(listTrash(root)[0].name, root)).toBe(back);
      expect(loadState(root).state.tag?.[spanKey(back, LINE)]?.cap).toEqual(cap);
      expect(loadState(root).state.user[spanKey(back, LINE)]?.hold).toBe(true);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
