#!/usr/bin/env bash
# CI signing step: signs every installable asset in dist/ with the
# UPDATE_SIGNING_KEY repository secret, writes NAME.sig next to each file, and
# refuses to continue when the key is missing or an asset stayed unsigned. It
# signs the same list the upload guard checks, so the two cannot disagree.
#
#   UPDATE_SIGNING_KEY="$(cat key.pem)" bash scripts/publish/sign-assets.sh linux
#
# The key is passed through the environment and is never printed or written to
# disk. See docs/UPDATE_SIGNING.md.

set -euo pipefail
source "$(dirname -- "$0")/lib.sh"

TARGET="${1:-}"
case "$TARGET" in
  windows|linux|macos) ;;
  *) die "usage: sign-assets.sh windows|linux|macos" ;;
esac

load_release

if [ -z "${UPDATE_SIGNING_KEY:-}" ]; then
  die "UPDATE_SIGNING_KEY is not set. Add the Ed25519 update signing private key as a repository secret before releasing; unsigned releases are refused."
fi

# The same list the upload guard checks: every top-level dist/ file that is an
# installable, whatever arch or combined name it carries.
files=()
while IFS= read -r file; do
  [ -n "$file" ] && files+=("$file")
done < <(signable_asset_paths)

((${#files[@]} > 0)) || die "no installable $TARGET assets in dist/ for $VERSION"

step "Signing ${#files[@]} $TARGET asset(s)"
node "$REPO_ROOT/scripts/sign-release-assets.js" "${files[@]}"
require_signatures_for_dist
