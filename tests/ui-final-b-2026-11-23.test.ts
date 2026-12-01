// UX final audit, second round (2026-11-23): what the first round left open, walked in a real browser on the made-up practice vault
// (an internal findings note). Each block fails on the commit before (87b3085).
//   1. Every question before an action that cannot simply be undone is asked in the page (askFirst), not by the browser's own confirm():
//      Cancel first in focus, the other button named for what it does, Escape is Cancel, focus goes back; the browser's own question
//      only where a dialog cannot be drawn. No second script.
//   2. Lock (sidebar and Apps page) asks one question, names the page the simple view calls Apps, and its line outlives the reload;
//      Resume and Resume all say what happened.
//   3. Guard with nothing waiting says so in the simple view, and says what to do when no app was found.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { page } from '../src/ui/layout.js';
import { guardView, renderGuard } from '../src/ui/guard.js';
import { miniPage } from './helpers/mini-dom.js';
import { read, find } from './helpers/html-view.js';

type Dlg = { className: string; textContent: string; querySelectorAll(s: string): Array<{ textContent: string; className: string; click(): void }>; dispatch(t: string, e: Record<string, unknown>): void } | null;
const lockPage = () => page({ title: 'Me', tab: 'me', nonce: 'n', body: '<h1>Me</h1>' });

describe('1. the question is asked in the page', () => {
  it('Lock asks in the page: the question, "Pause and lock" and Cancel, with Cancel in focus; Cancel sends nothing and gives the focus back', async () => {
    const m = miniPage(lockPage(), { api: () => ({ paused: 2, locked: false }) });
    const lock = m.doc.querySelector('.lock-btn[data-action=side-lock]')!;
    lock.click();
    await m.settle();
    const d = (m.doc as unknown as { modal: Dlg }).modal;
    expect(d?.className).toBe('ask-first');
    expect(d!.textContent).toContain('you can resume the apps on the Apps page.');
    expect(d!.querySelectorAll('button').map(b => b.textContent)).toEqual(['Pause and lock', 'Cancel']);
    expect((m.doc as unknown as { activeElement: { textContent: string } }).activeElement.textContent).toBe('Cancel');
    expect(m.confirms).toEqual([]);
    d!.querySelectorAll('button')[1].click();
    await m.settle();
    expect(m.calls.some(c => c.path === '/api/panic')).toBe(false);
    expect((m.doc as unknown as { modal: Dlg }).modal).toBeNull();
  });
  it('Escape is Cancel', async () => {
    const m = miniPage(lockPage(), { api: () => ({ paused: 2, locked: false }) });
    m.doc.querySelector('.lock-btn[data-action=side-lock]')!.click();
    await m.settle();
    const d = (m.doc as unknown as { modal: Dlg }).modal!;
    d.dispatch('cancel', { preventDefault() {} });
    await m.settle();
    expect(m.calls.some(c => c.path === '/api/panic')).toBe(false);
  });
  it('the named button goes ahead, and the line it says outlives the reload', async () => {
    const m = miniPage(lockPage(), { api: () => ({ paused: 2, locked: false }) });
    m.doc.querySelector('.lock-btn[data-action=side-lock]')!.click();
    await m.settle();
    (m.doc as unknown as { modal: Dlg }).modal!.querySelectorAll('button')[0].click();
    await m.settle();
    expect(m.calls.some(c => c.path === '/api/panic')).toBe(true);
    expect(JSON.parse(m.storage.get('shrugbit-flash')!).msg).toBe('2 apps paused.');
  });
  it('where a dialog cannot be drawn, the browser\'s own question is asked (never no question)', async () => {
    const js = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(lockPage())![1];
    const fn = js.slice(js.indexOf('function askFirst('), js.indexOf('\n}\n', js.indexOf('function askFirst(')) + 2);
    const asked: string[] = [];
    const ctx = { document: { createElement: () => ({}) }, confirm: (q: string) => { asked.push(q); return false; }, Promise };
    vm.runInNewContext(fn + ';this.askFirst = askFirst;', ctx);
    expect(await (ctx as unknown as { askFirst: (q: string, v: string) => Promise<boolean> }).askFirst('Revoke X?', 'Revoke')).toBe(false);
    expect(asked).toEqual(['Revoke X?']);
  });
  it('no page script under src/ui asks with the browser\'s confirm() any more, except askFirst\'s own fallback', () => {
    const dir = path.resolve('src/ui');
    const left: string[] = [];
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.ts'))) {
      const t = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const m of t.matchAll(/confirm\(/g)) { const line = t.slice(t.lastIndexOf('\n', m.index!) + 1, t.indexOf('\n', m.index!)); if (!/return Promise\.resolve\(confirm\(question\)\)/.test(line)) left.push(`${f}: ${line.trim().slice(0, 80)}`); }
    }
    expect(left).toEqual([]);
  });
});

