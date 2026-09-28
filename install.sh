#!/bin/zsh
# GRABBR installer. Safe to run again at any time (idempotent).
#
#   ./install.sh          copy the companion into ~/.grabbr/host (normal use)
#   ./install.sh --link   symlink ~/.grabbr/host to this repo's companion/ (development)
#
# What it does:
#   1. checks this is an arm64 Mac, not running under Rosetta
#   2. brew installs ffmpeg, deno, python@3.12 if missing, and checks they're arm64
#   3. creates ~/.grabbr/venv (Python 3.12) and installs the companion's packages
#   4. installs the companion code + launcher into ~/.grabbr/host
#   5. generates the extension signing key once (pins the extension ID)
#   6. writes Chrome's native messaging host manifest for that ID
#   7. runs a hello round-trip through the host, like Chrome would
set -euo pipefail

REPO="${0:A:h}"
GRABBR_HOME="$HOME/.grabbr"
HOST_NAME="fun.staraep.grabbr"
NM_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
MODE="copy"
[[ "${1:-}" == "--link" ]] && MODE="link"

step() { print -P "\n%F{blue}%B==>%b%f %B$*%b"; }
ok()   { print -P "  %F{green}✓%f $*"; }
warn() { print -P "  %F{yellow}!%f $*"; }
fail() { print -P "  %F{red}✗ $*%f" >&2; exit 1; }

require_arm64() {
  local label="$1" bin archs
  bin="$(realpath "$2")"
  archs="$(lipo -archs "$bin" 2>/dev/null)" || fail "$label: couldn't read architectures of $bin"
  [[ " $archs " == *" arm64 "* ]] || fail "$label is '$archs' ($bin). GRABBR only runs arm64 binaries (no Rosetta)."
  ok "$label: $archs"
}

