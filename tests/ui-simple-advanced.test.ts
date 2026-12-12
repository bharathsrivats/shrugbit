// The simple view and "Advanced features" (the maintainer's order: the everyday pages say little and do everything; counter and rarely used button sits behind one switch).
//
// What these tests hold:
// 1. The default is the simple view.
// 2. The switch is kept with the vault's settings and survives a restart; only a yes or a no changes it, only from the app's own pages.
// 3. A setting that cannot be read gives the simple view.
// 4. The switch changes only what is drawn: the same page is sent either way, and nothing but the page renderer reads the setting.
// 5. What is never folded in the simple view: every warning, refusal and error; what is shared and with whom at a decision; the
// Iron Chest's promise; what apps read today (with the way to the full log); the lock; the switch itself. Pages with no switch
// (unlock, sign-in, panic, the phone pages, the consent page) fold nothing at all.
// 6. The advanced view still says everything each page said before there were two views.
// 7. The simple view's navigation: the five parts, Ask and Apps, one word each; the marks beside them are read from the vault.
// 8. No page asks another computer for anything.
// What a page's own script draws after loading (the Iron Chest's list, the review cards, the import report) is not markup the
// server sent, so these tests cannot see it; that part is checked in a real browser (a working note kept outside this repository, the evidence run).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { addItem } from '../src/context/vault.js';
import { advancedOn, setAdvanced } from '../src/ui/display.js';
import { page, PARTS, withAdvanced, moreMenu, HTML_OPEN } from '../src/ui/layout.js';
import { renderUnlock, renderLogin, renderPanic } from '../src/ui/vault.js';
import { renderPublicClosed, renderFaceIdEnroll } from '../src/ui/phone.js';
import { renderOAuthError } from '../src/ui/oauth.js';
import { renderSetup, renderSetupClosed } from '../src/ui/setup.js';
import { renderWelcome } from '../src/ui/welcome.js';
import { normalise, pageBody } from '../scripts/build-tour-site.js';
import { allPages, openPractice, type Practice } from './helpers/ui-pages.js';
import { elements, find, missingInOrder, read, wordsDrawn, type Seen } from './helpers/html-view.js';
import { freePort } from './helpers/ports.js';

const made: string[] = [];
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const call = (port: number, method: string, p: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; text: string }>((resolve, reject) => {
  const raw = body === undefined ? '' : JSON.stringify(body);
  const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { Host: `localhost:${port}`, ...(body === undefined ? {} : { Origin: `http://localhost:${port}`, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(raw)) }), ...headers } },
    res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t })); });
  r.on('error', reject); if (raw) r.write(raw); r.end();
});
async function serve(root: string): Promise<{ port: number; close(): Promise<void> }> {
  const port = await freePort();
  const s = createUiServer({ port, mcpPort: port + 1, root }); servers.push(s);
  await new Promise<void>(r => s.listen(port, '127.0.0.1', () => r()));
  return { port, close: () => new Promise<void>(r => s.close(() => r())) };
}
const newVault = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ui-simple-')); made.push(root); addItem({ kind: 'note', text: 'I paint watercolour harbours on weekends.', share: 'personal' }, root); return root; };
const rootTag = (html: string) => /<html[^>]*>/.exec(html)?.[0] ?? '';
const SIMPLE = '<html lang="en">';
const ADVANCED = '<html lang="en" class="adv">';

describe('1. the default is the simple view', () => {
  it('a page drawn without the server is the simple view, and carries the switch, off', () => {
    const html = page({ title: 't', tab: 'me', body: '<p>x</p>', nonce: 'n' });
    expect(rootTag(html)).toBe(SIMPLE);
    expect(HTML_OPEN).toBe(SIMPLE);
    expect(html).toContain('<input type="checkbox" role="switch" data-adv-switch aria-checked="false">');
    expect(html).toContain('<span class="sw-text">Advanced features</span>');
  });
  it('a vault that never chose is the simple view, on every page the server sends', async () => {
    const root = newVault();
    expect(advancedOn(root)).toBe(false);
    const s = await serve(root);
    for (const p of ['/', '/me', '/share', '/chest', '/vault']) expect(rootTag((await call(s.port, 'GET', p)).text), p).toBe(SIMPLE);
  });
});

describe('2. the switch is kept with the vault and survives a restart', () => {
  it('on: every page is the advanced view; the choice is a small file in the vault folder; a new server on the same vault still has it; off again: the simple view', async () => {
    const root = newVault();
    const first = await serve(root);
    const on = await call(first.port, 'POST', '/api/display/advanced', { on: true });
    expect(on.status).toBe(200);
    expect(JSON.parse(on.text)).toEqual({ advanced: true });
    for (const p of ['/', '/me', '/share']) expect(rootTag((await call(first.port, 'GET', p)).text), p).toBe(ADVANCED);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'display.json'), 'utf8'))).toEqual({ v: 1, advanced: true });
    await first.close();
    const second = await serve(root);
    expect(rootTag((await call(second.port, 'GET', '/me')).text)).toBe(ADVANCED);
    expect(advancedOn(root)).toBe(true);
    const off = await call(second.port, 'POST', '/api/display/advanced', { on: false });
    expect(JSON.parse(off.text)).toEqual({ advanced: false });
    expect(rootTag((await call(second.port, 'GET', '/me')).text)).toBe(SIMPLE);
    await second.close();
    const third = await serve(root);
    expect(rootTag((await call(third.port, 'GET', '/me')).text)).toBe(SIMPLE);
  });
  it('only a yes or a no changes it: anything else is refused and nothing changes', async () => {
    const root = newVault();
    const s = await serve(root);
    for (const bad of [{ on: 'true' }, { on: 1 }, {}, { advanced: true }, { on: null }]) {
      expect((await call(s.port, 'POST', '/api/display/advanced', bad)).status, JSON.stringify(bad)).toBe(400);
      expect(advancedOn(root)).toBe(false);
    }
  });
  it('only the app\'s own pages can change it: a request from another site is refused', async () => {
    const root = newVault();
    const s = await serve(root);
    expect((await call(s.port, 'POST', '/api/display/advanced', { on: true }, { Origin: 'https://stranger.example' })).status).toBe(403);
    expect(advancedOn(root)).toBe(false);
    expect((await call(s.port, 'GET', '/api/display/advanced')).status).not.toBe(200);
  });
});

