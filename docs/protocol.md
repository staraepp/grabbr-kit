# GRABBR native messaging protocol

Chrome ⇄ companion messages. Source of truth: `extension/lib/protocol.ts` and `companion/protocol.py` (keep them in sync).

## Transport

- Chrome native messaging, host `fun.staraep.grabbr`, launched through `~/.grabbr/host/grabbr-host.sh`.
- Each frame is a 4-byte length in native byte order (little-endian on Apple Silicon) followed by that many bytes of UTF-8 JSON.
- Host → extension frames are capped at **1 MB**. We send paths and metadata, never file contents. Probe thumbnails are inlined as data URLs capped at 600 KB.
- Extension → host frames are capped at 64 MiB.
- stdout carries protocol frames only. The host points `sys.stdout` at stderr at startup and logs to `~/.grabbr/logs/host.log`.
- The **background service worker** owns the single native port. Side panels and content scripts talk to the background worker, never to the host.
- Stdin EOF means Chrome closed the port. The host cancels running jobs, deletes their temp dirs and exits.

## Requests (extension → host)

Every request has a string `id`. The reply is a `result` frame that echoes that `id`.

| type | fields | result `data` |
|---|---|---|
| `hello` | – | `{hostVersion, protocol, capabilities, recents, jobs, logsDir}` |
| `probe` | `url` | `{url, platform, id, title, uploader, duration, thumbnail (data URL or null), thumbnailUrl, chapters[], subtitles[{lang,label,auto}], defaultSubtitle, resolutions[], isLive}` |
| `pick_folder` | – | `{path or null (cancelled), recents}` |
| `download` | `url, dest, mode (video or audio), video{quality,format}, audio{format, normalize, trimSilence, fadeIn, fadeOut, speed, reverb, pitchLock}, subs (off, srt or embed), subLang, subAuto, range ({start,end} seconds or null), title?` | `{jobId, recents}`. With a `range`, video clips are re-encoded to H.264 CRF 16 / AAC 320k 48 kHz and audio clips to WAV (ALAC intermediate). The output is checked with ffprobe to be within one frame of the requested length. |
| `cancel` | `jobId` | `{cancelled}` |
| `reveal` | `path` | `{}`. Only for paths produced by finished jobs or recorded in the library. |
| `open_logs` | – | `{}` |
| `update_ytdlp` | – | `{jobId}`. After a successful update the host restarts once it's idle. |
| `clear_jobs` | – | `{jobs}`. Drops finished jobs. |
| `notify` | `title, message` | `{}`. Shows a macOS notification. |
| `waveform` | `url` | `{duration, peaks[1600] (0..255)}`. Downloads the smallest audio once into `~/.grabbr/cache/<platform>-<id>/` and caches the peaks. |
| `library_query` | `q, filter (all, video, audio, clips or packs), offset` | `{items: LibraryItem[], total, offset}`. Pages of 40, newest first. `q` matches title, uploader and key, and a number also matches BPM ±2. Thumbnails are inlined (≤ 24 KB each). |
| `library_delete` | `itemId` | `{}`. Forgets the row and never touches files. |
| `get_settings` | – | `{settings: {youtubeCookies: {enabled, profile}}, chromeProfiles: [{dir, name}], chromeProfilesProblem (string or null)}`. Profile names only, never emails. |
| `set_settings` | `youtubeCookies {enabled, profile}` | same as `get_settings`. `enabled: true` needs a `profile` that Chrome actually has. Saved in `~/.grabbr/settings.json`; off by default. |
| `stems` | `ToolOptions` | `{jobId, recents}`. demucs htdemucs `--two-stems=vocals` (MPS, then CPU if that fails) → `<name> (vocals).wav` + `<name> (instrumental).wav`, 48 kHz 24-bit, not normalized so they sum back to the original. |
| `markers` | `ToolOptions` | `{jobId, recents}`. beat_this beats/downbeats on the best audio (range-cut), plus PySceneDetect cuts on a ≤480p proxy when `sceneCuts`. Writes `<name>.markers.jsx` + `.markers.json` into `dest` and the AE Inbox (see `docs/ae-inbox.md`). |
| `edit_pack` | `ToolOptions` | `{jobId, recents}`. `<dest>/<title> — Edit Pack/` with the clip MP4 (`video`), a WAV (−14 LUFS 48 kHz when `normalize`) and markers computed on those exact files. A half-built pack folder is removed on failure or cancel. |
| `upscale` | `ToolOptions` (uses `upscale{scale 2 or 4, format mp4 or prores, model fast or detailed, engine auto, ncnn, torch or topaz, topazModel}` and `video.quality` as the source) | `{jobId, recents}`. The steps: grab the clip or whole video as H.264, decode (CFR), upscale in batches of PNGs, then encode with the source audio. The output is `<name> (upscaled 2x).mp4` (H.264 CRF 14, AAC 320k) or `.mov` (ProRes 422: `prores_videotoolbox`, falling back to `prores_ks`, with PCM audio). Output above 8K is refused. |
| `analyze` | `url` | `{bpm, key ("F# minor"), altKey, confidence, beats[], downbeats[] (Phase 4), seconds}`. Runs librosa on the cached preview audio (the first 20 min at most) and caches the result per video in `analysis.json`. It runs on a single dedicated worker and back-fills BPM/key on library rows. |

