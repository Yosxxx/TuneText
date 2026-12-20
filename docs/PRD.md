# TuneText — Product Requirements Document (PRD)

**Product Name:** TuneText  
**Target Directory:** `C:\Users\Yos\Desktop\TuneText`  
**Platform:** Windows-first Native Desktop Application (Tauri v2 + React 19 + Tailwind CSS v4 + shadcn/ui + Dockview)  
**Format Standard:** LRCLIB `.lyricsfile.yaml` v1.0 (100% backwards-compatible, with clean optional extensions)

---

## 1. Product Vision & Locked-In Design Decisions

Auto-alignment models get song lyrics *mostly* right, but stumble on fast passages, ad-libs, vocal melisma, intra-line breaths, and overlapping vocals. **TuneText** is a native **DAW/NLE-grade desktop studio purpose-built for word-by-word and line-by-line lyric synchronization** and karaoke video production.

### Summary of Locked-In Product Decisions (`/grill-me` Alignment)
1. **First-Class Audio & Video Inputs:** Supports both audio (`.mp3`, `.flac`, `.wav`, `.m4a`, `.ogg`) and video (`.mp4`, `.mkv`, `.webm`, `.mov`, YouTube/media URLs), auto-extracting ID3/FLAC/MP4 metadata (title, artist, album) and embedded cover art on import.
2. **Audio-Only Stage & `.mp4` Generation:** Audio-only projects render embedded album art over a blurred/dark studio backdrop (or optional custom background image/video) in the Program Monitor with live karaoke text, and can export burned-in `.mp4` karaoke videos directly.
3. **Zero-Copy Media Linking by Default:** Projects live in a configurable workspace folder (default `Documents\TuneText Projects`). Importing local media defaults to **Link in-place** (instant, zero disk duplication, with missing-file relink dialog) with a toggle to **Copy into project** (URL downloads always save inside the project).
4. **Built-In LRCLIB.net Search:** New Project and Import Lyrics include direct **LRCLIB.net search & 1-click fetch** (pre-filled from ID3 tags or Title/Artist) alongside manual paste and `.yaml`/`.lrc`/`.txt` file import.
5. **Chained Words + Optional Intra-Line Breath Gaps:** Words stay chained by default (trimming word A's right edge moves word B's start for fast editing), while `Ctrl+Alt+Drag` (or right-click *Detach word end*) sets an optional `word.end_ms` breath gap inside a line without forcing a line split.
6. **Smart Tap & Hold-`T` Inline Stamping:** Quick-tap `T` during playback stamps the current word start to `heardMs` and advances selection; holding `T` (`>180 ms`) stamps `start_ms` on keydown and `end_ms` on keyup (`Shift+T` stamps line end).
7. **Dual Python Env Support + `faster-whisper` (`int8` CUDA):** Supports both a 1-click managed engine (`%LOCALAPPDATA%\TuneText\engine`) and **linking an existing `.venv`** (instant zero-redownload reuse of `torch 2.6.0+cu124`). Ships v1 with `htdemucs` + `stable-ts` backed by `faster-whisper` (`large-v3-turbo`, `int8` CUDA tuned for 6 GB GTX 1660 Ti) in a persistent warm worker.
8. **Dedicated Studio Dark UI (Linear / DaVinci Resolve Aesthetic):** Dark-only precision palette built on Tailwind CSS v4 + shadcn/ui with crisp 1px borders, frameless native Tauri titlebar, and high-contrast neon/pastel timeline tracks.
9. **6-Panel Dockview Layout + Integrated Tool Strip:** Freeform `dockview` drag-to-split tabs, panel maximize, and 1-click layout presets (`Sync`, `Timeline`, `Review`), with the **Tool Strip (`V`, `A`, `B`, `C`, `H`, Snap, Follow, Zoom)** integrated directly into the Timeline header instead of floating as a fragile loose panel.
10. **Overlapping Sub-Lanes, Ad-Lib Role, NVENC Karaoke & NLE Exports:**
    - Overlapping lines automatically stack onto a 2nd visual sub-lane on the timeline; marking a line as **Background / Ad-lib** suppresses overlap warnings and styles it as secondary in karaoke.
    - Customizable ASS Karaoke (`\k` instant vs `\kf` smooth sweep, font, size, colors, optional 2-line preview, top/center/bottom) rendered via **GPU NVENC (`h264_nvenc`)** with automatic `libx264` CPU fallback.
    - Full export suite: `.lyricsfile.yaml`, Standard `.lrc`, Enhanced Word `.lrc` (`<mm:ss.xx>`), Karaoke `.ass`, `.srt`, `.vtt`, `.txt`, and `.mp4`.

