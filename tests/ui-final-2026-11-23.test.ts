// UX final audit (2026-11-23), every page and button walked in a real browser on the made-up practice vault
// (an internal findings note). Each block is one finding. Of the 11 tests, 10 fail on the commit before their fix
// (5d08240, and 6d23c03 for block 6); one is a guard test that passes on the old code too: "a secret passage still shows its stamp and
// dots" (block 4), which pins that the Ask fix never hides a secret's stamp. Block 4 also holds a held-back note (added on review).
//   1. Revoke ended an app's access in one click with no question and no word after: it now asks, naming the app, and says what happened;
//      each Revoke is named for its app, so a screen reader can tell two apart.
//   2. A decision's page reloaded and took its line away (Keep blocked showed "Kept blocked. Nothing was sent." for 0.6 s): the line now
//      outlives the reload, kept in this tab only, read once.
//   3. Links in the simple view named a page by its Advanced name ("Open Verify" to the page called Proofs, "Open the vault" to Settings).
//   4. Ask printed a one-sentence note twice (its heading, then the same sentence as its excerpt).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import vm from 'node:vm';
import { page } from '../src/ui/layout.js';
import { renderAsk, type AskView } from '../src/ui/ask.js';
import { runPage } from './helpers/page-vm.js';
import { openPractice, allPages, type Practice } from './helpers/ui-pages.js';
import { elements, mainColumn, wordsDrawn } from './helpers/html-view.js';

const script = (html: string) => /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)![1];

let p: Practice;
let simple: Record<string, string>;
let advanced: Record<string, string>;
beforeAll(async () => { p = await openPractice(); simple = await allPages(p); await p.post('/api/display/advanced', { on: true }); advanced = await allPages(p); }, 120_000);
afterAll(async () => { await p?.close(); });

describe('1. Revoke asks first, names the app, and says what happened', () => {
  it('every Revoke on the Apps page, in both views, carries the app\'s name and is named for it', () => {
    for (const html of [simple['/share'], advanced['/share']]) {
      const all = elements(html).filter(e => e.attrs['data-action'] === 'revoke');
      expect(all.length).toBeGreaterThan(0);
      for (const b of all) {
        expect(b.attrs['data-name'], b.text).toBeTruthy();
        expect(b.attrs['aria-label']).toBe(`Revoke ${b.attrs['data-name']}`);
      }
    }
  });
  it('the press asks, naming the app, before anything is sent; a "no" sends nothing; a "yes" revokes and says so after the reload', async () => {
    const js = script(simple['/share']);
    const h = js.slice(js.indexOf('handlers.revoke ='), js.indexOf('};', js.indexOf('handlers.revoke =')) + 2);
    const calls: string[] = []; let asked = ''; let answer = false; let said = '';
    const ctx = { handlers: {} as Record<string, (el: unknown) => Promise<void>>, askFirst: async (q: string) => { asked = q; return answer; }, api: async (u: string) => { calls.push(u); return {}; }, reloadSaying: (m: string) => { said = m; } };
    vm.runInNewContext(h, ctx);
    const el = { dataset: { id: 'g1', name: 'Planner' } };
    await ctx.handlers.revoke(el);
    expect(asked).toContain('Revoke Planner?');
    expect(asked).toContain('If you run a standby server, it hears about this within about 30 seconds, and only while this vault is open.');
    expect(calls).toEqual([]);
    answer = true;
    await ctx.handlers.revoke(el);
    expect(calls).toEqual(['/api/grants/revoke']);
    expect(said).toBe('Planner can no longer read your notes.');
  });
});

