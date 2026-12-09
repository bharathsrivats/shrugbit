// Data recall: when a person decides a line should have been private, Shrugbit shows which connected apps
// received it, when and through which tool, and drafts a request to delete it per app, which the person copies and sends
// themselves. The deliveries here go through the real app handler (search, fetch, get_context) and the real download route;
// only what the real path cannot make on demand is planted: a meaning search's per-app ids, and damaged log lines.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem, listContext } from '../src/context/vault.js';
import { KINDS, type ContextFile } from '../src/context/doc.js';
import { DEFAULT_SILOS } from '../src/context/silo.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { analyzeFile, analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordUser, sentinelPaths } from '../src/sentinel/state.js';
import { appendChained, readChain } from '../src/sentinel/chain.js';
import { appendEgress, egressRecord } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, revokeGrant, type Grant } from '../src/connect/grants.js';
import { handleMcp, publicId, resetRateLimits } from '../src/connect/mcp.js';
import { appendAccess } from '../src/connect/ledger.js';
import { DRAFT_WITHHELD, deliveriesOf, noteRecall, recallView, type Delivery } from '../src/connect/recall.js';
import { COPY_JS } from '../src/ui/recall.js';
import { noteRef } from '../src/ui/ref.js';
import { createUiServer } from '../src/server.js';
import { readLocalKey } from '../src/secure/local-key.js';
import { letBrowserIn, ownOriginOf } from './helpers/own-host-open.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

const CLINIC = ['Saw Dr Quill on Tuesday about the rash.', 'The clinic is on Alder Street.', 'Bring the insurance card next time.'];
const MOVE = ['Renewal of the lease is due in March.', 'The keys to Bluebell Cottage are with Mrs Pike.'];
const CHEST_VALUE = 'Bluebell Cottage';
const TITLES = ['Clinic visit', 'Bluebell Cottage move'];

const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); });

/** A server for this vault with the browser key on, as `shrugbit serve` runs it, and this browser let in. */
async function serve(root: string) {
  const port = await freePort();
  const server = createUiServer({ port, mcpPort: port + 1, root, localAuth: true });
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const origin = ownOriginOf(root, port); // the key is taken on the own host only
  const cookie = await letBrowserIn(port, root, '/'); // own host only; plain localhost gets no cookie
  const get = (p: string, headers: Record<string, string> = { Cookie: cookie }) => fetch(`${origin}${p}`, { headers, redirect: 'manual' });
  return { port, origin, cookie, get };
}

interface Built {
  root: string;
  clinic: ContextFile;
  move: ContextFile;
  key: { quill: string; alder: string; card: string; lease: string; cottage: string };
  apps: Record<string, Grant>;
  site: Awaited<ReturnType<typeof serve>>;
  started: number;
}

/**
 * A life in order: two notes are sorted and read by three apps and a download; one app is disconnected; a line is moved to
 * Health after it left; an app allowed Health reads it then; a value of the other note goes into the Iron Chest.
 */
