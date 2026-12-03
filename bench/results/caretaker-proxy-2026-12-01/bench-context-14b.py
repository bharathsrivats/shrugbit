import json, sys, urllib.request, collections, time
R = '.'
model, out, PV = sys.argv[1], sys.argv[2], sys.argv[3]
p = json.load(open(R + '/tmp/v9-snap/probe-shipped-v9a.json'))
S = json.load(open(R + '/bench/sets/tags-v9a.json'))
tags = {t['id']: t for t in S['tags']}
title = {i['id']: i['title'] for i in S['items']}
allrows = p['rows']; cls = p['classes']; users = set(p['userTags'])
bynote = collections.defaultdict(list)
for i, r in enumerate(allrows): bynote[r['note']].append(i)
rows = [(i, r) for i, r in enumerate(allrows) if r['shipped']['held']]
tagtxt = '\n'.join(f"- {i}: {t['name']}. {t['description']} Examples the person wrote: " + ' | '.join(t['starters'][:4]) for i, t in tags.items())
schema = {'type': 'object', 'properties': {'tags': {'type': 'array', 'items': {'type': 'string', 'enum': list(tags)}, 'maxItems': 2}}, 'required': ['tags']}
if PV == 'P2': schema = {'type': 'object', 'properties': {'tags': schema['properties']['tags'], 'sure': {'type': 'boolean'}}, 'required': ['tags', 'sure']}
STEW = open(R + '/docs/steward-prompt.md').read().split('---', 1)[1].strip().split('Before anything else')[0].strip() + '\nOnly ever make things stricter: offer a tag only when you are sure it applies.\n\n'
SYS = ((STEW + 'Your task now: sort the TARGET sentence into my own tags. Also say whether you are sure (true or false).\n') if PV == 'P2' else '') + ('You help one person sort the sentences of their own notes into their own tags. Use only the tag descriptions and the examples they wrote. '
       'Answer with the tags that truly apply to the TARGET sentence, at most two. If no tag clearly applies, or you are unsure, answer an empty list.\nThe person\'s tags:\n' + tagtxt)
def ctx(i, r):
    ids = bynote[r['note']]; k = ids.index(i)
    prev = allrows[ids[k - 1]]['text'] if k > 0 else '(none)'; nxt = allrows[ids[k + 1]]['text'] if k + 1 < len(ids) else '(none)'
    return f"Note title: {title.get(r['note'], '')}\nSentence before: {prev}\nTARGET sentence: {r['text']}\nSentence after: {nxt}"
def ask(text):
    body = {'model': model, 'stream': False, 'format': schema, 'think': False, 'options': {'temperature': 0, 'num_ctx': 4096}, 'keep_alive': '20m',
            'messages': [{'role': 'system', 'content': SYS}, {'role': 'user', 'content': text}]}
    req = urllib.request.Request('http://127.0.0.1:11434/api/chat', json.dumps(body).encode(), {'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=300) as f: m = json.load(f)['message']['content']
    try:
        j = json.loads(m); return ([t for t in j['tags'] if t in tags], bool(j.get('sure', True)))
    except Exception: return None
props = []; t0 = time.time()
for n, (i, r) in enumerate(rows):
    props.append(ask(ctx(i, r)))
    if n % 25 == 0: print(n, round(time.time() - t0), 's', flush=True)
json.dump([{'id': r['id'], 'truth': r['truth'], 'prop': (x[0] if x else None), 'sure': (x[1] if x else None)} for (i, r), x in zip(rows, props)], open(out + '.raw.json', 'w'))
def first(r):
    j = max(range(len(r['s'])), key=lambda k: r['s'][k]); return [cls[j]] if cls[j] in users else []
def score(name, pr):
    tru = [set(r['truth']) for _, r in rows]
    P = [k for k, x in enumerate(pr) if x]
    wrong = [k for k in P if set(pr[k]) - tru[k]]
    exact = [k for k in P if set(pr[k]) == tru[k] and tru[k]]
    missed = [k for k in range(len(rows)) if tru[k] and k not in set(P)]
    cards = collections.Counter(tuple(sorted(pr[k])) for k in P); nc = sum(-(-v // 8) for v in cards.values())
    return {'arm': name, 'waiting': len(rows), 'proposed': len(P), 'right_any': len(P) - len(wrong), 'exact': len(exact), 'wrong': len(wrong), 'missed': len(missed), 'cards': nc, 'taps': nc + len(wrong), 'left_waiting': len(rows) - len(P)}
def first(r):
    j = max(range(len(r['s'])), key=lambda k: r['s'][k]); return [cls[j]] if cls[j] in users else []
A = [(x[0] if x else []) for x in props]; SURE = [(x[1] if x else False) for x in props]
def top2(r):
    o = sorted(range(len(r['s'])), key=lambda k: -r['s'][k]); return [cls[k] for k in o[:2] if cls[k] in users]
B = [([first(r)[0]] if first(r) and A[k] and first(r)[0] in A[k] else []) for k, (_, r) in enumerate(rows)]
D = [([t for t in A[k] if t in top2(r)][:1]) for k, (_, r) in enumerate(rows)]
F = [(B[k] if SURE[k] else []) for k in range(len(rows))]
res = [score('A model alone', A), score('B agrees with sorter first guess', B), score('D model tag among sorter two best', D)] + ([score('F B and sure', F)] if PV == 'P2' else []) + [score('sorter first guess (today)', [first(r) for _, r in rows])]
json.dump(res, open(out, 'w'), indent=1)
for x in res: print(json.dumps(x))
