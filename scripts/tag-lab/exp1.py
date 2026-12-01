"""How separable are the eight tags, per scorer, per tag, per kind? Uses only each tag's own examples plus stock examples (no test items)."""
import sys, numpy as np
from sklearn.metrics import roc_auc_score
from sklearn.linear_model import LogisticRegression
import lab

path = sys.argv[1] if len(sys.argv) > 1 else f'{lab.SP}/vec-v1-raw.json'
d = lab.load(path)
tags = d['tags']
tid = [t['id'] for t in tags]
V = d['V']
stock_b = [s['bucket'] for s in d['stock']]
MAP = lab.STARTER  # tag -> built-in bucket rule that backs it (5 of 8)


def support(t):
    r = MAP.get(t['id'])
    return [i for i, b in enumerate(stock_b) if r and lab.matches(r, b)]


def pos7(t):
    return np.vstack([t['vDesc'][None, :], t['vSt']])


def unit(x):
    return x / (np.linalg.norm(x) or 1)


def cent(P, w=None):
    w = np.ones(len(P)) if w is None else np.array(w)
    return unit((P * w[:, None]).sum(0))


def scorers(t):
    P7 = pos7(t)
    sup = support(t)
    S = d['stockV'][sup] if sup else np.zeros((0, V.shape[1]))
    out = {}
    out['cent7'] = V @ cent(P7, [1] + [3] * 6)
    out['max7'] = (V @ P7.T).max(1)
    out['top2_7'] = np.sort(V @ P7.T, 1)[:, -2:].mean(1)
    if len(S):
        out['stockcent'] = V @ cent(S)
        out['cent7+stock'] = V @ cent(np.vstack([P7, S]), [1] + [3] * 6 + [1] * len(S))
        out['maxstock+7'] = (V @ np.vstack([P7, S]).T).max(1)
    else:
        out['stockcent'] = out['cent7+stock'] = out['maxstock+7'] = np.full(len(V), np.nan)
    # contrastive: closeness to this tag's examples minus closeness to the closest competing example
    others = np.vstack([pos7(u) for u in tags if u['id'] != t['id']])
    bg_idx = [i for i, b in enumerate(stock_b) if not any(lab.matches(r, b) for tt, r in MAP.items() if tt == t['id'])]
    comp = np.vstack([others, d['stockV'][bg_idx]])
    pos = np.vstack([P7, S]) if len(S) else P7
    out['contrast'] = (V @ pos.T).max(1) - (V @ comp.T).max(1)
    # logistic regression: positives vs everything else, balanced
    X = np.vstack([pos, comp])
    y = np.r_[np.ones(len(pos)), np.zeros(len(comp))]
    lr = LogisticRegression(C=2.0, class_weight='balanced', max_iter=2000).fit(X, y)
    out['lr'] = lr.decision_function(V)
    return out


def fpr_at_recall(s, y, rec):
    pos = np.sort(s[y == 1])
    if not len(pos):
        return np.nan
    thr = pos[int(np.floor((1 - rec) * len(pos)))] if rec < 1 else pos[0]
    return float(((s[y == 0] >= thr).mean()))


rows = {}
for t in tags:
    y = np.array([1 if t['id'] in tr else 0 for tr in d['truth']])
    sc = scorers(t)
    for name, s in sc.items():
        if np.isnan(s).any():
            continue
        rows.setdefault(name, []).append((t['id'], roc_auc_score(y, s), fpr_at_recall(s, y, 0.95), fpr_at_recall(s, y, 0.99), int(y.sum())))

print(f"set {d['set']}, model {d['model']}, prefix {d.get('prefix','')!r}; {len(V)} sentences, positives per tag: " + ', '.join(f"{t['id']}={sum(1 for tr in d['truth'] if t['id'] in tr)}" for t in tags))
print(f"{'scorer':<14}" + ''.join(f"{i[:9]:>10}" for i in tid) + '    mean AUC   FPR@95%rec  FPR@99%rec')
for name, r in rows.items():
    byt = {a: (au, f95, f99) for a, au, f95, f99, n in r}
    line = f"{name:<14}" + ''.join(f"{byt[i][0]:>10.3f}" if i in byt else f"{'-':>10}" for i in tid)
    au = np.mean([x[1] for x in r]); f95 = np.mean([x[2] for x in r]); f99 = np.mean([x[3] for x in r])
    print(line + f"    {au:>8.3f}   {f95:>9.3f}   {f99:>9.3f}   (over {len(r)} tags)")