async function build(o: { encrypted: boolean; extra?: string[] }): Promise<Built> {
  const started = Date.now();
  const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-recall-')));
  const clinic = addItem({ kind: 'note', title: TITLES[0], text: CLINIC.join('\n'), share: 'personal' }, root);
  const move = addItem({ kind: 'note', title: TITLES[1], text: MOVE.join('\n'), share: 'personal' }, root);
  if (o.encrypted) encryptVault(root, { keychain: false, passphrase: 'recall test passphrase long enough' });
  for (const a of analyzeVault(root)) recordModel(root, a.file.id, a.spans.map(s => ({ key: s.key, silo: 'other' as const, sub: 'misc', flag: 'ok' as const })), { model: 'test-sorter', prompt: 'p' });
  const spanKey = (f: ContextFile, text: string) => analyzeFile(listContext(root).find(x => x.id === f.id)!, root).spans.find(s => s.text === text)!.key;
  const key = { quill: spanKey(clinic, CLINIC[0]), alder: spanKey(clinic, CLINIC[1]), card: spanKey(clinic, CLINIC[2]), lease: spanKey(move, MOVE[0]), cottage: spanKey(move, MOVE[1]) };
  // Kept private from the start: it never leaves.
  recordUser(root, clinic.id, key.card, { hold: true });
  const grant = (vendor: string, silos = [...DEFAULT_SILOS]) => createGrant({ vendor, kinds: [...KINDS], shares: ['personal'], silos }, root).grant;
  const apps: Record<string, Grant> = { claude: grant('Claude'), notes: grant('Notes app'), old: grant('Old app'), health: grant('Health app', [...DEFAULT_SILOS, 'health']) };
  for (const v of o.extra ?? []) apps[v] = grant(v);
  const call = (g: Grant, name: string, args: Record<string, unknown>) => {
    resetRateLimits();
    return handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as Promise<{ result?: { isError?: boolean; content: Array<{ text: string }> } }>;
  };
  const ok = async (p: ReturnType<typeof call>) => { const r = await p; expect(r.result?.isError ?? false).toBe(false); return r; };
  await ok(call(apps.claude, 'search', { query: 'clinic' }));
  await ok(call(apps.claude, 'fetch', { id: publicId(apps.claude, clinic.id, root) }));
  await ok(call(apps.claude, 'fetch', { id: publicId(apps.claude, move.id, root) }));
  await ok(call(apps.notes, 'get_context', { max_tokens: 4000 }));
  for (const v of o.extra ?? []) await ok(call(apps[v], 'get_context', { max_tokens: 4000 }));
  await ok(call(apps.old, 'get_context', { max_tokens: 4000 }));
  revokeGrant(apps.old.id, root);
  const site = await serve(root);
  const dl = await site.get('/export.md?preset=shareable&for=ChatGPT');
  expect(dl.status).toBe(200);
  expect(await dl.text()).toContain(CLINIC[0]);
  // After it left: the person moves the line to Health, a locked area.
  recordUser(root, clinic.id, key.quill, { silo: 'health', sub: 'condition' });
  // An app the person allowed Health reads it now: that is a grant, not an escape.
  const h = await ok(call(apps.health, 'get_context', { max_tokens: 4000 }));
  expect(h.result!.content[0].text).toContain(CLINIC[0]);
  // A meaning search names notes by the per-app id the app knows them by (planted: it needs a local model).
  appendAccess({ grantId: apps.notes.id, vendor: 'Notes app', surface: 'mcp-stdio', action: 'search', ids: [publicId(apps.notes, clinic.id, root)], bytes: 90, outcome: 'ok', detail: 'meaning ids are per-app' }, root);
  appendEgress(root, egressRecord(apps.notes, 'search', '{"results":[]}', null, [], 0));
  if (o.encrypted) addChestItem({ label: 'The cottage', kind: 'text', value: CHEST_VALUE }, root);
  return { root, clinic, move, key, apps, site, started };
}

