# TuneText — Technical Architecture Specification

**Companion Documents:** [PRD.md](./PRD.md) · [PLAN.md](./PLAN.md)

---

## 1. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Frontend["1. Tauri WebView2 Frontend (React 19 + TypeScript + Tailwind v4 + shadcn/ui)"]
        Shell["Frameless Titlebar • Menubar • Command Palette (Ctrl+K) • StatusBar"]
        Dock["6-Panel Dockview Workspace (Program, Timeline+Tools, Lyrics, WordBank, Inspector, Project/AI)"]
        Stores["Zustand Stores (Editor+Undo, PlaybackClock, Project, Jobs)"]
        Canvas["Viewport-Culled 120fps Canvas Timeline (Auto Sub-Lanes, Breath Gaps, Dual Waveforms)"]
        Audio["Dual-Stem Web Audio Engine (Mix / Vocals / 50-50 Blend, 70ms Scrub, P Audition)"]
    end

    subgraph RustCore["2. Native Rust Core (src-tauri)"]
        IPC["Typed Tauri Commands & Event Bus"]
        Store["Workspace Store (Link-in-Place or Copy Media + history/<hash>.yaml Snapshots)"]
        Tags["Audio/Video Tag & Cover-Art Extractor (lofty + ffprobe)"]
        Lrclib["LRCLIB.net Search Client (reqwest)"]
        Codecs["Format Codecs: YAML (v1.0 + strict), LRC, ELRC, ASS (\\k / \\kf), SRT, VTT, TXT"]
        Wave["Streaming Waveform Generator (ffmpeg s16le -> 1000Hz .peaks.bin)"]
        Http["Loopback HTTP 206 Range Server (video, audio, vocals, cover art, binary peaks)"]
        Render["FFmpeg Render Pipeline (h264_nvenc / libx264, Video or Album-Art Blur Stage)"]
        Sup["Warm AI Worker Supervisor (Dual Venv: Linked .venv or Managed %LOCALAPPDATA%/TuneText/engine)"]
    end

    subgraph PySidecar["3. Python 3.12 AI Inference Worker (worker/)"]
        RPC["JSON-Lines Stdio RPC Server"]
        Demucs["Vocal Separator: htdemucs (Sequential VRAM Flush)"]
        Align["Forced Aligner: stable-ts + faster-whisper (large-v3-turbo, int8 CUDA / CPU)"]
    end

    Shell & Dock <--> Stores
    Stores -.->|"Transient rAF read"| Canvas
    Stores <--> Audio
    Frontend <-->|"invoke() / listen()"| IPC
    Frontend <-->|"HTTP 206 Range"| Http
    IPC --> Store & Tags & Lrclib & Codecs & Wave & Render & Sup
    Sup <-->|"stdin/stdout JSONL"| RPC
    RPC --> Demucs --> Align
