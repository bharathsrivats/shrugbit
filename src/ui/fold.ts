/**
 * Words per screen, simple view (B7, targets of the screen review): explanation and secondary blocks are
 * drawn inside a closed "More" disclosure. Nothing is removed or reworded: the same markup is sent, one click away, and the
 * Advanced view is drawn as before. A block that takes a result, a message or a required field is never listed here.
 *
 * A rule is [from, label, to?]: `from` and `to` name an element as "#id" or "tag.class.class"; with `to`, the run of siblings
 * from one through the other goes into one disclosure. A `from` that starts with "*" folds every element it names; one that ends in "@2"
 * folds the second.
 */
/** A label that says a state is worked out from the block it hides, so the closed line can never name the wrong one. */
export type FoldRule = [string, string | ((block: string) => string), string?, string?];
// A fourth item says where the state goes: 'line' puts what the label function returns in a visible line above the closed "More";
// any other word is the id of a visible line the page's own script fills (what apps can see is never only inside a closed line).

// The state in which apps read without a tap says so on the closed line.
const onOff = (name: string, risky: 'on' | 'off') => (block: string) => {
  const state = new RegExp(`${name} is on\\b`).test(block) ? 'on' : new RegExp(`${name} is off\\b`).test(block) ? 'off' : null;
  return state ? `${name}: ${state}${state === risky ? ', apps read without tap' : ''}` : name;
};

/** Closed lines for a list of cards are named by each card's own title, so they can be told apart. */
const title = (block: string) => /<(h2|h3|b)>([^<]+)<\/\1>/.exec(block)?.[2] ?? 'More';

/** One word that says what a hint is about, so a page never shows a row of identical "More" lines. */
const TOPICS: Array<[RegExp, string]> = [[/Merchants only ever see/, 'Privacy'], [/Verify wallet/, 'Wallet'], [/signed, sealed statement/, 'Credentials'], [/Merchants see the category/, 'In this demo you are not anonymous'],
  [/Ready-made values/, 'Packs'], [/Try one/, 'Examples'], [/what sellers would learn/, 'Preview'], [/sellers never learn which/, 'Matching'], [/Each code works once/, 'Codes'], [/tamper-evident log/, 'Log']];
const topic = (block: string) => TOPICS.find(([re]) => re.test(block))?.[1] ?? 'More';

/** A closed card about what one app could read of this note says the app and the answer. */
const couldRead = (block: string) => { const m = /<h3[^>]*>([^<]*?)\s*<span class="muted"[^>]*>([^<]*)<\/span>/.exec(block); return m ? `${m[1]} ${m[2]}.` : 'Who could read'; };

/** The closed access log names the apps in it, so who has asked is read without opening it. */
const logged = (block: string) => {
  const apps = [...new Set([...block.matchAll(/<tr[^>]*>\s*<td class="muted">[\s\S]*?<\/td>\s*<td>([^<]*)<\/td>/g)].map(m => m[1].trim()).filter(n => n && n.toLowerCase() !== 'you'))];
  return apps.length ? `Access log: ${apps.slice(0, 2).join(', ')}${apps.length > 2 ? ` +${apps.length - 2}` : ''}` : 'Access log: none yet';
};

/* A caution about what an app can see, or about what protects the notes, is read without opening anything: the closed line says it
 * in short, and the full words are inside. */

