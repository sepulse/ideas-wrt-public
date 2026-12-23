#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Generate and sign ota/latest.json + ota/latest.json.sig for IDEAS WRT Public OTA.
#
# Usage:
#   sh tools/publish-ota.sh <version> <sysupgrade.bin> [notes] [key_path] [sysupgrade_url]
#
# Example:
#   sh tools/publish-ota.sh 1.0.1-public dist/ideaswrt-1.0.1-public-...-sysupgrade.bin \
#     "Bugfix release" "$HOME/.ideaswrt-ota/release.key"
set -eu

[ "$#" -ge 2 ] || {
	echo "Usage: $0 <X.Y.Z-public> <sysupgrade.bin> [notes] [key_path] [sysupgrade_url]" >&2
	exit 1
}

VERSION=$1
IMAGE=$2
NOTES=${3:-"IDEAS WRT Public release $VERSION"}
KEY=${4:-"$HOME/.ideaswrt-ota/release.key"}
PUB=${PUBLIC_KEY_PATH:-"$(dirname "$KEY")/release.pub"}
BASE_URL=${OTA_IMAGE_BASE_URL:-"https://raw.githubusercontent.com/sepulse/ideas-wrt-public/main/dist"}
FILENAME=$(basename "$IMAGE")
IMAGE_URL=${5:-"$BASE_URL/$FILENAME"}
RELEASED=$(date -u +%Y-%m-%d)

case "$VERSION" in
	[0-9]*.[0-9]*.[0-9]*-public) ;;
	*) echo "Invalid version '$VERSION' (expected X.Y.Z-public)" >&2; exit 1 ;;
esac
case "$IMAGE_URL" in
	https://*gn630v*sysupgrade.bin) ;;
	*) echo "Invalid sysupgrade URL '$IMAGE_URL'" >&2; exit 1 ;;
esac
[ -f "$IMAGE" ] || { echo "Missing image: $IMAGE" >&2; exit 1; }
[ -f "$KEY" ] || { echo "Missing private key: $KEY" >&2; exit 1; }
[ -f "$PUB" ] || { echo "Missing public key: $PUB" >&2; exit 1; }

USIGN=${USIGN:-$(command -v usign 2>/dev/null || echo "$HOME/ideaswrt-build/openwrt/staging_dir/host/bin/usign")}
[ -x "$USIGN" ] || { echo "Missing usign binary (set USIGN=/path/to/usign)" >&2; exit 1; }

SHA256=$(sha256sum "$IMAGE" | cut -d' ' -f1)
HERE=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$HERE/ota"

python3 - "$HERE/ota/latest.json" "$VERSION" "$RELEASED" "$NOTES" "$IMAGE_URL" "$SHA256" <<'PY'
import json, sys
from pathlib import Path
out, version, released, notes, url, sha256 = sys.argv[1:7]
data = {
    "board": "skyworth,gn630v",
    "edition": "public",
    "version": version,
    "released": released,
    "notes": notes,
    "sysupgrade_url": url,
    "sha256": sha256,
}
Path(out).write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8", newline="\n")
PY

"$USIGN" -S -s "$KEY" -m "$HERE/ota/latest.json" -x "$HERE/ota/latest.json.sig"
"$USIGN" -V -p "$PUB" -m "$HERE/ota/latest.json" -x "$HERE/ota/latest.json.sig"
cp "$PUB" "$HERE/ota/release.pub"
echo "Signed and verified $HERE/ota/latest.json ($VERSION, sha256=$SHA256)"
