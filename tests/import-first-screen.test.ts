// The first result screen after an import. After a file or a pasted list, the simple view shows one screen:
// three counts, up to three masked example lines, "Keep it on this Mac", and "See everything". The full report is the same as before,
// folded in the simple view and drawn directly in the advanced view. Nothing new is analysed: every number comes from the report.
// The page script draws the screen in the browser, so these tests run the page's own script (tests/helpers/page-vm.ts) with the
// report the real import code makes from sample files.
import { describe, it, expect } from 'vitest';
import { writeZip } from '../src/import/index.js';
import { prepareImportMany, type ImportReport } from '../src/import/report.js';
import { sampleChatgptExport } from '../src/import/sample-export.js';
import { renderImport } from '../src/ui/import.js';
import { runPage } from './helpers/page-vm.js';
import { find, read, wordsDrawn } from './helpers/html-view.js';

const te = new TextEncoder();
const SECRET = 'lamp-harbor-77';
const chat = (name: string, text: string, i: number) => ({ uuid: `u${i}`, name, summary: '', created_at: '2026-09-01T10:00:00Z', updated_at: '2026-09-01T11:00:00Z',
  chat_messages: [{ uuid: `m${i}`, sender: 'human', text, content: [{ type: 'text', text }], created_at: '2026-09-01T10:00:00Z', attachments: [], files: [] }] });
const claudeZip = () => writeZip([
  { path: 'conversations.json', data: te.encode(JSON.stringify([
    chat('Home network', `my apartment router login is admin / ${SECRET}`, 1),
    chat('Weekend plans', 'I like long hikes and quiet cafes on weekends. I prefer short, direct answers.', 2),
    chat('Doctor visit', 'I take metformin for my type 2 diabetes and my doctor is Dr. Rao.', 3),
  ])) },
  { path: 'users.json', data: te.encode('[]') },
], { date: new Date('2026-09-01T00:00:00Z') });
const report = (): ImportReport => JSON.parse(JSON.stringify(prepareImportMany([{ name: 'claude-export.zip', input: { zip: claudeZip() } }]).report));

/** The Import page after one file was chosen and the server answered with this report. */
async function afterImport(rep: ImportReport, extra: Record<string, unknown> = {}) {
  const html = renderImport({ notes: 0, sorting: false }, 'n');
  const p = runPage(html, { path: '/import', api: (x: string) => (x === '/api/import/preview' ? { token: 't1', report: rep } : x === '/api/import/commit' ? { added: rep.docs, total: rep.docs, sorting: 'Sorting starts soon.', share: 'private' } : extra[x] ?? {}) });
  p.el('file-in').files = [{ name: 'claude-export.zip', size: 10 }];
  p.el('file-in').dispatchEvent({ type: 'change' });
  await p.settle();
  return p;
}
/** The report area's markup, split into the result screen and the rest. */
const markup = (p: Awaited<ReturnType<typeof afterImport>>) => String(p.el('report').innerHTML);
const result = (m: string) => /<div class="card basic" id="result">[\s\S]*?<\/div><\/div>(?=<div class="card" id="full-card">)/.exec(m)?.[0] ?? '';
const tiles = (m: string) => [...m.matchAll(/<div class="r-tile"><strong>([\d,]+)<\/strong><span>([^<]+)<\/span>/g)].map(x => [Number(x[1].replace(/,/g, '')), x[2]] as const);

