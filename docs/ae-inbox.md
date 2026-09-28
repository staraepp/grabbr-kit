# AE Inbox

GRABBR copies every marker script it writes into **`~/GRABBR/AE-Inbox/`** and records it in **`inbox.json`**. The folder is meant for a future After Effects panel (CEP now, UXP later; see `refs/4.txt` §5) that watches it and offers "Import".

The source of truth is `companion/markers/inbox.py`.

## Folder

```
~/GRABBR/AE-Inbox/
  inbox.json
  <name>.markers.jsx      ExtendScript: adds the markers to the selected layer
  <name>.markers.json     the same data as JSON
  <name> (2).markers.jsx  name clashes get " (n)" before the double extension
```

- **Media stays where you saved it.** Entries point at it with absolute paths in `media`.
- **Write order:** files are copied first, then `inbox.json` is replaced atomically (temp file + rename). So when a watcher sees an entry, its files are complete.
- `$GRABBR_AE_INBOX` overrides the location, which the tests use.

## `inbox.json`

```jsonc
{
  "version": 1,
  "updatedAt": "2026-09-27T23:51:12-0300",
  "items": [                              // newest first, at most 200
    {
      "id": "3f2a9c1b7e44",               // random, stable per entry
      "createdAt": "2026-09-27T23:51:12-0300",
      "kind": "edit_pack",                // "markers" | "edit_pack"
      "title": "Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)",
      "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "range": { "start": 43.0, "end": 58.0 },   // null = whole video
      "bpm": 113.6,                       // whole-song BPM, or null
      "key": "G# major",                  // sharps; null if unknown
      "jsx": "<name>.markers.jsx",        // file name inside the inbox folder
      "json": "<name>.markers.json",
      "media": [                          // absolute paths; empty for a markers-only export
        "/Users/…/<title> — Edit Pack/<name>.mp4",
        "/Users/…/<title> — Edit Pack/<name>.wav"
      ]
    }
  ]
}
```

## `<name>.markers.json`

```jsonc
{
  "generator": "GRABBR",
  "version": 1,
  "bpm": 113.6,
  "key": "G# major",
  "beats": [0.5, 1.02, …],          // seconds from the start of the footage file
  "downbeats": [1.02, 3.12, …],
  "downbeatsEstimated": false,      // true = beat_this missing, every 4th beat guessed
  "cuts": [1.04, 1.96, …],          // scene cuts (PySceneDetect AdaptiveDetector)
  "density": "every",               // "every" | "every2" | "downbeats" (what the .jsx uses)
  "source": { "url", "platform", "id", "title", "uploader", "range", "footage" },
  "createdAt": "…"
}
```

**Times are footage time.** For a clip, 0 is the clip's first frame. For the whole video, 0 is the start of the video.

## The `.jsx`

Run it with File → Scripts → Run Script File… while the footage layer is selected.

- Markers go on the **selected layer**. The script converts footage time to comp time with `layer.startTime + t × layer.stretch/100`, and skips markers outside the layer's in/out points.
- **Labels:**
  - downbeats: `BAR n`, label 11 (orange)
  - other beats: `bar.beat`, e.g. `3.2`, label 8 (blue)
  - scene cuts: `CUT n`, label 1 (red)
  - label numbers are slots in your AE Label preferences
- **Idempotent:** every marker it adds carries the parameter `grabbr=1`. Running the script again first removes those, then adds the new set. Your own markers are never touched.
- The whole run is one undo group.
- It shows an alert if no comp is open or no layer is selected.
- It's ES3 and ASCII only, and it's tested against a mock AE object model in `companion/tests/test_markers.py`.

## Ideas for the panel

- **Watching:** watch `inbox.json` with `fs.watch`, or poll it every ~2 s. Import `media[]` with `app.project.importFile`. Then select the new layer and `$.evalFile(jsx)`.
- **Tracking:** keep your own "imported" set by `id`. GRABBR never edits existing entries.
