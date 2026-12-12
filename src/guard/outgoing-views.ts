/**
 * Every text a call going out carries (wave-3 findings F2 and F3), in one place so every outgoing check reads the same set:
 * the Iron Chest, the number shapes, the secret rules and the areas of life. A reading tool sent "my diagnosis is hiv positive" to a new
 * host as https://host/my.diagnosis.is.hiv.positive, or as a host label (my-diagnosis-is-hiv-positive.host), and no check read the dots
 * and hyphens as spaces. So for every place a text names (webTargetsIn: any scheme, a bare host, an IP), the decoded path, its pieces
 * joined with spaces, the host's labels with dots and hyphens as spaces, and the decoded query, fragment and user name are read too.
 * Pure, no Node import: the Guard playground page uses the same code.
 */
import { webTargetsIn } from './destination-rules.js';

/** Percent-decoded up to three times; as written when it does not decode. */
function decoded(s: string): string {
  let d = s;
  for (let i = 0; i < 3 && d.includes('%'); i++) {
    let next: string;
    try { next = decodeURIComponent(d); } catch { break; }
    if (next === d) break;
    d = next;
  }
  return d;
}
/** Separators a path, a query or a host uses between words, read as spaces. */
/** Quoted-printable (F5, a value written =41=42 in a query, after its percent layer): soft line breaks dropped, =XX read as a byte. An added view, never in place of the plain one. */
const qp = (s: string) => (/=[0-9A-Fa-f]{2}/.test(s) ? s.replace(/=\r?\n/g, '').replace(/(?:=[0-9A-Fa-f]{2})+/g, m => { try { return decodeURIComponent(m.replace(/=/g, '%')); } catch { return m; } }) : s);
const spaced = (s: string) => s.replace(/[/\\._~+=&;,:|!*$'()@-]+/g, ' ').replace(/\s+/g, ' ').trim();
const hasWord = (s: string) => /[\p{L}\p{N}]/u.test(s);

/** The texts one written address carries besides itself: its path, host labels, query, fragment and user name, decoded and spaced. */
const viewMemo = new Map<string, string[]>();
export function addressViews(text: string): string[] {
  const out = new Set<string>();
  const done = new Set<string>();
  for (const { url } of webTargetsIn(text)) {
    if (!url || done.has(url.href)) continue;
    done.add(url.href);
    const known = viewMemo.get(url.href);
    if (known) { for (const v of known) if (v !== text) out.add(v); continue; }
    const mine: string[] = [];
    const host = (() => { try { return decodeURIComponent(url.hostname); } catch { return url.hostname; } })();
    const path = decoded(url.pathname);
    const query = decoded(url.search.replace(/^\?/, '').replace(/\+/g, ' '));
    const frag = decoded(url.hash.replace(/^#/, ''));
    const user = decoded(`${url.username} ${url.password}`).trim();
    for (const v of [path, spaced(path), spaced(host), query, spaced(query), qp(path), qp(frag), ...[...url.searchParams.values()].map(qp), frag, spaced(frag), user, spaced(user), [spaced(host), spaced(path), spaced(query), spaced(frag)].filter(Boolean).join(' ')]) {
      if (v && hasWord(v)) mine.push(v);
    }
    if (viewMemo.size > 20_000) viewMemo.clear();
    viewMemo.set(url.href, mine);
    for (const v of mine) if (v !== text) out.add(v);
  }
  return [...out];
}

/** The views of every address in a list of texts (the call's strings), each once. */
export function addressViewsOf(texts: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const t of new Set(texts)) if (t) for (const v of addressViews(t)) out.add(v);
  return [...out];
}
