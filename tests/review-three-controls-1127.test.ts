// Review asks less of the person (UI final pass 2026-11-27, item 4): each waiting line carries at most three controls (Approve the
// suggestion, "Something else" holding every other choice, Keep private) plus one tick box, never ticked by the page. "Approve N
// ticked" files only the ticked lines, each under its own suggestion; a close call into a private area and a group of lines get no
// tick, so no bulk path reaches them. Every control names its line for a screen reader. Before, a line carried up to 7 buttons.
// The page script runs in a bare context (no browser); the sorting rules and thresholds are not touched here.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { renderTags } from '../src/ui/tags.js';
import { createUiServer } from '../src/server.js';

// The genuine tag list of a new vault, from a real server on loopback, so the page draws as it does for a person (as review-ask-at-need).
let TAGS: Record<string, unknown> = {};
let server: http.Server;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-review3-'));
beforeAll(async () => {
  const port = await new Promise<number>(res => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = (t.address() as net.AddressInfo).port; t.close(() => res(p)); }); });
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const origin = `http://localhost:${port}`;
  TAGS = await (await fetch(`${origin}/api/tags/list`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: '{}' })).json() as Record<string, unknown>;
});
afterAll(() => { server?.close(); fs.rmSync(root, { recursive: true, force: true }); });

function element(): any {
  const store: Record<string, unknown> = { textContent: '', innerHTML: '', value: '', dataset: {}, style: {}, hidden: false, checked: false, disabled: false };
  const fn = () => element();
  return new Proxy(store, { get: (t, k: string) => (k in t ? t[k] : k === 'classList' ? { add() {}, remove() {}, toggle() {}, contains: () => false } : k === 'querySelectorAll' ? () => [] : fn), set: (t, k: string, v) => { t[k] = v; return true; } });
}
const wanted = { wanted: { apps: ['Trip app'], count: 1 } };
const ITEMS = [
  { fileId: 'f1', key: 'k1', title: 'Note 1', text: 'I am learning Spanish on Tuesdays.', kind: 'unsure', choices: [{ tag: 'learning', name: 'Learning' }, { tag: 'work', name: 'Work' }, { tag: 'health', name: 'Health', sensitive: true }], suggest: { tag: 'learning', name: 'Learning', reason: 'Reads like Learning.' }, ...wanted },
  { fileId: 'f2', key: 'k2', title: 'Note 2', text: 'Standup moved to ten.', kind: 'unsure', choices: [{ tag: 'work', name: 'Work' }], suggest: { tag: 'work', name: 'Work', reason: 'Reads like Work.' }, ...wanted },
  { fileId: 'f3', key: 'k3', title: 'Note 3', text: 'My knee hurts after runs.', kind: 'locked', choices: [{ tag: 'work', name: 'Work' }], suggest: { tag: 'work', name: 'Work', reason: 'x' }, ...wanted },
  { fileId: 'f4', key: 'k4', title: 'Note 4', text: 'Plain line with no guess.', kind: 'unsure', choices: [{ tag: 'work', name: 'Work' }], ...wanted },
];

