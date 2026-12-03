"""The risk-controlled rule's frontier (3 December 2026): hands-off against wrong deliveries, level by level, with the ceiling. Stored
files only; no model runs here.

  python3 frontier.py [--fix LEVEL] <set>:<probe.json>:<waiting.json>:<flow.json> ...

A card is one helper agreement for an everyday tag. Under a per-tag grant the rule approves the cards at or above a confidence level.
The levels are nested, each only removes cards (every signal may only lower confidence):
  L1  the agreement passed the two-topic guard
  L2  and it is the sorter's FIRST guess (not the second guess asked after a "no")
  L3  and the sorter's runner-up scores under 0.25
  L4  and the sorter's runner-up scores under 0.15
  L5  and a neighbouring sentence of the same note has the same first guess (context agreement)
A card is WRONG when its tag is not the sentence's only true tag (a wrong tag, an untagged sentence, or one tag of a two-tag sentence).

Calibration (the product's rule, src/connect/helper-rule.ts ruleThreshold): a level is certified at a bound when the exact upper
limit (Clopper-Pearson) of its wrong rate on the labelled calibration cards is at or under the bound. The five levels are tested
together, so each is held to 99% confidence (Bonferroni, 95% over all). The loosest certified level is the rule's threshold for
that bound; none certified means the rule approves nothing at that bound. Without --fix the sets given are the calibration data (pooled). With --fix the level is applied as given
(chosen earlier on other data) and only measured.

Hands-off is counted as in score.py with all ten tags held by single-tag apps: one-tag sentences that reach their own app with no tap.
Ceilings: (1) the oracle that approves every card that is in fact right; (2) every one-tag sentence with an everyday tag that the area
sorter did not file in a locked area (no rule can deliver the others without the person's tap).
"""
import json, sys, math, collections
GUARD = 'guard'
LEVELS = ['L1', 'L2', 'L3', 'L4', 'L5']
LOCKED_AREAS = {'health', 'money', 'identity', 'beliefs'}

def cp_upper(k, n, conf=0.95):
    """Exact one-sided upper limit for a binomial rate (Clopper-Pearson), by bisection on the binomial tail."""
    if n == 0: return 1.0
    if k >= n: return 1.0
    def tail(p):  # P(X <= k | n, p)
        return sum(math.comb(n, i) * p ** i * (1 - p) ** (n - i) for i in range(k + 1))
    lo, hi = k / n, 1.0
    for _ in range(60):
        mid = (lo + hi) / 2
        if tail(mid) > 1 - conf: lo = mid
        else: hi = mid
    return hi

def load(spec):
    s, probe, waiting, flow = spec.split(':')
    P = json.load(open(probe)); W = json.load(open(waiting)); F = json.load(open(flow))
    cls = P['classes']; rows = W['rows']; locked = set(F['locked']); users = set(P['userTags'])
    bynote = collections.defaultdict(list)
    for i, r in enumerate(rows): bynote[r['note']].append(i)
    cards = []; agreed_right = 0
    for r in F['rows']:
        if not r.get('offers'): continue
        t, via = r['offers'][0]
        if via not in ('first', 'second') or t in locked: continue
        if set(P['rows'][r['i']]['truth']) == {t}: agreed_right += 1      # for the ceiling: right whether or not the guard let it through
        a = (r.get('guard') or {}).get(t); b = r.get('guard2')
        one = bool(a) and a.get('other') == 'none'; two = bool(b) and isinstance(b.get('mentions'), list) and set(b['mentions']) <= {t}
        if not (one if GUARD == 'guard' else two if GUARD == 'guard2' else one and two): continue
        i = r['i']; p = P['rows'][i]; sc = sorted(p['s'], reverse=True)
        ids = bynote[rows[i]['note']]; k = ids.index(i)
        near = [rows[j]['top'][0] for j in (ids[k - 1] if k > 0 else None, ids[k + 1] if k + 1 < len(ids) else None) if j is not None]
        lv = 1
        if via == 'first':
            lv = 2
            if sc[1] < 0.25:
                lv = 3
                if sc[1] < 0.15:
                    lv = 4
                    if t in near: lv = 5
        T = set(p['truth'])
        cards.append({'i': i, 'tag': t, 'level': lv, 'right': T == {t}, 'kind': 'right' if T == {t} else 'two-tag' if t in T else 'untagged' if not T else 'wrong tag'})
    one = [p for p in P['rows'] if len(p['truth']) == 1]
    base = sum(1 for p in one if p['truth'][0] in p['shipped']['to'])
    everyday = [p for p in one if p['truth'][0] not in locked]
    open_area = None
    if P['rows'] and 'silo' in P['rows'][0]:
        open_area = sum(1 for p in everyday if p['truth'][0] in p['shipped']['to'] or p['silo'] not in LOCKED_AREAS) + sum(1 for p in one if p['truth'][0] in locked and p['truth'][0] in p['shipped']['to'])
    return {'set': s, 'eligible': F.get('eligible'), 'agreed_right': agreed_right, 'cards': cards, 'one': len(one), 'base': base, 'everyday': len(everyday), 'open_area': open_area, 'users': users}

