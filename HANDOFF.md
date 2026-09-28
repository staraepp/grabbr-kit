# GRABBR handoff

Updated after every phase. Read `blueprint.md` first. It wins every conflict.

## Status

| Phase | State |
|---|---|
| 1. Plumbing | done |
| 2. Clip + player pill + Library | done |
| 3. Audio tools + BPM/key | done |
| 4. Stems + AE markers + Edit Pack | done |
| 5. Upscale | done (Topaz: waiting for your OK, see below) |
| 6. Liquid glass + goo + live upscale | done |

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

## Phase 3: what exists

- **Audio chain** (`companion/media/audiofx.py` pure + `audiochain.py` runner)
  - order: trim silence → speed → reverb → fades → loudnorm 2-pass → 48 kHz
  - trimming uses `silencedetect` + `atrim` rather than the `areverse` trick. It streams, so it's safe for long files, and it keeps pauses mid-song.
  - reverb: pedalboard in 2 s blocks, and the tail rings out
  - every step is a cancelable ffmpeg `Popen` with `-progress`
  - progress: download is 0–55 %, the chain 55–100 %
- **Audio tab** (per the mockup)
  - Normalize + 48 kHz and Trim silence switches
  - fade steppers (0.5 s steps)
  - Speed slider (0.5–1.5×, tick at 1.0×) and Reverb slider (warm)
  - a "Slowed + reverb" badge (click resets both)
  - Pitch lock, which shows the semitone drop when it's off
  - defaults: normalize + trim on, fades 0, speed 1, reverb 0
- **BPM + key** (`companion/analysis/bpmkey.py`)
  - librosa beat_track; BPM comes from the tracked beats, not the quantized tempogram bin
  - key: Krumhansl-Kessler profiles on HPSS-harmonic chroma over a 4-minute window
  - runs automatically after probe for videos ≤ 20 min, on a single analysis worker; longer videos show a "Find BPM & key" chip
  - cached in `~/.grabbr/cache/<platform>-<id>/analysis.json`
  - chips on the now-playing card; beats drive the Clip waveform ticks (thinned to powers of two) and Snap to beat
- **Verified**
  - Never Gonna Give You Up comes out as 113.6 BPM, G♯ major (= A♭ major, which is correct)
  - slowed 0.85× + reverb 30% → WAV 24-bit 48 kHz, **−14.0 LUFS**, true peak −1.0 dBFS, 249.0 s
  - clip WAV 0:30–0:40 → 10.000 s, 48 kHz, −13.9 LUFS
  - cancel mid-chain leaves `~/.grabbr/tmp` empty
  - `install.sh` lipo-checks all 262 native libraries in the venv (all arm64)
- Screenshots: `docs/screens/p3-*.png`.

## Phase 4: what exists

- **Tools tab** (per the mockup)
  - a "Tools work on" switch: Clip In–Out (when set) or Whole video
  - the Edit Pack card with its contents as checked chips, and "Build Edit Pack"
  - Stems → Split; AE markers → Export
  - density: Every beat / Every 2nd / Downbeats; "Scene-cut markers too"
  - capability-aware messages when something isn't installed
- **Pill:** Edit Pack is live. It uses the clip when In/Out are set, else the whole video.
- **Companion** (`jobs/tools.py`, `jobs/toolspec.py`, `markers/`, `analysis/beats.py`, `analysis/scenes.py`, `mlenv.py`)
  - stems: demucs in a subprocess (killable, so cancel works), with MPS falling back to CPU
  - beats: beat_this on CPU (~1 s per 30 s of audio). Near-duplicate detections are merged; librosa + every-4th downbeat is the fallback.
  - cuts: PySceneDetect AdaptiveDetector, run in 5 s chunks so cancel works
  - markers `.jsx`: ES3, idempotent via a `grabbr=1` marker parameter, comp time = `startTime + t × stretch`
  - AE Inbox: `~/GRABBR/AE-Inbox` plus `inbox.json`, newest first, documented in `docs/ae-inbox.md`
  - models: fetched by `install.sh` into `~/.grabbr/models`, then run offline