describe('2. Lock asks one question on both pages; Resume says what happened', () => {
  it('the Apps page\'s Lock everything asks the sidebar\'s question; Resume and Resume all keep their line across the reload', () => {
    const src = fs.readFileSync(path.resolve('src/ui/share.ts'), 'utf8');
    const q = "askFirst('Pause every connected app now, and lock the vault if encryption is on? Nothing is deleted; you can resume the apps on the ' + appsPage() + ' page.', 'Pause and lock')";
    expect(src).toContain(q);
    expect(fs.readFileSync(path.resolve('src/ui/layout.ts'), 'utf8')).toContain(q);
    expect(src).not.toContain('Stop every connected app now and lock the vault?');
    const resume = src.slice(src.indexOf('handlers.resume ='), src.indexOf('\n', src.indexOf('handlers.resume =')));
    expect(resume).toContain("reloadSaying((el.dataset.name || 'The app') + ' can read again, within what you allowed.')");
    const all = src.slice(src.indexOf("handlers['resume-all'] ="), src.indexOf('\n', src.indexOf("handlers['resume-all'] =")));
    expect(all).toContain('reloadSaying(');
    expect(all).not.toContain('setTimeout');
    expect(src).toContain('data-name="${esc(g.vendor)}" aria-label="Resume ${esc(g.vendor)}">Resume</button>');
  });
});

describe('3. Guard with nothing waiting says so', () => {
  it('the simple view says nothing waits and what happens when something does; with no app found it says what to do', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ux-b-'));
    try {
      const seen = read(renderGuard(guardView(root, {}, false), 'n'));
      const empty = find(seen.els, '.empty');
      expect(empty.length).toBe(1);
      expect(empty[0].foldedInSimple).toBe(false);
      expect(empty[0].foldedInAdvanced).toBe(true);
      expect(empty[0].text).toContain('Nothing waits for your OK.');
      expect(empty[0].text).toContain('When an AI tries to send to a new address, it is held here and nothing is sent.');
      const html = renderGuard(guardView(root, {}, false), 'n');
      if (html.includes('did not find the settings')) expect(html).toContain('Install one of them, open it once, then come back here to protect it.');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});

describe('4. Lock keeps only fixed words across the reload, and names the page as the person sees it (referee on cae3b2c)', () => {
  const ERR = 'Could not reach the standby server at 203.0.113.5 (/Users/sam/.shrugbit/standby.key): ECONNREFUSED';
  const run = async (standby: { told: boolean; message: string } | null, adv = false) => {
    const m = miniPage(lockPage(), { api: () => ({ paused: 2, locked: false, ...(standby ? { standby } : {}) }) });
    if (adv) (m.doc as unknown as { documentElement: { className: string } }).documentElement.className = 'adv';
    m.doc.querySelector('.lock-btn[data-action=side-lock]')!.click();
    await m.settle();
    const d = (m.doc as unknown as { modal: Dlg }).modal!;
    const q = d.textContent;
    d.querySelectorAll('button')[0].click();
    await m.settle();
    const toast = m.doc.querySelector('#toast')?.textContent ?? '';
    return { q, kept: m.storage.get('shrugbit-flash') ?? '', toast };
  };
  it('sidebar Lock: a standby error is shown in the toast but never kept; the kept line is fixed words', async () => {
    const no = await run({ told: false, message: ERR });
    expect(no.toast).toContain('203.0.113.5');
    expect(JSON.parse(no.kept).msg).toBe('2 apps paused. Your standby server was not told; the Apps page says what to do.');
    expect(no.kept).not.toMatch(/203\.0\.113|\/Users|ECONNREFUSED|standby\.key/);
    const yes = await run({ told: true, message: 'Standby told at 203.0.113.5.' });
    expect(JSON.parse(yes.kept).msg).toBe('2 apps paused. Your standby server was told.');
    expect(JSON.parse((await run(null)).kept).msg).toBe('2 apps paused.');
  });
  it('Lock everything on the Apps page keeps the same fixed words, never the standby text', async () => {
    const src = fs.readFileSync(path.resolve('src/ui/share.ts'), 'utf8');
    const h = src.slice(src.indexOf('handlers.panic ='), src.indexOf('\n};', src.indexOf('handlers.panic =')) + 3);
    let kept = ''; const toasts: string[] = [];
    const ctx = { handlers: {} as Record<string, () => Promise<void>>, askFirst: async () => true, appsPage: () => 'Apps', api: async () => ({ paused: 1, locked: true, standby: { told: false, message: ERR } }), toast: (t: string) => toasts.push(t), reloadSaying: (t: string) => { kept = t; }, setTimeout: (f: () => void) => f() };
    vm.runInNewContext(h, ctx);
    await ctx.handlers.panic();
    expect(toasts[0]).toContain('203.0.113.5');
    expect(kept).toBe('1 app paused, vault locked. Your standby server was not told; the Apps page says what to do.');
    expect(kept).not.toMatch(/203\.0\.113|\/Users|ECONNREFUSED/);
  });
  it('pages drawn without Lock (the locked pages) carry no word about a standby server: the fixed standby words live only in Lock\'s script', () => {
    const locked = page({ title: 't', tab: 'vault', body: '<h1>Locked</h1>', nonce: 'n', sideLock: false });
    expect(locked).not.toMatch(/[Ss]tandby/);
    expect(lockPage()).toContain('Your standby server was told.');
  });
  it('the question names the page Apps in the simple view and Share with Advanced features on', async () => {
    expect((await run(null)).q).toContain('you can resume the apps on the Apps page.');
    const adv = await run({ told: false, message: ERR }, true);
    expect(adv.q).toContain('you can resume the apps on the Share page.');
    expect(JSON.parse(adv.kept).msg).toBe('2 apps paused. Your standby server was not told; the Share page says what to do.');
  });
});
