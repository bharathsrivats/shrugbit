#!/usr/bin/env python3
"""Cluster purity of the sentences that wait for a tap (2026-11-13). Measurement only: reads the per-sentence evidence written by
`scripts/bench-tags-run.ts --dump` and the embedding cache of the same run (`--embed-cache`); changes nothing.

A question "these N sentences are all about X" is worth asking only if its sentences really share their labels. For each radius the
waiting sentences (not delivered by the shipped rule) are grouped by the same two best candidate tags AND closeness of their embeddings
(cosine similarity at least R to the group's first sentence, 'leader' groups, so a group cannot chain away), and we report the share of
waiting sentences in groups of 3 or more, and the share of those groups whose sentences all carry exactly the same set of true tags.
Kill rule (decided before the run): at least 95% pure groups covering at least 30% of the waiting sentences at some radius, or the idea
is closed.
  python3 scripts/bench-tags-purity.py evidence.json embed-cache.jsonl [--radii 0.9,0.85,0.8]
"""
import json, sys, collections
import numpy as np
ev, cache = sys.argv[1], sys.argv[2]
radii = [float(x) for x in (sys.argv[sys.argv.index('--radii') + 1] if '--radii' in sys.argv else '0.9,0.85,0.8').split(',')]
vec = {}
with open(cache) as f:
    for line in f:
        if line.strip():
            k, v = json.loads(line); vec[k.split('\x00', 1)[1]] = np.array(v, dtype=np.float32)
bysuffix = {}
rows = [r for r in json.load(open(ev)) if r['margin'] is not None]
keys = list(vec)
def vector_of(text):
    for k in keys:
        if k.endswith(text): return vec[k]
    return None
def delivered_shipped(r):
    s1 = r['margin'] + r['second']
    return bool(r['to']) and r['margin'] >= 0.05 and r['second'] < 0.2 and s1 >= 0.35 and r['second'] < 0.5 * s1
waiting = [r for r in rows if not delivered_shipped(r) and (r['held'] or r['top'])]
V = []; W = []
for r in waiting:
    v = vector_of(r['text'])
    if v is None: continue
    W.append(r); V.append(v / (np.linalg.norm(v) + 1e-9))
V = np.array(V)
print(f'{len(rows)} sentences, {len(waiting)} waiting under the shipped rule, {len(W)} with a vector')
for R in radii:
    groups = []                     # leader groups within the same candidate pair
    assigned = [False] * len(W)
    order = sorted(range(len(W)), key=lambda i: -len(W[i]['text']))
    bykey = collections.defaultdict(list)
    for i in order: bykey[frozenset(W[i]['top'][:2])].append(i)
    for key, idx in bykey.items():
        free = list(idx)
        while free:
            lead = free.pop(0)
            members = [lead] + [j for j in free if float(V[lead] @ V[j]) >= R]
            free = [j for j in free if j not in members]
            groups.append(members)
    big = [g for g in groups if len(g) >= 3]
    cover = sum(len(g) for g in big)
    pure = [g for g in big if len({frozenset(W[i]['truth']) for i in g}) == 1]
    purecover = sum(len(g) for g in pure)
    print(f'radius {R}: {len(big)} groups of 3 or more cover {cover} of {len(W)} waiting ({100*cover/len(W):.1f}%); pure groups {len(pure)} of {len(big)} ({100*len(pure)/max(1,len(big)):.1f}%), pure groups cover {100*purecover/len(W):.1f}% of waiting; mean size {np.mean([len(g) for g in big]) if big else 0:.1f}')
