"""Scores every raw run in raw/ (and the two runs of 1 December) with the same counts as the first measurement.

  python3 score.py [set]        prints one markdown row per run and rule

Offered: a suggestion is shown. Right: the offered tag is one of the sentence's true tags. Taps: one per card of up to eight
sentences with the same tag, plus one per wrong sentence taken out. Rules: "first" = the model's tags include the sorter's first
guess (the product's gate, helperGate); "top2" = the model's tag is one of the sorter's two best own tags; "+evidence" = the words
the model copied are in the sentence; "+sure" = it said it was sure; "A & B" = both runs offer the same tag.
"""
import json, sys, os, glob, re, collections
HERE = os.path.dirname(os.path.abspath(__file__))
SET = sys.argv[1] if len(sys.argv) > 1 else 'v9a'
DATA = os.environ.get('HELPER_DATA', HERE)
W = json.load(open(os.path.join(DATA, f'waiting-{SET}.json'))); users = set(W['userTags'])
rows = [r for r in W['rows'] if r['held']]
truth = [set(r['truth']) for r in rows]
first = [(r['top'][0] if r['top'][0] in users else None) for r in rows]
top2 = [[t for t in r['top'][:2] if t in users] for r in rows]
norm = lambda s: re.sub(r'\s+', ' ', str(s or '')).strip().lower()

def gate(tags, f):
    return f if tags and 1 <= len(tags) <= 2 and f and f in tags else None

def offers(run, rule='first'):
    ans = run['answers']; V = set(run['variant'].split('+')); out = []
    for k, a in enumerate(ans[:len(rows)]):
        if a.get('skipped') or a.get('error'): out.append(None); continue
        ev_ok = (not ({'evid', 'verify'} & V)) or (len(norm(a.get('evidence'))) >= 3 and norm(a.get('evidence')) in norm(rows[k]['text']))
        if 'verify' in V: out.append(first[k] if a.get('fits') is True and ev_ok and ('best' not in V or a.get('best') == first[k]) else None); continue
        tags = [t for t in (a.get('tags') or []) if t in users]
        if not ev_ok or ('sure' in V and a.get('sure') is not True): tags = []
        if rule == 'first': out.append(gate(tags, first[k]))
        elif rule == 'top2': out.append(next((t for t in tags if t in top2[k]), None))
        else: out.append(tags[0] if tags else None)
    return out + [None] * (len(rows) - len(out))

def score(off):
    n = [k for k, t in enumerate(off) if t]; wrong = [k for k in n if off[k] not in truth[k]]
    cards = sum(-(-v // 8) for v in collections.Counter(off[k] for k in n).values())
    return dict(offered=len(n), right=len(n) - len(wrong), wrong=len(wrong), rate=(100 * len(wrong) / len(n) if n else 0), taps=cards + len(wrong), waiting=len(off) - len(n))

def both(a, b): return [x if x and x == y else None for x, y in zip(a, b)]

runs = {}
if SET == 'v9a':
    for name, f in [('qwen3-8b|P1 as measured on 1 December', 'raw-qwen3-8b-P1.json'), ('qwen3-14b|P1 as measured on 1 December', 'raw-qwen3-14b-P1.json')]:
        raw = json.load(open(os.path.join(HERE, '..', 'caretaker-proxy-2026-12-01', f)))
        runs[name] = {'variant': 'P1', 'answers': [{'tags': x['prop'] or []} for x in raw]}
for f in sorted(glob.glob(os.path.join(DATA, 'raw', f'{SET}-*.json'))):
    r = json.load(open(f))
    if len(r['answers']) < len(rows): continue
    runs[f"{r['model'].replace(':', '-')}|{r['variant']}"] = r

def line(name, off, note=''):
    s = score(off)
    print(f"| {name} | {s['offered']} | {s['right']} | {s['wrong']} | {s['rate']:.1f}% | {s['taps']} | {s['waiting']} | {note} |")

print(f"Set {SET}: {len(rows)} waiting sentences. Bar: wrong rate no higher than 17 of 252 (6.7%).\n")
print('| Run and rule | Offered | Right | Wrong | Wrong rate | Taps | Still waiting | Seconds |')
print('|---|---|---|---|---|---|---|---|')
line('today: the sorter\'s first guess alone', first)
O = {}
for name, r in runs.items():
    for rule in (['first'] if 'verify' in r['variant'] else ['first', 'top2']):
        O[(name, rule)] = offers(r, rule)
        line(f'{name}, {rule}', O[(name, rule)], str(r.get('seconds', '')))
names = list(runs)
for i, a in enumerate(names):
    for b in names[i + 1:]:
        line(f'{a} & {b}, first', both(O[(a, 'first')], O[(b, 'first')]))