const row = (d: Delivery) => `${d.app}|${d.tool}|${d.precision}|${d.status}|${d.sentence}`;
const drafts = (html: string) => [...html.matchAll(/<textarea id="draft-\d+"[^>]*>([\s\S]*?)<\/textarea>/g)].map(m => m[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayOf = (iso: string) => { const d = new Date(iso); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };

describe('data recall', () => {
  let v: Built;
  beforeAll(async () => { v = await build({ encrypted: true }); });

  it('lists every delivery of a note: app, connected or not, time, tool, and the line where the record names it', () => {
    const d = deliveriesOf(v.clinic.id, { root: v.root, key: v.key.quill });
    expect(d.problems).toEqual([]);
    // Each read once: the fetch's access-log line and its egress entry are one delivery, shown at sentence level.
    expect(d.deliveries.map(row).sort()).toEqual([
      'Claude|fetch|sentence|active|true',
      'Claude|search|note|active|null',
      'Health app|get_context|sentence|active|true',
      'Notes app|get_context|sentence|active|true',
      'Notes app|search|note|active|null',
      'Old app|get_context|sentence|revoked|true',
      'download for ChatGPT|export|note|download|null',
    ]);
    // Newest first, all within this test's run, the revoked one with its date.
    const ts = d.deliveries.map(x => Date.parse(x.ts));
    expect([...ts].sort((a, b) => b - a)).toEqual(ts);
    for (const t of ts) expect(t).toBeGreaterThanOrEqual(v.started - 1000);
    expect(d.deliveries.find(x => x.app === 'Old app')!.statusAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // Exactly which lines: the held line never left.
    const fetch = d.deliveries.find(x => x.tool === 'fetch')!;
    expect(fetch.keys.sort()).toEqual([v.key.quill, v.key.alder].sort());
    const card = deliveriesOf(v.clinic.id, { root: v.root, key: v.key.card });
    for (const x of card.deliveries) expect(x.sentence, row(x)).toBe(x.precision === 'note' ? null : false);
    // A note nobody read has no deliveries; asked without a line, no delivery claims one.
    const fresh = addItem({ kind: 'note', title: 'Unread', text: 'Nobody has read this one yet.', share: 'personal' }, v.root);
    expect(deliveriesOf(fresh.id, { root: v.root }).deliveries).toEqual([]);
    expect(deliveriesOf(v.clinic.id, { root: v.root }).deliveries.every(x => x.sentence === null)).toBe(true);
  });

  it('the recall view lists a line locked after it left, with every app that got it before; not a line that never left, nor an app allowed the area', () => {
    const r = recallView(v.root);
    expect(r.problems).toEqual([]);
    const clinic = r.notes.find(n => n.noteId === v.clinic.id)!;
    // Control 292: the next line of the paragraph ("The clinic is on Alder Street.") leans on the Health line, takes
    // Health too, and so is listed as locked after it left, with the same apps. The held line (insurance card) never left: not listed.
    expect(clinic.lines.map(l => [l.key, l.reason, l.text])).toEqual([[v.key.quill, 'locked', CLINIC[0]], [v.key.alder, 'locked', CLINIC[1]]]);
    for (const l of clinic.lines) expect(l.deliveries.map(row).sort()).toEqual(['Claude|fetch|sentence|active|null', 'Notes app|get_context|sentence|active|null', 'Old app|get_context|sentence|revoked|null']);
    // Searches and the download were recorded only as whole notes: listed as possible, not dropped.
    expect(clinic.possible.map(row).sort()).toEqual(['Claude|search|note|active|null', 'Notes app|search|note|active|null', 'download for ChatGPT|export|note|download|null']);
    // A line that is in the Iron Chest now: shown as a placeholder, received by every app that read it, the Health app too.
    const move = r.notes.find(n => n.noteId === v.move.id)!;
    expect(move.title).toBe('Untitled note');
    expect(move.lines.map(l => [l.key, l.reason, l.text])).toEqual([[v.key.cottage, 'chest', '(hidden: looks like a secret)']]);
    expect(move.lines[0].deliveries.map(x => x.app).sort()).toEqual(['Claude', 'Health app', 'Notes app', 'Old app']);
    expect(r.apps.map(g => g.app).sort()).toEqual(['Claude', 'Health app', 'Notes app', 'Old app', 'download for ChatGPT']);
    expect(r.apps.find(g => g.app === 'Old app')!.connections.map(c => c.status)).toEqual(['revoked']);
    // The page says it in words.
    return v.site.get('/recall').then(async res => {
      const html = await res.text();
      expect(res.status).toBe(200);
      for (const want of ['Recall', 'now in Health, a locked area', 'holds an Iron Chest item', 'Old app', 'disconnected on', 'A file you downloaded for ChatGPT', 'Copy the request', CLINIC[0]]) expect(html, want).toContain(want);
      expect(html).not.toContain(CLINIC[2]);
      expect(html).not.toContain(CHEST_VALUE);
    });
  });

  it('a request to delete never holds a line, a title, a note id or an Iron Chest value, even when the title holds one', async () => {
    const pages = await Promise.all([`/note/${noteRef(v.clinic.id, v.root)}`, `/note/${noteRef(v.move.id, v.root)}`, '/recall'].map(async p => (await v.site.get(p)).text()));
    const fromPages = pages.flatMap(drafts);
    const fromCode = [
      ...recallView(v.root).apps,
      ...noteRecall(analyzeFile(listContext(v.root).find(f => f.id === v.clinic.id)!, v.root), v.root).apps,
      ...noteRecall(analyzeFile(listContext(v.root).find(f => f.id === v.move.id)!, v.root), v.root).apps,
    ];
    expect(fromCode.every(g => g.draft.withheld === null)).toBe(true);
    const all = [...fromPages, ...fromCode.map(g => g.draft.text!)];
    // 5 receivers (four apps and the download) on the Recall page and on each note's page: each on the page and from the code.
    expect(fromPages.length).toBe(15);
    expect(all.length).toBe(30);
    const today = dayOf(new Date().toISOString());
    for (const t of all) {
      for (const never of [...CLINIC, ...MOVE, ...TITLES, CHEST_VALUE, 'Bluebell', 'Dr Quill', v.clinic.id, v.move.id]) expect(t.toLowerCase(), never).not.toContain(never.toLowerCase());
      for (const want of ['Article 17', '1798.105', 'Please delete my personal data', '[your name]', today]) expect(t, want).toContain(want);
      expect(t).not.toMatch(/https?:|www\./);
    }
    const claude = fromCode.find(g => g.app === 'Claude')!.draft.text!;
    expect(claude).toContain('To: the privacy contact of Claude');
    expect(claude).toContain(`the Shrugbit connection ${v.apps.claude.id}`);
    // The terms Shrugbit offered the app when it connected (the defaults: 30 days, no training, no resale).
    expect(claude).toContain("Shrugbit's terms for this connection: keep data from it no more than 30 days, not train models on it and not resell it.");
    // Note ids only where the app was handed one.
    expect(claude).toMatch(/the notes' ids as Claude received them: n_[0-9a-f]{20}/);
    expect(fromCode.find(g => g.app === 'Old app')!.draft.text).not.toContain("the notes' ids");
    expect(fromCode.find(g => g.app === 'Old app')!.draft.text).toContain('I have since disconnected it.');
    expect(fromCode.find(g => g.app === 'download for ChatGPT')!.draft.text).toContain('To: the privacy contact of ChatGPT');
  });

  it('a request that would quote a line or hold an Iron Chest item is not drafted, and the page says why', async () => {
    const w = await build({ encrypted: true, extra: [MOVE[0], `${CHEST_VALUE} helper`] });
    const before = readChain(sentinelPaths(w.root).egress).entries.filter(e => e.type === 'chest-block').length;
    const groups = noteRecall(analyzeFile(listContext(w.root).find(f => f.id === w.move.id)!, w.root), w.root).apps;
    expect(groups.find(g => g.app === MOVE[0])!.draft).toEqual({ text: null, withheld: DRAFT_WITHHELD.quote });
    expect(groups.find(g => g.app === `${CHEST_VALUE} helper`)!.draft).toEqual({ text: null, withheld: DRAFT_WITHHELD.chest });
    // The others are still drafted; the chest check logged what it stopped (which item, never the value).
    expect(groups.filter(g => g.draft.text !== null).map(g => g.app).sort()).toEqual(['Claude', 'Health app', 'Notes app', 'Old app', 'download for ChatGPT']);
    const blocks = readChain<{ where: string }>(sentinelPaths(w.root).egress).entries.filter(e => e.type === 'chest-block');
    expect(blocks.length).toBe(before + 1);
    expect(blocks.at(-1)!.data.where).toContain('request to delete');
    expect(JSON.stringify(blocks.at(-1)!.data)).not.toContain('Bluebell');
    const html = await (await w.site.get(`/note/${noteRef(w.move.id, w.root)}`)).text();
    expect(html).toContain('Not drafted: the request would have quoted a line of your note');
    expect(html).toContain('Not drafted: the request would have included something from your Iron Chest');
    for (const t of drafts(html)) { expect(t).not.toContain(MOVE[0]); expect(t.toLowerCase()).not.toContain('bluebell'); }
  });
});

describe('a line kept private before a read recorded only as a whole note', () => {
  // A line kept private goes to no app, so a whole-note read after that choice could not have carried it; one before could.
  for (const when of ['before', 'after'] as const) {
    it(`is ${when === 'before' ? 'not listed' : 'listed as possibly read'} when kept private ${when} the read`, async () => {
      const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-recall-held-')));
      const n = addItem({ kind: 'note', title: 'Errands', text: 'Pick up the dry cleaning on Friday.\nThe gym locker code is in the blue folder.', share: 'personal' }, root);
      const a = analyzeVault(root).find(x => x.file.id === n.id)!;
      recordModel(root, n.id, a.spans.map(s => ({ key: s.key, silo: 'other' as const, sub: 'misc', flag: 'ok' as const })), { model: 'test-sorter', prompt: 'p' });
      const held = a.spans.find(s => s.text.includes('locker'))!.key;
      const g = createGrant({ vendor: 'Claude', kinds: [...KINDS], shares: ['personal'] }, root).grant;
      if (when === 'before') { recordUser(root, n.id, held, { hold: true }); await new Promise(r => setTimeout(r, 5)); }
      resetRateLimits();
      await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'dry cleaning' } } }, { root, grant: g, surface: 'mcp-stdio' });
      if (when === 'after') { await new Promise(r => setTimeout(r, 5)); recordUser(root, n.id, held, { hold: true }); }
      expect(deliveriesOf(n.id, { root }).deliveries.map(row)).toEqual(['Claude|search|note|active|null']);
      const r = recallView(root);
      if (when === 'before') expect(r.notes).toEqual([]);
      else expect(r.notes.map(x => [x.lines.length, x.possible.map(row)])).toEqual([[0, ['Claude|search|note|active|null']]]);
    });
  }
});