function run() {
  const html = renderTags('n');
  const script = [...html.matchAll(/<script nonce="n">([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n') + '\n;globalThis.__h = handlers;';
  const els = new Map<string, any>();
  const el = (id: string) => { if (!els.has(id)) els.set(id, element()); return els.get(id); };
  const ticks: any[] = [];
  const calls: Array<{ path: string; body: any }> = [];
  const ctx: Record<string, unknown> = {
    document: { getElementById: el, querySelector: () => element(), querySelectorAll: (sel: string) => (sel === 'input[data-review-tick]' ? ticks : []), addEventListener: () => {}, createElement: () => element(), body: element(), documentElement: element() },
    window: {}, localStorage: { getItem: () => null, setItem: () => {} }, location: { hash: '', search: '', pathname: '/tags', reload: () => {} },
    fetch: async (p: string, o: { body?: string }) => { calls.push({ path: p, body: o?.body ? JSON.parse(o.body) : {} }); return { ok: true, status: 200, json: async () => (p === '/api/review/list' ? { items: ITEMS, total: 4, wantedTotal: 4 } : p === '/api/review/decide-batch' ? { filed: JSON.parse(o.body!).lines.length, skipped: 0 } : p === '/api/review/grid' ? { columns: [] } : { ...TAGS, review: 4 }) }; },
    setTimeout, clearTimeout, console, Promise, JSON, URLSearchParams, navigator: { clipboard: { writeText: async () => {} } }, matchMedia: () => ({ matches: false, addEventListener() {} }),
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(script, ctx);
  return { el, ticks, calls, h: (ctx as any).__h };
}
/** Each line's markup, by its key. */
function lines(html: string): Map<string, string> {
  const out = new Map<string, string>();
  // A line's markup ends where the next note begins (that note's "Keep this whole note private" is the note's, not the line's).
  for (const raw of html.split('<div class="review-item" data-key="').slice(1)) { const part = raw.split('<div class="review-note">')[0].split('<div class="review-footer"')[0]; out.set(part.slice(0, part.indexOf('"')), part); }
  return out;
}
/** The controls a line shows before anything is opened: buttons and summaries outside the "Something else" menu, and tick boxes. */
function controls(part: string) {
  const menu = /<details class="review-else">[\s\S]*<\/details>/.exec(part)?.[0] ?? '';
  const outside = part.replace(menu, (menu.match(/<summary[^>]*>Something else<\/summary>/) ?? [''])[0]);
  return { buttons: (outside.match(/<button\b|<summary\b/g) ?? []).length, ticks: (part.match(/data-review-tick/g) ?? []).length, all: [...part.matchAll(/<(button|summary|input)\b[^>]*>/g)].map(m => m[0]) };
}
const tick = (file: string, key: string, tag: string, name: string, checked: boolean) => ({ checked, dataset: { reviewTick: '', file, key, tag, name } });

describe('Review: at most three controls on a line, ticks the person sets, nothing filed unticked', () => {
  it('every line shows at most three controls plus at most one tick box, and none is ticked by the page', async () => {
    const { el } = run();
    await new Promise(r => setTimeout(r, 50));
    const html = el('review').innerHTML as string;
    expect(el('toast').textContent, 'page error').toBe('');
    const by = lines(html);
    expect([...by.keys()]).toEqual(['k1', 'k2', 'k3', 'k4']);
    for (const [k, part] of by) {
      const c = controls(part);
      expect(c.buttons, k).toBeLessThanOrEqual(3);
      expect(c.ticks, k).toBeLessThanOrEqual(1);
    }
    // The line with the most choices (three tags): still three, the tags behind "Something else".
    expect(controls(by.get('k1')!).buttons).toBe(3);
    expect(html).not.toMatch(/data-review-tick[^>]*\schecked/);
    expect(html).toContain('Approve 0 ticked');
    expect(html).toMatch(/id="review-approve"[^>]*disabled/);
    expect(html).toContain('Nothing is filed unless you tick it.');
  });
  it('a close call into a private area and a line with no suggestion get no tick; Keep private comes first on the close call', async () => {
    const { el } = run();
    await new Promise(r => setTimeout(r, 50));
    const by = lines(el('review').innerHTML);
    expect(controls(by.get('k1')!).ticks).toBe(1);
    expect(controls(by.get('k3')!).ticks).toBe(0);
    expect(controls(by.get('k4')!).ticks).toBe(0);
    const k3 = controls(by.get('k3')!).all.filter(t => t.startsWith('<button') || t.startsWith('<summary'));
    expect(k3[0]).toContain('data-hold="1"');
  });
  it('every button, menu and tick names its line (aria-describedby points at the line\'s text)', async () => {
    const { el } = run();
    await new Promise(r => setTimeout(r, 50));
    const html = el('review').innerHTML as string;
    for (const [k, part] of lines(html)) {
      const id = /^[^>]*>\s*<div id="([^"]+)"/.exec(part)?.[1];
      expect(id, k).toBeTruthy();
      for (const t of controls(part).all.filter(x => !/type="checkbox" value=/.test(x) && !/class="hint"/.test(x) && !/data-action="decide-many"/.test(x))) expect(t, `${k}: ${t}`).toContain(id!);
    }
  });
  it('"Approve N ticked" with nothing ticked files nothing; with one of two ticked, only that line, under its own suggestion', async () => {
    const { ticks, calls, h, el } = run();
    await new Promise(r => setTimeout(r, 50));
    const button = el('review-approve');
    ticks.push(tick('f1', 'k1', 'learning', 'Learning', false), tick('f2', 'k2', 'work', 'Work', false));
    await h['approve-review-ticked'](button);
    expect(calls.filter(c => c.path === '/api/review/decide-batch')).toEqual([]);
    ticks[1].checked = true;
    await h['approve-review-ticked'](button);
    const sent = calls.filter(c => c.path === '/api/review/decide-batch');
    expect(sent).toEqual([{ path: '/api/review/decide-batch', body: { lines: [{ fileId: 'f2', key: 'k2' }], suggested: 'work' } }]);
  });
  it('more than 8 ticked under one tag go in groups of 8; two tags go as two requests, each with its own tag', async () => {
    const { ticks, calls, h, el } = run();
    await new Promise(r => setTimeout(r, 50));
    for (let i = 0; i < 10; i++) ticks.push(tick('f' + i, 'k' + i, 'work', 'Work', true));
    ticks.push(tick('fx', 'kx', 'learning', 'Learning', true));
    await h['approve-review-ticked'](el('review-approve'));
    const sent = calls.filter(c => c.path === '/api/review/decide-batch').map(c => [c.body.suggested, c.body.lines.length]);
    expect(sent).toEqual([['work', 8], ['work', 2], ['learning', 1]]);
  });
});
