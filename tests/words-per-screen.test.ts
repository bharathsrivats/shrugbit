// B7 words per screen: explanation is drawn behind a closed disclosure in the simple view. Nothing may be dropped
// or reworded by that, the Advanced view must be as before, and a closed line that names a state must name the true one.
import { describe, it, expect } from 'vitest';
import { FOLDS, foldPage } from '../src/ui/fold.js';
import { withAdvanced, HTML_OPEN, page as appPage } from '../src/ui/layout.js';

const page = (tab: string, body: string) => `${HTML_OPEN}<body><main class="main" id="main" tabindex="-1" data-p="${tab}">${body}</main></body></html>`;
const strip = (s: string) => s.replace(/<details class="explain fold"><summary class="basic">[^<]*<\/summary>/g, '').replace(/<\/details>/g, '');

describe('folding explanation in the simple view', () => {
  const body = '<div id="strict-filing-card" class="card"><h2>Strict filing</h2><div>Strict filing is off.</div></div><p>kept</p>';
  it('keeps every byte of the page, inside a closed disclosure', () => {
    const out = withAdvanced(page('tags', body), false);
    expect(out).toContain('<details class="explain fold">');
    expect(out).not.toContain('<details class="explain fold" open');
    expect(strip(out)).toBe(page('tags', body));
  });
  it('names the state the block states, never a fixed one', () => {
    expect(withAdvanced(page('tags', body), false)).toContain('<summary class="basic">Strict filing: off, apps read without tap</summary>');
    expect(withAdvanced(page('tags', body.replace('is off', 'is on')), false)).toContain('<summary class="basic">Strict filing: on</summary>');
  });
  it('sends the same page either way, and the page opens every closed line in the Advanced view', () => {
    expect(withAdvanced(page('tags', body), true).replace('<html lang="en" class="adv">', HTML_OPEN)).toBe(withAdvanced(page('tags', body), false));
    const src = appPage({ title: 'T', tab: 'me', body: '', nonce: 'n' });
    expect(src).toContain("var fs = document.querySelectorAll('details.fold'); for (var j = 0; j < fs.length; j++) fs[j].open = v;");
    expect(withAdvanced(page('tags', body), true)).toContain('<summary class="basic">');
  });
  it('a "<div>" written inside a script is not counted as a tag', () => {
    const out = foldPage(page('x', '<div id="a"><script>var s = "<div>";</script>text</div><p>after</p>'), [['#a', 'More']]);
    expect(out).toContain('text</div></details><p>after</p>');
  });
  it('never folds an alert or a result line', () => {
    for (const rules of Object.values(FOLDS)) for (const [from] of rules) expect(from).not.toMatch(/check-card|notice|toast|result|warn/);
  });
});

describe('an empty required field is answered in the page\'s words (the browser bubble)', () => {
  const src = appPage({ title: 'T', tab: 'me', body: '', nonce: 'n' });
  const line = src.split('\n').find(l => l.startsWith("document.addEventListener('invalid'")) ?? '';
  const run = (valueMissing: boolean, first = true) => {
    const said: string[] = []; let handler: (e: unknown) => void = () => {}; let stopped = false; let focused = false;
    new Function('document', 'toast', line)({ addEventListener: (_: string, h: typeof handler) => { handler = h; } }, (m: string) => said.push(m));
    const field = { validity: { valueMissing }, validationMessage: 'Too short.', focus: () => { focused = true; }, form: { querySelector: () => (first ? field : {}) } };
    handler({ target: field, preventDefault: () => { stopped = true; } });
    return { said, stopped, focused };
  };
  it('stops the bubble, says it once and goes to the field', () => {
    expect(run(true)).toEqual({ said: ['Fill this in first.'], stopped: true, focused: true });
    expect(run(false).said).toEqual(['Too short.']);
    expect(run(true, false)).toEqual({ said: [], stopped: true, focused: false });
  });
});

describe('what a closed line holds stays reachable', () => {
  const src = appPage({ title: 'T', tab: 'me', body: '', nonce: 'n' });
  it('a link or a menu item that names a place inside a closed line opens it', () => {
    expect(src).toContain("d = d.closest('details.fold'); if (!d) break; d.open = true;");
    expect(src).toContain("addEventListener('hashchange', showHash)");
  });
  it('no closed line is drawn over a block that is not shown', () => {
    expect(src).toContain('details.fold:has(> summary + [hidden])');
  });
});

describe('a caution about what an app can see is read without opening anything', () => {
  const closed = (tab: string, body: string) => /<summary class="basic">([^<]*)<\/summary>/.exec(withAdvanced(page(tab, body), false))?.[1];
  it('the closed line itself says the limit of the chest, phone access, the demo board and the network address', () => {
    expect(closed('chest', '<div id="promise">x</div>')).toBe('Limit: chest words an app types are read');
    expect(closed('phone', '<ul class="phone-how"><li>x</li></ul>')).toBe('Approved apps read and write over the internet');
    expect(closed('market', '<p class="hint">Merchants see the category</p>')).toBe('In this demo you are not anonymous');
    expect(closed('wishlist', '<p class="lead basic">x</p>')).toBe('The board sees your network address');
  });
  it('the notes page says apps read Personal notes, and a note\'s own page does not borrow that line', () => {
    expect(closed('me', '<p class="lead basic">Personal notes can be read by apps you connect.</p>')).toBe('Apps read Personal');
    expect(closed('me', '<p class="lead basic">Press a sentence.</p>')).toBe('About');
  });
  it('notes that are not encrypted are said to be plain files', () => {
    expect(closed('vault', '<div id="device-check">Your notes are plain files.</div>')).toBe('Protection: notes are plain files');
    expect(closed('vault', '<div id="device-check">All on.</div>')).toBe('Protection on this Mac');
  });
});