describe('3. a setting that cannot be read gives the simple view', () => {
  const cases: Array<[string, (file: string) => void]> = [
    ['not JSON', f => fs.writeFileSync(f, 'advanced=yes')],
    ['an empty file', f => fs.writeFileSync(f, '')],
    ['half a file (a write cut short)', f => fs.writeFileSync(f, '{"v":1,"advanc')],
    ['the word "true" instead of a yes', f => fs.writeFileSync(f, '{"v":1,"advanced":"true"}')],
    ['a number instead of a yes', f => fs.writeFileSync(f, '{"v":1,"advanced":1}')],
    ['a format this version does not know', f => fs.writeFileSync(f, '{"v":2,"advanced":true}')],
    ['a list', f => fs.writeFileSync(f, '[true]')],
    ['the word null', f => fs.writeFileSync(f, 'null')],
    ['a folder where the file should be', f => fs.mkdirSync(f)],
  ];
  it.each(cases)('%s', async (_name, spoil) => {
    const root = newVault();
    setAdvanced(true, root);
    expect(advancedOn(root)).toBe(true);
    const file = path.join(root, 'display.json');
    fs.rmSync(file, { recursive: true, force: true });
    spoil(file);
    expect(advancedOn(root)).toBe(false);
    const s = await serve(root);
    const r = await call(s.port, 'GET', '/me');
    expect(r.status).toBe(200);
    expect(rootTag(r.text)).toBe(SIMPLE);
  });
  it('a file this account may not read', async () => {
    if (process.getuid?.() === 0) return; // an administrator reads every file
    const root = newVault();
    setAdvanced(true, root);
    fs.chmodSync(path.join(root, 'display.json'), 0o000);
    try { expect(advancedOn(root)).toBe(false); } finally { fs.chmodSync(path.join(root, 'display.json'), 0o600); }
  });
});

describe('4. the switch changes only what is drawn', () => {
  it('the same page is sent either way: only the mark on its root differs', async () => {
    const root = newVault();
    const s = await serve(root);
    const fixed = (t: string) => normalise(t).replace(/'nonce-[^']*'/g, '');
    for (const p of ['/me', '/share', '/vault', '/chest', '/guard', '/ledger']) {
      await call(s.port, 'POST', '/api/display/advanced', { on: false });
      const simple = fixed((await call(s.port, 'GET', p)).text);
      await call(s.port, 'POST', '/api/display/advanced', { on: true });
      const advanced = fixed((await call(s.port, 'GET', p)).text);
      expect(rootTag(advanced), p).toBe(ADVANCED);
      expect(advanced.replace(ADVANCED, SIMPLE) === simple, `${p}: the two views are the same page`).toBe(true);
    }
  });
  it('withAdvanced marks the root and nothing else, whatever the page holds', () => {
    const html = page({ title: 't', tab: 'me', body: '<p>&lt;html lang="en"&gt; in a note</p>', nonce: 'n' });
    const on = withAdvanced(html, true);
    expect(rootTag(on)).toBe(ADVANCED);
    expect(on.replace(ADVANCED, SIMPLE)).toBe(html);
    expect(withAdvanced(html, false)).toBe(html);
  });
  it('nothing but the page renderer reads the setting: no gate, log, connection or export asks whether it is on', () => {
    const readers: string[] = [];
    const walk = (dir: string) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f); else if (e.name.endsWith('.ts') && /\b(advancedOn|setAdvanced|withAdvanced)\(/.test(fs.readFileSync(f, 'utf8'))) readers.push(path.relative(path.resolve('src'), f)); } };
    walk(path.resolve('src'));
    expect(readers.sort()).toEqual(['server.ts', 'ui/display.ts', 'ui/layout.ts']);
    const server = fs.readFileSync(path.resolve('src/server.ts'), 'utf8');
    expect(server.match(/\badvancedOn\(/g)?.length, 'read once, where a page is sent').toBe(1);
    expect(server).toContain('body = withAdvanced(body, !stranger && advancedOn(root));');
    expect(server.match(/\bsetAdvanced\(/g)?.length, 'written by the one route the switch calls').toBe(1);
  });
});

// The classes and roles of anything that warns, refuses or reports a fault. None may be folded in the simple view.
const WARNS = ['.pill-bad', '.chip-no', '.pill-warn', '.notice', '.bad', '.warn', '[role=alert]', '[role=status]'];
/** The one red stamp that is not about the person's data: the Start page's drawn example of what an import finds, folded with the picture it is part of. */
const isStartExample = (e: Seen) => e.parents.some(p => p.classes.includes('art') && p.attrs['aria-label'] === 'An example of what an import finds');
// The two places a notice waits behind a fold: the stamps of the connect form not yet opened, and the line of the Add-a-lane form that the page's script shows only when that form is in use (hidden until then).
const inConnectForm = (e: Seen) => e.parents.some(p => p.attrs.id === 'grant-part') || e.attrs.id === 'lane-pooling';
const foldedWarnings = (html: string) => { const els = elements(html); return WARNS.flatMap(sel => find(els, sel)).filter(e => e.foldedInSimple && !isStartExample(e) && !inConnectForm(e)).map(e => `<${e.tag} class="${e.classes.join(' ')}"> ${e.text.slice(0, 80)}`); };

