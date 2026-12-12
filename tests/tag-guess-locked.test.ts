// Control 292f: the area sorter's model alone files a sentence in an everyday area, while the tag layer's best guess for it
// is a tag in a locked area ("Loan, bank meeting, Tuesday at ten." filed under Work, first tag guess the house-loan tag). The stricter
// of the two holds: at Strict and at Balanced the sentence waits for the person before an app given that everyday area reads it. It only
// ever holds: nothing it touches reaches an app it did not reach before, and the person's own filing decides. Sample data only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordTags, recordUser } from '../src/sentinel/state.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { compileWhitelist, createTag, setStrictness } from '../src/context/tags.js';
import { tagSignature } from '../src/sentinel/sweep.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-tagguess-')); roots.push(d); return d; };

function setup(first: 'loan' | 'walks', opts: { sure?: boolean; margin?: number } = {}) {
  const root = tmp();
  const loan = createTag({ name: 'House loan', description: 'The mortgage on our flat and meetings with the bank about it.', silo: 'money', examples: ['Paid the mortgage instalment.'] }, root);
  const walks = createTag({ name: 'Walks', description: 'Long walks with the dog.', silo: 'family', examples: ['Walked the dog by the river.'] }, root);
  const id = addItem({ kind: 'note', title: 'Tuesday', text: 'Loan, bank meeting, Tuesday at ten.', share: 'personal' }, root).id;
  const key = analyzeVault(root).find(x => x.file.id === id)!.spans[0].key;
  recordModel(root, id, [{ key, silo: 'work', sub: 'meetings', flag: 'ok', margin: opts.margin ?? 0.074 }], { model: 'embed:test', prompt: 'embed-v1' });
  const top = first === 'loan' ? [loan.id, walks.id] : [walks.id, loan.id];
  recordTags(root, id, [{ key, tag: opts.sure ? top[0] : null, top, margin: opts.sure ? 0.4 : 0.01, second: 0.15 }], tagSignature(root, 'test'));
  const span = () => analyzeVault(root).find(x => x.file.id === id)!.spans[0];
  const { grant: workApp } = createGrant({ vendor: 'Work app', kinds: ['note'], shares: ['personal'] }, root);
  updateGrantScope(workApp.id, { silos: ['work'] }, root);
  const gate = () => spanGate(loadGrants(root).find(g => g.id === workApp.id)!, span());
  return { root, id, key, loan, walks, span, gate };
}

describe('control 292f: a locked-area tag guess holds an everyday filing of the model alone', () => {
  it('the house-loan tag as first guess: the sentence filed under Work waits, and an app given Work does not read it', () => {
    const m = setup('loan');
    expect(m.span().silo).toBe('work');
    expect(m.span().state).toBe('pending');
    expect(m.span().why).toMatch(/locked area/);
    expect(m.gate()).toBe('pending');
  });

  it('the same when the tag layer is sure of the locked-area tag', () => {
    const m = setup('loan', { sure: true });
    expect(m.span().state).toBe('pending');
    expect(m.gate()).toBe('pending');
  });

  it('an everyday first guess changes nothing: the sentence is filed under Work as before (a narrow app still waits for the person on a filing of the model alone)', () => {
    const m = setup('walks');
    expect(m.span().state).toBe('shareable');
    expect(m.gate()).toBe('model-placed');
  });

  it('only ever holds: an app whitelisted by the locked tag gets nothing it did not get before', () => {
    const m = setup('loan', { sure: true });
    const { grant: app } = createGrant({ vendor: 'Loan app', kinds: ['note'], shares: ['personal'] }, m.root);
    updateGrantScope(app.id, compileWhitelist([m.loan.id], m.root), m.root);
    // Filed under Work, the sentence never reached an app that holds the Money area only; it still does not.
    expect(spanGate(loadGrants(m.root).find(g => g.id === app.id)!, m.span())).not.toBeNull();
  });

  it('the person decides: their own filing under Work, or their tag, ends the hold', () => {
    const m = setup('loan');
    recordUser(m.root, m.id, m.key, { silo: 'work', sub: 'meetings' });
    expect(m.span().state).toBe('shareable');
    const n = setup('loan');
    recordUser(n.root, n.id, n.key, { tags: [n.walks.id] });
    expect(n.span().tags).toEqual([n.walks.id]);
    expect(n.span().why).not.toMatch(/locked area/);
  });

  it('at Relaxed the person chose to hold nothing for an unsure filing: the rule does not apply', () => {
    const m = setup('loan');
    setStrictness('relaxed', m.root);
    expect(m.span().state).toBe('shareable');
  });
});