- **Verified** (Never Gonna Give You Up)
  - markers 0:30–1:00: 57 beats at a clean 0.52–0.54 s grid, 19 cuts
  - stems 30 s: 6.7 s total on MPS. 48 kHz 24-bit, exactly 30.000 s each; vocals and instrumental correlate at only 0.13.
  - Edit Pack 0:43–0:58 through the panel: MP4 of 375 frames at 25 fps (15.000 s), WAV 15.000 s at −14.0 LUFS, 29 beats, 8 cuts, inbox entry
  - the `.jsx` runs against a mock AE in node: comp-time offsets, clipping to in/out, and a second run replaces rather than duplicates
- Screenshots: `docs/screens/p4-*.png`.

## Phase 5: what exists

- **upscayl-ncnn built from source** by `install.sh`
  - pinned commit `0beb390`; submodules fetched over https
  - uses the Homebrew arm64 bottles `molten-vk` (which ships a static `libMoltenVK.a`), `vulkan-headers`, `glslang` and `libomp`. No LunarG SDK and no sudo are needed. This is a deviation from the refs recipe, which assumed the SDK `.dmg`.
  - output: `~/.grabbr/bin/upscayl-bin`, with **`lipo -archs` = `arm64`**. It links only system frameworks.
  - builds in ~35 s; `--rebuild-upscaler` forces a rebuild
- **Models**, pinned by commit and verified with `git hash-object`
  - "Fast": `realesr-animevideov3-x2/x4` from upscayl/custom-models
  - "Detailed": `upscayl-standard-4x` from the Upscayl app. **Note:** no ncnn `realesrgan-x4plus` exists anywhere except the banned 2022 zip. upscayl-standard-4x is Upscayl's bundled RRDB general model (same size and architecture as x4plus).
- **PyTorch/MPS engine** (`media/esrgan_nets.py`)
  - SRVGGNetCompact + RRDBNet written in plain PyTorch
  - loads the official `realesr-animevideov3.pth` and `RealESRGAN_x4plus.pth` (sha256-pinned) with `strict=True`
  - the `realesrgan`/`basicsr` pip packages aren't used: basicsr imports a torchvision module that newer versions removed
  - fp16, tiled at 256 px
- **Pipeline** (`media/upscale.py`)
  - ffmpeg decodes to raw frames at constant fps → batches of PNG (disk-bounded) → engine → raw into the encoder with `-map 1:a:0?`
  - cancel kills every subprocess; the work dir is removed
  - progress shows ETA
- **Measured on this M2 Pro** (720p → 2×, seconds per frame)

  | Model | upscayl-ncnn | PyTorch MPS |
  |---|---|---|
  | Fast | ~0.8 | 0.45 |
  | Detailed | 17.5 | 7.8 |

  "Auto" stays ncnn because the blueprint says so. The panel has an engine switch (Auto / ncnn / MPS). **Consider making MPS the default for "Detailed".** Output quality matches between the two engines.
- **Tools tab Upscale section** (per the mockup)
  - 2×/4×, MP4/ProRes, Fast/Detailed, engine
  - a live estimate, e.g. "720p → 1440p · 50 frames · ≈ 40 s on upscayl-ncnn"
  - refuses output above 8K
- **Topaz: detected, deliberately off.**
  - Topaz Video **1.0.3**, before the 1.1.x CLI removal
  - bundled `ffmpeg` is universal (x86_64 + arm64), with `tvai_up/fi/pe/cpe/stb` filters
  - 77 model definitions, 9 with weights downloaded (`prob-4`, `nyx-3`, `apo-8`, …)
  - weights and licence live **inside the .app** (`Contents/Resources/models`)
  - **What differs from the research:** the licence is a **floating licence** (`license.lic`; log: "Login error 100 Floating license detected", heartbeats to Topaz). The refs assumed an account login via `./login`. As you asked, I stopped there. No `tvai_up` run was attempted, since it may check out a floating seat or phone home.
  - `tvai_up` has `download=0`, which GRABBR would use so it never triggers model downloads
  - To enable: say OK to one short test render (e.g. `prob-4`, 10 frames), then wire the engine.
