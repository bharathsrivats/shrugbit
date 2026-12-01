"""Ridge (closed form) vs logistic regression as the tag scorer: risk-coverage on single-label spans, day one.
A closed-form solve is what can run in TypeScript on the user's machine in well under a second, and refits instantly after each tap."""
import sys, numpy as np, warnings
from sklearn.linear_model import LogisticRegression, Ridge
import lab
warnings.filterwarnings('ignore')
path = sys.argv[1] if len(sys.argv) > 1 else f'{lab.SP}/vec-v1-cls.json'
d = lab.load(path)
tags = d['tags']; tid = [t['id'] for t in tags]; classes = tid + ['none']; K = len(classes); cidx = {c: k for k, c in enumerate(classes)}
V = d['V']; N = len(V); stock_b = [s['bucket'] for s in d['stock']]
truth = [t if t else {'none'} for t in d['truth']]


def data():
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


X, y, w = data()
tot = {c: w[y == c].sum() for c in np.unique(y)}
wb = np.array([wi * (len(y) / (len(tot) * tot[yi])) for wi, yi in zip(w, y)])
single = [i for i in range(N) if len(truth[i]) == 1]
yt = np.array([cidx[next(iter(truth[i]))] for i in single])


def report(name, conf, pred):
    correct = (pred == yt).astype(float)
    order = np.argsort(-conf); c = np.cumsum(correct[order]) / np.arange(1, len(order) + 1); n = len(order)
    print(f"  {name:<34} acc {100 * correct.mean():5.1f}%   " + '  '.join(f"{int(cv * 100)}%: {100 * c[max(1, int(round(cv * n))) - 1]:.1f}" for cv in (0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8)))


print(f"{d['set']} prefix={d.get('prefix','')!r}; {len(single)} single-label spans; accuracy at coverage (day one: tag examples + stock only)")
for C in (1.0, 2.0, 5.0):
    lr = LogisticRegression(C=C, max_iter=5000).fit(X, y, sample_weight=wb)
    P = lr.predict_proba(V[single]); report(f'logistic C={C} (max prob)', P.max(1), P.argmax(1))
Y = np.zeros((len(y), K)); Y[np.arange(len(y)), y] = 1
for a in (0.3, 1.0, 3.0, 10.0):
    m = Ridge(alpha=a).fit(X, Y, sample_weight=wb)
    S = m.predict(V[single]); srt = np.sort(S, 1)
    report(f'ridge alpha={a} (top-2 margin)', srt[:, -1] - srt[:, -2], S.argmax(1))
    report(f'ridge alpha={a} (top score)', srt[:, -1], S.argmax(1))
