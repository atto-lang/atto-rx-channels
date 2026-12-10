"""Finite abstract contract model, not compiled Atto guest evidence."""
from dataclasses import dataclass, replace
from collections import deque

ACTIONS = ('subscribe','request','next','complete','error','pull','commit','deliver','cancel')
TERMINALS = ('complete','error','cancelled')

@dataclass(frozen=True)
class State:
    subscribed: bool = False
    requested: bool = False
    credit: bool = False
    writer: str = ''
    pull: bool = False
    committed: bool = False
    producer_closed: bool = False
    cancelled: bool = False
    terminal: str = ''

# Observable events: reject, accept, committed, next/complete/error/cancelled.
def step(s, a, capacity, mutant=''):
    if a == 'subscribe' and not s.subscribed:
        return replace(s, subscribed=True), 'accept'
    if a == 'request' and s.subscribed and not s.cancelled and not s.terminal and (not s.requested or mutant == 'duplicate_request'):
        return replace(s, requested=True, credit=True), 'accept'
    if a in ('next','complete','error') and not s.cancelled and not s.producer_closed and not s.writer and (s.credit or mutant == 'no_credit'):
        return replace(s, credit=False, writer=a, producer_closed=a!='next'), 'accept'
    if a == 'pull' and s.requested and not s.pull:
        return replace(s, pull=True), 'accept'
    if a == 'commit' and s.writer and not s.committed and not s.cancelled and (capacity or s.pull or mutant == 'fake_rendezvous'):
        return replace(s, committed=True), 'committed'
    if a == 'deliver' and s.pull:
        if s.cancelled and mutant != 'deliver_after_cancel':
            return replace(s, requested=False, pull=False, credit=False, writer='', committed=False, terminal='cancelled'), 'cancelled'
        if s.committed:
            return replace(s, requested=False, pull=False, credit=False, writer='', committed=False, terminal=s.writer if s.writer in TERMINALS else ''), s.writer
    if a == 'cancel' and not s.cancelled and not s.terminal:
        # Model keeps a committed frame's identity only to represent suppression;
        # physical payload release is outside this abstraction.
        return replace(s, cancelled=True, credit=False, writer=s.writer if s.committed else '', requested=False if mutant == 'lose_request' else s.requested), 'accept'
    return s, 'reject'

# Monitor independently states contract obligations for observable events.
def violation(before, a, after, event, capacity):
    if event == 'reject' and before != after: return 'rejection is not atomic'
    if event == 'accept' and a == 'request' and before.requested: return 'duplicate demand accepted'
    if event == 'accept' and a in ('next','complete','error') and (not before.requested or not before.credit or before.writer): return 'publication without unique demand'
    if event == 'committed' and capacity == 0 and not before.pull: return 'rendezvous without reader'
    if event in ('next','complete','error') and before.cancelled: return 'frame exposed after cancellation'
    if a == 'cancel' and event == 'accept' and before.requested != after.requested: return 'cancel erased outstanding pull'
    if event in TERMINALS and before.terminal: return 'second terminal delivered'
    if after.credit and not after.requested: return 'credit without request'
    if after.pull and not after.requested: return 'pull without request'
    if after.committed and not after.writer: return 'committed frame without writer'
    if after.cancelled and after.credit: return 'cancel retained demand'
    if before.terminal and event == 'accept' and a in ('request','next','complete','error','pull'): return 'operation admitted after terminal'
    if event in ('next','complete','error') and (not before.committed or not before.pull): return 'uncommitted delivery'
    if before.cancelled and before.pull and a == 'deliver' and event != 'cancelled': return 'cancelled pull not resolved'
    return None

def explore(capacity, mutant=''):
    first=State(); seen={first: ()}; pending=deque([first]); edges=0
    while pending:
        s=pending.popleft()
        for a in ACTIONS:
            n,event=step(s,a,capacity,mutant);edges+=1
            problem=violation(s,a,n,event,capacity)
            if problem: return len(seen),edges,(problem,seen[s]+(a,))
            if n not in seen:
                seen[n]=seen[s]+(a,);pending.append(n)
    return len(seen),edges,None

if __name__ == '__main__':
    states=edges=0
    for cap in (0,1,2):
        n,e,bad=explore(cap);assert bad is None,bad
        print(f'capacity={cap} states={n} transitions={e} violations=0');states+=n;edges+=e
    for mutant in ('duplicate_request','no_credit','fake_rendezvous','deliver_after_cancel','lose_request'):
        n,e,bad=explore(0,mutant);assert bad is not None,mutant
        print(f'mutant={mutant} counterexample={bad}')
    print(f'TOTAL states={states} transitions={edges} mutants=5/5')