```

---

## 2. Rust Core Modules (`src-tauri`)

### 2.1 Key Rust Crates
- `tauri` v2 + `tauri-plugin-dialog`, `tauri-plugin-fs`, `tauri-plugin-opener`, `tauri-plugin-window-state`
- `tokio` (async runtime, subprocess streaming, idle VRAM timers)
- `axum` (loopback `127.0.0.1:<ephemeral_port>` HTTP Range server for `<video>`, `<audio>`, cover art, and `.peaks.bin`)
- `reqwest` (rustls-tls client for `lrclib.net/api/search` and optional portable tool bootstrap)
- `lofty` (instant native ID3v2 / Vorbis / FLAC / MP4 tag + embedded cover-art extraction in pure Rust)
- `serde`, `serde_json`, `serde_yaml` (project manifests, IPC types, `.lyricsfile.yaml` codecs)
- `sha2` (SHA-256 content addressing for deduplicated `history/<hash>.yaml` snapshots)

### 2.2 Storage, Media Linking & Project Schema
- **Global Config (`%LOCALAPPDATA%\TuneText\settings.json`):**
  ```json
  {
    "workspace_dir": "C:\\Users\\Yos\\Documents\\TuneText Projects",
    "default_media_mode": "linked",
    "python_env_mode": "linked",
    "linked_python_path": "C:\\Users\\Yos\\Desktop\\LyricSyncer\\.venv\\Scripts\\python.exe",
    "latency_ms": 0,
    "autosave_mode": 5,
    "prefer_nvenc": true,
    "vram_idle_unload_sec": 300
  }
  ```
- **Per-Project `project.json`:**
  - `media`: `{ kind: "video" | "audio", mode: "linked" | "copied", path: "...", file_size: 48210400, duration_ms: 214500, width: 1920, height: 1080, fps: 23.976, cover_art: "work/cover.jpg" | null, custom_bg: null }`
  - `meta`: `{ title, artist, album, language }`
  - `sequence`: `{ preset: "match" | "16:9" | "9:16" | "1:1" | "4:5" | "custom", width, height, fit: "contain" | "cover", audio_bg_style: "blurred-art" | "dark-card" | "solid" }`
  - `karaoke_style`: `{ sweep: "k" | "kf", font_family: "Inter", font_scale: 1.0, active_color: "#FACC15", base_color: "#FFFFFF", outline_color: "#000000", outline_px: 3, shadow_px: 1, position: "bottom" | "center" | "top", margin_v_pct: 7, show_next_line: false }`

### 2.3 Format Codecs (`core/lyricsfile.rs`, `core/ass.rs`, `core/subtitles.rs`)
1. **YAML (`.lyricsfile.yaml`):**
   - Full round-trip support for canonical v1.0 (`text`, `start_ms`, `end_ms`, `words[].{text, start_ms}`) plus optional `line.role` (`"bg"`) and `word.end_ms` (explicit intra-line breath pause).
   - `dump_yaml(doc, strict_lrclib: bool)`: when `strict_lrclib == true`, omits `role` and `word.end_ms`.
2. **Standard & Enhanced LRC (`.lrc`, `.elrc`):**
   - Standard `.lrc`: emits `[mm:ss.xx] Line text` plus empty `[mm:ss.xx]` clear timestamps on `>= 2000 ms` gaps and song outro.
   - Enhanced `.elrc`: emits `[mm:ss.xx] <mm:ss.xx>Word1 <mm:ss.xx>Word2` (inserting `<mm:ss.xx>` silence token when `word.end_ms < next_word.start_ms`).
3. **Styled Karaoke ASS (`core/ass.rs`):**
   - Defines two styles in `[V4+ Styles]`: `Lead` (user font/size/colors) and `Bg` (`82%` font size, subtle italic/dimmer alpha for `role: "bg"` ad-libs, positioned slightly offset so overlapping ad-libs never collide with lead lines).
   - Emits `{\k<cs>}` (instant highlight) or `{\kf<cs>}` (smooth left-to-right fill). When a word has an explicit `end_ms < next_word.start_ms`, emits `{\k<word_cs>}word{\k<gap_cs>} ` so the sweep pauses cleanly across the breath!
4. **NLE Subtitles (`.srt`, `.vtt`):**
   - Standard `HH:MM:SS,mmm --> HH:MM:SS,mmm` (`.srt`) and `WEBVTT` `HH:MM:SS.mmm` (`.vtt`) cues per line.

### 2.4 Hardware-Accelerated FFmpeg Composer (`core/ffmpeg.rs`)
- **NVENC Capability Probe:** Once per session, tests `ffmpeg -f lavfi -i color=black:s=64x64:d=0.1 -c:v h264_nvenc -f null -`. On GTX 1660 Ti, selects `h264_nvenc -preset p4 -cq 20`; otherwise falls back automatically to `libx264 -preset veryfast -crf 20`.
- **Audio-Only Stage Composition:** When `media.kind == "audio"`, constructs a single-pass `ffmpeg` filtergraph taking `-loop 1 -i cover.jpg` (scaled + box-blurred backdrop overlaid with sharp centered album art card + dark vignette) + `-i audio.flac`, piped through `ass=karaoke.ass` (`cwd = exports/` to avoid Windows `C:\` libass colon-escaping issues), producing a crisp 30fps `.mp4` at huge speed via NVENC!

---

## 3. Warm Python AI Sidecar (`worker/`)

### 3.1 Dual Environment Resolution (`worker/bootstrap.rs`)
1. **Linked `.venv` Mode:** Uses a user-linked Python interpreter (e.g., `C:\Users\Yos\Desktop\LyricSyncer\.venv\Scripts\python.exe` with `torch 2.6.0+cu124` already installed) and installs only missing lightweight packages (`faster-whisper`).
2. **Managed Engine Mode:** Uses `uv` (or `python -m venv`) to create `%LOCALAPPDATA%\TuneText\engine`, installing CUDA 12.4 PyTorch (when `nvidia-smi` is detected) or CPU packages, `demucs`, `stable-ts`, `faster-whisper`, and `yt-dlp`.

### 3.2 6 GB GPU Memory Discipline (`worker/main.py`)
```mermaid
sequenceDiagram
    participant Rust as Rust Supervisor
    participant Py as Python Worker (VRAM)
    Rust->>Py: {"cmd": "separate", "wav_path": "source.wav"}
    Note over Py: Load htdemucs (~1.4 GB VRAM)<br/>Write vocals.wav<br/>del model + torch.cuda.empty_cache() (0 GB)
    Py-->>Rust: {"type": "result", "vocals_path": "vocals.wav"}
    Rust->>Py: {"cmd": "align", "audio_path": "vocals.wav", "lines": [...]}
    Note over Py: Load faster-whisper large-v3-turbo (int8, ~1.8 GB VRAM)<br/>Keep warm in memory!
    Py-->>Rust: {"type": "result", "lines": [...]}
    Rust->>Py: {"cmd": "align", "audio_path": "range_12_15.wav"} (Re-sync)
    Note over Py: Already warm! Aligns in ~1.2s
    Py-->>Rust: {"type": "result", "lines": [...]}
    Note over Rust,Py: After 5 min idle (or user clicks Free VRAM):
    Rust->>Py: {"cmd": "unload"}
    Note over Py: Release CTranslate2 + empty_cache() (0 GB)
