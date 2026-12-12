// What the Review page asks, sentence by sentence, is what the bench counts as a question for an app given tags (controls 292g and
// 292k): a tag doubt or a close call into a locked area, each only when a
// guess it is asked under is a tag a connected app holds. A firm wait and an unsure filing are not listed then. Sample data only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordTags } from '../src/sentinel/state.js';
import { createGrant, updateGrantScope } from '../src/connect/grants.js';
import { compileWhitelist, createTag, askedGuesses } from '../src/context/tags.js';
import { tagSignature } from '../src/sentinel/sweep.js';
import { createUiServer } from '../src/server.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

describe('the Review page lists exactly the questions the bench counts', () => {
  it('six kinds of waiting sentence, one app given one tag', async () => {
    const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-page-count-'))); roots.push(root);
    const boat = createTag({ name: 'Boat', description: 'Repairs and trips on the boat.', silo: 'interests', examples: ['Sanded the hull.'] }, root).id;
    const dog = createTag({ name: 'Dog', description: 'Walks and the vet for the dog.', silo: 'family', examples: ['Walked the dog.'] }, root).id;
    const clinic = createTag({ name: 'Clinic', description: 'My own appointments.', silo: 'health', examples: ['Blood test on Friday.'] }, root).id;
    const lines: Record<string, { area: [string, string, number]; top: string[] }> = {
      'A boat tag doubt': { area: ['interests', 'hobbies', 0.9], top: [boat, dog] },
      'B dog first then boat': { area: ['interests', 'hobbies', 0.9], top: [dog, boat] },
      'C close call guessed boat': { area: ['health', 'condition', 0.01], top: [boat, dog] },
      'D close call guessed dog': { area: ['health', 'condition', 0.01], top: [dog, boat] },
      'E clinic guess holds it': { area: ['family', 'home', 0.9], top: [clinic, dog] },
      'F unsure filing guessed dog': { area: ['shopping', 'wishlist', 0.001], top: [dog, boat] },
    };
    const sig = tagSignature(root, 'test');
    for (const [text, v] of Object.entries(lines)) {
      const id = addItem({ kind: 'note', title: text.slice(0, 1), text: `${text}.`, share: 'personal' }, root).id;
      const key = analyzeVault(root).find(x => x.file.id === id)!.spans[0].key;
      recordModel(root, id, [{ key, silo: v.area[0] as never, sub: v.area[1], flag: 'ok', margin: v.area[2], alts: [`${v.area[0]}/${v.area[1]}`] }], { model: 'embed:test', prompt: 'embed-v1' });
      recordTags(root, id, [{ key, tag: null, top: v.top, margin: 0.01, second: 0.4 }], sig);
    }
    const { grant } = createGrant({ vendor: 'Boat app', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist([boat], root), root);
    // The bench's rule, from the analysis alone.
    const wanted = new Set([boat]);
    const benchCounts = new Set<string>();
    for (const a of analyzeVault(root)) for (const s of a.spans) {
      if (s.unit === 'heading') continue;
      const lock = s.state === 'shareable' && ['health', 'money', 'identity', 'beliefs'].includes(s.silo) && (s.model?.margin ?? 1) < 0.05;
      const tagDoubt = s.tags !== null && s.tags.length === 0 && !['secret', 'quarantined', 'dropped'].includes(s.state);
      if ((lock || tagDoubt) && askedGuesses(s.tagTop, s.tagEvidence).some(t => wanted.has(t))) benchCounts.add(s.text);
    }
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const ui = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
    try {
      const r = await fetch(`${origin}/api/review/list`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ limit: 100 }) });
      const items = ((await r.json()) as { items: Array<{ text: string; lines?: Array<{ text: string }> }> }).items;
      const listed = new Set(items.flatMap(it => [it.text, ...(it.lines ?? []).map(l => l.text)]));
      expect([...listed].sort()).toEqual([...benchCounts].sort());
      expect([...listed].sort()).toEqual(['A boat tag doubt.', 'C close call guessed boat.']);
    } finally { ui.close(); resetRateLimits(); }
  });
});
