#!/bin/zsh
# Removes GRABBR's companion from this Mac.
#
#   ./uninstall.sh         remove the Chrome host manifest, companion code and venv.
#                          Keeps ~/.grabbr/keys (extension ID), logs, jobs and folders.
#   ./uninstall.sh --all   also delete everything in ~/.grabbr, including the key.
#                          A fresh install then gets a NEW extension ID.
#
# Files you downloaded are never touched. The extension itself is removed in
# chrome://extensions.
set -euo pipefail

GRABBR_HOME="$HOME/.grabbr"
MANIFEST="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts/fun.staraep.grabbr.json"

rm -f "$MANIFEST" && print "removed $MANIFEST"
if [[ -L "$GRABBR_HOME/host" ]]; then rm "$GRABBR_HOME/host"; else rm -rf "$GRABBR_HOME/host"; fi
rm -rf "$GRABBR_HOME/venv" "$GRABBR_HOME/tmp" "$GRABBR_HOME/bin" "$GRABBR_HOME/models" "$GRABBR_HOME/cache" "$GRABBR_HOME/topaz-models"
print "removed companion code, venv, models, caches and temp files (~/GRABBR/AE-Inbox is yours and stays)"

if [[ "${1:-}" == "--all" ]]; then
  read -q "reply?Delete ALL of $GRABBR_HOME, including the extension key? [y/N] " || { print; exit 0; }
  print
  rm -rf "$GRABBR_HOME"
  print "removed $GRABBR_HOME"
fi
print "Homebrew packages (ffmpeg, deno, python@3.12) were left installed."