---

## 2. Core User Workflows

```mermaid
flowchart LR
    A["1. Drop Audio/Video or Paste URL"] --> B["2. Auto-Tag & Fetch Lyrics (LRCLIB / Paste)"]
    B --> C["3. Auto-Sync (Demucs + Warm faster-whisper)"]
    C --> D["4. Audit Flags (N / Shift+N) & Timeline Fix"]
    D --> E["5. Style Karaoke & Frame Sequence"]
    E --> F["6. Export (.yaml / .lrc / .srt / NVENC .mp4)"]
```

---

## 3. Detailed Functional Requirements

### FR-01 · Project Management, Tag Extraction & Legacy Migration
- **Smart Media Drop / Create:** Dropping an `.mp3`, `.flac`, `.m4a`, or `.mp4` reads embedded tags (title, artist, album, duration, cover art) automatically, pre-populates project metadata, and offers a 1-click **"Search LRCLIB"** button.
- **Link vs. Copy Storage:**
  - `media_mode: "linked" | "copied"`. Linked projects store the external absolute path (`media_source_path`) + file size/mtime fingerprint; if moved, TuneText prompts **"Locate Media…"** on open.
  - Extracted artifacts (`work/source.wav`, `work/separated/vocals.wav`, `.peaks.bin`) always cache inside the project's `work/` folder.
- **Legacy `LyricSyncer` Importer:** Scans any `LyricSyncer/projects/` directory and imports projects (preserving `project.json`, `video.mp4`, `lyrics.lyricsfile.yaml`, `work/separated`, and `save-history.jsonl`) losslessly.

### FR-02 · Lyrics Data Model, Extensions & LRCLIB Fetch
- **Canonical Document Schema (`.lyricsfile.yaml` v1.0):**
  ```yaml
  version: "1.0"
  metadata:
    title: "Song Title"
    artist: "Artist Name"
    album: "Album"
    duration_ms: 214500
    instrumental: false
    language: "en"
  lines:
    - text: "Hello world"
      start_ms: 12400
      end_ms: 15800
      role: "bg"                 # Optional: omitted for lead lines; "bg" = Background / Ad-lib
      words:
        - { text: "Hello ", start_ms: 12400, end_ms: 13100 }  # Optional end_ms only when detached breath gap exists
        - { text: "world", start_ms: 14200 }
  ```
- **Strict LRCLIB Export Toggle:** File → Export → `.lyricsfile.yaml (Strict LRCLIB v1.0)` strips optional `role` and per-word `end_ms` fields if strict schema compliance is desired, while project saves preserve them.
- **LRCLIB.net Client:** Queries `https://lrclib.net/api/search` (with proper `TuneText v0.1` `User-Agent` header), showing matching tracks with duration delta badges and letting the user import either **Synced LRC** or **Plain Lyrics** in one click.

### FR-03 · AI Auto-Sync & Warm Line-Range Re-Sync
- **Pipeline:**
  1. Extract `work/source.wav` (`44.1 kHz` stereo, mtime-cached).
  2. Separate vocals via `htdemucs` (`--two-stems=vocals`, mtime-cached) → **immediately flush separator from VRAM**.
  3. Force-align known lyric lines via `stable-ts` + `faster-whisper` (`large-v3-turbo` default, `medium`/`small` selectable; `compute_type="int8"` on 6 GB Turing GPUs, `original_split=True`).
  4. Write `.prealign.bak` / `.prerange.bak` backup and update document.
