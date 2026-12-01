"""Risk-coverage: among the notes a classifier is MOST sure about, how often is it right? Single-label notes only (one tag or none).
Compares the current centroid+margin sorter with multinomial logistic regression, trained on tag examples + stock (+ n labeled notes)."""
import sys, numpy as np
from sklearn.linear_model import LogisticRegression
import lab

path = sys.argv[1] if len(sys.argv) > 1 else f'{lab.SP}/vec-v1-cls.json'
NTRAIN = int(sys.argv[2]) if len(sys.argv) > 2 else 0
C = float(sys.argv[3]) if len(sys.argv) > 3 else 2.0
d = lab.load(path)
tags = d['tags']
tid = [t['id'] for t in tags]
classes = tid + ['none']
cidx = {c: k for k, c in enumerate(classes)}
V = d['V']; N = len(V)
stock_b = [s['bucket'] for s in d['stock']]
truth = [t if t else {'none'} for t in d['truth']]
item_of = np.array([s['itemId'] for s in d['spans']])
items = sorted(set(item_of))


def base_training():
    X, y, w = [], [], []
    backed = set()
    for t in tags:
        X.append(t['vDesc']); y.append(cidx[t['id']]); w.append(1.0)
        for v in t['vSt']:
            X.append(v); y.append(cidx[t['id']]); w.append(3.0)
        r = lab.STARTER.get(t['id'])
        for i, b in enumerate(stock_b):
            if r and lab.matches(r, b):
                X.append(d['stockV'][i]); y.append(cidx[t['id']]); w.append(1.0); backed.add(i)
    for i in range(len(stock_b)):
        if i not in backed:
            X.append(d['stockV'][i]); y.append(cidx['none']); w.append(1.0)
    return np.array(X), np.array(y), np.array(w)


def fit(extra):
    X, y, w = base_training()
    if extra:
        for i in extra:
            T = truth[i]
            if len(T) == 1:
                X = np.vstack([X, V[i]]); y = np.r_[y, cidx[next(iter(T))]]; w = np.r_[w, 3.0]
    # balance classes by total weight so 'none' (hundreds of stock sentences) does not swamp the tags
    tot = {c: w[y == c].sum() for c in np.unique(y)}
    wb = np.array([wi * (len(y) / (len(tot) * tot[yi])) for wi, yi in zip(w, y)])
    return LogisticRegression(C=C, max_iter=5000).fit(X, y, sample_weight=wb)


def curve(conf, correct, label):
    order = np.argsort(-conf)
    c = np.cumsum(correct[order]) / np.arange(1, len(order) + 1)
    n = len(order)
    pts = []
    for cov in (0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 1.0):
        k = max(1, int(round(cov * n)))
        pts.append(f"{int(cov * 100)}%: {100 * c[k - 1]:.1f}")
    print(f"  {label:<26}" + '  '.join(pts))


rng = np.random.default_rng(3)
single = [i for i in range(N) if len(truth[i]) == 1]
print(f"{d['set']} prefix={d.get('prefix','')!r}, C={C}, trained with {NTRAIN} labeled notes; evaluated on single-label spans (accuracy at coverage)")
print(f"  {'':<26}" + '  '.join(f"{int(c * 100)}%:" .ljust(6) for c in (0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 1.0)))
acc_all = {'softmax': [], 'centroid': []}
for rep in range(15 if NTRAIN else 1):
    perm = rng.permutation(len(items))
    tr_items = set(np.array(items)[perm[:NTRAIN]])
    tr = [i for i in range(N) if item_of[i] in tr_items]
    te = [i for i in single if item_of[i] not in tr_items]
    m = fit(tr)
    P = m.predict_proba(V[te])
    pred = m.classes_[P.argmax(1)]
    y = np.array([cidx[next(iter(truth[i]))] for i in te])
    correct = (pred == y).astype(float)
    srt = np.sort(P, 1)
    if rep == 0:
        print(f"  top-1 accuracy over {len(te)} spans: {100 * correct.mean():.1f}%")
    acc_all['softmax'].append((P.max(1), correct))
    acc_all['centroid'].append((None, None))
    if rep == 0:
        curve(srt[:, -1], correct, 'softmax max prob')
        curve(srt[:, -1] - srt[:, -2], correct, 'softmax top-2 margin')
        # the product's centroid + margin, same spans
        rules, preds = lab.product_model(d, 'mixed')
        cb = np.array([1.0 if (lab.matches(lab.STARTER.get(next(iter(truth[i])), 'zz'), preds[i]['bucket']) or (next(iter(truth[i])) == 'none' and False)) else 0.0 for i in te])
        # for the 3 custom tags the product's bucket is other/t-*; map by tag name
        custom = {t['id']: f"other/{lab.slug(t['name'])}" for t in tags if t['id'] not in lab.STARTER}
        cb = np.array([1.0 if (preds[i]['bucket'] == custom.get(next(iter(truth[i])), '') or lab.matches(lab.STARTER.get(next(iter(truth[i])), 'zz'), preds[i]['bucket'])) else 0.0 for i in te])
        curve(np.array([preds[i]['margin'] for i in te]), cb, 'product centroid margin')
if NTRAIN:
    # average across repeats for the softmax max-prob curve
    res = []
    for conf, correct in acc_all['softmax']:
        order = np.argsort(-conf); c = np.cumsum(correct[order]) / np.arange(1, len(order) + 1); n = len(order)
        res.append([c[max(1, int(round(cov * n))) - 1] for cov in (0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 1.0)])
    print(f"  {'softmax max prob (avg 15)':<26}" + '  '.join(f"{int(c * 100)}%: {100 * v:.1f}" for c, v in zip((0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 1.0), np.mean(res, 0))))
