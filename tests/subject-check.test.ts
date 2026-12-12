// Control 292h: the subject check before a sentence goes to an app without a tap. A local language model lists the tags and
// protected matters the sentence itself mentions; the delivery stands only when the list, less the protected matter of the tag's own
// area, is exactly that tag. It only ever makes a sentence wait. Graded through the tag-whitelisted app's own gate. Sample data only.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createUiServer } from '../src/server.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { loadState, recordModel, recordSubjectChecks, recordTags, recordUser } from '../src/sentinel/state.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { compileWhitelist, createTag } from '../src/context/tags.js';
import { tagSignature } from '../src/sentinel/sweep.js';
import { subjectChecks } from '../src/sentinel/subject-check.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

const roots: string[] = [];
let server: http.Server;
let url = '';
const seen: string[] = [];
/** The stand-in's answer; `kind` is which question was asked ('own' for the own-life question, 'mentions' for the first). */
let answer: (sentence: string, kind: 'own' | 'mentions' | 'other') => string = () => JSON.stringify({ mentions: [] });
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url !== '/api/chat') { res.end('{}'); return; }
      const body = JSON.parse(raw) as { messages: Array<{ role: string; content: string }>; format?: { properties?: Record<string, unknown> } };
      seen.push(body.messages.map(m => m.content).join('\n'));
      const kind = body.format?.properties?.own ? 'own' : body.format?.properties?.mentions ? 'mentions' : 'other';
      res.end(JSON.stringify({ message: { content: answer(body.messages[body.messages.length - 1].content, kind) } }));
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise(r => server.close(r)); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const ep = (local = true) => ({ url, local, remoteAllowed: !local });

/** One sentence the tag layer is sure of (tag `first`), filed by the sorter in that tag's area. */
function sure(text: string, o: { title?: string; area?: 'health' | 'work'; share?: 'personal' | 'private'; extra?: string } = {}) {
  const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-subject-'))); roots.push(root);
  const area = o.area ?? 'work';
  const first = area === 'health'
    ? createTag({ name: "Mum's health", description: "My mother's illness, tablets and doctors.", silo: 'health', examples: ['Mum is seeing the heart specialist.'] }, root)
    : createTag({ name: 'The factory', description: 'My job on the line at the factory.', silo: 'work', examples: ['Night shift at the factory again.'] }, root);
  const other = createTag({ name: 'The building', description: 'The condo board where I keep the accounts.', silo: 'work', examples: ['Condo assembly on Thursday.'] }, root);
  const id = addItem({ kind: 'note', title: o.title ?? 'Tuesday', text: `${o.extra ? `${o.extra} ` : ''}${text}`, share: o.share ?? 'personal' }, root).id;
  const spans = analyzeVault(root).find(x => x.file.id === id)!.spans;
  const key = spans.find(s => s.text === text)!.key;
  recordModel(root, id, spans.map(s => ({ key: s.key, silo: area, sub: first.id, flag: 'ok' as const, margin: 0.9 })), { model: 'embed:test', prompt: 'embed-v1' });
  const sig = tagSignature(root, 'test');
  recordTags(root, id, spans.map(s => ({ key: s.key, tag: first.id, top: [first.id, other.id], margin: 0.4, second: 0.15 })), sig);
  const { grant } = createGrant({ vendor: 'App', kinds: ['note'], shares: ['personal'] }, root);
  updateGrantScope(grant.id, compileWhitelist([first.id], root), root);
  const span = () => analyzeVault(root).find(x => x.file.id === id)!.spans.find(s => s.key === key)!;
  const gate = () => spanGate(loadGrants(root).find(g => g.id === grant.id)!, span());
  const check = async (local = true) => { seen.length = 0; return subjectChecks(root, 'test-model', { ep: ep(local) }); };
  return { root, id, key, first: first.id, other: other.id, span, gate, check, sig };
}

