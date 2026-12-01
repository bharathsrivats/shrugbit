"""Feature variants for the ridge tag scorer, day one: accuracy at coverage on single-label spans (same protocol as exp6)."""
import numpy as np, warnings
from sklearn.linear_model import Ridge
import lab
warnings.filterwarnings('ignore')
D = {k: lab.load(f'{lab.SP}/vec-v1-{k}.json') for k in ('raw', 'cls', 'sim', 'clu')}
base = D['cls']
tags = base['tags']; tid = [t['id'] for t in tags]; classes = tid + ['none']; K = len(classes); cidx = {c: k for k, c in enumerate(classes)}
N = len(base['V']); stock_b = [s['bucket'] for s in base['stock']]
truth = [t if t else {'none'} for t in base['truth']]
single = [i for i in range(N) if len(truth[i]) == 1]
yt = np.array([cidx[next(iter(truth[i]))] for i in single])


def build(keys):
    def cat(f):
        return np.hstack([f(D[k]) for k in keys]) / np.sqrt(len(keys))
    X, y, w = [], [], []
    backed = set()
    sv = cat(lambda d: d['stockV'])
    for ti, t in enumerate(tags):
        dsc = cat(lambda d: d['tags'][ti]['vDesc'][None, :])[0]
        sts = cat(lambda d: d['tags'][ti]['vSt'])
        X.append(dsc); y.append(cidx[t['id']]); w.append(1.0)
        for v in sts:
            X.append(v); y.append(cidx[t['id']]); w.append(3.0)
        r = lab.STARTER.get(t['id'])
        for i, b in enumerate(stock_b):
            if r and lab.matches(r, b):
                X.append(sv[i]); y.append(cidx[t['id']]); w.append(1.0); backed.add(i)
    for i in range(len(stock_b)):
        if i not in backed:
            X.append(sv[i]); y.append(cidx['none']); w.append(1.0)
    return np.array(X), np.array(y), np.array(w), cat(lambda d: d['V'])


def run(keys, alpha):
    X, y, w, V = build(keys)
    tot = {c: w[y == c].sum() for c in np.unique(y)}
    wb = np.array([wi * (len(y) / (len(tot) * tot[yi])) for wi, yi in zip(w, y)])
    Y = np.zeros((len(y), K)); Y[np.arange(len(y)), y] = 1
    S = Ridge(alpha=alpha).fit(X, Y, sample_weight=wb).predict(V[single]); srt = np.sort(S, 1)
    conf = srt[:, -1] - srt[:, -2]; correct = (S.argmax(1) == yt).astype(float)
    o = np.argsort(-conf); c = np.cumsum(correct[o]) / np.arange(1, len(o) + 1); n = len(o)
    print(f"  {'+'.join(keys):<16} alpha={alpha:<4} acc {100 * correct.mean():5.1f}%   " + '  '.join(f"{int(cv * 100)}%: {100 * c[max(1, int(round(cv * n))) - 1]:.1f}" for cv in (0.3, 0.4, 0.5, 0.6, 0.7, 0.8)))


for keys in (['raw'], ['cls'], ['sim'], ['clu'], ['cls', 'clu'], ['cls', 'sim'], ['cls', 'clu', 'sim'], ['raw', 'cls', 'clu']):
    for a in (0.5, 1.0, 2.0):
        run(keys, a)
