// A failed decision-record write on a tag's area tap leaves the tag exactly as before; a proposed area stays
// unconfirmed. The record is written first; the old code confirmed the tag, then "put it back" with a call that confirms it.
// The record write is made to fail for real: the decisions log path is a folder. Simulated notes, temporary vaults, loopback only.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createTag, listTags } from '../src/context/tags.js';
import { changeTagArea } from '../src/sentinel/tag-area.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { homePaths } from '../src/home.js';
import { createUiServer } from '../src/server.js';
import { freePort } from './helpers/ports.js';

process.env.CI = '1';
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const fresh = (n: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-h3a1-${n}-`)); roots.push(r); return r; };
const proposed = (root: string) => createTag({ name: 'Kites', description: 'Flying kites on the hill.', silo: 'interests', examples: ['New kite string.'], proposed: true }, root);
const row = (root: string, id: string) => JSON.parse(fs.readFileSync(path.join(homePaths(root).root, 'tags.json'), 'utf8')).tags.find((t: { id: string }) => t.id === id);
const breakRecords = (root: string) => { const f = sentinelPaths(root).decisions; fs.mkdirSync(f, { recursive: true }); };

let server: http.Server | null = null;
afterEach(() => { server?.close(); server = null; });

describe('H3A-1: no confirmation without its record', () => {
  it('confirming the proposed area: the record fails, the call throws, the tag is byte for byte as before (still unconfirmed)', () => {
    const root = fresh('same');
    const t = proposed(root);
    const before = row(root, t.id);
    breakRecords(root);
    expect(() => changeTagArea(root, t.id, 'interests')).toThrow();
    expect(row(root, t.id)).toEqual(before);
    expect(listTags(root).find(x => x.id === t.id)!.areaConfirmed).toBe(false);
  });

  it('changing the area: the record fails, the tag keeps its old area and stays unconfirmed', () => {
    const root = fresh('change');
    const t = proposed(root);
    const before = row(root, t.id);
    breakRecords(root);
    expect(() => changeTagArea(root, t.id, 'family')).toThrow();
    expect(row(root, t.id)).toEqual(before);
    const now = listTags(root).find(x => x.id === t.id)!;
    expect(now.silo).toBe('interests');
    expect(now.areaConfirmed).toBe(false);
  });

  it('through the page\'s own route: not a success, and the tag is unchanged', async () => {
    const root = fresh('route');
    const t = proposed(root);
    const before = row(root, t.id);
    breakRecords(root);
    const port = await freePort();
    server = createUiServer({ port, mcpPort: port + 1, root, autoSweep: false });
    await new Promise<void>(r => server!.listen(port, '127.0.0.1', () => r()));
    const origin = `http://127.0.0.1:${port}`;
    const r = await fetch(`${origin}/api/tags/area`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ id: t.id, silo: 'family' }) });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(row(root, t.id)).toEqual(before);
  });

  it('control: with the record writable, the tap confirms and the area changes', () => {
    const root = fresh('ok');
    const t = proposed(root);
    expect(changeTagArea(root, t.id, 'family').done).toBe(true);
    const now = listTags(root).find(x => x.id === t.id)!;
    expect(now.silo).toBe('family');
    expect(now.areaConfirmed).toBe(true);
  });
});
