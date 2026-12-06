import test from 'node:test';
import assert from 'node:assert/strict';
import {FlowPortModel, OwnedValue} from '../src/flow-port-model.mjs';

// Bounded sequential trace exploration of the existing reference model only.
// It does not model host threads, callbacks, waiters, or guest execution.
const actions = ['offer1', 'offer2', 'request', 'take', 'ack', 'complete', 'cancel', 'fail', 'restart'];
const configs = [0, 1, 2].flatMap(capacity => [1, 2].map(maxInFlight => ({capacity, maxInFlight, maxBytes:3, maxDemand:2})));

function checkTrace(config, trace) {
  const p = new FlowPortModel(config);
  let accepted = [], observed = [], pending = [], granted = 0, dispatched = 0, terminal = null;
  for (const [i, op] of trace.entries()) {
    const before = p.snapshot(), ticketBefore = p.nextTicket;
    if (op.startsWith('offer')) {
      const v = new OwnedValue(i, Number(op.at(-1)));
      const result = p.offer(v);
      if (result.ok) accepted.push(v);
      else { assert.equal(result.value, v); assert.equal(v.owner, 'producer'); assert.equal(v.drops, 0); }
    } else if (op === 'request') {
      if (p.request(1).ok) granted++;
    } else if (op === 'take') {
      const events = p.takeReady();
      for (const e of events) {
        assert.equal(e.generation, p.generation);
        assert.equal(e.value, accepted.filter(v => v.owner !== 'dropped')[observed.length]);
        assert.ok(!observed.includes(e.value));
        observed.push(e.value); pending.push(e);
      }
    } else if (op === 'ack') {
      const e = pending.shift();
      if (e) {
        assert.equal(p.ack(e.ticket, e.generation).ok, true);
        assert.equal(p.ack(e.ticket, e.generation).ok, false);
      } else assert.equal(p.ack(0).ok, false);
    } else if (op === 'complete') p.complete();
    else if (op === 'cancel' || op === 'fail') {
      const result = op === 'cancel' ? p.cancel() : p.fail('explicit error');
      if (result.ok) granted = dispatched; // all unused credit revoked on abort
    }
    else if (op === 'restart') {
      const result = p.restart();
      if (result.ok) {
        assert.equal(before.quiescent, true);
        assert.equal(p.generation, before.generation + 1);
        assert.throws(() => p.request(1, before.generation), /stale generation/);
        accepted = []; observed = []; pending = []; granted = 0; dispatched = 0; terminal = null;
      } else assert.equal(p.generation, before.generation);
    }
    dispatched += p.nextTicket - ticketBefore;
    if (p.terminal()) granted = dispatched; // visible terminal revokes all residual credit
    assert.equal(p.demand, granted - dispatched);
    assert.ok(p.demand >= 0 && p.demand <= config.maxDemand);
    assert.ok(p.queued.length <= config.capacity);
    assert.ok(p.inFlight.size <= config.maxInFlight);
    const retained = [...p.queued, ...Array.from(p.inFlight.values(), e => e.value)];
    assert.equal(new Set(retained).size, retained.length);
    assert.equal(p.chargedBytes, retained.reduce((n, v) => n + v.bytes, 0));
    assert.ok(p.chargedBytes >= 0 && p.chargedBytes <= config.maxBytes);
    for (const v of accepted) {
      assert.ok(retained.includes(v) || observed.includes(v) || v.owner === 'dropped');
      assert.equal(v.drops, v.owner === 'dropped' ? 1 : 0);
      if (v.owner === 'port') assert.ok(p.queued.includes(v));
    }
    if (terminal !== null) assert.equal(p.terminal()?.kind, terminal);
    if (p.terminal()) {
      assert.equal(p.queued.length, 0); assert.equal(p.ready.length, 0);
      terminal = p.terminal().kind;
    }
  }
}

test('exhaustive depth-five sequential traces: credit, bytes, ownership, FIFO, terminal fencing', () => {
  let count = 0;
  function visit(config, trace) {
    if (trace.length === 5) {
      try { checkTrace(config, trace); }
      catch (e) { throw new Error(JSON.stringify({config, trace}), {cause:e}); }
      count++; return;
    }
    for (const op of actions) visit(config, [...trace, op]);
  }
  for (const config of configs) visit(config, []);
  assert.equal(count, 354294);
});

test('cancel supersedes draining completion; queued ownership drops exactly once', () => {
  const p = new FlowPortModel({capacity:1, maxBytes:1});
  const v = new OwnedValue('queued', 1);
  assert.equal(p.offer(v).ok, true);
  assert.equal(p.complete().ok, true);
  assert.equal(p.cancel().ok, true);
  assert.equal(p.terminal().kind, 'cancelled');
  assert.equal(v.drops, 1);
  assert.equal(p.chargedBytes, 0);
  assert.equal(p.cancel().ok, false);
  assert.equal(p.restart().ok, true);
});

test('abort retires unused credit, but committed delivery remains charged until ACK', () => {
  for (const kind of ['cancelled', 'error']) {
    const p = new FlowPortModel({capacity:0, maxDemand:3});
    p.request(2); p.offer(new OwnedValue('committed', 1));
    assert.equal(kind === 'cancelled' ? p.cancel().ok : p.fail('boom').ok, true);
    assert.equal(p.demand, 0);
    assert.equal(p.request(1).ok, false);
    assert.equal(p.chargedBytes, 1);
    assert.equal(p.terminal(), null);
    const [e] = p.takeReady();
    assert.equal(p.terminal().kind, kind);
    assert.equal(p.ack(e.ticket).ok, true);
    assert.equal(p.quiescent, true);
  }
});

test('visible completion is immutable; draining cancellation preserves committed NEXT', () => {
  const done = new FlowPortModel(); done.complete();
  assert.equal(done.cancel().ok, false);
  assert.equal(done.terminal().kind, 'complete');
  const p = new FlowPortModel({capacity:1, maxInFlight:1});
  const committed = new OwnedValue('committed', 1), queued = new OwnedValue('queued', 1);
  p.request(1); p.offer(committed); p.offer(queued); p.complete();
  assert.equal(p.cancel().ok, true);
  assert.equal(queued.drops, 1);
  assert.equal(p.chargedBytes, 1);
  const [e] = p.takeReady(); assert.equal(e.value, committed);
  assert.equal(p.terminal().kind, 'cancelled');
  assert.equal(p.ack(e.ticket).ok, true);
});