Failed request: `{"type":"result","id":…,"ok":false,"error":{"message","hint"}}`. The `hint` is a one-line fix the user can act on (see `companion/jobs/errors.py`).

## Events (host → extension)

| type | fields | when |
|---|---|---|
| `job` | `job: JobSnapshot` | job created, or its title/detail changed |
| `progress` | `jobId, stage, percent (or null), eta (or null)` | throttled to ~4/s per job; a stage change is always sent |
| `done` | `jobId, paths[]` | finished; paths are inside the chosen folder |
| `error` | `jobId, message, hint` | failed |
| `cancelled` | `jobId` | cancelled; temp files already deleted |
| `notice` | `code, message` | e.g. `restarting` after a yt-dlp update |

`JobSnapshot = {id, kind, title, detail, url, status (queued, running, done, error, cancelled or interrupted), stage, percent, eta, paths, error, createdAt, finishedAt}`. Jobs persist to `~/.grabbr/jobs.json` (the last 50). Jobs that were running when the host died load back as `interrupted`.

`ToolOptions = {url, dest, range ({start,end} or null = whole video), title?, density (every, every2 or downbeats), sceneCuts, video{quality,format}, normalize, upscale{scale,format,model,engine,topazModel}}`

**Upscale engines**
- `ncnn` is `~/.grabbr/bin/upscayl-bin`: upscayl-ncnn built from source by `install.sh`, `lipo -archs` = arm64, with MoltenVK linked statically.
- `torch` is Real-ESRGAN in plain PyTorch on MPS (`media/esrgan_nets.py` plus the official `.pth` weights).
- `auto`: Fast uses ncnn, then torch; Detailed uses torch (about 2× faster there), then ncnn.
- `topaz` is **opt-in only**; `auto` never picks it. It needs `topazModel`, which must be one of `hello.capabilities.topaz.upscalers[].id` (listed from the model definitions: enhancement type, max scale ≥ 2, weights on disk). The id is also shape-checked (`[a-z0-9]+-\d+`), because it goes into a filter graph.
  - Topaz's own ffmpeg decodes and upscales (`fps=<rate>,tvai_up=model=…:scale=…:download=0,scale=W:H`) under `sandbox-exec` with **all networking denied**. It ignores `download=0` for missing tile variants.
  - Raw frames go into GRABBR's encoder, so the output matches the other engines.
  - Models come from a symlink farm in `~/.grabbr/topaz-models`, with a real, writable `coreMLCache`.

