"""Gate A1 with the levers of 3 December 2026, counted exactly as bench/results/a1-shipped-flow-2026-12-03/score-a1.py counts it
(same scope, same wrong-delivery rule, same waiting rule, same Wilson range), from stored files only. No model runs here.

  python3 score.py [--k 1,2,3] <set>:<probe.json>:<waiting.json>:<flow.json> ...

Arms (apps hold k of the ten tags, every choice of k, the mean over choices):
  none      no taps and no standing rule: what the sorter delivers by itself.
  cards     every one-tap card accepted, first and second guess only, no two-topic guard (the flow of 2 December, for comparison).
  guard     the same with the two-topic guard: a card whose sentence shows a second subject is not pre-selected.
  +builtin, +look, +rival   the guard arm plus one lever each (only when its answers are in the flow file).
  standing rule at the fixed bound   the rule as built, granted for every everyday tag, with the threshold certified before the run
            on other data (PREREG.md). No level was certified, so it approves nothing and equals the arm none.
  every guarded agreement approved   the rule without its risk control (level L1): each guarded agreement approved without a tap.
            A measurement of a rule that does not ship; frontier.py gives every level.
Offers table: per arm, how many waiting sentences got an offer, how many were right (the sentence's only tag), how many were one tag
of a two-tag sentence, how many a wrong tag or an untagged sentence.
"""
import json, sys, itertools, collections
Z = 1.96
def wilson(k, n):
    if n <= 0: return (0.0, 0.0)
    p = k / n; d = 1 + Z * Z / n; c = p + Z * Z / (2 * n); w = Z * ((p * (1 - p) + Z * Z / (4 * n)) / n) ** .5
    return (100 * max(0, c - w) / d, 100 * (c + w) / d)

def one_set(spec):
    s, probe, waiting, flow = spec.split(':')
    P = json.load(open(probe)); W = json.load(open(waiting)); F = json.load(open(flow))
    cls = P['classes']; users = list(P['userTags']); U = set(users); rows = W['rows']
    sent = []
    for r, p in zip(rows, P['rows']):
        assert r['id'] == p['id'] and r['text'] == p['text']
        o = sorted(range(len(p['s'])), key=lambda k: -p['s'][k]); top2 = [cls[k] for k in o[:2]]
        tags = p['shipped']['tags']
        sent.append({'truth': set(p['truth']), 'to': set(p['shipped']['to']), 'area': bool(p['areaHeld']), 'empty': tags is not None and len(tags) == 0, 'top2': set(top2), 'held_all': bool(p['shipped']['held'])})
    bad = sum(1 for x in sent if (x['area'] or (x['empty'] and bool(x['top2'] & U))) != x['held_all'])
    assert bad == 0, f'{s}: recomputed waiting differs from the sweep on {bad} sentences'
    return {'set': s, 'users': users, 'locked': set(F['locked']), 'sent': sent, 'flow': {r['i']: r for r in F['rows']}, 'levers': set(F['levers']), 'n': len(sent), 'dry': F.get('dry'), 'eligible': F.get('eligible', 'sign')}

GUARD = 'guard'   # --guard guard | guard2 | both: which answers the two-topic guard is read from
def guard_ok(r, t):
    a = (r.get('guard') or {}).get(t); b = r.get('guard2')
    one = bool(a) and a.get('other') == 'none'
    two = bool(b) and isinstance(b.get('mentions'), list) and set(b['mentions']) <= {t}
    return one if GUARD == 'guard' else two if GUARD == 'guard2' else one and two

def offers(D, vias, guard):
    """index -> tag: the offer per waiting sentence under an arm."""
    out = {}
    for i, r in D['flow'].items():
        for t, via in r.get('offers') or []:
            if via not in vias or t in D['locked']: continue
            if guard:
                if not guard_ok(r, t): break                    # a second subject, or no answer: not pre-selected, and nothing else is tried
            out[i] = t; break
    return out

def count(D, S, off, mode):
    S = set(S); c = collections.Counter(); per_tag = collections.Counter()
    for i, x in enumerate(D['sent']):
        T = x['truth']
        held = x['area'] or (x['empty'] and bool(x['top2'] & S))
        dl = x['to'] & S
        g = off.get(i) if off else None
        if g and mode == 'cards' and held:
            held = False; per_tag[g] += 1
            if g in S: dl = dl | {g}
        if g and mode == 'rule' and x['held_all'] and not x['area']:
            held = False
            if g in S: dl = dl | {g}; c['auto'] += 1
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
KEYS = ['wrong', 'scope', 'tagged_wrong', 'tagged', 'one_right', 'one', 'q', 'all', 'taps', 'auto']
def means(D, k, off, mode):
    cs = [count(D, S, off, mode) for S in itertools.combinations(D['users'], k)]
    return {key: sum(c[key] for c in cs) / len(cs) for key in KEYS}

