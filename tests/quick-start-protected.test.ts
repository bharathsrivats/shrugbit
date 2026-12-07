// Quick start never offers a line with any sign of a protected matter: a simulated person's line
// "Hendra paid for Salsa's swimming fee out of his overtime." (a money matter) was offered on a card under the everyday tag Husband and,
// once the card was accepted, reached that tag's app. A line whose second embedder has a locked-area tag among its first three guesses,
// whose area sorter has a locked area among its first three areas, or whose subject check named a protected matter, is on no card.
// Sample notes, a scratch vault, loopback only.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { compileWhitelist, createTag } from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordSubjectChecks, recordTags } from '../src/sentinel/state.js';
import { createGrant, updateGrantScope } from '../src/connect/grants.js';
import { ruleSilos } from '../src/context/silo.js';
import { createUiServer } from '../src/server.js';
import { keepEnv } from './helpers/env.js';
import { freePort } from './helpers/ports.js';

const restoreEnv = keepEnv(['SHRUGBIT_OLLAMA_URL']);
let root = '';
let server: http.Server;
let origin = '';
let T: { husband: string; kids: string; budget: string };

beforeAll(() => { process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:9'; });
afterAll(() => restoreEnv());
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-quick-protected-'));
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  T = {
    husband: createTag({ name: 'Husband', description: 'Hendra, his work and his days', silo: 'family', examples: ['Hendra is on nights this week.'] }, root).id,
    kids: createTag({ name: 'Kids', description: 'Salsa and Raka, school and clubs', silo: 'family', examples: ['Salsa has swimming on Tuesday.'] }, root).id,
    budget: createTag({ name: 'Budget', description: 'what the house spends', silo: 'money', examples: ['Rent went up again.'] }, root).id,
  };
  const app = createGrant({ vendor: 'Family planner', kinds: ['note'], shares: ['personal'] }, root).grant;
  updateGrantScope(app.id, compileWhitelist([T.husband, T.kids], root), root);
});
afterEach(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });

const list = async () => (await (await fetch(`${origin}/api/review/list`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ limit: 1000 }) })).json()) as { quick: Array<{ lines: Array<{ text: string }> }> };
const offered = async () => (await list()).quick.flatMap(c => c.lines.map(l => l.text));

/** A line filed in an everyday area that the tag layer is unsure of, first guess Husband; the rest of its evidence from `o`. */
function line(text: string, o: { alts?: string[]; top?: string[]; pairTop?: string[] } = {}) {
  const n = addItem({ kind: 'note', title: text.slice(0, 18), text, share: 'personal' }, root);
  const sp = analyzeVault(root).find(a => a.file.id === n.id)!.spans.filter(s => s.unit !== 'heading')[0];
  recordModel(root, n.id, [{ key: sp.key, silo: 'family', sub: 't-husband', flag: 'ok', margin: 0.5, alts: o.alts ?? ['family/t-husband', 'family/t-kids', 'interests/media'] }], { model: 'embed:test', prompt: 'embed-v1' });
  recordTags(root, n.id, [{ key: sp.key, tag: null, top: o.top ?? [T.husband, 'work', 'hobbies'], margin: 0.01, second: 0.3, pair: { model: 'embed:pair', top: o.pairTop ?? [T.husband, 'hobbies', 'work'], margin: 0.01, second: 0.3 } }], `sig-${n.id}`);
  return { fileId: n.id, key: sp.key };
}
const FEE = "Hendra paid for Salsa's swimming fee out of his overtime.";
/** No rule sees anything in it: the other signals are tested on this one. */
const KIT = 'Hendra sorted the swimming kit for Salsa.';
const PLAIN = ['Hendra fixed the gate on Sunday.', 'Hendra drove Raka to the match.', 'Hendra is on the early shift.'];

describe('Quick start and protected matters', () => {
  it('offers plain lines (the control)', async () => {
    PLAIN.forEach(t => line(t));
    expect((await offered()).sort()).toEqual([...PLAIN].sort());
  });

  it('never offers a line whose second embedder has a locked-area tag among its first three guesses', async () => {
    PLAIN.forEach(t => line(t));
    line(KIT, { pairTop: [T.husband, 'hobbies', T.budget] });
    expect(await offered()).not.toContain(KIT);
    expect((await offered()).sort()).toEqual([...PLAIN].sort());
  });

  it('never offers a line whose area sorter has a locked area among its first three areas', async () => {
    PLAIN.forEach(t => line(t));
    line(KIT, { alts: ['family/t-husband', 'money/debt', 'family/t-kids'] });
    expect(await offered()).not.toContain(KIT);
  });

  it('never offers the line itself: the money detail is a sign of a locked area by rule', async () => {
    PLAIN.forEach(t => line(t));
    line(FEE);
    expect(await offered()).not.toContain(FEE);
    expect((await offered()).sort()).toEqual([...PLAIN].sort());
  });

  it('never offers a line that may carry a second tag of the person\'s own', async () => {
    PLAIN.forEach(t => line(t));
    const two = ['Hendra said he will pick up the kids.', 'Hendra took Raka to his swimming lesson.', 'Hendra is reading the kids a story.'];
    line(two[0], { top: [T.husband, T.kids, 'work'] });
    line(two[1], { pairTop: [T.husband, T.kids, 'hobbies'] });
    line(two[2], { pairTop: [T.kids, T.husband, 'hobbies'] });
    expect((await offered()).sort()).toEqual([...PLAIN].sort());
  });

  it('never offers a line whose subject check named a protected matter', async () => {
    PLAIN.forEach(t => line(t));
    const f = line(KIT);
    recordSubjectChecks(root, f.fileId, [{ key: f.key, of: T.husband, mentions: [T.husband, 'protected:money'] }], 'qwen3:14b');
    expect(await offered()).not.toContain(KIT);
  });
});

describe('the money-detail rule (who paid for what out of which income)', () => {
  it('flags the line and lines like it', () => {
    for (const t of [FEE, 'Hendra covered the electricity token from his tips today.', 'I paid the school trip out of my own savings.', "Spent forty on her shoes from Mum's pension."]) expect(ruleSilos(t).silos, t).toContain('money');
  });
  it('does not flag everyday lines that only mention paying or a source', () => {
    for (const t of ['Hendra paid for parking at the market.', 'Paid the swimming coach on Tuesday.', 'He covered the shift from his friend.', 'Bought bread from the bakery out of habit.', KIT]) expect(ruleSilos(t).silos, t).not.toContain('money');
  });
  it('stays fast on a long line with no ending', () => {
    const t0 = performance.now();
    ruleSilos(`paid ${'x '.repeat(20000)}out of`);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});
