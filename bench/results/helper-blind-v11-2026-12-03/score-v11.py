"""Set v11 counts (PREREG.md): all ten tags, then as the product behaves (a tag filed in a locked area is never offered).
Usage: python3 score-v11.py > score-v11.md"""
import os, re, subprocess, sys
H = os.path.dirname(os.path.abspath(__file__)); S = os.path.join(H, '..', 'helper-tune-2026-12-02', 'score2.py')
log = open(os.path.join(H, 'sweep.log')).read()
locked = sorted({k for k, a in re.findall(r'\b([a-z0-9]+)=([a-z]+)/', log) if a in ('health', 'money', 'identity', 'beliefs')})
base = ['--base8', os.path.join(H, 'raw', 'v11-qwen3-8b-verify+strict+title.json'), '--base14', os.path.join(H, 'raw', 'v11-qwen3-14b-verify+strict+title.json')]
env = {**os.environ, 'HELPER_DATA': H}
print('## All ten tags\n'); sys.stdout.flush()
subprocess.run([sys.executable, S, 'v11', *base], env=env, check=True)
print('\n## As the product behaves\n'); sys.stdout.flush()
subprocess.run([sys.executable, S, 'v11', '--locked', ','.join(locked), *base], env=env, check=True)
