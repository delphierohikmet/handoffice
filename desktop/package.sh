#!/usr/bin/env bash
set -euo pipefail

DESKTOP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$DESKTOP_DIR/.." && pwd)"

UNAME_S="$(uname -s)"
case "$UNAME_S" in
  Darwin) OS_NAME="macos" ;;
  Linux)  OS_NAME="linux" ;;
  *)      OS_NAME="$(echo "$UNAME_S" | tr '[:upper:]' '[:lower:]')" ;;
esac

DIST_ROOT="$DESKTOP_DIR/dist"
OUT_DIR="$DIST_ROOT/Handoffice-$OS_NAME"
CORE_DIR="$OUT_DIR/core"
ZIP_PATH="$DIST_ROOT/Handoffice-$OS_NAME.zip"

# Keep the builder's folder names out of the program.
(cd "$DESKTOP_DIR" && CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$HOME=~" cargo build --release)

BIN_SOURCE="$DESKTOP_DIR/target/release/handoffice-desktop"
if [[ ! -f "$BIN_SOURCE" ]]; then
  echo "Expected binary not found at $BIN_SOURCE" >&2
  exit 1
fi

rm -rf "$OUT_DIR" "$ZIP_PATH"
mkdir -p "$CORE_DIR"

cp "$BIN_SOURCE" "$OUT_DIR/handoffice-desktop"
chmod +x "$OUT_DIR/handoffice-desktop"

for item in bin src web package.json LICENSE; do
  if [[ ! -e "$REPO_DIR/$item" ]]; then
    echo "Missing core item: $REPO_DIR/$item" >&2
    exit 1
  fi
  cp -R "$REPO_DIR/$item" "$CORE_DIR/$item"
done

(cd "$DIST_ROOT" && zip -r "$ZIP_PATH" "Handoffice-$OS_NAME" >/dev/null)

echo "Packaged: $OUT_DIR"
echo "Archive:  $ZIP_PATH"
ls -lh "$OUT_DIR/handoffice-desktop" "$ZIP_PATH"
