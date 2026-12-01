// Referee V1 and N5 (2026-11-29, both found uncounted 2026-11-30): a restore never gives a personal-only app a note it cannot read
// today, and a note put back from the Trash under a reused name never takes over an older note's looser decision. Made-up data.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, getContext, listTrash, restoreItem, trashItem, updateItem } from '../src/context/vault.js';
import { KINDS, type Share } from '../src/context/doc.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { viewFor } from '../src/sentinel/policy.js';
import { applyRestoreTagRule, forgetDecisions, loadState, recordModel, recordUserMany, spanKey } from '../src/sentinel/state.js';
import { snapshotVault } from '../src/understand/retrieve.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';

const dirs: string[] = [];
afterEach(() => { resetRateLimits(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-p2-')); dirs.push(d); return d; };
const PW = 'made up backup words here';
const sort = (root: string) => { for (const a of snapshotVault(root).analyses) recordModel(root, a.file.id, a.spans.map(s => ({ key: s.key, silo: 'work' as const, sub: 'projects', flag: 'ok' as const, margin: 1 })), { model: 'qwen', prompt: 'p' }); };
const said = async (root: string, grant: Grant) => JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }, { root, grant, surface: 'mcp-stdio', fromKey: true }));

describe('V1: sharing levels do not nest', () => {
  const run = async (inBackup: Share, now: Share, app: Share[]) => {
    const root = mk();
    const id = addItem({ kind: 'note', share: inBackup, title: 'Plain', text: 'The tall lamp is by the green door.' }, root).id;
    sort(root);
    const g = createGrant({ vendor: 'App', kinds: ['note'], shares: app, days: null }, root).grant;
    const blob = makeBackup(root, PW, { withConnections: true }).blob;
    updateItem(id, { share: now }, root);
    const before = (await said(root, g)).includes('tall lamp');
    const to = path.join(mk(), 'r');
    const r = restoreBackup(blob as never, PW, to, { current: root, encrypt: false });
    forgetDecisions();
    const after = (await said(to, loadGrants(to).find(x => x.id === g.id)!)).includes('tall lamp');
    return { before, after, share: getContext(id, to)!.share, report: r.strict.tightened.join('\n') };
  };
  it('personal in the backup, public now: a personal-only app does not get it back, and the report says so', async () => {
    const x = await run('personal', 'public', ['personal']);
    expect(x.before).toBe(false);
    expect(x.after).toBe(false);
    expect(x.share).toBe('private');
    expect(x.report).toMatch(/1 note marked personal in the backup and public now comes back private until you choose: /);
    expect(x.report).not.toContain('tall lamp');
  }, 30_000);
  it('public in the backup, personal now: stays personal', async () => {
    const x = await run('public', 'personal', ['public']);
    expect(x).toMatchObject({ before: false, after: false, share: 'personal' });
  }, 30_000);
  it('personal both times: unchanged', async () => {
    const x = await run('personal', 'personal', ['personal']);
    expect(x).toMatchObject({ before: true, after: true, share: 'personal' });
  }, 30_000);
});

describe('N5: a note back from the Trash under a reused name', () => {
  const LINE = 'Collect the parcel for Marta at the kiosk.';
  const setup = () => {
    const root = mk();
    createGrant({ vendor: 'Shop', kinds: [...KINDS], shares: ['personal', 'public'], silos: ['shopping'], mode: 'read' }, root);
    const n = addItem({ kind: 'note', title: 'Shopping list', text: LINE, share: 'personal' }, root);
    const back = `${n.id}-2`;
    return { root, n, back, a: spanKey(n.id, LINE), b: spanKey(back, LINE) };
  };
  const cycle = (c: ReturnType<typeof setup>) => {
    trashItem(c.n.id, c.root);
    addItem({ kind: 'note', title: 'Shopping list', text: 'Bin bags.', share: 'personal' }, c.root);
    expect(restoreItem(listTrash(c.root)[0].name, c.root)).toBe(c.back);
    forgetDecisions();
  };
  const shop = (c: ReturnType<typeof setup>) => viewFor(loadGrants(c.root)[0], analyzeVault(c.root).find(x => x.file.id === c.back)!).text;
  const older = (c: ReturnType<typeof setup>) => recordUserMany(c.root, [{ fileId: c.back, key: c.b, d: { silo: 'shopping', sub: 'orders' } }]);

  it('the note\'s own stricter filing is not replaced by the older one', () => {
    const c = setup();
    recordUserMany(c.root, [{ fileId: c.n.id, key: c.a, d: { silo: 'health', sub: 'medication' } }]);
    older(c);
    cycle(c);
    expect(shop(c)).not.toContain('Marta');
    expect(loadState(c.root).state.user[c.b]).toMatchObject({ silo: 'health', hold: true });
  });
  it('a note with no decision of its own does not inherit one', () => {
    const c = setup();
    older(c);
    cycle(c);
    expect(shop(c)).not.toContain('Marta');
    expect(loadState(c.root).state.user[c.b]).toMatchObject({ hold: true });
  });
  it('an older tag verdict under the name is dropped and the line kept private', () => {
    const c = setup();
    applyRestoreTagRule(c.root, [], new Map([[c.b, ['t-old']]]));
    cycle(c);
    // The verdict goes; the restore's limit stays (stricter, 2026-11-30).
    expect(loadState(c.root).state.tag?.[c.b]).toMatchObject({ tag: null, cap: ['t-old'] });
    expect(loadState(c.root).state.user[c.b]).toMatchObject({ hold: true });
  });
  it('the same decision under both names holds nothing back', () => {
    const c = setup();
    recordUserMany(c.root, [{ fileId: c.n.id, key: c.a, d: { silo: 'shopping', sub: 'orders' } }]);
    older(c);
    cycle(c);
    expect(shop(c)).toContain('Marta');
    expect(loadState(c.root).state.user[c.b].hold).toBeUndefined();
  });
});
