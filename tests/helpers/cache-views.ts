/**
 * What every app may read from a vault, and how each sentence was decided, as one string: the policy's view of every note
 * for each connection (title, text, the sentences delivered, the ones withheld and why), and each sentence's decision
 * (state, areas, buckets, tags). tests/analysis-cache-differential.test.ts compares it, byte for byte, between the
 * analyses Shrugbit keeps between reads and a cold analysis in a fresh process (tests/helpers/cold-views.ts).
 */
import { analyzeVault } from '../../src/sentinel/analyze.js';
import { viewFor } from '../../src/sentinel/policy.js';
import type { ScopeLike } from '../../src/connect/grants.js';

export interface NamedScope extends ScopeLike { name: string }

export function viewsOf(root: string, grants: NamedScope[]): string {
  const all = analyzeVault(root).slice().sort((a, b) => (a.file.id < b.file.id ? -1 : a.file.id > b.file.id ? 1 : 0));
  const decisions = all.map(a => ({ id: a.file.id, title: a.titleHeld, spans: a.spans.map(s => [s.key, s.state, s.silos.join('+'), s.buckets.join('+'), s.tags === null ? null : s.tags.join('+'), s.areaUnsure ? 1 : 0]) }));
  const views: Record<string, unknown> = {};
  for (const g of grants) {
    const reading = (g.mode ?? 'read') === 'read';
    views[g.name] = all.map(a => {
      const v = viewFor(g, a, reading);
      return { id: a.file.id, title: v.title, text: v.text, delivered: v.delivered.map(s => s.key), withheld: v.withheld.map(w => `${w.span.key}:${w.reason}`).sort() };
    });
  }
  return JSON.stringify({ decisions, views });
}
