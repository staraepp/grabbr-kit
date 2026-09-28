# GRABBR

A personal, local-only Chrome side-panel extension that grabs video and audio from the YouTube or TikTok tab you're watching and turns it into edit-ready material. All the heavy work runs in a Python companion on this Mac, connected through Chrome native messaging.

It is never published. Install it with **Load unpacked**. It's for Chrome only, on Apple Silicon only, with no Rosetta.

- `blueprint.md`: what we're building (the source of truth)
- `prompt.md`: how the build is run, phase by phase
- `ref.md` + `refs/`: research notes
- `HANDOFF.md`: current state, known issues, next steps
- `docs/`: protocol, troubleshooting, AE inbox schema (`docs/ae-inbox.md`)

## Install

```sh
./install.sh                 # companion + venv + extension key + Chrome host manifest (idempotent)
cd extension && pnpm install
pnpm dev                     # or: pnpm build  (-> .output/chrome-mv3)
```

Then in Chrome: `chrome://extensions` → Developer mode → **Load unpacked** → `extension/.output/chrome-mv3-dev` (or `chrome-mv3`). The ID must match the one `install.sh` printed. Open a YouTube or TikTok video and click the GRABBR toolbar icon.

`./install.sh --link` symlinks `~/.grabbr/host` to `companion/` for development, so edits apply the next time the host starts. The default mode copies the code.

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

```sh
~/.grabbr/venv/bin/python -m pytest companion -q      # Python unit tests
cd extension && pnpm typecheck && pnpm test           # tsc + vitest
cd extension && pnpm build && node scripts/e2e.mjs grab        # real extension + real companion
E2E_QUALITY=best E2E_FORMAT=best E2E_URL=https://www.youtube.com/watch?v=aqz-KE-bpKQ \
  node scripts/e2e.mjs close-panel                              # job survives closing the panel
E2E_URL=https://www.youtube.com/watch?v=aqz-KE-bpKQ node scripts/e2e.mjs clip   # 0:10-0:20 clip, frame-exact
node scripts/tiktok-smoke.mjs                                   # pill + playhead on TikTok
E2E_URL=https://www.youtube.com/watch?v=dQw4w9WgXcQ node scripts/e2e.mjs audio  # BPM/key chips + slowed/reverb WAV at −14 LUFS
~/.grabbr/venv/bin/python scripts/drive_host.py analyze URL      # BPM / key / beats as JSON
E2E_URL=https://www.youtube.com/watch?v=dQw4w9WgXcQ node scripts/e2e.mjs tools  # clip -> Edit Pack via the Tools tab
E2E_URL=https://www.youtube.com/watch?v=dQw4w9WgXcQ node scripts/e2e.mjs upscale  # 2 s clip upscaled 2x
E2E_URL=https://www.tiktok.com/@scout2015/video/6718335390845095173 node scripts/e2e.mjs glass  # refraction, goo, pill hover, reduced transparency, frame times
E2E_URL=… node scripts/e2e.mjs melt                             # progress -> check melt in the queue
E2E_URL=… node scripts/e2e.mjs live                             # live upscale toggled from the panel
node scripts/live-harness.mjs                                   # live upscaler vs local same-/cross-origin clips (WebGPU)
~/.grabbr/venv/bin/python scripts/drive_host.py stems URL --dest DIR --start 30 --end 60
~/.grabbr/venv/bin/python scripts/drive_host.py download https://youtu.be/jNQXAC9IVRw --dest ~/Movies/test --mode audio
```

## Shortcuts

Chrome lets you change these at `chrome://extensions/shortcuts`:

| Shortcut | Action |
|---|---|
| ⌥⇧Y | Grab again with the last settings |
| ⌥⇧I | Mark In at the playhead |
| ⌥⇧O | Mark Out at the playhead |

## Privacy

No telemetry, no servers, no remote code. The only network traffic is yt-dlp talking to YouTube or TikTok. Downloads run from this Mac's home connection. Don't deploy this to a VPS: YouTube blocks datacenter IPs.
