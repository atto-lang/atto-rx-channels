#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
export PYTHONDONTWRITEBYTECODE=1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp ../credit_gate_model.py "$work/oracle.py"
cp vectors.py protocol.c native.c run.mjs Credit.java "$work/"
cd "$work"
python3 vectors.py
clang -Wall -Wextra -Werror -O2 protocol.c native.c -o native
clang --target=wasm32 -nostdlib -O2 -Wl,--no-entry -Wl,--export=protocol protocol.c -o protocol.wasm
./native < vectors.txt
node run.mjs
javac Credit.java
java Credit
python3 - <<'PY'
from pathlib import Path
source=Path('protocol.c').read_text()
mutations={'duplicate-demand':('!(v&(R|X|T))','!(v&(X|T))'), 'no-credit':('(v&C) && !(v&(X|F|W))','!(v&(X|F|W))'), 'fake-rendezvous':('(cap>0 || (v&P))','(cap>=0 || (v&P))'), 'delivery-after-cancel':('if(v&X){','if((v&X) && !(v&M)){'), 'erase-request':('n=(v|X)&~C;','n=(v|X)&~(C|R);')}
for name,(old,new) in mutations.items():
    assert source.count(old)==1,name
    Path('mutant-'+name+'.c').write_text(source.replace(old,new))
PY
for mutant in mutant-*.c; do
    clang -O2 "$mutant" native.c -o mutant
    rc=0
    ./mutant < vectors.txt > mutant.out 2> mutant.err || rc=$?
    if [[ $rc != 42 ]] || ! grep -q '^MISMATCH cap=' mutant.err; then
        echo "ERROR expected semantic counterexample, not exit $rc: $mutant" >&2
        exit 1
    fi
    echo "Rejected $mutant: $(cat mutant.err)"
done
