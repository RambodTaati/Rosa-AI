#!/usr/bin/env bash
# Rosa AI installer for Linux.
#   curl -fsSL https://raw.githubusercontent.com/RambodTaati/Rosa-AI/main/install.sh | bash

set -euo pipefail

OWNER='RambodTaati'
REPO='Rosa-AI'
INSTALL_ROOT="${ROSA_INSTALL_ROOT:-$HOME/.local/share/rosa-ai}"

download() {
  local url="$1"
  local out="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$url" -o "$out"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$out" "$url"
  else
    echo "Need curl or wget to download Rosa AI." >&2
    exit 1
  fi
}

api="https://api.github.com/repos/${OWNER}/${REPO}/releases/latest"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

download "$api" "$work/release.json"
python3 - "$work/release.json" "$work/choice" <<'PY'
import json, sys
release = json.load(open(sys.argv[1], encoding="utf-8"))
assets = {item["name"]: item["browser_download_url"] for item in release.get("assets", [])}
name = "rosa.AppImage" if "rosa.AppImage" in assets else ("rosa.tar.gz" if "rosa.tar.gz" in assets else "")
if not name or "SHA256SUMS" not in assets:
    raise SystemExit("The latest release is missing the Linux build or SHA256SUMS.")
open(sys.argv[2], "w", encoding="utf-8").write(name + "\n" + assets[name] + "\n" + assets["SHA256SUMS"] + "\n")
PY

name="$(sed -n '1p' "$work/choice")"
url="$(sed -n '2p' "$work/choice")"
sums_url="$(sed -n '3p' "$work/choice")"
download "$url" "$work/$name"
download "$sums_url" "$work/SHA256SUMS"

expected="$(awk -v file="$name" '$2 == file || $2 == "*" file { print tolower($1) }' "$work/SHA256SUMS" | head -n 1)"
actual="$(sha256sum "$work/$name" | awk '{ print tolower($1) }')"
if [[ -z "$expected" || "$expected" != "$actual" ]]; then
  echo "SHA-256 mismatch for $name." >&2
  exit 1
fi

if [[ -d "$INSTALL_ROOT/data" ]]; then
  stamp="$(date +%Y%m%d-%H%M%S)"
  backup="$INSTALL_ROOT/data/upgrade-backups/$stamp"
  mkdir -p "$backup"
  find "$INSTALL_ROOT/data" -mindepth 1 -maxdepth 1 ! -name upgrade-backups -exec cp -a {} "$backup/" \;
  echo "Backed up data to $backup"
fi

mkdir -p "$INSTALL_ROOT"
if [[ "$name" == "rosa.AppImage" ]]; then
  cp "$work/$name" "$INSTALL_ROOT/rosa.AppImage"
  chmod +x "$INSTALL_ROOT/rosa.AppImage"
  target="$INSTALL_ROOT/rosa.AppImage"
else
  tar -xzf "$work/$name" -C "$INSTALL_ROOT"
  target="$(find "$INSTALL_ROOT" -type f -name rosa | head -n 1)"
  chmod +x "$target"
fi

desktop_dir="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$desktop_dir"
cat > "$desktop_dir/rosa-ai.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Rosa AI
Comment=Local AI companion
Exec=$target
Path=$INSTALL_ROOT
Terminal=false
Categories=Utility;
EOF

if [[ "${ROSA_WITH_STRATA:-}" == "1" ]] || { [[ -t 0 ]] && read -r -p "Install Strata for local models? [y/N] " answer && [[ "$answer" == [yY] ]]; }; then
  echo "Strata is optional. If it is not installed yet, get it from https://github.com/niko1221/Strata and start it on http://127.0.0.1:8080/v1."
fi

echo "Rosa AI installed to $INSTALL_ROOT"
