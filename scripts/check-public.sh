#!/usr/bin/env bash
# Pre-push guard: refuse to push commits whose tree or message matches a local denylist.
# The denylist holds private names (companies, hosts, logins) and lives outside the repo:
#   ${HELMDECK_DENYLIST:-~/.config/helmdeck-guard/denylist.txt}   one case-insensitive regex per line, # for comments.
# Install: ln -s ../../scripts/check-public.sh .git/hooks/pre-push
set -euo pipefail

denylist="${HELMDECK_DENYLIST:-$HOME/.config/helmdeck-guard/denylist.txt}"
if [[ ! -f "$denylist" ]]; then
  echo "check-public: no denylist at $denylist; skipping" >&2
  exit 0
fi
patterns="$(mktemp)"
trap 'rm -f "$patterns"' EXIT
grep -v '^\s*\(#\|$\)' "$denylist" > "$patterns" || true
[[ -s "$patterns" ]] || exit 0

zero=0000000000000000000000000000000000000000
status=0
check_commit() {
  local sha="$1"
  if git grep -I -n -i -E -f "$patterns" "$sha" -- . >&2; then
    echo "check-public: denylisted text in the tree of $sha" >&2
    status=1
  fi
  # git grep skips symlink targets; check them separately.
  if git ls-tree -r "$sha" | awk '$1 == "120000" {print $3}' | xargs -r -n1 git cat-file -p | grep -i -E -f "$patterns" >&2; then
    echo "check-public: denylisted symlink target in $sha" >&2
    status=1
  fi
  if git log -1 --format='%an <%ae>%n%B' "$sha" | grep -i -E -f "$patterns" >&2; then
    echo "check-public: denylisted text in the message or author of $sha" >&2
    status=1
  fi
}

if [[ $# -eq 2 ]]; then
  # Called as a git pre-push hook: stdin has "<local ref> <local sha> <remote ref> <remote sha>".
  while read -r _ local_sha _ remote_sha; do
    [[ "$local_sha" == "$zero" ]] && continue
    if [[ "$remote_sha" == "$zero" ]]; then range="$local_sha"; else range="$remote_sha..$local_sha"; fi
    for sha in $(git rev-list "$range"); do check_commit "$sha"; done
  done
else
  check_commit "${1:-HEAD}"
fi

[[ $status -eq 0 ]] || echo "check-public: push blocked. Fix the files or the denylist." >&2
exit $status
