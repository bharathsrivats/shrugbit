// PER-4 (2026-11-21, the persona lane): `shrugbit export --preset shareable` carried a line from an area the person closed in
// their own words, while every app was refused it. The export composer checked sharing level, state and the locked areas, never
// the closed list. One test per path that lets text leave in bulk, each on the same vault, each graded on the text that leaves:
// the two closed lines (one filed in the closed area, one filed elsewhere that shows it) never appear, and an ordinary line does,
// so an empty export cannot pass for a held one.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { addItem } from '../src/context/vault.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS, SUBS, type Silo } from '../src/context/silo.js';
import { closeAreas, closedAreas } from '../src/context/closed.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { composeExport, exportSpanGate } from '../src/sentinel/policy.js';
import { heldBackNow, type Delivery } from '../src/connect/recall.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { buildPack } from '../src/standby/pack.js';
import { createUiServer } from '../src/server.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

/** The persona's line, filed by the person in the area they then close. */
const FILED = 'I am studying for a bookkeeping certificate at Westbrook college.';
/** Filed elsewhere, but it shows the closed area in its own words (the app path holds it by closedHit). */
const SHOWN = "I'm learning Portuguese verbs on the train to work.";
/** The same two cases in a public note, for the public preset. */
const PUB_FILED = 'My course on tax law starts in May at the evening school.';
const PUB_SHOWN = 'I am learning to read sheet music from a library book.';
const CLOSED_NEEDLES = ['bookkeeping certificate', 'Portuguese verbs', 'tax law starts', 'sheet music'];
const OK = 'The corner bakery on Wexley Road opens at seven.';
const PUB_OK = 'The public library on Dunmore Street opens at nine.';

function vault(close = true): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-export-closed-'));
  made.push(dir);
  const root = path.join(dir, 'vault');
  const filing: Array<[string, Silo, 'personal' | 'public']> = [
    [FILED, 'learning', 'personal'], [SHOWN, 'interests', 'personal'], [OK, 'other', 'personal'],
    [PUB_FILED, 'learning', 'public'], [PUB_SHOWN, 'interests', 'public'], [PUB_OK, 'other', 'public'],
  ];
  for (const [text, , share] of filing) addItem({ kind: 'note', text, share }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) {
    const hit = filing.find(([t]) => t === s.text);
    if (hit) recordUser(root, a.file.id, s.key, { silo: hit[1], sub: SUBS[hit[1]][0] });
  }
  if (close) closeAreas(['learning'], 'Keep what I am learning to myself.', root);
  return root;
}
const closedIn = (text: string) => CLOSED_NEEDLES.filter(n => text.includes(n));

