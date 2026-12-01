// The Share page's access log used to show tool names (get_context, fetch), raw ids (n_5bbb...) and "download or you".
// A parent could not answer "what did the app read?". These tests pin the plain sentence for each kind of line, that a
// secret title is shown as the Me page shows it, and that the page's main row text carries no raw id or tool name.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { accessWords, type TitleLookup } from '../src/ui/access-words.js';
import { renderShare } from '../src/ui/share.js';
import type { AccessEntry } from '../src/connect/ledger.js';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { appendAccess } from '../src/connect/ledger.js';
import { publicId } from '../src/connect/mcp.js';
import { analyzeVault, safeTitle } from '../src/sentinel/analyze.js';
import { createUiServer } from '../src/server.js';

const TITLES: Record<string, string> = { a1: 'Book club', a2: 'Tomatoes', a3: 'Choir', a4: 'Garden', a5: 'Untitled note' };
const lookup: TitleLookup = id => TITLES[id] ?? null;
const e = (o: Partial<AccessEntry>): AccessEntry => ({ ts: '2026-11-18T10:00:00.000Z', grantId: 'g1', vendor: 'Claude', surface: 'mcp-http', action: 'search', ids: [], bytes: 10, outcome: 'ok', ...o });

describe('accessWords: one log line in plain words', () => {
  it('a search names up to three titles, then how many more', () => {
    expect(accessWords(e({ ids: ['a1', 'a2', 'a3'] }), lookup)).toEqual({ sentence: 'Claude searched your notes and saw the titles of 3 notes: Book club, Tomatoes, Choir.', result: 'Allowed' });
    expect(accessWords(e({ ids: ['a1', 'a2', 'a3', 'a4', 'a5'] }), lookup).sentence).toBe('Claude searched your notes and saw the titles of 5 notes: Book club, Tomatoes, Choir and 2 more.');
    expect(accessWords(e({ ids: ['a1'] }), lookup).sentence).toBe('Claude searched your notes and saw the title of 1 note: Book club.');
    expect(accessWords(e({ ids: [] }), lookup).sentence).toBe('Claude searched your notes and found nothing.');
  });
  it('opening one note names it', () => {
    expect(accessWords(e({ action: 'fetch', ids: ['a1'] }), lookup)).toEqual({ sentence: 'Claude opened the note “Book club”.', result: 'Allowed' });
  });
  it('get_context says how many notes, without a tool name', () => {
    expect(accessWords(e({ action: 'get_context', ids: ['a1', 'a2', 'a3', 'a4'] }), lookup).sentence).toBe('Claude read everything it is allowed to read (4 notes).');
  });
  it('a refused open says Refused', () => {
    expect(accessWords(e({ action: 'fetch', outcome: 'denied' }), lookup)).toEqual({ sentence: 'Claude tried to open a note it may not read. Refused.', result: 'Refused' });
  });
  it('the other results have plain words', () => {
    expect(accessWords(e({ action: 'fetch', outcome: 'not_found' }), lookup).result).toBe('Not found');
    expect(accessWords(e({ action: 'fetch', outcome: 'error' }), lookup).result).toBe('Failed');
    expect(accessWords(e({ action: 'search', outcome: 'rate_limited' }), lookup).result).toBe('Too many requests');
  });
  it('your own actions are told as "You"', () => {
    expect(accessWords(e({ grantId: null, vendor: 'encrypted backup (download)', surface: 'export', action: 'backup' }), lookup).sentence).toBe('You downloaded an encrypted backup.');
    expect(accessWords(e({ grantId: null, vendor: 'you', surface: 'export', action: 'lock everything', ids: ['2 connections paused'] }), lookup).sentence).toBe('You locked everything.');
    expect(accessWords(e({ grantId: null, vendor: 'download for a friend', surface: 'export', action: 'export shareable', ids: ['a1', 'a2'] }), lookup).sentence).toBe('You downloaded a file with 2 notes in it.');
  });
  it('an unknown action falls back to a neutral sentence and never throws', () => {
    expect(accessWords(e({ action: 'frobnicate' }), lookup)).toEqual({ sentence: 'Claude made a request (frobnicate).', result: 'Allowed' });
    expect(() => accessWords({ ts: 'x', grantId: null, vendor: '', surface: 'mcp-http', action: undefined as never, ids: undefined as never, bytes: 0, outcome: 'weird' as never }, lookup)).not.toThrow();
  });
  it('a secret title is shown as Me shows it, and the real title never appears', () => {
    const s = accessWords(e({ action: 'fetch', ids: ['a5'] }), lookup).sentence;
    expect(s).toBe('Claude opened the note “Untitled note”.');
  });
  it('an ask that waits for the person reads "Waiting for you", never "Allowed" (2026-11-21, live strip review)', () => {
    for (const [action, sentence] of [
      ['request_access', 'Claude asked to see more of your notes. You decide.'],
      ['request_proof', 'Claude asked you for a yes-or-no proof.'],
      ['propose_memory', 'Claude suggested something to remember. It waits for your OK.'],
    ] as const) {
      const w = accessWords(e({ action }), lookup);
      expect(w, action).toEqual({ sentence, result: 'Waiting for you', waiting: true });
      // Refused, the same asks still read Refused, with no waiting mark.
      const no = accessWords(e({ action, outcome: 'denied' }), lookup);
      expect(no.result, action).toBe('Refused');
      expect(no.waiting, action).toBeUndefined();
    }
  });
  it('a title that is a note\'s first sentence ends the line once: no double full stop (2026-11-21, live strip review)', () => {
    const t: TitleLookup = id => ({ s1: 'I paint harbours on weekends.', s2: 'Is the knee better?', s3: 'Choir' } as Record<string, string>)[id] ?? null;
    expect(accessWords(e({ ids: ['s1'] }), t).sentence).toBe('Claude searched your notes and saw the title of 1 note: I paint harbours on weekends.');
    expect(accessWords(e({ ids: ['s3', 's2'] }), t).sentence).toBe('Claude searched your notes and saw the titles of 2 notes: Choir, Is the knee better?');
    expect(accessWords(e({ action: 'resources/list', ids: ['s1'] }), t).sentence).toBe('Claude looked at the list of your notes and saw the titles of 1 note: I paint harbours on weekends.');
    expect(accessWords(e({ action: 'ask', ids: ['s1'] }), t).sentence).toBe('Claude asked a question and Shrugbit answered it from 1 note: I paint harbours on weekends.');
    expect(accessWords(e({ ids: ['s3'] }), t).sentence).toBe('Claude searched your notes and saw the title of 1 note: Choir.');
  });
  it('an id with no current note reads as removed', () => {
    expect(accessWords(e({ action: 'fetch', ids: ['n_gone'] }), lookup).sentence).toBe('Claude opened a note you have since removed.');
    expect(accessWords(e({ ids: ['a1', 'n_gone'] }), lookup).sentence).toContain('Book club, a note you have since removed.');
  });
  it('a failing lookup is treated as removed, never thrown', () => {
    expect(accessWords(e({ action: 'fetch', ids: ['a1'] }), () => { throw new Error('x'); }).sentence).toBe('Claude opened a note you have since removed.');
  });
});

