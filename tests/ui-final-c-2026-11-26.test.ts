// UX walk of the frozen build 8799c1a (2026-11-26, evidence-pack/ui-8799c1a/INDEX.md): the fixes asked for before the next build.
// Each block fails on 8799c1a.
//   F1. A Proofs decision (Allow, Deny, Deny always) kept its line for under a second before the reload took it away; it now outlives the
//       reload, in fixed words (a server's error text is shown in the toast, never kept).
//   F2. After Lock, "4 apps paused." while the simple view lists 2: the reply now says how many are an agent's lanes, and the message
//       and the Apps page say how many are shown only with Advanced features on.
//   F5. The connect sheet's "will never see" said "Password, key or Iron Chest item: a password, key or Iron Chest item".
//   F7. The phone consent page said "the Share tab"; the simple view calls that page Apps.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { page } from '../src/ui/layout.js';
import { renderConsent } from '../src/ui/oauth.js';
import { PRESETS } from '../src/connect/presets.js';
import { miniPage } from './helpers/mini-dom.js';
import { openPractice, type Practice } from './helpers/ui-pages.js';
import { mainColumn, wordsDrawn } from './helpers/html-view.js';
import os from 'node:os';
import { createGrant, pauseAllGrants, pauseAllGrantsCounted, resumeGrants } from '../src/connect/grants.js';
import { guardView, renderGuard } from '../src/ui/guard.js';
import { elements, find } from './helpers/html-view.js';
import { writeZip } from '../src/import/index.js';
import { prepareImportMany, type ImportReport } from '../src/import/report.js';
import { renderImport } from '../src/ui/import.js';
import { renderAsk, type AskView } from '../src/ui/ask.js';
import { runPage } from './helpers/page-vm.js';

const verifySrc = fs.readFileSync(path.resolve('src/ui/verify.ts'), 'utf8');
const slice = (src: string, start: string, end = '\n};') => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)) + end.length);

describe('F1. a Proofs decision keeps its line across the reload, in fixed words', () => {
  const run = async (code: string, call: string, reply: Record<string, unknown>) => {
    let kept = ''; const toasts: string[] = []; let reloads = 0;
    const ctx: Record<string, unknown> = { handlers: {}, api: async () => reply, reloadSaying: (m: string) => { kept = m; }, toast: (m: string) => toasts.push(m), setTimeout: (f: () => void) => f(), location: { reload: () => { reloads++; } }, backToSite: () => {} };
    vm.runInNewContext(code + ';' + call, ctx);
    await new Promise(r => setTimeout(r, 0));
    await new Promise(r => setTimeout(r, 0));
    return { kept, toasts, reloads };
  };
  it('Deny and Deny always keep their words; nothing reloads without them', async () => {
    const deny = await run(slice(verifySrc, 'handlers.deny =', '};') , 'handlers.deny({ dataset: { id: "q1" } })', {});
    expect(deny.kept).toBe('Denied. Nothing was sent.');
    expect(deny.reloads).toBe(0);
    const always = await run(slice(verifySrc, "handlers['deny-always'] =", '};'), "handlers['deny-always']({ dataset: { id: 'q1' } })", {});
    expect(always.kept).toBe('Denied. Nothing was sent, and this question is refused for you from now on.');
  });
  it('Allow keeps "Proven and sent."; a failure keeps fixed words and never the server\'s error text', async () => {
    const fn = slice(verifySrc, 'async function allow(el, always) {', '\n}');
    const ok = await run(fn, 'allow({ disabled: false, dataset: { id: "q1" } }, false)', { status: 'allowed' });
    expect(ok.kept).toBe('Proven and sent.');
    const rule = await run(fn, 'allow({ disabled: false, dataset: { id: "q1" } }, true)', { status: 'allowed', rule: true });
    expect(rule.kept).toBe('Proven and sent. From now on this question is answered for you.');
    const bad = await run(fn, 'allow({ disabled: false, dataset: { id: "q1" } }, false)', { status: 'error', error: 'Prover failed reading /Users/sam/.shrugbit/wallet.json' });
    expect(bad.toasts[0]).toContain('/Users/sam');
    expect(bad.kept).toBe('It could not be proven, so it was not sent.');
    expect(bad.kept).not.toMatch(/Users|wallet/);
  });
});