- **Warm Line-Range Re-Sync (`Shift+Click` lines `A..B`):**
  - Cuts `vocals.wav` to `[min(prev.end_ms, first.start_ms) - pad_ms, max(next.start_ms, last.end_ms) + pad_ms]` (default `pad_ms = 2000`, clamped at song intro/outro edges so instrumental gaps never pull repeated choruses).
  - Reuses the already-warm `faster-whisper` model in VRAM for **~1–2s turnaround** without touching lines outside `A..B`.
- **VRAM Lifecycle:** Status badge in Titlebar & Project/AI Panel shows `AI Idle` / `Loading…` / `GPU Warm (1.8 GB) • [Free VRAM]`, with automatic unload after 5 minutes of inactivity.

### FR-04 · 120fps Multi-Track Canvas Timeline & Overlapping Sub-Lanes
- **Tracks (vertically resizable, double-click divider to reset):**
  1. **Time Ruler** (adaptive `10 ms` to `60 s` ticks + scrub playhead).
  2. **Original Mix Waveform** (`1000 peaks/s`, `x^0.6` normalized).
  3. **Isolated Vocals Waveform** (dedicated stem track for spotting exact consonant attacks).
  4. **Lines Track (with Auto Sub-Laning):** Automatically assigns overlapping lines (or `role: "bg"` ad-libs) to `Lane A` / `Lane B` vertically inside the Lines track so overlapping clips never occlude each other or block trim handles.
  5. **Words Track:** Chained word clips (`word.end = word.end_ms ?? next_placed.start_ms ?? line.end_ms`) with visual hatch indicator on any explicit intra-line breath gap.
  6. **Parked Row:** Collapsible scratchpad lane for temporarily parked words (`_parked: true`).
- **Integrated Timeline Header Tool Strip:**
  - Tools: `V` Select · `A` Track Forward · `B` Ripple Trim · `C` Razor Split · `H` Hand Pan
  - Controls: `S` Snap toggle · Follow Playhead toggle · Audio Stem Pill (`Mix` | `Vocals` | `50/50`) · Zoom slider & `Fit` button.
- **Drag & Modifier Mechanics (Whole-ms precision):**
  - Default word right-edge drag trims **chained** (moves `word[j]` end and `word[j+1]` start together).
  - `Ctrl+Alt+Drag` on word right-edge (or right-click → *Create Breath Gap* / *Glue to Next Word*) detaches/attaches `word.end_ms` in `[word.start_ms + 20 ms, next_placed.start_ms]`.
  - `Alt+Drag` temporarily bypasses snapping; `Ctrl+Drag` activates **0.1× Fine Mode**; `Shift+Drag` on a line ripples all subsequent lines.

### FR-05 · Parked Words, Word Bank & LCS Smart Text Re-Edit
- **Park / Unpark:** Drag word down to **Parked** row to pull it out of neighbor timing; drag back up or double-click to place at playhead (clamped between placed neighbors). On save, remaining parked words interpolate cleanly between neighbors.
- **Word Bank Panel:** Search/filter chips (*All*, *Parked*, *Flagged*), drag onto timeline, double-click to place at playhead, reorder words within a line (keeping time slots), or move words across lines.
- **LCS Smart Text Re-Edit:** Inspector text edits run case/punctuation-insensitive Longest Common Subsequence diffing—preserving untouched word times, keeping in-place typo fix times, interpolating newly inserted words, and extending neighbors across deleted words.

