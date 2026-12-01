// e2e 2d831ea cell E (5 engine and width runs): on the Start page the first heading was the seal's h2 ("2 things were held back today.")
// ahead of the page's h1. The seal's sentence is now a paragraph (the section is still named by it), so the h1 is the first heading in both views (fix-small, 2026-11-26).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { openPractice, type Practice } from './helpers/ui-pages.js';

const headings = (html: string) => [...html.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, '').matchAll(/<h([1-6])\b[^>]*>/g)].map(m => Number(m[1]));

describe('Start page heading order', () => {
  let p: Practice;
  beforeAll(async () => { p = await openPractice(); }, 120_000);
  afterAll(async () => { await p?.close(); });
  for (const advanced of [false, true]) {
    it(`the h1 is the first heading (${advanced ? 'advanced' : 'simple'} view), with the seal drawn`, async () => {
      await p.post('/api/display/advanced', { on: advanced });
      const html = (await p.get('/')).text;
      expect(html).toContain('id="today-h"');
      const h = headings(html);
      expect(h[0], `headings in order: ${h.join(' ')}`).toBe(1);
      expect(h.filter(x => x === 1).length).toBe(1);
    });
  }
});
