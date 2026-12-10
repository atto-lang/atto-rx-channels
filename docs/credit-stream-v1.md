# Typed credit-gated stream experiment (draft v2)

This source-only experiment is stacked on the hardened Rx subscription work in
PR #19. `CreditPipe<T,E>` is one publisher + one subscriber in one Ores
execution domain. It is not `ActorStream<T>`, a multicast Subject, or a compiler
builtin `Stream<T>`.

## Canonical typed signal

`next_signal(): Result<Option<T>, Option<E>>` is the common reactive signal ABI:

| Signal | Meaning |
| --- | --- |
| `Ok(Some(value))` | NEXT(value) |
| `Ok(None)` | COMPLETE |
| `Err(None)` | CANCELLED |
| `Err(Some(error))` | explicit typed ERROR(error) |

The outer Result/Option layers are protocol-owned. Values of
`T = Option<U>` and `T = Result<A,B>` remain ordinary NEXT data, e.g.
`Ok(Some(None))` and `Ok(Some(Err(dataError)))`.

`fail(E)` explicitly publishes a typed terminal error. It is not an automatic
conversion of guest `throw`, `raise`, `panic`, host failure, or runtime
cancellation into data.

## Demand and bounded publication

`subscribe()` claims the unique reader. `request()` issues exactly one event
credit. A second request before that event is observed returns false.

`send(T)`, `complete()`, and `fail(E)` consume one issued credit and return
`Future<Option<SelectResult>>`. Their publication select is ordered:

1. private cancellation control;
2. frame write.

Index 1 means the frame write won; index 0 means cancellation won. Capacity zero
is true rendezvous. Only one producer publication and one consumer pull are
admitted at a time.

The writer slot remains claimed until `next_signal()` consumes the frame or
consumer cancellation revokes the publication. Thus a buffered write Future may
settle early without admitting an unbounded second producer registration.

## Linearized source state

All destructive marker read/restore probes are serialized by the private
capacity-one `state_busy` gate. The gate covers only synchronous state
observation/claim turns. It is never held across `await`, `nb select`, user
callbacks, or producer/consumer rendezvous.

`next_signal()` registers its stop-vs-frame select outside the gate. After a
frame wins, it re-enters the state gate before exposing the frame so a committed
consumer cancellation suppresses later NEXT/terminal delivery. A frame may
already have been consumed by the winning select; cancellation cannot undo a
committed channel transfer.

`cancel()` revokes unused producer demand and the writer slot, then signals both
private stop channels outside `state_busy`. An already issued consumer request
remains claimed until `next_signal()` observes CANCELLED, so cancellation is a
real terminal outcome rather than a fabricated “missing request” error.

## Ownership boundaries

The frame channel is private and carries only `Result<Option<T>,E>`.
The historical dependency is the migrated Java stack
[#831](https://github.com/atto-lang/atto-source.java/pull/831) +
[#843](https://github.com/atto-lang/atto-source.java/pull/843) (formerly #1193 +
#1218 in the archived repository), head `3d5fe12329b8fc45249a87b836e9431e3ab89893`.
It proposes recursively data-only payload admission and inferred generic obligations.
The current diagnostic `compiler.lock` is `418c1d69e5d5aa3a281adf317260b5eff6342b8a`, tree
`4094ac21f99ae6b6970dc0e9ee92451ea371f94d`, the direct test-only successor of `3524a7cc8cb1a2a9214e6fdfe0927a735e7f5a05`.
The previous exact-pin run 47994748209 failed Maven testCompile because two
imports were absent from BoundedQueueSourceSurfaceTest. The successor adds
only those imports; no compiler production source or test assertion changes.
Historical run 47681853873 on the successor built the compiler but failed
bounded-queue typed-throw parsing and Rx try/finally parsing. Both material
checks remain required; neither is waived. No guest compatibility is claimed.

Consumer cancellation never closes or cancels an unrelated producer Future,
actor, or external channel. Live CreditPipe, Channel, subscription, iterator and
scheduler/select capabilities remain execution-domain local.

## Promotion gates

This is still a draft. Before promotion:

- reconcile the migrated Java #831/#843 contracts with the actual locked compiler; execute full JDK25 Maven verification and the exact guest fixture suite;
- execute this exact Rx head under its exact `compiler.lock`;
- stress cancel vs frame commit, terminal vs cancel, cap=0/cap=1 and teardown;
- prove actor/async boundary rejection of live transport/cursor state;
- add LLVM/.NET/Wasm/Forge negative or positive parity as appropriate;
- keep legacy `StreamEvent<T>` explicitly lossy; the canonical typed signal is
  `Result<Option<T>, Option<E>>`.

The checked-in Python reference model is host-only invariant evidence, not
Oreslang compiler/runtime evidence. It abstracts successful buffered commit as
part of publication, while capacity-zero commit occurs during read. Discarding a
cancelled frame in the model is logical suppression, not proof of physical
payload reclamation or a scheduler race proof.
