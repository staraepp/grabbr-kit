#!/bin/zsh
# Chrome launches this (see the native host manifest). It runs with Chrome's
# minimal environment, so set PATH for Homebrew's ffmpeg/deno, then hand the
# pipes straight to Python with exec.
export PATH="/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export PYTHONUNBUFFERED=1
export PYTHONDONTWRITEBYTECODE=1
GRABBR_HOME="${GRABBR_HOME:-$HOME/.grabbr}"
exec "$GRABBR_HOME/venv/bin/python" "$GRABBR_HOME/host/grabbr_host.py" "$@"