const RAW = /\bn_[0-9a-f]{6,}|\b(get_context|resources\/read|resources\/list|slice_read|get_offer)\b|note-[a-z]+-[a-z]+-/;
const mainText = (html: string) => html.slice(html.indexOf('<h2>Access log</h2>'), html.indexOf('<h2>Encrypted backup</h2>')).replace(/<details[\s\S]*?<\/details>/g, '');

describe('the Share page access log', () => {
  const access: AccessEntry[] = [
    e({ action: 'get_context', ids: ['note-next-month-the-book-club-is-reading-gilead-by-mari', 'n_5bbb3f6d4b37de13c628'] }),
    e({ action: 'fetch', ids: ['n_5bbb3f6d4b37de13c628'] }),
    e({ action: 'resources/read', outcome: 'denied' }),
    e({ grantId: null, vendor: 'you', surface: 'export', action: 'lock everything', ids: ['1 connection paused'] }),
  ];
  const html = renderShare({ grants: [], access, noteTitles: { 'n_5bbb3f6d4b37de13c628': 'Book club' }, mcpUrl: 'http://127.0.0.1:1/mcp', projectDir: '/x', home: '/h', counts: { shareable: 0, privateCount: 0, unreviewed: 0 }, presets: [], slices: {} } as never, 'n');
  it('the main row text has no raw id, slug or tool name, and says what happened', () => {
    const main = mainText(html);
    expect(main).not.toMatch(RAW);
    expect(main).not.toContain('download or you');
    expect(main).toContain('Claude opened the note “Book club”.');
    expect(main).toContain('You locked everything.');
    expect(main).toContain('Refused');
    expect(main).toContain('<th>What happened</th>');
  });
  it('an expert still finds the old record inside Technical details', () => {
    const d = [...html.matchAll(/<details class="explain"><summary>Technical details<\/summary>([\s\S]*?)<\/details>/g)].map(m => m[1]).join(' ');
    expect(d).toContain('get_context');
    expect(d).toContain('n_5bbb3f6d4b37de13c628');
  });
  it('a title with markup is escaped', () => {
    const h = renderShare({ grants: [], access: [e({ action: 'fetch', ids: ['x'] })], noteTitles: { x: '<img src=x onerror=alert(1)>' }, mcpUrl: 'u', projectDir: '/x', home: '/h', counts: { shareable: 0, privateCount: 0, unreviewed: 0 }, presets: [], slices: {} } as never, 'n');
    expect(h).not.toContain('<img src=x');
  });
});

