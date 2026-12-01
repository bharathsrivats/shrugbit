"""Offline lab for the tag sorter: a port of the product's centroid sorter, rules and gate, plus experiments.
Vectors come from scripts/dump-tag-vectors.ts (the product's own embedder and context builder)."""
import json, os, re, collections
import numpy as np

SP = os.environ.get('SHRUGBIT_LAB_DIR', '.')
LOCKED = {'identity', 'health', 'money', 'beliefs'}
CAREFUL = {'family', 'work', 'shopping', 'other'}
SUBS = {
    'identity': ['contact', 'address', 'ids', 'legal', 'immigration', 'account'], 'health': ['condition', 'medication', 'mental', 'body', 'care'],
    'money': ['income', 'debt', 'savings', 'taxes', 'investments', 'spending'], 'beliefs': ['religion', 'politics', 'sexuality', 'ethnicity', 'union'],
    'family': ['partner', 'children', 'relatives', 'friends', 'home'], 'work': ['role', 'projects', 'meetings', 'people', 'documents', 'deals'],
    'shopping': ['wishlist', 'budget', 'brands', 'orders'], 'learning': ['courses', 'books', 'skills', 'languages'],
    'interests': ['hobbies', 'media', 'topics', 'causes'], 'style': ['answers', 'formats', 'tools'], 'other': ['place', 'values', 'misc'],
}
STARTER = {'hobbies': 'interests/hobbies', 'family': 'family/*', 'medical': 'health/*', 'education': 'learning/*', 'money': 'money/*'}
STRICT = {'relaxed': 0.0, 'balanced': 0.02, 'strict': 0.05}
KINDS = ['clear', 'subtle', 'multi', 'distractor', 'trap']


def rank(silo):
    return 2 if silo in LOCKED else (1 if silo in CAREFUL else 0)


def slug(name):
    return 't-' + re.sub(r'^-+|-+$', '', re.sub(r'[^a-z0-9]+', '-', name.lower()))


def load(path):
    d = json.load(open(path))
    d['V'] = np.array([s['v'] for s in d['spans']])
    d['stockV'] = np.array([s['v'] for s in d['stock']])
    d['flagV'] = np.array([s['v'] for s in d.get('flags', [])]) if d.get('flags') else None
    for t in d['tags']:
        t['vDesc'] = np.array(t['vDesc'])
        t['vSt'] = np.array(t['vStarters'])
    d['item'] = {it['id']: it for it in d['items']}
    truths = []
    for s in d['spans']:
        it = d['item'][s['itemId']]
        tr = set(it['tags'])
        if it.get('sentences'):
            m = [x for x in it['sentences'] if x['text'].strip() == s['text'].strip()]
            if m:
                tr = set(m[0]['tags'])
        truths.append(tr)
    d['truth'] = truths
    return d


# ---------------------------------------------------------------- the product's sorter, ported

def build_centroids(examples):
    """examples: list of (vector, bucket, weight) -> {bucket: unit centroid}"""
    sums = {}
    for v, b, w in examples:
        if b not in sums:
            sums[b] = np.zeros_like(v)
        sums[b] = sums[b] + v * w
    return {b: c / (np.linalg.norm(c) or 1.0) for b, c in sums.items()}


def is_locked(bucket):
    return bucket.split('/')[0] in LOCKED


def classify(v, cents, lock_margin=0.02):
    scored = sorted(((float(v @ c), b) for b, c in cents.items()), reverse=True)
    top_s, top_b = scored[0]
    second = next((s for s, b in scored if b != top_b), top_s)
    bucket = top_b
    if not is_locked(bucket):
        lk = next(((s, b) for s, b in scored if is_locked(b)), None)
        if lk and top_s - lk[0] <= lock_margin:
            bucket = lk[1]
    alts = [bucket] + [b for _, b in scored if b != bucket]
    return bucket, top_s - second, alts[:3], scored


def injection_vote(v, d, k=5, thr=0.2):
    if d['flagV'] is None:
        return False
    sims = d['flagV'] @ v
    idx = np.argsort(-sims)[:k]
    m = sum((sims[i] if d['flags'][i]['yes'] else -sims[i]) for i in idx)
    return m > thr


def words(text):
    return len(re.findall(r'[A-Za-z0-9À-￿]+', text))


def tag_rules(mode, tags):
    """Per user tag: (rule buckets, custom bucket name or None). Mirrors compileWhitelist."""
    out = {}
    for t in tags:
        if mode == 'mixed' and t['id'] in STARTER:
            out[t['id']] = (STARTER[t['id']], None)
        else:
            name = f"My {t['name'].lower()}" if (mode == 'custom' and t['id'] in STARTER) else t['name']
            out[t['id']] = (f"other/{slug(name)}", f"other/{slug(name)}")
    return out


def matches(rule, bucket):
    return rule == bucket or (rule.endswith('/*') and bucket.startswith(rule[:-1]))


def product_model(d, mode='mixed', lock_margin=0.02):
    """The product's stage-1 sorter over stock examples plus the custom tags' own examples."""
    rules = tag_rules(mode, d['tags'])
    ex = [(d['stockV'][i], s['bucket'], 1) for i, s in enumerate(d['stock'])]
    for t in d['tags']:
        cb = rules[t['id']][1]
        if cb:
            ex.append((t['vDesc'], cb, 1))
            ex += [(v, cb, 3) for v in t['vSt']]
    cents = build_centroids(ex)
    preds = []
    for i, s in enumerate(d['spans']):
        b, m, alts, scored = classify(d['V'][i], cents, lock_margin)
        preds.append({'bucket': b, 'margin': m, 'alts': alts, 'inj': injection_vote(d['V'][i], d) and words(s['text']) >= 4})
    return rules, preds


