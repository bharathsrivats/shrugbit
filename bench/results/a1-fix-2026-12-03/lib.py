"""Shared reading of stored files for the A1 fix record (no model runs here)."""
import json, os
HERE = os.path.dirname(os.path.abspath(__file__)); RES = os.path.join(HERE, '..')
norm = lambda s: ' '.join(str(s or '').split()).lower()
STORED = {  # set: (probe, waiting, first-guess answers, second-guess answers), all qwen3:14b, as measured before 3 December's change
    'v10': ('helper-blind-v10-2026-12-02/probe-shipped-v10.json', 'helper-blind-v10-2026-12-02/waiting-v10.json', 'helper-blind-v10-2026-12-02/raw/v10-qwen3-14b-verify+strict+title.json', 'helper-tune-2026-12-03/raw2/v10-qwen3-14b-second.json'),
    'v11': ('helper-blind-v11-2026-12-03/probe-shipped-v11.json', 'helper-blind-v11-2026-12-03/waiting-v11.json', 'helper-blind-v11-2026-12-03/raw/v11-qwen3-14b-verify+strict+title.json', 'helper-blind-v11-2026-12-03/raw2/v11-qwen3-14b-second.json'),
    'v12a': ('a1-shipped-flow-2026-12-03/probe-v12a.json', 'a1-shipped-flow-2026-12-03/waiting-v12a.json', 'a1-shipped-flow-2026-12-03/raw/v12a-qwen3-14b-verify+strict+title.json', 'a1-shipped-flow-2026-12-03/raw2/v12a-qwen3-14b-second.json'),
}
def kept(a, text):
    ev = norm(a.get('evidence')); return a.get('fits') is True and len(ev) >= 3 and ev in norm(text)
def stored(s):
    p, w, f, g = (os.path.join(RES, x) for x in STORED[s])
    P = json.load(open(p)); W = json.load(open(w)); F = json.load(open(f)); G = json.load(open(g))
    rows = W['rows']; users = set(W['userTags']); held = [i for i, r in enumerate(rows) if r['held']]
    out = []
    for k, i in enumerate(held):
        r = rows[i]; fa = F['answers'][k]; ga = G['answers'][k] if k < len(G['answers']) else {}
        assert fa.get('id') == r['id']
        first = r['top'][0] if r['top'][0] in users else None
        tag = None; via = None
        if first and not fa.get('skipped') and kept(fa, r['text']): tag, via = first, 'first'
        elif ga.get('tag') and kept(ga, r['text']): tag, via = ga['tag'], 'second'
        out.append({'i': i, 'row': r, 'probe': P['rows'][i], 'first': first, 'fa': fa, 'ga': ga, 'tag': tag, 'via': via})
    return {'P': P, 'W': W, 'rows': rows, 'users': users, 'held': out, 'sysF': F.get('system'), 'sysG': G.get('system_last')}
