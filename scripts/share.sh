#!/bin/zsh
# Zips GRABBR to hand to a friend. Built from the last commit with `git archive`, so it only
# contains tracked files: never keys, node_modules, build output or anything in ~/.grabbr.
# Each Mac that runs install.sh makes its own key and extension ID.
#
#   scripts/share.sh              -> dist/grabbr-<commit>.zip (without the planning docs + screenshots)
#   scripts/share.sh --with-docs  keep blueprint/prompt/handoff/refs/screenshots in the zip
set -euo pipefail

REPO="${0:A:h:h}"
cd "$REPO"
COMMIT="$(git rev-parse --short HEAD)"
OUT="$REPO/dist/grabbr-$COMMIT.zip"
EXCLUDE=(':!prompt.md' ':!ref.md' ':!refs' ':!blueprint.md' ':!HANDOFF.md' ':!docs/screens')
[[ " $* " == *" --with-docs "* ]] && EXCLUDE=()

[[ -z "$(git status --porcelain)" ]] || print -P "%F{yellow}!%f Uncommitted changes are NOT in the zip (it's built from commit $COMMIT). Commit first if you want them."

mkdir -p "$REPO/dist"
rm -f "$OUT"
git archive --format=zip --prefix=grabbr/ -o "$OUT" HEAD -- . "${EXCLUDE[@]}"

# Belt and braces: nothing secret or machine-specific may be in there.
if leaked="$(unzip -Z1 "$OUT" | grep -E '\.pem$|\.grabbr-key$|(^|/)node_modules/|(^|/)\.output/|(^|/)\.grabbr/')"; then
  rm -f "$OUT"
  print -P "%F{red}✗ refusing to share, these shouldn't be in the zip:%f\n$leaked" >&2
  exit 1
fi

print -P "%F{green}✓%f $OUT ($(du -h "$OUT" | cut -f1), $(unzip -Z1 "$OUT" | grep -vc '/$') files)"
print "  Send it and tell them to open grabbr/FRIEND.md first."
