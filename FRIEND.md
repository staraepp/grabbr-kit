# Windows quick start

On Windows 10/11 **x64**, unzip the project to a permanent folder and double-click **install.cmd**. Allow the dependency installers to finish. The installer uses WinGet (App Installer), Python 3.12, Node.js LTS, FFmpeg and Deno. The first installation downloads Python packages and models and can take a while; allow several GB of free space.

Then open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and select `extension/.output/chrome-mv3` inside this folder. Keep the folder in place. After updates, run `install.cmd` again and reload GRABBR in Chrome.

The companion and private key stay in `%USERPROFILE%\.grabbr`. Each computer gets its own extension ID. Never share that directory or the built extension. To uninstall, run `uninstall.cmd`; `uninstall.cmd -All` also removes the local library, settings, models and key. Downloaded media stays in your chosen folders.

Windows supports downloads, audio tools, clips, library, folder selection, markers and CPU-based ML tools. Real-ESRGAN uses PyTorch on CPU (slow), or CUDA when a compatible CUDA-enabled PyTorch installation is available. Windows setup does not install the optional ncnn or Topaz engines. YouTube cookie access may be blocked by Chrome's encryption; cookies remain off by default.

Advanced setup: `install.cmd -NoModels` skips model downloads; `install.cmd -NoBuild` skips building the extension. Rerun without those flags for the complete setup.

---

# GRABBR: quick start

GRABBR is a Chrome side panel for the YouTube or TikTok video you're watching. It saves the video, the audio (MP3/WAV/M4A, with slowed + reverb), clips, stems and After Effects markers, and it can upscale. Everything runs on your own computer: there are no accounts, no servers and no tracking.

## You need

- A Mac with Apple Silicon (M1 or newer). Intel Macs aren't supported.
- Google Chrome.
- [Homebrew](https://brew.sh). If you don't have it, paste the command from brew.sh into Terminal first.
- About 2 GB of free space.
- 15–30 minutes for the first install. It downloads the tools and AI models once, and builds the upscaler.

## Install

1. **Put the `grabbr` folder somewhere permanent**, for example your home folder. Chrome runs the extension from this folder, so don't delete or move it afterwards.
2. Open **Terminal**. Type `cd ` (with a space), drag the `grabbr` folder onto the Terminal window, and press Return.
3. Run:
   ```sh
   zsh install.sh
   ```
   - If a window asks to install the **Command Line Tools**, click Install, wait for it to finish, then run `zsh install.sh` again.
   - When it finishes, it prints a folder path and an **extension ID**.
4. In Chrome, open `chrome://extensions`.
   1. Turn on **Developer mode** (top right).
   2. Click **Load unpacked** and pick the `grabbr/extension/.output/chrome-mv3` folder. That's the path the installer printed; in the file picker, press ⌘⇧. to see the hidden `.output` folder.
   3. Check that the ID on the GRABBR card matches the one the installer printed.
5. Pin GRABBR from the puzzle-piece menu. Open a YouTube or TikTok video, click the GRABBR icon, and the panel opens on the right.

Chrome may show a "developer mode extensions" notice now and then. That's normal for extensions you load yourself.

## Using it

- **Video / Audio / Clip / Tools** tabs at the top. Pick the settings, then press the big blue button.
- The first time, choose where files should be saved ("Save to").
- Shortcuts, which you can change at `chrome://extensions/shortcuts`:

  | Shortcut | Action |
  |---|---|
  | ⌥⇧Y | Grab again with the last settings |
  | ⌥⇧I | Mark In at the playhead (for clips) |
  | ⌥⇧O | Mark Out at the playhead |

- **Go easy on YouTube.** Grabbing lots of videos in a row can make YouTube ask "Sign in to confirm you're not a bot". If that happens, wait a few hours.
- YouTube cookies are off. If you ever turn them on in Settings, use a throwaway Google account in a separate Chrome profile.

## Updating

When you get a new zip:

1. Replace the contents of your `grabbr` folder with the new files. Keep the folder in the same place.
2. Run `zsh install.sh` again from that folder.
3. In `chrome://extensions`, click the reload arrow on GRABBR.

Your settings, history and extension ID are kept; they live in `~/.grabbr`, not in this folder. If you moved the folder anyway, click **Remove** on GRABBR and **Load unpacked** again from the new place.

## If something's wrong

- **The panel says "Companion off".** Run `zsh install.sh` again, then reload GRABBR in `chrome://extensions`. Make sure the ID there matches the one the installer printed.
- **The install stops with a red ✗.** The line tells you what's missing. Logs are in `~/.grabbr/logs`; send them over if you're stuck.
- **A download fails.** Retry once. If YouTube is asking for a bot check, wait. More help is in `docs/troubleshooting.md`.

## Uninstall

```sh
zsh uninstall.sh          # removes the companion (keeps your extension ID for a reinstall)
zsh uninstall.sh --all    # removes everything in ~/.grabbr too
```

Then click **Remove** on GRABBR in `chrome://extensions`. Files you downloaded are never touched.
