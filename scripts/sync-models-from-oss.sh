#!/usr/bin/env bash
# Download browser TTS model weights from OSS into apps/web/public/models/
#
# Required env (or ALIBABA_CLOUD_ACCESS_KEY_ID / ALIBABA_CLOUD_ACCESS_KEY_SECRET):
#   OSS_ACCESS_KEY_ID / OSS_ACCESS_KEY_SECRET
# Optional:
#   OSS_ENDPOINT  default: oss-cn-beijing.aliyuncs.com
#   OSS_BUCKET    default: hone-2023
#   OSS_PREFIX    default: static/models
#   MODELS_DEST   default: apps/web/public/models
#
# Usage:
#   export OSS_ACCESS_KEY_ID=... OSS_ACCESS_KEY_SECRET=...
#   npm run sync:models:from-oss

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODELS_DEST="${MODELS_DEST:-$ROOT/apps/web/public/models}"
OSS_PREFIX="${OSS_PREFIX:-static/models}"
OSS_ENDPOINT="${OSS_ENDPOINT:-oss-cn-beijing.aliyuncs.com}"
OSS_BUCKET="${OSS_BUCKET:-hone-2023}"
OSSUTIL="${OSSUTIL:-$(command -v ossutil || true)}"
OSSUTIL="${OSSUTIL:-/tmp/ossutil-bin/ossutil}"

OSS_ACCESS_KEY_ID="${OSS_ACCESS_KEY_ID:-${ALIBABA_CLOUD_ACCESS_KEY_ID:-}}"
OSS_ACCESS_KEY_SECRET="${OSS_ACCESS_KEY_SECRET:-${ALIBABA_CLOUD_ACCESS_KEY_SECRET:-}}"

for var in OSS_ENDPOINT OSS_BUCKET OSS_ACCESS_KEY_ID OSS_ACCESS_KEY_SECRET; do
  if [[ -z "${!var:-}" ]]; then
    echo "Missing env: $var" >&2
    exit 1
  fi
done

if [[ ! -x "$OSSUTIL" ]]; then
  echo "ossutil not found: $OSSUTIL" >&2
  exit 1
fi

DIRS=(kitten kokoro sanotts)
CONFIG="$(mktemp)"
trap 'rm -f "$CONFIG"' EXIT

cat > "$CONFIG" <<EOF
[Credentials]
language=CH
endpoint=https://${OSS_ENDPOINT}
accessKeyID=${OSS_ACCESS_KEY_ID}
accessKeySecret=${OSS_ACCESS_KEY_SECRET}
EOF

mkdir -p "$MODELS_DEST"
echo "From: oss://${OSS_BUCKET}/${OSS_PREFIX}/"
echo "To:   $MODELS_DEST/"
for dir in "${DIRS[@]}"; do
  mkdir -p "${MODELS_DEST}/${dir}"
  echo "Downloading $dir..."
  "$OSSUTIL" -c "$CONFIG" cp -r "oss://${OSS_BUCKET}/${OSS_PREFIX}/${dir}/" "${MODELS_DEST}/${dir}/" \
    --update \
    --jobs 8 \
    --parallel 4 \
    --checkpoint-dir "/tmp/ossutil-checkpoint-models-from-${OSS_BUCKET}"
done

echo "Done."
