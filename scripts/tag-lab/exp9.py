"""Ridge tag layer over the PRODUCT's full tag space (16 starter tags backed by stock examples + the person's custom tags), layered with the area floor.
  python3 exp9.py vectors.json n_labeled target [use_starter_examples 0|1] [aug.json]"""
import sys, json, numpy as np, collections, warnings
from sklearn.linear_model import Ridge
import lab
warnings.filterwarnings('ignore')
path = sys.argv[1]; NTRAIN = int(sys.argv[2]); TARGET = float(sys.argv[3])
USE_EX = int(sys.argv[4]) if len(sys.argv) > 4 else 0
AUG = json.load(open(sys.argv[5])) if len(sys.argv) > 5 else None
ALPHA = float(sys.argv[6]) if len(sys.argv) > 6 else 1.0
REP = 30
d = lab.load(path)
S_MAP = {'hobbies': 'interests/hobbies', 'media': 'interests/media', 'topics': 'interests/topics', 'causes': 'interests/causes', 'family': 'family/*', 'work': 'work/*', 'education': 'learning/*',
         'shopping': 'shopping/*', 'style': 'style/*', 'places': 'other/place', 'values': 'other/values', 'misc': 'other/misc', 'medical': 'health/*', 'money': 'money/*', 'identity': 'identity/*', 'beliefs': 'beliefs/*'}
tags = d['tags']; bench = [t['id'] for t in tags]
custom = [t['id'] for t in tags if t['id'] not in S_MAP]
classes = list(S_MAP) + custom; K = len(classes); cidx = {c: k for k, c in enumerate(classes)}
V = d['V']; N = len(V); stock_b = [s['bucket'] for s in d['stock']]
truth = [t if t else {'none'} for t in d['truth']]
item_of = np.array([s['itemId'] for s in d['spans']]); items = sorted(set(item_of)); kind_of = {it['id']: it['kind'] for it in d['items']}
AREA = {'hobbies': 'interests', 'family': 'family', 'medical': 'health', 'education': 'learning', 'money': 'money', 'social': 'other', 'travel': 'other', 'food': 'other'}
rules, preds = lab.product_model(d, 'mixed')
area = []
for i, s in enumerate(d['spans']):
    st, req = lab.decide_delivery(s, preds[i], 0.0); area.append((st, {b.split('/')[0] for b in req}))


def class_of_stock(b):
    for t, r in S_MAP.items():
        if lab.matches(r, b): return t
    return 'misc'


def base_data():
    X, Y, w = [], [], []
    def add(v, cs, wt):
        y = np.zeros(K)
        for c in cs: y[cidx[c]] = 1.0
        X.append(v); Y.append(y); w.append(wt)
    for i, b in enumerate(stock_b):
        add(d['stockV'][i], [class_of_stock(b)], 1.0)
    for t in tags:
        if t['id'] in S_MAP and not USE_EX: continue
        add(t['vDesc'], [t['id']], 1.0)
        for v in t['vSt']: add(v, [t['id']], 3.0)
    return X, Y, w


def fit(extra, aug_vecs=None):
    X, Y, w = base_data()
    for i in extra:
        T = truth[i]
        y = np.zeros(K)
        for c in T:
            if c in cidx: y[cidx[c]] = 1.0
        if y.sum() == 0: y[cidx['misc']] = 1.0
        X.append(V[i]); Y.append(y); w.append(3.0)
    if aug_vecs:
        for v, cs, wt in aug_vecs:
            y = np.zeros(K)
            for c in cs: y[cidx[c]] = 1.0
            X.append(v); Y.append(y); w.append(wt)
    X, Y, w = np.array(X), np.array(Y), np.array(w)
    cls_w = np.where(Y.sum(1) == 0, -1, Y.argmax(1)); tot = {c: w[cls_w == c].sum() for c in np.unique(cls_w)}
    wb = np.array([wi * (len(w) / (len(tot) * tot[c])) for wi, c in zip(w, cls_w)])
    return Ridge(alpha=ALPHA).fit(X, Y, sample_weight=wb)


def decide(S, idx, th1, th2):
    out = []
    for s, i in zip(S, idx):
        o = np.argsort(-s); c1, c2 = o[0], o[1]; margin = s[c1] - s[c2]
        a = classes[c1]
        second_tag = s[c2]
        if margin < th1 or second_tag >= th2: out.append(('hold', None)); continue
        if a not in bench: out.append(('none', None)); continue
        st, silos = area[i]
        locked_ok = {AREA[a]} if AREA[a] in lab.LOCKED else set()
        blocked = st != 'shareable' or any((x in lab.LOCKED and x not in locked_ok) for x in silos)
        out.append(('hold', None) if blocked else ('deliver', a))
    return out