- **Verified**
  - through the panel: a 2 s clip upscaled 2× → 2560×1440 H.264, 50 frames, 2.000 s, AAC kept. The estimate said ≈ 40 s.
  - pytest runs real ncnn and torch round-trips, plus cancel
- Screenshots: `docs/screens/p5-*.png`.

## Phase 6: what exists

- **Real refraction** (`lib/displacement.ts`, `components/refraction.tsx`, `LiquidGlass`)
  - **Map:** built per element size from a rounded-rect SDF with a squircle bezel. The push is along the edge normal, proportional to the bezel slope (plateau over the outer 12%), stored as R/G with 128 = neutral, PNG via canvas, cached by size (24 entries).
  - **Filter:** `feImage` + `feDisplacementMap` in sRGB, userSpaceOnUse at the element's exact size. It's referenced as `backdrop-filter: url(#id) blur(7px) saturate(185%)`. ResizeObserver regenerates the map.
  - **Chromatic fringe** on the now-playing card only: 3 displacement passes (×1, ×1.1, ×1.2), one colour channel each, recombined with `feBlend screen`.
  - **Specular rim:** a 1.5 px masked gradient ring on refracting heroes, on top of the existing insets and shadow.
  - **Chrome gotcha:** Chrome drops the whole backdrop-filter if the `feImage` hasn't loaded when the style applies, and never retries. So each new map renders first as a *pending* filter with a fresh id, and the style switches once its `feImage` fires `load` (500 ms fallback). Until then the CSS blur shows.
  - **Element-swap gotcha:** `useRefraction` takes the node itself, not a ref object. `NowPlayingCard` swaps `div` → `section` inside the same component instance, so a ref-keyed observer kept measuring the old node.
  - **Budget:** max 3 refracting surfaces: now-playing, tab bar, and one contextual hero (Clip timeline, Edit Pack card, Library search or Companion-missing). Everything else is cheap blur.
  - **Performance:** measured rAF on the panel with 3 refracting surfaces over drifting blobs was 16.6 ms mean, p95 16.7 ms, the same as with none.
  - **Reduced transparency:** turns every surface opaque and turns refraction off (JS `matchMedia`, because an inline style would beat the CSS media query). Refraction is also off wherever `CSS.supports('backdrop-filter','url(#a)')` is false.
- **Player pill:** refracts **on hover only** (`useRefraction` inside the shadow root). Checked: Chromium resolves `url(#id)` tree-scoped, so a filter inside the shadow root works and one in the document doesn't. At rest it's the blur.
- **Goo** (`components/Goo.tsx`: blur + alpha threshold `0 0 0 20 -8`, optional drop shadow in the filter). Labels are always on a separate, unfiltered layer. Used only for:
  - **Tab indicator:** a head blob on `SPRING_TAB` and a slimmer tail on the lazier `SPRING_TAIL`, measured from the tab buttons. Switching stretches the pill with a neck between tabs (`p6-tabs-goo.png`).
  - **Button press squish:** `PRESS_SQUISH` (scaleX 1.03 / scaleY 0.94) on the primary button and Build Edit Pack.
  - **Job complete:** the progress bar drains while a drop runs ahead and swells into a "✓ Done" pill (1.3 s), then the row settles (`p6-melt-1.png`). It only plays for jobs that finish while on screen, and never with reduced motion.
