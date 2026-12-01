"""Conformal set-valued tagging on top of a logistic-regression scorer, with an explicit "none" class.
Safety argument: a sentence reaches an app only when its predicted set is exactly that app's tag, so a violation needs a TRUE tag
to be missing from the set. Split-conformal calibration bounds that miss rate by alpha (marginal, if the calibration sentences look like
future ones). What the scorer's quality changes is only how many sentences must be held for a tap."""
import sys, numpy as np, collections
from sklearn.linear_model import LogisticRegression
import lab

path = sys.argv[1] if len(sys.argv) > 1 else f'{lab.SP}/vec-v1-raw.json'
C_REG = float(sys.argv[2]) if len(sys.argv) > 2 else 2.0
d = lab.load(path)
tags = d['tags']
tid = [t['id'] for t in tags]
classes = tid + ['none']
V = d['V']
N = len(V)
stock_b = [s['bucket'] for s in d['stock']]
MAP = lab.STARTER


def unit(x):
    return x / (np.linalg.norm(x) or 1)


def backs(t):
    r = MAP.get(t['id'])
    return [i for i, b in enumerate(stock_b) if r and lab.matches(r, b)]


all_backed = sorted({i for t in tags for i in backs(t)})
bg = [i for i in range(len(stock_b)) if i not in all_backed]
P7 = {t['id']: np.vstack([t['vDesc'][None, :], t['vSt']]) for t in tags}


def fit_scores(reg=C_REG):
    P = np.zeros((N, len(classes)))
    for k, c in enumerate(classes):
        if c == 'none':
            pos = d['stockV'][bg]
            neg = np.vstack([P7[u] for u in tid] + [d['stockV'][all_backed]])
        else:
            t = next(x for x in tags if x['id'] == c)
            sup = backs(t)
            pos = np.vstack([P7[c], d['stockV'][sup]]) if sup else P7[c]
            negidx = [i for i in range(len(stock_b)) if i not in sup]
            neg = np.vstack([P7[u] for u in tid if u != c] + [d['stockV'][negidx]])
        X = np.vstack([pos, neg])
        y = np.r_[np.ones(len(pos)), np.zeros(len(neg))]
        lr = LogisticRegression(C=reg, class_weight='balanced', max_iter=3000).fit(X, y)
        P[:, k] = lr.predict_proba(V)[:, 1]
    return P


P = fit_scores()
truth = [t if t else {'none'} for t in d['truth']]
item_of = np.array([s['itemId'] for s in d['spans']])
items = sorted(set(item_of))
cidx = {c: k for k, c in enumerate(classes)}


def nonconf(i):
    return max(1 - P[i, cidx[c]] for c in truth[i])


def run(alpha, mode, rng, cal_frac=0.5, cal_n=None):
    perm = rng.permutation(len(items))
    ncal = int(len(items) * cal_frac) if cal_n is None else cal_n
    cal_items = set(np.array(items)[perm[:ncal]])
    cal = [i for i in range(N) if item_of[i] in cal_items]
    test = [i for i in range(N) if item_of[i] not in cal_items]
    if mode == 'global':
        s = np.sort([nonconf(i) for i in cal])
        k = int(np.ceil((len(s) + 1) * (1 - alpha))) - 1
        q = {c: (s[min(k, len(s) - 1)] if k < len(s) else 1.0) for c in classes}
    else:  # class-conditional: each class gets its own threshold from its own positives (falls back to the global one when too few)
        sg = np.sort([nonconf(i) for i in cal]); kg = min(int(np.ceil((len(sg) + 1) * (1 - alpha))) - 1, len(sg) - 1)
        q = {}
        for c in classes:
            ns = np.sort([1 - P[i, cidx[c]] for i in cal if c in truth[i]])
            k = int(np.ceil((len(ns) + 1) * (1 - alpha))) - 1
            q[c] = ns[k] if len(ns) and k < len(ns) else (1.0 if len(ns) else sg[kg])
    res = collections.Counter()
    for i in test:
        S = {c for c in classes if 1 - P[i, cidx[c]] <= q[c]}
        T = truth[i]
        tg = S - {'none'}
        if len(tg) == 1 and 'none' not in S:
            a = next(iter(tg))
            res['delivered'] += 1
            if T == {a}:
                res['right'] += 1
            else:
                res['violation'] += 1
                res['viol_tagged' if T != {'none'} else 'noise'] += 1
        elif S == {'none'}:
            res['none_only'] += 1
            if T != {'none'}:
                res['missed_tag_to_misc'] += 1
        else:
            res['held'] += 1
        res['n'] += 1
        if T != {'none'}:
            res['n_tagged'] += 1
            if len(T) == 1:
                res['n_single'] += 1
                if S - {'none'} == T and 'none' not in S:
                    res['avail'] += 1
        else:
            res['n_untagged'] += 1
        res['size'] += len(S)
        res['covered'] += T <= S
    return res


rng = np.random.default_rng(7)
print(f"{d['set']} C={C_REG}; 8 tags + none; {N} sentences; LR one-vs-rest probabilities (trained only on tag examples + stock)")
print('mode         alpha  covered  violations(tagged)  noise(untagged)  delivered  right%   held%  availability  avg set   none->misc(missed tag)')
for mode in ('global', 'class'):
    for alpha in (0.10, 0.05, 0.02, 0.01):
        tot = collections.Counter()
        for rep in range(40):
            tot += run(alpha, mode, rng)
        n = tot['n']
        print(f"{mode:<11} {alpha:>6.2f}  {100 * tot['covered'] / n:>6.1f}%  {100 * tot['viol_tagged'] / max(1, tot['n_tagged']):>9.1f}% of tagged  {100 * tot['noise'] / max(1, tot['n_untagged']):>9.1f}% of untagged  {tot['delivered'] / 40:>8.1f}  {100 * tot['right'] / max(1, tot['delivered']):>6.1f}  {100 * tot['held'] / n:>6.1f}  {100 * tot['avail'] / max(1, tot['n_single']):>10.1f}%  {tot['size'] / n:>7.2f}   {100 * tot['missed_tag_to_misc'] / max(1, tot['n_tagged']):>6.1f}%")