// The real route: a note, a connection, and an app's reads written as the server writes them (its own id, and the id the app was given).
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-access-words-'));
fs.writeFileSync(path.join(root, 'practice-vault.json'), '{"v":1}\n');
let server: http.Server; let base = '';
const SECRET = 'zebra-correct-staple-9917';
beforeAll(async () => {
  addItem({ kind: 'note', title: 'Book club plans', text: 'Next month the book club is reading Gilead.', share: 'personal' }, root);
  addItem({ kind: 'note', title: `Wifi password is ${SECRET}`, text: `The wifi password is ${SECRET} for the guests.`, share: 'personal' }, root);
  const { grant } = createGrant({ vendor: 'Claude', kinds: ['note'], shares: ['personal'] }, root);
  const an = analyzeVault(root);
  const good = an.find(a => a.file.title === 'Book club plans')!.file.id;
  const held = an.find(a => a.file.body.includes('guests'))!;
  if (!held.titleHeld) throw new Error('fixture: the secret title was not held');
  appendAccess({ grantId: grant.id, vendor: 'Claude', surface: 'mcp-http', action: 'fetch', ids: [good], bytes: 5, outcome: 'ok' }, root);
  appendAccess({ grantId: grant.id, vendor: 'Claude', surface: 'mcp-http', action: 'fetch', ids: [publicId(grant, good, root)], bytes: 5, outcome: 'ok' }, root);
  appendAccess({ grantId: grant.id, vendor: 'Claude', surface: 'mcp-http', action: 'fetch', ids: [held.file.id], bytes: 5, outcome: 'ok' }, root);
  appendAccess({ grantId: grant.id, vendor: 'Claude', surface: 'mcp-http', action: 'fetch', ids: ['note-deleted-long-ago'], bytes: 5, outcome: 'ok' }, root);
  const port = await new Promise<number>(res => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = (t.address() as net.AddressInfo).port; t.close(() => res(p)); }); });
  base = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server?.close(); fs.rmSync(root, { recursive: true, force: true }); });

describe('the /share route names notes the way the Me page does', () => {
  it('own id and the app\'s id both show the title; a secret title shows as Untitled note; a deleted note reads removed', async () => {
    const an = analyzeVault(root);
    const heldTitle = safeTitle(an.find(a => a.file.body.includes('guests'))!);
    const html = await (await fetch(`${base}/share`, { headers: { Accept: 'text/html', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' } })).text();
    const main = mainText(html);
    expect(main.match(/Claude opened the note “Book club plans”\./g)?.length).toBe(2);
    expect(main).toContain(`Claude opened the note “${heldTitle}”.`);
    expect(main).toContain('Claude opened a note you have since removed.');
    expect(main).not.toContain(SECRET);
    expect(html).not.toContain(`Wifi password is ${SECRET}`);
    expect(main).not.toMatch(RAW);
  });
});