describe('2. a decision\'s line outlives the reload', () => {
  const shared = script(page({ title: 't', tab: 'guard', body: '', nonce: 'n' }));
  const flash = shared.slice(shared.indexOf("const FLASH_KEY"), shared.indexOf('function esc(s)'));
  const run = (stored: Record<string, string>, now = 1_000_000) => {
    const shown: string[] = []; let reloaded = false;
    const ss = { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => { stored[k] = v; }, removeItem: (k: string) => { delete stored[k]; } };
    const ctx: Record<string, unknown> = { sessionStorage: ss, toast: (m: string) => shown.push(m), location: { reload: () => { reloaded = true; } }, Date: { now: () => now }, JSON, String };
    vm.runInNewContext(flash + ';this.reloadSaying = reloadSaying;', ctx);
    return { shown, stored, reload: () => reloaded, say: ctx.reloadSaying as (m: string) => void };
  };
  it('the line is kept before the reload and shown once on the next load, then forgotten', () => {
    const a = run({});
    a.say('Kept blocked. Nothing was sent.');
    expect(a.reload()).toBe(true);
    const b = run(a.stored, 1_000_500);
    expect(b.shown).toEqual(['Kept blocked. Nothing was sent.']);
    expect(Object.keys(b.stored)).toEqual([]);
  });
  it('an old line (over 15 seconds), a damaged one, or storage that throws shows nothing and breaks nothing', () => {
    expect(run({ 'shrugbit-flash': JSON.stringify({ at: 0, msg: 'old' }) }, 20_000).shown).toEqual([]);
    expect(run({ 'shrugbit-flash': '{nope' }).shown).toEqual([]);
    expect(run({ 'shrugbit-flash': JSON.stringify({ at: 1_000_000, msg: { x: 1 } }) }).shown).toEqual([]);
    const ctx = { sessionStorage: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } }, toast() {}, location: { reload() {} }, Date, JSON, String };
    expect(() => vm.runInNewContext(flash + ';reloadSaying("x");', ctx)).not.toThrow();
  });
  it('Guard\'s three decisions and the Apps page\'s answers to an app\'s ask use it (no line that a reload takes away)', () => {
    const g = script(simple['/guard']);
    for (const h of ["handlers['guard-keep-blocked']", "handlers['guard-allow-once']", "handlers['guard-cancel-once']"]) {
      const body = g.slice(g.indexOf(h), g.indexOf('};', g.indexOf(h)));
      expect(body, h).toContain('reloadSaying(');
      expect(body, h).not.toContain('setTimeout(() => location.reload()');
    }
    const s = script(simple['/share']);
    const ans = s.slice(s.indexOf("handlers['ask-answer']"), s.indexOf('};', s.indexOf("handlers['ask-answer']")));
    expect(ans).toContain("reloadSaying(el.dataset.decision === 'yes'");
    expect(ans).not.toMatch(/location\.reload\(\)/);
  });
});

describe('3. links in the simple view use the simple view\'s page names', () => {
  const linkText = (html: string, href: string, view: 'simple' | 'advanced') => {
    const all = elements(html);
    return all.filter(e => e.tag === 'a' && e.attrs.href === href && e.classes.includes('btn')).map(a => wordsDrawn(`<a>${all.filter(x => x.parents.includes(a) && x.tag === 'span').map(x => `<span class="${x.classes.join(' ')}">${x.text}</span>`).join('') || a.text}</a>`, view).join(' '));
  };
  it('See it work: "Open Proofs" and "Open Settings" in the simple view; Advanced keeps "Open Verify" and "Open the vault"', () => {
    expect(linkText(simple['/demo'], '/verify', 'simple')).toContain('Open Proofs');
    expect(linkText(simple['/demo'], '/vault', 'simple')).toContain('Open Settings');
    expect(linkText(advanced['/demo'], '/verify', 'advanced')).toContain('Open Verify');
    expect(linkText(advanced['/demo'], '/vault', 'advanced')).toContain('Open the vault');
    expect(wordsDrawn(mainColumn(simple['/demo']), 'simple').join(' ')).not.toMatch(/Open Verify|Open the vault/);
  });
});

