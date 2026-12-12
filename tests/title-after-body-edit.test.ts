// Steady-state Amendment 1: after the person edits a note's body in a text editor, the frontmatter `title:` keeps the old
// first line. Proof that an app never reads a line the person removed from the body through that title: the title is shown only when
// every word of it is a whole word of what the app reads now (sentinel/policy.ts shownTitle); otherwise the title is built from the lines
// the app reads. Sample data, a temporary vault.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, getContext } from '../src/context/vault.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

describe('a body-only edit: the old first line, still the frontmatter title, is not delivered', () => {
  it('the removed line leaves no word in get_context or search; the line kept is read', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-title-edit-')); dirs.push(root);
    const n = addItem({ kind: 'note', text: 'Qtitlemark visits the clinic on Tuesday.\nBuy bread and milk on Monday.', share: 'personal' }, root);
    const g = createGrant({ vendor: 'Reader', kinds: ['note'], shares: ['personal'], silos: ['work'], days: null }, root).grant;
    const file = path.join(root, 'context', n.file);
    const fileAll = () => { for (const a of analyzeVault(root)) for (const s of a.spans) recordUser(root, a.file.id, s.key, { silo: 'work', sub: 'projects' }); };
    const call = async (name: string, args: Record<string, unknown> = {}) => { resetRateLimits(); return JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio', fromKey: true })); };
    fileAll();
    expect(await call('get_context')).toContain('Qtitlemark');
    // The person removes the first line in a text editor; the frontmatter is left as it was.
    const raw = fs.readFileSync(file, 'utf8');
    const end = raw.indexOf('\n---', 3);
    fs.writeFileSync(file, `${raw.slice(0, end + 4)}\nBuy bread and milk on Monday.\n`);
    fileAll();
    expect(getContext(n.id, root)!.title, 'the frontmatter title is unchanged by a body edit').toBe('Qtitlemark visits the clinic on Tuesday.');
    const ctx = await call('get_context');
    expect(ctx).toContain('Buy bread and milk');
    for (const w of ['Qtitlemark', 'clinic', 'Tuesday']) expect(ctx).not.toContain(w);
    const found = await call('search', { query: 'bread clinic Qtitlemark' });
    for (const w of ['Qtitlemark', 'clinic', 'Tuesday']) expect(found).not.toContain(w);
  }, 30_000);
});