step "Checking this Mac"
[[ "$(uname -s)" == "Darwin" ]] || fail "GRABBR's companion is macOS-only."
[[ "$(uname -m)" == "arm64" ]] || fail "Apple Silicon (arm64) required."
[[ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" == "0" ]] \
  || fail "This shell is running under Rosetta. Open a native Terminal and run again."
ok "macOS $(sw_vers -productVersion), $(uname -m), native"

step "Homebrew packages"
command -v brew >/dev/null || fail "Homebrew is missing. Install it from https://brew.sh first."
for formula in ffmpeg deno python@3.12; do
  if brew list --versions "$formula" >/dev/null 2>&1; then
    ok "$formula $(brew list --versions "$formula" | awk '{print $2}')"
  else
    print "  installing $formula…"
    brew install "$formula"
  fi
done
BREW="$(brew --prefix)"
PY312="$BREW/opt/python@3.12/bin/python3.12"
require_arm64 "ffmpeg" "$BREW/bin/ffmpeg"
require_arm64 "deno" "$BREW/bin/deno"
require_arm64 "python3.12" "$PY312"

step "Companion folders"
mkdir -p "$GRABBR_HOME"/{logs,tmp,keys,bin}
chmod 700 "$GRABBR_HOME/keys"
ok "$GRABBR_HOME"

step "Python environment"
VENV="$GRABBR_HOME/venv"
if [[ -x "$VENV/bin/python" ]] && "$VENV/bin/python" -c 'import sys; sys.exit(sys.version_info[:2] != (3, 12))' 2>/dev/null; then
  ok "venv exists"
else
  rm -rf "$VENV"
  "$PY312" -m venv "$VENV"
  ok "created venv"
fi
"$VENV/bin/python" -m pip install --quiet --disable-pip-version-check -U pip
"$VENV/bin/python" -m pip install --quiet --disable-pip-version-check -U \
  -r "$REPO/companion/requirements.txt" -r "$REPO/companion/requirements-dev.txt"
[[ "$("$VENV/bin/python" -c 'import platform; print(platform.machine())')" == "arm64" ]] || fail "venv Python isn't running as arm64"
ok "yt-dlp $("$VENV/bin/python" -c 'from yt_dlp.version import __version__ as v; print(v)'), python $("$VENV/bin/python" -c 'import platform; print(platform.python_version())') (arm64)"
# Every compiled extension in the venv (numpy, numba, pedalboard, soundfile…) must be arm64 too.
non_arm=()
while IFS= read -r -d '' lib; do
  [[ " $(lipo -archs "$lib" 2>/dev/null) " == *" arm64 "* ]] || non_arm+=("$lib")
done < <(find "$VENV/lib" \( -name '*.so' -o -name '*.dylib' \) -print0)
(( ${#non_arm} == 0 )) || fail "not arm64: ${non_arm[*]}"
ok "all native libraries in the venv are arm64"
ok "audio tools: librosa $("$VENV/bin/python" -c 'import librosa; print(librosa.__version__)'), pedalboard $("$VENV/bin/python" -c 'import pedalboard; print(pedalboard.__version__)')"
ok "editor tools: demucs $("$VENV/bin/python" -c 'import demucs; print(demucs.__version__)'), torch $("$VENV/bin/python" -c 'import torch; print(torch.__version__, "mps" if torch.backends.mps.is_available() else "cpu")')"

step "Companion code ($MODE)"
HOST_DIR="$GRABBR_HOME/host"
if [[ "$MODE" == "link" ]]; then
  [[ -d "$HOST_DIR" && ! -L "$HOST_DIR" ]] && rm -rf "$HOST_DIR"
  ln -sfn "$REPO/companion" "$HOST_DIR"
  ok "$HOST_DIR -> $REPO/companion"
else
  [[ -L "$HOST_DIR" ]] && rm "$HOST_DIR"
  mkdir -p "$HOST_DIR"
  rsync -a --delete --exclude tests --exclude __pycache__ --exclude .pytest_cache "$REPO/companion/" "$HOST_DIR/"
  ok "copied to $HOST_DIR"
fi
chmod +x "$HOST_DIR/grabbr-host.sh"

step "Models for Tools (stems + downbeats, downloaded once)"
mkdir -p "$GRABBR_HOME/models"
"$VENV/bin/python" "$HOST_DIR/prefetch_models.py" | sed 's/^/  /' \
  || warn "Some models didn't download. Stems/downbeats stay unavailable until install.sh runs again."
ok "models in $GRABBR_HOME/models (the companion runs them offline)"

step "Extension key (pins the extension ID)"
KEY="$GRABBR_HOME/keys/extension.pem"
if [[ ! -f "$KEY" ]]; then
  openssl genrsa -out "$KEY" 2048 2>/dev/null
  chmod 600 "$KEY"
  ok "generated $KEY (keep it: it defines the extension ID)"
else
  ok "using existing $KEY"
fi
PUBKEY="$(openssl rsa -in "$KEY" -pubout -outform DER 2>/dev/null | openssl base64 -A)"
EXT_ID="$(openssl rsa -in "$KEY" -pubout -outform DER 2>/dev/null | shasum -a 256 | head -c 32 | tr 0-9a-f a-p)"
print -rn -- "$PUBKEY" > "$REPO/extension/.grabbr-key"
ok "extension ID: $EXT_ID"
ok "public key written to extension/.grabbr-key (read by wxt.config.ts)"

step "Chrome native messaging host"
mkdir -p "$NM_DIR"
MANIFEST="$NM_DIR/$HOST_NAME.json"
cat > "$MANIFEST" <<JSON
{
  "name": "$HOST_NAME",
  "description": "GRABBR companion",
  "path": "$HOST_DIR/grabbr-host.sh",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXT_ID/"]
}
JSON
"$VENV/bin/python" -m json.tool "$MANIFEST" >/dev/null || fail "manifest isn't valid JSON"
ok "$MANIFEST"

step "Topaz Video (optional, Phase 5)"
TOPAZ=(/Applications/Topaz*.app(N))
if (( ${#TOPAZ} )); then
  for app in $TOPAZ; do
    if [[ -x "$app/Contents/MacOS/ffmpeg" ]]; then ok "found ${app:t} (checked properly in Phase 5)"; fi
  done
else
  ok "not installed (fine: Real-ESRGAN will be the upscaler)"
fi

step "Self-test: hello through the host"
"$VENV/bin/python" "$REPO/scripts/drive_host.py" hello >/tmp/grabbr-selftest.txt 2>&1 \
  || { cat /tmp/grabbr-selftest.txt; fail "host didn't answer hello (log: $GRABBR_HOME/logs/host.log)"; }
ok "host answered hello"

print -P "\n%F{green}%BGRABBR companion installed.%b%f

Next:
  1. cd \"$REPO/extension\" && pnpm install && pnpm dev
  2. Chrome → chrome://extensions → turn on Developer mode → Load unpacked →
     choose \"$REPO/extension/.output/chrome-mv3-dev\"
  3. Check the ID shown there is  %B$EXT_ID%b
  4. Open a YouTube or TikTok video and click the GRABBR toolbar icon.
"