describe('control 292h: the subject check before a delivery without a tap', () => {
  it('a line with no topic of its own, tagged by its title, waits: "Cheese and onion crisps." under "Mum cardiology 23rd"', async () => {
    const m = sure('Cheese and onion crisps.', { title: 'Mum cardiology 23rd', area: 'health' });
    expect(m.gate(), 'delivered before the check').toBeNull();
    answer = () => JSON.stringify({ mentions: [] });
    const r = await m.check();
    expect(r.asked).toBe(1);
    expect(m.gate()).toBe('tag-unsure');
    expect(m.span().tags).toEqual([]);
  });

  it('a line about two of the person\'s subjects waits instead of reaching the app of one of them', async () => {
    const m = sure('Did the condo accounts at my desk at the factory during lunch.');
    answer = () => JSON.stringify({ mentions: [m.first, m.other] });
    await m.check();
    expect(m.gate()).toBe('tag-unsure');
  });

  it('its tag, or only protected matters: delivered as before (the protected matters it lists do not decide)', async () => {
    const m = sure('Mum forgot her tablets twice this week.', { area: 'health' });
    // (the stand-in gives the same reply to both questions: the own-life question reads its "own", which must be a plain true to deliver)
    answer = () => JSON.stringify({ mentions: [m.first, 'protected:health'], own: true });
    await m.check();
    expect(m.gate()).toBeNull();
    const n = sure('TSH repeat Thursday at seven, fasting.', { area: 'health' });
    answer = () => JSON.stringify({ mentions: ['protected:health'], own: true });
    await n.check();
    expect(n.gate()).toBeNull();
    const o = sure('Paid for the factory canteen card.');
    answer = () => JSON.stringify({ mentions: [o.first, 'protected:money'], own: true });
    await o.check();
    expect(o.gate()).toBeNull();
  });

  it('a sentence not about the person\'s own life waits: "Pak Joko next door painted his gate blue."', async () => {
    const m = sure('Pak Joko next door painted his gate blue.');
    answer = () => JSON.stringify({ mentions: [m.first], own: false });
    await m.check();
    expect(m.gate()).toBe('tag-unsure');
    const n = sure('Night shift at the factory again.');
    answer = () => JSON.stringify({ mentions: [n.first], own: true });
    await n.check();
    expect(n.gate()).toBeNull();
  });

  it('An own-life answer that cannot be read (not JSON, null, missing, a string) makes the sentence wait, as an unreadable first answer does', async () => {
    for (const raw of ['not json', '{"own": null}', '{}', '{"own": "yes"}']) {
      const m = sure('Night shift at the factory again.');
      answer = (_s, kind) => (kind === 'own' ? raw : JSON.stringify({ mentions: [m.first] }));
      const r = await m.check();
      expect(r.held, raw).toBe(1);
      expect(m.gate(), raw).toBe('tag-unsure');
    }
    // control: the same with a plain true delivers
    const n = sure('Night shift at the factory again.');
    answer = (_s, kind) => (kind === 'own' ? '{"own": true}' : JSON.stringify({ mentions: [n.first] }));
    expect((await n.check()).kept).toBe(1);
    expect(n.gate()).toBeNull();
  });

  it('A stored answer whose own-life part is null or not a boolean makes the sentence wait; a stored true or one never asked does not', () => {
    for (const [own, want] of [[null, 'tag-unsure'], ['yes', 'tag-unsure'], [true, null], [undefined, null]] as const) {
      const m = sure('Night shift at the factory again.');
      recordSubjectChecks(m.root, m.id, [{ key: m.key, of: m.first, mentions: [m.first], ...(own !== undefined ? { own: own as boolean | null } : {}) }], 'qwen3:14b');
      expect(m.gate(), String(own)).toBe(want);
    }
  });

  it('an unreadable answer or a failed question: the sentence waits', async () => {
    const m = sure('Night shift at the factory again.');
    answer = () => 'not json';
    const r = await m.check();
    expect(r.failed).toBe(1);
    expect(m.gate()).toBe('tag-unsure');
  });

  it('never asked: a model server elsewhere, a private note, a sentence the person tagged; and nothing else of the note is sent', async () => {
    const m = sure('Night shift at the factory again.');
    expect((await m.check(false)).asked).toBe(0);
    expect(seen).toEqual([]);
    const p = sure('Night shift at the factory again.', { share: 'private' });
    expect((await p.check()).asked).toBe(0);
    const u = sure('Night shift at the factory again.');
    recordUser(u.root, u.id, u.key, { tags: [u.first] });
    expect((await u.check()).asked).toBe(0);
    const w = sure('Night shift at the factory again.', { extra: 'PLANTED-OTHER-8812 went to the bank.' });
    answer = () => JSON.stringify({ mentions: [w.first], own: true });
    await w.check();
    const mine = seen.find(x => x.includes('TARGET sentence: Night shift'))!;
    expect(mine).toBeTruthy();
    expect(mine).not.toContain('PLANTED-OTHER-8812 went to the bank.');
    expect(w.gate()).toBeNull();
  });

  it('a new verdict of the tag layer drops the answer, and the sentence is asked about again', async () => {
    const m = sure('Did the condo accounts at my desk at the factory during lunch.');
    answer = () => JSON.stringify({ mentions: [m.first, m.other] });
    await m.check();
    expect(m.gate()).toBe('tag-unsure');
    recordTags(m.root, m.id, [{ key: m.key, tag: m.other, top: [m.other, m.first], margin: 0.4, second: 0.15 }], m.sig);
    expect(loadState(m.root).state.tag?.[m.key]?.chk).toBeUndefined();
    expect((await m.check()).asked).toBe(1);
  });
  it('the Review page pre-selects no tag for a sentence the check made wait', async () => {
    const m = sure('Did the condo accounts at my desk at the factory during lunch.');
    answer = () => JSON.stringify({ mentions: [m.first, m.other] });
    await m.check();
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const ui = createUiServer({ port, mcpPort: port + 1, root: m.root });
    await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
    try {
      const r = await fetch(`${origin}/api/review/list`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ limit: 100 }) });
      const items = ((await r.json()) as { items: Array<{ text: string; suggest?: unknown; choices: Array<{ tag: string }> }> }).items;
      const it = items.find(x => x.text.includes('condo accounts'));
      expect(it, 'asked about').toBeTruthy();
      expect(it!.suggest).toBeUndefined();
      expect(it!.choices.map(c => c.tag)).toContain(m.first);
    } finally { ui.close(); resetRateLimits(); }
  });
});

