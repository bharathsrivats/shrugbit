// Decision D-STEADY-HOLD (steady-state server runs 1 and 2): a line the person has not filed, placed in
// its area only by the local model, does not reach an app whose grant is narrower than "everything shared" until the person reviews
// it. The model's area stays a suggestion. In the runs a weekend-trip line, which the local model had put under Work in a note with
// a work line, reached a work-only app as the title of a search result. Sample data only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, updateItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { viewFor } from '../src/sentinel/policy.js';
import { recordModel, recordUser } from '../src/sentinel/state.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import type { Silo } from '../src/context/silo.js';
import { strictOff } from './helpers/strict-off.js';

const made: string[] = [];
const tmp = () => { const d = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-hold-'))); made.push(d); return d; };
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const analysisOf = (root: string, id: string) => analyzeVault(root).find(a => a.file.id === id)!;
const spanWith = (root: string, id: string, frag: string) => analysisOf(root, id).spans.find(s => s.text.includes(frag))!;
const grant = (root: string, vendor: string, silos?: Silo[]) => createGrant({ vendor, kinds: [...KINDS], shares: ['personal'], ...(silos ? { silos } : {}) }, root).grant;

const TRAIL = 'The trail I visit on weekends is in Quiselren.';
const WORK = 'The logistics project at work is code-named Yoryorlotam.';

function person9Day17() {
  const root = tmp();
  const n = addItem({ kind: 'note', text: `${TRAIL}\n\n${WORK}`, share: 'personal' }, root);
  // The local model puts both lines under Work, with a clear margin (not "unsure").
  recordModel(root, n.id, analysisOf(root, n.id).spans.map(s => ({ key: s.key, silo: 'work' as Silo, sub: 'meetings', flag: 'ok' as const, margin: 0.9 })), { model: 'embed:test', prompt: 'embed-v1' });
  // The person filed the work line, not yet the trail line.
  recordUser(root, n.id, spanWith(root, n.id, 'logistics').key, { silo: 'work', sub: 'role' });
  return { root, id: n.id };
}

describe('D-STEADY-HOLD: an unreviewed line placed only by the local model waits for a narrow app', () => {
  it('the work-only app reads the filed work line, not the trail line the model put under Work, and not as a title', () => {
    const { root, id } = person9Day17();
    expect(spanWith(root, id, 'Quiselren').state, 'control: the model made it shareable').toBe('shareable');
    const v = viewFor(grant(root, 'Work reader', ['work']), analysisOf(root, id));
    expect(v.text, 'control: the filed line is read').toContain('Yoryorlotam');
    expect(v.text).not.toContain('Quiselren');
    expect(v.title).not.toContain('Quiselren');
    expect(v.withheld.find(w => w.span.text === TRAIL)?.reason).toBe('model-placed');
  });

  it('an app granted everything shared still reads it (the hold is only for narrower grants)', () => {
    const { root, id } = person9Day17();
    const v = viewFor(grant(root, 'Everyday reader'), analysisOf(root, id));
    expect(v.text).toContain('Quiselren');
    expect(v.text).toContain('Yoryorlotam');
  });

  it('once the person files the line, the narrow app reads it if its area is granted, and not if it is not', () => {
    const { root, id } = person9Day17();
    recordUser(root, id, spanWith(root, id, 'Quiselren').key, { silo: 'other', sub: 'place' });
    expect(viewFor(grant(root, 'Work reader', ['work']), analysisOf(root, id)).text).not.toContain('Quiselren');
    expect(viewFor(grant(root, 'Weekend reader', ['other']), analysisOf(root, id)).text).toContain('Quiselren');
  });

  it('a whole note the person placed counts as reviewed for its lines', () => {
    const root = tmp();
    const n = addItem({ kind: 'note', text: WORK, share: 'personal' }, root);
    recordModel(root, n.id, analysisOf(root, n.id).spans.map(s => ({ key: s.key, silo: 'work' as Silo, sub: 'role', flag: 'ok' as const, margin: 0.9 })), { model: 'embed:test', prompt: 'embed-v1' });
    expect(viewFor(grant(root, 'Work reader', ['work']), analysisOf(root, n.id)).text, 'model only: held').not.toContain('Yoryorlotam');
    updateItem(n.id, { silo: 'work', siloBy: 'user' }, root);
    expect(viewFor(grant(root, 'Work reader', ['work']), analysisOf(root, n.id)).text, 'placed by the person: read').toContain('Yoryorlotam');
  });
});
