#!/usr/bin/env bash
# Port a contributor's pull request from the public repo (joyuno/lepons) into this private repo, keeping authorship.
#
#   scripts/port-pr.sh <PR number>
#
# Fetches the PR as a mailbox of patches (gh pr diff --patch), adds a `Ported-from: joyuno/lepons#<n>` trailer to each
# commit message, and applies them to the current branch with `git am --3way`, so each commit keeps its author.
# Never pushes. On a conflict it stops with git's am state in place and prints how to continue or give up.
# Note: a blob id depends only on content, so while the public tree matches a private commit (public-sync.sh), --3way
# finds the patch's base blobs here; a conflict means the same lines changed in private since. Resolve as printed below.
set -euo pipefail

repo="joyuno/lepons"
n="${1:-}"
case "$n" in
  ''|-h|--help|*[!0-9]*) echo "usage: $0 <PR number>   (ports joyuno/lepons PR commits onto the current branch)" >&2; [ "$n" = -h ] || [ "$n" = --help ] && exit 0; exit 2 ;;
esac

root="$(git rev-parse --show-toplevel)"
cd "$root"
[ ! -d "$(git rev-parse --git-path rebase-apply)" ] || { echo "a git am/rebase is already in progress; finish or abort it first" >&2; exit 1; }
git diff --quiet HEAD -- || { echo "tracked files have uncommitted changes; commit or stash them first" >&2; exit 1; }

echo "PR #$n state: $(gh pr view "$n" --repo "$repo" --json state,title --jq '.state + " - " + .title')"

mbox="$(mktemp)"
trap 'rm -f "$mbox"' EXIT
gh pr diff "$n" --repo "$repo" --patch \
  | awk -v t="Ported-from: $repo#$n" '
      /^From [0-9a-f]{40} /  { done = 0 }
      /^---$/ && !done       { done = 1; if (prev != "" && prev !~ /^[A-Za-z-]+: /) print ""; print t }
                             { print; prev = $0 }' > "$mbox"
head -c 5 "$mbox" | grep -q '^From ' || { echo "no patch mailbox received for PR #$n" >&2; exit 1; }

if git am --3way < "$mbox"; then
  git log --oneline -n "$(grep -c '^From [0-9a-f]\{40\} ' "$mbox")"
  echo "ported PR #$n (not pushed)"
else
  cat >&2 <<MSG

Conflict while applying PR #$n. Nothing is lost; git is paused mid-way.
  1. fix the conflicted files, then: git add <files> && git am --continue
  2. or give up and restore the branch: git am --abort
MSG
  exit 1
fi
