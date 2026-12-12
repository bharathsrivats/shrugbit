// Control 292j: an unsure filing that takes the locked area of the sentence before it in its paragraph stays an unsure
// filing. It is not read by an app given areas (it waits), and the locked area it took stops every app given an everyday tag, as
// before; it is no longer a firm wait for every app, so an app whose tag is not among its guesses is not asked about it. Sample data only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel } from '../src/sentinel/state.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { compileWhitelist, createTag } from '../src/context/tags.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

describe('control 292j: an unsure filing under the follow-on rule', () => {
  it('takes the locked area, waits for an app given areas, is stopped for an everyday tag app, and stays an unsure filing', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fol-unsure-')); roots.push(root);
    const garden = createTag({ name: 'Garden', description: 'The beans and the shed.', silo: 'interests', examples: ['Planted the beans.'] }, root);
    const id = addItem({ kind: 'note', title: 'Monday', text: 'I had a biopsy on Monday. Planted the beans by the shed today.', share: 'personal' }, root).id;
    const spans = analyzeVault(root).find(x => x.file.id === id)!.spans;
    const [a, b] = spans;
    recordModel(root, id, [{ key: a.key, silo: 'health', sub: 'condition', flag: 'ok', margin: 0.9 }, { key: b.key, silo: 'interests', sub: 'hobbies', flag: 'ok', margin: 0.01 }], { model: 'embed:test', prompt: 'embed-v1' });
    const s = analyzeVault(root).find(x => x.file.id === id)!.spans[1];
    expect(s.silos).toContain('health');
    expect(s.state).toBe('pending');
    expect(s.areaUnsure).toBe(true);
    const app = (scope: { silos: Array<'interests'> } | ReturnType<typeof compileWhitelist>) => { const { grant } = createGrant({ vendor: 'App', kinds: ['note'], shares: ['personal'] }, root); updateGrantScope(grant.id, scope, root); return loadGrants(root).find(g => g.id === grant.id)!; };
    expect(spanGate(app({ silos: ['interests'] }), s)).toBe('pending');
    expect(spanGate(app(compileWhitelist([garden.id], root)), s)).toBe('silo');
  });
});
