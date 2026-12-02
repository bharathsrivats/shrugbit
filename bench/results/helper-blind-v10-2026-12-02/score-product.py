"""Set v10 as the product behaves (PREREG.md, the result of record): a tag filed in a locked area is never offered.
Same counts and rules as ../helper-tune-2026-12-02/score.py.   Usage: python3 score-product.py"""
import json, re, os, sys, io, contextlib, collections
H = os.path.dirname(os.path.abspath(__file__)); os.environ['HELPER_DATA'] = H; sys.argv = ['score.py', 'v10']
ns = {'__file__': os.path.join(H, '..', 'helper-tune-2026-12-02', 'score.py'), '__name__': 'score'}
with contextlib.redirect_stdout(io.StringIO()): exec(open(ns['__file__']).read(), ns)
log = open(os.path.join(H, 'sweep.log')).read()
locked = sorted({k for k, a in re.findall(r'\b([a-z0-9]+)=([a-z]+)/', log) if a in ('health', 'money', 'identity', 'beliefs')})
cut = lambda off: [None if t in locked else t for t in off]
print('Tags filed in a locked area (never offered):', ', '.join(locked)); print()
print('| Run, as the product behaves | Offered | Right | Wrong | Wrong rate (95% Wilson range) | Taps | Still waiting |'); print('|---|---|---|---|---|---|---|')
def wil(k, n):
    if not n: return (0, 0)
    z = 1.96; p = k / n; d = 1 + z*z/n; c = p + z*z/(2*n); w = z*((p*(1-p) + z*z/(4*n))/n) ** .5
    return (100*(c-w)/d, 100*(c+w)/d)
O = {'today: the sorter\'s first guess alone': ns['first']}
for name, r in ns['runs'].items(): O[name.split('|')[0]] = ns['offers'](r, 'first')
ks = [k for k in O if k.startswith('qwen3')]
if len(ks) == 2: O['8B and 14B both'] = ns['both'](O[ks[0]], O[ks[1]])
for name, off in O.items():
    s = ns['score'](cut(off)); lo, hi = wil(s['wrong'], s['offered'])
    print(f"| {name} | {s['offered']} | {s['right']} | {s['wrong']} | {s['rate']:.1f}% ({lo:.1f}% to {hi:.1f}%) | {s['taps']} | {s['waiting']} |")
