// The usability study of 2026-10-27 (three people, ten tasks each) found where Shrugbit's pages lose people. Each fix here has
// its test: the presets open their own app's setup and a cloud app is sent to the Phone page instead of making a connection
// that cannot work; the Iron Chest offers encryption right where it is needed and comes back to itself; the Import page has
// the sample; a note's page shows who has already read it first; the self-check never blames the person for Shrugbit's own
// file and names the tools Guard does not check; times are the viewer's own; "Failed to fetch" says what it means; and after
// an action reloads a page, keyboard focus comes back to where it was. The page scripts run against a fake page
// (helpers/page-vm.ts); how the pages look was checked in headless Chrome.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import vm from 'node:vm';
import type http from 'node:http';
import { createUiServer } from '../src/server.js';
import { addItem, listContext } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { noteRef } from '../src/ui/ref.js';
import { readLocalKey } from '../src/secure/local-key.js';
import { day, NO_ANSWER, page } from '../src/ui/layout.js';
import { renderShare, APP_MATCH_JS, QUICK_APPS } from '../src/ui/share.js';
import { renderChest } from '../src/ui/chest.js';
import { renderVault, renderUnlock } from '../src/ui/vault.js';
import { renderImport } from '../src/ui/import.js';
import { renderWelcome } from '../src/ui/welcome.js';
import { renderCheck } from '../src/ui/check.js';
import { plainFileFix, runSelftest } from '../src/selftest.js';
import { getPreset } from '../src/connect/presets.js';
import { connectKit } from '../src/connect/kit.js';
import { elementsWith, press, runPage } from './helpers/page-vm.js';

const shareHtml = (hosted = false) => renderShare({
  grants: [], access: [], ledger: [], mcpUrl: 'http://127.0.0.1:4401/mcp', projectDir: '/x', home: '/h',
  counts: { shareable: 0, privateCount: 0, unreviewed: 0 }, presets: ['assistant', 'coding'].map(id => getPreset(id)!), slices: {}, hosted,
}, 'n');
const KIT = connectKit({ mcpUrl: 'http://127.0.0.1:4401/mcp', token: 'sbt_made_up_token', projectDir: '/x', home: '/h' });
const kitIds = (html: string) => [...html.matchAll(/<details( open)? data-kit="([^"]+)"/g)].map(m => `${m[2]}${m[1] ? ':open' : ''}`);

