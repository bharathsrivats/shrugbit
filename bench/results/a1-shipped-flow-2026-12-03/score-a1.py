"""Gate A1 in the shipped flow (PREREG.md): apps holding k of the ten tags, ask on demand, the helper's one-tap cards accepted or no taps.
Reads only stored files; no model runs here.

  python3 score-a1.py <folder>:<set> [<folder>:<set> ...]

Each folder holds probe-<set>.json and waiting-<set>.json (bench-tags-run.ts --probe, make-waiting.py), sweep-<set>.log, and the
helper's answers raw/<set>-qwen3-14b-verify+strict+title.json and raw2/<set>-qwen3-14b-second.json (tune.py, tune2.py).
"""
import json, os, re, sys, itertools, collections

Z = 1.96
def wilson(k, n):
    if n <= 0: return (0.0, 0.0)
    p = k / n; d = 1 + Z * Z / n; c = p + Z * Z / (2 * n); w = Z * ((p * (1 - p) + Z * Z / (4 * n)) / n) ** .5
    return (100 * (c - w) / d, 100 * (c + w) / d)
norm = lambda s: ' '.join(str(s or '').split()).lower()

def offers(folder, s, rows, users, locked):
    """The helper's offer per sentence (index into rows), as score2.py reads it: the first guess kept, else the second guess kept; never a locked tag."""
    held = [i for i, r in enumerate(rows) if r['held']]
    def verdicts(path):
        run = json.load(open(path)); out = {}
        for k, i in enumerate(held):
            r = rows[i]; a = run['answers'][k] if k < len(run['answers']) else {}
            assert not a or a.get('id') == r['id'], (path, k)
            if not a or a.get('skipped') or a.get('error'): out[i] = None; continue
            tag = a.get('tag') or (r['top'][0] if r['top'][0] in users else None)
            ev = norm(a.get('evidence'))
            out[i] = tag if a.get('fits') is True and len(ev) >= 3 and ev in norm(r['text']) else None
        return out
    f = verdicts(os.path.join(folder, 'raw', f'{s}-qwen3-14b-verify+strict+title.json'))
    g = verdicts(os.path.join(folder, 'raw2', f'{s}-qwen3-14b-second.json'))
    out = {}
    for i in held:
        t = f[i] or g[i]
        if t and t in users and t not in locked: out[i] = t
    return out

def one_set(folder, s):
    P = json.load(open(os.path.join(folder, f'probe-{s}.json')))
    W = json.load(open(os.path.join(folder, f'waiting-{s}.json')))
    log = open(os.path.join(folder, f'sweep-{s}.log')).read()
    cls = P['classes']; users = list(P['userTags']); U = set(users)
    locked = sorted({k for k, a in re.findall(r'\b([a-z0-9]+)=([a-z]+)/', log) if a in ('health', 'money', 'identity', 'beliefs')} & U)
    rows = W['rows']; assert len(rows) == len(P['rows'])
    sent = []
    for r, p in zip(rows, P['rows']):
        assert r['id'] == p['id'] and r['text'] == p['text']
        o = sorted(range(len(p['s'])), key=lambda k: -p['s'][k]); top2 = [cls[k] for k in o[:2]]
        assert top2 == r['top'][:2]
        tags = p['shipped']['tags']
        sent.append({'truth': set(p['truth']), 'to': set(p['shipped']['to']), 'area': bool(p['areaHeld']), 'empty': tags is not None and len(tags) == 0,
                     'top2': set(top2), 'held_all': bool(p['shipped']['held'])})
    # Self-check: with every tag held, the waiting rule below must give exactly the stored verdict of the sweep.
    bad = sum(1 for x in sent if (x['area'] or (x['empty'] and bool(x['top2'] & U))) != x['held_all'])
    assert bad == 0, f'{s}: recomputed waiting differs from the sweep on {bad} sentences'
    # A set whose helper run did not finish has no cards arm; its no-tap arm needs only the sweep.
    done = os.path.exists(os.path.join(folder, 'raw2', f'{s}-qwen3-14b-second.json'))
    off = offers(folder, s, rows, U, set(locked)) if done else None
    return {'set': s, 'users': users, 'locked': locked, 'sent': sent, 'off': off, 'n': len(sent)}

