from oracle import State, ACTIONS, step, explore
from collections import deque
import json
# Flags: subscribed, requested, credit, pull, committed, producer_closed, cancelled.
# Writer: bits 7..8; terminal: bits 9..10. 0 absent, 1 next/complete depending field.
WR=['','next','complete','error']; TE=['','complete','error','cancelled']; EV=['reject','accept','committed','next','complete','error','cancelled']
def encode(s):
    return sum(int(getattr(s,x))<<i for i,x in enumerate(('subscribed','requested','credit','pull','committed','producer_closed','cancelled'))) | (WR.index(s.writer)<<7) | (TE.index(s.terminal)<<9)
rows=[]
for cap in range(3):
    seen={State()}; q=deque([State()])
    while q:
        s=q.popleft()
        for i,a in enumerate(ACTIONS):
            n,e=step(s,a,cap)
            rows.append([cap,encode(s),i,encode(n),EV.index(e)])
            if n not in seen: seen.add(n); q.append(n)
    assert len(seen)==explore(cap)[0]
assert len(rows)==810
with open('vectors.json','w') as f: json.dump(rows,f,separators=(',',':'))
with open('vectors.txt','w') as f:
    for row in rows: print(*row,file=f)
print('generated',len(rows),'reachable-state edges')
