import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Display copy only: it never appears in what Shrugbit sends to
// an app (connector and MCP output, refusals), in the command line or self-check output, in the licence or the security pages.
// The emoji form is not the mark and appears nowhere. SHRUG_ROOT points the check at another tree (an older commit unpacked).
const ROOT = process.env.SHRUG_ROOT || path.resolve(__dirname, '..');
const read = (rel: string) => { const p = path.join(ROOT, rel); return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : ''; };
const SHRUG = '¯\\_(ツ)_/¯';                  // as shown: ¯\_(ツ)_/¯
const SHRUG_MD = '¯\\\\\\_(ツ)\\_/¯';         // escaped for Markdown, renders as the line above
const SHRUG_JS = '¯\\\\_(ツ)_/¯';             // inside a JavaScript or TypeScript string literal
const EMOJI = '\u{1F937}';
const TAGLINE = 'AI apps ask. Shrugbit answers or shrugs.';

function walk(dir: string, re: RegExp, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['node_modules', '.git'].includes(e.name)) walk(p, re, out); }
    else if (re.test(e.name)) out.push(p);
  }
  return out;
}

/** The places the shrug must stand; each entry names what is missing, so an older tree lists every gap. */
export function missingShrugs(): string[] {
  const miss: string[] = [];
  for (const f of ['publish/clean/README.md', 'publish/clean/docs/START-HERE.md', 'publish/clean/docs/ONE-PAGER.md']) {
    const line = read(f).split('\n').find(l => l.includes(TAGLINE)) ?? '';
    if (line !== `**${TAGLINE} ${SHRUG_MD}**`) miss.push(`${f}: tagline lead line is ${JSON.stringify(line)}`);
  }
  if (!read('publish/clean/docs/WHITEPAPER.md').includes(`**Everything else gets the shrug. ${SHRUG_MD}**`)) miss.push('WHITEPAPER: "gets the shrug" line');
  const layout = read('src/ui/layout.ts');
  if (!layout.includes(`export const SHRUG_HTML = '<span class="shrug" role="img" aria-label="shrug">${SHRUG_JS}</span>';`)) miss.push('src/ui/layout.ts: SHRUG_HTML');
  if (!/\.shrug \{ white-space: nowrap; font-family: system-ui, "Hiragino Sans", sans-serif;/.test(layout)) miss.push('src/ui/layout.ts: .shrug style');
  if (!read('src/ui/note.ts').includes('`would get nothing from this note ${SHRUG_HTML}`')) miss.push('src/ui/note.ts: an app that would get nothing');
  for (const f of ['site/play/src/ui.ts', 'src/guard-playground/ui.ts']) {
    if (!read(f).includes(`const s = el('span', 'shrug', '${SHRUG_JS}');`)) miss.push(`${f}: shrug()`);
  }
  if (!/if \(!got\.length\) foot\.append\(' ', shrug\(\)\)/.test(read('site/play/src/ui.ts'))) miss.push('play: the line under the box when the app receives nothing');
  if (/receives nothing at all\.[^\n]*shrug\(\)/.test(read('site/play/src/ui.ts'))) miss.push('play: the shrug must not sit inside the box of what the app receives');
  if (!/x\.why === 'whole'\)\)\) summary\.append\(' ', shrug\(\)\)/.test(read('src/guard-playground/ui.ts'))) miss.push('guard playground: refused or withheld whole');
  for (const f of ['site/play/index.html', 'site/guard/index.html']) {
    const t = read(f);
    // The bundler writes non-ASCII characters as escapes inside the script.
    if (!t.includes('"\\xAF\\\\_(\\u30C4)_/\\xAF"') || !t.includes('.shrug')) miss.push(`${f}: built page lacks the shrug`);
  }
  return miss;
}

/** Text that reaches apps, the command line, the licence or the security pages, and every file that carries the emoji. */
export function forbiddenShrugs(): string[] {
  const hits: string[] = [];
  const noShrug = [
    ...walk(path.join(ROOT, 'src/connect'), /\.ts$/),
    ...walk(path.join(ROOT, 'src/sentinel'), /\.ts$/),
    ...walk(path.join(ROOT, 'src/guard'), /\.ts$/),
    'src/selftest.ts', 'src/index.ts', 'src/doctor.ts', 'src/cli-args.ts', 'src/server.ts', 'src/standby/log.ts', 'src/review/refused.ts',
    'CLA.md', 'publish/clean/CLA.md', 'docs/NOTICE-SOURCES.md', 'docs/claims-figures.json', 'LICENSE', 'NOTICE', 'SECURITY.md', 'docs/SECURITY.md',
    'publish/clean/SECURITY.md', 'publish/clean/docs/SECURITY.md', 'publish/clean/docs/RESULTS.md', 'docs/RESULTS.md',
  ].map(f => (path.isAbsolute(f) ? f : path.join(ROOT, f))).filter(f => fs.existsSync(f));
  for (const f of noShrug) {
    const t = fs.readFileSync(f, 'utf8');
    if (t.includes('(ツ)') || /u\{?30c4|&#(12484|x30c4);|&#(129335|x1f937);|ud83e\\udd37/i.test(t) || t.includes(EMOJI)) hits.push(`shrug in ${path.relative(ROOT, f)}`);
  }
  const anywhere = [
    ...walk(path.join(ROOT, 'src'), /\.(ts|html|css)$/), ...walk(path.join(ROOT, 'site'), /\.(ts|html|css)$/),
    ...walk(path.join(ROOT, 'publish/clean'), /\.(md|html|txt)$/), path.join(ROOT, 'README.md'),
  ].filter(f => fs.existsSync(f));
  for (const f of anywhere) if (fs.readFileSync(f, 'utf8').includes(EMOJI)) hits.push(`emoji in ${path.relative(ROOT, f)}`);
  return hits;
}

describe('the text shrug in the brand', () => {
  it('stands at the tagline and at the chosen refusals the person is shown', () => {
    const miss = missingShrugs();
    expect(miss, miss.join('\n')).toEqual([]);
  });
  it('the Markdown form renders as the shrug with both arms', () => {
    // CommonMark: "\\" is one backslash and "\_" one underscore, so the escaped form shows exactly ¯\_(ツ)_/¯.
    const shown = SHRUG_MD.replace(/\\([\\_])/g, '$1');
    expect(shown).toBe(SHRUG);
    expect(SHRUG).toBe('¯\\_(ツ)_/¯');
  });
  it('never reaches what apps receive, the command line, the licence or the security pages, and the emoji is nowhere', () => {
    const hits = forbiddenShrugs();
    expect(hits, hits.join('\n')).toEqual([]);
  });
});