describe('5. what the simple view never folds', () => {
  let p: Practice;
  let pages: Record<string, string>;
  beforeAll(async () => { p = await openPractice(); pages = await allPages(p); }, 120_000);
  afterAll(async () => { await p?.close(); });

  it('the practice vault is in the simple view, with something on every page to judge', () => {
    for (const [route, html] of Object.entries(pages)) expect(rootTag(html), route).toBe(SIMPLE);
    expect(Object.keys(pages).length).toBe(21);
    expect(pages['/share']).toContain('asks to read more');
    expect(pages['/guard']).toContain('Waiting for your OK');
    expect(pages['/verify']).toContain('Maple &amp; Pine');
  });
  it('no warning, refusal, error or status message is folded, on any page', () => {
    for (const [route, html] of Object.entries(pages)) expect(foldedWarnings(html), route).toEqual([]);
  });
  it('the one folded red stamp is the Start page\'s drawn example, and it is only there', () => {
    const els = elements(pages['/']);
    const example = find(els, '.pill-bad').filter(isStartExample);
    expect(example.map(e => e.text)).toEqual(['Never shared']);
    for (const [route, html] of Object.entries(pages)) if (route !== '/') expect(WARNS.flatMap(sel => find(elements(html), sel)).filter(isStartExample), route).toEqual([]);
  });
  it('every page says what apps read today, with the way to the full log, and none of it is folded', () => {
    for (const [route, html] of Object.entries(pages)) {
      const status = find(elements(html), '.status');
      expect(status.length, route).toBeGreaterThan(0);
      for (const s of status) expect(s.foldedInSimple, route).toBe(false);
      expect(status.some(s => /^Today: \d+ reads? by /.test(s.text) || s.text.startsWith('Nothing has left this device today.')), route).toBe(true);
      const link = elements(html).find(e => e.tag === 'a' && e.attrs.href === '/ledger' && e.parents.some(x => x.classes.includes('status')));
      expect(link && !link.foldedInSimple, `${route}: the link to the Ledger`).toBe(true);
    }
  });
  it('every page has the switch and the lock, drawn in the simple view', () => {
    for (const [route, html] of Object.entries(pages)) {
      const els = elements(html);
      const sw = find(els, '[data-adv-switch]');
      expect(sw.length, route).toBeGreaterThan(0);
      expect(sw.every(e => !e.foldedInSimple), `${route}: the switch`).toBe(true);
      const lock = find(els, '[data-action=side-lock]').filter(e => !e.foldedInSimple);
      expect(lock.map(e => e.text), `${route}: the lock`).toEqual(['Lock']);
      // The lock still asks first, now in the page (askFirst, layout.ts; the browser's own question
      // only where a dialog cannot be shown), and names the page as the person sees it: Apps in the simple view, Share with Advanced on
      // (tests/ui-final-b.test.ts block 4 checks both).
      expect(html).toContain("askFirst('Pause every connected app now, and lock the vault if encryption is on? Nothing is deleted; you can resume the apps on the Apps page.', 'Pause and lock')");
    }
  });
  it('Start: the main action is bringing or pasting your history, with or without notes; opening the notes and the sample are in More', () => {
    for (const html of [pages['/'], renderWelcome({ notes: 0 }, 'n')]) {
      const els = elements(html);
      const row = find(els, '.actions')[0];
      expect(row && !row.foldedInSimple).toBe(true);
      const main = els.filter(e => e.parents[e.parents.length - 1] === row && e.tag === 'a');
      expect(main.map(e => [e.text, e.attrs.href, e.classes.includes('btn-primary')])).toEqual([['Bring my AI history', '/import', true], ['Paste what ChatGPT remembers', '/import#memory', false]]);
      const more = els.filter(e => e.parents.some(p => p.classes.includes('more-list')) && e.parents.includes(row)).map(e => e.text);
      expect(more).toContain('Try it with sample notes');
    }
    const more = elements(pages['/']).filter(e => e.parents.some(p => p.classes.includes('more-list'))).map(e => e.text);
    expect(more[0]).toBe('Open my 5 notes');
  });
  it('Apps: an app asking for more is shown in full, with its own words, what it asks for, how long, and every answer', () => {
    const els = elements(pages['/share']);
    const card = find(els, '#asks')[0];
    expect(card && !card.foldedInSimple).toBe(true);
    const inside = els.filter(e => e.parents.includes(card));
    expect(inside.filter(e => e.foldedInSimple).map(e => e.text)).toEqual([]);
    expect(card.text).toContain('Planner asks to read more');
    expect(card.text).toContain('I could plan your meetings around your work calendar if I could read your work notes.');
    expect(card.text).toContain('It keeps whatever it reads in that time, even after the date.');
    expect(inside.filter(e => e.attrs['data-action'] === 'ask-answer').map(e => e.attrs['data-decision'])).toEqual(['yes', 'not-now', 'never']);
    // In the simple view it is the first thing on the page (the one decision there), and nothing else says it twice.
    expect(pages['/share']).toContain('html:not(.adv) .apps-flow > #asks { order: -1; }');
    expect(find(els, '.apps-flow')[0].parents.length).toBeGreaterThan(0);
    expect(els.filter(e => e.classes.includes('notice') && e.text.includes('asks to read more') && !e.parents.includes(card))).toEqual([]);
  });
  it('Apps: each connected app keeps its name, what it may read, its status and Revoke; what it would get is shown before a connection is made', () => {
    const html = pages['/share'];
    const els = elements(html);
    const table = find(els, '.apps-table')[0];
    expect(table && !table.foldedInSimple).toBe(true);
    const cells = els.filter(e => e.tag === 'td' && e.parents.includes(table) && !e.foldedInSimple);
    expect(cells.length, 'name, gets, reads, status and the button, per app').toBeGreaterThanOrEqual(10);
    expect(cells.some(e => /notes marked personal · \d of \d+ areas of your life/.test(e.text))).toBe(true);
    expect(find(els, '[data-action=revoke]').some(e => !e.foldedInSimple)).toBe(true);
    // The form that makes a connection is folded until a person starts one (a chip, or "Connect another kind of app" in More): then
    // all of it opens at once and nothing inside is folded twice. Its amber stamps ("off unless you turn it on", beside each private
    // area) label fields of a form that is not offered yet; they are the one place a stamp waits behind a fold (decision D-UI6).
    const part = find(els, '#grant-part')[0];
    expect(part.classes).toContain('adv');
    const inForm = els.filter(e => e.parents.includes(part));
    expect(inForm.filter(e => e.classes.includes('adv')).map(e => e.text), 'nothing folded inside the form once it is open').toEqual([]);
    expect(inForm.filter(e => e.classes.includes('pill-warn')).map(e => e.text)).toEqual(Array(4).fill('off unless you turn it on'));
    expect(part.text).toContain('What it can read');
    expect(part.text).toContain('Private: never. Anything that looks like a password or key: never.');
    expect(part.text).toContain('Preview what it would get');
    expect(html).toContain("showPart(document.getElementById('grant-part'));");
    expect(find(els, '.more-list')[0].text).toContain('Connect another kind of app');
    expect(els.some(e => e.attrs['data-reveal'] === '#grant-part')).toBe(true);
    // What the form answers with (the preview, the key shown once) sits outside the fold.
    for (const id of ['scope-preview', 'token-box', 'cloud-note']) expect(find(els, `#${id}`)[0]?.foldedInSimple, id).toBe(false);
  });
  it('Iron Chest: the promise that nothing is read out of it stays, with the words an app types, and so does the way to turn encryption on', () => {
    const els = elements(pages['/chest']);
    const promise = els.find(e => e.tag === 'p' && e.text.includes('Nothing in the chest is ever read out of it into an app, a model or an export.') && e.text.includes('are read as typed by the model on this Mac') && !e.foldedInSimple);
    expect(promise, 'the promise is drawn in the simple view').toBeTruthy();
    for (const id of ['chest-problem', 'sealed-card', 'add-card', 'items']) expect(find(els, `#${id}`)[0]?.foldedInSimple, id).toBe(false);
    // The Keychain trade-off beside the choice is part of the decision to encrypt: not folded.
    expect(find(els, '#enc-form')[0].foldedInSimple).toBe(false);
    expect(els.filter(e => e.parents.some(x => x.attrs.id === 'enc-form') && e.foldedInSimple)).toEqual([]);
    // Something stopped at the door is a refusal: the page's script takes the fold off the card whenever there is one.
    expect(pages['/chest']).toContain("$('incidents-card').classList.toggle('adv', !v.incidents.length);");
  });
  it('Proofs: a waiting question is shown in full with every answer; the preview label stays', () => {
    const els = elements(pages['/verify']);
    const answers = els.filter(e => ['allow', 'allow-always', 'deny', 'deny-always'].includes(e.attrs['data-action'] ?? ''));
    // "from now on" is offered only when the question allows it; allow and deny are always there.
    expect(answers.map(e => e.attrs['data-action'])).toEqual(expect.arrayContaining(['allow', 'deny']));
    expect(answers.every(e => !e.foldedInSimple)).toBe(true);
    const card = answers[0].parents.filter(x => x.classes.includes('card')).pop()!;
    expect(card.foldedInSimple).toBe(false);
    expect(els.filter(e => e.parents.includes(card) && e.foldedInSimple).map(e => e.text)).toEqual([]);
    expect(card.text).toContain('Maple & Pine');
    expect(find(els, '.preview-note').every(e => !e.foldedInSimple)).toBe(true);
    expect(find(elements(pages['/wishlist']), '.preview-note').every(e => !e.foldedInSimple)).toBe(true);
  });
  it('Guard: an address waiting for an OK keeps its approve button and the sentence that says what approving does', () => {
    const els = elements(pages['/guard']);
    const card = find(els, '#waiting')[0];
    expect(card && !card.foldedInSimple).toBe(true);
    expect(card.text).toContain('drop@evil.example');
    expect(els.filter(e => e.parents.includes(card) && e.attrs['data-action'] === 'guard-approve-everywhere' && !e.foldedInSimple).length).toBe(1);
    const said = els.filter(e => e.parents.includes(card) && e.tag === 'p' && !e.foldedInSimple).map(e => e.text).join(' ');
    // Allow once covers only the tool that tried (control 224); the sentence names the choice that covers every tool.
    expect(said).toContain('Approving the address for good lets every tool Guard protects send there.');
    expect(said).toContain('Approve only what you know is right.');
  });
  it('Notes: a note nobody reviewed keeps its stamp, a secret keeps its red stamp, and each note keeps its sharing choice and Remove', () => {
    const els = elements(pages['/me']);
    const items = find(els, '.v-item');
    expect(items.length).toBe(5);
    for (const item of items) {
      const inside = els.filter(e => e.parents.includes(item) && !e.foldedInSimple);
      expect(inside.some(e => e.tag === 'select' && e.attrs['data-action'] === 'set-share'), 'sharing choice').toBe(true);
      expect(inside.some(e => e.attrs['data-action'] === 'trash' && /^Remove /.test(e.attrs['aria-label'] ?? '')), 'remove').toBe(true);
    }
    // Removing is one press with its way back in the same place, in either view (the page's own script).
    expect(pages['/me']).toContain('<span>Moved to the Trash.</span> <button type="button" data-action="untrash"');
    const src = fs.readFileSync(path.resolve('src/ui/me.ts'), 'utf8');
    expect(src).toContain(`: '<span class="pill share-private">private, not reviewed</span>';`);
    expect(src).toContain(`<span class="pill pill-bad" title="Looks like a password, key or card number. It is never shared through any connection.">secret: never shared</span>`);
    expect(src).not.toMatch(/pill-bad[^"]*\badv\b|adv[^"]*pill-bad/);
  });
  it('Settings (the Vault page): the lock state is drawn, and so is the same switch', () => {
    const els = elements(pages['/vault']);
    const state = find(els, '#enc-state')[0];
    expect(state && !state.foldedInSimple).toBe(true);
    expect(state.text).toMatch(/^(on|off)$/);
    const card = find(els, '#display-card')[0];
    expect(card && !card.foldedInSimple).toBe(true);
    expect(els.filter(e => e.parents.includes(card) && 'data-adv-switch' in e.attrs).length).toBe(1);
    expect(card.text).toContain('It changes what is drawn, never what is shared, checked or logged.');
  });
  it('a check of this Mac that needs the person ("not yet") is drawn; only the ones that are fine fold', () => {
    const src = fs.readFileSync(path.resolve('src/ui/vault.ts'), 'utf8');
    expect(src).toContain("<div class=\"row${r.state === 'ok' ? ' adv' : ''}\" data-check=");
  });
  it('pages with no switch fold nothing: locked, sign-in, panic, the phone pages, a connection error; and the consent page marks nothing', () => {
    const bare = [renderPublicClosed('closed', 'n'), renderPublicClosed('locked', 'n'), renderFaceIdEnroll(null, 'n'), renderFaceIdEnroll({ name: 'Phone' }, 'n'), renderOAuthError('That did not work.', 'n', { bare: true })];
    for (const html of bare) {
      expect(rootTag(html)).toBe(ADVANCED); // drawn in full, always: there is no switch to turn
      expect(elements(html).filter(e => e.classes.includes('adv') || e.classes.includes('basic')).map(e => e.tag)).toEqual(['html']);
      expect(html).not.toContain('role="switch"');
    }
    const locked = [renderUnlock({ encrypted: true, unlocked: false, methods: ['passphrase'], state: 'encrypted' } as never, 'n'), renderUnlock({ encrypted: true, unlocked: false, methods: [], id: 'missing', state: 'encrypted' } as never, 'n'), renderLogin('n'), renderPanic('n')];
    for (const html of [...locked, renderSetup('n'), renderSetupClosed('no-code', 'vault.example', 'n'), renderOAuthError('That did not work.', 'n')]) {
      const body = pageBody(html);
      expect(elements(body).filter(e => e.foldedInSimple || e.foldedInAdvanced).map(e => `${e.tag}.${e.classes.join('.')}`)).toEqual([]);
    }
    for (const html of locked) { expect(html).not.toContain('role="switch"'); expect(html).not.toContain('data-action="side-lock"'); }
    for (const f of ['oauth.ts', 'setup.ts', 'encrypt.ts', 'risks.ts']) expect(fs.readFileSync(path.resolve('src/ui', f), 'utf8'), f).not.toMatch(/class=\\?"[^"]*\b(adv|basic)\b/);
  });
  it('the page readers used above do find a folded warning when there is one', () => {
    expect(foldedWarnings('<div class="card adv"><p class="notice">Held.</p></div>')).toEqual(['<p class="notice"> Held.']);
    expect(foldedWarnings('<p class="notice adv">Held.</p>').length).toBe(1);
    expect(foldedWarnings('<div class="adv show"><span class="pill pill-bad">revoked</span></div>')).toEqual([]);
    expect(foldedWarnings('<div class="basic"><p class="notice">Held.</p></div>')).toEqual([]);
  });
});

