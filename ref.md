# GRABBR — Reference index

> What's in `refs/`, what each file is for, and the must-read links. All notes are distilled (our own words + short original snippets), with a `[src: …]` tag next to each fact. Anything marked **UNVERIFIED** in a file hasn't been confirmed. Test it before relying on it.
> Compiled 2026-09-28.

## How to use this kit
1. `prompt.md`: paste into Claude Code / Codex. It tells the agent how to work and points here.
2. `blueprint.md`: what we're building and the locked decisions. It wins any conflict.
3. `refs/N.txt`: read the matching file **before** starting the related phase.

| File | Topic | Read before | Must-know takeaways |
|---|---|---|---|
| `refs/1.txt` | Liquid glass + gooey morph | Phase 1 (basic glass), Phase 6 (full refraction) | `backdrop-filter: url(#f)` is Chromium-only · the panel only refracts its **own** contents · `color-interpolation-filters="sRGB"` is mandatory · filter-region/`useId()` colon traps · 2–3 refractive surfaces max · package is `motion`, import from `motion/react` |
| `refs/2.txt` | WXT + side panel + MV3 worker + native messaging + content scripts | Phase 1–2 | WXT 0.21.x · pin the ID with a manifest `key` · `connectNative` keeps the worker alive, reconnect on disconnect · 4-byte framing, 1 MB host→ext cap · log to a file, never stdout · Chrome 137+: load unpacked manually (`webExt.disabled: true`) · `commands` goes in the manifest, max 4 suggested keys · `osascript choose folder` returns a trailing `/` and gives error −128 on cancel |
| `refs/3.txt` | yt-dlp, ffmpeg audio chain, pedalboard, librosa, beat_this, demucs, PySceneDetect, frame-accurate cuts | Phase 1, 3, 4 | Needs `deno` + `yt-dlp[default]` · SABR formats are skipped · run from the Mac, not the VPS · loudnorm 2-pass → −14 LUFS · `silenceremove stop_periods=-1` also kills mid-song pauses (use the reverse trick) · pad audio before pedalboard reverb · librosa 1.0 needs Py 3.12+ · downbeats via `beat-this` (madmom is dead) · demucs 4.1.0 on PyPI · `-c copy` cuts snap to keyframes, so re-encode for accuracy |
| `refs/4.txt` | Real-ESRGAN, Topaz CLI, WebGPU live upscale, AE ExtendScript markers, CEP vs UXP | Phase 4, 5, 6 | **Superseded:** don't use the 2022 Real-ESRGAN macOS zip; build upscayl-ncnn from source for arm64 (no Rosetta, ever), fallback Python `realesrgan` on MPS · ProRes via `prores_videotoolbox`, fallback `prores_ks` · **Topaz CLI is being phased out** after the rename, so it's optional only · live upscale = preview only, blocked on DRM/tainted frames · AE marker times are comp time, so add `layer.startTime` · build the AE Inbox panel on CEP now |

## Key sources (full lists at the bottom of each txt)

**Liquid glass / motion**
- kube.io: Liquid Glass in the Browser: https://kube.io/blog/liquid-glass-css-svg/
- rizroze/liquid-glass (MIT): https://github.com/rizroze/liquid-glass
- rdev/liquid-glass-react (MIT): https://github.com/rdev/liquid-glass-react
- 21st.dev liquid glass components: https://21st.dev/community/components/s/liquid-glass
- 21st.dev Apple Tahoe liquid glass button: https://21st.dev/community/components/easemize/apple-tahoe-liquid-glass-button/default
- W3C issue on backdrop refraction: https://github.com/w3c/svgwg/issues/1142
- CSS-Tricks gooey effect: https://css-tricks.com/gooey-effect/
- Motion layout animations: https://motion.dev/docs/react-layout-animations

**Extension plumbing**
- Native messaging: https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging
- Service worker lifecycle: https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
- Side panel API: https://developer.chrome.com/docs/extensions/reference/api/sidePanel
- Commands API: https://developer.chrome.com/docs/extensions/reference/api/commands
- Manifest `key`: https://developer.chrome.com/docs/extensions/reference/manifest/key
- WXT entrypoints: https://wxt.dev/guide/essentials/entrypoints.html · content scripts: https://wxt.dev/guide/essentials/content-scripts.html · browser startup: https://wxt.dev/guide/essentials/config/browser-startup.html

**Media**
- yt-dlp: https://github.com/yt-dlp/yt-dlp · EJS/JS runtime: https://github.com/yt-dlp/yt-dlp/wiki/EJS · PO tokens: https://github.com/yt-dlp/yt-dlp/wiki/PO-Token-Guide · SABR: https://github.com/yt-dlp/yt-dlp/issues/12482
- ffmpeg filters doc: https://github.com/FFmpeg/FFmpeg/blob/master/doc/filters.texi
- pedalboard: https://github.com/spotify/pedalboard
- librosa beat_track: https://librosa.org/doc/latest/generated/librosa.beat.beat_track.html
- beat_this: https://github.com/CPJKU/beat_this
- demucs (maintained fork): https://github.com/adefossez/demucs · PyPI: https://pypi.org/project/demucs/
- PySceneDetect API: https://www.scenedetect.com/docs/latest/api.html

**Upscale + AE**
- upscayl-ncnn (the one we build, AGPL-3.0): https://github.com/upscayl/upscayl-ncnn · macOS build recipe: its `.github/workflows/release.yml` (`macos-arm` job)
- Real-ESRGAN ncnn Vulkan (original, 2022 macOS zip, not used): https://github.com/xinntao/Real-ESRGAN-ncnn-vulkan · releases: https://github.com/xinntao/Real-ESRGAN/releases
- Topaz CLI docs: https://docs.topazlabs.com/video-ai/advanced-functions-in-topaz-video-ai/command-line-interface
- Topaz CLI in v1.1: https://community.topazlabs.com/t/commande-line-in-v-1-1-0/99523
- Topaz macOS models workaround: https://community.topazlabs.com/t/ffmpeg-on-os-x-unable-to-write-to-models-directory-workaround/62427
- Anime4K-WebGPU: https://github.com/Anime4KWebBoost/Anime4K-WebGPU · AniWebScale: https://github.com/Daniel-Nikoulchine/AniWebScale
- AE scripting: MarkerValue https://ae-scripting.docsforadobe.dev/other/markervalue/ · Layer https://ae-scripting.docsforadobe.dev/layer/layer/
- Adobe UXP timeline (Sept 2026): https://blog.developer.adobe.com/en/publish/2026/09/investing-in-the-future-of-creative-cloud-extensibility-uxp-comes-to-our-flagship-applications

## Adding more refs
Drop new notes in as `refs/5.txt`, `6.txt`… Use the same format: a header, `[src: URL]` per section, **UNVERIFIED** tags, short original snippets only. Add a row to the table above.
