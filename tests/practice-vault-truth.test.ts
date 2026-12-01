// The practice vault tells the truth on its first screen (2026-11-21, quality-gap review, gap 2): before this, every practice note
// was tagged Other and set Personal (shareable with apps), the physiotherapist note included, so the demo showed a health line as
// shareable while the product says health stays shut. Each practice note now carries its true area, chosen as the person would
// choose it, and the sharing that area implies: a locked area (health, money, identity, beliefs) is Private, everyday notes stay
// shareable. The apps of the practice vault still get their everyday answers.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { listContext } from '../src/context/vault.js';
import { LOCKED_SILOS } from '../src/context/silo.js';
import { loadGrants } from '../src/connect/grants.js';
import { handleMcp } from '../src/connect/mcp.js';
import { openPractice, type Practice } from './helpers/ui-pages.js';

const TRUE_AREA: Record<string, string> = {
  'Favorite editor is Helix, and I like short answers.': 'style',
  'I want a green rain jacket from a small outdoor brand.': 'shopping',
  'The quarterly roadmap review moves to Thursday mornings.': 'work',
  'I paint watercolour harbours on weekends.': 'interests',
  'My physiotherapist suggested gentle stretching for my knee.': 'health',
};

describe('the practice vault: true areas and the sharing they imply', () => {
  let p: Practice;
  beforeAll(async () => { p = await openPractice(); }, 120_000);
  afterAll(async () => { await p?.close(); });

  it('every practice note carries its true area, never Other', () => {
    const notes = listContext(p.home);
    expect(notes.length).toBe(5);
    for (const n of notes) expect([n.body.trim(), n.effectiveSilo], n.body).toEqual([n.body.trim(), TRUE_AREA[n.body.trim()]]);
  });

  it('no practice note in a locked area (health, money, identity, beliefs) is shared with an app by default', () => {
    const locked = listContext(p.home).filter(n => (LOCKED_SILOS as string[]).includes(n.effectiveSilo));
    expect(locked.length, 'the physiotherapist note is in Health').toBeGreaterThan(0);
    for (const n of locked) expect([n.body, n.share], n.body).toEqual([n.body, 'private']);
  });

  it('everyday practice notes stay shareable', () => {
    const everyday = listContext(p.home).filter(n => !(LOCKED_SILOS as string[]).includes(n.effectiveSilo));
    expect(everyday.length).toBe(4);
    for (const n of everyday) expect([n.body, n.share], n.body).toEqual([n.body, 'personal']);
  });

  it('the Notes page shows the health note as Health and Private', async () => {
    const html = (await p.get('/me')).text;
    const items = html.split('class="v-item').slice(1);
    const health = items.find(x => x.includes('physiotherapist'));
    expect(health, 'the physiotherapist note is on the page').toBeTruthy();
    expect(health).toMatch(/class="pill [^"]*"[^>]*>Health</);
    expect(health).toMatch(/<option value="private" selected>/);
    for (const x of items.filter(i => !i.includes('physiotherapist'))) expect(x).not.toMatch(/class="pill [^"]*"[^>]*>Other</);
  });

  it('the practice apps still get their everyday answers, and never the health line', async () => {
    const grants = loadGrants(p.home);
    const g = (vendor: string) => grants.find(x => x.vendor === vendor)!;
    const call = async (vendor: string, name: string, args: Record<string, unknown>) => {
      const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { grant: g(vendor), root: p.home, surface: 'mcp-http' }) as { result?: { content?: Array<{ text?: string }> } };
      return (r.result?.content ?? []).map(c => c.text ?? '').join('\n');
    };
    expect(await call('Second Brain', 'search', { query: 'jacket' })).toContain('green rain jacket');
    expect(await call('Second Brain', 'search', { query: 'watercolour' })).toContain('watercolour harbours');
    expect(await call('Planner', 'search', { query: 'editor' })).toContain('Helix');
    for (const v of ['Planner', 'Second Brain']) {
      expect(await call(v, 'get_context', {})).not.toContain('physiotherapist');
      expect(await call(v, 'search', { query: 'physiotherapist knee stretching' })).not.toContain('physiotherapist');
    }
  });
});