/**
 * What each page says differently since the record, on purpose, each change reviewed (route, words in the record, words now).
 * The practice notes carry their true areas, and the physiotherapist note is Private, so
 * the Notes page shows the areas instead of Other, Apps counts 4 shareable and 1 private, and the Ledger counts the health note's
 * words as held back because the note is private. Gap 5: Guard's waiting card offers Keep blocked (the default), Allow once and
 * Always allow this address, and says who tried, where to, and what it would send, instead of one "Approve for every tool".
 */
const CHANGED_SINCE: Array<[string, string, string]> = [
  // Walk 2026-11-27 (coordinator): since security control 255 an app's own question is read as typed by the model on this Mac, even a
  // word equal to a chest item, so the chest's promise says what is never read out of it and names that exception.
  ['/chest', 'Nothing in the chest is ever sent to an app, a model or an export, and neither is any copy of it anywhere in your notes, in any spelling, spacing or encoding Shrugbit can recognise. An app can at most get a yes or no that you approve, never the value itself.',
    'Nothing in the chest is ever read out of it into an app, a model or an export, and neither is any copy of it anywhere in your notes, in any spelling, spacing or encoding Shrugbit can recognise. An app can at most get a yes or no that you approve, never the value itself. But the words an app types into its own search or question, even a word equal to something in the chest, are read as typed by the model on this Mac (a model server not on this Mac gets no app question while the chest holds anything), and the app still cannot tell a right guess from a wrong one.'],
  // UI final pass 2026-11-27, item 7: a proof line in sentences, no nested brackets.
  ['/verify', 'that day) can be proven (attested by Demo DMV (simulated); reveals at most one yes-or-no answer) The site', 'that day): can be proven. Attested by Demo DMV (simulated). Reveals at most one yes or no. The site'],
  ['/me', 'overrule any sentence. Other 5 Check', 'overrule any sentence. Health 1 Work 1 Shopping 1 Interests 1 Style and tools 1 Check'],
  ['/me', 'short answers. personal Other 1 sentence', 'short answers. personal Style and tools 1 sentence'],
  ['/me', 'on weekends. personal Other 1 sentence', 'on weekends. personal Interests 1 sentence'],
  ['/me', 'outdoor brand. personal Other 1 sentence', 'outdoor brand. personal Shopping 1 sentence'],
  ['/me', 'for my knee. personal Other 1 sentence: 1 locked', 'for my knee. private Health 1 sentence: 1 locked'],
  ['/me', 'Thursday mornings. personal Other 1 sentence', 'Thursday mornings. personal Work 1 sentence'],
  ['/share', '5 notes are marked shareable, 0 are private.', '4 notes are marked shareable, 1 is private.'],
  ['/ledger', 'not allowed for this app 30 Second Brain', 'not allowed for this app 21 the note is private 9 Second Brain'],
  ['/ledger', 'not allowed for this app 29 Muse (Shopping lane)', 'not allowed for this app 20 the note is private 9 Muse (Shopping lane)'],
  ['/ledger', '(30 of 48 words). Held back because Words area of life not allowed for this app 18 Muse (Work lane)', '(30 of 48 words). Held back because Words the note is private 9 area of life not allowed for this app 9 Muse (Work lane)'],
  ['/ledger', 'not allowed for this app 28 What left', 'not allowed for this app 19 the note is private 9 What left'],
  ['/guard', 'One address an AI tried to send to. One click approves an address for every tool Guard protects: every send held to it can go when the AI asks again. Approve only what you know is right. drop@evil.example email address; tried once Approve for every tool Sends',
    "One address an AI tried to send to. Nothing was sent. Keep blocked is the safe choice: an AI tricked by a planted email asks to send to the stranger's address. Always allow approves an address for every tool Guard protects: every send held to it can go when the AI asks again. Approve only what you know is right. drop@evil.example email address; tried once Who tried send_email through Mail Where to drop@evil.example What it would send Nothing was sent. Shrugbit does not keep a copy of what the AI tried to send, so it cannot show it here. If you are not sure what it was, keep it blocked. Keep blocked Nothing is sent. Every send to this address stays held, any one-time pass for it is cancelled, and Guard asks again only if an AI tries it again. Allow once Lets one send go, by the tool send_email through Mail , to this address, if the AI tries again in the next 10 minutes. It may carry any content that passes Shrugbit's checks: Iron Chest items, passwords, keys and card numbers are still stopped. Later sends are held again. Always allow this address Every tool Guard protects may send here from now on, until you remove it under Approved addresses. Sends"],
  // A practice vault never touches the Keychain (its 'Turn on encryption' wrote a real
  // item into the owner's login Keychain). This test renders the practice vault, so the Keychain box and its sentence are absent here only;
  // a vault that is not a practice vault still draws them (tests/practice-no-keychain.test.ts, last test).
  ['/chest', "Keep the key in this Mac's Keychain, so Shrugbit opens without a password. Anyone who can use this Mac while you are signed in can then open the vault without the passphrase. Passphrase optional if the Keychain box is ticked, needed if it is not. 12 characters or more. Four random words in a row work well. It opens the vault if this Mac's Keychain is lost.", "This is the practice vault, so it does not use this Mac's Keychain: you type your passphrase to unlock it. Your recovery key is the way back if you forget it. Passphrase 12 characters or more. Four random words in a row work well. You type it to unlock Shrugbit."],
  ['/vault', "Keep the key in this Mac's Keychain, so Shrugbit opens without a password. Anyone who can use this Mac while you are signed in can then open the vault without the passphrase. Passphrase optional if the Keychain box is ticked, needed if it is not. 12 characters or more. Four random words in a row work well. It opens the vault if this Mac's Keychain is lost.", "This is the practice vault, so it does not use this Mac's Keychain: you type your passphrase to unlock it. Your recovery key is the way back if you forget it. Passphrase 12 characters or more. Four random words in a row work well. You type it to unlock Shrugbit."],
  // The claims audit took two overstatements out of docs/RISKS.md; the Risks page renders from the same
  // source (src/ui/risks.ts), so it now says the same narrower, true thing (tests/touchid.test.ts holds the page and the document equal).
  ['/risks', 'Shrugbit narrows this. The value itself never leaves your vault. Keep short codes', "Shrugbit narrows this. In the forms Shrugbit recognises, the value itself does not leave your vault (a reworded value can get past, as above). Keep short codes"],
  ['/risks', 'Nothing extra is ever shared: these reads hold back, never leak. An app', 'Nothing extra is shared: these reads hold back instead of sharing more. An app'],
  // 
  // The Iron Chest page said a chest copy was held back "like a password" and a password was never indexed; a password written in an
  // ordinary note is indexed on this Mac, so the sentence now says what is true.
  ['/chest', 'A match is held back like a password: never shared, never sent to a model, never indexed for search.', 'A sentence that holds a chest item is held back: never shared with an app, never sent to a model, never indexed for search. The chest items themselves are never indexed or sent to a model. A password you wrote in an ordinary note is protected by the sorter and by the gate that decides what an app may read, but it is not an Iron Chest item: it can still be indexed on this Mac.'],
  ['/ask', 'Your own AI, on this Mac. It finds the passages of your notes that fit your question and answers from them, with sources. Nothing leaves this Mac.', 'Finds the notes and passages that match your question, best first. Nothing leaves this Mac. Shrugbit does not write an answer for you unless you turn on-device answers on, in the Advanced settings.'],
  // The seal's "held" counts what was held back today, decided or not, so "wait for you" and "Held for your OK"
  // were not true (Start said 2 things wait while only one did); the words changed, the counts did not (src/ui/seal.ts, tests/daily-seal.test.ts).
  ['/', '2 things wait for you. Reads by your apps 9 Held for your OK 2', '2 things were held back today. Reads by your apps 9 Held back 2'],
  // 2026-11-26 (hosted wording, reviewed): the Risks page mirrors docs/RISKS.md and is served by a Shrugbit on a server too, where "this Mac"
  // was untrue; the browser key's two sentences now say "the Mac it was made on", true on both (src/ui/where.ts, tests/hosted-words.test.ts).
  ['/risks', "anyone with the key can read your notes in a browser on this Mac.", "anyone with the key can read your notes in a browser on the Mac it was made on."],
  ['/risks', "The key works only on this Mac, and a program running as", "The key works only on the Mac it was made on, and a program running as"],
  // The Tags page's measured line now gives the fresh simulated set's figures with the caretaker on,
  // and points to docs/RESULTS.md for the targets, in place of the older v9-era figures (src/ui/tags.ts).
  ['/tags', 'Measured on the newest set of notes Shrugbit had never seen (376 sentences that carry a tag), with Strict: one sorting model let 3.5% of them reach an app that lacks one of their tags, and two sorting models that must agree let 0.8% (3 sentences). With two models about 19% of one-tag sentences reached their own tag\'s app without a tap, with one about 26%; with two models you are asked about 71% of sentences, with one 61%; the rest waited or went nowhere. Gate A1 is not met (docs/RELEASE-GATES.md): the bars are 2% wrong, 40% without a tap and 25% asked. On earlier test sets Relaxed asked about fewer sentences and let 1% to 6% through to a wrong app.',
    'The figures for how often Shrugbit files a line wrongly, and how much it files without a tap, are measured on simulated notes and reported with their definitions in docs/RESULTS.md.'],
  // 2026-12-05 (public documents truth check): the Tags page carries no typed measurement; it points to docs/RESULTS.md (src/ui/tags.ts).
  ['/tags', 'in Strict, 97% of what flowed went to the right area and 1 sensitive sentence in 110 slipped into an ordinary area; about half of ordinary sentences waited for a tap.', 'the measured figures for this way of sharing are in docs/RESULTS.md.'],
  ['/tags', 'These are figures for test set v9, 1,234 sentences that carry a tag, scored with Strict. The On figures are from the set\'s first run. The Off and one-model figures are a replay on the stored scores of a test set that had already been used, not a separate test: development figures, not a claim. The notes were written by a model, not you. On: 0.5% (6 sentences) reached an app that lacks one of their tags, 21.2% of one-tag sentences reached their own tag\'s app without a tap, 79.5% of all sentences waited for your tap, and 6 of 574 sentences that carry none of the test person\'s tags reached an app. Off: 0.6% (8 sentences; 95% range 0.3 to 1.3%) reached a wrong app, 25.8% of one-tag sentences went out without a tap, 74.2% waited, and 7 of 574 sentences that carry none of the test person\'s tags reached an app. On one of the set\'s three parts (v9c) Off had 3 of 402 wrong against 1 of 402 with On. With one sorting model for every area, which is not offered: 1.5% (95% range 0.9 to 2.3%) reached a wrong app, 39.8% of one-tag sentences went out without a tap, 62.3% waited, and 29 of 574 sentences that carry none of the test person\'s tags reached an app.', 'On asks you about more sentences. Off, or one sorting model, asks you less and accepts more mistakes. The measured figures, on simulated notes written by a model, are in docs/RESULTS.md.'],
  // The tour's normalise writes every <time> as "earlier" (a plain date as "that day"), and the full stop after it is its
  // own run of text, as the comma after the link before it already was. The same sentence, with the day in the page's one format.
  ['/share', 'From its own page , read that day. These change: check it.', 'From its own page , read earlier . These change: check it.'],
];

