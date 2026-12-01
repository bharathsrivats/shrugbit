"""Generate synthetic training sentences with the LOCAL language model, from each tag's name, description and six starters only
(never from test notes): positives, look-alike negatives, notes belonging to two tags, and ordinary notes that belong to no tag.
  python3 gen_aug.py vectors.json out.json [model]"""
import sys, json, itertools, time, urllib.request, re

vec, out = sys.argv[1], sys.argv[2]
MODEL = sys.argv[3] if len(sys.argv) > 3 else 'qwen3:8b-32k'
d = json.load(open(vec))
tags = [{k: t[k] for k in ('id', 'name', 'description', 'starters')} for t in d['tags']]
STYLE = ("Style: real phone notes typed fast, one sentence each (4 to 25 words). Mix first person, to-dos and fragments; some lowercase, "
         "abbreviations, a typo or two, names and places, an emoji now and then. Vary topics widely; do not repeat wording or the examples' topics.")


def chat(prompt, schema, tries=3):
    body = {'model': MODEL, 'stream': False, 'think': False, 'format': schema, 'options': {'temperature': 0.9, 'top_p': 0.95, 'num_predict': 2600},
            'messages': [{'role': 'user', 'content': prompt}]}
    for k in range(tries):
        try:
            req = urllib.request.Request('http://127.0.0.1:11434/api/chat', data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
            r = json.load(urllib.request.urlopen(req, timeout=600))
            return json.loads(r['message']['content'])
        except Exception as e:
            print('retry', k, str(e)[:100], flush=True)
            time.sleep(2)
    return None


LIST = {'type': 'array', 'items': {'type': 'string'}}
res = {'model': MODEL, 'pos': {}, 'near': {}, 'pair': {}, 'none': []}
t0 = time.time()
for t in tags:
    ex = '\n'.join(f'- {s}' for s in t['starters'])
    p = (f'A person keeps a private notes app and made a tag called "{t["name"]}" ("{t["description"]}"). Notes they ticked as belonging to it:\n{ex}\n\n'
         f'{STYLE}\nWrite 30 NEW notes that clearly belong to this tag (as "positives"), covering many sub-topics, and 15 look-alike notes that share its vocabulary '
         f'but do NOT belong to it, because they are about something else (as "near_misses").')
    j = chat(p, {'type': 'object', 'properties': {'positives': LIST, 'near_misses': LIST}, 'required': ['positives', 'near_misses']})
    if j:
        res['pos'][t['id']] = [s.strip() for s in j['positives'] if s.strip()]
        res['near'][t['id']] = [s.strip() for s in j['near_misses'] if s.strip()]
    print(f"{t['id']}: {len(res['pos'].get(t['id'], []))} pos, {len(res['near'].get(t['id'], []))} near  ({time.time() - t0:.0f}s)", flush=True)
    json.dump(res, open(out, 'w'))
pairs = list(itertools.combinations(tags, 2))
for i in range(0, len(pairs), 4):
    grp = pairs[i:i + 4]
    desc = '\n'.join(f'{k + 1}. "{a["name"]}" ({a["description"]}) AND "{b["name"]}" ({b["description"]})' for k, (a, b) in enumerate(grp))
    p = (f'A person keeps a private notes app with personal tags. For each numbered pair of tags below, write 4 realistic notes that genuinely belong to BOTH tags at once '
         f'(each note is about both parts of the person\'s life).\n{desc}\n\n{STYLE}')
    j = chat(p, {'type': 'object', 'properties': {'pairs': {'type': 'array', 'items': {'type': 'object', 'properties': {'n': {'type': 'integer'}, 'notes': LIST}, 'required': ['n', 'notes']}}}, 'required': ['pairs']})
    if j:
        for it in j['pairs']:
            n = it['n'] - 1
            if 0 <= n < len(grp):
                a, b = grp[n]
                res['pair'][f'{a["id"]}+{b["id"]}'] = [s.strip() for s in it['notes'] if s.strip()]
    print(f'pairs {i // 4 + 1}/{(len(pairs) + 3) // 4} ({time.time() - t0:.0f}s)', flush=True)
    json.dump(res, open(out, 'w'))
names = ', '.join(f'"{t["name"]}"' for t in tags)
for k in range(4):
    p = (f'A person keeps a private notes app with these personal tags: {names}. Write 25 realistic ordinary notes that belong to NONE of these tags: '
         f'day-job tasks, chores, errands, shopping, weather, news, tech chores, messages to friends, stray thoughts, reminders about bills and appointments unrelated to the tags. '
         f'Avoid any topic the tags cover.\n{STYLE}')
    j = chat(p, {'type': 'object', 'properties': {'notes': LIST}, 'required': ['notes']})
    if j:
        res['none'] += [s.strip() for s in j['notes'] if s.strip()]
    print(f'none batch {k + 1}/4: {len(res["none"])} ({time.time() - t0:.0f}s)', flush=True)
    json.dump(res, open(out, 'w'))
print('done', f'{time.time() - t0:.0f}s', flush=True)
