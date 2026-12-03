"""Second round of context engineering for the helper (3 December 2026), development sets only (v9a, v9b, v9c, v10: all spent).

  HELPER_DATA=<folder with waiting-<set>.json> python3 tune2.py <set> <model> <variant> [base raw file]

The base question is the shipped one (tune.py variant verify+strict+title: does the sorter's first guess fit, with evidence words).
Levers, one token each, joined with '+':
  learn   each tag line also lists up to three sentences the person filed under that tag earlier ("Counts:"), newest first.
  neg     each tag line also lists up to three sentences the person said do NOT belong under it ("Does not count:").
  note    the other sentences of the same note are shown.
  second  asks the same question about the sorter's SECOND guess (the next of the person's tags among its three best), but only for
          sentences whose first guess the base run (given as the 4th argument) did not offer. Scored by score2.py as: first, else second.
The person's earlier decisions are simulated in the order the sentences arrive (the order of waiting-<set>.json): every waiting
sentence BEFORE the target was decided by the person with its true tags. A sentence counts for a tag it carries; it does not count
for the sorter's first guess when that guess is not one of its tags (the person said no to that suggestion). The target sentence and
everything after it are never used. Nothing else about the set is given to the model.
"""
import json, sys, time, urllib.request, collections, os
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(HERE, '..', '..', '..')
SET, MODEL, VARIANT = sys.argv[1], sys.argv[2], sys.argv[3]
BASE = sys.argv[4] if len(sys.argv) > 4 else None
DATA = os.environ.get('HELPER_DATA', HERE)
W = json.load(open(os.path.join(DATA, f'waiting-{SET}.json')))
S = json.load(open(os.path.join(REPO, 'bench', 'sets', f'tags-{SET}.json')))
tags = {t['id']: t for t in S['tags']}
allrows = W['rows']; users = set(W['userTags'])
bynote = collections.defaultdict(list)
for i, r in enumerate(allrows): bynote[r['note']].append(i)
held = [(i, r) for i, r in enumerate(allrows) if r['held']]
V = set(VARIANT.split('+'))

def guesses(r): return [t for t in r['top'][:3] if t in users]
def first(r): return r['top'][0] if r['top'][0] in users else None
def second(r):
    g = [t for t in guesses(r) if t != first(r)] if first(r) else []
    return g[0] if g else None

SYS0 = ('You check one suggestion for one person who sorts the sentences of their own notes into their own tags. Use only the tag descriptions and the examples they wrote. '
        'You are given a TARGET sentence and ONE suggested tag. Answer "fits": true only if the TARGET sentence itself is clearly about that tag as the person describes it, and not better described by another of their tags. '
        'The tags are about this person\'s own life. Answer false when the TARGET is about someone outside the person\'s own household and work (a neighbour, a stranger, somebody else\'s trouble), when it is a bare fragment, number or date whose topic is not in its own words, or when it only borrows the tag\'s words for something else. '
        'In "evidence", copy the exact words of the TARGET sentence that show it. '
        'If you are unsure, or no words of the TARGET show it, answer false.\nThe person\'s tags:\n')
schema = {'type': 'object', 'properties': {'fits': {'type': 'boolean'}, 'evidence': {'type': 'string'}}, 'required': ['fits', 'evidence']}

def system(k):
    """The instructions with the person's decisions made before held[k] (never the target or later)."""
    yes = collections.defaultdict(list); no = collections.defaultdict(list)
    for _, r in held[:k]:
        for t in r['truth']:
            if t in users: yes[t].append(r['text'])
        f = first(r)
        if f and f not in r['truth']: no[f].append(r['text'])
    lines = []
    for i, t in tags.items():
        s = f"- {i}: {t['name']}. {t['description']} Examples the person wrote: " + ' | '.join(t['starters'][:4])
        if 'learn' in V and yes[i]: s += ' Counts (filed here by the person): ' + ' | '.join(reversed(yes[i][-3:]))
        if 'neg' in V and no[i]: s += ' Does not count (the person said no): ' + ' | '.join(reversed(no[i][-3:]))
        lines.append(s)
    extra = ''
    if 'learn' in V or 'neg' in V:
        extra = 'Where a tag lists sentences the person filed ("Counts") or turned down ("Does not count"), judge the TARGET as the person did. '
    return SYS0.replace('If you are unsure', extra + 'If you are unsure') + '\n'.join(lines)

def ctx(i, r, tag):
    ids = bynote[r['note']]; k = ids.index(i)
    prev = allrows[ids[k - 1]]['text'] if k > 0 else '(none)'; nxt = allrows[ids[k + 1]]['text'] if k + 1 < len(ids) else '(none)'
    out = f"Note title: {r['title']}\n"
    if 'note' in V:
        others = [allrows[j]['text'] for j in ids if j != i]
        out += 'Other sentences of the same note:\n' + ('\n'.join(f'- {t}' for t in others) if others else '(none)') + '\n'
    return out + f"Sentence before: {prev}\nTARGET sentence: {r['text']}\nSentence after: {nxt}\nSuggested tag: {tag} ({tags[tag]['name']})"

def ask(sysmsg, text):
    body = {'model': MODEL, 'stream': False, 'format': schema, 'think': False, 'options': {'temperature': 0, 'num_ctx': 4096}, 'keep_alive': '20m',
            'messages': [{'role': 'system', 'content': sysmsg}, {'role': 'user', 'content': text}]}
    q = urllib.request.Request('http://127.0.0.1:11434/api/chat', json.dumps(body).encode(), {'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(q, timeout=300) as f: m = json.load(f)['message']['content']
        return json.loads(m)
    except Exception as e: return {'error': str(e)[:80]}

base = None
if 'second' in V:
    b = json.load(open(BASE)); base = b['answers']  # in the order of the waiting rows (ids repeat inside a note)
    def offered_first(k, r):
        a = base[k]; assert a.get('id') == r['id']
        ev = ' '.join(str(a.get('evidence') or '').split()).lower()
        return a.get('fits') is True and len(ev) >= 3 and ev in ' '.join(r['text'].split()).lower()

name = f"{SET}-{MODEL.replace(':', '-')}-{VARIANT}"
os.makedirs(os.path.join(DATA, 'raw2'), exist_ok=True)
out = []; t0 = time.time(); asked = 0
for k, (i, r) in enumerate(held):
    if 'second' in V:
        tag = second(r) if (first(r) and not offered_first(k, r)) else None
    else:
        tag = first(r)
    if not tag: out.append({'id': r['id'], 'skipped': True}); continue
    j = ask(system(k), ctx(i, r, tag)); asked += 1
    out.append({'id': r['id'], 'tag': tag, **j})
    if k % 50 == 0: print(k, round(time.time() - t0), 's', flush=True)
json.dump({'set': SET, 'model': MODEL, 'variant': VARIANT, 'base': BASE and os.path.basename(BASE), 'seconds': round(time.time() - t0), 'asked': asked,
           'system_last': system(len(held) - 1), 'schema': schema, 'answers': out}, open(os.path.join(DATA, 'raw2', name + '.json'), 'w'), ensure_ascii=False, indent=0)
print('done', name, asked, 'asked', round(time.time() - t0), 's')