### FR-06 · Dual-Stem Audio Engine, Inline `T` Stamping & Latency Wizard
- **Stem Monitoring (`Mix` / `Vocals` / `50-50 Blend`):** Switches both live transport playback and Web Audio 70 ms scrub grains / `P` single-word audition between original soundtrack and isolated vocals.
- **Tap & Hold `T` Stamping:**
  - Tap `T` (`<180 ms` press): stamps selected word `start_ms = heardMs` and selects next word.
  - Hold `T` (`>=180 ms` press): stamps `start_ms = heardMs` on keydown, previews active span while held, stamps `end_ms` (or next word's `start_ms`) on keyup, and advances.
  - `Shift+T`: stamps selected line's `end_ms = heardMs`.
- **Audio Delay Calibration:** Interactive tap-to-metronome calibration dialog (`0..1000 ms`) feeding `heardMs = max(playFromMs, clockMs - latencyMs)` during active playback.

### FR-07 · Heuristic Issue Detection & 1-Click Quick Fixes
- Flags `<60 ms` words, out-of-order words, `>2.5 s` long words (unless explicitly detached via `word.end_ms`), `<300 ms` lines, `>3.5 s` held last words, crammed lines (`avg < 100 ms`), parked words, and `>20 ms` line overlaps (**suppressed when either overlapping line is marked `Background / Ad-lib`**).
- `N` / `Shift+N` cycles issues with a 300 ms seek pre-roll; Inspector offers 1-click fixes (*Trim overlap*, *Cap held word*, *Insert breath gap*, *Mark as Ad-lib*, *Spread words*).

### FR-08 · Program Monitor, Karaoke Styling & GPU Video Export
- **Backdrop & Sequence Framing:** `Match`, `16:9`, `9:16`, `1:1`, `4:5`, or Custom (`contain` letterbox or `cover` crop). Audio-only projects composite album art (centered card + blurred ambient background, or custom image/video) identically in preview and `.mp4` render.
- **Customizable ASS Karaoke Styles:**
  - Sweep mode: **Instant Word (`\k`)** or **Smooth Fill (`\kf`)**.
  - Typography & Colors: Font family picker, font size scale, active sung color, unsung color, outline thickness/color, shadow/box, position (`Bottom`, `Center`, `Top`), optional **2-line upcoming preview**, and automatic smaller italic/secondary styling for `role: "bg"` ad-lib lines.
- **Hardware-Accelerated Encoding:** Auto-detects `h264_nvenc` (NVIDIA NVENC on GTX 1660 Ti+) for 4–6× faster `.mp4` rendering, with automatic fallback to `libx264` (`-preset veryfast -crf 20`).

### FR-09 · Autosave, Restorable Save History & Export Suite
- **Autosave & Restorable History:** Modes `After each change`, `Every 1..30 min` (default `5 min`), or `Off`, plus auto-save on blur/switch/window-close (`tauri://close-requested`). Deduplicated YAML snapshots in `history/<hash>.yaml` allow 1-click **Restore** from `File → Save History`.
- **v1 Export Matrix:**
  1. `.lyricsfile.yaml` (Extended or Strict LRCLIB v1.0)
  2. `.lrc` (Standard line-level with `>=2000 ms` empty-line silence clears)
  3. `.elrc` / `.lrc` (Enhanced word-level `[mm:ss.xx] <mm:ss.xx>word ...`)
  4. `.ass` (Styled karaoke subtitles matching Monitor settings)
  5. `.srt` & `.vtt` (Standard NLE / YouTube subtitles for Premiere, Resolve, CapCut)
  6. `.txt` (Plain lyrics)
  7. `.mp4` (Burned-in karaoke video from source video or audio + album-art stage)

---

## 4. Non-Functional Targets

- **Cold Launch:** `< 600 ms` to interactive Home screen.
- **Timeline Rendering:** Locked `60–120 fps` (`< 2 ms` canvas frame time) on `1,000+` word projects.
- **Peak AI VRAM:** `<= 3.0 GB` on 6 GB GTX 1660 Ti (`htdemucs` unloaded prior to `faster-whisper` `int8` load; `~1.8 GB` warm state).
- **Warm Line-Range Re-Sync:** `< 2.5 s` for 1–5 lines.

