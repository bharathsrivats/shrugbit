// S-5 (2026-11-28, cov/settings.md): the Profile page's "what this closes" preview put the names of connected apps into innerHTML through
// effectWords, unescaped. An app's name is set when the connection is made and can hold markup. Now the words are escaped like every other
// line in that preview. The page's own script is taken from the rendered page and its two functions are run on a name that is markup.
import { describe, it, expect } from 'vitest';
import { renderProfile } from '../src/ui/profile.js';

const page = renderProfile('n0nce');
const fnSrc = (re: RegExp) => { const m = re.exec(page); if (!m) throw new Error(`not found: ${re}`); return m[1]; };

describe('S-5: app names in the close preview are escaped', () => {
  it('a connection named as markup appears as its text, never as an element', () => {
    const effectWords = new Function(`return ${fnSrc(/const effectWords = (\(e\) => [^\n]+);\n/)}`)();
    const esc = new Function(`${fnSrc(/(function esc\(s\) \{[^\n]+\})/)}; return esc;`)();
    const expr = fnSrc(/'<p class="hint" id="close-effect">' \+ (.+?) \+ '<\/p>'/);
    const html = new Function('esc', 'effectWords', 'p', `return ${expr};`)(esc, effectWords, { effect: { lines: 2, apps: ['<img src=x onerror=alert(1)>', 'Notes & Co'] } }) as string;
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('Notes &amp; Co');
    expect(html).toContain('2 sentences');
  });
});
