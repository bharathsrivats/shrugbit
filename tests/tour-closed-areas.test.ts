// TOUR-GATE (2026-11-21): the tour's step 3 says "See exactly what an AI app would get". It was built by the plain composer, with
// no sentence gate, so it could show a line from an area the person closed that every real download (PER-4) holds back. It now
// goes through the same gate with the same inputs as `export`: the analysed vault and the closed areas, all closed when that
// record cannot be read. Each case is graded on the text shown, and an ordinary line must still appear so an empty preview
// cannot pass for a held one.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { SUBS, type Silo } from '../src/context/silo.js';
import { closeAreas, closedAreas } from '../src/context/closed.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { composeExport } from '../src/sentinel/policy.js';
import { createUiServer } from '../src/server.js';
import { tourAdd, tourPreview, TOUR_DEFAULTS } from '../src/tour.js';

const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

/** Filed by the person in the area they then close. */
const FILED = 'I am studying for a bookkeeping certificate at Westbrook college.';
/** Filed elsewhere, but it shows the closed area in its own words (the gate holds it by what it says). */
const SHOWN = "I'm learning Portuguese verbs on the train to work.";
const NEEDLES = ['bookkeeping certificate', 'Portuguese verbs'];
const shownIn = (text: string) => NEEDLES.filter(n => text.includes(n));

/** A practice vault, as the tour runs in: the tour's own step 1 note, plus two notes the person filed. */
function practiceVault(close: boolean): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-tour-closed-'));
  made.push(dir);
  const root = path.join(dir, 'vault');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'practice-vault.json'), '{"v":1}\n');
  tourAdd('fact', TOUR_DEFAULTS.fact, root);
  const filing: Array<[string, Silo]> = [[FILED, 'learning'], [SHOWN, 'interests']];
  for (const [text] of filing) addItem({ kind: 'note', text, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) {
    const hit = filing.find(([t]) => t === s.text);
    if (hit) recordUser(root, a.file.id, s.key, { silo: hit[1], sub: SUBS[hit[1]][0] });
  }
  if (close) closeAreas(['learning'], 'Keep what I am learning to myself.', root);
  return root;
}

async function freePort(): Promise<number> {
  return new Promise(resolve => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
}

describe('TOUR-GATE: the tour preview is the real download, closed areas included', () => {
  it('control: with no area closed the filed lines are in the preview (so the next case proves a hold, not an empty file)', () => {
    const r = tourPreview(practiceVault(false));
    expect(shownIn(r.markdown)).toEqual(NEEDLES);
    expect(r.markdown).toContain(TOUR_DEFAULTS.fact);
  });

  it('a closed area stays out of the preview, filed there or shown by its words; the ordinary line stays in', () => {
    const r = tourPreview(practiceVault(true));
    expect(shownIn(r.markdown)).toEqual([]);
    expect(r.markdown).toContain(TOUR_DEFAULTS.fact);
    expect(r.privateAbsent).toBe(true);
  });

  it('the preview is byte for byte what the real download builds on the same vault', () => {
    const root = practiceVault(true);
    const real = composeExport(analyzeVault(root), 'shareable', { maxTokens: 2000, audience: 'an AI app', closed: closedAreas(root) });
    expect(tourPreview(root).markdown).toBe(real.markdown);
  });

  it('fail closed: an unreadable closed-areas record closes every area, so no filed line is shown', () => {
    const root = practiceVault(false);
    fs.writeFileSync(path.join(root, 'closed-areas.json'), '{ not json');
    const r = tourPreview(root);
    expect(shownIn(r.markdown)).toEqual([]);
    expect(r.markdown).not.toContain(TOUR_DEFAULTS.fact);
  });

  it('through the real endpoint the tour page calls', async () => {
    const root = practiceVault(true);
    const port = await freePort();
    const ui: http.Server = createUiServer({ port, mcpPort: await freePort(), root });
    await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/tour/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` }, body: '{}' });
      const j = await res.json() as { markdown: string };
      expect(res.status).toBe(200);
      expect(shownIn(j.markdown)).toEqual([]);
      expect(j.markdown).toContain(TOUR_DEFAULTS.fact);
    } finally { ui.close(); }
  });
});
