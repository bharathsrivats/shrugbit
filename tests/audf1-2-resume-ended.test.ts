// AUDF1-2 (audit 2026-11-26): "<app> can read again, within what you allowed." was shown for a paused connection that could not
// read again (its end date passed while it was paused, or its lane fields are damaged): the count included it, and the one-app
// button did not look at the count at all. Graded through the Share page's own buttons, its own script and the real server.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { createGrant, grantActive, loadGrants, pauseAllGrants } from '../src/connect/grants.js';
import { createUiServer } from '../src/server.js';
import { runPage, stub } from './helpers/page-vm.js';

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
let root = '';
let server: http.Server | null = null;
let origin = '';
const ids: Record<string, string> = {};

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-resume-ended-'));
  addItem({ kind: 'about', text: 'RESUME-ENDED-4410: a planted line.', share: 'personal' }, root);
  for (const n of ['Ended app', 'Live app', 'Broken app']) ids[n] = createGrant({ vendor: n, kinds: ['about'], shares: ['personal'] }, root).grant.id;
  expect(pauseAllGrants(root)).toBe(3);
  // While paused: one connection's end date passes, another's lane fields are damaged (made as a lane, no lanes left).
  const file = path.join(root, 'grants.json');
  fs.writeFileSync(file, JSON.stringify(loadGrants(root).map(g => g.id === ids['Ended app'] ? { ...g, expires: new Date(Date.now() - 60_000).toISOString() } : g.id === ids['Broken app'] ? { ...g, preset: 'lanes' } : g)));
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server!.listen(port, '127.0.0.1', () => r()));
});
afterEach(async () => {
  await new Promise<void>(r => { if (!server) return r(); server.close(() => r()); (server as any).closeAllConnections?.(); });
  fs.rmSync(root, { recursive: true, force: true });
});

/** The Share page as the person has it, its buttons talking to the real server. */
async function sharePage() {
  const html = await (await fetch(`${origin}/share`)).text();
  const p = runPage(html, {
    path: '/share',
    api: async (route: string, body: unknown) => {
      const r = await fetch(origin + route, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => null);
      if (r.status !== 200) throw new Error((j as any)?.error ?? String(r.status));
      return j;
    },
  });
  const said = () => [...p.storage.values()].map(v => { try { return String(JSON.parse(v).msg ?? ''); } catch { return ''; } }).join(' | ');
  return { p, said };
}
const button = (id: string, name: string) => stub({ dataset: { id, name, action: 'resume' } });

describe('AUDF1-2: resume says only what is true', () => {
  it('one app whose end date passed while paused: not "can read again"; it says plainly it cannot', async () => {
    const { p, said } = await sharePage();
    await p.handlers.resume(button(ids['Ended app'], 'Ended app'));
    await p.settle();
    expect.soft(said(), 'message').not.toContain('can read again');
    expect.soft(said(), 'message').toMatch(/Ended app cannot read again/);
    expect(grantActive(loadGrants(root).find(g => g.id === ids['Ended app'])!)).toBe(false);
  });

  it('one app whose lane fields are damaged: not "can read again"', async () => {
    const { p, said } = await sharePage();
    await p.handlers.resume(button(ids['Broken app'], 'Broken app'));
    await p.settle();
    expect.soft(said(), 'message').not.toContain('can read again');
    expect.soft(said(), 'message').toMatch(/Broken app cannot read again/);
  });

  it('a live one still says it can, and Resume all counts only the ones that read again and names the rest', async () => {
    const one = await sharePage();
    await one.p.handlers.resume(button(ids['Live app'], 'Live app'));
    await one.p.settle();
    expect(one.said()).toContain('Live app can read again, within what you allowed.');
    expect(pauseAllGrants(root)).toBe(1);
    const all = await sharePage();
    await all.p.handlers['resume-all'](stub({ dataset: { action: 'resume-all' } }));
    await all.p.settle();
    expect.soft(all.said(), 'count').toContain('1 app can read again, within what you allowed.');
    expect.soft(all.said(), 'the rest').toMatch(/2 could not/);
    const r = await fetch(`${origin}/api/panic/resume`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: '{}' });
    expect.soft((await r.json()).resumed, 'route count with nothing paused').toBe(0);
  });

  it('the command line (shrugbit resume) counts only the app that can read again and names the one that cannot', async () => {
    const { resumeOutcome } = await import('../src/cli-args.js');
    const grants = await import('../src/connect/grants.js');
    // As src/index.ts calls it for `shrugbit resume`; resumeGrantsDetail is the new name, resumeGrants the old one.
    const resume = (which: string[] | 'all') => ((grants as any).resumeGrantsDetail ?? grants.resumeGrants)(which, root);
    const out = resumeOutcome([ids['Ended app'], ids['Live app']], loadGrants(root).map(g => g.id), resume);
    expect.soft(out.text, 'count').toMatch(/^1 app resumed\./);
    expect.soft(out.text, 'named').toMatch(/Ended app cannot read again/);
  });
});
