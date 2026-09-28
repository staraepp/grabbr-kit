# GRABBR handoff

Updated after every phase. Read `blueprint.md` first. It wins every conflict.

## Status

| Phase | State |
|---|---|
| 1. Plumbing | done |
| 2. Clip + player pill + Library | done |
| 3. Audio tools + BPM/key | next |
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

## Phase 2: what exists

- **Clip mode**
  - canvas waveform with 1600 peaks computed by the companion from the smallest audio stream and cached per video in `~/.grabbr/cache/`
  - draggable In/Out handles (DOM sliders, keyboard-accessible) and a live playhead streamed from the tab
  - auto-zooms when the clip is under 1/10 of the video
  - mark in/out buttons plus ⌥⇧I / ⌥⇧O, nudge ±1 frame / ±1 s
  - output is Video (quality from the Video tab) or WAV
- **Frame accuracy**
  - marks use `frameFloor` (the frame on screen), and the out point is exclusive
  - the companion uses `download_ranges` + `force_keyframes_at_cuts` and re-encodes (x264 CRF 16, AAC 320k 48 kHz)
  - the result is verified with ffprobe to within one frame
  - **verified:** 0:10–0:20 on a 60 fps video gives 600 frames and 10.000 s
- **Player pill** (content scripts for YouTube and TikTok, shadow DOM, `lib/content.tsx`)
  - shows on player hover
  - "Grab" repeats the last settings; the chevron menu offers Video, Audio and Clip (when marks exist) plus Edit Pack (disabled until Phase 4)
  - draws In/Out markers on YouTube's progress bar
  - if no destination is known yet, it opens the side panel
- **Library**
  - SQLite at `~/.grabbr/library.db`, with a row per finished grab (small thumbnail, settings for Re-export)
  - search, filters, grouped by day, Reveal in Finder, Re-export (loads the settings into the panel)
  - `reveal` also accepts paths in the library DB
- **Verified**
  - `scripts/e2e.mjs clip` (YouTube, real companion)
  - `scripts/tiktok-smoke.mjs`: the pill mounts on TikTok, and `player:get` returns t/duration
  - screenshots in `docs/screens/p2-*.png`

## Known issues / notes

- **Snap to beat** is visible but disabled until Phase 3 provides beat times (`App.tsx` passes `beats={[]}`).
- **The pill** only appears while the pointer is over the player, mirroring YouTube's own controls.
- **TikTok** overlays a login modal for logged-out users. The pill still mounts underneath.

- The folder picker is `osascript`. It may open behind Chrome (it calls `activate` to minimise that).
- TikTok titles come back truncated by yt-dlp ("…").
- Old YouTube videos only have low-res H.264. The UI shows the maximum available resolution when the chosen quality is higher.
- Font subsets: all @fontsource subsets are bundled (~1 MB total). The unicode-range ones load lazily.