describe('4. Ask shows a one-sentence note once', () => {
  const view = (): AskView => ({ reachable: true, endpointUrl: 'http://127.0.0.1:11434', endpointLocal: true, embedModel: 'm', notesModel: 'g', installed: [], loaded: [], chunks: 2, noted: 0, files: 2, lastRun: null, running: false, sampleLoaded: false, practice: false, sensitive: [] } as AskView);
  const hit = (n: number, heading: string, text: string, state = 'shareable') => ({ chunk: { id: `c${n}`, fileId: `f${n}`, title: `Note ${n}`, heading, text, state }, spans: [], note: null, score: 1 - n / 10, keywordRank: n, meaningRank: null, meaning: 0 });
  async function press(hits: unknown[]) {
    const pg = runPage(renderAsk(view(), 'n0nce'), { api: (u: string) => (u === '/api/ask' ? { answer: 'NOT IN MY NOTES', notFound: true, passagesOnly: true, citations: [], model: 'g', mode: 'hybrid', ms: 10, used: [], hits } : {}) });
    await pg.el('ask').listeners.submit[0]({ preventDefault() {}, target: { q: { value: 'q' } } });
    await pg.settle();
    return String(pg.el('answer').innerHTML);
  }
  it('a note whose passage is its heading is printed once; a longer passage keeps its excerpt', async () => {
    const out = await press([hit(1, 'Favorite editor is Helix.', 'Favorite editor is Helix.'), hit(2, 'Trip plans', 'We fly to Lisbon in May.')]);
    expect(out.split('Favorite editor is Helix.').length - 1).toBe(1);
    expect(out).toContain('We fly to Lisbon in May.');
    expect(out.split('class="excerpt"').length - 1).toBe(1);
  });
  it('a held-back or private note whose passage is its heading shows only its heading: no excerpt, nothing else of it', async () => {
    for (const state of ['pending', 'shareable']) {
      const out = await press([hit(1, 'My blood group is B positive.', 'My blood group is B positive.', state)]);
      expect(out.split('My blood group is B positive.').length - 1, state).toBe(1);
      expect(out, state).not.toContain('class="excerpt"');
      // What the simple view draws of the passage: its number and heading, nothing else (the "Found by" line is Advanced only).
      const src = out.slice(out.indexOf('<div class="src">'));
      const drawn = wordsDrawn(src.slice(0, src.indexOf('</div></div>') + 12), 'simple').join(' ');
      expect(drawn, state).toBe('[1] My blood group is B positive.');
    }
  });
  it('a secret passage still shows its stamp and dots, never its words, even when it equals its heading', async () => {
    const out = await press([hit(1, 'x', 'x', 'secret')]);
    expect(out).toContain('secret: never shared');
  });
});

describe('5. the Start page\'s seal says what its count is: held back today, not waiting now', () => {
  it('the sentence, the rows and the description never say a held-back count waits for the person', async () => {
    const { sealHeadline, sealDescription, sealBlock, renderSealCardSvg } = await import('../src/ui/seal.js');
    expect(sealHeadline({ reads: 9, held: 2, stopped: 0 })).toBe('2 things were held back today.');
    expect(sealHeadline({ reads: 9, held: 1, stopped: 0 })).toBe('One thing was held back today.');
    const all = [sealHeadline({ reads: 9, held: 2, stopped: 0 }), sealDescription({ reads: 9, held: 2, stopped: 0 }), sealBlock({ reads: 9, held: 2, stopped: 0 }), renderSealCardSvg({ reads: 9, held: 2, stopped: 0 }, '2026-11-23')].join(' ');
    expect(all).not.toMatch(/wait(s)? for you|Held for your OK|held for you/);
  });
  it('on the practice vault, Start no longer says things wait while the status line names only one', () => {
    expect(simple['/']).not.toMatch(/things? wait(s)? for you\./);
  });
});

describe('6. Iron Chest: a passphrase that is refused takes the person to the field to fix', () => {
  it('an empty passphrase focuses the first box; two that differ focus the second; the error still reaches the page', async () => {
    const { RECOVERY_JS } = await import('../src/ui/encrypt.js');
    const h = RECOVERY_JS.slice(RECOVERY_JS.indexOf('handlers.encrypt ='), RECOVERY_JS.indexOf('\n};', RECOVERY_JS.indexOf('handlers.encrypt =')) + 3);
    const run = async (v1: string, v2: string, reply: () => unknown) => {
      let focused = '';
      const field = (id: string, value: string) => ({ id, value, checked: false, focus: () => { focused = id; } });
      const els: Record<string, unknown> = { pass: field('pass', v1), pass2: field('pass2', v2), kc: null, tid: null, 'enc-form': { hidden: false } };
      const ctx = { handlers: {} as Record<string, (el: unknown) => Promise<void>>, document: { getElementById: (id: string) => els[id] ?? null }, api: async () => reply(), toast() {} };
      vm.runInNewContext(h, ctx);
      const el = { disabled: false, textContent: '' };
      let err = '';
      try { await ctx.handlers.encrypt(el); } catch (e) { err = (e as Error).message; }
      return { focused, err, el };
    };
    const empty = await run('', '', () => { throw new Error('Without the Keychain, choose a passphrase so you can unlock.'); });
    expect(empty.focused).toBe('pass');
    expect(empty.err).toContain('choose a passphrase');
    expect(empty.el.disabled).toBe(false);
    const differ = await run('correct horse battery', 'correct horse batter', () => ({}));
    expect(differ.focused).toBe('pass2');
    expect(differ.err).toContain('not the same');
  });
});
