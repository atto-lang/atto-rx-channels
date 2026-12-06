#!/usr/bin/env python3
"""Check two-slot to aggregate forward simulation, using exact existing models."""
import ctypes
import ctypes.util
import hashlib
import pathlib
import re
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
PINS = {
    'FlowTicketSlots.smt2': 'e49746f038b96a2d30b68956a99c51acae4a21e7',
    'FlowMultiSlot.smt2': '1f9860acbbbc506a5e5988085a3b9ae8b0a1b853',
}
SAFETY = ('initial-projection', 'projection-valid', 'all-steps-simulate',
          'cancel-pending-bytes-preserved', 'stale-callback-stutters',
          'observed-release-matches-byte-delta', 'closed-drain-rank-refines')
WITNESSES = ('negative-drop-pending-charge', 'negative-release-wrong-size',
             'positive-two-occupied-slots')


def prelude(name):
    data = (ROOT / 'formal' / name).read_bytes()
    blob = hashlib.sha1(f'blob {len(data)}\0'.encode() + data).hexdigest()
    if blob != PINS[name]:
        raise RuntimeError(f'unreviewed model blob {name}: {blob}')
    marker = '(declare-const s State)'
    source = data.decode('utf-8')
    if source.count(marker) != 1:
        raise RuntimeError('ambiguous model boundary')
    return source.split(marker, 1)[0]


def model():
    explicit = prelude('FlowTicketSlots.smt2')
    aggregate = prelude('FlowMultiSlot.smt2')
    for line in ('(set-logic ALL)\n', '(declare-const B Int)\n',
                 '(declare-const D Int)\n', '(assert (and (> K 0) (> B 0) (> D 0)))\n'):
        if aggregate.count(line) != 1:
            raise RuntimeError('aggregate prelude changed')
        aggregate = aggregate.replace(line, '')
    names = set('State S live r c o p rb cb ob pb free granted spent revoked slots bytes bucket take-ok valid step'.split())
    aggregate = re.sub(r'[^\s()]+', lambda m: 'agg_' + m[0] if m[0] in names else m[0], aggregate)
    return explicit + aggregate + r'''
(assert (= K 2))
(define-fun count-phase ((s State) (p Int)) Int
 (+ (ite (= (phase (a s)) p) 1 0) (ite (= (phase (b s)) p) 1 0)))
(define-fun sum-phase ((s State) (p Int)) Int
 (+ (ite (= (phase (a s)) p) (size (a s)) 0) (ite (= (phase (b s)) p) (size (b s)) 0)))
(define-fun project ((s State)) agg_State
 (agg_S (live s) (count-phase s 1) (count-phase s 2) (count-phase s 3) (count-phase s 4)
 (sum-phase s 1) (sum-phase s 2) (sum-phase s 3) (sum-phase s 4)
 (free s) (granted s) (spent s) (revoked s)))
(declare-const s State)
(declare-const op Int)
(declare-const left Bool)
(declare-const g Int)
(declare-const t Int)
(declare-const v Int)
(define-fun post () State (step s op left g t v))
(define-fun arg () Int (ite (callback op) (size (selected s left)) v))
(define-fun before () agg_State (project s))
(define-fun after () agg_State (project post))
(define-fun abstract-post () agg_State (agg_step before op arg))
(define-fun rank ((x agg_State)) Int (+ (* 2 (agg_c x)) (agg_o x) (agg_p x)))
(echo "initial-projection")
(push) (assert (distinct (project (S 0 0 true empty empty 0 0 0 0)) (agg_S true 0 0 0 0 0 0 0 0 0 0 0 0))) (check-sat) (pop)
(echo "projection-valid")
(push) (assert (valid s)) (assert (not (agg_valid before))) (check-sat) (pop)
(echo "all-steps-simulate")
(push) (assert (valid s)) (assert (distinct before after)) (assert (distinct after abstract-post)) (check-sat) (pop)
(echo "cancel-pending-bytes-preserved")
(push) (assert (valid s)) (assert (= op 6)) (assert (distinct (agg_bytes before) (agg_bytes after))) (check-sat) (pop)
(echo "stale-callback-stutters")
(push) (assert (valid s)) (assert (callback op)) (assert (or (distinct g (epoch s)) (distinct t (ticket (selected s left))))) (assert (distinct before after)) (check-sat) (pop)
(echo "observed-release-matches-byte-delta")
(push) (assert (valid s)) (assert (= op 5)) (assert (distinct before after)) (assert (distinct (- (agg_bytes before) (agg_bytes after)) (size (selected s left)))) (check-sat) (pop)
(echo "closed-drain-rank-refines")
(push) (assert (valid s)) (assert (not (live s))) (assert (or (= op 4) (= op 5) (= op 7))) (assert (distinct before after)) (assert (>= (rank after) (rank before))) (check-sat) (pop)
(echo "negative-drop-pending-charge")
(push) (assert (valid s)) (assert (not (live s))) (assert (> (sum-phase s 4) 0)) (assert (< (- (agg_bytes before) (sum-phase s 4)) (bytes s))) (check-sat) (pop)
(echo "negative-release-wrong-size")
(push) (assert (valid s)) (assert (= op 5)) (assert (distinct before after)) (assert (distinct v arg)) (assert (agg_take-ok (agg_o before) (agg_ob before) v)) (assert (distinct after (agg_step before op v))) (check-sat) (pop)
(echo "positive-two-occupied-slots")
(push) (assert (valid s)) (assert (= (agg_slots before) 2)) (check-sat) (pop)
'''


def solve_library():
    name = ctypes.util.find_library('z3')
    if not name:
        raise RuntimeError('Z3 executable or shared library required')
    z3 = ctypes.CDLL(name)
    z3.Z3_mk_config.restype = ctypes.c_void_p
    z3.Z3_mk_context.argtypes = [ctypes.c_void_p]
    z3.Z3_mk_context.restype = ctypes.c_void_p
    z3.Z3_eval_smtlib2_string.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
    z3.Z3_eval_smtlib2_string.restype = ctypes.c_char_p
    z3.Z3_del_context.argtypes = [ctypes.c_void_p]
    z3.Z3_del_config.argtypes = [ctypes.c_void_p]
    cfg = z3.Z3_mk_config()
    ctx = z3.Z3_mk_context(cfg)
    try:
        sys.stdout.write(z3.Z3_eval_smtlib2_string(ctx, model().encode()).decode())
    finally:
        z3.Z3_del_context(ctx)
        z3.Z3_del_config(cfg)


def main():
    exe = shutil.which('z3')
    argv = [exe, '-in', '-smt2'] if exe else [sys.executable, str(pathlib.Path(__file__).resolve()), '--library']
    result = subprocess.run(argv, input=model() if exe else '', capture_output=True, text=True, timeout=60, check=True)
    expected = [v for name in SAFETY for v in (name, 'unsat')] + [v for name in WITNESSES for v in (name, 'sat')]
    if result.stderr.strip() or result.stdout.splitlines() != expected:
        raise RuntimeError(f'Unexpected solver transcript: {result.stdout!r}; {result.stderr!r}')
    print(result.stdout, end='')
    print(f'FLOW_REFINEMENT_PASS safety={len(SAFETY)} witnesses={len(WITNESSES)}')


if __name__ == '__main__':
    if sys.argv[1:] == ['--library']:
        solve_library()
    elif not sys.argv[1:]:
        main()
    else:
        raise SystemExit('usage: check-flow-refinement.py')
