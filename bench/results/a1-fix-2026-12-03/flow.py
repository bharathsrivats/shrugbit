"""The helper's questions for one set, as the product asks them (src/connect/helper.ts), with every lever of 3 December 2026 as a
separate stored answer. Every answer is kept in cache-qwen3-14b.jsonl by the exact words asked, so a question already answered (the
stored runs of v10, v11, v12a and the stopped run of v12b are seeded by seed.py) is never asked again. --dry asks nothing and
reports what is missing.

  python3 flow.py <set> <waiting-<set>.json> <locked: comma list | @sweep.log | =area-choice.json> <out.json> [--eligible product|sign|all] [--probe probe.json] [--dry] [--levers guard,builtin,look,rival]

Which sentences are asked about (--eligible):
  product  exactly the sentences the product's helper may ask about (helperCandidates, stored in the probe by bench-tags-run.ts): the
           caretaker's checks (no locked area in or near the sentence or among the area sorter's guesses, not waiting on its area,
           not placed by the model alone for a narrower reader) and no locked-area tag among the tag sorter's three best.
  sign     every waiting sentence whose first guess is an everyday tag, with no locked-area tag among the three best (the default).
  all      every waiting sentence whose first guess is an everyday tag: what the records of 2 and 3 December measured. It shows what
           the model's answers do on a larger sample; the product asks about far fewer.
First guess; second guess only when the first is turned down. Levers:
  builtin  the first guess is a built-in class and a tag of the person's sits second or third: that tag is asked about.
  look     second look, only after every guess was turned down: "which one of these candidates, or none", offered only when it names
           a tag that was turned down, with words of the sentence.
  rival    the first guess asked again with the runner-up named instead of "another of their tags" (only where it was turned down).
  guard2   for every offer: which tags, or protected matters, does the sentence mention at all (a list)? It passes only when the list
           holds nothing but the offered tag.
  guard    for every offer: does the sentence also carry a second subject (another tag, or a protected matter)?
"""
import json, sys, os, re, time, hashlib, urllib.request, collections
HERE = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.join(HERE, '..', '..', '..')
MODEL = 'qwen3:14b'; CACHE = os.path.join(HERE, 'cache-qwen3-14b.jsonl')
norm = lambda s: ' '.join(str(s or '').split()).lower()
SENSITIVE_CLASSES = {'starter:medical', 'starter:money', 'starter:identity', 'starter:beliefs'}

SYS0 = ('You check one suggestion for one person who sorts the sentences of their own notes into their own tags. Use only the tag descriptions and the examples they wrote. '
        'You are given a TARGET sentence and ONE suggested tag. Answer "fits": true only if the TARGET sentence itself is clearly about that tag as the person describes it, and not better described by another of their tags. '
        'The tags are about this person\'s own life. Answer false when the TARGET is about someone outside the person\'s own household and work (a neighbour, a stranger, somebody else\'s trouble), when it is a bare fragment, number or date whose topic is not in its own words, or when it only borrows the tag\'s words for something else. '
        'In "evidence", copy the exact words of the TARGET sentence that show it. '
        'If you are unsure, or no words of the TARGET show it, answer false.\nThe person\'s tags:\n')
FITS = {'type': 'object', 'properties': {'fits': {'type': 'boolean'}, 'evidence': {'type': 'string'}}, 'required': ['fits', 'evidence']}
# The two-topic guard (helper.ts, helperAlsoSystem): word for word.
ALSO0 = ('You check one sentence for one person who sorts the sentences of their own notes into their own tags. One tag was already suggested for the TARGET sentence. '
         'Say whether the TARGET sentence itself is ALSO about a second, separate subject: another of the person\'s tags listed below, or a matter of health, money or debt, legal or identity papers, religion or politics. '
         'A second subject counts only when words of the TARGET sentence itself show it: another person, matter, cost or duty that belongs under another tag or is one of those protected matters. The sentences before and after do not count. '
         'In "other", give the id of the other tag, or "private" for a protected matter that is not one of the tags, or "none". In "evidence", copy the exact words of the TARGET that show the second subject, or leave it empty for "none". '
         'If you are unsure whether there is a second subject, do not answer "none".\nThe person\'s tags:\n')
# The guard's second wording (development only until measured): every subject the sentence mentions, listed.
MENTIONS0 = ('You read one sentence from one person\'s own notes. Below are the person\'s tags. In "mentions", list EVERY tag whose subject is mentioned in the TARGET sentence, even briefly or in passing: '
             'a person the tag is about, a thing, a place, a duty or a matter it covers. '
             'Also list "money" if the TARGET mentions paying, a cost, a price, a fee, a debt, wages, or not being able to afford something; "health" if it mentions an illness, a symptom, a medicine, a doctor, or anyone\'s body or sleep; '
             '"legal" if it mentions courts, visas, identity papers or a dispute; "beliefs" if it mentions religion or politics. '
             'Use only the words of the TARGET sentence itself; the sentences before and after do not count. List each one once. If nothing is mentioned, answer an empty list.\nThe person\'s tags:\n')