describe('F2. after Lock, the count says what the person sees', () => {
  type Dlg = { querySelectorAll(s: string): Array<{ click(): void }> };
  const lock = async (reply: Record<string, unknown>, adv: boolean) => {
    const m = miniPage(page({ title: 'Me', tab: 'me', nonce: 'n', body: '<h1>Me</h1>' }), { api: () => reply });
    if (adv) (m.doc as unknown as { documentElement: { className: string } }).documentElement.className = 'adv';
    m.doc.querySelector('.lock-btn[data-action=side-lock]')!.click();
    await m.settle();
    (m.doc as unknown as { modal: Dlg }).modal!.querySelectorAll('button')[0].click();
    await m.settle();
    return { kept: JSON.parse(m.storage.get('shrugbit-flash') ?? '{"msg":""}').msg as string, toast: m.doc.querySelector('#toast')?.textContent ?? '' };
  };
  it('the simple view says how many of the paused apps are shown only with Advanced features on; Advanced, which lists them all, does not', async () => {
    expect((await lock({ paused: 4, lanes: 2, locked: false }, false)).kept).toBe('4 apps paused (2 of them shown only with Advanced features on).');
    expect((await lock({ paused: 2, lanes: 2, locked: false }, false)).kept).toBe('2 apps paused (all shown only with Advanced features on).');
    expect((await lock({ paused: 4, lanes: 2, locked: false }, true)).kept).toBe('4 apps paused.');
    expect((await lock({ paused: 3, lanes: 0, locked: false }, false)).kept).toBe('3 apps paused.');
  });

  describe('on the practice vault (two apps and two lanes of one agent)', () => {
    let p: Practice;
    beforeAll(async () => { p = await openPractice(); }, 120_000);
    afterAll(async () => { await p?.close(); });
    it('the Lock reply counts the lanes it paused, and the Apps page says how many paused ones are lanes, in the simple view only', async () => {
      const r = await p.post('/api/panic', {});
      expect(r.status).toBe(200);
      expect(r.json.paused).toBe(4);
      expect(r.json.lanes).toBe(2);
      const share = (await p.get('/share')).text;
      const simple = wordsDrawn(mainColumn(share), 'simple').join(' ');
      expect(simple).toContain("2 of the paused ones are an agent's lanes, shown only with Advanced features on.");
      expect(wordsDrawn(mainColumn(share), 'advanced').join(' ')).not.toContain("an agent's lanes, shown only with Advanced");
    });
  });
});

