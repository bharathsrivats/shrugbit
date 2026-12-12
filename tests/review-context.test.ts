// The person's review queue must not nudge a private sentence toward an area apps read. A live test on 2026-10-02 (a
// simulated person answering 116 questions): every one of six sentences that belonged in a locked area was offered an
// area the assistant reads first, and five never offered the locked area at all ("I do not believe anymore.", in a note
// whose other lines were locked as beliefs, was offered Values or Medical; "Intermittent FMLA is fine." Work or Identity).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { ruleSilos } from '../src/context/silo.js';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel } from '../src/sentinel/state.js';
import { createUiServer } from '../src/server.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

describe('leaving a faith is a belief', () => {
  it('"I am not Catholic anymore" and "I do not believe anymore" are locked; everyday "not" and "believe" are not', () => {
    for (const t of ['I am not Catholic anymore.', 'I do not believe anymore.', 'I lost my faith in college.', "I'm no longer religious.", "I don't believe in God anymore.", 'I stopped believing in 2022.']) expect(ruleSilos(t).silos, t).toEqual(['beliefs']);
    for (const t of ['I do not believe in rushing breakfast.', "I don't believe the deadline is real.", 'I am not a morning person.', 'We stopped believing the forecast.']) expect(ruleSilos(t).silos, t).not.toContain('beliefs');
  });
});

describe('leave for illness is health', () => {
  it('FMLA, medical and sick leave, "out sick" and disability leave are locked as health; everyday "sick of" is not', () => {
    for (const t of ['Talked to Cora in HR. Intermittent FMLA is fine.', "I do not have to tell the team anything beyond 'out sick'.", 'Out on medical leave from Oct 20 to Oct 30.', 'Taking two sick days this week.', 'Short-term disability claim filed.', 'Called in sick on Monday.']) {
      expect(ruleSilos(t).silos, t).toEqual(['health']);
    }
    for (const t of ['I am sick of status meetings.', 'Leave the dog with Inés on Friday.', 'The leave form for the conference is in the shared drive.', "Draft: up to 10 days of medical leave a year without a doctor's note."]) {
      expect(ruleSilos(t).silos, t).not.toContain('health');
    }
  });
});

describe('the review queue offers a note\'s locked area first', () => {
  const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-review-ctx-')));
  let server: http.Server;
  let origin = '';
  beforeAll(async () => {
    const port = await freePort();
    origin = `http://127.0.0.1:${port}`;
    server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  });
  afterAll(() => { server.close(); });
  const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
  /** A note, with the sorter unsure about one of its sentences (filed under Values, Medical second). */
  const unsureIn = (title: string, text: string, unsure: string) => {
    const n = addItem({ kind: 'note', title, text, share: 'personal' }, root);
    const sp = analyzeVault(root).find(a => a.file.id === n.id)!.spans.find(s => s.text.includes(unsure))!;
    recordModel(root, n.id, [{ key: sp.key, silo: 'other', sub: 'values', flag: 'ok', margin: 0.001, alts: ['other/values', 'health/condition'] }], { model: 'embed:test', prompt: 'embed-v1' });
    return sp.key;
  };

  it('a doubtful sentence in a note whose other lines are locked offers that area first, and says why', async () => {
    // "I do not believe anymore." is locked by the rules now; "Jonah knows." means nothing alone, and everything with its note.
    // A line of six words or fewer after a locked paragraph now takes that lock outright (follow-on across paragraphs),
    // so "Jonah knows." is held, not doubtful. The doubtful line here is longer and does not point back, so it stays a question.
    const short = unsureIn('private', 'I am not Catholic anymore.\n\nJonah knows.', 'Jonah knows.');
    expect((await post('/api/review/list', {})).json.items.find((x: { key: string }) => x.key === short)).toBeUndefined();
    const key = unsureIn('private 2', 'I am not Catholic anymore.\n\nJonah and I talked for an hour over lunch on Sunday.', 'Jonah and I talked');
    const item = (await post('/api/review/list', {})).json.items.find((x: { key: string }) => x.key === key);
    expect(item.choices[0]).toEqual({ tag: 'beliefs', name: 'Beliefs and background', sensitive: true });
    expect(item.why).toMatch(/Beliefs/);
    // The sorter's own guesses are still offered after it.
    expect(item.choices.map((c: { tag: string }) => c.tag)).toEqual(expect.arrayContaining(['values', 'medical']));
  });

  it('a doubtful sentence in an ordinary note is offered the sorter\'s guesses only, with no warning', async () => {
    const key = unsureIn('weekend', 'Hiked the ridge trail with Jonah.\n\nI do not believe in rushing breakfast.', 'I do not believe in rushing breakfast.');
    const item = (await post('/api/review/list', {})).json.items.find((x: { key: string }) => x.key === key);
    // The sorter's guesses only, with a private one first (an unsure line offers a private area among its
    // guesses first, as a close call's "Keep private" does; before, they came in the sorter's order: values, medical).
    expect(item.choices.map((c: { tag: string }) => c.tag)).toEqual(['medical', 'values']);
    expect(item.why).toBeUndefined();
  });

  it('a revealing title counts as context too', async () => {
    const key = unsureIn('FMLA paperwork', 'Send the form to Cora by Friday.', 'Send the form');
    const item = (await post('/api/review/list', {})).json.items.find((x: { key: string }) => x.key === key);
    expect(item.choices[0].tag).toBe('medical');
  });
});
