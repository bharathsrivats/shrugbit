// Referee on 6be7bca (2026-11-26): a Shrugbit hosted on a server never tells the person their notes stay "on this Mac". The Ask page is
// drawn with `hosted` from the server and says "your server" where a Mac install says "this Mac". Tested on a hosted server (a sealed
// made-up vault behind the HTTPS front door, signed in), the way a person on that install sees it.
import { describe, it, expect, afterAll } from 'vitest';
import { cleanup, hosted, req, signIn } from './helpers/fix-hosted.js';
import { renderAsk, type AskView } from '../src/ui/ask.js';
import { ROUTES } from './helpers/ui-pages.js';
import { renderingFor, here, onServer } from '../src/ui/where.js';

afterAll(() => cleanup());

const shown = (html: string) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the Ask page on a hosted server', () => {
  it('signed in, the served page never says "this Mac", in its words or in the lines its script shows', async () => {
    const { port } = await hosted('ask-hosted');
    const owner = await signIn(port);
    expect(owner.status).toBeLessThan(400);
    const r = await req(port, 'GET', '/ask', { cookie: owner.cookie, headers: { Accept: 'text/html' } });
    expect(r.status).toBe(200);
    expect(r.text).toContain('Ask your notes');
    expect(r.text).not.toContain('this Mac');
    expect(shown(r.text)).not.toContain('this Mac');
  }, 120_000);
});

describe('renderAsk words, hosted and on a Mac', () => {
  const view = (o: Partial<AskView> = {}): AskView => ({ reachable: true, endpointUrl: 'http://127.0.0.1:11434', endpointLocal: true, embedModel: 'm', notesModel: 'g', installed: [], loaded: ['g'], chunks: 0, noted: 0, files: 5, lastRun: null, running: false, sampleLoaded: false, practice: false, sensitive: [], ...o } as AskView);
  it('hosted: "your server" in every place a Mac install says "this Mac", answers on or off, model running or not', () => {
    for (const o of [{ answersOn: false }, { answersOn: true }, { reachable: false, modelError: 'refused' }] as Partial<AskView>[]) {
      // The sidebar's brand line is swapped by the server for a hosted install (server.ts, BRAND_LINE), so it is taken out here;
      // the served test above checks the whole page.
      const html = renderAsk(view({ hosted: true, ...o }), 'n').replace('Your private vault, on this Mac', '');
      expect(html, JSON.stringify(o)).not.toContain('this Mac');
      expect(html, JSON.stringify(o)).toContain('your server');
    }
  });
  it('on a Mac the words are as before', () => {
    const html = renderAsk(view({ answersOn: true }), 'n');
    expect(html).toContain('Nothing leaves this Mac.');
    expect(html).toContain('Your own AI, on this Mac.');
    expect(html).toContain('Thinking on this Mac...');
  });
});