describe('the result screen after an import', () => {
  it('an empty file: nothing to keep, so no Keep or Save button anywhere and choosing another file is the main button', async () => {
    const rep: ImportReport = JSON.parse(JSON.stringify(prepareImportMany([{ name: 'empty.txt', input: { files: [{ path: 'empty.txt', data: new Uint8Array(0) }] } as never }]).report));
    expect(rep.docs).toBe(0);
    const m = markup(await afterImport(rep));
    expect(m).not.toMatch(/data-action="(?:keep|commit|commit-share|distill)"/);
    expect(m).not.toContain('Keep it on this Mac');
    expect(/<button class="primary"[^>]*>([^<]+)</.exec(m)?.[1]).toBe('Choose another file');
    expect(m).toContain('Nothing was imported: no text written by you was found.');
  });

  it('shows three counts that match the report, each line counted once, the middle one never called private when it is waiting', async () => {
    const rep = report();
    const m = markup(await afterImport(rep));
    const t = tiles(result(m));
    expect(t.map(x => x[1])).toEqual(['everyday lines', 'kept back for now', 'secrets locked away']);
    const area = (locked: boolean) => rep.bySilo.filter(s => (s.posture === 'locked') === locked).reduce((a, s) => a + s.sentences, 0);
    expect(t[2][0]).toBe(rep.credentials.count);
    expect(rep.credentials.count).toBeGreaterThanOrEqual(1);
    expect(t[0][0] + t[1][0] + t[2][0]).toBe(area(false) + area(true) + rep.unsorted.sentences + rep.spansByState.secret);  // every line once
    expect(t[0][0] + t[1][0] + t[2][0]).toBeLessThanOrEqual(rep.sentences);
    expect(result(m)).toMatch(new RegExp(`Kept back: \\d+ in private areas, ${rep.unsorted.sentences} waiting to be sorted\\. Each line counts once\\.`));
  });
  it('a line no rule has placed yet is waiting, never private', async () => {
    const rep = report();
    rep.bySilo = []; rep.credentials = { count: 0, findings: [] }; rep.secrets = []; rep.locked = [];
    rep.unsorted = { tokens: 40, sentences: 7 };
    const r = result(markup(await afterImport(rep)));
    expect(tiles(r)[1][0]).toBe(7);
    expect(r).toContain('Kept back: 0 in private areas, 7 waiting to be sorted.');
    expect(r).not.toContain('held back as private');
    expect(/pill share-private/.test(r)).toBe(false);
  });
  it('the counts never exceed the lines imported, even when account details also sit in an area', async () => {
    for (const [locked, open, unsorted, secretState, cred] of [[3, 2, 4, 1, 3], [0, 5, 0, 0, 2], [6, 0, 2, 2, 5], [1, 1, 1, 0, 2]] as const) {
      const rep = report();
      rep.bySilo = [{ silo: 'health', label: 'Health', posture: 'locked', tokens: 1, sentences: locked }, { silo: 'work', label: 'Work', posture: 'open', tokens: 1, sentences: open }] as any;
      rep.unsorted = { tokens: 1, sentences: unsorted };
      rep.spansByState.secret = secretState;
      rep.credentials = { count: cred, findings: rep.credentials.findings };
      rep.sentences = locked + open + unsorted + secretState;
      const t = tiles(result(markup(await afterImport(rep))));
      expect(t[0][0] + t[1][0] + t[2][0], JSON.stringify([locked, open, unsorted, secretState, cred])).toBeLessThanOrEqual(rep.sentences);
      expect(t[0][0] + t[1][0]).toBeLessThanOrEqual(rep.sentences);
    }
  });
  it('shows at most three example lines, one of each kind, and a secret line carries only dots and the reason', async () => {
    const rep = report();
    const r = result(markup(await afterImport(rep)));
    const kinds = [...r.matchAll(/<span class="pill [^"]+">([a-z]+)<\/span>/g)].map(x => x[1]);
    expect(kinds).toEqual(['private', 'locked']); // this export sorts no line as everyday, so no everyday example is claimed
    const locked = /<li><span class="pill pill-bad">locked<\/span> <span class="r-line">([^<]*)<\/span>/.exec(r)?.[1] ?? '';
    expect(locked.startsWith('•••••• ')).toBe(true);
    expect(r).not.toContain('Home network'); // the note a secret came from is not named on this screen
  });
  it('a secret value never appears in the result screen, nor anywhere in the report area', async () => {
    const m = markup(await afterImport(report()));
    expect(result(m).length).toBeGreaterThan(100);
    for (const bad of [SECRET, 'admin /', 'metformin', 'diabetes']) {
      expect(result(m), bad).not.toContain(bad);
      expect(m, bad).not.toContain(bad);
    }
  });
  it('a word with a digit in an example is masked', async () => {
    const rep = report();
    rep.titles = ['Flight 4471 to Lisbon'];
    rep.bySilo.push({ silo: 'work', label: 'Work', posture: 'open', tokens: 9, sentences: 2 } as any);
    const r = result(markup(await afterImport(rep)));
    expect(r).not.toContain('4471');
    expect(r).toContain('Flight •••••• to Lisbon');
  });
  it('the simple view draws at most 70 words of this screen', async () => {
    const r = result(markup(await afterImport(report())));
    const simple = wordsDrawn(r, 'simple');
    expect(simple.length).toBeGreaterThan(10);
    expect(simple.length).toBeLessThanOrEqual(70);
    expect(wordsDrawn(r, 'advanced')).toEqual([]); // the advanced view draws the full report instead
  });
  it('has one primary button, "Keep it on this Mac", and the quiet "See everything"', async () => {
    const r = result(markup(await afterImport(report())));
    expect([...r.matchAll(/<button class="primary"[^>]*>([^<]*)</g)].map(x => x[1])).toEqual(['Keep it on this Mac']);
    expect(r).toContain('data-action="see-all">See everything</button>');
  });
  it('"Keep it on this Mac" saves everything as private notes, shares nothing, and goes to the Notes page', async () => {
    const p = await afterImport(report());
    await p.handlers.keep();
    const c = p.calls.filter(x => x.path === '/api/import/commit');
    expect(c).toHaveLength(1);
    expect(c[0].body).toMatchObject({ token: 't1', share: 'private' });
    expect((p.ctx as any).location.href).toBe('/me');
  });
  it('a failed save stays on the page and says so', async () => {
    const html = renderImport({ notes: 0, sorting: false }, 'n');
    const rep = report();
    const p = runPage(html, { path: '/import', api: (x: string) => { if (x === '/api/import/commit') throw new Error('disk is full'); return { token: 't1', report: rep }; } });
    p.el('file-in').files = [{ name: 'a.zip', size: 10 }];
    p.el('file-in').dispatchEvent({ type: 'change' });
    await p.settle();
    await p.handlers.keep().catch(() => {});
    expect((p.ctx as any).location.href).not.toBe('/me');
  });
});

describe('the full report is still there, unchanged', () => {
  it('the advanced view draws the full report and not the result screen; "See everything" opens the folded parts in the simple view', async () => {
    const m = markup(await afterImport(report()));
    const els = read(m).els;
    expect(find(els, '#result')[0].foldedInAdvanced).toBe(true);
    const adv = wordsDrawn(m, 'advanced').join(' ');
    for (const s of ['2. What is in your Claude export', 'Passwords, keys and account details', 'Sensitive details (locked areas: identity, health, money, beliefs)', 'Without Shrugbit', 'Keep only the essentials (recommended)', 'Discard']) expect(adv, s).toContain(s);
    expect(adv).toMatch(/Save (it|all \d+) as private notes/);
    for (const id of ['full-a', 'full-b', 'full-c']) expect(find(els, `#${id}`)[0].classes, id).toContain('adv');
    const p = await afterImport(report());
    const shown: string[] = [];
    (p.ctx as any).showPart = (e: { id: string }) => { shown.push(e.id); };
    await p.handlers['see-all']();
    expect(shown).toEqual(['full-a', 'full-b', 'full-c']);
  });
  it('the simple view still draws the discard choice and the Keep button, and the full action row waits under "See everything"', async () => {
    const m = markup(await afterImport(report()));
    const simple = wordsDrawn(m, 'simple').join(' ');
    expect(simple).toContain('Keep it on this Mac');
    expect(simple).toContain('Discard');
    expect(simple).not.toContain('Keep only the essentials');
  });
});

describe('decisions are never hidden', () => {
  it('files that could not be read, and notes already in the vault with their checkbox, are drawn in the simple view', async () => {
    const rep = report();
    rep.unread = [{ name: 'broken.zip', reason: 'That is not a zip Shrugbit can read.' }];
    rep.alreadyInVault = 2;
    const m = markup(await afterImport(rep));
    const els = read(m).els;
    const box = find(els, '#already')[0];
    expect(box.foldedInSimple).toBe(false);
    expect(find(els, '#copies')[0].foldedInSimple).toBe(false);
    const alert = find(els, '[role=alert]')[0];
    expect(alert.foldedInSimple).toBe(false);
    expect(alert.text).toContain('broken.zip');
  });
  it('the checkbox choice is still sent by "Keep it on this Mac"', async () => {
    const rep = report();
    rep.alreadyInVault = 2;
    const p = await afterImport(rep);
    p.el('copies').checked = true;
    await p.handlers.keep();
    expect(p.calls.find(x => x.path === '/api/import/commit')!.body).toMatchObject({ copies: true, share: 'private' });
  });
});

describe('the sample sample and a paste', () => {
  it('a sample gets the result screen without a save button, and offers the person to import their own', async () => {
    const html = renderImport({ notes: 0, sorting: false }, 'n');
    const sampleReport = JSON.parse(JSON.stringify(prepareImportMany([{ name: 'chatgpt-export.zip', input: { zip: writeZip(sampleChatgptExport(), { date: new Date('2026-09-01T00:00:00Z') }) } }]).report));
    const p = runPage(html, { path: '/import', api: (x: string) => (x === '/api/import/sample' ? { report: sampleReport, conversations: 1, ms: 1 } : {}) });
    await p.handlers.sample(p.el('sample'));
    const r = result(markup(p));
    expect(r).toContain('Import my own history');
    expect(r).not.toContain('Keep it on this Mac');
    expect(tiles(r)).toHaveLength(3);
  });
  it('a pasted list gets the same screen', async () => {
    const html = renderImport({ notes: 0, sorting: false }, 'n');
    const rep = report();
    const p = runPage(html, { path: '/import', api: (x: string) => (x === '/api/import/preview' ? { token: 't2', report: rep } : {}) });
    p.el('paste-form').listeners.submit[0]({ target: { text: { value: 'I like hiking.' } }, preventDefault() {} });
    await p.settle();
    expect(tiles(result(markup(p)))).toHaveLength(3);
  });
});

describe('an everyday example appears only when there are everyday lines', () => {
  it('the sample sample has everyday lines, and its screen shows an everyday example', async () => {
    const html = renderImport({ notes: 0, sorting: false }, 'n');
    const rep = JSON.parse(JSON.stringify(prepareImportMany([{ name: 'chatgpt-export.zip', input: { zip: writeZip(sampleChatgptExport(), { date: new Date('2026-09-01T00:00:00Z') }) } }]).report));
    const p = runPage(html, { path: '/import', api: (x: string) => (x === '/api/import/sample' ? { report: rep, conversations: 1, ms: 1 } : {}) });
    await p.handlers.sample(p.el('sample'));
    const r = result(markup(p));
    const every = tiles(r)[0][0];
    expect(/pill pill-ok">everyday/.test(r)).toBe(every > 0);
  });
});

describe('first-run wording', () => {
  it('a result with 0 everyday lines says what to do next; one with everyday lines does not', async () => {
    const rep = report();
    const none = { ...rep, bySilo: [], credentials: { ...rep.credentials, count: 0, findings: [] } } as ImportReport;
    expect(tiles(result(markup(await afterImport(none))))[0][0]).toBe(0);
    // The hint names the button that exists on this screen, by its own label (the old words said "press Keep", a button nobody could find).
    expect(result(markup(await afterImport(none)))).toContain('Sorting runs after you press "Keep it on this Mac"');
    expect(result(markup(await afterImport(none)))).not.toContain('press Keep.');
    const some = { ...none, bySilo: [{ ...rep.bySilo[0], posture: 'open', sentences: 3 }] } as ImportReport;
    expect(result(markup(await afterImport(some)))).not.toContain('Sorting runs after you press');
  });
  it('the simulated sample with no everyday lines never tells the person to press a button that is not there', async () => {
    const rep = report();
    const none = { ...rep, bySilo: [], credentials: { ...rep.credentials, count: 0, findings: [] } } as ImportReport;
    const html = renderImport({ notes: 0, sorting: false }, 'n');
    const p = runPage(html, { path: '/import', api: (x: string) => (x === '/api/import/sample' ? { report: none, conversations: 1, ms: 1 } : {}) });
    await p.handlers.sample(p.el('sample'));
    const r = result(markup(p));
    expect(r).toContain('Import my own history');
    expect(r).not.toMatch(/press "?Keep/);
    expect(r).toContain('nothing is sorted or saved');
  });
});