describe('a log line that cannot be read', () => {
  for (const encrypted of [false, true]) {
    it(`is reported as "could not be read", never skipped (${encrypted ? 'encrypted' : 'plain'} vault)`, async () => {
      const v = await build({ encrypted });
      // A torn or edited line in each log, and an egress entry that does not say what left.
      fs.appendFileSync(path.join(v.root, 'access-log.jsonl'), '{"ts":"2026-10-2\n');
      fs.appendFileSync(sentinelPaths(v.root).egress, 'not a log entry\n');
      appendChained(sentinelPaths(v.root).egress, 'egress', { vendor: 'broken, no record of what left' });
      const d = deliveriesOf(v.clinic.id, { root: v.root });
      expect(d.problems).toEqual([
        { log: 'egress', unreadable: 2, whole: false, broken: null },
        { log: 'access', unreadable: 1, whole: false, broken: null },
      ]);
      // What could be read is all still there.
      expect(d.deliveries.length).toBe(7);
      for (const p of [`/note/${noteRef(v.clinic.id, v.root)}`, '/recall']) {
        const html = await (await v.site.get(p)).text();
        expect(html, p).toContain('This list may be incomplete.');
        expect(html, p).toContain('1 line of the access log could not be read');
        expect(html, p).toContain('2 lines of the log of what left this computer could not be read');
      }
    });
  }
});