describe('the guard: no page of a hosted Shrugbit says "this Mac", in either view (src/ui/where.ts)', () => {
  it('every page the app serves, signed in, the simple view and Advanced, the whole page (its scripts included)', async () => {
    const { port } = await hosted('every-page');
    const owner = await signIn(port);
    const found: string[] = [];
    let pages = 0;
    for (const adv of [false, true]) {
      const r = await req(port, 'POST', '/api/display/advanced', { cookie: owner.cookie, body: { on: adv } });
      expect(r.status).toBe(200);
      for (const route of [...ROUTES, '/report']) {
        const res = await req(port, 'GET', route, { cookie: owner.cookie, headers: { Accept: 'text/html' } });
        expect(res.status, `${adv ? 'Advanced' : 'simple'} ${route}`).toBe(200);
        pages++;
        for (const m of res.text.matchAll(/.{0,60}(?:this Mac|Mac Mac|server Mac|\$\{here\(\)|\$\{onServer\().{0,30}/g)) found.push(`${adv ? 'Advanced' : 'simple'} ${route}: ${m[0].trim()}`);
      }
    }
    expect(pages).toBe(2 * (ROUTES.length + 1));
    expect(found).toEqual([]);
  }, 180_000);
  it('the place is read only while a page is drawn, and a Mac stays a Mac', () => {
    expect([onServer(), here()]).toEqual([false, 'this Mac']);
    expect(renderingFor('server', () => [onServer(), here()])).toEqual([true, 'your server']);
    expect([onServer(), here()]).toEqual([false, 'this Mac']);
    expect(() => renderingFor('server', () => { throw new Error('x'); })).toThrow('x');
    expect(onServer()).toBe(false);
  });
});

describe('the where-it-runs words read right on a Mac too, and the consent page and the plain error words follow them (referee on 605e297)', () => {
  it('Iron Chest on a Mac install (the practice vault): no doubled place word, "this Mac" where it is true', async () => {
    const { openPractice } = await import('./helpers/ui-pages.js');
    const p = await openPractice();
    try {
      for (const adv of [false, true]) {
        await p.post('/api/display/advanced', { on: adv });
        const t = (await p.get('/chest')).text;
        expect(t, adv ? 'Advanced' : 'simple').not.toMatch(/Mac Mac|server Mac|your server|\$\{here\(\)|\$\{onServer\(/);
        // The page's words since 52f6cb2 (control 255): the app's own typed words are read by the model on this Mac.
        expect(t).toContain('are read as typed by the model on this Mac');
        expect(t).toContain('a model off this Mac gets no app question');
      }
    } finally { await p.close(); }
  }, 120_000);
  it('the phone consent page, with an answers-only preset among its choices, says "your server" when hosted and "this Mac" on a Mac', async () => {
    const { renderConsent } = await import('../src/ui/oauth.js');
    const { PRESETS } = await import('../src/connect/presets.js');
    const presets = PRESETS.map(x => ({ ...x, remote: true }));
    expect(presets.some(x => x.mode === 'answers')).toBe(true);
    const draw = () => renderConsent({ clientName: 'Pocket Helper', redirectHost: 'helper.example', kind: 'dcr', clientId: 'c', params: {}, presets, phone: true }, 'n');
    const onServer = renderingFor('server', draw);
    expect(onServer).not.toMatch(/this Mac|Mac Mac|server Mac|\$\{here\(\)/);
    expect(onServer).toContain('written by a small model on your server');
    expect(draw()).toContain('written by a small model on this Mac');
  });
  // Round 72 (e2346bf): the served guard above saw "It runs only on this Mac" on Start only because that run's model server did
  // not answer; on a machine where it answers the card is not drawn, so the card's words are checked here in every state it has.
  it('Start\'s local-model card, whatever the model server says, names the place it runs: "your server" hosted, "this Mac" on a Mac', async () => {
    const { renderWelcome } = await import('../src/ui/welcome.js');
    const down = [{ name: 'Ollama', ok: false, detail: 'Ollama: connection refused' }] as never;
    for (const sorter of ['unknown', down] as const) {
      const draw = () => renderWelcome({ notes: 0, sorter }, 'n');
      const hostedPage = renderingFor('server', draw);
      expect(hostedPage).toContain('One step left: the local model');
      expect(hostedPage).not.toMatch(/this Mac|Mac Mac|server Mac|\$\{here\(\)/);
      expect(hostedPage).toContain('It runs only on your server.');
      expect(draw()).toContain('It runs only on this Mac.');
    }
  });
  it('the plain words for raw errors name no place, so they are true on a server too', async () => {
    const { inPlainWords } = await import('../src/ui/plain-errors.js');
    for (const raw of ['embedding failed (500)', 'the local model failed (503)', 'embedding returned the wrong number of vectors', 'file is not a database']) {
      expect(inPlainWords(raw), raw).not.toMatch(/this Mac|your server/);
    }
  });
});
