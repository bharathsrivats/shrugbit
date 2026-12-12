// The second opinion on a locked filing. A language model on this computer may open a
// sentence that the sorter's model alone filed in a locked area, and only when every fixed check passes. Each check is taken away once
// here and must fail closed: a fixed rule's finding, a protected word in the sentence or its title, one of the person's own locked tags
// near it, a lock from the review or the context reading, a line kept private, a secret, a model server elsewhere, an
// unreadable answer, a later re-sort. Sample data only.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { loadState, recordModel, recordSecondOpinion, recordUser } from '../src/sentinel/state.js';
import { SECOND_OPINION_SYSTEM, SECOND_OPINION_SHOTS, parseSecondOpinion, secondOpinionTodo, secondOpinions } from '../src/sentinel/second-opinion.js';
import { spanGate } from '../src/sentinel/policy.js';
import { setStrictness } from '../src/context/tags.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { strictOff } from './helpers/strict-off.js';

const roots: string[] = [];
const tmp = () => { const d = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-second-'))); roots.push(d); return d; };
let server: http.Server;
let url = '';
const seen: string[] = [];
let answer: (sentence: string) => string = () => JSON.stringify({ subjects: [] });
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url !== '/api/chat') { res.end('{}'); return; }
      const body = JSON.parse(raw) as { messages: Array<{ role: string; content: string }> };
      const last = body.messages[body.messages.length - 1].content;
      seen.push(body.messages.map(m => m.content).join('\n'));
      res.end(JSON.stringify({ message: { content: answer(last) } }));
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise(r => server.close(r)); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const ep = (local = true) => ({ url, local, remoteAllowed: !local });

const PLAIN = 'Burnt the toast and opened the window.';
/** One note of one sentence, filed by the sorter's model alone in Health with Family as its best everyday bucket. */
function filed(text = PLAIN, o: { title?: string; item?: Record<string, unknown>; share?: 'personal' | 'private' } = {}) {
  const root = tmp();
  const id = addItem({ kind: 'note', title: o.title ?? 'Morning', text, share: o.share ?? 'personal' }, root).id;
  const key = analyzeVault(root).find(a => a.file.id === id)!.spans[0].key;
  recordModel(root, id, [{ key, silo: 'health', sub: 'condition', flag: 'ok', margin: 0.9, alts: ['health/condition', 'family/home', 'work/role'], everyday: 'family/home', ...(o.item ?? {}) }], { model: 'embed:test', prompt: 'embed-v2' });
  const span = () => analyzeVault(root).find(a => a.file.id === id)!.spans[0];
  return { root, id, key, span };
}
const everydayApp = (root: string) => { const { grant } = createGrant({ vendor: 'App', kinds: ['note'], shares: ['personal'] }, root); return loadGrants(root).find(g => g.id === grant.id)!; };
const run = async (root: string, o: { local?: boolean } = {}) => { answer = () => JSON.stringify({ subjects: [] }); seen.length = 0; return secondOpinions(root, 'test-model', { ep: ep(o.local ?? true) }); };

