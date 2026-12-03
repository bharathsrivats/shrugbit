import json,collections,sys
R='./'
p=json.load(open(R+'tmp/v9-snap/probe-shipped-v9a.json')); cls=p['classes']; users=set(p['userTags'])
rows=[r for r in p['rows'] if r['shipped']['held']]
def first(r):
    j=max(range(len(r['s'])),key=lambda k:r['s'][k]); return [cls[j]] if cls[j] in users else []
def top2(r):
    o=sorted(range(len(r['s'])),key=lambda k:-r['s'][k]); return [cls[k] for k in o[:2] if cls[k] in users]
def score(name,pr):
    tru=[set(r['truth']) for r in rows]; P=[k for k,x in enumerate(pr) if x]
    wrong=[k for k in P if set(pr[k])-tru[k]]; exact=[k for k in P if set(pr[k])==tru[k] and tru[k]]
    missed=[k for k in range(len(rows)) if tru[k] and k not in set(P)]
    c=collections.Counter(tuple(sorted(pr[k])) for k in P); nc=sum(-(-v//8) for v in c.values())
    return dict(arm=name,waiting=len(rows),proposed=len(P),right_any=len(P)-len(wrong),exact=len(exact),wrong=len(wrong),missed=len(missed),cards=nc,taps=nc+len(wrong),left_waiting=len(rows)-len(P))
def arms(raw,pv):
    assert len(raw)==len(rows) and all(a['truth']==r['truth'] for a,r in zip(raw,rows))
    A=[x['prop'] or [] for x in raw]; S=[bool(x.get('sure',True)) for x in raw]
    B=[([first(r)[0]] if first(r) and A[k] and first(r)[0] in A[k] else []) for k,r in enumerate(rows)]
    D=[([t for t in A[k] if t in top2(r)][:1]) for k,r in enumerate(rows)]
    out=[score('A model alone',A),score('B agrees with sorter first guess',B),score('D model tag among sorter two best',D)]
    if pv=='P2': out.append(score('F B and "sure"',[B[k] if S[k] else [] for k in range(len(rows))]))
    return out,A,B
res={}
for name,f,pv in [('qwen3:14b P1','r-14b-P1.json.raw.json','P1'),('qwen3:8b P1 (earlier)','ctx-qwen8b.json.raw.json','P1'),('qwen3:8b P2','r-8b-P2.json.raw.json','P2')]:
    try: raw=json.load(open(f))
    except Exception: print(name,'not available'); continue
    o,A,B=arms(raw,pv); res[name]=(o,A,B)
    print('==',name)
    for x in o: print(' ',x['arm'][:34].ljust(34),'offered',x['proposed'],'right',x['right_any'],'wrong',x['wrong'],'taps',x['taps'],'left',x['left_waiting'])
print('== sorter first guess (today)'); x=score('today',[first(r) for r in rows]); print(' ','offered',x['proposed'],'right',x['right_any'],'wrong',x['wrong'],'taps',x['taps'])
if 'qwen3:14b P1' in res and 'qwen3:8b P1 (earlier)' in res:
    B14=res['qwen3:14b P1'][2]; B8=res['qwen3:8b P1 (earlier)'][2]
    E=[(B14[k] if B14[k] and B14[k]==B8[k] else []) for k in range(len(rows))]
    x=score('E both models agree with sorter',E); print('== E both 8b and 14b agree with the sorter:','offered',x['proposed'],'right',x['right_any'],'wrong',x['wrong'],'taps',x['taps'],'left',x['left_waiting'])
json.dump({k:v[0] for k,v in res.items()},open('results-ctx3.json','w'),indent=1)
