// 2026-11-26 (found at integration): the Verify page's warning that the agent-priced ledger cannot be checked sat inside a card that
// only the advanced view draws, so a person in the simple view was never told that priced requests were being refused. The warning is
// now drawn in both views whenever the experiment is on and its ledger cannot be checked, and not at all while it is off. Made-up data
// only, pages fetched from the real server on localhost.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, afterAll } from 'vitest';
import { getDemoCredentials } from '../src/verify/holder.js';
import { setAgentRewards, SIMULATED_NOTE } from '../src/demand/rewards-setting.js';
import { KEY_FILE, pricingState } from '../src/demand/rewards-ledger.js';
import { createUiServer } from '../src/server.js';
import { elements, find } from './helpers/html-view.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

/** A made-up vault with the experiment on or off, and a damaged receipt key when asked. */
function vault(on: boolean, damaged: boolean): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rewards-warning-'));
  dirs.push(root);
  getDemoCredentials(root, { balance: 5273, region: 'US' }, 4);
  setAgentRewards(on, root);
  if (damaged) fs.writeFileSync(path.join(root, KEY_FILE), 'damaged');
  return root;
}

async function verifyPage(root: string): Promise<string> {
  const free = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  const [port, mcpPort] = [await free(), await free()];
  const ui = createUiServer({ port, mcpPort, root });
  await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
  try { return await (await fetch(`http://127.0.0.1:${port}/verify`)).text(); }
  finally { await new Promise<void>(r => ui.close(() => r())); }
}

const warnings = (html: string) => elements(html).filter(e => e.attrs['data-rewards'] === 'unusable');
const folded = (html: string) => ['.notice', '.warn', '.bad', '[role=alert]', '[role=status]'].flatMap(s => find(elements(html), s)).filter(e => e.foldedInSimple).map(e => e.text);

describe('the rewards ledger warning in the simple view', () => {
  it('on, with a ledger that cannot be checked: the warning is on the page once, not folded, and says whose it is', async () => {
    const root = vault(true, true);
    expect(pricingState(root)).toBe('unusable');
    const html = await verifyPage(root);
    expect(html).toMatch(/<html lang="en"(?![^>]*class="[^"]*\badv\b)/); // the simple view is what is being judged
    const w = warnings(html);
    expect(w.length).toBe(1);
    expect(w[0]!.foldedInSimple).toBe(false);
    expect(w[0]!.classes).toContain('notice');
    expect(w[0]!.text).toContain('Agent-priced requests (experimental)');
    expect(w[0]!.text).toContain('cannot be checked, so no counts are shown and a connected app\'s priced requests are refused. A website\'s request is not checked against the ledger: it is asked as usual, and no receipt is written for it.');
    expect(folded(html)).toEqual([]);
    expect(html).not.toContain('data-rewards="counts"');
  });
  it('off, with a damaged ledger: no warning anywhere on the page, nothing folded, and no claim that anything is refused', async () => {
    const root = vault(false, true);
    expect(pricingState(root)).toBe('off');
    const html = await verifyPage(root);
    expect(html).toContain('data-setting="agent-rewards"');
    expect(warnings(html)).toEqual([]);
    expect(html).not.toContain('priced requests are refused');
    expect(html).not.toContain('data-rewards="counts"');
    expect(folded(html)).toEqual([]);
  });
  it('on, with a ledger that checks out: no warning, the counts, and the simulated label not styled as a folded warning', async () => {
    const html = await verifyPage(vault(true, false));
    expect(warnings(html)).toEqual([]);
    expect(html).toContain('data-rewards="counts"');
    expect(html).toContain(SIMULATED_NOTE);
    expect(folded(html)).toEqual([]);
  });
});
