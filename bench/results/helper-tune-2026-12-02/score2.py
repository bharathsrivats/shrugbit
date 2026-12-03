"""Scores the second round (tune2.py) beside the shipped question, with COVERAGE.

  HELPER_DATA=<folder> python3 score2.py <set> [--locked a,b,c] [--base8 file] [--base14 file]

Coverage: of the waiting sentences that truly carry one of the tags that can be offered, how many got a RIGHT suggestion.
Untagged: waiting sentences that carry no tag that can be offered; an offer there is wrong, counted separately.
Wrong rate: wrong offers over all offers, with its 95% Wilson range. Taps as in score.py (one per card of up to 8, one per wrong).
"""
import json, sys, os, glob, collections, argparse
ap = argparse.ArgumentParser(); ap.add_argument('set'); ap.add_argument('--locked', default=''); ap.add_argument('--base8'); ap.add_argument('--base14')
A = ap.parse_args(); SET = A.set
DATA = os.environ.get('HELPER_DATA', os.path.dirname(os.path.abspath(__file__)))
W = json.load(open(os.path.join(DATA, f'waiting-{SET}.json'))); users = set(W['userTags'])
locked = set(x for x in A.locked.split(',') if x)
ok = users - locked
rows = [r for r in W['rows'] if r['held']]
truth = [set(r['truth']) & ok for r in rows]
norm = lambda s: ' '.join(str(s or '').split()).lower()

def verdicts(path):
    """Position -> tag offered or None, for a verify-style run file (answers are in the order of the waiting rows; ids repeat inside a note)."""
    if not path: return [None] * len(rows)
    run = json.load(open(path)); out = []
    for k, r in enumerate(rows):
        a = run['answers'][k] if k < len(run['answers']) else {}
        assert not a or a.get('id') == r['id'], (path, k)
        if not a or a.get('skipped') or a.get('error'): out.append(None); continue
        tag = a.get('tag') or (r['top'][0] if r['top'][0] in users else None)
        ev = norm(a.get('evidence'))
        out.append(tag if a.get('fits') is True and len(ev) >= 3 and ev in norm(r['text']) else None)
    return out

def wil(k, n):
    if not n: return (0, 0)
    z = 1.96; p = k / n; d = 1 + z*z/n; c = p + z*z/(2*n); w = z*((p*(1-p) + z*z/(4*n))/n) ** .5
    return (100*(c-w)/d, 100*(c+w)/d)

def score(off):
    off = [t if t in ok else None for t in off]
    n = [k for k, t in enumerate(off) if t]; wrong = [k for k in n if off[k] not in truth[k]]
    tagged = [k for k in range(len(rows)) if truth[k]]
    cov = sum(1 for k in tagged if off[k] and off[k] in truth[k])
    untag = [k for k in range(len(rows)) if not truth[k]]
    cards = sum(-(-v // 8) for v in collections.Counter(off[k] for k in n).values())
    lo, hi = wil(len(wrong), len(n))
    return f"| {len(n)} | {len(n)-len(wrong)} | {len(wrong)} | {100*len(wrong)/len(n) if n else 0:.1f}% ({lo:.1f}% to {hi:.1f}%) | {cov} of {len(tagged)} ({100*cov/len(tagged):.1f}%) | {sum(1 for k in untag if off[k])} of {len(untag)} | {cards+len(wrong)} |"

ids = [r['id'] for r in rows]
first = [(r['top'][0] if r['top'][0] in users else None) for r in rows]
b8 = verdicts(A.base8) if A.base8 else None; b14 = verdicts(A.base14) if A.base14 else None
R = {}
R['today: the sorter\'s first guess alone'] = first
if b8: R['8B shipped question'] = b8
if b14: R['14B shipped question'] = b14
if b8 and b14:
    R['8B and 14B both (shipped)'] = [x if x and x == y else None for x, y in zip(R['8B shipped question'], R['14B shipped question'])]
    R['8B, then 14B where 8B said no (cascade)'] = [x or y for x, y in zip(R['8B shipped question'], R['14B shipped question'])]
for f in sorted(glob.glob(os.path.join(DATA, 'raw2', f'{SET}-*.json'))):
    run = json.load(open(f)); v = verdicts(f); m = run['model'].replace('qwen3:', '').upper()
    if 'second' in run['variant']:
        base = b14 if '14' in m and b14 else b8
        R[f"{m} {run['variant']} (first, else second guess)"] = [x or y for x, y in zip(base, v)]
    else:
        R[f"{m} {run['variant']}"] = v
print(f"Set {SET}: {len(rows)} waiting sentences; locked (never offered): {', '.join(sorted(locked)) or 'none'}.\n")
print('| Run | Offered | Right | Wrong | Wrong rate (95% Wilson) | Coverage (right of tagged) | Offers on untagged | Taps |')
print('|---|---|---|---|---|---|---|---|')
for k, off in R.items(): print(f'| {k} ' + score(off))
