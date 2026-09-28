# Troubleshooting

Logs: `~/.grabbr/logs/host.log` (Settings → Open logs folder). Background worker: `chrome://extensions` → GRABBR → "Inspect views: service worker". The `grabbr` global there has the live state.

## "Companion off" in the panel

| Panel says / Chrome says | Cause | Fix |
|---|---|---|
| isn't installed / `Specified native messaging host not found.` | no host manifest | `./install.sh` |
| doesn't recognise this extension / `Access to the specified native messaging host is forbidden.` | the extension ID isn't in `allowed_origins` | `./install.sh`, then reload GRABBR in `chrome://extensions`. The ID comes from `~/.grabbr/keys/extension.pem`. Don't delete that key. |
| won't start / `Failed to start native messaging host.` | wrapper not executable, or the venv is missing | `./install.sh` |
| Reconnecting… / `Native host has exited.` | host crashed, or restarted after a yt-dlp update | it reconnects by itself; if not, check `host.log` |

Test the host outside Chrome: `~/.grabbr/venv/bin/python scripts/drive_host.py hello`.

## Downloads fail

- **Most failures are fixed by updating yt-dlp.** Use Settings → Update yt-dlp, or run `~/.grabbr/venv/bin/pip install -U "yt-dlp[default,curl-cffi]"`. The companion restarts itself after an update.
- **"Sign in to confirm you're not a bot":** YouTube has flagged this Mac's connection, usually after bursts of requests. Wait (it cleared in about 9 hours here), then retry. GRABBR already spaces YouTube requests 5–10 s apart.
  - If it keeps happening: Settings → YouTube → **Use browser cookies for YouTube**. It's off by default.
  - Use it only with a **throwaway Google account in a separate Chrome profile**, never your main one.
  - macOS may ask once to let the companion read Chrome's cookie key. If Settings says it can't read Chrome's profile list, allow it under System Settings → Privacy & Security.
- **HTTP 403:** the job retries once automatically with fresh stream URLs. If it fails again, update yt-dlp.
- **"YouTube is forcing SABR streaming" in the log:** some formats are skipped, so you may get a lower quality than requested.
- **TikTok "Unable to extract webpage video data":** update yt-dlp. Only single-video URLs are supported.
- **Permission denied writing to a folder:** macOS blocks Chrome's children from Desktop, Documents and Downloads until Chrome has access. Allow Google Chrome under System Settings → Privacy & Security → Files and Folders, or pick a folder elsewhere (e.g. `~/Movies`).

## Folder picker

The picker is `osascript … choose folder`. If it opens behind Chrome, look for it in the Dock or with ⌘-Tab. Cancelling is fine: nothing happens.

## Rosetta

GRABBR never runs x86_64 code. `install.sh` refuses to run under Rosetta and checks that ffmpeg, deno and Python are arm64 (`lipo -archs`).
