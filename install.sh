#!/bin/zsh
# GRABBR installer. Safe to run again at any time (idempotent).
#
#   ./install.sh             copy the companion into ~/.grabbr/host and build the extension (normal use)
#   ./install.sh --link      symlink ~/.grabbr/host to this repo's companion/ (development)
#   ./install.sh --no-build  skip the extension build (e.g. when you run `pnpm dev` yourself)
#
# What it does:
#   1. checks this is an arm64 Mac, not running under Rosetta, with the Command Line Tools
#   2. brew installs ffmpeg, deno, python@3.12, node, pnpm if missing, and checks they're arm64
#   3. creates ~/.grabbr/venv (Python 3.12) and installs the companion's packages
#   4. installs the companion code + launcher into ~/.grabbr/host
#   5. generates the extension signing key once (pins the extension ID; one key per Mac)
#   6. writes Chrome's native messaging host manifest for that ID
#   7. builds the extension into extension/.output/chrome-mv3 (for Load unpacked)
#   8. runs a hello round-trip through the host, like Chrome would
set -euo pipefail

REPO="${0:A:h}"
GRABBR_HOME="$HOME/.grabbr"
HOST_NAME="fun.staraep.grabbr"
NM_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
MODE="copy"
[[ " $* " == *" --link "* ]] && MODE="link"
BUILD=1
[[ " $* " == *" --no-build "* ]] && BUILD=0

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
[[ "$(uname -s)" == "Darwin" ]] || fail "Use install.cmd on Windows; install.sh requires macOS."
[[ "$(uname -m)" == "arm64" ]] || fail "Apple Silicon (arm64) required."
[[ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" == "0" ]] \
  || fail "This shell is running under Rosetta. Open a native Terminal and run again."
ok "macOS $(sw_vers -productVersion), $(uname -m), native"
if ! xcode-select -p >/dev/null 2>&1; then
  xcode-select --install 2>/dev/null || true
  fail "Xcode Command Line Tools are missing. An installer dialog just opened: finish it, then run ./install.sh again."
fi
ok "Command Line Tools: $(xcode-select -p)"
# A zip that came through AirDrop/Messages/a browser is quarantined; the launcher Chrome runs must not be.
if xattr -p com.apple.quarantine "$REPO/install.sh" >/dev/null 2>&1; then
  xattr -dr com.apple.quarantine "$REPO" 2>/dev/null || true
  ok "cleared the download quarantine flag on $REPO"
fi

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
# Node + pnpm build the extension; any install that's already on PATH is fine.
for tool in node pnpm; do
  if command -v "$tool" >/dev/null; then
    ok "$tool $("$tool" --version) ($(command -v "$tool"))"
  else
    print "  installing $tool…"
    brew install "$tool"
  fi
done
require_arm64 "node" "$(command -v node)"
(( $(node -p 'process.versions.node.split(".")[0]') >= 20 )) || fail "Node $(node --version) is too old; GRABBR needs Node 20 or newer (brew upgrade node)."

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

step "Extension (built for Load unpacked)"
EXT_OUT="$REPO/extension/.output/chrome-mv3"
if (( BUILD )); then
  ( cd "$REPO/extension" && pnpm install --frozen-lockfile ) >"$GRABBR_HOME/logs/extension-install.log" 2>&1 \
    || fail "pnpm install failed (log: $GRABBR_HOME/logs/extension-install.log)"
  ( cd "$REPO/extension" && pnpm build ) >"$GRABBR_HOME/logs/extension-build.log" 2>&1 \
    || fail "extension build failed (log: $GRABBR_HOME/logs/extension-build.log)"
  [[ -f "$EXT_OUT/manifest.json" ]] || fail "build finished but $EXT_OUT/manifest.json is missing"
  ok "$EXT_OUT"
else
  ok "skipped (--no-build)"
fi

step "Upscaler: upscayl-ncnn built from source for arm64 (no Rosetta, ever)"
# Pinned sources. Never the 2022 realesrgan-ncnn-vulkan zip.
UPSCAYL_NCNN_COMMIT=0beb39028a0ddd83250e845b4c3333c0675e3b97   # upscayl/upscayl-ncnn (AGPL-3.0)
UPSCAYL_APP_COMMIT=a00d55fee90e0f9435d5eaa86e76700df8199af8    # upscayl/upscayl resources/models
CUSTOM_MODELS_COMMIT=4b6d2cfa59c7442af115dfc6e50fd8d7d40b96ef  # upscayl/custom-models
UPSCAYL_BIN="$GRABBR_HOME/bin/upscayl-bin"
REBUILD=0; [[ " $* " == *" --rebuild-upscaler "* ]] && REBUILD=1

build_upscayl() {
  local src="$GRABBR_HOME/build/upscayl-ncnn" libomp
  for formula in libomp glslang molten-vk vulkan-headers; do
    brew list --versions "$formula" >/dev/null 2>&1 || brew install "$formula"
  done
  require_arm64 "MoltenVK" "$(brew --prefix molten-vk)/lib/libMoltenVK.a"
  require_arm64 "glslangValidator" "$(brew --prefix glslang)/bin/glslangValidator"
  rm -rf "$src"; mkdir -p "${src:h}"
  git clone --quiet https://github.com/upscayl/upscayl-ncnn.git "$src" || return 1
  git -C "$src" checkout --quiet "$UPSCAYL_NCNN_COMMIT" || return 1
  # submodules use git@ URLs; fetch them over https
  git -C "$src" -c url."https://github.com/".insteadOf="git@github.com:" submodule update --init --recursive --depth 1 --quiet || return 1
  libomp="$(brew --prefix libomp)"
  cmake -S "$src/src" -B "$src/build" -DCMAKE_BUILD_TYPE=Release -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
    -DCMAKE_OSX_ARCHITECTURES=arm64 -DUSE_STATIC_MOLTENVK=ON \
    -DOpenMP_C_FLAGS="-Xclang -fopenmp -I$libomp/include" -DOpenMP_CXX_FLAGS="-Xclang -fopenmp -I$libomp/include" \
    -DOpenMP_C_LIB_NAMES=omp -DOpenMP_CXX_LIB_NAMES=omp -DOpenMP_omp_LIBRARY="$libomp/lib/libomp.a" \
    -DVulkan_INCLUDE_DIR="$(brew --prefix vulkan-headers)/include" \
    -DVulkan_LIBRARY="$(brew --prefix molten-vk)/lib/libMoltenVK.a" >"$src/cmake.log" 2>&1 || return 1
  cmake --build "$src/build" -j "$(sysctl -n hw.ncpu)" >"$src/build.log" 2>&1 || return 1
  # arm64 and nothing else, statically linked MoltenVK (only system frameworks at runtime)
  [[ "$(lipo -archs "$src/build/upscayl-bin")" == "arm64" ]] || { warn "built binary is '$(lipo -archs "$src/build/upscayl-bin")', not arm64"; return 1; }
  install -m 755 "$src/build/upscayl-bin" "$UPSCAYL_BIN"
}

if [[ -x "$UPSCAYL_BIN" && "$(lipo -archs "$UPSCAYL_BIN" 2>/dev/null)" == "arm64" && $REBUILD == 0 ]]; then
  ok "upscayl-bin: arm64 (already built; ./install.sh --rebuild-upscaler to rebuild)"
elif build_upscayl; then
  ok "upscayl-bin: built from upscayl-ncnn@${UPSCAYL_NCNN_COMMIT:0:7}, lipo -archs = $(lipo -archs "$UPSCAYL_BIN")"
else
  rm -f "$UPSCAYL_BIN"
  warn "upscayl-ncnn build failed (logs in $GRABBR_HOME/build/upscayl-ncnn). GRABBR will upscale with PyTorch on MPS instead."
fi

# Models: fetched by exact commit and checked against their git blob hashes.
UPSCAYL_MODELS="$GRABBR_HOME/models/upscayl"
mkdir -p "$UPSCAYL_MODELS"
fetch_model() {  # repo commit path blob-sha
  local target="$UPSCAYL_MODELS/${3:t}"
  [[ -f "$target" && "$(git hash-object "$target")" == "$4" ]] && return 0
  curl -fsSL --retry 2 -o "$target.part" "https://raw.githubusercontent.com/$1/$2/$3" || return 1
  [[ "$(git hash-object "$target.part")" == "$4" ]] || { rm -f "$target.part"; warn "${3:t}: checksum mismatch"; return 1; }
  mv "$target.part" "$target"
}
models_ok=1
fetch_model upscayl/custom-models "$CUSTOM_MODELS_COMMIT" models/realesr-animevideov3-x2.param 42e774841c35c8bf0ffeb215bb40c61d4868be16 || models_ok=0
fetch_model upscayl/custom-models "$CUSTOM_MODELS_COMMIT" models/realesr-animevideov3-x2.bin 20691050e279557160fbef5fa3f45fafeeac5402 || models_ok=0
fetch_model upscayl/custom-models "$CUSTOM_MODELS_COMMIT" models/realesr-animevideov3-x4.param 5b922cc388374b1152e01fa633bcab80b2448dae || models_ok=0
fetch_model upscayl/custom-models "$CUSTOM_MODELS_COMMIT" models/realesr-animevideov3-x4.bin 20691050e279557160fbef5fa3f45fafeeac5402 || models_ok=0
fetch_model upscayl/upscayl "$UPSCAYL_APP_COMMIT" resources/models/upscayl-standard-4x.param d14d62ebb815bdd522ed112e67695b3377f86ca0 || models_ok=0
fetch_model upscayl/upscayl "$UPSCAYL_APP_COMMIT" resources/models/upscayl-standard-4x.bin 5cea94783710c25d6fffa9fe9b59999498aec3d4 || models_ok=0
(( models_ok )) && ok "upscale models: realesr-animevideov3 x2/x4 (fast), upscayl-standard-4x (detailed)" \
  || warn "some upscale models didn't download; run ./install.sh again"

# PyTorch/MPS engine weights (official Real-ESRGAN releases, sha256-pinned). The fallback when
# upscayl-bin is missing, and a choice in the panel (it measured ~2x faster for "Detailed" on an M2 Pro).
"$VENV/bin/python" "$HOST_DIR/prefetch_models.py" --upscale-fallback | sed 's/^/  /' || warn "PyTorch upscale weights didn't download"

step "Topaz Video (optional)"
TOPAZ=(/Applications/Topaz*Video*.app(N))
if (( ${#TOPAZ} )); then
  for app in $TOPAZ; do
    if [[ -x "$app/Contents/MacOS/ffmpeg" ]]; then
      archs="$(lipo -archs "$app/Contents/MacOS/ffmpeg")"
      [[ " $archs " == *" arm64 "* ]] || { warn "${app:t}: ffmpeg is '$archs' (no arm64); ignored (no Rosetta)"; continue; }
      if "$app/Contents/MacOS/ffmpeg" -hide_banner -filters 2>/dev/null | grep -q tvai_up; then
        ok "${app:t} $(defaults read "$app/Contents/Info" CFBundleShortVersionString 2>/dev/null): ffmpeg $archs with tvai filters (see the panel for its status)"
      else
        warn "${app:t}: bundled ffmpeg has no tvai filters (CLI removed in this version)"
      fi
    fi
  done
else
  ok "not installed (fine: Real-ESRGAN is the upscaler)"
fi

step "Self-test: hello through the host"
"$VENV/bin/python" "$REPO/scripts/drive_host.py" hello >/tmp/grabbr-selftest.txt 2>&1 \
  || { cat /tmp/grabbr-selftest.txt; fail "host didn't answer hello (log: $GRABBR_HOME/logs/host.log)"; }
ok "host answered hello"

print -P "\n%F{green}%BGRABBR companion installed.%b%f

Next (first time only):
  1. Chrome → chrome://extensions → turn on Developer mode (top right)
  2. Load unpacked → choose  %B$EXT_OUT%b
  3. Check the ID shown on the GRABBR card is  %B$EXT_ID%b
  4. Open a YouTube or TikTok video and click the GRABBR toolbar icon.

After an update: run zsh install.sh again (from this folder), then click the reload arrow on GRABBR in chrome://extensions.
Don't move or delete this folder: Chrome loads the extension from it.
"
