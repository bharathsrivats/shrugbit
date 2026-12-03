# Caretaker stand-in measurement (2026-12-01). Usage: V9A_PROBE=<probe-shipped-v9a.json> python3 scripts/bench-caretaker-proxy.py <model|baseline> <out.json>
# Needs Ollama on this computer. Development data: v9a is a spent set.
import json, sys, urllib.request, collections, os, time
R = os.environ.get('SHRUGBIT_REPO', '.')
model = sys.argv[1]; out = sys.argv[2]
p = json.load(open(os.environ['V9A_PROBE']))
S = json.load(open(R + '/bench/sets/tags-v9a.json'))
tags = {t['id']: t for t in S['tags']}
rows = [r for r in p['rows'] if r['shipped']['held']]
print('waiting', len(rows), 'of', len(p['rows']))
desc = '\n'.join(f"- {i}: {t['name']}. {t['description']}" for i, t in tags.items())
schema = {'type': 'object', 'properties': {'tags': {'type': 'array', 'items': {'type': 'string', 'enum': list(tags)}, 'maxItems': 2}}, 'required': ['tags']}
def ask(text):
    body = {'model': model, 'stream': False, 'format': schema, 'think': False, 'options': {'temperature': 0, 'num_ctx': 2048}, 'messages': [
        {'role': 'system', 'content': 'You sort one sentence of a person\'s notes into their own tags. Answer with the tags that truly apply, at most two. If none applies, answer an empty list. When unsure, answer an empty list.\nTags:\n' + desc},
        {'role': 'user', 'content': text}]}
    if not model.startswith('qwen'): body.pop('think')
    req = urllib.request.Request('http://127.0.0.1:11434/api/chat', json.dumps(body).encode(), {'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=120) as f: m = json.load(f)['message']['content']
    try: return [t for t in json.loads(m)['tags'] if t in tags]
    except Exception: return None
def score(name, props):
    props = [None if x is None else sorted(set(x)) for x in props]
    tru = [sorted(r['truth']) for r in rows]
    tagged = [i for i in range(len(rows)) if tru[i]]
    exact = sum(props[i] == tru[i] and bool(tru[i]) for i in range(len(rows)))
    anyp = [i for i in range(len(rows)) if props[i]]
    wrong = [i for i in anyp if set(props[i]) - set(tru[i])]
    right = [i for i in anyp if not (set(props[i]) - set(tru[i]))]
    full = [i for i in right if props[i] == tru[i]]
    missed = [i for i in tagged if not props[i]]
    cards = collections.defaultdict(list)
    for i in anyp: cards[tuple(props[i])].append(i)
    ncards = sum(-(-len(v) // 8) for v in cards.values())
    taps = ncards + len(wrong)
    res = {'model': name, 'waiting': len(rows), 'truly_tagged': len(tagged), 'untagged': len(rows) - len(tagged), 'proposed': len(anyp), 'exact_of_tagged': exact, 'filed_right_any': len(right), 'filed_exact': len(full),
           'wrong': len(wrong), 'missed': len(missed), 'cards': ncards, 'taps': taps, 'untagged_proposed': sum(1 for i in anyp if not tru[i]), 'bad_format': sum(x is None for x in props)}
    return res
if model == 'baseline':
    cls = p['classes']; users = set(p['userTags']); pr = []
    for r in rows:
        j = max(range(len(r['s'])), key=lambda k: r['s'][k]); pr.append([cls[j]] if cls[j] in users else [])
else:
    pr = []
    t0 = time.time()
    for n, r in enumerate(rows):
        pr.append(ask(r['text']))
        if n % 100 == 0: print(n, round(time.time() - t0), 's', flush=True)
    json.dump([{'id': r['id'], 'truth': r['truth'], 'prop': x} for r, x in zip(rows, pr)], open(out + '.raw.json', 'w'))
res = score(model, pr); json.dump(res, open(out, 'w'), indent=1); print(json.dumps(res))