```
- **Model Fallback Safety:** `aligner.py` loads `stable_whisper.load_faster_whisper(model, device=device, compute_type="int8" if is_turing_or_6gb else "float16")`, and if `faster_whisper` / cuDNN DLLs are ever unavailable on a custom linked venv, transparently falls back to `stable_whisper.load_model(model, device=device)` so alignment never breaks.

---

## 4. Frontend Studio Architecture (`src/`)

### 4.1 Dedicated Studio Dark Design System (`Tailwind v4 + shadcn/ui`)
- **Color Hierarchy (Linear / DaVinci Resolve Dark):**
  - App Shell / Gutter: `oklch(0.145 0.005 275)` (`#0B0B0E`)
  - Panel Surface (`--card`): `oklch(0.195 0.006 275)` (`#151519`)
  - Recessed Wells / Waveform Troughs: `oklch(0.160 0.005 275)` (`#0F0F13`)
  - Crisp 1px Borders (`--border`): `oklch(0.275 0.008 275)` (`#26262C`)
  - Track Accents: Lead Line (`#2563EB`), Ad-Lib / Bg Line (`#6366F1` dashed/muted), Word Clip (`#10B981`), Parked Chip (`#A855F7`), Original Waveform (`#38BDF8`), Vocals Waveform (`#34D399`), Warn (`#F59E0B`), Error (`#F43F5E`), Playhead (`#60A5FA`).

### 4.2 6-Panel Dockview Layout (`DockWorkspace.tsx`)
1. **`ProgramPanel`:** Framed `<video>` (or Album-Art Stage canvas/view for audio-only tracks) + live `\k`/`\kf` karaoke overlay (lead + `bg` ad-lib layers) + transport controls + `Mix | Vocals | 50/50` stem switcher.
2. **`TimelinePanel`:** Integrated top **Tool Strip** (`V`, `A`, `B`, `C`, `H`, Snap `S`, Follow, Zoom) + pinned resizable Left Track Headers + **Viewport-Culled 120fps `<canvas>`**.
3. **`LyricsPanel`:** Virtualized line list (`@tanstack/react-virtual` or lightweight windowing), active playhead auto-scroll, `Shift+Click` range badge with inline **"Re-sync N Lines"** button, `bg` tag pill, and issue jump counter (`N` / `Shift+N`).
4. **`WordBankPanel`:** Searchable word chips (*All*, *Parked*, *Issues*, *Breath Gaps*), drag-to-timeline, double-click-to-place, and drag-to-reorder.
5. **`InspectorPanel`:** Selected Line / Word properties (scrubbable `start_ms`, `end_ms`, `duration_ms`), `Lead / Background Ad-lib` toggle, `Glue / Detach Breath Gap` button, LCS Smart Text Editor, and 1-click **Issue Quick Fixes**.
6. **`ProjectSyncPanel`:** Two clean tabs (`AI Sync` & `Project / Karaoke Style`) — model & device controls, warm VRAM status + `[Free VRAM]`, live sync progress/log, media link/copy info, LRCLIB fetch trigger, sequence framing, and live karaoke typography/color customizer.

### 4.3 Sub-Laned Canvas Timeline Renderer (`src/engine/timeline/`)
- **Greedy Interval Sub-Laning:** Whenever `doc.lines` mutates, a `<0.1 ms` pass assigns each line `subLane: 0 | 1`:
  - `role === "bg"` lines or any line where `line.start_ms < prevLane0EndMs - 20` is placed on `subLane = 1`, splitting the Lines track height into two crisp half-rows locally where overlaps exist (or globally when any overlap/ad-lib exists).
- **Breath-Gap Rendering:** Words with an explicit `end_ms < nextPlaced.start_ms` draw their solid word block `[start_ms, end_ms]` followed by a subtle diagonal-hatched breath connector `[end_ms, nextPlaced.start_ms]` with two distinct right-edge handles (solid edge trims `word.end_ms`; next word's left edge trims `next.start_ms`).