PROTECTED = ['money', 'health', 'legal', 'beliefs']
LOOK0 = ('You sort one sentence for one person who files the sentences of their own notes under their own tags. Use only the tag descriptions and the examples they wrote. '
         'You are given a TARGET sentence and a short list of CANDIDATE tags. In "pick", name the ONE candidate the TARGET sentence itself is clearly about, as the person describes that tag, or "none". '
         'Answer "none" when the TARGET is about someone outside the person\'s own household and work, when it is a bare fragment, number or date whose topic is not in its own words, when it fits two candidates equally, or when you are unsure. '
         'In "evidence", copy the exact words of the TARGET sentence that show it.\nThe person\'s tags:\n')

_cache = {}
if os.path.exists(CACHE):
    for line in open(CACHE):
        if line.strip(): k, v = json.loads(line); _cache[k] = v
def key(system, user, schema): return hashlib.sha256(json.dumps([MODEL, system, user, schema], sort_keys=True, ensure_ascii=False).encode()).hexdigest()
def put(system, user, schema, answer):
    k = key(system, user, schema)
    if k in _cache: return False
    _cache[k] = answer
    with open(CACHE, 'a') as f: f.write(json.dumps([k, answer], ensure_ascii=False) + '\n')
    return True
STAT = collections.Counter()
def ask(system, user, schema, dry):
    k = key(system, user, schema)
    if k in _cache: STAT['cached'] += 1; return _cache[k]
    if dry: STAT['missing'] += 1; return None
    body = {'model': MODEL, 'stream': False, 'format': schema, 'think': False, 'options': {'temperature': 0, 'num_ctx': 4096, 'num_predict': 300}, 'keep_alive': '20m',   # 300 tokens at most, as the product asks (a runaway answer is no answer)
            'messages': [{'role': 'system', 'content': system}, {'role': 'user', 'content': user}]}
    q = urllib.request.Request('http://127.0.0.1:11434/api/chat', json.dumps(body).encode(), {'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(q, timeout=120) as f: a = json.loads(json.load(f)['message']['content'])
    except Exception as e:
        STAT['failed'] += 1; return {'error': str(e)[:80]}
    STAT['asked'] += 1; put(system, user, schema, a)
    if STAT['asked'] % 25 == 0: print(' asked', STAT['asked'], round(time.time() - T0), 's', flush=True)
    return a
T0 = time.time()

def load(SET, waiting):
    W = json.load(open(waiting)); S = json.load(open(os.path.join(REPO, 'bench', 'sets', f'tags-{SET}.json')))
    tags = {t['id']: t for t in S['tags']}; rows = W['rows']; users = set(W['userTags'])
    bynote = collections.defaultdict(list)
    for i, r in enumerate(rows): bynote[r['note']].append(i)
    def ctx(i):
        r = rows[i]; ids = bynote[r['note']]; k = ids.index(i)
        prev = rows[ids[k - 1]]['text'] if k > 0 else '(none)'; nxt = rows[ids[k + 1]]['text'] if k + 1 < len(ids) else '(none)'
        return f"Note title: {r['title']}\nSentence before: {prev}\nTARGET sentence: {r['text']}\nSentence after: {nxt}"
    line = lambda i: f"- {i}: {tags[i]['name']}. {tags[i]['description']} Examples the person wrote: " + ' | '.join(tags[i]['starters'][:4])
    return tags, rows, users, ctx, line

def kept(a, text):
    if not a or a.get('error'): return False
    ev = norm(a.get('evidence')); return a.get('fits') is True and len(ev) >= 3 and ev in norm(text)

def locked_of(spec, SET, users):
    if spec.startswith('@'):
        log = open(spec[1:]).read()
        return {k for k, a in re.findall(r'\b([a-z0-9]+)=([a-z]+)/', log) if a in ('health', 'money', 'identity', 'beliefs')} & users
    if spec.startswith('='): return {t['id'] for t in json.load(open(spec[1:]))[SET] if t['locked']}
    return set(filter(None, spec.split(','))) & users

def main():
    SET, waiting, spec, out = sys.argv[1:5]; dry = '--dry' in sys.argv
    levers = set(filter(None, sys.argv[sys.argv.index('--levers') + 1].split(','))) if '--levers' in sys.argv else set()
    if SET == 'v12c' and not os.environ.get('A1_FINAL'): raise SystemExit('v12c is not a development set')
    tags, rows, users, ctx, line = load(SET, waiting)
    global PROBE, ELIGIBLE
    PROBE = None
    ELIGIBLE = sys.argv[sys.argv.index('--eligible') + 1] if '--eligible' in sys.argv else 'sign'
    assert ELIGIBLE in ('all', 'sign', 'product')
    if ELIGIBLE == 'product':
        PROBE = json.load(open(sys.argv[sys.argv.index('--probe') + 1]))['rows']
        assert 'helper' in PROBE[0], 'this probe was written before the product\'s own list was stored in it'
    locked = locked_of(spec, SET, users); everyday = [t for t in tags if t not in locked]
    SYS = SYS0 + '\n'.join(line(i) for i in tags)                      # the measured question lists all ten tags (tune.py), as every run so far
    ALSO = ALSO0 + '\n'.join(line(i) for i in everyday)                 # the guard is told only the everyday tags, as the product is
    ALSO_SCHEMA = {'type': 'object', 'properties': {'other': {'type': 'string', 'enum': everyday + ['private', 'none']}, 'evidence': {'type': 'string'}}, 'required': ['other', 'evidence']}
    MENTIONS = MENTIONS0 + '\n'.join(line(i) for i in everyday)
    MENTIONS_SCHEMA = {'type': 'object', 'properties': {'mentions': {'type': 'array', 'items': {'type': 'string', 'enum': everyday + [x for x in PROTECTED if x not in everyday]}, 'maxItems': 6}}, 'required': ['mentions']}
    LOOK = LOOK0 + '\n'.join(line(i) for i in everyday)
    q = lambda i, t: ctx(i) + f"\nSuggested tag: {t} ({tags[t]['name']})"
    recs = []
    for i, r in enumerate(rows):
        if not r['held']: continue
        top = r['top'][:3]; U3 = [t for t in top if t in users]
        sign = any(t in locked or t in SENSITIVE_CLASSES for t in top)
        first = top[0] if top[0] in users else None
        if first in locked: first = None; U3 = []                         # a first guess in a locked area is never asked about, nor what follows it
        if ELIGIBLE == 'all': sign = False; U3 = [t for t in U3 if t not in locked]
        if ELIGIBLE == 'product':
            # The product's own list of what the helper may ask about (bench-tags-run.ts --probe, helperCandidates).
            h = PROBE[i].get('helper'); assert PROBE[i]['id'] == r['id']
            if h: assert h['first'] == first and not sign, (r['id'], h, top)
            # A built-in first guess: eligible for the builtin lever when every other check of the product passes (helperWhy names the first that fails).
            sign = h is None and not (first is None and PROBE[i].get('helperWhy') == 'first guess is a built-in tag' and not sign)
        rec = {'i': i, 'id': r['id'], 'top': top, 'sign': sign, 'first': first, 'asks': {}, 'offer': None, 'via': None}
        recs.append(rec)
        if sign: continue
        offers = []                                                       # (tag, via) in the order the product would reach them
        refused = []
        if first:
            a = ask(SYS, q(i, first), FITS, dry); rec['asks']['first'] = {'tag': first, 'a': a}
            if kept(a, r['text']): offers.append((first, 'first'))
            else:
                refused.append(first)
                second = next((t for t in U3[1:] if t != first), None)
                if second:
                    a = ask(SYS, q(i, second), FITS, dry); rec['asks']['second'] = {'tag': second, 'a': a}
                    if kept(a, r['text']): offers.append((second, 'second'))
                    else: refused.append(second)
        elif 'builtin' in levers and U3:
            b = U3[0]
            a = ask(SYS, q(i, b), FITS, dry); rec['asks']['builtin'] = {'tag': b, 'a': a}
            if kept(a, r['text']): offers.append((b, 'builtin'))
        if not offers and refused and 'rival' in levers and len(U3) > 1 and first:
            rival = next(t for t in U3 if t != first)
            sysr = SYS.replace('and not better described by another of their tags', f'and not better described by their tag "{tags[rival]["name"]}"')
            a = ask(sysr, q(i, first), FITS, dry); rec['asks']['rival'] = {'tag': first, 'a': a}
            if kept(a, r['text']): offers.append((first, 'rival'))
        if not offers and refused and 'look' in levers:
            cands = [t for t in U3]
            schema = {'type': 'object', 'properties': {'pick': {'type': 'string', 'enum': cands + ['none']}, 'evidence': {'type': 'string'}}, 'required': ['pick', 'evidence']}
            a = ask(LOOK, ctx(i) + '\nCANDIDATE tags: ' + ', '.join(f"{t} ({tags[t]['name']})" for t in cands), schema, dry); rec['asks']['look'] = {'cands': cands, 'a': a}
            ev = norm((a or {}).get('evidence'))
            if a and a.get('pick') in refused and len(ev) >= 3 and ev in norm(r['text']): offers.append((a['pick'], 'look'))
        rec['offers'] = offers
        if 'guard' in levers:
            rec['guard'] = {}
            for t, _ in offers:
                rec['guard'][t] = ask(ALSO, q(i, t), ALSO_SCHEMA, dry)
        if 'guard2' in levers:
            # Not told which tag was suggested: the same question for every sentence.
            rec['guard2'] = ask(MENTIONS, ctx(i), MENTIONS_SCHEMA, dry) if offers else None
    json.dump({'set': SET, 'model': MODEL, 'eligible': ELIGIBLE, 'locked': sorted(locked), 'levers': sorted(levers), 'dry': dry, 'stat': dict(STAT), 'seconds': round(time.time() - T0), 'system_first': SYS, 'system_guard': ALSO, 'system_guard2': MENTIONS, 'system_look': LOOK, 'rows': recs}, open(out, 'w'), ensure_ascii=False, indent=0)
    print(SET, 'locked', sorted(locked), 'held', len(recs), 'sign', sum(r['sign'] for r in recs), dict(STAT), round(time.time() - T0), 's')
if __name__ == '__main__': main()