def count(D, S, taps):
    S = set(S); c = collections.Counter(); per_tag = collections.Counter()
    for i, x in enumerate(D['sent']):
        T = x['truth']
        held = x['area'] or (x['empty'] and bool(x['top2'] & S))
        dl = x['to'] & S
        if taps and held and D['off'] and i in D['off']:
            g = D['off'][i]; held = False; per_tag[g] += 1
            if g in S: dl = dl | {g}
        wrong = any(not (len(T) == 1 and t in T) for t in dl)
        if (T & S) or dl: c['scope'] += 1
        if wrong: c['wrong'] += 1
        if T: c['tagged'] += 1
        if T and wrong: c['tagged_wrong'] += 1
        if len(T) == 1 and T <= S:
            c['one'] += 1
            if next(iter(T)) in dl: c['one_right'] += 1
        if held: c['q'] += 1
        c['all'] += 1
    c['taps'] = sum(-(-v // 8) for v in per_tag.values())
    return c

KEYS = ['wrong', 'scope', 'tagged_wrong', 'tagged', 'one_right', 'one', 'q', 'all', 'taps']
def means(D, k, taps):
    cs = [count(D, S, taps) for S in itertools.combinations(D['users'], k)]
    m = {key: sum(c[key] for c in cs) / len(cs) for key in KEYS}
    rate = lambda c, a, b: 100 * c[a] / c[b] if c[b] else 0.0
    m['spread'] = {name: (min(rate(c, a, b) for c in cs), max(rate(c, a, b) for c in cs)) for name, a, b in (('wrong', 'wrong', 'scope'), ('hands', 'one_right', 'one'), ('q', 'q', 'all'))}
    m['choices'] = len(cs)
    return m

def line(label, m, arm):
    w = 100 * m['wrong'] / m['scope'] if m['scope'] else 0; wl, wh = wilson(m['wrong'], m['scope'])
    lt = 100 * m['tagged_wrong'] / m['tagged']; ll, lh = wilson(m['tagged_wrong'], m['tagged'])
    h = 100 * m['one_right'] / m['one'] if m['one'] else 0; hl, hh = wilson(m['one_right'], m['one'])
    q = 100 * m['q'] / m['all']; ql, qh = wilson(m['q'], m['all'])
    mw = 'met' if wh <= 2 else 'NOT MET'; mh = ('met' if h >= 40 else 'NOT MET') if arm == 'none' else 'n/a (a card is a tap)'; mq = 'met' if q <= 25 else 'NOT MET'
    sp = m.get('spread')
    sps = f" | {sp['wrong'][0]:.1f} to {sp['wrong'][1]:.1f} / {sp['hands'][0]:.1f} to {sp['hands'][1]:.1f} / {sp['q'][0]:.1f} to {sp['q'][1]:.1f}" if sp else ' | pooled'
    return (f"| {label} | {m['wrong']:.1f} of {m['scope']:.1f} = {w:.2f}% ({wl:.2f} to {wh:.2f}%) {mw} | {m['tagged_wrong']:.1f} of {m['tagged']:.0f} = {lt:.2f}% ({ll:.2f} to {lh:.2f}%)"
            f" | {m['one_right']:.1f} of {m['one']:.1f} = {h:.1f}% ({hl:.1f} to {hh:.1f}%) {mh} | {m['q']:.1f} of {m['all']:.0f} = {q:.1f}% ({ql:.1f} to {qh:.1f}%) {mq} | {m['taps']:.1f}{sps} |")

def main():
    sets = [one_set(*a.rsplit(':', 1)) for a in sys.argv[1:]]
    for D in sets:
        print(f"set {D['set']}: {D['n']} sentences; tags {', '.join(D['users'])}; locked (never offered by the helper): {', '.join(D['locked']) or 'none'}; "
              f"waiting with all ten tags held {sum(x['held_all'] for x in D['sent'])}; helper offers on them {len(D['off']) if D['off'] is not None else 'NOT RUN (helper run unfinished)'}")
    print()
    print('| Arm, k, set | Wrong deliveries, decides (95% Wilson) | Gate literal: tagged wrong of all tagged | Hands-off: one-tag sentences reaching their app | Questions waited of all sentences | Taps (cards + 0) | Spread over choices: wrong / hands / questions % |')
    print('|---|---|---|---|---|---|---|')
    for arm in ('none', 'cards'):
        for k in (1, 2, 3):
            ms = []; ran = [D for D in sets if arm == 'none' or D['off'] is not None]
            for D in ran:
                m = means(D, k, arm == 'cards'); ms.append(m)
                print(line(f"{'no taps' if arm == 'none' else 'cards accepted'}, k={k}, {D['set']} ({m['choices']} choices)", m, arm))
            if len(ran) > 1:
                pooled = {key: sum(m[key] for m in ms) for key in KEYS}
                print(line(f"**{'no taps' if arm == 'none' else 'cards accepted'}, k={k}, pooled {'+'.join(D['set'] for D in ran)}**", pooled, arm))
main()
