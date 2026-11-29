#!/usr/bin/env bash
# Open Floorball Vocabulary als feste Release-Version nach web/vocab/ kopieren.
# FloorTag lädt das Vokabular nie zur Laufzeit von GitHub, sondern nur diese Kopie.
# Aufruf: npm run vocab -- v0.1.2   (danach npm test)
set -euo pipefail
TAG="${1:?Release-Tag angeben, z. B. v0.1.2}"
VER="${TAG#v}"
REPO="jarse32/Open-Floorball-Vocabulary"
SRC="vocabulary/floorball-goals.json"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/web/vocab/floorball-goals-$VER.json"
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT

if ! curl -fsSL "https://raw.githubusercontent.com/$REPO/$TAG/$SRC" -o "$TMP"; then
  gh api "repos/$REPO/contents/$SRC?ref=$TAG" -H "Accept: application/vnd.github.raw" > "$TMP"
fi
GOT="$(python3 -I -c "import json,sys;print(json.load(open(sys.argv[1]))['version'])" "$TMP")"
[[ "$GOT" == "$VER" ]] || { echo "Datei meldet Version $GOT statt $VER" >&2; exit 1; }

find "$ROOT/web/vocab" -name 'floorball-goals-*.json' ! -name "floorball-goals-$VER.json" -delete
cp "$TMP" "$OUT"
chmod 644 "$OUT"
sed -i '' -E "s/^export const VOCAB_VERSION = '[^']*';/export const VOCAB_VERSION = '$VER';/" "$ROOT/web/js/vocab.js"
echo "Vokabular $VER nach web/vocab/ kopiert. Jetzt npm test ausführen."