const PAGE_RENAMES: Array<[RegExp, string]> = ([['Share', 'Apps'], ['Vault', 'Settings'], ['Verify', 'Proofs'], ['Wishlist', 'Market'], ['Tags', 'Review'], ['Iron Chest', 'Chest'], ['Me', 'Notes']] as const)
  .map(([was, is]) => [new RegExp(String.raw`\b${was} (page|tab)\b`, 'g'), `${is} page`]);
// The same change where the record names a page without "page": each page's heading (the first words of the record), the note page's
// link back, and the See it work buttons. Only these exact places, so a word missing anywhere else still fails.
const HEADING_RENAMES: Record<string, [string, string]> = {
  '/me': ['Me ', 'Notes '], '/tags': ['Tags ', 'Review '], '/wishlist': ['Wishlist ', 'Market '], '/chest': ['Iron Chest ', 'Chest '], '/share': ['Share ', 'Apps '],
  '/market': ['Market ', 'Proof market '], '/verify': ['Verify ', 'Proofs '], '/vault': ['Vault ', 'Settings '], '/note': ['← Me ', '← Notes '],
  // Two headings were a sentence; the page's name is now its heading, and the sentence after it says what the page is for.
  '/phone': ['Use Shrugbit from your phone ', 'Phone '], '/profile': ['Your profile for AI apps ', 'Profile '],
};
const LINK_RENAMES: Array<[string, string, string]> = [['/demo', 'Open Verify', 'Open Proofs'], ['/demo', 'Open the vault', 'Open Settings']];

