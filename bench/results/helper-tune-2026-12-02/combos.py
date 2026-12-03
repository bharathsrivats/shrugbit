"""Cascades of stored runs (no new model answers): the first agreement in the given order is what is offered.
  HELPER_DATA=<folder> python3 combos.py <set> <base8> <base14> [--locked a,b]"""
import sys, os, json, io, contextlib
H = os.path.dirname(os.path.abspath(__file__))
args = sys.argv[1:]; locked = ''
if '--locked' in args: i = args.index('--locked'); locked = args[i + 1]; del args[i:i + 2]
SET, B8, B14 = args
sys.argv = ['score2.py', SET, '--base8', B8, '--base14', B14] + (['--locked', locked] if locked else [])
ns = {'__name__': 'x', '__file__': os.path.join(H, 'score2.py')}
with contextlib.redirect_stdout(io.StringIO()): exec(open(os.path.join(H, 'score2.py')).read(), ns)
D = os.environ['HELPER_DATA']; V = ns['verdicts']
s8 = V(os.path.join(D, 'raw2', f'{SET}-qwen3-8b-second.json')); s14 = V(os.path.join(D, 'raw2', f'{SET}-qwen3-14b-second.json'))
f8, f14 = ns['b8'], ns['b14']
def chain(*xs): return [next((v for v in vs if v), None) for vs in zip(*xs)]
C = {
 '14B: first, then second guess': chain(f14, s14),
 '8B: first, then second guess': chain(f8, s8),
 '8B first, 14B first, 8B second, 14B second': chain(f8, f14, s8, s14),
 '14B first, 14B second, then 8B first, 8B second': chain(f14, s14, f8, s8),
 '8B and 14B both on first; else both on second': chain([a if a and a == b else None for a, b in zip(f8, f14)], [a if a and a == b else None for a, b in zip(s8, s14)]),
}
print('| Cascade (stored answers) | Offered | Right | Wrong | Wrong rate (95% Wilson) | Coverage | Offers on untagged | Taps |'); print('|---|---|---|---|---|---|---|---|')
for k, off in C.items(): print(f'| {k} ' + ns['score'](off))