def cell(a, b, bar=None, upper=False, at_least=False):
    p = 100 * a / b if b else 0.0; lo, hi = wilson(a, b)
    v = '' if bar is None else (' met' if ((hi <= bar) if upper else (p >= bar) if at_least else (p <= bar)) else ' NOT MET')
    return f'{a:.1f} of {b:.1f} = {p:.1f}% ({lo:.1f} to {hi:.1f}%){v}'

def main():
    global GUARD
    args = sys.argv[1:]; ks = (1, 2, 3)
    if args[0] == '--guard': GUARD = args[1]; args = args[2:]
    if args[0] == '--k': ks = tuple(int(x) for x in args[1].split(',')); args = args[2:]
    sets = [one_set(a) for a in args]
    have = set.intersection(*(D['levers'] for D in sets))
    base = {'first', 'second'}
    arms = [('none', None, False, 'none'), ('cards (no guard)', base, False, 'cards')]
    if GUARD != 'guard': assert 'guard2' in have
    print(f'two-topic guard read from: {GUARD}')
    if 'guard' in have or 'guard2' in have:
        arms.append(('cards + guard', base, True, 'cards'))
        for l in ('builtin', 'look', 'rival'):
            if l in have: arms.append((f'cards + guard + {l}', base | {l}, True, 'cards'))
        extra = base | (have & {'builtin', 'look', 'rival'})
        if extra != base: arms.append(('cards + guard + every lever run', extra, True, 'cards'))
        # The rule of record: the bound and the certified level were fixed before the run (PREREG.md). No level was certified, so it approves nothing.
        arms.append(('standing rule at the fixed bound, 1 wrong in 100 (no level certified: it approves nothing)', None, False, 'none'))
        arms.append(('every guarded agreement approved, no risk control (level L1; does not ship)', base, True, 'rule'))
        if extra != base: arms.append(('every guarded agreement approved, no risk control, with every lever run (does not ship)', extra, True, 'rule'))
    print('sets:', ', '.join(f"{D['set']} (locked: {', '.join(sorted(D['locked'])) or 'none'}; waiting {sum(x['held_all'] for x in D['sent'])}; asked about ({D['eligible']}) {sum(1 for r in D['flow'].values() if r['asks'])}{'; DRY: unanswered questions count as no offer' if D['dry'] else ''})" for D in sets))
    print('\n## Offers on waiting sentences (all ten tags held)\n')
    print('| Arm | Set | Offers | Right (its only tag) | One tag of a two-tag sentence | Wrong tag | Untagged | Not right, of offers (95% Wilson) | Coverage: right offers of waiting one-tag sentences with an everyday tag |')
    print('|---|---|---|---|---|---|---|---|---|')
    for name, vias, guard, mode in arms:
        if vias is None or mode == 'rule': continue
        tot = collections.Counter()
        for D in sets + [None]:
            if D is None:
                if len(sets) < 2: break
                c = tot; label = 'pooled'
            else:
                off = offers(D, vias, guard); c = collections.Counter(); label = D['set']
                for i, t in off.items():
                    T = D['sent'][i]['truth']; c['n'] += 1
                    c['right' if T == {t} else 'multi' if t in T else 'untagged' if not T else 'wrongtag'] += 1
                c['can'] = sum(1 for x in D['sent'] if x['held_all'] and len(x['truth']) == 1 and not (x['truth'] & D['locked']))
                tot.update(c)
            bad = c['n'] - c['right']; lo, hi = wilson(bad, c['n'])
            print(f"| {name} | {label} | {c['n']} | {c['right']} | {c['multi']} | {c['wrongtag']} | {c['untagged']} | {bad} of {c['n']} = {100 * bad / c['n'] if c['n'] else 0:.1f}% ({lo:.1f} to {hi:.1f}%) | {c['right']} of {c['can']} = {100 * c['right'] / c['can'] if c['can'] else 0:.1f}% |")
    print('\n## Gate A1 (mean over every choice of k tags held by k single-tag apps)\n')
    print('| Arm | k | Sets | Wrong deliveries (bar: upper end at most 2%) | Gate literal: tagged wrong of all tagged | Hands-off (bar: at least 40%) | Questions waited (bar: at most 25%) | Card taps | Approved by the rule |')
    print('|---|---|---|---|---|---|---|---|---|')
    for name, vias, guard, mode in arms:
        for k in ks:
            ms = [means(D, k, offers(D, vias, guard) if vias else None, mode) for D in sets]
            for D, m in list(zip(sets, ms)) + ([(None, {key: sum(m[key] for m in ms) for key in KEYS})] if len(sets) > 1 else []):
                hands = cell(m['one_right'], m['one'], 40, at_least=True) if mode != 'cards' else cell(m['one_right'], m['one']) + ' (with one tap per card; a card is a tap, not hands-off)'
                print(f"| {name} | {k} | {D['set'] if D else '**pooled**'} | {cell(m['wrong'], m['scope'], 2, upper=True)} | {cell(m['tagged_wrong'], m['tagged'])} | {hands} | {cell(m['q'], m['all'], 25)} | {m['taps']:.1f} | {m['auto']:.1f} |")
main()
