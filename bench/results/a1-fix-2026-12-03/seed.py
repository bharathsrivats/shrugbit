"""Seeds flow.py's answer cache from the stored qwen3:14b runs (v10, v11, v12a first and second guess; the stopped first-guess run of
v12b), rebuilding each question word for word and checking the stored sample question and instructions against the rebuild."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import flow
R = os.path.join(flow.HERE, '..')
SRC = {'v10': ('helper-blind-v10-2026-12-02/waiting-v10.json', 'helper-blind-v10-2026-12-02/raw/v10-qwen3-14b-verify+strict+title.json', 'helper-tune-2026-12-03/raw2/v10-qwen3-14b-second.json'),
       'v11': ('helper-blind-v11-2026-12-03/waiting-v11.json', 'helper-blind-v11-2026-12-03/raw/v11-qwen3-14b-verify+strict+title.json', 'helper-blind-v11-2026-12-03/raw2/v11-qwen3-14b-second.json'),
       'v12a': ('a1-shipped-flow-2026-12-03/waiting-v12a.json', 'a1-shipped-flow-2026-12-03/raw/v12a-qwen3-14b-verify+strict+title.json', 'a1-shipped-flow-2026-12-03/raw2/v12a-qwen3-14b-second.json'),
       'v12b': ('a1-shipped-flow-2026-12-03/waiting-v12b.json', 'a1-shipped-flow-2026-12-03/raw/v12b-qwen3-14b-verify+strict+title.part', None)}
for s, (w, f, g) in SRC.items():
    tags, rows, users, ctx, line = flow.load(s, os.path.join(R, w))
    SYS = flow.SYS0 + '\n'.join(line(i) for i in tags)
    held = [i for i, r in enumerate(rows) if r['held']]
    F = json.load(open(os.path.join(R, f))); fa = F['answers'] if isinstance(F, dict) else F
    if isinstance(F, dict):
        assert F['system'] == SYS, (s, 'instructions differ')
        k = next(k for k, i in enumerate(held) if rows[i]['id'] == F['sample_id'] and not fa[k].get('skipped'))
        assert F['sample_question'] == ctx(held[k]) + f"\nSuggested tag: {rows[held[k]]['top'][0]} ({tags[rows[held[k]]['top'][0]]['name']})", (s, 'sample question differs')
    n = 0
    for k, a in enumerate(fa):
        i = held[k]; r = rows[i]; assert a['id'] == r['id']
        if a.get('skipped') or a.get('error'): continue
        t = r['top'][0]; n += flow.put(SYS, ctx(i) + f"\nSuggested tag: {t} ({tags[t]['name']})", flow.FITS, {'fits': a['fits'], 'evidence': a['evidence']})
    if g:
        G = json.load(open(os.path.join(R, g))); assert G['system_last'] == SYS
        for k, a in enumerate(G['answers']):
            i = held[k]; assert a['id'] == rows[i]['id']
            if a.get('skipped') or a.get('error'): continue
            t = a['tag']; n += flow.put(SYS, ctx(i) + f"\nSuggested tag: {t} ({tags[t]['name']})", flow.FITS, {'fits': a['fits'], 'evidence': a['evidence']})
    print(s, 'seeded', n)
