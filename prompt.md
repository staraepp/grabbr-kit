# Build GRABBR: a personal, local-only Chrome extension + Mac companion

You are building **GRABBR** for me. It's a Chrome side-panel extension that grabs video/audio from the YouTube or TikTok tab I'm watching and runs editing tools on it (clip, audio cleanup, stems, beat/scene markers for After Effects, upscaling). All the heavy work runs in a local Python companion on my Mac.

**Hard constraints**
- **Personal use only.** It is never published to the Chrome Web Store. It gets installed via "Load unpacked".
- **Chrome only** (current stable). No Firefox/Safari code paths.
- **Machine:** Mac mini M2 Pro, 16 GB RAM, Apple Silicon, macOS. Everything runs locally. No telemetry. No servers. **Do not deploy anything to a VPS** (YouTube blocks datacenter IPs).
- **Sites:** YouTube (`youtube.com/watch`, `/shorts/`, `youtu.be`) and TikTok (`tiktok.com/@*/video/*`) only. Reject all other URLs in both the extension and the companion.

**This kit:** `blueprint.md` is the source of truth for *what* we're building; if it conflicts with this prompt, the blueprint wins. `ref.md` indexes the research in `refs/1.txt`–`4.txt`. **Read the matching refs file before each phase** (the table in `ref.md` says which). Treat anything marked UNVERIFIED as something to test, not a fact.

Work in **phases** (section 8). After each phase: make it run, commit, write a short summary of what works and what doesn't, and **stop so I can test before you continue**.

---

## 1. Architecture

```
┌──────────── Chrome extension (MV3, WXT + React + TS) ────────────┐
│ side panel UI  ◄──runtime.connect──►  background service worker  │
│ content script (YouTube/TikTok): playhead, player pill, live SR  │
└──────────────────────────────┬───────────────────────────────────┘
                               │ chrome.runtime.connectNative()
┌──────────────────────────────▼───────────────────────────────────┐
│ Companion: Python 3.12 native messaging host (venv)              │
│ yt-dlp (as a library) · ffmpeg · librosa · demucs · PySceneDetect│
│ pedalboard · Real-ESRGAN / Topaz (optional) · SQLite library     │
└──────────────────────────────────────────────────────────────────┘
```

- **Why this split:** YouTube uses SABR streaming, per-video PO tokens and JS challenges. Don't reimplement any of that. yt-dlp handles it, and when YouTube breaks things, the fix is updating yt-dlp.
- **The background service worker owns the native port.** An open `connectNative()` port keeps the MV3 service worker alive, so reconnect in `port.onDisconnect`. Jobs must survive closing the side panel.
- The side panel talks only to the background worker (`runtime.connect`). It never talks to the host directly.
- The companion persists job state to `~/.grabbr/jobs.json`, so the panel can re-sync after a reconnect.

### Native messaging
- Host name: `fun.staraep.grabbr`
- Host manifest: `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/fun.staraep.grabbr.json`, with `allowed_origins: ["chrome-extension://<ID>/"]`
- Pin the extension ID with a `key` in the manifest (generate a keypair in `install.sh`, and print the ID).
- The host entrypoint is a shell wrapper that execs `~/.grabbr/venv/bin/python ~/.grabbr/host/grabbr_host.py`.
- Protocol: length-prefixed JSON, as the native messaging spec requires. **Host → extension messages are capped at 1 MB**, so send paths, never file contents. Guard stdout writes with a lock. Run each job in a worker thread. Log to `~/.grabbr/logs/`, **never to stdout** (stdout is the protocol channel).

### Messages (extend as needed; keep them typed in a shared `protocol.ts` + a Python mirror)
```jsonc
// ext → host
{ "id","type":"hello" }                                   // version + capability check (ffmpeg, deno, demucs, topaz…)
{ "id","type":"probe","url" }                             // title, uploader, duration, thumbnail, chapters, subs list
{ "id","type":"pick_folder" }                             // macOS native folder picker (osascript `choose folder`)
{ "id","type":"download","url","dest","mode":"video|audio",
  "video":{"quality":"best|1080|720|480","format":"mp4_h264|best"},
  "audio":{"format":"wav|mp3|m4a","normalize":true,"trimSilence":true,"fadeIn":0.5,"fadeOut":1.0,
           "speed":0.85,"reverb":0.35,"pitchLock":false},
  "subs":"off|srt|embed", "range":{"start":48.2,"end":72.6}|null }
{ "id","type":"analyze","path" }                          // BPM + key
{ "id","type":"stems","path","dest" }
{ "id","type":"markers","path","dest","beats":"every|every2|downbeats","sceneCuts":true }
{ "id","type":"edit_pack","url","dest","range" }
{ "id","type":"upscale","path","dest","scale":2|4,"format":"mp4|prores","engine":"auto|realesrgan|topaz" }
{ "id","type":"cancel","jobId" } / { "type":"reveal","path" } / { "type":"library_query","q","filter" }
{ "id","type":"update_ytdlp" }

// host → ext
{ "type":"progress","jobId","stage","percent","eta" }
{ "type":"done","jobId","paths":[…] }
{ "type":"error","jobId","message","hint" }
```

