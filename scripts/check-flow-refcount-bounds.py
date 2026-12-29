#!/usr/bin/env python3
"""Check every reference-count obligation and mutation witness with Z3."""
import ctypes
import ctypes.util
import pathlib
import shutil
import subprocess
import sys

MODEL = pathlib.Path(__file__).resolve().parents[1] / 'formal' / 'FlowRefcountBounds.smt2'
SAFETY = ('initial-valid', 'retain-inductive', 'release-inductive', 'retain-strict-increase', 'release-strict-decrease', 'cap-exhaustion-inert', 'identity-exhaustion-inert', 'unauthorized-release-inert', 'nonfinal-release-retains-charge', 'final-release-clears-charge', 'zero-is-absorbing', 'retain-preserves-charge')
MUTANTS = ('negative-unchecked-retain', 'negative-unchecked-release', 'negative-premature-free', 'positive-last-identity-and-release')


def library_run():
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
        sys.stdout.write(z3.Z3_eval_smtlib2_string(ctx, MODEL.read_bytes()).decode())
    finally:
        z3.Z3_del_context(ctx)
        z3.Z3_del_config(cfg)


def main():
    executable = shutil.which('z3')
    command = ([executable, '-smt2', str(MODEL)] if executable else
               [sys.executable, str(pathlib.Path(__file__).resolve()), '--library'])
    result = subprocess.run(command, capture_output=True, text=True, timeout=60, check=True)
    expected = [item for name in SAFETY for item in (name, 'unsat')]
    expected += [item for name in MUTANTS for item in (name, 'sat')]
    if result.stderr.strip() or result.stdout.splitlines() != expected:
        raise RuntimeError(f'Unexpected solver transcript: {result.stdout!r}; {result.stderr!r}')
    print(result.stdout, end='')
    print(f'FLOW_REFCOUNT_BOUNDS_PASS safety={len(SAFETY)} witnesses={len(MUTANTS)}')


if __name__ == '__main__':
    if sys.argv[1:] == ['--library']:
        library_run()
    elif not sys.argv[1:]:
        main()
    else:
        raise SystemExit('usage: check-flow-refcount-bounds.py')