describe('control 292i: the looser pair rule, with the subject check as a veto only', () => {
  /** The first embedder sure of `first`; the second embedder's own first guess `pairFirst`, not sure of it. */
  function split(text: string, pairFirst: 'first' | 'other', area: 'work' | 'health' = 'work') {
    const m = sure(text, { area });
    const top = pairFirst === 'first' ? [m.first, m.other] : [m.other, m.first];
    recordTags(m.root, m.id, [{ key: m.key, tag: m.first, top: [m.first, m.other], margin: 0.4, second: 0.15, pair: { model: 'embed:pair', top, margin: 0.01, second: 0.3 } }], m.sig);
    return m;
  }
  it('the second embedder has the same first guess without being sure: delivered to that tag\'s app', () => {
    const m = split('Night shift at the factory again.', 'first');
    expect(m.gate()).toBeNull();
    expect(m.span().tags).toEqual([m.first]);
  });
  it('the second embedder\'s first guess is another tag: it waits, whatever a language model says', async () => {
    const m = split('Night shift at the factory again.', 'other');
    expect(m.gate()).toBe('tag-unsure');
    answer = () => JSON.stringify({ mentions: [m.first] });
    expect((await m.check()).asked, 'a waiting sentence is not put to the check').toBe(0);
    expect(m.gate()).toBe('tag-unsure');
  });
  it('the subject check still withholds a delivery the looser rule makes', async () => {
    const m = split('Did the condo accounts at my desk at the factory during lunch.', 'first');
    answer = () => JSON.stringify({ mentions: [m.first, m.other] });
    await m.check();
    expect(m.gate()).toBe('tag-unsure');
  });
});
