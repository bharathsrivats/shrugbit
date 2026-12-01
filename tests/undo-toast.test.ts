/**
 * Q8 (2026-11-21): "Done. Undo" toasts. The server side (src/ui/toast.ts, one block in src/server.ts) on the real practice vault, and
 * the page side (src/ui/layout.ts) in a small page model. Every test adds its own note, so no test needs another to have run.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openPractice, type Practice } from './helpers/ui-pages.js';
import { makeUndo, WORDS, UNDO_TTL_MS } from '../src/ui/toast.js';
import { page } from '../src/ui/layout.js';
import { miniPage } from './helpers/mini-dom.js';

const ASK = { 'X-Shrugbit-Undo': '1' };

describe('undo on the server, through the real routes', () => {
  let p: Practice;
  beforeAll(async () => { p = await openPractice(); }, 300_000);
  afterAll(async () => { await p?.close(); });

  const add = async (text: string, share = 'personal') => {
    const r = await p.post('/api/me/add', { kind: 'note', text, share });
    expect(r.status).toBe(200);
    return String(r.json.id);
  };
  const titles = async () => (await p.get('/me')).text;

  it('Remove: the toast gets a ticket, and Undo puts the note back; the ticket works once', async () => {
    const id = await add('Undo test one: the lemon tree on the balcony.');
    const r = await p.post('/api/me/trash', { id }, ASK);
    expect(r.status).toBe(200);
    const u = r.json.undo as { done: string; token: string };
    expect(u.done).toBe(WORDS.trashed);
    expect(u.token).toMatch(/^[a-f0-9]{32}$/);
    expect(await titles()).not.toContain('lemon tree');
    const back = await p.post('/api/undo', { token: u.token });
    expect(back.status).toBe(200);
    expect(back.json.done).toBe(WORDS.trashUndone);
    expect(await titles()).toContain('lemon tree');
    const again = await p.post('/api/undo', { token: u.token });
    expect(again.status).toBe(410);
  }, 60_000);

  it('a caller that does not ask (not the page) gets exactly the answer it got before: no ticket', async () => {
    const id = await add('Undo test two: the blue kettle.');
    const r = await p.post('/api/me/trash', { id });
    expect(r.status).toBe(200);
    expect(r.json.undo).toBeUndefined();
    expect(Object.keys(r.json).sort()).toEqual(['name', 'ok']);
  }, 60_000);

  it('Add: Undo moves the new note to the Trash, never deletes it', async () => {
    const r = await p.post('/api/me/add', { kind: 'note', text: 'Undo test three: the green bicycle.', share: 'personal' }, ASK);
    const u = r.json.undo as { done: string; token: string };
    expect(u.done).toBe(WORDS.added);
    const back = await p.post('/api/undo', { token: u.token });
    expect(back.json.done).toBe(WORDS.addUndone);
    expect(await titles()).not.toContain('green bicycle');
    const tidy = await p.post('/api/tidy/list', {});
    expect(JSON.stringify(tidy.json.trash)).toContain('green bicycle');
  }, 60_000);

  it('Sharing: Undo puts back the level it had, and only while nobody changed it since', async () => {
    const id = await add('Undo test four: the red notebook.', 'personal');
    const r = await p.post('/api/me/share', { id, share: 'private' }, ASK);
    const u = r.json.undo as { done: string; token: string };
    expect(u.done).toBe(WORDS.share);
    const back = await p.post('/api/undo', { token: u.token });
    expect(back.status).toBe(200);
    const after = (await p.post('/api/me/share', { id, share: 'personal' }, ASK)).json.undo as { done: string; token?: string };
    // Already personal again: nothing changed, so the toast offers no way back.
    expect(after.token).toBeUndefined();

    // Changed again before Undo: refused, and the later choice stays.
    const r2 = await p.post('/api/me/share', { id, share: 'public' }, ASK);
    await p.post('/api/me/share', { id, share: 'private' });
    const late = await p.post('/api/undo', { token: (r2.json.undo as { token: string }).token });
    expect(late.status).toBe(409);
    expect(late.json.error).toBe(WORDS.moved);
    const now = await p.post('/api/me/share', { id, share: 'private' }, ASK);
    expect((now.json.undo as { token?: string }).token).toBeUndefined();
  }, 60_000);

  it('Section: Undo moves the note back to the section it was in', async () => {
    const id = await add('Undo test five: the walnut desk.');
    const r = await p.post('/api/me/kind', { id, kind: 'memory' }, ASK);
    const u = r.json.undo as { token: string };
    await p.post('/api/undo', { token: u.token });
    const again = await p.post('/api/me/kind', { id, kind: 'note' }, ASK);
    expect((again.json.undo as { token?: string }).token).toBeUndefined();
  }, 60_000);

  it('Keep a note private (Review): Undo puts its sharing back', async () => {
    const id = await add('Undo test six: the copper pan.', 'public');
    const r = await p.post('/api/review/keep-note-private', { fileId: id }, ASK);
    const u = r.json.undo as { done: string; token: string };
    expect(u.done).toBe(WORDS.privateNote);
    await p.post('/api/undo', { token: u.token });
    const again = await p.post('/api/me/share', { id, share: 'public' }, ASK);
    expect((again.json.undo as { token?: string }).token).toBeUndefined();
  }, 60_000);

  it('Ending a connection has no way back: the toast says so and offers no Undo', async () => {
    const made = await p.post('/api/grants/create', { vendor: 'Example App', kinds: ['note'], shares: ['public'], days: 1 });
    expect(made.status).toBe(200);
    const gid = String((made.json.grant as { id?: string } | undefined)?.id ?? made.json.id ?? '');
    expect(gid).not.toBe('');
    const r = await p.post('/api/grants/revoke', { id: gid }, ASK);
    expect(r.status).toBe(200);
    expect(r.json.undo).toEqual({ done: WORDS.revoked });
  }, 60_000);

  it('a made-up ticket, or one from another site, changes nothing', async () => {
    expect((await p.post('/api/undo', { token: 'a'.repeat(32) })).status).toBe(410);
    expect((await p.post('/api/undo', {})).status).toBe(410);
    const id = await add('Undo test seven: the paper crane.');
    const r = await p.post('/api/me/trash', { id }, ASK);
    const other = await p.post('/api/undo', { token: (r.json.undo as { token: string }).token }, { Origin: 'http://evil.example' });
    expect(other.status).toBe(403);
    expect(await titles()).not.toContain('paper crane');
  }, 60_000);

  it('a Review answer (Keep private on one line): Undo puts back exactly the decisions there were before', async () => {
    const id = await add('Undo test eight: the old piano in the hall.');
    const me = (await p.get('/me')).text;
    const ref = /href="\/note\/([^"]+)"[^>]*>Undo test eight/.exec(me)?.[1] ?? '';
    expect(ref).not.toBe('');
    const key = /data-key="([a-f0-9]+)"/.exec((await p.get(`/note/${ref}`)).text)?.[1] ?? '';
    expect(key).not.toBe('');
    const r = await p.post('/api/review/decide', { fileId: id, key, hold: true }, ASK);
    expect(r.status).toBe(200);
    const u = r.json.undo as { done: string; token: string };
    expect(u.done).toBe(WORDS.decided);
    expect(u.token).toMatch(/^[a-f0-9]{32}$/);
    const back = await p.post('/api/undo', { token: u.token });
    expect(back.json.done).toBe(WORDS.decideUndone);
    // The line has no decision of the person's again: the same hold now counts as a change and offers a way back once more.
    const again = await p.post('/api/review/decide', { fileId: id, key, hold: true }, ASK);
    expect((again.json.undo as { token?: string }).token).toMatch(/^[a-f0-9]{32}$/);
    // And once held, holding again changes nothing, so no Undo is offered.
    const twice = await p.post('/api/review/decide', { fileId: id, key, hold: true }, ASK);
    expect((twice.json.undo as { token?: string }).token).toBeUndefined();
  }, 60_000);
});

describe('undo tickets, by themselves', { timeout: 60_000 }, () => {
  const deps = (t: { now: number }) => {
    const notes = new Map([['n1', { share: 'personal', kind: 'note' }]]);
    const routes: string[] = [];
    return {
      notes, routes,
      d: {
        api: async (r: string, b: Record<string, unknown>) => { routes.push(r); if (r === '/api/me/share') notes.set(String(b.id), { ...notes.get(String(b.id))!, share: String(b.share) }); return {}; },
        note: (id: string) => notes.get(id) ?? null,
        decisions: () => ({}), copiesOf: () => [], putDecisions: () => {},
        fail: (s: number, m: string) => Object.assign(new Error(m), { status: s }),
        now: () => t.now,
      },
    };
  };

  it('a ticket expires after 30 seconds and then changes nothing', async () => {
    const t = { now: 1000 };
    const { d, notes, routes } = deps(t);
    const u = makeUndo(d);
    const was = u.before('/api/me/share', { id: 'n1' });
    notes.set('n1', { share: 'private', kind: 'note' });
    const offer = u.after('/api/me/share', { id: 'n1' }, {}, was)!;
    t.now += UNDO_TTL_MS + 1;
    await expect(u.run(offer.token)).rejects.toMatchObject({ status: 410 });
    expect(routes).toEqual([]);
    expect(notes.get('n1')!.share).toBe('private');
  });

  it('the way back is the page\'s own route, and it restores the level before, not a looser one', async () => {
    const t = { now: 0 };
    const { d, notes, routes } = deps(t);
    const u = makeUndo(d);
    const was = u.before('/api/me/share', { id: 'n1' });
    notes.set('n1', { share: 'public', kind: 'note' });
    const offer = u.after('/api/me/share', { id: 'n1' }, {}, was)!;
    await u.run(offer.token);
    expect(routes).toEqual(['/api/me/share']);
    expect(notes.get('n1')!.share).toBe('personal');
  });
});

describe('the toast on the page', { timeout: 60_000 }, () => {
  const html = page({ title: 'Me', tab: 'me', nonce: 'n', body: '<h1>Me</h1><button id="act" type="button">Act</button>', script: "document.getElementById('act').addEventListener('click', () => { api('/api/me/trash', { id: 'x' }); });" });
  const TOKEN = 'b'.repeat(32);

  it('an answer with a ticket shows the words and an Undo button, announced politely, and asks for a ticket', async () => {
    const m = miniPage(html, { api: (path) => (path === '/api/me/trash' ? { ok: true, name: 'n', undo: { done: 'Moved to the Trash.', token: TOKEN } } : {}) });
    m.doc.getElementById('act')!.click();
    await m.settle();
    expect(m.calls[0].headers['X-Shrugbit-Undo']).toBe('1');
    const stack = m.doc.getElementById('toast-stack')!;
    expect(stack.getAttribute('aria-live')).toBe('polite');
    expect(stack.children.length).toBe(1);
    expect(stack.children[0].textContent).toBe('Moved to the Trash.Undo');
    const b = stack.querySelector('button')!;
    expect(b.textContent).toBe('Undo');
    expect(b.getAttribute('aria-keyshortcuts')).toBe('Meta+Z Control+Z');
  });

  it('Undo sends the ticket, shows what was undone, and reloads the page', async () => {
    const m = miniPage(html, { api: (path) => (path === '/api/me/trash' ? { ok: true, undo: { done: 'Moved to the Trash.', token: TOKEN } } : path === '/api/undo' ? { done: 'Put back.' } : {}) });
    m.doc.getElementById('act')!.click();
    await m.settle();
    m.doc.getElementById('toast-stack')!.querySelector('button')!.click();
    await m.settle();
    expect(m.calls.find(c => c.path === '/api/undo')?.body).toEqual({ token: TOKEN });
    expect(m.doc.getElementById('toast-stack')!.children[0].textContent).toBe('Put back.');
    m.tick(1000);
    expect(m.reloads).toBe(1);
  });

  it('it goes after six seconds; the pointer or the keyboard on it holds it', async () => {
    const m = miniPage(html, { api: () => ({ undo: { done: 'Moved to the Trash.', token: TOKEN } }) });
    m.doc.getElementById('act')!.click();
    await m.settle();
    const stack = m.doc.getElementById('toast-stack')!;
    m.tick(5900);
    expect(stack.children.length).toBe(1);
    stack.children[0].dispatch('focusin');
    m.tick(60_000);
    expect(stack.children.length).toBe(1);
    stack.children[0].dispatch('focusout');
    m.tick(6000);
    expect(stack.children.length).toBe(0);
  });

  it('Cmd-Z (or Ctrl-Z) outside a text field presses Undo; inside a text field it is the field\'s own undo', async () => {
    const withField = page({ title: 'Me', tab: 'me', nonce: 'n', body: '<button id="act" type="button">Act</button><input id="f" type="text">', script: "document.getElementById('act').addEventListener('click', () => { api('/api/me/trash', { id: 'x' }); });" });
    const m = miniPage(withField, { api: (path) => (path === '/api/undo' ? { done: 'Put back.' } : { undo: { done: 'Moved to the Trash.', token: TOKEN } }) });
    m.doc.getElementById('act')!.click();
    await m.settle();
    m.doc.getElementById('f')!.focus();
    m.doc.key('z', { metaKey: true });
    await m.settle();
    expect(m.calls.some(c => c.path === '/api/undo')).toBe(false);
    m.doc.getElementById('act')!.focus();
    const e = m.doc.key('z', { ctrlKey: true });
    await m.settle();
    expect(e.defaultPrevented).toBe(true);
    expect(m.calls.some(c => c.path === '/api/undo')).toBe(true);
  });

  it('a change with no way back shows its words without an Undo button', async () => {
    const m = miniPage(html, { api: () => ({ ok: true, undo: { done: WORDS.revoked } }) });
    m.doc.getElementById('act')!.click();
    await m.settle();
    const t = m.doc.getElementById('toast-stack')!.children[0];
    expect(t.textContent).toBe(WORDS.revoked);
    expect(t.querySelector('button')).toBeNull();
  });

  it('carried across the reload that follows most changes: only the words and the ticket are kept, and only briefly', async () => {
    const m = miniPage(html, { api: () => ({ undo: { done: 'Sharing changed.', token: TOKEN } }) });
    m.doc.getElementById('act')!.click();
    await m.settle();
    const kept = JSON.parse(m.storage.get('shrugbit-undo')!);
    expect(Object.keys(kept).sort()).toEqual(['at', 'done', 'token']);
    const next = miniPage(html, { storage: { 'shrugbit-undo': JSON.stringify(kept) } });
    expect(next.doc.getElementById('toast-stack')!.children[0].textContent).toBe('Sharing changed.Undo');
    const stale = miniPage(html, { storage: { 'shrugbit-undo': JSON.stringify({ ...kept, at: Date.now() - 60_000 }) } });
    expect(stale.doc.getElementById('toast-stack')!.children.length).toBe(0);
    expect(stale.storage.has('shrugbit-undo')).toBe(false);
  });

  it('at most three at once, the oldest goes first', async () => {
    let n = 0;
    const m = miniPage(html, { api: () => ({ undo: { done: `Change ${++n}.`, token: TOKEN } }) });
    for (let i = 0; i < 5; i++) { m.doc.getElementById('act')!.click(); await m.settle(); }
    const words = m.doc.getElementById('toast-stack')!.children.map(c => c.children[0].textContent);
    expect(words).toEqual(['Change 3.', 'Change 4.', 'Change 5.']);
  });

  it('on a phone the toasts sit above the parts bar, at the foot, away from the main action at the top', () => {
    expect(html).toMatch(/@media \(max-width: 900px\) \{ \.toasts \{ bottom: calc\(4\.75rem \+ env\(safe-area-inset-bottom\)\); \}/);
    expect(html).toMatch(/\.toasts \{ position: fixed; left: 50%; bottom: 1rem;/);
  });
});