describe('1. Share: each preset opens its own setup; a cloud app goes to the Phone page', () => {
  it('ChatGPT and Gemini are marked and explained; the explanation sits next to the chips, before the form', () => {
    const html = shareHtml();
    const chips = [...html.matchAll(/<button type="button" class="chip chip-btn[^"]*" data-quick-app="([^"]+)"[^>]*>/g)];
    expect(chips.map(m => m[1])).toEqual(QUICK_APPS.map(a => a.name));
    const chatgpt = chips.find(m => m[1] === 'ChatGPT')![0];
    expect(chatgpt).toContain('data-cloud="ChatGPT connects from OpenAI&#39;s servers, so it cannot reach Shrugbit on this computer');
    expect(chips.find(m => m[1] === 'Gemini')![0]).toContain('data-cloud=');
    for (const local of ['Claude', 'Claude Code', 'Cursor', 'Copilot']) expect(chips.find(m => m[1] === local)![0]).not.toContain('data-cloud=');
    expect(html).toContain('ChatGPT <span class="muted">(needs phone access)</span>');
    const line = html.indexOf('id="cloud-line"');
    expect(line).toBeGreaterThan(html.indexOf('data-quick-app="Gemini"'));
    expect(line).toBeLessThan(html.indexOf('<form id="grant">'));
    expect(html.slice(line, html.indexOf('</p>', line))).toContain('<a href="/phone">How to use Shrugbit from your phone and cloud apps</a>');
  });
  it('on a rented server (where cloud apps can connect) the chips are not gated', () => {
    const html = shareHtml(true);
    expect(html).not.toContain('data-cloud=');
    expect(html).not.toContain('id="cloud-line"');
  });
  it('the matching the page runs: which instructions open first, and which names are cloud apps', () => {
    const m = vm.runInNewContext(`${APP_MATCH_JS}; ({ kitFor, cloudApp, kitOrder })`);
    expect(['Claude', 'Claude Desktop', 'claude code', 'Cursor', 'GitHub Copilot', 'VS Code', 'My notes app'].map(m.kitFor)).toEqual(['claude-desktop', 'claude-desktop', 'claude-code', 'cursor', 'vscode', 'vscode', 'other']);
    expect(['ChatGPT', 'chat gpt', 'OpenAI', 'Gemini', 'Claude', 'Cursor'].map(m.cloudApp)).toEqual(['ChatGPT', 'ChatGPT', 'ChatGPT', 'Gemini', null, null]);
    const o = m.kitOrder(KIT, 'claude-desktop');
    expect([o.lead.id, ...o.rest.map((k: { id: string }) => k.id)]).toEqual(['claude-desktop', 'claude-code', 'cursor', 'vscode', 'other']);
    expect(m.kitOrder(KIT, 'nothing-like-it').lead.id).toBe('other');
  });
  it('pressing ChatGPT explains and links to the Phone page, fills nothing in and creates nothing', async () => {
    const html = shareHtml();
    // The chips are stubs made from the page's markup; the script attaches its listeners to them when it runs.
    const chips = elementsWith(html, 'data-quick-app', runPage(html, { path: '/share' }));
    const q = runPage(html, { path: '/share', query: { '[data-quick-app]': chips } });
    await press(q, chips.find(c => c.dataset.quickApp === 'ChatGPT')!);
    const note = q.el('cloud-note');
    expect(note.hidden).toBe(false);
    expect(note.innerHTML).toContain('cannot reach Shrugbit on this computer');
    expect(note.innerHTML).toContain('href="/phone"');
    expect(q.el('grant').vendor.value).toBe('');
    expect(q.calls).toEqual([]);
  });
  it('pressing Claude, then Create, opens Claude Desktop (the extension) first; Claude Code opens the terminal command first', async () => {
    const html = shareHtml();
    for (const [chip, first] of [['Claude', 'claude-desktop'], ['Claude Code', 'claude-code'], ['Cursor', 'cursor']] as const) {
      const holder = runPage(html, { path: '/share' });
      const chips = elementsWith(html, 'data-quick-app', holder);
      const p = runPage(html, { path: '/share', query: { '[data-quick-app]': chips }, api: (path) => (path === '/api/grants/create' ? { grant: { vendor: chip }, token: 'sbt_made_up_token', kit: KIT } : {}) });
      await press(p, chips.find(c => c.dataset.quickApp === chip)!);
      const form = p.el('grant');
      expect(form.vendor.value).toBe(chip);
      await form.listeners.submit[0]({ preventDefault() {}, target: form });
      await p.settle();
      expect(p.calls.map(c => c.path)).toEqual(['/api/grants/create']);
      const box = p.el('token-box').innerHTML as string;
      expect(kitIds(box)[0], chip).toBe(`${first}:open`);
      expect(kitIds(box).filter(k => k.endsWith(':open'))).toHaveLength(1);
      expect(box).toContain(`Connect it to ${KIT.find(k => k.id === first)!.label}`);
    }
  });
  it('a cloud app typed by name is explained before anything is created; only an explicit yes creates it', async () => {
    const html = shareHtml();
    const p = runPage(html, { path: '/share', confirm: false, api: () => ({ grant: { vendor: 'ChatGPT' }, token: 't', kit: KIT }) });
    const form = p.el('grant');
    form.vendor.value = 'ChatGPT';
    await form.listeners.submit[0]({ preventDefault() {}, target: form });
    await p.settle();
    expect(p.confirms[0]).toContain('cannot reach Shrugbit on this computer');
    expect(p.calls).toEqual([]);
    expect(p.el('cloud-note').innerHTML).toContain('href="/phone"');
  });
  it('the general instructions point cloud apps to the Phone page instead of the old line at the bottom', async () => {
    const html = shareHtml();
    const p = runPage(html, { path: '/share', api: () => ({ grant: { vendor: 'Some app' }, token: 't', kit: KIT }) });
    const form = p.el('grant');
    form.vendor.value = 'Some app';
    await form.listeners.submit[0]({ preventDefault() {}, target: form });
    await p.settle();
    const box = p.el('token-box').innerHTML as string;
    expect(kitIds(box)[0]).toBe('other:open');
    expect(box).toContain('href="/phone"');
    expect(box).not.toContain('That needs Shrugbit on a server you control');
  });
  it('the preview of an empty vault says the vault is empty and what the app could read later', async () => {
    const html = shareHtml();
    const p = runPage(html, { path: '/share', api: () => ({ visible: 0, held: {}, bySilo: [], markdown: '', tokens: 0 }) });
    p.el('grant').querySelectorAll = (sel: string) => (sel.includes('silos') ? [{ value: 'work' }, { value: 'learning' }] : []);
    await p.handlers['preview-scope']();
    const box = p.el('scope-preview').innerHTML as string;
    expect(box).toContain('Your vault has no notes yet, so this app would get nothing today.');
    expect(box).toContain('Work, Learning');
    expect(box).not.toContain('0 notes would be available');
  });
  it('the form says areas, notebook and kinds of note, not silos, slice and sections', () => {
    const html = shareHtml();
    for (const gone of ['Silos are the parts', 'a slice only it and I can see', '>locked</span>', '>careful</span>', 'Connect an AI app (MCP)', '1,000 tokens']) expect(html, gone).not.toContain(gone);
    for (const want of ['Areas of your life.', 'its own notebook about me, which I can read and undo', 'off unless you turn it on', 'check before you allow', 'Pause all apps and lock']) expect(html, want).toContain(want);
  });
});

describe('2. Iron Chest: encryption offered right there, and the recovery key saved before going on', () => {
  const api = (encrypted: { v: boolean }, extra: Record<string, unknown> = {}) => (p: string, body: any) => {
    if (p === '/api/chest/list') return { encrypted: encrypted.v, items: [], incidents: [], ...extra };
    if (p === '/api/vault/encrypt') { encrypted.v = true; return { recoveryKey: 'SHRUGBIT-MADE-UPKE-Y123', files: 1, databases: 1, keychain: body.keychain }; }
    return {};
  };
  it('without encryption the page offers it in place, with the Keychain choice ticked as before; no greyed-out form, no detour', async () => {
    const html = renderChest('n', { keychainAvailable: true });
    expect(html).toContain('<input type="checkbox" id="kc" checked>');
    expect(html).toContain('data-action="encrypt"');
    expect(html).not.toContain('<a href="/vault">Turn on encryption</a>');
    expect(html).not.toContain('reload this page');
    const p = runPage(html, { path: '/chest', api: api({ v: false }) });
    await p.settle();
    expect(p.el('sealed-card').hidden).toBe(false);
    expect(p.el('add-card').hidden).toBe(true);
  });
  it('turning it on sends the choice as made (Keychain ticked by default, or a passphrase), shows the key with Copy, Print and "I have saved it", then opens the chest', async () => {
    for (const keychain of [true, false]) {
      const state = { v: false };
      const html = renderChest('n', { keychainAvailable: true });
      const p = runPage(html, { path: '/chest', api: api(state) });
      await p.settle();
      if (!keychain) { p.el('kc').checked = false; p.el('pass').value = 'made up passphrase'; p.el('pass2').value = 'made up passphrase'; }
      await p.handlers.encrypt(p.el('encrypt'));
      await p.settle();
      const sent = p.calls.find(c => c.path === '/api/vault/encrypt')!.body;
      expect(sent.keychain).toBe(keychain);
      if (!keychain) expect(sent.passphrase).toBe('made up passphrase');
      expect(p.toasts.map(t => t.msg)).toContain('Encrypted 1 file and 1 database.');
      const box = p.el('rk').innerHTML as string;
      for (const want of ['SHRUGBIT-MADE-UPKE-Y123', 'data-action="rk-copy"', 'data-action="rk-print"', 'data-action="rk-done"', 'I have saved it', 'Save your recovery key now.']) expect(box, want).toContain(want);
      expect(p.el('add-card').hidden, 'the chest stays closed until the key is saved').toBe(true);
      p.el('rk-key').textContent = /id="rk-key">([^<]*)</.exec(box)![1];
      await p.handlers['rk-copy'](p.el('rk-copy'));
      expect((p as any).copied).toBe('SHRUGBIT-MADE-UPKE-Y123');
      p.handlers['rk-done']();
      await p.settle();
      expect(p.el('rk').innerHTML).toBe('');
      expect(p.el('add-card').hidden).toBe(false);
      expect(p.el('sealed-card').hidden).toBe(true);
      expect(p.document.activeElement).toBe(p.el('add').label);
    }
  });
  it('the Vault page uses the same steps and no longer says to reload the page', async () => {
    const html = renderVault({ status: { encrypted: false, unlocked: true, methods: [], state: 'plain' } as never, keychainAvailable: true, notes: 2, busy: false }, 'n');
    expect(html).not.toContain('reload this page');
    expect(html).toContain('<input type="checkbox" id="kc" checked>');
    expect(html).toContain("Passphrase <em>optional if the Keychain box is ticked, needed if it is not. 12 characters or more. Four random words in a row work well. It opens the vault if this Mac's Keychain is lost.</em>");
    const p = runPage(html, { path: '/vault', api: api({ v: false }) });
    await p.handlers.encrypt(p.el('encrypt'));
    await p.settle();
    expect(p.el('enc-title').textContent).toBe('Encryption is on');
    expect(p.el('rk').innerHTML).toContain('I have saved it');
  });
  it('a problem the chest reports is said at the top, and the list with its Remove buttons still shows', async () => {
    const problem = 'An item can no longer be checked. Nothing is shared until you remove it and add it again.';
    const html = renderChest('n');
    const p = runPage(html, { path: '/chest', api: api({ v: true }, { problem, items: [{ id: 'c1', label: 'Passport', kind: 'id', masked: '••••', held: 0, askable: false }] }) });
    await p.settle();
    expect(p.el('chest-problem').hidden).toBe(false);
    expect(p.el('chest-problem').textContent).toBe(problem);
    expect(p.el('items').innerHTML).toContain('data-action="del" data-id="c1"');
    const q = runPage(html, { path: '/chest', api: api({ v: true }, { problem: null }) });
    await q.settle();
    expect(q.el('chest-problem').hidden).toBe(true);
  });
  it('a chest that cannot be read is said at the top and in the list, never shown as empty or still loading (2026-11-07)', async () => {
    const words = 'The Iron Chest file is missing; nothing is shared until it is restored from a backup.';
    const p = runPage(renderChest('n'), { path: '/chest', api: () => { throw new Error(words); } });
    await p.settle();
    expect(p.el('chest-problem').hidden).toBe(false);
    expect(p.el('chest-problem').textContent).toBe(words);
    expect(p.el('items').innerHTML).toContain('could not be read');
    expect(p.el('items').innerHTML).not.toContain('Loading');
    expect(p.el('items').innerHTML).not.toContain('Nothing in the chest yet');
    expect(p.el('count').textContent).not.toBe('0');
  });
  it('after saving an item the page says what it was saved as, in words', async () => {
    const html = renderChest('n');
    // Changed 2026-11-22 (suite-fix-b): since the Iron Chest self-check (tests/chest-self-check.test.ts) the page calls /api/chest/test
    // after a save. The fake server now answers that call with the shape chestSelfCheck returns; it used to fall through to the list
    // answer, which has no rows. The toast expectation is unchanged.
    const rows = ['typed', 'spaced', 'encoded', 'sentence'].map(form => ({ form, words: form, stopped: true, why: '' }));
    const p = runPage(html, { path: '/chest', api: (path) => (path === '/api/chest/add' ? { item: { id: 'c1', kind: 'id', held: 0 } } : path === '/api/chest/test' ? { id: 'c1', rows, stopped: 4, total: 4, headline: 'Tested 4 ways. It never left.' } : { encrypted: true, items: [], incidents: [] }) });
    const form = p.el('add');
    await form.listeners.submit[0]({ preventDefault() {}, target: form });
    await p.settle();
    expect(p.toasts.map(t => t.msg)).toContain('Saved as an ID number. Shrugbit blocks it from every app, model and export, in any form its check recognises.');
    expect(p.el('check-title').textContent).toBe('Tested 4 ways. It never left.');
  });
  it('a check answer without its rows is said as a check that could not run, and the item is said to be still saved (no throw)', async () => {
    const html = renderChest('n');
    const p = runPage(html, { path: '/chest', api: (path) => (path === '/api/chest/add' ? { item: { id: 'c1', kind: 'id', held: 0 } } : { encrypted: true, items: [], incidents: [] }) });
    const form = p.el('add');
    await form.listeners.submit[0]({ preventDefault() {}, target: form });
    await p.settle();
    expect(p.toasts.map(t => t.msg)).toContain('Saved as an ID number. Shrugbit blocks it from every app, model and export, in any form its check recognises.');
    expect(p.el('check-title').textContent).toBe('The check could not run.');
    expect(p.el('check-warn').textContent).toContain('The item is still saved in the chest.');
    expect(p.el('check-warn').hidden).toBe(false);
  });
});

describe('3. Import: the sample is on the Import page, and its result says it was made-up data', () => {
  it('the page offers it, and the result has next steps instead of save buttons', async () => {
    const html = renderImport({ notes: 0, sorting: false }, 'n');
    expect(html).toContain('No export at hand?');
    expect(html).toContain('data-action="sample"');
    const report = { label: 'ChatGPT export', docs: 2, ms: 5, sentences: 3, tokens: { imported: 10, dropped: 2, considered: 12 }, byState: { shareable: 0, pending: 8, secret: 2, quarantined: 0, dropped: 0 }, spansByState: { shareable: 0, pending: 2, secret: 1, quarantined: 1, dropped: 0 }, bySilo: [], unsorted: { sentences: 0, tokens: 0 }, dropped: [], skippedFiles: [], notes: [], secrets: [{ doc: 'Router', reason: 'password' }], injections: [], locked: [] };
    const p = runPage(html, { path: '/import', api: () => ({ conversations: 10, ms: 7, report }) });
    await p.handlers.sample(p.el('sample'));
    await p.settle();
    expect(p.calls.map(c => c.path)).toEqual(['/api/import/sample']);
    const out = p.el('report').innerHTML as string;
    expect(out).toContain('This was made-up data, so nothing was added to your vault.');
    expect(out).toContain('Import my own history');
    expect(out).not.toContain('data-action="commit"');
    expect(out).not.toContain('data-action="commit-share"');
    expect(out).toContain('<strong>1</strong> sentence</div>');
  });
  it('the Start page sample says made-up data and offers what was found and the person\'s own import', async () => {
    const html = renderWelcome({ notes: 0 }, 'n');
    expect(html).toContain('href="/import#sample"');
    const p = runPage(html, { path: '/', api: () => ({ source: 'ChatGPT', conversations: 10, secrets: 3, privateDetails: 5, instructions: 1, aiReplies: 12, ms: 9 }) });
    await p.handlers.sample(p.el('sample-btn'));
    expect(p.el('result-detail').textContent).toContain('This was made-up data, so nothing was added to your vault.');
    expect(p.el('found').innerHTML).toContain('hidden instruction blocked');
    expect(p.el('found').innerHTML).not.toContain('quarantined');
  });
});

let server: http.Server;
let origin = '';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ux-2026-10-27-'));
let ref = '';
beforeAll(async () => {
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  origin = `http://127.0.0.1:${port}`;
  const n = addItem({ kind: 'note', title: 'Weekend climbing', text: 'I climb at the bouldering gym on Saturdays.', share: 'personal' }, root);
  createGrant({ vendor: 'Trip app', kinds: [...KINDS], shares: ['personal'], silos: ['interests', 'other'], days: 30 }, root);
  ref = noteRef(n.id, root);
  server = createUiServer({ port, mcpPort: port + 1, root, localAuth: true });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
const get = async (p: string, key = true) => fetch(`${origin}${p}`, { headers: key ? { Cookie: `shrugbit_local_${new URL(origin).port}=${readLocalKey(root)}` } : {} });

describe('4. A note\'s page shows who has already read it first; on Me, the title opens the note', () => {
  it('"Who has already read this" comes before "Who could read this now", in sentences, not tokens', async () => {
    const html = await (await get(`/note/${encodeURIComponent(ref)}`)).text();
    const read = html.indexOf('<h2 id="seen">Who has already read this</h2>');
    const could = html.indexOf('Who could read this now');
    expect(read).toBeGreaterThan(0);
    expect(could).toBeGreaterThan(read);
    expect(html).toContain('Trip app');
    expect(html).not.toMatch(/receives \d+ of \d+ tokens/);
    expect(html).not.toContain('What each connected app gets from this note');
    expect(html).toMatch(/would get (nothing from this note|the whole note|\d+ of \d+ sentences?)/);
  });
  it('without the browser key the note page says nothing of it (the renamed section included)', async () => {
    const r = await get(`/note/${encodeURIComponent(ref)}`, false);
    expect(r.status).toBe(401);
    const text = await r.text();
    for (const secret of ['Who has already read this', 'Who could read this now', 'Weekend climbing', 'Trip app']) expect(text).not.toContain(secret);
  });
  it('on Me, each note\'s title is a link to its page', async () => {
    const html = await (await get('/me')).text();
    expect(html).toContain(`<a class="v-title" href="/note/${encodeURIComponent(ref)}">Weekend climbing</a>`);
    expect(html).toContain('Open note: sentences and who has read it</a>');
    expect(listContext(root)).toHaveLength(1);
  });
});

describe('5. The self-check never blames the person for Shrugbit\'s own file; it names the tools Guard does not check', () => {
  it('a plain file in a folder only Shrugbit writes to is called Shrugbit\'s doing', () => {
    const fix = plainFileFix([path.join('guard', 'wrapped.json')]);
    expect(fix).toContain('This is not something you did');
    expect(fix).not.toMatch(/if you put it there|Move the file/i);
    const other = plainFileFix(['notes.txt']);
    expect(other).toContain('You did nothing wrong');
  });
  it('a FAIL for a plain file in guard/ uses that wording', async () => {
    const enc = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ux-enc-'));
    const { encryptVault } = await import('../src/secure/vault-fs.js');
    encryptVault(enc, { keychain: false, passphrase: 'made up passphrase' });
    fs.mkdirSync(path.join(enc, 'guard'), { recursive: true });
    fs.writeFileSync(path.join(enc, 'guard', 'wrapped.json'), '{}\n');
    const files = (await runSelftest({ root: enc, configs: {} } as never)).results.find(c => c.id === 'files')!;
    expect(files.verdict).toBe('FAIL');
    expect(files.fix).toContain('This is not something you did');
    fs.rmSync(enc, { recursive: true, force: true });
  });
  it('the ATTENTION names the app and its tools, and the share copy keeps counts only', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ux-apps-'));
    const file = path.join(dir, 'claude_desktop_config.json');
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { filesystem: { command: 'npx', args: ['files'] }, gmail: { command: 'node', args: ['/m/gmail.js'] } } }));
    const g = (await runSelftest({ root: dir, configs: { 'Claude Desktop': file } } as never)).results.find(c => c.id === 'guard')!;
    expect(g.verdict).toBe('ATTENTION');
    expect(g.sentence).toBe('2 tools in Claude Desktop (filesystem, gmail) are not checked by Guard.');
    expect(g.fix).toMatch(/^Open the Guard page and press Protect/);
    expect(g.share).not.toMatch(/filesystem|gmail|Claude Desktop/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it('the check page puts an Open Guard button under that ATTENTION', async () => {
    const results = [{ id: 'guard', title: 'Guard is in front of your AI app', verdict: 'ATTENTION', sentence: 's', fix: 'f', details: [], share: 'x' }, { id: 'files', title: 'Files at rest', verdict: 'PASS', sentence: 's', details: [], share: 'y' }];
    const p = runPage(renderCheck('n'), { path: '/check', api: () => ({ results, share: '', counts: { PASS: 1, ATTENTION: 1, FAIL: 0 } }) });
    await p.handlers['run-checks'](p.el('run'));
    const out = p.el('results').innerHTML as string;
    expect(out.match(/href="\/guard"/g)).toHaveLength(1);
    expect(out.indexOf('href="/guard"')).toBeLessThan(out.indexOf('data-check="files"'));
  });
});

describe('7. Times in the viewer\'s own time; "Failed to fetch" in words', () => {
  it('a day is written with its exact moment and shown as the viewer\'s own date', () => {
    expect(day('2026-11-26T23:30:00.000Z')).toBe('<time datetime="2026-11-26T23:30:00.000Z" data-day="1">2026-11-26</time>');
    const html = page({ title: 't', tab: 'share', body: day('2026-11-26T23:30:00.000Z'), nonce: 'n' });
    const t = { dataset: { day: '1' }, getAttribute: () => '2026-11-26T23:30:00.000Z', title: '', textContent: '' };
    runPage(html, { query: { 'time[datetime]': [t as never] } });
    const d = new Date('2026-11-26T23:30:00.000Z');
    expect(t.textContent).toBe(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  });
  it('a connection\'s end date on the Share page is one of those days', () => {
    const g = createGrant({ vendor: 'Dated app', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], days: 30 }, fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ux-g-'))).grant;
    const html = renderShare({ grants: [g], access: [], ledger: [], mcpUrl: 'http://127.0.0.1:1/mcp', projectDir: '/x', home: '/h', counts: { shareable: 0, privateCount: 0, unreviewed: 0 }, presets: [], slices: {} }, 'n');
    expect(html).toContain(`until <time datetime="${g.expires}" data-day="1">`);
  });
  it('when Shrugbit does not answer, a page says so instead of "Failed to fetch"', async () => {
    const p = runPage(renderCheck('n'), { path: '/check', down: true });
    await expect(p.handlers['run-checks'](p.el('run'))).rejects.toThrow(NO_ANSWER);
    expect(NO_ANSWER).toBe('Shrugbit did not answer. Is it still running?');
    const imp = runPage(renderImport({ notes: 0, sorting: false }, 'n'), { path: '/import', down: true });
    imp.el('paste-form').listeners.submit[0]({ preventDefault() {}, target: { text: { value: 'a fact' } } });
    await imp.settle();
    expect(imp.el('report').innerHTML).toContain(NO_ANSWER);
    expect(imp.el('report').innerHTML).not.toContain('Failed to fetch');
  });
});

describe('8. After an action reloads the page, focus comes back to it', () => {
  const html = page({ title: 't', tab: 'share', body: '<div class="card"><button data-action="revoke" data-id="g_1">Revoke</button></div>', nonce: 'n', script: 'handlers.revoke = async () => { location.reload(); };' });
  const buttons = (p: ReturnType<typeof runPage>) => [0, 1, 2].map(i => {
    const b = p.el(`b${i}`);
    b.dataset.action = 'revoke';
    b.closest = (sel: string) => (sel === '[data-action]' ? b : null);
    return b;
  });
  it('a press is remembered by the page\'s own names only (action and place), never the words on the page', async () => {
    const p = runPage(html, { path: '/share' });
    const list = buttons(p);
    p.query.set('[data-action]', list);
    p.query.set('.card', []);
    list[1].id = 'g_1-made-up';
    await press(p, list[1]);
    expect((p as any).reloaded).toBe(1);
    const rec = JSON.parse(p.storage.get('shrugbit-focus')!);
    expect(rec).toMatchObject({ path: '/share', action: 'revoke', n: 1 });
    expect(JSON.stringify(rec)).not.toMatch(/Revoke|g_1/);
  });
  it('after the reload, the same place in the list gets the focus; a new visit or another page does not', () => {
    const rec = JSON.stringify({ path: '/share', at: Date.now(), id: '', action: 'revoke', n: 1, form: '', card: -1 });
    for (const [navType, path, focused] of [['reload', '/share', true], ['navigate', '/share', false], ['reload', '/me', false]] as const) {
      const holder = runPage(page({ title: 't', tab: 'share', body: '', nonce: 'n' }), { path });
      const list = buttons(holder);
      const p = runPage(html, { path, navType, storage: { 'shrugbit-focus': rec }, query: { '[data-action]': list } });
      expect(list.map(b => b.focused), `${navType} ${path}`).toEqual([false, focused, false]);
      void p;
      expect(p.storage.has('shrugbit-focus')).toBe(false);
    }
  });
  it('when the pressed item is gone, the next one in its place gets the focus', () => {
    const rec = JSON.stringify({ path: '/share', at: Date.now(), id: '', action: 'revoke', n: 5, form: '', card: -1 });
    const holder = runPage(html, { path: '/share' });
    const list = buttons(holder);
    const p = runPage(html, { path: '/share', navType: 'reload', storage: { 'shrugbit-focus': rec }, query: { '[data-action]': list } });
    expect(list.map(b => b.focused)).toEqual([false, false, true]);
    void p;
  });
});

describe('the sidebar: a plain line under the name, and Pause all apps and lock from any page', () => {
  it('every page has the button; the page shown while Shrugbit is locked does not', () => {
    const html = page({ title: 't', tab: 'me', body: '', nonce: 'n' });
    expect(html).toContain('<small>Your private vault, on this Mac</small>');
    expect(html).not.toContain('local, yours');
    expect(html).toContain('data-action="side-lock">Pause all apps and lock</button>');
    const locked = renderUnlock({ encrypted: true, unlocked: false, methods: ['passphrase'], state: 'encrypted' } as never, 'n');
    expect(locked).not.toContain('data-action="side-lock"');
  });
  it('it asks first, then pauses every app and locks', async () => {
    const p = runPage(page({ title: 't', tab: 'me', body: '', nonce: 'n' }), { path: '/me', api: () => ({ paused: 2, locked: true }) });
    await p.handlers['side-lock']();
    expect(p.confirms).toHaveLength(1);
    expect(p.calls.map(c => c.path)).toEqual(['/api/panic']);
    expect(p.toasts.map(t => t.msg)).toContain('2 apps paused, vault locked.');
  });
});