export const FOLDS: Record<string, FoldRule[]> = {
  start: [['div.today-text', 'Today'], ['p.lead', 'More'], ['p.hero-sub', 'More'], ['#sorter-card', 'Setup'], ['*p.intro', 'More']],
  me: [['p.lead.basic', block => (/apps you connect/.test(block) ? 'Apps read Personal' : 'About')], ['div.legend', 'Legend'], ['p.hint.seen-none', () => 'Read by: no app', undefined, 'line'], ['*div.card.could-read', couldRead, undefined, 'line']],
  guard: [['p.lead.basic', 'About'], ['#chart', 'History'], ['p.hint.basic', 'Caution']],
  chest: [['#promise', 'Limit: chest words an app types are read'], ['#enc-form', 'Turn on encryption']],
  verify: [['p.preview-note', 'Preview: simulated, unreviewed'], ['p.lead.basic', 'About'], ['p.hint@2', 'First time this site asks'], ['table', 'Your wallet']],
  wishlist: [['p.preview-note', 'Preview: simulated, unreviewed'], ['p.lead.basic', 'The board sees your network address'], ['p.muted', topic], ['*p.hint', topic], ['#rewards-card', 'Rewards']],
  ask: [['p.lead', 'About'], ['#ai-card', block => (/not running/.test(block) ? 'Find by meaning: not running' : 'Find by meaning')]],
  share: [['p.lead.basic', 'About'], ['p.ask-intro', 'How asking works'], ['div.chips.quick-apps', 'Known apps'], ['#area-card', 'What apps cannot read'], ['#access-card', logged, undefined, 'line']],
  vault: [['#device-check', block => (/Your notes are plain files/.test(block) ? 'Protection: notes are plain files' : 'Protection on this Mac')], ['#enc-card', 'Turn on encryption'], ['#elsewhere-card', 'Elsewhere']],
  tags: [['p.lead.basic', 'About'], ['p.hint.basic', 'An everyday tag lets apps read'], ['#strict-filing-card', onOff('Strict filing', 'off')], ['#automatic-filing-card', onOff('Automatic filing', 'on')]],
  check: [['#share-card', 'Share']],
  phone: [['#start-form', 'Turn on'], ['*ul.phone-how', 'Approved apps read and write over the internet']],
  demo: [['p.lead.basic', 'About'], ['p.hint', 'More']],
  market: [['p.preview-note', 'Preview: simulated, unreviewed'], ['*div.offer', title], ['*p.hint', topic]],
  profile: [['p.lead.basic', 'About'], ['#close-card', 'What must never reach an app', undefined, 'close-line'], ['#suggestions', 'Essentials'], ['#app-notes', 'Notes per app']],
};

interface Span { start: number; end: number }

/** Script and style bodies blanked out, same length, so a "<div>" inside a string is never counted as a tag. */
const mask = (html: string) => html.replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2>)/g, (_m, a: string, _t, body: string, z: string) => a + ' '.repeat(body.length) + z);

function find(masked: string, selector: string, from: number): Span | null {
  const id = selector.startsWith('#') ? selector.slice(1) : null;
  const [tag, ...classes] = id ? ['[a-z][a-z0-9]*'] : selector.split('.');
  const re = new RegExp(`<(${tag})\\b[^>]*>`, 'g');
  re.lastIndex = from;
  for (let m = re.exec(masked); m; m = re.exec(masked)) {
    const open = m[0];
    if (id) { if (!open.includes(` id="${id}"`)) continue; } else {
      const have = (/ class="([^"]*)"/.exec(open)?.[1] ?? '').split(/\s+/);
      if (!classes.every(c => have.includes(c))) continue;
    }
    const name = m[1];
    const both = new RegExp(`<(/?)${name}\\b[^>]*>`, 'g');
    both.lastIndex = m.index;
    let depth = 0;
    for (let t = both.exec(masked); t; t = both.exec(masked)) {
      depth += t[1] ? -1 : 1;
      if (depth === 0) return { start: m.index, end: t.index + t[0].length };
    }
    return null;
  }
  return null;
}

/** The page with its tab's rules applied. A rule whose element is not on the page does nothing. */
export function foldPage(html: string, rules: FoldRule[]): string {
  let out = html;
  for (const [first, label, last, state] of rules) {
    const every = first.startsWith('*');
    const [selector, nth] = (every ? first.slice(1) : first).split('@');
    let at = out.indexOf('<main');
    if (at < 0) return out;
    for (let skip = Number(nth ?? 1) - 1; skip > 0; skip--) at = find(mask(out), selector, at)?.end ?? out.length;
    for (;;) {
      const masked = mask(out);
      const a = find(masked, selector, at);
      if (!a) break;
      const b = last ? find(masked, last, a.start) : a;
      const end = (b ?? a).end;
      const said = typeof label === 'function' ? label(out.slice(a.start, end)) : label;
      const line = state === 'line' ? `<p class="basic fold-line">${said}</p>` : state ? `<p class="basic fold-line" id="${state}" hidden></p>` : '';
      const head = `${line}<details class="explain fold"><summary class="basic">${state === 'line' ? 'More' : said}</summary>`;
      out = `${out.slice(0, a.start)}${head}${out.slice(a.start, end)}</details>${out.slice(end)}`;
      if (!every) break;
      at = end + head.length + '</details>'.length;
    }
  }
  return out;
}