describe('the pages', () => {
  let v: Built;
  beforeAll(async () => { v = await build({ encrypted: false }); });

  it('render with no outside requests: no outside address, a nonce-only script that parses, a copy button that only uses the clipboard', async () => {
    expect(COPY_JS).toContain('navigator.clipboard.writeText');
    expect(COPY_JS).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|api\(|location|\bimport\(/);
    for (const p of [`/note/${noteRef(v.clinic.id, v.root)}`, '/recall', '/ledger']) {
      const r = await v.site.get(p);
      expect(r.status, p).toBe(200);
      const html = await r.text();
      const csp = r.headers.get('content-security-policy') ?? '';
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("connect-src 'self'");
      const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
      const scripts = [...html.matchAll(/<script nonce="([^"]+)">([\s\S]*?)<\/script>/g)];
      expect(scripts.length, p).toBe(1);
      expect(scripts[0][1]).toBe(nonce);
      expect(() => new Function(scripts[0][2]), p).not.toThrow();
      expect(html).not.toMatch(/<script(?![^>]*nonce)/);
      expect(html, p).not.toMatch(/https?:\/\/|\/\/[a-z0-9.-]+\.[a-z]{2,}\//i);
      expect(html).not.toMatch(/\son(click|change|submit|load|error)=/i);
      for (const m of html.matchAll(/\s(?:src|href|action)="([^"]*)"/g)) expect(m[1], `${p}: ${m[1]}`).toMatch(/^(\/(?!\/)|#|data:)/);
      if (p !== '/ledger') expect(scripts[0][2]).toContain(COPY_JS);
    }
    const note = await (await v.site.get(`/note/${noteRef(v.clinic.id, v.root)}`)).text();
    for (const want of ['Who has already read this', 'Claude', 'still connected', 'Old app', 'disconnected on', 'opened the note', 'Copy the request', 'Shrugbit never sends this']) expect(note, want).toContain(want);
    expect(await (await v.site.get('/ledger')).text()).toContain('href="/recall"');
  });

  it('say so when nothing was received', async () => {
    const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-recall-empty-')));
    const n = addItem({ kind: 'note', title: 'Quiet', text: 'Nothing here has gone anywhere.', share: 'personal' }, root);
    const site = await serve(root);
    expect(await (await site.get(`/note/${noteRef(n.id, root)}`)).text()).toContain('No app has received anything from this note, according to Shrugbit\'s records.');
    expect(await (await site.get('/recall')).text()).toContain('Nothing to recall: no app received a line before you made it private');
  });

  it('need the browser key, like every other page', async () => {
    const paths = [`/note/${noteRef(v.clinic.id, v.root)}`, '/recall'];
    for (const p of paths) {
      for (const headers of [{}, { Cookie: `shrugbit_local_${v.site.port + 1}=${readLocalKey(v.root)}` }, { Cookie: v.site.cookie.replace(/=.*/, `=${'0'.repeat(64)}`) }]) {
        const r = await v.site.get(p, headers);
        expect(r.status, `${p} ${JSON.stringify(headers)}`).toBe(401);
        const text = await r.text();
        for (const secret of ['Old app', 'Dr Quill', 'Who has seen this', 'Article 17']) expect(text).not.toContain(secret);
      }
      expect((await v.site.get(p)).status, p).toBe(200);
    }
  });
});

describe('a read and keeping a line private in the same millisecond', () => {
  // The two cannot be put in order, so the read is listed as possible (the stricter reading), never as one that could not have carried the line.
  it('is listed as possibly read', async () => {
    const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-recall-tie-')));
    const n = addItem({ kind: 'note', title: 'Errands', text: 'Pick up the dry cleaning on Friday.\nThe gym locker code is in the blue folder.', share: 'personal' }, root);
    const a = analyzeVault(root).find(x => x.file.id === n.id)!;
    recordModel(root, n.id, a.spans.map(s => ({ key: s.key, silo: 'other' as const, sub: 'misc', flag: 'ok' as const })), { model: 'test-sorter', prompt: 'p' });
    const held = a.spans.find(s => s.text.includes('locker'))!.key;
    const g = createGrant({ vendor: 'Claude', kinds: [...KINDS], shares: ['personal'] }, root).grant;
    resetRateLimits();
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-11-15T12:00:00.000Z'));
      await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'dry cleaning' } } }, { root, grant: g, surface: 'mcp-stdio' });
      recordUser(root, n.id, held, { hold: true });
    } finally { vi.useRealTimers(); }
    const r = recallView(root);
    expect(r.notes.map(x => [x.lines.length, x.possible.map(row)])).toEqual([[0, ['Claude|search|note|active|null']]]);
  });
});