describe('6. the advanced view says everything each page said before there were two views', () => {
  const before = JSON.parse(fs.readFileSync(path.resolve('tests/fixtures/ui-before-views.json'), 'utf8')) as { commit: string; pages: Record<string, string> };
  let p: Practice;
  let pages: Record<string, string>;
  beforeAll(async () => { p = await openPractice(); await p.post('/api/display/advanced', { on: true }); pages = await allPages(p); }, 120_000);
  afterAll(async () => { await p?.close(); });

  it('the record holds the same 21 pages the app has now', () => {
    expect(before.commit).toBe('6836e03');
    expect(Object.keys(before.pages).sort()).toEqual(Object.keys(pages).sort());
  });
  it.each(Object.keys(before.pages))('%s: every word of the page as it was is drawn, in the same order', (route) => {
    expect(rootTag(pages[route])).toBe(ADVANCED);
    const now = (() => { const d = (w: string[]) => w.join(' ').replace(/\b\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) 20\d\d\b/g, 'THAT_DAY').split(' '); return d(wordsDrawn(normalise(pageBody(pages[route])), 'advanced')); })();
    // The page says the day in words: the record was made on another day, so a day is a day.
    const day = (w: string[]) => w.join(' ').replace(/\b\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) 20\d\d\b/g, 'THAT_DAY').split(' ');
    // The record is kept as it was; the reviewed changes since (CHANGED_SINCE) are applied to it here, each found word for word.
    let record = before.pages[route];
    for (const [r, old, now2] of CHANGED_SINCE) if (r === route) { expect(record, `${route}: "${old.slice(0, 50)}"`).toContain(old); record = record.split(old).join(now2); }
    // One name per page, the simple view's word, so a page the record calls "the Share page" is "the Apps page".
    for (const [was, is] of PAGE_RENAMES) record = record.replace(was, is);
    const head = HEADING_RENAMES[route];
    if (head) { expect(record.startsWith(head[0]), `${route}: the record's heading`).toBe(true); record = head[1] + record.slice(head[0].length); }
    for (const [r, was, is] of LINK_RENAMES) if (r === route) { expect(record, `${route}: "${was}"`).toContain(was); record = record.split(was).join(is); }
    // Two word fixes made after the record, on review, applied to the record so
    // the check still catches anything else that went missing: a title taken from a note's first sentence ends the log line once
    // ("weekends." where the record has "weekends.."), and an app's ask that only waits for the person reads "Waiting for you"
    // where the record has "Allowed" (the first result after that line's sentence).
    const fixed = (w: string[]) => {
      const out: string[] = []; let waits = false;
      for (const x of w) {
        const y = /[^.]\.\.$/.test(x) ? x.slice(0, -1) : x;
        if (waits && y === 'Allowed') { out.push('Waiting', 'for', 'you'); waits = false; continue; }
        if (/^(decide|OK|proof)\.$/.test(y) && /(You|your|yes-or-no)$/.test(out[out.length - 1] ?? '')) waits = true;
        out.push(y);
      }
      return out;
    };
    const was = fixed(day(record.split(' ')));
    expect(was.length).toBeGreaterThan(20);
    expect(missingInOrder(was, now)).toBeNull();
  });
  it('the reader notices a missing block, a reworded line and a block moved before another', () => {
    const was = 'one two three four five six'.split(' ');
    expect(missingInOrder(was, 'one two NEW three four five six'.split(' '))).toBeNull();
    expect(missingInOrder(was, 'one two five six'.split(' '))?.word).toBe('three');
    expect(missingInOrder(was, 'one two three for five six'.split(' '))?.word).toBe('four');
    expect(missingInOrder(was, 'four five six one two three'.split(' '))?.word).toBe('four');
    expect(wordsDrawn('<p>kept <span class="basic">simple only</span><span class="adv">advanced only</span></p>', 'advanced')).toEqual(['kept', 'advanced', 'only']);
    expect(wordsDrawn('<p>kept <span class="basic">simple only</span><span class="adv">advanced only</span></p>', 'simple')).toEqual(['kept', 'simple', 'only']);
  });
  it('the full list of pages is all there in the advanced view: eighteen links, in the groups it had', () => {
    const html = pages['/'];
    const all = elements(html);
    const nav = find(all, 'nav').find(e => e.attrs['aria-label'] === 'Pages')!;
    expect(nav.classes).toEqual(['tabs', 'adv']);
    const links = all.filter(e => e.tag === 'a' && e.parents.includes(nav));
    expect(links.map(e => e.text)).toEqual(['Start here', 'Notes', 'Import', 'Profile', 'Guard', 'Chest', 'Settings', 'Apps', 'Proofs', 'Market', 'See it work', 'Review', 'Ask', 'Ledger', 'Privacy report', 'Proof market', 'Check Shrugbit yourself', 'Phone']);
    expect(find(all, '.nav-group').map(e => e.text)).toEqual(['Everyday', 'Protect', 'Prove and shop', 'Advanced']);
  });
});

