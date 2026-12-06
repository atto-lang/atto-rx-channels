# Byte-aware stream demand and cancellation (draft)

Extend current bounded guest worker pipeline (docs/worker-pipeline.md), [terminal linearizability #7](https://github.com/atto-lang/atto-rx-channels/issues/7), [filter_map #10](https://github.com/atto-lang/atto-rx-channels/pull/10) and legacy [channel tickets #26](https://github.com/ores-truffle-oreslang/rx-oreslang-channels/pull/26). Do not replace existing Observable or channel primitives.

Demand is bounded by item count and retained-byte budget. Operators consume demand only on actual downstream delivery; filter_map must not silently lose upstream credit. Count backing allocations for retained slices; unknown size requires a conservative policy. Cancellation revokes outstanding demand and returns queued ownership at the existing terminal boundary; callback invocation never under admission locks. Explicit drop/coalesce policies require opt-in and observable accounting. No sender parking.

Acceptance: zero initial demand; alternating filter/drop; slow sink; cancellation during reservation; downstream callback failure; oversized item; close during waiter admission. Assert accepted = delivered + retained + explicitly discarded, retained never exceeds limits, terminal notification at most once; ownership recovery and credit retirement exactly once. Use real .atto guest fixtures where expressible, independently executed across supported backends. Host model is not guest proof. Draft proposal only.

## Candidate reference-model hardening (not guest support)

The existing source-free model admitted demand after an abort while committed NEXT events remained unobserved, and refused cancellation after a completion request with queued values and no demand. The latter can strand memory when a consumer abandons a draining stream. This draft proposes that downstream cancellation supersede *unpublished* completion, never a visible terminal. Committed NEXT events still precede terminal visibility and remain byte-charged until explicit ACK. Queued entries are dropped once, not silently returned to the producer after admission; unused credits are revoked on error/cancellation and later requests rejected. This changes reference-model precedence only and requires canonical contract/implementation reconciliation before guest adoption.

Local Node 22.16.0: `node --test test/flow-port-model.test.mjs` passed 16/16 tests. Nine operations, depth five, six configurations (capacity 0/1/2 × in-flight limit 1/2): 354,294 complete traces, 1,771,470 primary transitions. The checker compares demand accounting, retained bytes, capacity, FIFO observation, drop accounting, ACK idempotence, terminal stability and generation fencing. This is bounded sequential exploration, not a concurrency or unbounded liveness proof. Baseline model blob 0730bc90e3436c13de854d70914d35ad761c8ae7; tested candidate model 434ecbdca690230ffe15e2a662331b80e62c3ba7, exhaustive test 1ba1f52cda0b4f804472b97688e64750897e8bf2 and entrypoint fc7ef429c865dbeca6ad6338318d1ea0adcea12b.

### Overlap and backend gates

- atto-rx-channels #10 (filter_map) and #13 (typed credit signals): overlapping legacy migrations currently conflict with main; reconcile terminal precedence, ownership and demand accounting there before merge. Do not create a competing public ABI.
- atto-source.java #564: reader leases and cancellation, stacked on a non-main base; no exact-head workflow runs returned during audit.
- atto-source.rs #515 and atto-source.llvm #331: compiler admission / fail-closed scope only; do not equate with runtime streaming.
- atto-compilers-parity-testing #88: separate draft replay-stream reference; no executed guest equivalence claim.

All twelve discovered source repositories remain unverified for this candidate: Java, LLVM, Rust, .NET, WASM, Forge, Cranelift, JS, Wasmtime, realtime, HDL and self-hosted Atto (applicable runtime profiles must be reconciled with the canonical backend inventory). Require common .atto traces for capacity-zero rendezvous, cancel-during-drain, abort-before-observe, duplicate ACK, stale generation and ownership retirement; report unsupported separately from passed. Model-only evidence cannot promote a backend. No private transfer; source workflow job listings for the original draft returned no jobs, so admission failure cause remains unconfirmed.

## Bounded pull-stage fusion reference (candidate)

The checked-in `test/flow-fusion-reference.test.mjs` compares two execution interpretations: nested lazy pull stages and a single fused pull loop. Both use the same primitive source and callback definitions so the check isolates differences in scheduling, pull count and stage ordering, not callback implementation equivalence. Seven operator variants (map, filter, filter_map, skip-one, take-zero, take-one, checked map with explicit error), sequences of up to three stages, inputs of up to three integers from {-1,0,1,2}, and demand/cancellation limits {0,1,2,4} cover 400 graphs × 85 input sequences × 4 limits = 136,000 cases. Direct JS execution of the checker passed all cases before commit. The existing model entrypoint imports the test. Exact new test blob: cfd0f840773501167c6ae9ee51315c621f086056.

Compare the full observable event sequence including callback invocation order and source pull/EOF events; check no source pull before demand and no output above the demand limit. A filter skip consumes an upstream item but not a downstream delivery credit. Exhausted take suppresses further pulls, including take-zero. Callback failure must terminate rather than be silently dropped. This is finite sequential equivalence only: no actual generated-code fusion, ownership checker, scheduler, concurrent callback, byte-accounting composition, arbitrary function proof, or guest runtime is exercised.

Backend adoption targets (not support claims):
- Java #641 and LLVM #316: separate typed ActorStream pipelines; preserve completion, actor boundaries and supervision; do not fuse actor side effects or cross isolation boundaries based on this reference.
- Rust #262: in-guest async runtime/Rx fallback; #515 typed stream admission. Require guest traces and unchanged compile-negative behavior before enabling optimizations.
- .NET, WASM, Forge, Cranelift, JS, Wasmtime, realtime, HDL and self-hosted Atto: same observable trace vectors when the profile supports these operations; unsupported profiles must fail closed.
- Rx Channels #10/#11/#13 and legacy #12/#14/#20: reconcile filter_map, skip/take and credit semantics; do not silently replace existing terminal encoding or claim guest parity.

Prior head 8b76b3d0e2f442a91124c9d4e9c66347881c2c46 has successful source-free model run 47609128429 (7 reported successful job steps) and setup-contract run 47609128446 (6 reported successful steps). Connector omitted runner allocation metadata; independent full receipt is incomplete. Those runs are not candidate-head CI or guest proof. No private transfer was performed.
