#!/usr/bin/env python3
"""How many questions would 'ask only when an app asks for it' put to a person in a day? (2026-11-13, measurement only.)
Replays the per-sentence evidence of `scripts/bench-tags-run.ts --dump` under the shipped rule. For each tag there is one app holding that tag's
grant. A day is Q queries from that app; each query is ONE word (5 or more letters) drawn at random from sentences that truly carry the app's tag
(a toy model of an agent asking about its own topic, stated as such). A waiting sentence costs a question that day when the app's tag is among its
two best candidates and it contains a query word. Reported: mean distinct questions per app per day, mean per person per day (all apps),
beside the number of sentences that merely wait with the app's tag in their two best candidates (what asking up front would put to the person).
  python3 scripts/bench-tags-asks.py evidence.json [--queries 5,10,20] [--trials 300]
"""
import json, sys, re, random, collections
ev = sys.argv[1]
Qs = [int(x) for x in (sys.argv[sys.argv.index('--queries') + 1] if '--queries' in sys.argv else '5,10,20').split(',')]
T = int(sys.argv[sys.argv.index('--trials') + 1]) if '--trials' in sys.argv else 300
rows = [r for r in json.load(open(ev)) if r['margin'] is not None]
def delivered(r):
    s1 = r['margin'] + r['second']
    return bool(r['to']) and r['margin'] >= 0.05 and r['second'] < 0.2 and s1 >= 0.35 and r['second'] < 0.5 * s1
waiting = [r for r in rows if not delivered(r) and (r['held'] or r['top'])]
tags = sorted({t for r in rows for t in r['truth']})
words = {t: sorted({w for r in rows if t in r['truth'] for w in re.findall(r'[a-z]{5,}', r['text'].lower())}) for t in tags}
cand = {t: [r for r in waiting if t in r['top'][:2]] for t in tags}
toks = {id(r): set(re.findall(r'[a-z]{5,}', r['text'].lower())) for r in waiting}
print(f'{len(rows)} sentences, {len(waiting)} wait; per tag the waiting sentences with that tag among their two best candidates: mean {sum(len(v) for v in cand.values())/len(tags):.1f} (all ten apps together {len({id(r) for v in cand.values() for r in v})} distinct)')
random.seed(1)
for Q in Qs:
    per_app = []; per_person = []
    for _ in range(T):
        day = set()
        tot = 0
        for t in tags:
            qs = {random.choice(words[t]) for _ in range(Q)}
            asked = {id(r) for r in cand[t] if toks[id(r)] & qs}
            tot += len(asked); day |= asked
            per_app.append(len(asked))
        per_person.append(len(day))
    print(f'{Q} queries per app per day: {sum(per_app)/len(per_app):.1f} questions per app per day; {sum(per_person)/len(per_person):.1f} distinct questions per person per day (ten apps), against {len({id(r) for v in cand.values() for r in v})} sentences waiting')