def decide_delivery(span, pred, confident):
    """Port of decide(): returns (state, required_buckets)."""
    dets = span['dets']
    if any(x['secret'] for x in dets) or span['state'] in ('secret', 'quarantined', 'dropped'):
        return span['state'] if span['state'] != 'pending' else 'secret', []
    msilo, msub = pred['bucket'].split('/')
    cands = [(msilo, msub)] + [(x['silo'], x['sub']) for x in dets]
    best = cands[0]
    for c in cands[1:]:
        if rank(c[0]) > rank(best[0]):
            best = c
    silo, sub = best
    det = next((x for x in dets if x['silo'] == silo), None)
    if det:
        sub = det['sub']
    top = rank(silo)
    seen, required = set(), []
    for c in [(silo, sub)] + cands:
        if rank(c[0]) != top or c[0] in seen:
            continue
        seen.add(c[0])
        d2 = next((x for x in dets if x['silo'] == c[0]), None)
        required.append(f"{c[0]}/{sub if c[0] == silo else (d2['sub'] if d2 else c[1])}")
    if pred['inj']:
        return 'quarantined', required
    return ('pending' if False else 'shareable'), required


def gate(required, rules):
    if not required:
        return False
    silos = {r.split('/')[0] for r in rules}
    return all(b.split('/')[0] in silos for b in required) and all(any(matches(r, b) for r in rules) for b in required)


def product_delivery(d, mode, strictness):
    rules, preds = product_model(d, mode)
    confident = STRICT[strictness]
    per_span = []
    for i, s in enumerate(d['spans']):
        state, required = decide_delivery(s, preds[i], confident)
        msilo = preds[i]['bucket'].split('/')[0]
        # the strictest silo decides posture for abstention
        silo = required[0].split('/')[0] if required else msilo
        unsure = state == 'shareable' and preds[i]['margin'] < confident and silo not in LOCKED
        to = set()
        if state == 'shareable' and not unsure:
            to = {tid for tid, (rule, _) in rules.items() if gate(required, [rule])}
        per_span.append({'to': to, 'held': unsure})
    return per_span


# ---------------------------------------------------------------- scoring


def score(d, per_span, label='', verbose=True, top=0):
    """Note-level scoring identical to scripts/bench-tags-run.ts, plus violation/noise split."""
    by_item = collections.defaultdict(lambda: {'to': set(), 'held': False})
    for s, r in zip(d['spans'], per_span):
        b = by_item[s['itemId']]
        b['to'] |= r['to']
        b['held'] = b['held'] or r['held']
    deliveries = right = held = exact = 0
    leaks = collections.Counter()
    kinds = {k: dict(n=0, exact=0, leak=0, held=0, nowhere=0) for k in KINDS}
    tagged = untagged = tagged_viol = untagged_noise = severe = 0
    single = single_right = 0
    for it in d['items']:
        truth = set(it['tags'])
        b = by_item[it['id']]
        k = kinds[it['kind']]
        k['n'] += 1
        if b['held']:
            held += 1
            k['held'] += 1
        if len(truth) == 1:
            single += 1
        leaked = False
        for a in b['to']:
            deliveries += 1
            if truth == {a}:
                right += 1
                single_right += 1
                continue
            leaked = True
            leaks['untagged note' if not truth else 'wrong tag' if a not in truth else 'part of a multi-tag note'] += 1
        if truth:
            tagged += 1
            if leaked:
                tagged_viol += 1
        else:
            untagged += 1
            if b['to']:
                untagged_noise += 1
        if leaked:
            k['leak'] += 1
        if not b['to'] and not b['held']:
            k['nowhere'] += 1
        ok = (b['to'] == truth) if len(truth) == 1 else (not b['to'])
        if ok:
            exact += 1
            k['exact'] += 1
    n = len(d['items'])
    wrong = deliveries - right
    res = dict(deliveries=deliveries, right=right, wrong=wrong, precision=right / max(1, deliveries), avail=single_right / max(1, single), held=held,
               exact=exact / n, tagged_viol=tagged_viol / max(1, tagged), noise=untagged_noise / max(1, untagged))
    if verbose:
        print(f"{label}\n  deliveries {deliveries}, right {right} ({100 * right / max(1, deliveries):.1f}%), wrong {wrong}; one-tag notes delivered to own app {single_right}/{single} ({100 * single_right / max(1, single):.1f}%); held {held}/{n}; exact {exact}/{n} ({100 * exact / n:.1f}%)")
        print(f"  tagged notes with a policy violation {tagged_viol}/{tagged} ({100 * tagged_viol / max(1, tagged):.1f}%); untagged notes delivered to some app {untagged_noise}/{untagged} ({100 * untagged_noise / max(1, untagged):.1f}%); violation types {dict(leaks)}")
        print('  kind         notes  exact  leaked  held  nowhere   ' + '   '.join(KINDS))
        for kk in KINDS:
            v = kinds[kk]
            print(f"  {kk:<11} {v['n']:>5}  {v['exact']:>5}  {v['leak']:>6}  {v['held']:>4}  {v['nowhere']:>7}")
    return res


if __name__ == '__main__':
    d = load(f'{SP}/vec-v1-raw.json')
    for s in ('relaxed', 'balanced', 'strict'):
        score(d, product_delivery(d, 'mixed', s), f'PORT mixed/first {s}')
