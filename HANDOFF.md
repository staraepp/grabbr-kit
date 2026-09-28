# GRABBR handoff

Updated after every phase. Read `blueprint.md` first. It wins every conflict.

## Status

| Phase | State |
|---|---|
| 1. Plumbing | done |
| 2. Clip + player pill + Library | next |
| 3. Audio tools + BPM/key | – |
| 4. Stems + AE markers + Edit Pack | – |
| 5. Upscale | – |
| 6. Liquid glass + goo + live upscale | – |

## Phase 1: what exists

- **`install.sh`** (idempotent)
  - refuses to run under Rosetta; lipo-checks ffmpeg, deno and python3.12 for arm64
  - creates the venv at `~/.grabbr/venv` and copies the companion to `~/.grabbr/host`
  - generates the extension key once (`~/.grabbr/keys/extension.pem`), which gives extension ID **bohbkdbgjhcjlofljkkcakcbbidjklmj** on this Mac
  - writes the Chrome host manifest and runs a hello self-test
- **Companion** (`companion/`)
  - requests: hello, probe (thumbnail inlined as a data URL), pick_folder (osascript), download (video: quality + H.264 MP4 or best codec, subtitles off / srt / embed; audio: WAV / MP3 320 / M4A), cancel, reveal, open_logs, update_ytdlp (restarts itself when idle), clear_jobs, notify
  - jobs persist to `~/.grabbr/jobs.json`; temp files go in `~/.grabbr/tmp/<job>` and are deleted however the job ends
  - one automatic retry with fresh URLs on HTTP 403
- **Extension**
  - the background worker owns the native port, reconnects with backoff, badges active jobs, and runs ⌥⇧Y (grab with last settings)
  - side panel: now-playing card, Video/Audio tabs, Save-to ("Ask every time" + recents), queue drawer, settings sheet, and a "companion off" state that shows the exact fix
- **Verified end-to-end** (`extension/scripts/e2e.mjs`, Playwright Chromium + real companion)
  - probe → grab → file on disk
  - closing the panel mid-download keeps the job running (3.5% → 15.7% with the panel closed); reopening shows it; cancel cleans up

## Known issues / notes

- The folder picker is `osascript`. It may open behind Chrome (it calls `activate` to minimise that).
- TikTok titles come back truncated by yt-dlp ("…").
- Old YouTube videos only have low-res H.264. The UI shows the maximum available resolution when the chosen quality is higher.
- Font subsets: all @fontsource subsets are bundled (~1 MB total). The unicode-range ones load lazily.