describe('7. the simple view\'s navigation', () => {
  it('the five parts, then Ask and Apps: one word each, each to its own page', () => {
    expect(PARTS.map(x => [x.label, x.href])).toEqual([['Notes', '/me'], ['Guard', '/guard'], ['Chest', '/chest'], ['Proofs', '/verify'], ['Market', '/wishlist'], ['Ask', '/ask'], ['Apps', '/share']]);
    for (const x of PARTS) expect(x.label).toMatch(/^[A-Z][a-z]+$/);
    const html = page({ title: 't', tab: 'guard', body: '', nonce: 'n' });
    const all = elements(html);
    const nav = find(all, 'nav').find(e => e.attrs['aria-label'] === 'Parts')!;
    expect(nav.classes).toEqual(['pnav', 'basic']);
    const links = all.filter(e => e.tag === 'a' && e.parents.includes(nav));
    expect(links.map(e => e.text)).toEqual(['Notes', 'Guard', 'Chest', 'Proofs', 'Market', 'Ask', 'Apps']);
    expect(links.filter(e => e.attrs['aria-current'] === 'page').map(e => e.text)).toEqual(['Guard']);
    // A page that belongs to a part marks it without claiming to be it.
    const onImport = elements(page({ title: 't', tab: 'import', body: '', nonce: 'n' })).filter(e => e.tag === 'a' && e.classes.includes('pnav-item'));
    expect(onImport.filter(e => e.classes.includes('within')).map(e => e.text)).toEqual(['Notes']);
    expect(onImport.filter(e => 'aria-current' in e.attrs)).toEqual([]);
  });
  it('a page drawn without the server claims nothing about any part; the server puts a mark beside each of the five parts and Apps', async () => {
    expect(page({ title: 't', tab: 'me', body: '', nonce: 'n' })).not.toContain('class="pdot');
    const p = await openPractice();
    try {
      const html = (await p.get('/')).text;
      expect(html).not.toContain('<!--shrugbit:dot:');
      const all = elements(html);
      const marks = Object.fromEntries(all.filter(e => e.tag === 'a' && e.classes.includes('pnav-item')).map(a => [a.text.split(',')[0], all.find(e => e.classes.includes('pdot') && e.parents.includes(a))]));
      const state = (word: string) => marks[word]?.classes.find(c => c.startsWith('pdot-'));
      expect(state('Notes')).toBe('pdot-ok');
      expect(marks.Notes?.attrs.title).toBe('5 notes');
      expect(state('Guard')).toBe('pdot-wait');       // the practice vault holds one send to a new address
      expect(marks.Guard?.attrs.title).toBe('1 waiting for you');
      expect(state('Proofs')).toBe('pdot-wait');      // and one question from a shop
      expect(state('Apps')).toBe('pdot-wait');        // and an app asking to read more
      expect(marks.Apps?.attrs.title).toBe('1 app asks for more');
      expect(state('Chest')).toBe('pdot-none');       // nothing in the chest
      expect(marks.Ask).toBeUndefined();              // Ask has nothing to wait for
      // Each mark is said in words too, for a screen reader, not by colour alone.
      expect(html).toContain('<span class="sr">, 1 waiting for you</span>');
    } finally { await p.close(); }
  }, 120_000);
  it('the "More" menu is one list of the page\'s other actions, drawn only in the simple view', () => {
    const menu = moreMenu([{ label: 'Paste a list', reveal: '#paste-card' }, { label: 'Import', href: '/import' }, { label: 'Sample', action: 'sample' }]);
    expect(menu).toBe('<details class="more basic"><summary>More</summary><div class="more-list"><button type="button" data-reveal="#paste-card">Paste a list</button><a href="/import">Import</a><button type="button" data-action="sample">Sample</button></div></details>');
    expect(moreMenu([])).toBe('');
  });
});

