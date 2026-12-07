// Practice sentences for the person's own tags: a local model writes sample notes for each tag, the tag layer learns them at weight 1.
// They never deliver anything; here, what is kept, when they are written again, and that a model off this computer is never asked.
// Sample tags in a scratch vault; no model runs.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTag, practiceDue, practiceSource, setPractice, tagExamples, tagsVersion, teachTag } from '../src/context/tags.js';
import { PRACTICE_MODELS, practiceRequest, writePractice } from '../src/sentinel/practice.js';
import type { Endpoint } from '../src/understand/ollama.js';

let root = '';
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-practice-')); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const LOCAL: Endpoint = { url: 'http://127.0.0.1:9', local: true, remoteAllowed: false };
const garden = () => createTag({ name: 'Allotment', description: 'my vegetable plot', silo: 'interests', examples: ['Sowed the broad beans.'] }, root);
const HEALTHY = 'My doctor changed my blood pressure tablets after the scan.';

describe('setPractice', () => {
  it('keeps plain lines and teaches them at weight 1', () => {
    const t = garden();
    expect(setPractice(t.id, ['Watered the leeks.', '  Watered   the leeks. ', 'Netted the cabbages against pigeons.'], root)).toBe(2);
    const mine = tagExamples(root).filter(e => e.tag === t.id);
    expect(mine.filter(e => e.weight === 1).map(e => e.text)).toEqual(['Allotment: my vegetable plot', 'Watered the leeks.', 'Netted the cabbages against pigeons.']);
    expect(mine.filter(e => e.weight === 3).map(e => e.text)).toEqual(['Sowed the broad beans.']);
  });

  it('drops a line with a sign of a locked area for an everyday tag, keeps it for a tag in a locked area', () => {
    const t = garden();
    const h = createTag({ name: 'My checkups', description: 'my doctors and tablets', silo: 'health', examples: ['GP on Monday.'] }, root);
    expect(setPractice(t.id, ['Watered the leeks.', HEALTHY], root)).toBe(1);
    expect(setPractice(h.id, ['Watered the leeks.', HEALTHY], root)).toBe(2);
    expect(tagExamples(root).some(e => e.tag === t.id && e.text === HEALTHY)).toBe(false);
    expect(tagExamples(root).some(e => e.tag === h.id && e.text === HEALTHY)).toBe(true);
  });

  it('drops a line that looks like a secret, and anything that is not text', () => {
    const t = garden();
    expect(setPractice(t.id, ['Card 4111 1111 1111 1111 for the seed order.', 42, null, 'Weeded the onions.'], root)).toBe(1);
  });

  it('is only for the person\'s own tags', () => {
    expect(() => setPractice('medical', ['x'], root)).toThrow(/own tags/);
  });

  it('stores nothing written for an older version of the tag', () => {
    const t = garden();
    const from = practiceSource(t);
    teachTag(t.id, ['Dug in the manure.'], root);
    expect(setPractice(t.id, ['Watered the leeks.'], root, from)).toBe(0);
    expect(practiceDue(root).map(x => x.id)).toEqual([t.id]);
  });

  it('changes the tag layer\'s fingerprint only when practice sentences exist', () => {
    const t = garden();
    const v0 = tagsVersion(root);
    setPractice(t.id, [], root);
    expect(tagsVersion(root)).toBe(v0);
    setPractice(t.id, ['Watered the leeks.'], root);
    expect(tagsVersion(root)).not.toBe(v0);
  });
});

describe('writePractice', () => {
  it('writes once per tag, and again after the tag changes', async () => {
    const t = garden();
    let asked = 0;
    const ask = async () => { asked++; return { about: ['Watered the leeks.', HEALTHY] }; };
    expect(await writePractice(root, PRACTICE_MODELS[0], { ep: LOCAL, ask })).toBe(1);
    expect(await writePractice(root, PRACTICE_MODELS[0], { ep: LOCAL, ask })).toBe(0);
    teachTag(t.id, ['Dug in the manure.'], root);
    expect(await writePractice(root, PRACTICE_MODELS[0], { ep: LOCAL, ask })).toBe(1);
    expect(asked).toBe(2);
    expect(tagExamples(root).filter(e => e.tag === t.id && e.weight === 1).map(e => e.text)).toEqual(['Allotment: my vegetable plot', 'Watered the leeks.']);
  });

  it('never asks a model off this computer, or a model it was not measured with', async () => {
    garden();
    let asked = 0;
    const ask = async () => { asked++; return { about: ['Watered the leeks.'] }; };
    expect(await writePractice(root, PRACTICE_MODELS[0], { ep: { url: 'https://models.example.com', local: false, remoteAllowed: true }, ask })).toBe(0);
    expect(await writePractice(root, 'some-other-model', { ep: LOCAL, ask })).toBe(0);
    expect(asked).toBe(0);
    expect(practiceDue(root)).toHaveLength(1);
  });

  it('stores nothing on a failure or an unreadable answer, and tries again later', async () => {
    const t = garden();
    for (const ask of [async () => { throw new Error('down'); }, async () => ({ about: 'not a list' }), async () => null]) {
      expect(await writePractice(root, PRACTICE_MODELS[0], { ep: LOCAL, ask })).toBe(0);
    }
    expect(practiceDue(root).map(x => x.id)).toEqual([t.id]);
    expect(tagExamples(root).filter(e => e.tag === t.id && e.weight === 1)).toHaveLength(1);
  });

  it('asks about at most `limit` tags a sweep', async () => {
    garden();
    createTag({ name: 'Choir', description: 'rehearsals', silo: 'interests', examples: ['Rehearsal moved.'] }, root);
    const ask = async () => ({ about: ['Plain line.'] });
    expect(await writePractice(root, PRACTICE_MODELS[0], { ep: LOCAL, ask, limit: 1 })).toBe(1);
    expect(practiceDue(root)).toHaveLength(1);
  });

  it('tells the model the tag\'s name, description and examples, nothing else', () => {
    const r = practiceRequest({ name: 'Allotment', description: 'my vegetable plot', examples: ['Sowed the broad beans.'] });
    expect(r.messages).toHaveLength(1);
    expect(r.messages[0].content).toContain('"Allotment"');
    expect(r.messages[0].content).toContain('my vegetable plot');
    expect(r.messages[0].content).toContain('Sowed the broad beans.');
  });
});
