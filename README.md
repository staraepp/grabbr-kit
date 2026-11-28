# GRABBR

**Windows 10/11 x64:** double-click `install.cmd`, then load `extension/.output/chrome-mv3` in Chrome's Developer mode. See [FRIEND.md](FRIEND.md) for setup, updates, Windows feature limits and uninstall instructions. Windows native messaging uses per-user registry registration and binary stdio as required by [Chrome's documentation](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging).


A personal, local-only Chrome side-panel extension that grabs video and audio from the YouTube or TikTok tab you're watching and turns it into edit-ready material. All the heavy work runs in a Python companion on this computer, connected through Chrome native messaging.

It is never published. Install it with **Load unpacked**. It's for Chrome only, on Apple Silicon only, with no Rosetta.

- `blueprint.md`: what we're building (the source of truth)
- `prompt.md`: how the build is run, phase by phase
- `ref.md` + `refs/`: research notes
- `HANDOFF.md`: current state, known issues, next steps
- `docs/`: protocol, troubleshooting, AE inbox schema (`docs/ae-inbox.md`)
- `FRIEND.md`: quick start for someone you share it with

## Install

```sh
./install.sh                 # companion + venv + extension key + Chrome host manifest + extension build (idempotent)
```

Then in Chrome: `chrome://extensions` → Developer mode → **Load unpacked** → `extension/.output/chrome-mv3`. The ID must match the one `install.sh` printed. Open a YouTube or TikTok video and click the GRABBR toolbar icon. After pulling changes, run `./install.sh` again and click reload on the GRABBR card.

For development, `./install.sh --no-build` skips the build; then run `cd extension && pnpm dev` and load `extension/.output/chrome-mv3-dev` instead.

`./install.sh --link` symlinks `~/.grabbr/host` to `companion/` for development, so edits apply the next time the host starts. The default mode copies the code.

## Sharing it with a friend

```sh
scripts/share.sh             # -> dist/grabbr-<commit>.zip
```

The zip is built from the last commit with `git archive`, so it only holds tracked files: no keys, `node_modules`, build output or anything from `~/.grabbr`. It also leaves out the planning docs and screenshots (`--with-docs` keeps them). Your friend unzips it, follows `FRIEND.md`, and `install.sh` gives their Mac its own key and extension ID.

## Layout

```
extension/            WXT (MV3) + React 18 + TS + Tailwind (layout) + CSS modules (glass) + Motion
  entrypoints/        background.ts (owns the native port), sidepanel/, youtube.content/, tiktok.content/ (player pill)
  components/         LiquidGlass, controls, NowPlayingCard, ModeTabs, QueueDrawer, clip/, library/, player/, …
  lib/                protocol.ts, urls.ts, host.ts, bridge.ts, hooks.ts, settings.ts, format.ts, clip.ts, grabs.ts, content.tsx, pageplayer.ts,
                      displacement.ts (liquid-glass maps), live/ (WebGPU live upscale: geometry, WGSL, controller)
  scripts/            e2e.mjs (Playwright + real companion), live-harness.mjs, tiktok-smoke.mjs, render-icons.mjs
companion/            Python 3.12 native messaging host (runs from ~/.grabbr/host)
  grabbr_host.py      framing, dispatch, worker threads
  jobs/               registry (jobs.json), download, update, errors (hints)
  media/              probe, formats (yt-dlp options), ranges (clips), preview (waveform), thumbs, ffprobe, naming, tools
  analysis/           BPM/key (librosa), beats/downbeats (beat_this), scene cuts (PySceneDetect), cache
  markers/            AE marker .jsx/.json builder + ~/GRABBR/AE-Inbox manifest
  mlenv.py            model paths (~/.grabbr/models) + offline hubs; prefetch_models.py fills them
  media/audiofx.py    audio tool settings -> ffmpeg filters (pure); audiochain.py runs them
  library.py          SQLite history (~/.grabbr/library.db)
  security.py folders.py mac.py protocol.py
  tests/              pytest
scripts/drive_host.py talk to the installed host like Chrome does
install.sh            also builds upscayl-ncnn for arm64 (--rebuild-upscaler) and fetches pinned models
uninstall.sh
```

## Tests

**Don't batch-hit YouTube.** Bursts of requests got this Mac bot-checked once. Automated runs use TikTok (the e2e default) or local fixtures. `scripts/e2e.mjs` refuses YouTube URLs unless `E2E_ALLOW_YOUTUBE=1`: use that for one deliberate run, after a single `yt-dlp --simulate` shows the bot check is clear.

```sh
~/.grabbr/venv/bin/python -m pytest companion -q      # Python tests (offline; real ncnn/torch/Topaz renders when installed)
cd extension && pnpm typecheck && pnpm test           # tsc + vitest
node scripts/live-harness.mjs                         # live upscaler vs local same-/cross-origin clips (WebGPU)

# real extension + real companion, against the TikTok test video by default
cd extension && pnpm build && node scripts/e2e.mjs grab
node scripts/e2e.mjs glass                            # refraction, goo, pill hover, reduced transparency, frame times
node scripts/e2e.mjs melt                             # progress -> check melt in the queue
node scripts/e2e.mjs live                             # live upscale toggled from the panel and the pill
node scripts/e2e.mjs settings                         # YouTube cookies default off (GRABBR_CHROME_DIR=<fake> to test the warning)
E2E_ENGINE=topaz node scripts/e2e.mjs upscale         # 2 s clip upscaled 2x (E2E_ENGINE=ncnn|torch|topaz, E2E_MODEL=detailed,
E2E_NO_RUN=1 E2E_MODEL=detailed E2E_WHOLE=1 node scripts/e2e.mjs upscale   #   E2E_WHOLE=1, E2E_NO_RUN=1 = estimate only)
node scripts/tiktok-smoke.mjs                         # pill + playhead on TikTok

# written for longer YouTube videos (timestamps past 10 s): one deliberate run at a time
E2E_ALLOW_YOUTUBE=1 E2E_URL=https://www.youtube.com/watch?v=aqz-KE-bpKQ node scripts/e2e.mjs clip    # 0:10-0:20, frame-exact
E2E_ALLOW_YOUTUBE=1 E2E_URL=https://www.youtube.com/watch?v=dQw4w9WgXcQ node scripts/e2e.mjs audio   # BPM/key + slowed/reverb WAV
E2E_ALLOW_YOUTUBE=1 E2E_URL=https://www.youtube.com/watch?v=dQw4w9WgXcQ node scripts/e2e.mjs tools   # clip -> Edit Pack

~/.grabbr/venv/bin/python scripts/drive_host.py analyze URL      # BPM / key / beats as JSON
~/.grabbr/venv/bin/python scripts/drive_host.py stems URL --dest DIR --start 30 --end 60
```

## Shortcuts

Chrome lets you change these at `chrome://extensions/shortcuts`:

| Shortcut | Action |
|---|---|
| ⌥⇧Y | Grab again with the last settings |
| ⌥⇧I | Mark In at the playhead |
| ⌥⇧O | Mark Out at the playhead |

## Privacy

No telemetry, no servers, no remote code. The only network traffic is yt-dlp talking to YouTube or TikTok, with YouTube requests spaced 5–10 s apart. Topaz Video, when you pick it, runs with networking blocked. YouTube cookies are opt-in and off. Downloads run from this Mac's home connection. Don't deploy this to a VPS: YouTube blocks datacenter IPs.
