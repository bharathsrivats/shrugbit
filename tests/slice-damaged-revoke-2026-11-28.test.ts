// Slice audit 2 at merge (2026-11-28): a damaged slice is shown and said as damaged and never shared in part; revoking a connection
// removes its slice folder, damaged or not; the owner can remove a damaged slice (and only a damaged one). Made-up data, temp folders.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant, revokeGrant, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { appendSlice, readSlice, removeDamagedSlice, writeSlice } from '../src/connect/slices.js';
import { renderSlice } from '../src/ui/slice.js';
import { ensureHome } from '../src/home.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const roots: string[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-slice-dmg-')); roots.push(r); return r; };
const sdir = (root: string, id: string) => path.join(ensureHome(root).root, 'slices', id);
const mk = (root: string, vendor = 'Notes app') => createGrant({ vendor, kinds: ['note'], shares: ['personal'], allowSlice: true }, root).grant;
// Damage: the saved text no longer matches its record (current file and every version file changed by hand).
function damage(root: string, g: Grant): void {
  const d = sdir(root, g.id);
  for (const f of fs.readdirSync(path.join(d, 'v'))) fs.writeFileSync(path.join(d, 'v', f), 'TAMPERED-PARTIAL-TEXT');
  fs.writeFileSync(path.join(d, 'current.md'), 'TAMPERED-PARTIAL-TEXT');
}
let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
beforeAll(async () => { resetRateLimits(); fake = await startFakeOllama(); process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});
const tool = async (root: string, g: Grant, name: string, args: Record<string, unknown> = {}) =>
  await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: g, surface: 'mcp-stdio' }) as { result?: any; error?: { code: number; message: string } };

describe('revoking a connection removes its slice', () => {
  it('a healthy slice: slices/<id> is gone; another connection keeps its own', () => {
    const root = tmp(); const a = mk(root); const b = mk(root, 'Other app');
    writeSlice(a, { content: 'MADE-UP-A' }, root); appendSlice(a, 'MADE-UP-A2', root); writeSlice(b, { content: 'MADE-UP-B' }, root);
    expect(revokeGrant(a.id, root)).toBe(true);
    expect(fs.existsSync(sdir(root, a.id))).toBe(false);
    expect(readSlice(a.id, root)).toBeNull();
    expect(readSlice(b.id, root)?.content).toContain('MADE-UP-B');
  });
  it('a damaged slice: slices/<id> is gone too', () => {
    const root = tmp(); const a = mk(root);
    writeSlice(a, { content: 'MADE-UP-A' }, root); damage(root, a);
    expect(() => readSlice(a.id, root)).toThrow(/damaged/);
    expect(revokeGrant(a.id, root)).toBe(true);
    expect(fs.existsSync(sdir(root, a.id))).toBe(false);
  });
});

describe('a damaged slice is never shared in part', () => {
  it('get_slice is refused with the damaged message, and get_context still answers without any of its text', async () => {
    const root = tmp(); const a = mk(root);
    writeSlice(a, { content: 'MADE-UP-ORIGINAL' }, root); damage(root, a);
    const r = await tool(root, a, 'get_slice');
    expect(r.result?.isError).toBe(true);
    expect(JSON.stringify(r.result)).toMatch(/damaged/);
    expect(JSON.stringify(r.result)).not.toContain('TAMPERED-PARTIAL-TEXT');
    const ctx = await tool(root, a, 'get_context');
    expect(ctx.error).toBeUndefined();
    const text = JSON.stringify(ctx.result);
    expect(text).toContain('This notebook is damaged, so nothing from it is shared.');
    expect(text).not.toContain('TAMPERED-PARTIAL-TEXT');
    expect(text).not.toContain('MADE-UP-ORIGINAL');
  });
  it('the owner page says damaged and offers removal, with no text from it', () => {
    const html = renderSlice({ grant: { id: 'g1', vendor: 'Notes app', active: true }, current: null, damaged: true, versions: [], previews: {} }, 'n');
    expect(html).toContain('This notebook is damaged');
    expect(html).toContain('data-action="remove"');
    expect(html).not.toContain('TAMPERED');
  });
});

describe('the owner removes a damaged slice', () => {
  it('removes a damaged one; refuses a healthy one, which stays', () => {
    const root = tmp(); const a = mk(root); const b = mk(root, 'Other app');
    writeSlice(a, { content: 'MADE-UP-A' }, root); damage(root, a);
    writeSlice(b, { content: 'MADE-UP-B' }, root);
    removeDamagedSlice(a.id, root);
    expect(fs.existsSync(sdir(root, a.id))).toBe(false);
    expect(readSlice(a.id, root)).toBeNull();
    expect(() => removeDamagedSlice(b.id, root)).toThrow(/not damaged/);
    expect(readSlice(b.id, root)?.content).toContain('MADE-UP-B');
  });
});
