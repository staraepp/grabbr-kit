# GRABBR

A personal, local-only Chrome side-panel extension that grabs video and audio from the YouTube or TikTok tab you're watching and turns it into edit-ready material. All the heavy work runs in a Python companion on this Mac, connected through Chrome native messaging.

It is never published. Install it with **Load unpacked**. It's for Chrome only, on Apple Silicon only, with no Rosetta.

- `blueprint.md`: what we're building (the source of truth)
- `prompt.md`: how the build is run, phase by phase
- `ref.md` + `refs/`: research notes
- `HANDOFF.md`: current state, known issues, next steps
- `docs/`: protocol, troubleshooting, AE inbox schema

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
  entrypoints/        background.ts (owns the native port), sidepanel/
  components/         LiquidGlass, controls, NowPlayingCard, ModeTabs, QueueDrawer, …
  lib/                protocol.ts, urls.ts, host.ts, bridge.ts, hooks.ts, settings.ts, format.ts
  scripts/            e2e.mjs (Playwright + real companion), render-icons.mjs
companion/            Python 3.12 native messaging host (runs from ~/.grabbr/host)
  grabbr_host.py      framing, dispatch, worker threads
  jobs/               registry (jobs.json), download, update, errors (hints)
  media/              probe, formats (yt-dlp options), naming, tools
  security.py folders.py mac.py protocol.py
  tests/              pytest
scripts/drive_host.py talk to the installed host like Chrome does
install.sh uninstall.sh
```

## Tests

```sh
~/.grabbr/venv/bin/python -m pytest companion -q      # Python unit tests
cd extension && pnpm typecheck && pnpm test           # tsc + vitest
cd extension && pnpm build && node scripts/e2e.mjs grab        # real extension + real companion
E2E_QUALITY=best E2E_FORMAT=best E2E_URL=https://www.youtube.com/watch?v=aqz-KE-bpKQ \
  node scripts/e2e.mjs close-panel                              # job survives closing the panel
~/.grabbr/venv/bin/python scripts/drive_host.py download https://youtu.be/jNQXAC9IVRw --dest ~/Movies/test --mode audio
```

## Privacy

No telemetry, no servers, no remote code. The only network traffic is yt-dlp talking to YouTube or TikTok. Downloads run from this Mac's home connection. Don't deploy this to a VPS: YouTube blocks datacenter IPs.