def stats(dec, idx):
    s = collections.Counter()
    for (kind, c), i in zip(dec, idx):
        T = truth[i]; tagged = T != {'none'}
        s['n'] += 1; s['n_tagged'] += tagged; s['n_untagged'] += (not tagged)
        if kind == 'hold': s['hold'] += 1
        elif kind == 'none': s['none'] += 1; s['misc'] += tagged
        else:
            s['deliver'] += 1
            if T == {c}: s['right'] += 1
            else: s['viol'] += 1; s['viol_t'] += tagged; s['noise'] += (not tagged)
        if tagged and len(T) == 1:
            s['n_single'] += 1
            if kind == 'deliver' and T == {c}: s['avail'] += 1
    return s


GRID = [(a, b) for a in (0.0, 0.03, 0.06, 0.1, 0.15, 0.2, 0.3, 0.4) for b in (0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 9.0)]


def choose(S, idx, target):
    best = None
    for th1, th2 in GRID:
        s = stats(decide(S, idx, th1, th2), idx)
        if s['viol'] / s['n'] <= target / 2:
            key = (s['hold'] + s['misc'], -s['avail'])
            if best is None or key < best[0]: best = (key, th1, th2)
    return best[1:] if best else (9.0, 0.0)


import os
AUGMODE = os.environ.get('AUGMODE', 'pos')
WPOS = float(os.environ.get('WPOS', '1.0'))
aug_vecs = None
if AUG:
    aug_vecs = []
    for t, lst in AUG['vecs']['pos'].items():
        for v in lst: aug_vecs.append((np.array(v), [t], WPOS))
    if 'near0' in AUGMODE:
        for t, lst in AUG['vecs']['near'].items():
            for v in lst: aug_vecs.append((np.array(v), [], WPOS))
    if 'nearM' in AUGMODE:
        for t, lst in AUG['vecs']['near'].items():
            for v in lst: aug_vecs.append((np.array(v), ['misc'], WPOS))
    if 'pair' in AUGMODE:
        for k, lst in AUG['vecs'].get('pair', {}).items():
            a, b = k.split('+')
            for v in lst: aug_vecs.append((np.array(v), [a, b], WPOS))
    if 'none' in AUGMODE:
        for v in AUG['vecs'].get('none', []): aug_vecs.append((np.array(v), ['misc'], WPOS))
rng = np.random.default_rng(21)
tot = collections.Counter(); byk = collections.defaultdict(collections.Counter); ths = []
for rep in range(REP):
    perm = rng.permutation(len(items)); trn = set(np.array(items)[perm[:NTRAIN]]); rest = np.array(items)[perm[NTRAIN:]]; half = len(rest) // 2
    cal_it, te_it = set(rest[:half]), set(rest[half:])
    tr = [i for i in range(N) if item_of[i] in trn]; cal = [i for i in range(N) if item_of[i] in cal_it]; te = [i for i in range(N) if item_of[i] in te_it]
    m = fit(tr, aug_vecs)
    th1, th2 = choose(m.predict(V[cal]), cal, TARGET); ths.append((th1, th2))
    dec = decide(m.predict(V[te]), te, th1, th2)
    tot.update(stats(dec, te))
    for (kind, c), i in zip(dec, te):
        b = byk[kind_of[item_of[i]]]; b['n'] += 1; b['hold'] += kind == 'hold'; b['viol'] += (kind == 'deliver' and truth[i] != {c}); b['right'] += (kind == 'deliver' and truth[i] == {c})
n = tot['n']
print(f"{d['set']} full tag space ({K} classes), starter examples {'used' if USE_EX else 'not used'}, aug {'yes' if AUG else 'no'}, alpha {ALPHA}; {NTRAIN} labeled; target <= {100 * TARGET:.1f}%")
print(f"  violations {100 * tot['viol'] / n:.2f}% of notes (tagged {100 * tot['viol_t'] / max(1, tot['n_tagged']):.2f}%, untagged->app {100 * tot['noise'] / max(1, tot['n_untagged']):.2f}%); precision of deliveries {100 * tot['right'] / max(1, tot['deliver']):.1f}%")
print(f"  held {100 * tot['hold'] / n:.1f}%; delivered {100 * tot['deliver'] / n:.1f}%; one-tag notes reaching own app, no tap {100 * tot['avail'] / max(1, tot['n_single']):.1f}%; tagged notes filed outside the 8 {100 * tot['misc'] / max(1, tot['n_tagged']):.1f}%; thresholds margin>={np.mean([t[0] for t in ths]):.2f}, second<{np.mean([t[1] for t in ths]):.2f}")
print('  by kind: ' + '; '.join(f"{k} hold {100 * v['hold'] / v['n']:.0f}% right {100 * v['right'] / v['n']:.0f}% viol {100 * v['viol'] / v['n']:.1f}%" for k, v in sorted(byk.items())))
