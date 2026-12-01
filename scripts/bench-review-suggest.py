#!/usr/bin/env python3
"""Taps to clear the waiting sentences of one import, before and with the review suggestions and the import summary (2026-11-14, measurement only).
Replays the per-sentence evidence of `scripts/bench-tags-run.ts --dump` (taken at the relaxed setting, so `held` = waits even then) under the
strict tag rule (src/sentinel/tagger.ts). A sentence waits when it is held, or when the strict rule is not sure and one of its two best guesses
is a tag some app holds. It carries a suggestion under the bar in src/server.ts (suggestFor): margin >= 0.05 and best score >= 0.35.
Not modelled (each only removes suggestions, so the wrong-delivery counts here are upper bounds): sensitive tags, close calls into a locked
area, notes that touch a locked area, copies and alike lines that disagree.
  before   one tap per waiting sentence; lines of one note with the same first guess are one tap per 8 (the review page's batch within a note)
  The summary offers per suggested tag "Review N lines" (a list, none ticked), "Select all" and "Approve ticked": 3 taps for a column.
  labels   per column the cheaper of: answer every line as today (one tap per line, or per 8 alike lines of a note), or answer the wrong ones so and then
           Review, Select all, Approve ticked for the right ones that remain (3 taps); sentences with no suggestion as before. Every
           answer is the set's label, so no tap delivers wrongly.
  blind    Review, Select all, Approve ticked on every column, every suggestion accepted as offered; the rest as before.
  wrong    blind cell: suggested sentences that carry a tag and reach an app lacking one of their tags, and sentences with no tag delivered.
  python3 scripts/bench-review-suggest.py evidence.json [...]
"""
import json, sys, collections

# The strict tag rule (src/sentinel/tagger.ts TAG_THRESHOLDS.strict) and the suggestion bar (src/server.ts suggestFor).
M, SECOND, FLOOR, RATIO = 0.05, 0.2, 0.35, 0.5
def sure(m, s): b = m + s; return m >= M and s < SECOND and b >= FLOOR and s < RATIO * b
def suggest(m, s): return m >= M and m + s >= FLOOR

def run(path):
    rows = json.load(open(path))
    apps = {t for r in rows for t in r['truth']}
    wait = []
    for r in rows:
        m, s, top = r['margin'], r['second'], r['top']
        if r['held']: wait.append(r); continue
        if m is None or not top: continue
        if not sure(m, s) and any(t in apps for t in top[:2]): wait.append(r)
    sug = [r for r in wait if r['margin'] is not None and r['top'] and suggest(r['margin'], r['second'])]
    rest = [r for r in wait if r not in sug]
    def batched(rs):
        g = collections.Counter((r['id'], r['top'][0] if r['top'] else None) for r in rs)
        return sum(-(-n // 8) for n in g.values())
    right = lambda r: set(r['truth']) == {r['top'][0]}
    cols = collections.defaultdict(list)
    for r in sug: cols[r['top'][0]].append(r)
    COLUMN = 3  # Review N lines, Select all, Approve ticked
    def col_labels(c):
        wrong = [r for r in c if not right(r)]
        return min(batched(c), batched(wrong) + (COLUMN if len(wrong) < len(c) else 0))
    taps_labels = sum(col_labels(c) for c in cols.values()) + batched(rest)
    taps_blind = COLUMN * len(cols) + batched(rest)
    return dict(sentences=len(rows), waiting=len(wait), suggested=len(sug), suggestion_right=sum(1 for r in sug if right(r)), columns=len(cols),
                taps_before=batched(wait), taps_labels=taps_labels, taps_blind=taps_blind,
                blind_wrong_tagged=sum(1 for r in sug if r['truth'] and not right(r)), blind_tagged_suggested=sum(1 for r in sug if r['truth']),
                blind_untagged_delivered=sum(1 for r in sug if not r['truth'] and r['top'][0] in apps), labels_wrong=0)

for f in sys.argv[1:]:
    print(f.split('/')[-1], json.dumps(run(f)))
