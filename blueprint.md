# GRABBR — Blueprint

> The "what + why" doc. `prompt.md` tells the agent *how to work*; this file is the source of truth for *what we're building*. `ref.md` + `refs/*.txt` hold the research.
> Last updated: 2026-09-27 (no-Rosetta rule, upscayl-ncnn)

---

## 1. One-liner
A **personal, local-only Chrome extension** that grabs video/audio from the YouTube or TikTok tab I'm watching and turns it into edit-ready material (clips, clean WAVs, stems, AE beat/cut markers, upscales). All heavy work runs on my Mac.

## 2. Who / where
- **User:** me (Star): motion designer, After Effects + Premiere.
- **Machine:** Mac mini M2 Pro, 16 GB, Apple Silicon, macOS.
- **Browser:** Chrome stable only, installed via Load unpacked. **Never published** (Chrome Web Store policy bans YouTube downloaders anyway).
- **Sites:** YouTube (watch, shorts, youtu.be) + TikTok single videos. Nothing else.

## 3. Locked decisions

| Area | Decision | Why |
|---|---|---|
| Browser | Chrome only | Real liquid-glass refraction (`backdrop-filter: url()`) is Chromium-only; no Firefox signing mess |
| Native code | **arm64 only, no Rosetta, ever.** Every binary GRABBR runs must pass `lipo -archs` containing `arm64` | Rosetta is removed on the upgrade to macOS 27 and gone for normal apps in macOS 28 |
| Architecture | Extension = UI/remote, Python companion = muscle, via **native messaging** | YouTube SABR/PO tokens/JS challenges → let yt-dlp handle it; no localhost server for websites to poke |
| Downloader | yt-dlp **as a Python library** + deno JS runtime | Progress hooks; easy updates when YouTube breaks things |
| Runs on | The Mac, home IP | Datacenter/VPS IPs get bot-blocked much more often. **Not** staraep.fun |
| UI entry | Side panel + a glass **pill button on the video player** | Panel = full tools, pill = quick grab |
| Save location | **Native macOS folder picker every time** + recent-folder chips | Chosen by me |
| Default audio | **WAV**, normalized −14 LUFS, 48 kHz | Editor-ready, no resampling in AE/Premiere |
| Clip cuts | **Frame-accurate** (re-encode edges) | Precision over speed |
| Stems | 2 stems (vocals + instrumental) | Covers most edits |
| AE markers | `.jsx` script now, plus copies in `~/GRABBR/AE-Inbox/` for a future AE panel | My future CEP panel can import from there |
| Edit Pack | Clip + WAV + AE markers → one folder | One click |
| Sped/slowed | **Sliders** (speed, reverb %, pitch lock) | Chosen by me |
| Upscale (file) | Scale + format **picked each time** (2×/4×, MP4/ProRes). Real-ESRGAN via **upscayl-ncnn built from source for arm64** (default), Python `realesrgan` on PyTorch MPS as fallback, Topaz optional | Topaz CLI is being phased out (see §9); the 2022 `realesrgan-ncnn-vulkan` macOS zip is not used |
| Upscale (live) | WebGPU Anime4K-style overlay, experimental, last phase | Preview only; blocked on protected/tainted video |
| Library | SQLite on the Mac, searchable history + re-export | Survives browser resets, private |
| Look | White + blue + warm accent, **REAL liquid glass**, drifting gradient blobs behind, tasteful gooey morphs | My taste; glass needs something behind it to refract |

