// "List everything" pages, and says when there is more. Found by a live test on 2026-10-02: an empty search stopped at
// 25 notes without saying so, and the AI app took them for all of the person's notes.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { buildVault, makePerson, removeBuiltVaults, APPS, visible } from '../scripts/sim-apps.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import type { Grant } from '../src/connect/grants.js';

let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
beforeAll(async () => { fake = await startFakeOllama(); process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => {
  await fake.close();
  removeBuiltVaults();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
});

type Page = { results: Array<{ id: string; title: string }>; next_offset?: number; total?: number };

describe('listing everything an app may read', () => {
  it('comes 25 notes at a time with next_offset, until every readable note was listed once, and nothing else', async () => {
    const P = makePerson(200, 11, 'A');
    const V = await buildVault(P, 'A', fake);
    for (const app of APPS.filter(a => a.mode === 'read' && ['Everything shareable', 'Work notes app'].includes(a.vendor))) {
      const grant = [...V.grants.values()].find(g => g.vendor === app.vendor) as Grant;
      const call = async (args: Record<string, unknown>) => {
        resetRateLimits();
        const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: args } }, { root: V.root, grant, surface: 'mcp-http' }) as { result: { content: Array<{ text: string }>; structuredContent: Page } };
        return { text: r.result.content[0].text, sc: r.result.structuredContent };
      };
      const seen: string[] = [];
      let offset: number | undefined = 0;
      let pages = 0;
      let total = -1;
      let all = '';
      while (offset !== undefined && pages < 20) {
        const { text, sc } = await call({ query: '', offset });
        all += text;
        const notes = sc.results.filter(r => !r.id.startsWith('profile/'));
        if (sc.next_offset !== undefined) expect(notes.length).toBe(25);
        // The text the app's model reads carries the same next_offset.
        expect((JSON.parse(text) as Page).next_offset).toBe(sc.next_offset);
        if (pages === 0) total = sc.total ?? -1;
        seen.push(...notes.map(r => r.id));
        offset = sc.next_offset;
        pages++;
      }
      // Every note was listed exactly once, as many as the app was told there are.
      expect(new Set(seen).size).toBe(seen.length);
      expect(seen.length).toBe(total);
      // The wide app has more than one page; the work-only app fits in one.
      if (app.vendor === 'Everything shareable') expect(pages).toBeGreaterThan(1); else expect(pages).toBe(1);
      // Against the simulator's own rules (written apart from the product): every note with a sentence this app may read,
      // less any whose readable sentences the fixture reports held back (the product may only be stricter), plus the
      // simulator's own "Vault created" note.
      const heldBack = (t: string) => V.filing.wrong.some(w => w.includes(`"${t.slice(0, 50)}"`));
      const readable = (lines: string[], strict: boolean) => lines.some(l => { const x = P.sentences.find(y => y.text === l.trim()); return !!x && x.kind === 'shareable' && visible(app, x) && !(strict && heldBack(x.text)); });
      expect(seen.length).toBeLessThanOrEqual(P.notes.filter(n => readable(n, false)).length + 1);
      expect(seen.length).toBeGreaterThanOrEqual(P.notes.filter(n => readable(n, true)).length);
      // Nothing the app may not read is in any page.
      for (const x of P.sentences.filter(y => !visible(app, y))) expect(all).not.toContain(x.marker);
    }
  }, 180_000);
});
