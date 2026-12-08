#!/usr/bin/env bash
# Pre-build identity check for the pinned public compiler; no guest claim.
set -euo pipefail
export LC_ALL=C
deny() { printf 'COMPILER_PIN_DENIED: %s\n' "$1" >&2; exit 65; }
head="${EXPECTED_COMPILER:-}"
tree="${EXPECTED_TREE:-}"
[[ "$head" =~ ^[0-9a-f]{40}$ && "$tree" =~ ^[0-9a-f]{40}$ ]] || deny 'invalid expected identity'
while IFS='=' read -r name _; do
  [[ "$name" != GIT_* ]] || deny 'Git control environment is not allowed'
done < <(env)
[[ -f compiler.lock && ! -L compiler.lock ]] || deny 'invalid lock file'
[[ "$(cat compiler.lock)" == "$head" ]] || deny 'lock mismatch'
[[ -d .work && ! -L .work && -d .work/oreslang-source.java && ! -L .work/oreslang-source.java ]] || deny 'invalid compiler directory'
root="$(cd .work/oreslang-source.java && pwd -P)"
[[ -d "$root/.git" && ! -L "$root/.git" ]] || deny 'compiler must be a physical standalone checkout'
git_compiler() { /usr/bin/git --no-replace-objects -C "$root" "$@"; }
top="$(git_compiler rev-parse --show-toplevel)" || deny 'missing checkout'
[[ "$(cd "$top" && pwd -P)" == "$root" ]] || deny 'checkout root mismatch'
[[ "$(git_compiler rev-parse --verify 'HEAD^{commit}')" == "$head" ]] || deny 'commit mismatch'
[[ "$(git_compiler rev-parse --verify 'HEAD^{tree}')" == "$tree" ]] || deny 'tree mismatch'
git_compiler diff --quiet --exit-code || deny 'dirty tracked source'
git_compiler diff --cached --quiet --exit-code || deny 'dirty index'
[[ -z "$(git_compiler ls-files --others --exclude-standard)" ]] || deny 'untracked compiler source'
[[ -z "$(git_compiler ls-files --others --ignored --exclude-standard)" ]] || deny 'ignored compiler source'
printf 'COMPILER_PIN_VERIFIED commit=%s tree=%s\n' "$head" "$tree"
