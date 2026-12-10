import test from 'node:test';
import assert from 'node:assert/strict';
import {FlowPortModel, OwnedValue} from '../src/flow-port-model.mjs';

test('stale completion, failure, cancellation and restart cannot mutate a successor generation', () => {
  const p = new FlowPortModel({capacity:1,maxDemand:3});
  const old = p.generation;
  p.complete(old);
  assert.equal(p.restart(old).ok,true);
  const v = new OwnedValue('successor',1);
  p.offer(v); p.request(2);
  const before = p.snapshot();
  for (const act of [()=>p.complete(old),()=>p.fail('late',old),()=>p.cancel(old),()=>p.restart(old)]) {
    assert.throws(act,/stale generation/);
    assert.deepEqual(p.snapshot(),before);
  }
  const [e] = p.takeReady(p.generation);
  assert.equal(e.value,v);
  assert.equal(p.ack(e).ok,true);
});

test('normal completion revokes unused demand only when terminal becomes visible', () => {
  const p = new FlowPortModel({capacity:1,maxDemand:3});
  p.request(3);p.offer(new OwnedValue('value',1));p.complete();
  assert.equal(p.demand,2);
  assert.equal(p.terminal(),null);
  const [e] = p.takeReady();
  assert.equal(p.terminal().kind,'complete');
  assert.equal(p.demand,0);
  assert.equal(p.chargedBytes,1);
  p.ack(e);assert.equal(p.quiescent,true);
  const empty = new FlowPortModel();empty.request(2);empty.complete();
  assert.equal(empty.demand,0);
});

test('terminal envelope is immutable and generation-fenced', () => {
  for (const kind of ['complete','cancelled','error']) {
    const p = new FlowPortModel();
    const g = p.generation;
    const error = {message:'failure'};
    if (kind === 'complete') p.complete(g);
    else if (kind === 'cancelled') p.cancel(g);
    else p.fail(error,g);
    const event = p.terminal(g);
    assert.equal(event.kind,kind);
    assert.ok(Object.isFrozen(event));
    assert.throws(()=>{event.kind='other'},TypeError);
    assert.throws(()=>{event.error='other'},TypeError);
    assert.equal(p.terminal(g).kind,kind);
    if(kind==='error') assert.equal(event.error,error);
    assert.equal(p.restart(g).ok,true);
    assert.throws(()=>p.terminal(g),/stale generation/);
    assert.equal(p.terminal(),null);
  }
});

test('finite ticket budget conserves queued reservations across drain, abort and restart', () => {
  const max = Number.MAX_SAFE_INTEGER;
  let profiles = 0;
  for (let cap=0; cap<=4; cap++) for (let flight=1; flight<=3; flight++)
    for (let remaining=1; remaining<=4; remaining++) for (const terminal of ['complete','cancelled','error']) {
      const p = new FlowPortModel({capacity:cap,maxInFlight:flight,maxBytes:20});
      p.nextTicket = max-remaining+1; // trusted test instrumentation at finite boundary
      const start = p.nextTicket;
      p.request(flight);
      const values = [];
      const count = Math.min(remaining,cap+flight);
      for (let i=0;i<count;i++) {
        const v = new OwnedValue(i,1);
        values.push(v);
        assert.equal(p.offer(v).ok,true);
      }
      const rejected = new OwnedValue('rejected',1);
      const before = p.snapshot();
      assert.equal(p.offer(rejected).ok,false);
      assert.equal(rejected.owner,'producer');
      assert.deepEqual(p.snapshot(),before);
      if (terminal==='complete') p.complete();
      else if (terminal==='cancelled') p.cancel();
      else p.fail('terminal error');
      const seen = [];
      for (let guard=0; !p.quiescent && guard<10; guard++) {
        for (const e of p.takeReady()) {
          seen.push(e);
          assert.ok(Number.isSafeInteger(e.ticket));
          assert.equal(e.ticket,start+seen.length-1);
          assert.equal(p.ack(e).ok,true);
        }
        if (terminal==='complete') p.request(flight);
      }
      assert.equal(p.quiescent,true);
      assert.equal(p.terminal().kind,terminal);
      assert.equal(count,seen.length+values.filter(v=>v.owner==='dropped').length);
      assert.equal(p.nextTicket,start+seen.length);
      assert.equal(p.restart().ok,true);
      for (const e of seen) assert.equal(p.ack(e).reason,'unknown_ticket');
      for (let i=seen.length;i<remaining;i++) {
        assert.equal(p.request(1).ok,true);
        const value = new OwnedValue('successor',1);
        assert.equal(p.offer(value).ok,true);
        const [e] = p.takeReady();
        assert.equal(e.ticket,start+i);
        assert.ok(Number.isSafeInteger(e.ticket));
        assert.equal(p.ack(e).ok,true);
      }
      assert.equal(p.nextTicket,max+1);
      const last = new OwnedValue('exhausted',1);
      const final = p.snapshot();
      assert.equal(p.offer(last).reason,'ticket_exhausted');
      assert.equal(last.owner,'producer');
      assert.deepEqual(p.snapshot(),final);
      profiles++;
    }
  assert.equal(profiles,180);
});

test('maximum generation rejects restart without resetting serial or terminal state', () => {
  const p = new FlowPortModel();
  p.generation = Number.MAX_SAFE_INTEGER;
  p.complete();
  const before=p.snapshot(), next=p.nextTicket;
  assert.equal(p.restart().reason,'generation_exhausted');
  assert.deepEqual(p.snapshot(),before);
  assert.equal(p.nextTicket,next);
});