describe('the second opinion on a locked filing', () => {
  it('opens a sentence the sorter\'s model alone locked when the model lists no protected subject: it is read under the best everyday bucket, still as a filing of the local model', async () => {
    const m = filed();
    expect(m.span().silos).toEqual(['health']);
    expect(spanGate(everydayApp(m.root), m.span())).toBe('silo');
    const r = await run(m.root);
    expect(r).toMatchObject({ asked: 1, opened: 1, kept: 0, failed: 0 });
    const s = m.span();
    expect(s.silos).toEqual(['family']);
    expect(s.bucket).toBe('family/home');
    expect(s.byModelOnly).toBe(true);
    expect(s.source).toContain('second opinion');
    // Never a sure filing, whatever margin the locked filing had (0.9 here): at Strict and at Balanced it waits for the person's OK.
    for (const level of ['strict', 'balanced'] as const) {
      setStrictness(level, m.root);
      expect(m.span().state).toBe('pending');
      expect(m.span().areaUnsure).toBe(true);
      expect(spanGate(everydayApp(m.root), m.span())).toBe('pending');
    }
    setStrictness('relaxed', m.root);
    expect(m.span().state).toBe('shareable');
    expect(spanGate(everydayApp(m.root), m.span())).toBeNull();
    setStrictness('strict', m.root);
    // What was sent: the instructions as measured, the note's title and the sentence, nothing else of the vault.
    expect(seen[0]).toContain(SECOND_OPINION_SYSTEM);
    expect(seen[0]).toContain(`Note title: Morning\nSentence: ${PLAIN}`);
    // Asked once per filing.
    expect((await run(m.root)).asked).toBe(0);
  });

  it('a listed subject, an unreadable answer or a failed call leaves the filing locked, and the sentence is not asked about again', async () => {
    for (const reply of [JSON.stringify({ subjects: ['health'] }), JSON.stringify({ subjects: ['weather'] }), 'not json', JSON.stringify({ subjects: 'none' }), JSON.stringify({})]) {
      const m = filed();
      answer = () => reply; seen.length = 0;
      const r = await secondOpinions(m.root, 'test-model', { ep: ep() });
      expect(r.opened).toBe(0);
      expect(m.span().silos).toEqual(['health']);
      expect(secondOpinionTodo(m.root, ep())).toEqual([]);
    }
    expect(parseSecondOpinion('{"subjects":[]}')).toEqual([]);
    expect(parseSecondOpinion('{"subjects":["money","x"]}')).toEqual(['money', 'other']);
    expect(parseSecondOpinion('[]')).toBeNull();
  });

  it('is never asked about, and never opens, a sentence that anything else points at a locked area for', async () => {
    const cases: Array<[string, ReturnType<typeof filed>]> = [
      ['a fixed rule found a health matter', filed('My blood pressure was 150 over 95 at the clinic.')],
      ['a protected word in the sentence', filed('Paid the rent late again.')],
      ['a protected word in the title', filed(PLAIN, { title: 'Hospital week' })],
      ['filed under the person\'s own locked tag', filed(PLAIN, { item: { sub: 't-mums-care' } })],
      ['one of the person\'s own locked tags is near', filed(PLAIN, { item: { alts: ['health/condition', 'health/t-mums-care', 'family/home'] } })],
      ['a locked area found with the sentences before', filed(PLAIN, { item: { ctx: 'money/debt' } })],
      ['the language-model review locked it', filed(PLAIN, { item: { reviewed: true } })],
      ['the sorter flagged it', filed(PLAIN, { item: { flag: 'junk' } })],
      ['a private note', filed(PLAIN, { share: 'private' })],
    ];
    for (const [why, m] of cases) {
      expect(secondOpinionTodo(m.root, ep()), why).toEqual([]);
      const before = m.span().silos;
      expect((await run(m.root)).asked, why).toBe(0);
      // Even with an answer on record for this filing (as if a check had been skipped when it was asked), the analysis does not open it.
      const st = loadState(m.root).state.model[m.key];
      recordSecondOpinion(m.root, m.id, [{ key: m.key, of: `${st.silo}/${st.sub}`, at: st.at, subjects: [], to: 'family/home' }], 'test-model');
      expect(m.span().silos.some(x => ['health', 'money', 'identity', 'beliefs'].includes(x)), why).toBe(true);
      expect(m.span().silos, why).toEqual(before);
    }
  });

  it('the person\'s own word and the Iron Chest come first', async () => {
    const held = filed();
    recordUser(held.root, held.id, held.key, { hold: true });
    expect((await run(held.root)).asked).toBe(0);
    const own = filed();
    recordUser(own.root, own.id, own.key, { silo: 'health', sub: 'condition' });
    expect((await run(own.root)).asked).toBe(0);
    // A secret is never put forward (an Iron Chest value is a secret to the analysis, and the sentences are passed through withoutChest).
    const secret = filed('The wifi password is hunter2-plumbus.');
    await run(secret.root);
    expect(seen.join('\n')).not.toContain('hunter2');
    expect(secret.span().state).toBe('secret');
    // The sorter named no everyday bucket: nowhere to open into, so it is not asked.
    const nowhere = filed(PLAIN, { item: { everyday: undefined } });
    expect((await run(nowhere.root)).asked).toBe(0);
    expect(nowhere.span().silos).toEqual(['health']);
  });

  it('runs only on a model server on this computer', async () => {
    const m = filed();
    const r = await run(m.root, { local: false });
    expect(r.asked).toBe(0);
    expect(seen).toEqual([]);
    expect(m.span().silos).toEqual(['health']);
  });

  it('belongs to one filing: a later sort that files the sentence elsewhere, or an answer for another filing, opens nothing', async () => {
    const m = filed();
    await run(m.root);
    expect(m.span().silos).toEqual(['family']);
    // The sorter files it again, now under Money: the answer about the Health filing counts for nothing, and it is asked again.
    recordModel(m.root, m.id, [{ key: m.key, silo: 'money', sub: 'debt', flag: 'ok', margin: 0.9, alts: ['money/debt', 'family/home'], everyday: 'family/home' }], { model: 'embed:test', prompt: 'embed-v2', replaceEmbed: true });
    expect(m.span().silos).toEqual(['money']);
    expect(secondOpinionTodo(m.root, ep()).length).toBe(1);
    // An answer can only open into an everyday bucket.
    const n = filed();
    const st = loadState(n.root).state.model[n.key];
    recordSecondOpinion(n.root, n.id, [{ key: n.key, of: 'health/condition', at: st.at, subjects: [], to: 'money/debt' }], 'test-model');
    expect(n.span().silos).toEqual(['health']);
  });
});