describe('F2, referee on 8901b7d (C): the lanes are counted in the same loop and lock as the pause', () => {
  it('counts only the lanes it paused now: a lane already paused, and ordinary apps, are not counted as lanes', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lanes-'));
    try {
      const base = { kinds: ['about'], shares: ['personal'] } as const;
      createGrant({ vendor: 'Planner', ...base, kinds: [...base.kinds], shares: [...base.shares] }, root);
      const work = createGrant({ vendor: 'Muse', kinds: ['about'], shares: ['personal'], silos: ['work'], agent: 'Muse', lane: 'work' } as never, root).grant;
      createGrant({ vendor: 'Muse', kinds: ['about'], shares: ['personal'], silos: ['shopping'], agent: 'Muse', lane: 'shopping' } as never, root);
      expect(pauseAllGrants(root)).toBe(3);
      resumeGrants([work.id], root);
      expect(pauseAllGrantsCounted(root)).toEqual({ paused: 1, lanes: 1 });
      expect(pauseAllGrantsCounted(root)).toEqual({ paused: 0, lanes: 0 });
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});

describe('F7. the phone consent page names the page as the simple view does, and as Advanced does', () => {
  it('says the Apps page (Share in Advanced), never "the Share tab"', () => {
    for (const phone of [true, false]) {
      const html = renderConsent({ clientName: 'Pocket Helper', redirectHost: 'helper.example', kind: 'dcr', clientId: 'c', params: {}, presets: PRESETS.map(x => ({ ...x, remote: true })), phone }, 'n');
      expect(html).not.toContain('Share tab');
      expect(html).toContain('Change it any time in Apps (Share in Advanced).');
    }
    const lane = renderConsent({ clientName: 'Muse', redirectHost: 'muse.example', kind: 'dcr', clientId: 'c', params: {}, presets: PRESETS.map(x => ({ ...x, remote: true })), phone: true, lane: 'work' } as never, 'n');
    expect(lane).toContain('Set by the address it connected to.');
    expect(lane).toContain('Revoke it any time in Apps (Share in Advanced).');
  });
});

describe('AUDF1-3. Guard never says "Nothing waits for your OK." while an app waits for the person', () => {
  const emptyLines = (html: string) => find(elements(html), '.empty').map(e => e.text).filter(t => t.includes('Nothing waits for your OK.'));
  const withRoot = (f: (root: string) => void) => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-guard-empty-')); try { f(root); } finally { fs.rmSync(root, { recursive: true, force: true }); } };
  it('an app held for trying many numbers (the probes card, with its button to let it ask again): no "nothing waits" line', () => withRoot(root => {
    const v = { ...guardView(root, {}, false), probes: [{ app: 'Planner', grant: 'g1', code: 'c1', shown: 'Is my PIN #?', since: '2026-11-26T08:00:00.000Z', fillings: 61 }] };
    const html = renderGuard(v, 'n');
    expect(html).toContain('Planner');
    expect(emptyLines(html)).toEqual([]);
  }));
  it('an app held for guessing (its budget waits for a reset): no "nothing waits" line', () => withRoot(root => {
    const v = { ...guardView(root, {}, false), guessing: [{ server: 'Mail', since: '2026-11-26T08:00:00.000Z', lengths: [4] }] };
    expect(emptyLines(renderGuard(v, 'n'))).toEqual([]);
  }));
  it('with truly nothing waiting the line is there', () => withRoot(root => {
    expect(emptyLines(renderGuard(guardView(root, {}, false), 'n')).length).toBe(1);
  }));
});

describe('F4. after an import, one name per choice, no step number without its step, and a hint that is true', () => {
  const te = new TextEncoder();
  const chat = (name: string, text: string, i: number) => ({ uuid: `u${i}`, name, summary: '', created_at: '2026-09-01T10:00:00Z', updated_at: '2026-09-01T11:00:00Z', chat_messages: [{ uuid: `m${i}`, sender: 'human', text, content: [{ type: 'text', text }], created_at: '2026-09-01T10:00:00Z', attachments: [], files: [] }] });
  const zip = () => writeZip([{ path: 'conversations.json', data: te.encode(JSON.stringify([chat('Weekend plans', 'I like long hikes and quiet cafes on weekends.', 1), chat('Doctor visit', 'I take metformin for my type 2 diabetes.', 2)])) }, { path: 'users.json', data: te.encode('[]') }], { date: new Date('2026-09-01T00:00:00Z') });
  const report = (): ImportReport => JSON.parse(JSON.stringify(prepareImportMany([{ name: 'chats-export.zip', input: { zip: zip() } }]).report));
  async function markup(hosted = false) {
    const rep = report();
    const p = runPage(renderImport({ notes: 0, sorting: false, hosted }, 'n'), { path: '/import', api: (x: string) => (x === '/api/import/preview' ? { token: 't1', report: rep } : {}) });
    p.el('file-in').files = [{ name: 'chats-export.zip', size: 10 }];
    p.el('file-in').dispatchEvent({ type: 'change' });
    await p.settle();
    // "See everything" (the simple view) adds `show` to the report's three folded parts; the same here, and nothing else.
    const seen = String(p.el('report').innerHTML).replace(/<[a-z]+\b[^>]*\bid="full-[abc]"[^>]*>/g, tag => tag.replace(/class="([^"]*)"/, (_m, c) => `class="${c} show"`));
    return { m: seen, docs: rep.docs };
  }
  it('the simple view: "What is in your ..." with no "2.", the private save named "Keep it on this Mac" in both places, and the hint names it', async () => {
    const { m } = await markup();
    const simple = wordsDrawn(m, 'simple').join(' ');
    expect(simple).toContain('What is in your Claude export');
    expect(simple).not.toMatch(/\b2\. What is in/);
    expect(simple).not.toMatch(/Save (it|all \d+) as private notes/);
    expect(simple).toContain('"Keep it on this Mac" keeps all of it as private notes: no app reads any of it until you choose.');
    expect(simple).not.toContain('"Save" keeps all of it');
    expect((simple.match(/Keep it on this Mac/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
  it('on a Shrugbit hosted on a server, the private save says where it is kept: "Keep it on your server", never "on this Mac" (referee on 2570e0b)', async () => {
    const { m } = await markup(true);
    const simple = wordsDrawn(m, 'simple').join(' ');
    expect(simple).toContain('Keep it on your server');
    expect(simple).toContain('"Keep it on your server" keeps all of it as private notes');
    expect(simple).not.toContain('on this Mac');
  });
  it('Advanced keeps its numbered steps and the exact count on the private save', async () => {
    const { m, docs } = await markup();
    const adv = wordsDrawn(m, 'advanced').join(' ');
    expect(adv).toContain('2. What is in your Claude export');
    expect(adv).toContain(docs === 1 ? 'Save it as private notes' : `Save all ${docs} as private notes`);
  });
});

describe('F6. Ask has one main action in the simple view', () => {
  const view = (o: Partial<AskView> = {}): AskView => ({ reachable: true, endpointUrl: 'http://127.0.0.1:11434', endpointLocal: true, embedModel: 'm', notesModel: 'g', installed: [], loaded: [], chunks: 0, noted: 0, files: 5, lastRun: null, running: false, sampleLoaded: false, practice: false, sensitive: [], ...o } as AskView);
  const drawnPrimaries = (html: string, v: 'simple' | 'advanced') => elements(html).filter(e => e.tag === 'button' && e.classes.includes('primary') && !(v === 'simple' ? e.foldedInSimple : e.foldedInAdvanced)).map(e => e.text);
  it('before the first run: the simple view draws one filled button, Ask, and says in plain words what the other does', () => {
    const html = renderAsk(view(), 'n');
    expect(drawnPrimaries(html, 'simple')).toEqual(['Ask']);
    const simple = wordsDrawn(mainColumn(html), 'simple').join(' ');
    expect(simple).toContain('Find notes by meaning too');
    expect(simple).toContain('Ask finds your notes by their words now. Press the button once and it finds them by meaning too. It runs on this Mac.');
    expect(simple).toContain('Turn this on');
    expect(simple).not.toContain('Local AI');
  });
  it('Advanced is as before: "Local AI", its filled "Understand my notes", and the same words', () => {
    const html = renderAsk(view(), 'n');
    const adv = wordsDrawn(mainColumn(html), 'advanced').join(' ');
    expect(adv).toContain('Local AI');
    expect(adv).toContain('Not run yet. Your notes are only searched by keyword until you press the button.');
    expect(drawnPrimaries(html, 'advanced')).toContain('Understand my notes');
  });
  it('with the model on another machine, the card never says "It runs on this Mac."; it names the machine and what is sent (referee on 2570e0b)', () => {
    const html = renderAsk(view({ endpointLocal: false, endpointUrl: 'http://192.168.1.20:11434' }), 'n');
    const simple = wordsDrawn(mainColumn(html), 'simple').join(' ');
    expect(simple).not.toContain('It runs on this Mac.');
    expect(simple).toMatch(/It uses \S+, a machine you allowed; your shareable notes are sent there\./);
    expect(simple).toContain('192.168.1.20');
    expect(wordsDrawn(mainColumn(renderAsk(view(), 'n')), 'simple').join(' ')).toContain('It runs on this Mac.');
  });
  it('the sample notes message names neither button, and outlives its reload', () => {
    const src = fs.readFileSync(path.resolve('src/ui/ask.ts'), 'utf8');
    const h = src.slice(src.indexOf("handlers['sample-load'] ="), src.indexOf('\n', src.indexOf("handlers['sample-load'] =")));
    expect(h).toContain("reloadSaying('Added ' + r.added + ' sample notes. Now turn on finding them by meaning.')");
    expect(h).not.toContain('Understand my notes');
    expect(h).not.toContain('setTimeout');
  });
  it('both buttons start the same thing, and both are off when the model cannot', () => {
    const off = renderAsk(view({ embedModel: null as never }), 'n');
    const btns = elements(off).filter(e => e.attrs['data-action'] === 'understand');
    expect(btns.length).toBe(2);
    for (const b of btns) expect('disabled' in b.attrs).toBe(true);
  });
});