**YouTube cooldown:** every yt-dlp session goes through `companion/ytdl.py`. YouTube sessions start at least 5–10 s apart (random); slots are reserved, so parallel requests queue. Jobs show "YouTube cooldown · N s" and can be cancelled while waiting. TikTok isn't delayed. When `youtubeCookies` is on, `cookiesfrombrowser=("chrome", profile)` is added for YouTube only.

- **Models:** demucs and beat_this weights live in `~/.grabbr/models`. `install.sh` fetches them once, via `companion/prefetch_models.py`.
- **Offline at runtime:** the host sets `HF_HUB_OFFLINE=1`, so jobs never download anything. yt-dlp is still the only network traffic.
- **Capabilities:** `hello.capabilities` reports `stems`, `downbeats` and `scenes`, so the panel can explain what's missing.

### Audio tools (`download.audio`, audio mode only)

| field | range | default | effect |
|---|---|---|---|
| `normalize` | bool | true | two-pass `loudnorm` to −14 LUFS / −1 dBTP, then `aresample=48000` |
| `trimSilence` | bool | true | removes leading and trailing silence below −50 dB (`silencedetect` → `atrim`); pauses mid-song stay |
| `fadeIn`, `fadeOut` | 0–10 s | 0 | `afade`; the two never overlap |
| `speed` | 0.5–1.5 | 1 | `pitchLock` on: `atempo`. Off: `asetrate`+`aresample` (the classic slowed pitch drop) |
| `reverb` | 0–1 | 0 | pedalboard Reverb, processed in blocks; the tail rings out (up to 8 s) instead of being cut |

- **Order:** trim → speed → reverb → fades → loudnorm (measured with the fades in place) → encode.
- **Encoding:** intermediates are 32-bit float WAV in `~/.grabbr/tmp/<job>/fx`. Output is WAV 24-bit, MP3 320k or AAC 320k.
- **When the chain runs:** if any tool is active, yt-dlp downloads the raw best audio into temp and `media/audiochain.py` produces the file. With every tool off, the Phase 1 path is used, so M4A is a straight copy.
- **Clips:** clip audio (`range` set) only gets `normalize`, so it stays in sync with the clip video.
- **Filenames:** they gain `(slowed 0.85x + reverb 35%)` so a processed version never overwrites the plain one.

`LibraryItem = {id, jobId, kind (video, audio, clip, pack, stems, markers or upscale), media, title, uploader, url, videoId, platform, paths[], exists[], bpm, key, detail, settings (the request minus dest, for Re-export), createdAt, thumbnail}`. The library lives in `~/.grabbr/library.db` (SQLite).

## Extension-internal messages

These never reach the host.

- **Panel ⇄ background** (`lib/messages.ts`)
  - `request` proxies a host request
  - `action` covers `mark` (read the playhead, apply In or Out), `set-marks` and `seek`
  - the background pushes `state {host, hello, jobs, notice, clips}`
  - clip marks are keyed by canonical URL and kept in `chrome.storage.session`
- **Background/panel ⇄ content script** (`lib/player.ts`)
  - `player:get` returns `{url, t, duration, paused}`
  - `player:seek` and `clip:update` (draws the In/Out markers on the site's progress bar)
  - a `grabbr-player` port streams the playhead every 100 ms
  - the pill sends `pill:info`, `pill:grab` (last, video, audio, clip or pack) and `pill:open-panel`
- **Frame math**
  - marks are floored to the frame that is on screen (`frameFloor`)
  - `range.end` is exclusive, so 0:10.000–0:20.000 at 60 fps gives exactly 600 frames

## Security rules enforced by the host

- **URL allowlist:** YouTube watch, Shorts and youtu.be, plus single TikTok videos (`/@user/video/<id>`). The extension checks the same list (`lib/urls.ts`).
- **`dest` must be a folder the macOS picker returned** (`~/.grabbr/folders.json`) and must still exist.
- **`reveal`** only accepts paths that GRABBR itself produced (current jobs or the library DB).
- **Subprocesses** always get argv lists and never a shell. Text reaches AppleScript via `on run argv`.