- **Live in-tab upscale (experimental, off by default)** (`lib/live/`)
  - **Overlay:** a WebGPU canvas inside a clipping frame over the site's `<video>`. It follows `object-fit` (TikTok uses `cover`, YouTube `contain`) and sits at z 11, above YouTube's video layer and below captions and controls. It redraws on every `requestVideoFrameCallback`, and on the video's `resize` event (adaptive streams change resolution mid-play).
  - **Shader:** the four passes of Anime4K 0.9 (the weight-free classic, not the CNN versions), all at output resolution in rgba16f:
    1. Catmull-Rom upscale (9 bilinear taps from the external texture)
    2. push, which thins lines
    3. Sobel gradient
    4. gradient refine
    Strengths scale with the factor. Output is the displayed size × DPR, capped at 4K area and never below the source.
  - **Never touches `video.src`.** It only reads frames via `importExternalTexture`.
  - **"Not available"** covers: no WebGPU, `video.mediaKeys` set (DRM), a `SecurityError` on import (tainted cross-origin frames), no decoded frame within 5 s, or a GPU error/device loss.
  - **Toggles:**
    - Tools → Upscale → **Live upscale in tab**, via background → `live:set` → content script. Status comes back through `useLiveStatus`, which only re-renders when the status changes.
    - The pill menu's **Live upscale** row (`menuitemcheckbox`).
    - It stays wanted across SPA navigation and re-checks each new video.
  - **Verified:**
    - `node scripts/live-harness.mjs` (8 checks): same-origin clip on, canvas at device pixels, cover clipping, frames keep drawing, off cleans up, cross-origin clip refused as tainted
    - on TikTok: the panel toggle works end to end. The pill menu shows "On · 864p" (576p source, 2× DPR). The page's video is `object-fit: cover`
    - quality: `p6-live-compare.png` (left: browser scaling of a 180p clip; right: live upscale)
- **Other fixes:**
  - The now-playing card shows the friendly hint first and yt-dlp's first sentence second, instead of the whole raw error (`shortError`).
  - Tools tab only subscribes to the live status, not the 10 Hz playhead.
- Screenshots: `docs/screens/p6-*.png`. `E2E_STRIPES=1 node scripts/e2e.mjs glass` swaps the blobs for hard stripes so the rim bending is obvious.

## Known issues / notes

- **YouTube is bot-checking this machine right now** ("Sign in to confirm you're not a bot"), for yt-dlp and for anonymous playback in the Playwright browser, after many test runs. That's why the Phase 6 checks ran on TikTok and the local harness. The live upscale was never run on a YouTube video. The YouTube z-order (above z 10, below captions 40 and controls 59) comes from YouTube's CSS, not from a run. Your signed-in Chrome shouldn't be affected. If yt-dlp keeps hitting it, turn on the opt-in browser cookies in Settings.
- **Live upscale on live action** looks punchier: Anime4K's line-thinning adds local contrast. Mean colour is unchanged (checked, within 1/255). It's tuned for line art, as the name says.

- **Downbeats:** beat_this sometimes reports 2-beat bars on 4/4 songs, or drifts between 2 and 4 within a section. It's worse on low-bitrate audio, which is why markers use the best audio rather than the preview. Beats themselves are solid. If bars look halved, pick "Every beat" or "Every 2nd" density.
- **Scene cuts:** a whole long video downloads a ≤480p proxy for scene detection, which takes time. Clips are fast.

- **loudnorm fallback:** when reverb pushes float peaks above 0 dBFS, loudnorm can't hit −1 dBTP with linear gain and falls back to its dynamic mode. The log line `audio chain … normalization: dynamic` records this. The integrated result is still −14.0 LUFS. Target LRA 11 keeps the gain nearly constant for music.
- **BPM** can be half or double the true tempo (the classic tempo-octave miss). The chip tooltip says so.
- **Key** can confuse relative major and minor. The runner-up is in the tooltip.
- **Downbeats** are empty until Phase 4 (beat_this).

- **The pill** only appears while the pointer is over the player, mirroring YouTube's own controls.
- **TikTok** overlays a login modal for logged-out users. The pill still mounts underneath.

- The folder picker is `osascript`. It may open behind Chrome (it calls `activate` to minimise that).
- TikTok titles come back truncated by yt-dlp ("…").
- Old YouTube videos only have low-res H.264. The UI shows the maximum available resolution when the chosen quality is higher.
- Font subsets: all @fontsource subsets are bundled (~1 MB total). The unicode-range ones load lazily.