def main():
    global GUARD
    args = sys.argv[1:]; fix = None
    if args[0] == '--guard': GUARD = args[1]; args = args[2:]
    if args[0] == '--fix': fix = args[1]; args = args[2:]
    sets = [load(a) for a in args]
    cards = [c for D in sets for c in D['cards']]
    one = sum(D['one'] for D in sets); base = sum(D['base'] for D in sets)
    print(f'two-topic guard read from: {GUARD}')
    print(f"sets: {', '.join(D['set'] + ' (' + str(D['eligible']) + ')' for D in sets)}; one-tag sentences {one}; hands-off with no rule {base} of {one} = {100 * base / one:.1f}%; cards that passed the guard {len(cards)}")
    print('\n| Level | Cards approved | Wrong (two-tag / wrong tag / untagged) | Wrong rate | Exact 95% upper limit | Hands-off with the rule at this level |')
    print('|---|---|---|---|---|---|')
    stats = {}
    for n, L in enumerate(LEVELS, 1):
        cs = [c for c in cards if c['level'] >= n]; bad = [c for c in cs if not c['right']]
        k = collections.Counter(c['kind'] for c in bad); ub = cp_upper(len(bad), len(cs))
        stats[L] = (len(cs), len(bad), ub)
        h = base + len(cs) - len(bad)
        print(f"| {L} | {len(cs)} | {len(bad)} ({k['two-tag']} / {k['wrong tag']} / {k['untagged']}) | {100 * len(bad) / len(cs) if cs else 0:.1f}% | {100 * ub:.1f}% | {h} of {one} = {100 * h / one:.1f}% |")
    right = sum(D['agreed_right'] for D in sets)
    print(f"\nCeiling 1, the oracle that approves every agreement that is in fact right, whatever the guard said (no wrong delivery added): {base + right} of {one} = {100 * (base + right) / one:.1f}% hands-off.")
    if all(D['open_area'] is not None for D in sets):
        oa = sum(D['open_area'] for D in sets)
        print(f"Ceiling 2, every one-tag sentence delivered unless it carries a locked-area tag or the area sorter filed it in a locked area: {oa} of {one} = {100 * oa / one:.1f}% hands-off. No rule that keeps those two protections can pass it.")
    if fix:
        print(f"\nThe level fixed before this run: {fix}. Measured above; nothing is chosen here.")
        return
    print('\n| Bound the person chooses | Threshold certified on these cards | Cards approved | Hands-off |')
    print('|---|---|---|---|')
    for bound in (0.005, 0.01, 0.02, 0.05):
        chosen = None
        for L in reversed(LEVELS):
            n, bad, _ = stats[L]
            own = sum(1 for c in cards if c['level'] == int(L[1]))        # never a level with no labelled card of its own
            if own and cp_upper(bad, n, 1 - 0.05 / len(LEVELS)) <= bound: chosen = L
        if chosen: n, bad, ub = stats[chosen]; ub = cp_upper(bad, n, 1 - 0.05 / len(LEVELS)); print(f"| at most {100 * bound:g} wrong in 100 | {chosen} (upper limit {100 * ub:.1f}%) | {n} | {base + n - bad} of {one} = {100 * (base + n - bad) / one:.1f}% |")
        else: print(f"| at most {100 * bound:g} wrong in 100 | none: no level is certified on {len(cards)} labelled cards | 0 | {base} of {one} = {100 * base / one:.1f}% (the same as no rule) |")
    need = {b: next(n for n in range(1, 3000) if cp_upper(0, n, 1 - 0.05 / len(LEVELS)) <= b) for b in (0.005, 0.01, 0.02)}
    print(f"\nCards needed with none wrong to certify a level: {need[0.005]} for 0.5%, {need[0.01]} for 1%, {need[0.02]} for 2% (exact, 99% each, 95% over the five levels).")
main()
