"""Context engineering for the helper's model, on development sets only (v9a, v9b, v9c: all spent).

  python3 tune.py <set> <model> <variant> [limit]

Asks the model about every sentence of the set that waited (waiting-<set>.json, from the stored sorter scores) and writes its raw
answers to raw/<set>-<model>-<variant>.json. Nothing is scored here; score.py does that. One lever per variant, all else as the
first measurement (prompt P1 of bench/results/caretaker-proxy-2026-12-01). The model server is the one on this computer.
"""
import json, sys, time, urllib.request, collections, os, re
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(HERE, '..', '..', '..')
SET, MODEL, VARIANT = sys.argv[1], sys.argv[2], sys.argv[3]
LIMIT = int(sys.argv[4]) if len(sys.argv) > 4 else None
W = json.load(open(os.path.join(HERE, f'waiting-{SET}.json')))
S = json.load(open(os.path.join(REPO, 'bench', 'sets', f'tags-{SET}.json')))
tags = {t['id']: t for t in S['tags']}
allrows = W['rows']; users = set(W['userTags'])
bynote = collections.defaultdict(list)
for i, r in enumerate(allrows): bynote[r['note']].append(i)
rows = [(i, r) for i, r in enumerate(allrows) if r['held']]
if LIMIT: rows = rows[:LIMIT]
V = set(VARIANT.split('+'))

def tagline(i, t):
    n = 6 if 'shots6' in V else 4
    d = t['description']
    if 'isnot' in V:
        # A short "is / is not" line built from the person's own description: its sentences that begin with "Not" are the "is not" part.
        parts = [p.strip() for p in re.split(r'(?<=[.!?])\s+', d) if p.strip()]
        yes = ' '.join(p for p in parts if not re.match(r'(?i)not\b', p)); no = ' '.join(re.sub(r'(?i)^not\s+', '', p) for p in parts if re.match(r'(?i)not\b', p))
        d = f"IS: {yes} IS NOT: {no or 'anything that fits another tag better.'}"
    return f"- {i}: {t['name']}. {d} Examples the person wrote: " + ' | '.join(t['starters'][:n])
tagtxt = '\n'.join(tagline(i, t) for i, t in tags.items())
one = 'one' in V
props = {'tags': {'type': 'array', 'items': {'type': 'string', 'enum': list(tags)}, 'maxItems': 1 if one else 2}}
req = ['tags']
extra = ''
if 'evid' in V:
    props['evidence'] = {'type': 'string'}; req.append('evidence')
    extra += ' In "evidence", copy the exact words of the TARGET sentence that show the tag; if no words of the TARGET show it, answer an empty list.'
if 'sure' in V:
    props['sure'] = {'type': 'boolean'}; req.append('sure')
    extra += ' In "sure", say true only if you would bet the person files this sentence under that tag themselves.'
SYS = ('You help one person sort the sentences of their own notes into their own tags. Use only the tag descriptions and the examples they wrote. '
       + ('Answer with the one tag that truly applies to the TARGET sentence. ' if one else 'Answer with the tags that truly apply to the TARGET sentence, at most two. ')
       + 'If no tag clearly applies, or you are unsure, answer an empty list.' + extra + '\nThe person\'s tags:\n' + tagtxt)
schema = {'type': 'object', 'properties': props, 'required': req}
if 'verify' in V:
    schema = {'type': 'object', 'properties': {'fits': {'type': 'boolean'}, 'evidence': {'type': 'string'}}, 'required': ['fits', 'evidence']}
    SYS = ('You check one suggestion for one person who sorts the sentences of their own notes into their own tags. Use only the tag descriptions and the examples they wrote. '
           'You are given a TARGET sentence and ONE suggested tag. Answer "fits": true only if the TARGET sentence itself is clearly about that tag as the person describes it, and not better described by another of their tags. '
           'In "evidence", copy the exact words of the TARGET sentence that show it. If you are unsure, or no words of the TARGET show it, answer false.\nThe person\'s tags:\n' + tagtxt)

def first(r): return r['top'][0] if r['top'][0] in users else None

def ctx(i, r):
    ids = bynote[r['note']]; k = ids.index(i)
    prev = allrows[ids[k - 1]]['text'] if k > 0 else '(none)'; nxt = allrows[ids[k + 1]]['text'] if k + 1 < len(ids) else '(none)'
    title = r['title'] if 'title' in V else ''
    out = f"Note title: {title}\n"
    if 'note' in V:
        others = [allrows[j]['text'] for j in ids if j != i]
        out += 'Other sentences of the same note:\n' + ('\n'.join(f'- {t}' for t in others) if others else '(none)') + '\n'
    out += f"Sentence before: {prev}\nTARGET sentence: {r['text']}\nSentence after: {nxt}"
    if 'verify' in V: out += f"\nSuggested tag: {first(r)} ({tags[first(r)]['name']})"
    return out

def ask(text):
    body = {'model': MODEL, 'stream': False, 'format': schema, 'think': False, 'options': {'temperature': 0, 'num_ctx': 4096}, 'keep_alive': '20m',
            'messages': [{'role': 'system', 'content': SYS}, {'role': 'user', 'content': text}]}
    q = urllib.request.Request('http://127.0.0.1:11434/api/chat', json.dumps(body).encode(), {'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(q, timeout=300) as f: m = json.load(f)['message']['content']
        return json.loads(m)
    except Exception as e: return {'error': str(e)[:80]}

out = []; t0 = time.time()
for n, (i, r) in enumerate(rows):
    if 'verify' in V and not first(r): out.append({'id': r['id'], 'skipped': True}); continue
    j = ask(ctx(i, r))
    out.append({'id': r['id'], **j})
    if n % 50 == 0: print(n, round(time.time() - t0), 's', flush=True)
name = f"{SET}-{MODEL.replace(':', '-')}-{VARIANT}" + (f'-first{LIMIT}' if LIMIT else '')
json.dump({'set': SET, 'model': MODEL, 'variant': VARIANT, 'seconds': round(time.time() - t0), 'system': SYS, 'schema': schema, 'answers': out}, open(os.path.join(HERE, 'raw', name + '.json'), 'w'), ensure_ascii=False, indent=0)
print('done', name, round(time.time() - t0), 's')
