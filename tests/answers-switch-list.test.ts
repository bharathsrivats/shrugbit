// R5-AN-2: turning on-device answers on gives `ask` to every connection that has allowAnswers, all at once. The switch lists those
// connections before it turns on, and turns on only after a yes. Graded through the real server route and the page's own script.
// Made-up names only.
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant, pauseAllGrants, resumeGrants, revokeGrant } from '../src/connect/grants.js';
import { onDeviceAnswersOn } from '../src/connect/answers-setting.js';
import { createUiServer } from '../src/server.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { elementsWith, press, runPage } from './helpers/page-vm.js';
import { keepEnv } from './helpers/env.js';

const restoreEnv = keepEnv(['SHRUGBIT_OLLAMA_URL']);
let fake: FakeOllama;
let root: string;
let ui: ReturnType<typeof createUiServer>;
let base: string;
const ids: Record<string, string> = {};

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const post = async (p: string, body: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, ...headers }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() as any };
};
/** The person's own page, with its calls going to the real server. `yes` is the button they press on the question. */
async function pressSwitch(yes: boolean) {
  const html = await (await fetch(base + '/ask')).text();
  let onAtQuestion: boolean | undefined;
  const pg = runPage(html, { api: async (p, body) => { const r = await post(p, body); if (r.status !== 200) throw new Error(r.json.error); return r.json; } });
  (pg.ctx as any).confirm = (m: string) => { pg.confirms.push(m); onAtQuestion = onDeviceAnswersOn(root); return yes; };
  const button = elementsWith(html, 'data-action', pg).find(e => e.dataset.action === 'answers-setting')!;
  await press(pg, button);
  // The handler talks to a real server: wait for it to finish.
  for (let i = 0; i < 100 && !(pg as any).reloaded && !(!yes && pg.confirms.length); i++) await new Promise(r => setTimeout(r, 20));
  return { pg, onAtQuestion };
}

beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
});
// A fresh vault and server for each test: connections made, resumed and the setting itself never carry from one test to the next.
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'answers-switch-list-'));
  const make = (vendor: string, extra: Record<string, unknown> = {}) => (ids[vendor] = createGrant({ vendor, kinds: ['note'], shares: ['personal'], allowAnswers: true, ...extra }, root).grant.id);
  make('Paused Parrot');
  pauseAllGrants(root);
  make('Live Lemur');
  make('Two\nLine Newt');
  make('Revoked Raven'); revokeGrant(ids['Revoked Raven'], root);
  // A connections file copied back from before a revoke still lists it as live; this computer's own list says it ended.
  make('Rolled Back Robin');
  const file = path.join(root, 'grants.json');
  const before = fs.readFileSync(file);
  revokeGrant(ids['Rolled Back Robin'], root);
  fs.writeFileSync(file, before);
  make('Ended Eel', { days: 1, now: new Date('2026-01-01T00:00:00Z') });
  make('Plain Panda', { allowAnswers: false });
  const [port, mcpPort] = [await freePort(), await freePort()];
  ui = createUiServer({ port, mcpPort, root });
  await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${port}`;
});
afterEach(async () => { await new Promise<void>(r => { ui.close(() => r()); ui.closeAllConnections(); }); fs.rmSync(root, { recursive: true, force: true }); });
afterAll(async () => { await fake.close(); restoreEnv(); });

describe('the switch names the connections that would get ask, before it turns on', () => {
  it('Cancel: the list was shown while the setting was off, and it stays off', async () => {
    const { pg, onAtQuestion } = await pressSwitch(false);
    expect(pg.confirms).toHaveLength(1);
    const q = pg.confirms[0];
    expect(q).toContain('these 3 connections');
    expect(q).toContain('Live Lemur');
    expect(q).toContain('Two Line Newt');
    expect(q.split('\n').find(l => l.includes('Paused Parrot'))).toContain('paused now');
    expect(q.split('\n').find(l => l.includes('Live Lemur'))).not.toContain('paused');
    for (const no of ['Revoked Raven', 'Rolled Back Robin', 'Ended Eel', 'Plain Panda']) expect(q).not.toContain(no);
    expect(onAtQuestion).toBe(false);
    expect(onDeviceAnswersOn(root)).toBe(false);
    expect(pg.calls.map(c => c.path)).not.toContain('/api/answers/setting');
  });
  it('a list that changed since it was shown turns nothing on', async () => {
    const shown = (await post('/api/answers/preview', {})).json.apps.map((a: { id: string }) => a.id);
    createGrant({ vendor: 'Late Lynx', kinds: ['note'], shares: ['personal'], allowAnswers: true }, root);
    for (const confirmed of [shown, [], 'yes', null, undefined]) {
      expect((await post('/api/answers/setting', { on: true, confirmed })).status, JSON.stringify(confirmed)).toBe(409);
      expect(onDeviceAnswersOn(root)).toBe(false);
    }
  });
  it('an app\'s key can neither read the list nor flip the switch', async () => {
    for (const [p, body] of [['/api/answers/preview', {}], ['/api/answers/setting', { on: true }]] as const) {
      const r = await post(p, body, { Authorization: 'Bearer sbt_madeup' });
      expect(r.status, p).toBe(403);
      expect(JSON.stringify(r.json)).not.toContain('Lemur');
    }
    expect(onDeviceAnswersOn(root)).toBe(false);
  });
  it('Turn on after reading: the setting is on; turning off asks nothing', async () => {
    createGrant({ vendor: 'Late Lynx', kinds: ['note'], shares: ['personal'], allowAnswers: true }, root);
    resumeGrants('all', root);
    const on = await pressSwitch(true);
    expect(on.pg.confirms[0]).toContain('Late Lynx');
    expect(onDeviceAnswersOn(root)).toBe(true);
    const off = await pressSwitch(true);
    expect(off.pg.confirms).toEqual([]);
    expect(onDeviceAnswersOn(root)).toBe(false);
  });
});
