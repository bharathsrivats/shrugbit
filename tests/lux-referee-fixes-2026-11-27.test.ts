// Fixes from the second review of the 2026-11-27 pages: the wording of the exclusions, the same list on each app's row, lane
// connections counted on the home page, and the Docs page without layout markup shown as text.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import * as share from '../src/ui/share.js';
import { renderMarkdown } from '../src/ui/docs.js';
import type { Grant } from '../src/connect/grants.js';

const g = (over: Partial<Grant> = {}): Grant => ({
  id: 'g1', vendor: 'Made-up Helper', tokenHint: 'ab12', created: new Date().toISOString(), expires: new Date(Date.now() + 86400000).toISOString(),
  scope: { kinds: ['about'], shares: ['personal'], silos: ['work'] }, terms: { noTraining: true, noResale: true, retentionDays: 30 }, ...over,
} as unknown as Grant);
const view = (grants: Grant[]) => ({ grants, access: [], slices: {}, presets: [], mcpUrl: 'http://127.0.0.1:1/mcp', projectDir: 'p', home: 'h', counts: { shareable: 0, privateCount: 0, unreviewed: 0 } } as unknown as Parameters<typeof share.renderShare>[0]);

describe('the exclusions', () => {
  it('are headed "Not allowed", with no "never sees" claim', () => {
    const html = share.appsGlance([g()]);
    expect(html).toContain('<span>Not allowed</span></summary>');
    expect(html).not.toMatch(/never sees/i);
  });
  it('are on the app row of the Apps page, the same block as the tile, with one tile listing', () => {
    const page = share.renderShare(view([g()]), 'n');
    const block = /<details class="glance-never">[\s\S]*?<\/details>/.exec(share.appsGlance([g()]))![0];
    const row = /<div class="table-wrap apps-table"[\s\S]*?<\/table>/.exec(page)![0];
    expect(row).toContain(block);
    expect(page.split('<article class="glance-app">').length).toBe(2);
    const revoked = share.renderShare(view([g({ revoked: true } as Partial<Grant>)]), 'n');
    expect(/<div class="table-wrap apps-table"[\s\S]*?<\/table>/.exec(revoked)![0]).not.toContain('glance-never');
  });
});

describe('lane connections on the home page', () => {
  it('are counted in the part the home page reads, even when they are the only connections', () => {
    const page = share.renderShare(view([g({ lane: 'x' } as Partial<Grant>), g({ id: 'g2', lanes: ['a'] } as unknown as Partial<Grant>), g({ id: 'g3', lane: 'y', revoked: true } as Partial<Grant>)]), 'n');
    const t = /<template id="apps-glance">([\s\S]*?)<\/template>/.exec(page)![1];
    expect(t).toContain('2 connections that use lanes are not shown as a tile here.');
    expect(t).toContain('href="/share#lanes-card"');
  });
  it('the home page script draws that line without needing a tile', () => {
    const src = fs.readFileSync(new URL('../src/ui/welcome.ts', import.meta.url), 'utf8');
    expect(src).toContain("querySelector('.glance-lanes')");
    expect(src).toContain('if (!tiles && !lanes) return;');
  });
});

describe('layout markup in a document', () => {
  it('is taken out, the words stay and a picture is its alt text', () => {
    const h = renderMarkdown('<!-- {{SLOT}} --><p class="s" align="center"><em>Words here</em></p><!-- {{/SLOT}} -->\n\n<table>\n  <tr><td><img src="a.png" alt="The home screen" width="9"></td></tr>\n</table>').html;
    expect(h).toContain('Words here');
    expect(h).toContain('The home screen');
    expect(h).not.toMatch(/&lt;|SLOT|a\.png|<img|<table/);
  });
  it('leaves code, other angle brackets and unlisted or unquoted tags as escaped text', () => {
    const h = renderMarkdown('Send to <your address> with `<p>` and <script>x</script> <img src=x onerror=alert(1)>\n\n```\n<div><!-- kept --></div>\n```\n\n> ```\n> <br>\n> ```').html;
    for (const kept of ['&lt;your address&gt;', '<code>&lt;p&gt;</code>', '&lt;script&gt;', '&lt;img src=x onerror=alert(1)&gt;', '&lt;div&gt;&lt;!-- kept --&gt;&lt;/div&gt;', '&lt;br&gt;']) expect(h).toContain(kept);
    expect(h).not.toMatch(/<script|<img|<div><!--/);
  });
});

describe('the Docs page keeps a warning written inside angle brackets', () => {
  it('drops a tag only when its attributes have values', () => {
    expect(renderMarkdown('Warning <b never share your recovery code> now').html).toContain('never share your recovery code');
    expect(renderMarkdown('<p align="center">kept words</p>').html).not.toContain('&lt;p');
  });
});