describe('8. no page asks another computer for anything', () => {
  let p: Practice;
  let pages: Record<string, string>;
  beforeAll(async () => { p = await openPractice(); pages = await allPages(p); }, 120_000);
  afterAll(async () => { await p?.close(); });
  /** Everything in a page that a browser would fetch by itself, or that a script names to fetch: never an address on another computer. */
  const outside = (html: string, own: string): string[] => {
    const found: string[] = [];
    const elsewhere = (u: string) => /^(?:https?:)?\/\//i.test(u.trim()) && !u.trim().startsWith(own);
    const { els } = read(html);
    for (const e of els) {
      for (const a of ['src', 'srcset', 'poster', 'data', 'background', 'manifest', 'ping']) if (e.attrs[a] && elsewhere(e.attrs[a])) found.push(`<${e.tag} ${a}="${e.attrs[a]}">`);
      if (['link', 'use', 'image', 'script'].includes(e.tag) && e.attrs.href && elsewhere(e.attrs.href)) found.push(`<${e.tag} href="${e.attrs.href}">`);
      if (e.attrs.style && /url\(\s*['"]?(?:https?:)?\/\//i.test(e.attrs.style)) found.push(`style="${e.attrs.style}"`);
      if (['iframe', 'object', 'embed', 'frame', 'audio', 'video'].includes(e.tag)) found.push(`<${e.tag}>`);
    }
    for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)) for (const u of m[1].matchAll(/@import[^;]*;|url\(\s*['"]?((?:https?:)?\/\/[^)'"]*)/gi)) found.push(`css: ${u[0].slice(0, 80)}`);
    for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) for (const u of m[1].matchAll(/(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|import)\s*\(\s*['"`]((?:https?:|wss?:)?\/\/[^'"`]*)/g)) if (elsewhere(u[1])) found.push(`script: ${u[0].slice(0, 80)}`);
    return found;
  };
  it('in either view, on every page: no picture, font, style, script, frame or call names another computer', async () => {
    for (const [route, html] of Object.entries(pages)) expect(outside(html, p.origin), route).toEqual([]);
    await p.post('/api/display/advanced', { on: true });
    for (const [route, html] of Object.entries(await allPages(p))) expect(outside(html, p.origin), `${route} (advanced)`).toEqual([]);
  });
  it('the layout itself names no font, picture or script from anywhere', () => {
    const layout = fs.readFileSync(path.resolve('src/ui/layout.ts'), 'utf8');
    expect(layout).not.toMatch(/@import|@font-face|fonts\.|<link rel="stylesheet"|<script src=/);
    expect(layout.match(/url\(/g) ?? []).toEqual([]);
  });
  it('and the browser is told to refuse any that slipped in: the page policy still allows this computer only', async () => {
    const r = await fetch(p.origin + '/me', { headers: { Cookie: p.cookie } });
    const csp = r.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("img-src 'self' data:");
    expect(csp).not.toMatch(/font-src|https?:\/\//);
  });
  it('the reader finds an outside address when there is one', () => {
    expect(outside('<link rel="stylesheet" href="https://fonts.example/css">', 'http://localhost:1')).toEqual(['<link href="https://fonts.example/css">']);
    expect(outside('<img src="//cdn.example/x.png">', 'http://localhost:1')).toEqual(['<img src="//cdn.example/x.png">']);
    expect(outside('<style>body { background: url(https://x.example/a.png) }</style>', 'http://localhost:1').length).toBe(1);
    expect(outside("<script>fetch('https://stats.example/hit')</script>", 'http://localhost:1').length).toBe(1);
    expect(outside('<a href="https://ollama.com">a link a person may press</a><img src="/receipt.svg"><img src="data:image/png;base64,AA">', 'http://localhost:1')).toEqual([]);
  });
});