describe('PER-4: a closed area never leaves in a download', () => {
  let root = '';
  beforeAll(() => { root = vault(); });

  it('the vault is what the persona had: every line sorted and shareable, Learning closed', () => {
    const states = analyzeVault(root).flatMap(a => a.spans).filter(s => s.unit !== 'heading').map(s => s.state);
    expect(states.length).toBe(6);
    expect(new Set(states)).toEqual(new Set(['shareable']));
    expect(closedAreas(root)).toEqual(['learning']);
  });

  for (const preset of ['shareable', 'device', 'public'] as const) {
    it(`composeExport ${preset}: neither closed line, the ordinary line still there`, () => {
      const { markdown } = composeExport(analyzeVault(root), preset, { maxTokens: 50_000, audience: 'a test', closed: closedAreas(root) });
      expect(closedIn(markdown)).toEqual([]);
      expect(markdown).toContain(preset === 'public' ? PUB_OK : OK);
    });
  }

  it('the accounting says why: each closed line is withheld as an area, nothing else moved', () => {
    const c = composeExport(analyzeVault(root), 'shareable', { maxTokens: 50_000, audience: 'a test', closed: closedAreas(root) });
    const why = c.views.flatMap(v => v.withheld).filter(w => CLOSED_NEEDLES.some(n => w.span.text.includes(n)) && w.span.unit !== 'heading');
    // The shareable preset carries public notes too, so all four closed lines were eligible and each is held for its area.
    expect(why.map(w => w.reason)).toEqual(['silo', 'silo', 'silo', 'silo']);
  });

  it('the persona\'s path: `shrugbit export --preset shareable` on the command line', async () => {
    const out = await new Promise<string>((res, rej) => execFile(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), 'export', '--preset', 'shareable'], {
      cwd: REPO, env: { PATH: process.env.PATH, HOME: path.dirname(root), TMPDIR: path.dirname(root), SHRUGBIT_HOME: root, SHRUGBIT_OLLAMA_URL: 'http://127.0.0.1:9', NODE_NO_WARNINGS: '1' }, maxBuffer: 10_000_000, timeout: 60_000,
    }, (e, o, err) => (e ? rej(new Error(`${e.message}\n${err}`)) : res(String(o)))));
    expect(closedIn(out)).toEqual([]);
    expect(out).toContain(OK);
  }, 90_000);

  describe('the pages: the preview (the Copy button copies its text) and the download', () => {
    let server: http.Server; let base = '';
    beforeAll(async () => {
      const port = await new Promise<number>(res => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = (t.address() as net.AddressInfo).port; t.close(() => res(p)); }); });
      base = `http://127.0.0.1:${port}`;
      server = createUiServer({ port, mcpPort: port + 1, root });
      await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    });
    afterAll(() => { server?.close(); });

    for (const preset of ['shareable', 'device', 'public'] as const) {
      it(`POST /api/export/preview ${preset}`, async () => {
        const r = await fetch(`${base}/api/export/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ preset, budget: 50_000, audience: 'a test' }) });
        expect(r.status).toBe(200);
        const md = (await r.json() as { markdown: string }).markdown;
        expect(closedIn(md)).toEqual([]);
        expect(md).toContain(preset === 'public' ? PUB_OK : OK);
      });
      it(`GET /export.md ${preset}`, async () => {
        const r = await fetch(`${base}/export.md?preset=${preset}&budget=50000`, { headers: { 'Sec-Fetch-Site': 'same-origin' } });
        expect(r.status).toBe(200);
        const md = await r.text();
        expect(closedIn(md)).toEqual([]);
        expect(md).toContain(preset === 'public' ? PUB_OK : OK);
      });
    }
  });

  it('the recall page judges a past download by the same gate: a closed line counts as held back now', () => {
    const closed = closedAreas(root);
    for (const preset of ['device', 'shareable'] as const) {
      const d = { grantId: null, tool: 'export', action: `export ${preset}` } as unknown as Delivery;
      for (const a of analyzeVault(root)) for (const s of a.spans) {
        if (s.unit === 'heading' || a.file.share !== 'personal') continue;
        expect(heldBackNow(d, a, s, new Map(), closed), `${preset}: ${s.text}`).toBe(s.text !== OK);
      }
    }
  });

  it('an app (get_context, search, fetch) and the standby copy, already on the app gate, still carry neither closed line', async () => {
    const G = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS] }, root).grant;
    const g = loadGrants(root).find(x => x.id === G.id)! as Grant;
    const call = (name: string, args: Record<string, unknown>) => { resetRateLimits(); return handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: g, surface: 'mcp-stdio' }).then(r => JSON.stringify(r)); };
    const ctx = await call('get_context', { max_tokens: 50_000 });
    const listing = await call('search', { query: '' });
    const ids = [...listing.matchAll(/"id\\?":\\?"([^"\\]+)/g)].map(m => m[1]);
    const fetched = (await Promise.all(ids.map(id => call('fetch', { id })))).join('\n');
    for (const [where, text] of [['get_context', ctx], ['search', listing], ['fetch', fetched]] as const) {
      expect(closedIn(text), where).toEqual([]);
    }
    expect(ctx).toContain(OK);
    expect(ids.length).toBeGreaterThan(0);
    expect(fetched).toContain(OK);
    const { pack } = buildPack(root, [{ id: 'sb_000000000001', grantId: G.id, label: 'My phone', created: new Date().toISOString() }], [], { seq: 1 });
    const packed = JSON.stringify(pack);
    expect(closedIn(packed)).toEqual([]);
    expect(packed).toContain(OK);
  });
});

describe('PER-4: fail closed, and the same rule everywhere', () => {
  it('a closed-areas record that cannot be read: the download carries nothing at all', () => {
    const root = vault(false);
    fs.writeFileSync(path.join(root, 'closed-areas.json'), 'not json');
    expect(closedAreas(root)).toEqual([...SILOS]);
    for (const preset of ['shareable', 'device', 'public'] as const) {
      const c = composeExport(analyzeVault(root), preset, { maxTokens: 50_000, audience: 'a test', closed: closedAreas(root) });
      expect(c.accounting.spans.delivered, preset).toBe(0);
    }
  });

  it('a caller that passes no list (plain JavaScript) gets every area closed, never an open export', () => {
    const root = vault(false);
    const c = composeExport(analyzeVault(root), 'shareable', { maxTokens: 50_000, audience: 'a test' } as never);
    expect(c.accounting.spans.delivered).toBe(0);
    const open = composeExport(analyzeVault(root), 'shareable', { maxTokens: 50_000, audience: 'a test', closed: [] });
    expect(open.markdown).toContain(FILED);
  });

  it('nothing closed: the export is unchanged, so the gate only ever holds more', () => {
    const root = vault(false);
    const { markdown } = composeExport(analyzeVault(root), 'shareable', { maxTokens: 50_000, audience: 'a test', closed: closedAreas(root) });
    for (const t of [FILED, SHOWN, OK, PUB_FILED, PUB_SHOWN, PUB_OK]) expect(markdown).toContain(t);
  });

  it('every download in the code goes through the one gate: each composeExport call passes the closed list, and no file copies the rule', () => {
    const src = path.join(REPO, 'src');
    const files = fs.readdirSync(src, { recursive: true }).map(String).filter(f => f.endsWith('.ts')).map(f => [f, fs.readFileSync(path.join(src, f), 'utf8')] as const);
    const calls = files.flatMap(([f, t]) => [...t.matchAll(/composeExport\(([^;]*)\)/g)].filter(m => !t.slice(Math.max(0, m.index - 20), m.index).includes('function ')).map(m => [f, m[1]] as const));
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const [f, args] of calls) expect(args, f).toMatch(/closed: closedAreas\(/);
    // A second copy of the download rule (a preset's sharing levels indexed outside the composer) is how PER-4's gap survived in recall.ts.
    const copies = files.filter(([f, t]) => !['sentinel/policy.ts', 'context/compose.ts'].includes(f.split(path.sep).join('/')) && /PRESET_SHARES\[/.test(t)).map(([f]) => f);
    expect(copies).toEqual([]);
    expect(exportSpanGate).toBeTypeOf('function');
  });
});