## 4. Out of scope (on purpose)
- Firefox/Safari, sites other than YT/TikTok, playlists/batch, SponsorBlock, chapter splitting
- Any cloud: Topaz cloud API, remote servers, VPS deploy
- Auto-reframe, AI background removal, watermark removal
- Dragging files from the panel straight into AE (Chrome can't really do it; use Reveal + AE Inbox)

## 5. System map

```
Chrome
├── Side panel (React)        → modes: Video · Audio · Clip · Tools · Library
├── Content scripts (YT, TikTok)
│     ├── playhead tracking + SPA nav detection
│     ├── glass pill + menu (Shadow DOM)
│     └── live upscale overlay (Phase 6)
└── Background service worker → owns connectNative() port, reconnects, fans out job events
        │  4-byte length-prefixed JSON (host→ext ≤ 1 MB, ext→host ≤ 64 MiB)
Mac companion (Python 3.12 venv, ~/.grabbr)
├── probe / download (yt-dlp + ffmpeg + deno)
├── audio chain: trim silence → speed/reverb → fades → loudnorm 2-pass → 48 kHz
├── analysis: BPM + key (librosa), downbeats (beat_this), scene cuts (PySceneDetect)
├── stems (demucs 4.1, MPS)
├── markers: .jsx + .json → dest + ~/GRABBR/AE-Inbox/
├── upscale: upscayl-ncnn arm64 build (default) | realesrgan on torch MPS (fallback) | Topaz bundled ffmpeg tvai_up (optional)
├── library: SQLite ~/.grabbr/library.db
└── mac glue: osascript folder picker, open -R, notifications
```

## 6. Features by mode

**Video:** quality (Best/1080/720/480) · MP4 H.264+AAC or best codec · subtitles Off/.srt/Embed · save-to picker + recents
**Audio:** WAV/MP3 320/M4A · normalize + 48k · trim silence · fades · speed slider · reverb slider · pitch lock · BPM + key chips
**Clip:** waveform timeline with in/out handles, playhead and beat ticks · Mark in/out (⌥⇧I/⌥⇧O) · ±1f/±1s nudges · snap to beat · output video or WAV
**Tools:** Edit Pack · Stems · AE markers (every/2nd/downbeats + scene cuts) · Upscale (scale, format, engine, live toggle)
**Library:** search · filters (All/Video/Audio/Clips/Packs) · grouped by day · Reveal / Re-export
**Everywhere:** queue drawer (progress, cancel, reveal) · ⌥⇧Y = grab with last settings · mac notification on done · "Update yt-dlp" button

## 7. UI spec (summary; full detail is in prompt.md §4 and refs/1.txt)
- Tokens: base `#F2F5FC`, ink `#0E1B33`, blue `#2458E6` / text `#1A4FD6`, sky `#6FA0FF` `#9EC5FF`, warm `#FF8A3D` / warm text `#A34A0C`
- Fonts (bundled locally): Unbounded (wordmark), Geist (UI), Geist Mono (numbers)
- Refraction on **2–3 hero surfaces at a time** (now-playing card, tab bar, one contextual hero), with chromatic fringe on one. Everything else gets a cheap blur
- The side panel can only refract **its own contents**, not the web page beside it, so the drifting blobs are required
- Gooey morph only for: tab switch, button press, job complete
- Custom stroke SVG icons, no emoji, touch targets ≥ 40–44 px, reduced-motion/transparency fallbacks
- Mockup: "GRABBR Side Panel" design canvas (Video, Audio, Clip, Tools, Library, On-player pill)

## 8. Build phases
1. Plumbing: WXT + host + install.sh + probe + video/audio/subs download + picker + queue
2. Clip + player pill + Library
3. Audio tools + BPM/key
4. Stems + AE markers + Edit Pack
5. File upscale (upscayl-ncnn arm64 build + MPS fallback, Topaz detection)
6. Polish: full liquid glass + goo, then experimental live upscale

Each phase ends with it running, a commit, and a test checklist, then **stops for me**.

## 9. Risks + reality checks
| Risk | Plan |
|---|---|
| YouTube changes break downloads | yt-dlp + deno kept updated via a button; errors show "Update yt-dlp" |
| yt-dlp skips SABR-only formats | Accept what's downloadable; show available qualities from probe |
| TikTok profile extractor is flaky | Single videos only |
| **Topaz CLI being phased out** after the rename to "Topaz Video" (removed from the menus in 1.1.x, kept for existing perpetual licenses) | Topaz = optional engine, auto-detected; Real-ESRGAN is the default |
| Rosetta is going away (removed on the macOS 27 upgrade, gone for normal apps in 28) | No x86_64-only binaries. `install.sh` builds upscayl-ncnn (AGPL-3.0, personal use, never redistributed) from source for arm64 and fails unless `lipo -archs` = `arm64`. If the build fails, use Python `realesrgan` on PyTorch MPS. The 2022 `realesrgan-ncnn-vulkan` zip is never downloaded |
| Liquid glass GPU cost | Refraction capped at 2–3 surfaces, maps cached by size, pill refracts on hover only |
| Live upscale blocked (DRM/tainted frames) | Clear "not available on this video" state |
| MV3 worker sleeping | Native port keeps it alive, reconnect on disconnect, jobs persisted in `~/.grabbr/jobs.json` |
| Chrome 137+ won't let WXT auto-launch with the extension loaded | Use `webExt.disabled: true` and load `.output/chrome-mv3-dev` manually |

## 10. Future hooks
- **AE Inbox → my CEP panel.** CEP is the right choice today (UXP hits AE public beta around Nov 2026; CEP is disabled by default Dec 2028). Manifest schema lives in `docs/ae-inbox.md`.
- Possible later: RIFE slow-mo, palette-from-frame swatches, captions via whisper (reuse Clide).
