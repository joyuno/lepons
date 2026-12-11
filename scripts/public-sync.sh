#!/usr/bin/env bash
# Export the private repo's HEAD into the public clone (joyuno/lepons) as a working-tree snapshot.
#
#   scripts/public-sync.sh [PUBLIC_CLONE] [--commit "<message>"]
#
# PUBLIC_CLONE defaults to $LEPONS_PUBLIC_DIR, else ../lepons-release (next to this repo).
# What it does: `git archive HEAD`, drops the private-only paths, keeps the public-only files (README*.md, LICENSE,
# icon.png, docs/), replaces the rest of the public tree, scans the result for company info, then stages it in the
# public clone and shows `git status --short | head` plus a diffstat. It never pushes. It commits only with --commit.
#
# The scan patterns are confidential and are NOT in this file: one regex per line in the local, untracked
# `.lepons/public-deny.txt`. A missing or empty file stops the run (fail closed). The scan runs on a temp copy first,
# so a hit leaves the public clone untouched.
# Untracked notes-*.md and apk-*/ in the public clone are never deleted or staged. Re-running with no changes is a no-op.
set -euo pipefail

pub="${LEPONS_PUBLIC_DIR:-}"
msg=""
commit=0
while [ $# -gt 0 ]; do
  case "$1" in
    --commit) [ $# -ge 2 ] || { echo "--commit needs a message" >&2; exit 2; }; commit=1; msg="$2"; shift 2 ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    -*) echo "unknown option: $1" >&2; exit 2 ;;
    *) pub="$1"; shift ;;
  esac
done

root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
pub="${pub:-$root/../lepons-release}"
[ -d "$pub/.git" ] || { echo "not a git clone: $pub" >&2; exit 1; }
pub="$(cd "$pub" && pwd)"
[ "$pub" != "$root" ] || { echo "public clone is the private repo itself" >&2; exit 1; }
# Guard against pointing at the wrong remote: the public clone's origin must be joyuno/lepons, not the private repo.
origin="$(git -C "$pub" remote get-url origin 2>/dev/null || true)"
case "$origin" in
  *joyuno/lepons|*joyuno/lepons.git) ;;
  *) echo "public clone origin is '$origin', expected joyuno/lepons" >&2; exit 1 ;;
esac

deny="$root/.lepons/public-deny.txt"
[ -f "$deny" ] || { echo "missing $deny (one regex per line); refusing to export without a scan" >&2; exit 1; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
tr -d '\r' < "$deny" | grep -v -e '^[[:space:]]*$' -e '^#' > "$tmp/deny" || true
[ -s "$tmp/deny" ] || { echo "$deny has no patterns; refusing to export without a scan" >&2; exit 1; }

git -C "$root" diff --quiet HEAD -- || echo "note: private working tree has uncommitted changes; only HEAD is exported" >&2

# Public-only files that survive the snapshot.
keep() { case "$1" in README.md|README.en.md|README.zh-CN.md|LICENSE|icon.png|docs/*) return 0 ;; esac; return 1; }

new="$tmp/tree"
mkdir "$new"
git -C "$root" archive HEAD | tar -x -C "$new"
rm -rf "$new/AGENTS.md" "$new/DECISIONS.md" "$new/README.md" "$new/docs" "$new/mobile/AGENTS.md" "$new/mobile/google-services.json"
while IFS= read -r -d '' f; do
  if keep "$f"; then mkdir -p "$new/$(dirname "$f")"; cp -p "$pub/$f" "$new/$f"; fi
done < <(git -C "$pub" ls-files -z)

# Scan file contents and file names of the would-be tree before touching the public clone.
hits="$(grep -rIlE -f "$tmp/deny" "$new" || true)"
names="$(cd "$new" && find . -type f | grep -E -f "$tmp/deny" || true)"
if [ -n "$hits$names" ]; then
  echo "company-info scan: HITS (public clone untouched)" >&2
  printf '%s\n%s\n' "$hits" "$names" | sed '/^$/d' | sed "s#^$new/##" >&2
  exit 1
fi
echo "company-info scan: 0 hits"

# Replace every tracked file except the public-only ones; untracked files (notes-*, apk-*/) are not touched.
while IFS= read -r -d '' f; do keep "$f" || rm -f "$pub/$f"; done < <(git -C "$pub" ls-files -z)
tar -C "$new" -cf - . | tar -C "$pub" -xf -
git -C "$pub" add -A -- . ':(exclude)notes-*.md' ':(exclude)apk-*'

echo "--- git status --short | head"
git -C "$pub" status --short | head
echo "--- diffstat"
git -C "$pub" diff --cached --stat | tail -n 15

if [ "$commit" = 1 ]; then
  if git -C "$pub" diff --cached --quiet; then echo "nothing to commit"; else git -C "$pub" commit -q -m "$msg" && git -C "$pub" log --oneline -1; fi
else
  echo "staged only; commit (no push) with: $0 \"$pub\" --commit \"<message>\""
fi
