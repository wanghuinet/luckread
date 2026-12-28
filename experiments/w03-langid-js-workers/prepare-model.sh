#!/usr/bin/env bash
set -euo pipefail

readonly UPSTREAM_COMMIT="92b670ec3bed2aae5a6ba4c6321a169493dd7033"
readonly UPSTREAM_REPOSITORY="https://github.com/saffsd/langid.js.git"
readonly SOURCE_DIR="/tmp/luckread-langid-js-upstream"

rm -rf "$SOURCE_DIR"
git init "$SOURCE_DIR"
git -C "$SOURCE_DIR" remote add origin "$UPSTREAM_REPOSITORY"
git -C "$SOURCE_DIR" fetch --depth=1 origin "$UPSTREAM_COMMIT"
git -C "$SOURCE_DIR" checkout --detach FETCH_HEAD

actual_commit="$(git -C "$SOURCE_DIR" rev-parse HEAD)"
test "$actual_commit" = "$UPSTREAM_COMMIT"

cp "$SOURCE_DIR/langid-model-full.js" ./langid-model-full.js
cp "$SOURCE_DIR/langid.js" ./langid-source.js

model_sha="$(sha256sum ./langid-model-full.js | awk '{print $1}')"
source_sha="$(sha256sum ./langid-source.js | awk '{print $1}')"
echo "LANGIDJS_UPSTREAM_COMMIT=$actual_commit"
echo "LANGIDJS_MODEL_BYTES=$(wc -c < ./langid-model-full.js)"
echo "LANGIDJS_MODEL_SHA256=$model_sha"
echo "LANGIDJS_SOURCE_SHA256=$source_sha"

# Keep the upstream model and classifier in one module scope, remove verbose
# per-request diagnostics, and expose the classifier as an ESM default export.
sed '/console\.log/d' ./langid-source.js > ./langid-clean.js
cat ./langid-model-full.js ./langid-clean.js > ./langid-bundle.js
printf '\nexport default langid;\n' >> ./langid-bundle.js
echo "LANGIDJS_BUNDLE_BYTES=$(wc -c < ./langid-bundle.js)"
