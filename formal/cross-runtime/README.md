# Cross-runtime credit protocol reference checks

Run `bash formal/cross-runtime/verify.sh` from the repository root. Requires Python 3, Clang plus a Wasm linker, Node and Java (JDK 17+). The script builds in a disposable temporary directory using the adjacent checked-in abstract model as oracle.

The native C and freestanding Wasm targets share implementation code. Java and JavaScript implement the same abstract transition contract. Five deliberately weakened C variants must produce explicit semantic mismatches. This is host reference conformance, not compiled Atto guest execution, scheduler refinement, ownership cleanup or an independent proof of compiler parity.
