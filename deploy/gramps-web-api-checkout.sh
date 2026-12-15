#!/bin/sh
# Check out the gramps-web-api that deploy/gramps-web-api-ref asks for.
#
# Usage: gramps-web-api-checkout.sh REF_FILE DEST [FALLBACK]
#
# REF_FILE with no entries (only comments): DEST gets FALLBACK, a release
# tag or branch, as a shallow clone. With no FALLBACK either, DEST is left
# as an empty folder (deploy/Dockerfile then keeps its base image's copy).
#
# Otherwise the first entry is the base, a branch name or a full commit
# SHA, and every later entry is a full commit SHA (usually a pull
# request's head) merged on top of it, in order. A merge conflict fails
# the build. Used by every build (see REF_FILE), so they all agree.
set -eu

ref_file=$1
dest=$2
fallback=${3:-}
url=https://github.com/gramps-project/gramps-web-api

entries=$(sed 's/#.*//' "$ref_file" | tr -s ' \t\r' '\n\n\n' | sed '/^$/d')

if [ -z "$entries" ]; then
  mkdir -p "$dest"
  if [ -n "$fallback" ]; then
    echo "gramps-web-api: $fallback"
    git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$fallback" "$url" "$dest"
  else
    echo "gramps-web-api: no override in $ref_file"
  fi
  exit 0
fi

base=$(printf '%s\n' "$entries" | head -n 1)
merges=$(printf '%s\n' "$entries" | tail -n +2)
for sha in $merges; do
  if ! printf '%s' "$sha" | grep -Eq '^[0-9a-f]{40}$'; then
    echo "error: $ref_file: '$sha' must be a full 40-character commit SHA" >&2
    exit 1
  fi
done

mkdir -p "$dest"
git -C "$dest" init --quiet
git -C "$dest" remote add origin "$url"
# Every commit but no file contents up front: merging needs the history
# to find each merge base, and git fetches the files it touches as needed.
git -C "$dest" fetch --quiet --filter=blob:none origin "$base"
git -C "$dest" -c advice.detachedHead=false checkout --quiet FETCH_HEAD
echo "gramps-web-api: $base at $(git -C "$dest" rev-parse HEAD)"
for sha in $merges; do
  git -C "$dest" fetch --quiet --filter=blob:none origin "$sha"
  git -C "$dest" -c user.name="gramps-connect build" \
    -c user.email="build@gramps-connect.invalid" \
    merge --quiet --no-edit -m "Merge $sha" "$sha"
  echo "gramps-web-api: merged $sha"
done
