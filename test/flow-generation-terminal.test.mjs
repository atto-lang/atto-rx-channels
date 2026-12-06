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
  assert.equal(p.ack(e.ticket,e.generation).ok,true);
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
  p.ack(e.ticket);assert.equal(p.quiescent,true);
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
