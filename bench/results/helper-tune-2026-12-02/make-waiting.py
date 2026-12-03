"""Turns a probe file of scripts/bench-tags-run.ts (--probe) into waiting-<set>.json: every sentence in note order, whether it
waited under the shipped Strict rule, the sorter's three best classes, and its note's title.

  python3 make-waiting.py <set> <probe file> <out folder>
"""
import json, sys, os
SET, PROBE, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
REPO = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..')
p = json.load(open(PROBE)); cls = p['classes']; users = set(p['userTags'])
S = json.load(open(os.path.join(REPO, 'bench', 'sets', f'tags-{SET}.json'))); title = {i['id']: i['title'] for i in S['items']}
def top(r):
    o = sorted(range(len(r['s'])), key=lambda k: -r['s'][k]); return [cls[k] for k in o[:3]]
rows = [{'id': r['id'], 'kind': r['kind'], 'note': r['note'], 'text': r['text'], 'truth': r['truth'], 'held': bool(r['shipped']['held']), 'top': top(r), 'title': title[r['id']]} for r in p['rows']]
json.dump({'what': f'Set {SET} as the sorter saw it (stored scores of one run, model {p["model"]}): every sentence in note order, whether it waited for the person under the shipped Strict rule (held), and the sorter\'s three best classes (top; a class that is not one of userTags is a built-in tag).', 'set': SET, 'userTags': sorted(users), 'rows': rows},
          open(os.path.join(OUT, f'waiting-{SET}.json'), 'w'), ensure_ascii=False, indent=0)
print(SET, len(rows), 'sentences,', sum(r['held'] for r in rows), 'waiting')