---

## 2. Tech stack

| Part | Choice |
|---|---|
| Extension | **WXT** 0.21.x (MV3), React 18, TypeScript (strict), Tailwind for layout only (glass effects in CSS modules), **Motion** (npm `motion`, import from `motion/react`) for layout and morph animations. Set `webExt.disabled: true` (Chrome 137+ won't auto-load extensions) and load `.output/chrome-mv3-dev` manually. Set `dev.reloadCommand: false` so dev mode doesn't eat a shortcut slot |
| Fonts | Unbounded (wordmark/headings), Geist (UI), Geist Mono (numbers/timecodes). **Bundle them locally** via `@fontsource`, no remote fonts. |
| Companion | Python 3.12 venv at `~/.grabbr/venv` |
| Download | `yt-dlp[default]` **used as a library** (progress hooks), `deno` installed (required by yt-dlp's JS challenge solver) |
| Media | `ffmpeg` (Homebrew) |
| Audio | `pedalboard` (reverb), ffmpeg filters (`loudnorm` two-pass, `aresample=48000`, `silenceremove`, `afade`, `atempo` / `asetrate`) |
| Analysis | `librosa` 1.x (needs Py 3.12+; beats, BPM, key via chroma + Krumhansl profiles) · `beat-this` for downbeats (madmom is unmaintained) |
| Scenes | `scenedetect` 0.7.x (PySceneDetect, ContentDetector) |
| Stems | `demucs` 4.1.x from PyPI (`htdemucs`, `--two-stems=vocals`, device `mps`, CPU fallback) |
| Upscale | **upscayl-ncnn** (maintained Real-ESRGAN ncnn fork, AGPL-3.0) **built from source for arm64** in `install.sh`, verified with `lipo -archs` = `arm64`; fallback: Python `realesrgan` on PyTorch MPS. **No Rosetta, ever**, and never the 2022 `realesrgan-ncnn-vulkan` macOS zip · **Topaz Video (optional, being phased out; see §5)** |
| Library | SQLite at `~/.grabbr/library.db` |

`install.sh` must be idempotent. It should: `brew install ffmpeg deno python@3.12`, create the venv, pip-install everything, build upscayl-ncnn for arm64 into `~/.grabbr/bin` (verify `lipo -archs` = `arm64`) + fetch its models, falling back to Python `realesrgan` on MPS if the build fails, generate the extension key, write the native host manifest, detect Topaz, and print next steps.

---

## 3. Features

### Grab
- **Video:** quality Best/1080/720/480. Prefer H.264 + AAC MP4 (AE/Premiere friendly), with a "Best codec" option.
- **Audio:** **WAV default**, plus MP3 320 and M4A (no re-encode).
- **Subtitles:** Off / save `.srt` / embed.
- **Save location:** the **native macOS folder picker every time** (companion runs `osascript -e 'POSIX path of (choose folder)'`). Show the last 5 folders as quick chips.
- Filenames: `<uploader> - <title> [<id>]<suffix>.<ext>`, sanitized.

### Audio tools (applied on export, in this order)
1. Trim silence, leading and trailing only. `silenceremove` with `stop_periods=-1` also removes mid-song pauses, so trim the tail with the reverse → trim → reverse trick (see refs/3.txt)
2. Speed + reverb. Pad the audio before pedalboard's Reverb so the tail isn't cut off. Speed is a slider from 0.5× to 1.5×. With **pitch lock on**, use `atempo`. With it off, use `asetrate` + `aresample` (the classic slowed pitch drop). Reverb is a 0–100% slider mapped to pedalboard Reverb room size/wet.
3. Fades (in/out seconds)
4. **Normalize to −14 LUFS** (two-pass `loudnorm`) + **resample to 48 kHz**
- **BPM + key detection** runs automatically after probe, on a low-quality audio fetch. Show the results as chips in the now-playing card and cache them per video ID.

### Clip from playhead
- The content script reads `video.currentTime` and handles YouTube SPA navigation (`yt-navigate-finish`) and TikTok URL changes.
- **Mark In / Mark Out** buttons plus shortcuts, and nudges of ±1 frame / ±1 s.
- **Waveform timeline** in the panel: fetch a low-bitrate audio preview through the companion and render the peaks. It needs draggable in/out handles, the playhead, and **beat ticks** overlaid.
- **Snap to beat** toggle.
- Cuts are **frame-accurate**: yt-dlp `download_ranges` + `force_keyframes_at_cuts`, or an ffmpeg re-encode at the edges. Verify the first frame matches In.
- Output: video or WAV.

### Stems
- Demucs, 2 stems (vocals + instrumental), WAV output.

### AE markers
- Marker times are **comp time**, so add `layer.startTime` to source-relative times.
- Beats → `<name>.markers.jsx`: an ExtendScript that adds layer markers to the **selected layer** in the active comp (`layer.property("Marker").setValueAtTime(t, new MarkerValue(label))`). Label downbeats differently. Density options: every beat / every 2nd / downbeats. It must be idempotent-safe and show an alert if no layer is selected.
- **Scene-cut markers** (PySceneDetect) go into the same script, labelled `CUT`.
- Also write `<name>.markers.json` (`{bpm, key, beats:[s], downbeats:[s], cuts:[s], source}`).
- **AE inbox:** copy both files to `~/GRABBR/AE-Inbox/` plus an `inbox.json` manifest (newest first). A future AE CEP panel of mine will watch this folder and offer "Import". Keep the manifest schema documented in `docs/ae-inbox.md`.

### Edit Pack (one click)
- Clip (video) + WAV (normalized, 48 kHz) + AE markers → one folder: `<dest>/<title> — Edit Pack/`.

### Upscale
- **File upscale:** scale 2× / 4× and output MP4 (H.264 high bitrate) or ProRes 422, **picked each time**. Engine `auto` = Topaz if available and logged in, else Real-ESRGAN. Pipeline for Real-ESRGAN: extract frames → upscale (`realesr-animevideov3` fast / `realesrgan-x4plus` quality) → re-encode with the original audio. Show stage + ETA. Must be cancelable and clean up temp frames. Warn that it's slow.
- **Live in-tab upscale (experimental, Phase 6):** a WebGPU Anime4K-style shader on a canvas overlaid on the `<video>`, toggled from the panel/pill. Study the approach of the open-source projects Anime4K-WebGPU and AniWebScale. If frames can't be imported (tainted/protected), show a clear "not available on this video" state. Never modify `video.src` or the stream. Default off.

### Library
- Every finished job is written to SQLite: type, title, uploader, URL, paths, BPM/key, settings used, created_at.
- Panel tab with search (title/creator/BPM), filter chips (All/Video/Audio/Clips/Packs), grouped by day. Row actions: **Reveal in Finder** (`open -R`) and **Re-export** (re-run with new settings).

### Quality of life
- Keyboard shortcuts (`commands`): `Alt+Shift+Y` grab with last-used settings, `Alt+Shift+I` / `Alt+Shift+O` mark in/out.
- A macOS notification when a job finishes (companion via `osascript display notification`).
- Settings: "Update yt-dlp" button (`pip install -U yt-dlp` in the venv), companion status, Topaz status, open logs folder.
- A clear error state when the companion isn't installed or running, with the exact fix.

---

## 4. UI: follow this design exactly

A mockup already exists (side panel: Video / Audio / Clip / Tools / Library, plus the on-player pill). Match it with this spec:

**Palette (CSS variables)**
- Base `#F2F5FC` · ink `#0E1B33` · secondary text `#4A5877` / labels `#5A6886`
- Blue `#2458E6` (primary, active text `#1A4FD6`) · sky `#6FA0FF` / `#9EC5FF`
- Warm accent `#FF8A3D` (in/out handles, beat ticks, Edit Pack), warm text on light `#A34A0C`
- All text ≥ 4.5:1 contrast.

**Backdrop:** 4 slow-drifting blurred radial blobs (blue `#4F8BFF`, sky `#9EC5FF`, peach `#FFB27A`, blue `#6FA0FF`), 16–22 s ease-in-out loops, behind everything. The glass needs something to refract.

**REAL liquid glass (not just blur):**
- Hero surfaces only, **2–3 refracting at once** (now-playing card, mode tab bar, plus one contextual hero: the clip timeline or Edit Pack card; the player pill + menu on the page). Chromatic fringe goes on one surface only. Remember the side panel can only refract its own contents, so the drifting blobs behind the glass are required. Use **refraction** via an SVG filter referenced from `backdrop-filter: url(#id) blur(…) saturate(…)`. This works in Chromium only, which is fine here.
- Build the displacement map **per element size** from a rounded-rect **edge/bezel profile**, the way the kube.io "Liquid Glass in the Browser" article does it: generate it on a canvas, encode the vector field in R/G, 128 = neutral, and feed it via `feImage`.
- Chromatic fringe = 3 `feDisplacementMap` passes at slightly different scales, isolated per channel with `feColorMatrix` and recombined with `feBlend mode="screen"`.
- `color-interpolation-filters="sRGB"` is mandatory. Extend the filter region to cover the max displacement. Regenerate maps on resize (ResizeObserver).
- Add a specular edge: `inset 0 1px 0 rgba(255,255,255,.95)`, plus a subtle bottom inner light and a soft outer shadow `0 14px 34px rgba(22,44,99,.14)`.
- Everything else uses cheap glass: `rgba(255,255,255,.52)` + `backdrop-filter: blur(22px) saturate(170%)`.
- Wrap it all in a `<LiquidGlass>` component with a `refract` prop. Respect `prefers-reduced-transparency` (opaque surfaces) and `prefers-reduced-motion`.
- Cache displacement maps by size. Watch for `useId()` colons breaking `url(#id)`, and sanitize ids. Profile with the Performance panel, and if the panel drops frames while a video plays, lower the map resolution first.

**Glassy morphing (tasteful):** use a gooey SVG filter (blur + alpha-threshold `feColorMatrix`) + Motion `layoutId` for:
- (a) the tab indicator stretching and blobbing between tabs
- (b) a button press squish
- (c) a job completing: the progress bar melts into a round check pill

Nothing else wobbles.

**Layout (side panel, ~400 px wide)**
1. Header: GRABBR wordmark (Unbounded 700) with a blue rounded-square download mark · "Companion on" status pill · Library button (44 px glass circle).
2. **Now playing** hero card: thumbnail, 2-line title, `@creator · Platform`, BPM and key chips (mono, warm dot on BPM).
3. **Mode tabs** hero bar: Video · Audio · Clip · Tools. The active tab is a white pill with blue text.
4. Mode content in a plain glass card: uppercase micro-labels, pill chips (selected = blue tint + 1.5 px blue ring), segmented controls (white active segment), iOS-style switches, sliders with gradient fills (speed = blue, reverb = warm).
5. Primary button: 56 px, blue gradient, top shine, keycap hint (e.g. `⌥⇧Y`). Its label changes per mode ("Grab video", "Grab audio · WAV", "Grab clip · 24.4s"). The Tools tab has per-card actions instead.
6. Queue drawer at the bottom: collapsed = one line with an overall progress bar; expanded = job rows with icon tile, name, progress, cancel / Reveal.
- Library is a separate view (back button, search field, filter chips, day-grouped rows).
- **Icons:** custom inline stroke SVGs (1.8 px, round caps). **No emoji anywhere in the UI.** Touch targets ≥ 40–44 px.

**On-player pill (content script)**
- A glass pill in the top-right of the video (Shadow DOM to isolate styles): logo · "Grab · <last preset>" · chevron.
- Clicking the pill grabs with the last-used settings. The chevron opens a glass menu: Video / Audio / Clip in→out / Edit Pack, with the current settings shown on the right.
- Show in/out markers on a slim overlay above the site's scrubber, and a small glass toast when In/Out is set.
- Auto-hide with the site's controls. Don't break the site's own shortcuts.
- Refraction on the pill is **on hover only**, to save GPU. If `backdrop-filter:url()` doesn't resolve inside the shadow root, fall back to blur.

---

## 5. Topaz Video (optional engine)

**Heads up:** after the rename to "Topaz Video", Topaz staff said the command-line access was removed from the app menus in 1.1.x and is being phased out (existing perpetual licenses and older versions still have it). So Topaz is strictly optional. If it isn't found or doesn't work, hide it and use Real-ESRGAN, with no errors in my face.

Topaz ships a **bundled ffmpeg with its own filters** (`tvai_up` for upscaling, `tvai_fi` for frame interpolation). There's no local HTTP API. There is a paid **cloud** API, which we do **not** use.
- **Detect:** `/Applications/Topaz Video AI.app/Contents/MacOS/ffmpeg` **or** `/Applications/Topaz Video.app/Contents/MacOS/ffmpeg` (the app was renamed; check both, and glob `/Applications/Topaz*.app`). Confirm with `<ffmpeg> -hide_banner -filters | grep tvai`.
- **Env:** the app bundle's models dir isn't writable, so set `TVAI_MODEL_DATA_DIR` and `TVAI_MODEL_DIR` to `~/.grabbr/topaz-models` and build a symlink farm pointing at `…/Contents/Resources/models`.
- **Auth:** it requires my Topaz account to be logged in/licensed. Detect failure (auth/license errors in stderr) and show "Open Topaz Video and log in". **Never store Topaz credentials.**
- **Filter usage:** `tvai_up=model=<model>:scale=<2|4>` (plus `w`/`h`), followed by a normal `scale` if needed. **Do not hardcode model names.** List the available ones from the models dir and let the Upscale card show a model dropdown when Topaz is the engine.
- If anything about the CLI differs on my install, stop and tell me what you found rather than guessing.

---

## 6. Security / hygiene
- URL allowlist on both sides. Never `shell=True`. Pass args as lists. Validate every path from the extension: `dest` must come from the picker/recents, and `reveal` only works for paths in the library DB.
- Sanitize filenames. Clean up temp dirs (`~/.grabbr/tmp`) on success, failure and cancel.
- `cookiesfrombrowser` is off by default. Add it as an opt-in toggle only if TikTok/YouTube start demanding it.
- Minimal extension permissions: `sidePanel`, `nativeMessaging`, `storage`, `commands`, `activeTab`, and host permissions for the two sites only.
- No analytics, no remote code, no network calls except yt-dlp's own.

---

## 7. Repo layout
```
grabbr/
  extension/            # WXT project
    entrypoints/ (background.ts, sidepanel/, content/youtube.ts, content/tiktok.ts)
    components/ (LiquidGlass, GooTabs, Chip, Segmented, Switch, Slider, Waveform, QueueDrawer, …)
    lib/protocol.ts
  companion/
    grabbr_host.py, jobs/, media/, analysis/, upscale/, library.py, protocol.py
    tests/
  install.sh  uninstall.sh
  docs/ (ae-inbox.md, protocol.md, troubleshooting.md)
  README.md
```

---

## 8. Phases (stop after each one for me to test)

1. **Plumbing:** WXT scaffold, native host, `install.sh`, hello/probe, side panel with the now-playing card, video + audio (WAV/MP3/M4A) + subtitles download, folder picker + recents, queue with progress/cancel/reveal. Basic glass styling (blur only is OK here).
2. **Clip + player:** content scripts, playhead tracking, Mark In/Out + nudges + shortcuts, waveform timeline, frame-accurate clip export, on-player pill + menu + toast, Library (SQLite + view).
3. **Audio tools:** normalize/48k, trim silence, fades, speed/reverb/pitch lock, BPM + key.
4. **Editor tools:** stems, beat + scene-cut AE markers (.jsx/.json + AE inbox), Edit Pack.
5. **Upscale:** Real-ESRGAN pipeline, Topaz detection/engine, the per-export scale/format picker.
6. **Polish:** full liquid-glass refraction + gooey morphs per §4, reduced-motion/transparency, then experimental live in-tab upscale.

**Definition of done per phase:** it builds with no TS errors; there are Python unit tests for pure functions (filename sanitizing, range math, marker JSX generation, BPM/key on a fixture); and a short manual test checklist in the phase summary. Real checks I'll run:
- A 1080p MP4 imports into AE.
- The WAV is 48 kHz and ~−14 LUFS (verify with `ffmpeg -af ebur128`).
- A clip marked 0:10–0:20 comes out 10.0 s ±1 frame.
- The .jsx drops markers onto a selected layer.
- Closing the panel mid-download doesn't kill the job.

Start with Phase 1. Before writing code, give me a short plan (files you'll create + anything you need me to install or approve).
