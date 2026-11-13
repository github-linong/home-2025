#!/usr/bin/env bash
# Upload browser TTS model weights to Aliyun OSS (prefix: static/models/)
#
# Required env (or ALIBABA_CLOUD_ACCESS_KEY_ID / ALIBABA_CLOUD_ACCESS_KEY_SECRET):
#   OSS_ACCESS_KEY_ID / OSS_ACCESS_KEY_SECRET
# Optional:
#   OSS_ENDPOINT  default: oss-cn-beijing.aliyuncs.com
#   OSS_BUCKET    default: hone-2023
#   OSS_PREFIX    default: static/models
#   OSSUTIL       path to ossutil binary
#
# Usage:
#   export OSS_ACCESS_KEY_ID=... OSS_ACCESS_KEY_SECRET=...
#   npm run sync:models:to-oss

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODELS_SRC="${MODELS_SRC:-$ROOT/apps/web/public/models}"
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

echo "Target: oss://${OSS_BUCKET}/${OSS_PREFIX}/"
for dir in "${DIRS[@]}"; do
  SRC="${MODELS_SRC}/${dir}"
  if [[ ! -d "$SRC" ]]; then
    echo "Skip missing: $SRC" >&2
    continue
  fi
  echo "Uploading $dir ($(du -sh "$SRC" | awk '{print $1}'))..."
  "$OSSUTIL" -c "$CONFIG" cp -r "$SRC/" "oss://${OSS_BUCKET}/${OSS_PREFIX}/${dir}/" \
    --update \
    --jobs 8 \
    --parallel 4 \
    --checkpoint-dir "/tmp/ossutil-checkpoint-models-${OSS_BUCKET}"
done

echo "Done. Public via site proxy: /static/models/<dir>/..."
echo "  https://www.lilnong.top/static/models/kokoro/config.json"
