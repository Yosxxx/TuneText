# TuneText — Master Execution Plan (Tauri v2 Total Rebuild)

**Aligned Specs:** [PRD.md](./PRD.md) · [ARCHITECTURE.md](./ARCHITECTURE.md)  
**Target Directory:** `C:\Users\Yos\Desktop\TuneText`  
**Default Projects Workspace:** `C:\Users\Yos\Documents\TuneText Projects` (configurable in Settings)

---

## 1. Locked-In Design Checklist (`/grill-me` Complete)

- [x] **Audio + Video First-Class:** `.mp3`, `.flac`, `.wav`, `.m4a`, `.ogg` + `.mp4`, `.mkv`, `.webm`, `.mov`, YouTube/URLs, with instant ID3/FLAC/MP4 tag & embedded cover-art extraction (`lofty`).
- [x] **Audio-Only Stage & Video Export:** Album-art + blurred/dark backdrop (plus optional custom background) in Program Monitor and direct `.mp4` karaoke export.
- [x] **Zero-Copy Media Linking:** Configurable workspace folder (`Documents\TuneText Projects`), defaulting to **Link local media in-place** (with **Copy into project** toggle & missing-file relink flow) + legacy `LyricSyncer\projects` importer (tested against `Naykilla---MMG-My-Mine-Gueh`).
- [x] **Built-In LRCLIB.net Search:** Pre-filled from ID3 tags or Title/Artist to pull plain or synced lyrics in one click.
- [x] **Chained Words + Optional Breath Gaps:** Chained word edges by default + `Ctrl+Alt+Drag` / context action for explicit intra-line `word.end_ms` breath gaps.
- [x] **Tap & Hold `T` Stamping:** Tap `T` to stamp start & advance; hold `T` to set start on press & end on release (`Shift+T` for line end).
- [x] **Dual Python Env + Warm `faster-whisper` (`int8`):** Supports 1-click `%LOCALAPPDATA%\TuneText\engine` install AND linking existing `.venv` (reusing `LyricSyncer\.venv`'s `torch 2.6.0+cu124` + adding `faster-whisper` `int8` for GTX 1660 Ti 6 GB, with sequential Demucs→Whisper VRAM flush).
- [x] **Studio Dark Only (Linear / Resolve Aesthetic):** Tailwind CSS v4 + shadcn/ui + frameless native Tauri titlebar.
- [x] **6-Panel Dockview + Integrated Tool Strip:** Freeform `dockview-react` splits/tabs/maximize + 3 presets (`Sync`, `Timeline`, `Review`), with `ToolStrip` integrated cleanly into the Timeline header.
- [x] **Auto-Sub-Laned Overlaps, Ad-Libs, NVENC Karaoke & Full Exports:** Overlapping line sub-lanes + `Background / Ad-lib` role, customizable ASS (`\k` vs `\kf`, fonts, colors, 2-line preview, position), GPU `h264_nvenc` (with `libx264` fallback), and `.lyricsfile.yaml` (extended & strict), `.lrc`, `.elrc`, `.ass`, `.srt`, `.vtt`, `.txt`, `.mp4`.

---

## 2. Repository Manifest (`C:\Users\Yos\Desktop\TuneText`)

```text
C:\Users\Yos\Desktop\TuneText\
├── package.json
├── tsconfig.json
├── vite.config.ts
├── components.json
├── index.html
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── styles/
│   │   ├── theme.css                # Tailwind v4 + shadcn Studio Dark tokens (Linear/Resolve palette)
│   │   └── dockview.css             # Dockview theme bridge
│   ├── types/
│   │   ├── lyrics.ts                # LyricsDoc, Line (with role?: 'bg'), Word (with end_ms?), KaraokeStyle
│   │   ├── project.ts               # Project (linked/copied audio or video, sequence, cover art)
│   │   └── jobs.ts                  # JobProgress, EngineStatus, LrclibTrack
│   ├── store/
│   │   ├── editorStore.ts           # Document, selection, sub-lane cache, 300-step transaction undo/redo
│   │   ├── playbackStore.ts         # Clock, heardMs() latency math, stem mix (Mix/Vocals/50-50), loop
│   │   ├── projectStore.ts          # Project lifecycle, autosave scheduler, restorable save history
│   │   └── jobsStore.ts             # Tauri job://* & engine://* state
│   ├── lib/
│   │   ├── tauri.ts                 # Typed invoke() & listen() wrappers
│   │   ├── editOps.ts               # Chained & breath-gap word edits, park/place, tap/hold-T stamp, nudge
│   │   ├── textDiff.ts              # LCS smart line re-edit timing preservation
│   │   ├── issues.ts                # Heuristic issue scanner (ad-lib overlap-aware) + 1-click quick fixes
│   │   ├── shortcuts.ts             # Capture-phase undo/redo + global studio hotkey & hold-T router
│   │   └── format.ts                # Timecode formatting & parsing
│   ├── engine/
│   │   ├── timeline/
│   │   │   ├── TimelineCanvas.tsx   # High-DPI Canvas mount, ResizeObserver, wheel/pointer handlers
│   │   │   ├── renderer.ts          # 120fps culled draw: ruler, dual waveforms, auto sub-lanes, breath gaps
│   │   │   ├── hitTest.ts           # Spatial hit-testing for clips, handles, breath gaps, parked chips
│   │   │   └── dragController.ts    # Snap, fine-Ctrl, Alt-bypass, Ctrl+Alt breath-gap detach, park/unpark
│   │   └── audio/
│   │       └── soundEngine.ts       # Dual-stem Web Audio (Mix / Vocals / 50-50), 70ms scrub, P audition
│   └── components/
│       ├── ui/                      # shadcn/ui primitives
│       ├── shell/
│       │   ├── Titlebar.tsx         # Frameless titlebar, Menubar, Save pill, Presets, GPU VRAM pill, window controls
│       │   ├── StatusBar.tsx        # Active tool, zoom, snap, audio delay badge, autosave countdown
│       │   ├── CommandPalette.tsx   # Ctrl+K command, line, issue & preset launcher
│       │   └── StudioContextMenu.tsx# Context menus (line, word, breath-gap, timeline, monitor)
│       ├── home/
│       │   └── HomeScreen.tsx       # Recent projects, drop audio/video to create, Legacy LyricSyncer import
│       ├── workspace/
│       │   ├── DockWorkspace.tsx    # 6-panel Dockview workspace + layout presets
│       │   ├── ToolStrip.tsx        # Integrated inside TimelinePanel header
│       │   └── panels/
│       │       ├── ProgramPanel.tsx # Video or Album-Art Blur Stage + Live \k/\kf Karaoke overlay + Stem switch
│       │       ├── TimelinePanel.tsx# ToolStrip + Track headers + TimelineCanvas
│       │       ├── LyricsPanel.tsx  # Virtualized lines, Shift-range Re-sync bar, ad-lib badge, issue jump
│       │       ├── WordBankPanel.tsx# Search/filter chips, drag-to-place, reorder
│       │       ├── InspectorPanel.tsx# Scrubbable ms inputs, Lead/Ad-lib toggle, Breath-gap controls, Quick Fixes
│       │       └── ProjectSyncPanel.tsx # AI Sync tab + Project / Sequence / Karaoke Style customizer tab
│       └── dialogs/
│           ├── NewProjectDialog.tsx # Drop media -> auto ID3 tags -> 1-click LRCLIB search / paste / file
│           ├── LrclibSearchDialog.tsx
│           ├── LyricsImportDialog.tsx
│           ├── ResyncDialog.tsx
│           ├── ExportVideoDialog.tsx# Resolution, NVENC/CPU badge, Karaoke style preview, progress & cancel
│           ├── SaveHistoryDialog.tsx# Deduplicated snapshots + 1-click Restore
│           ├── AudioDelayDialog.tsx # Tap-to-beat calibration wizard
│           ├── RelinkMediaDialog.tsx# Missing linked file locator
│           ├── EngineSetupDialog.tsx# Link existing .venv OR 1-click managed install + VRAM manager
│           └── ShortcutsDialog.tsx
├── src-tauri/
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── capabilities/default.json
│   └── src/
│       ├── main.rs
│       ├── lib.rs
│       ├── state.rs
│       ├── commands/                # projects.rs, media.rs, lrclib.rs, sync.rs, exports.rs, setup.rs
│       ├── core/
│       │   ├── projects.rs          # Workspace store, linked/copied media, history/<hash>.yaml snapshots, legacy import
│       │   ├── tags.rs              # lofty ID3/FLAC/MP4 metadata & cover.jpg extractor
│       │   ├── lrclib.rs            # reqwest LRCLIB.net search client
│       │   ├── lyricsfile.rs        # YAML (extended + strict v1.0), LRC, ELRC, TXT codecs
│       │   ├── subtitles.rs         # SRT & WebVTT codecs
│       │   ├── ass.rs               # Styled ASS (\k & \kf, Lead + Bg styles, breath-gap tags, 2-line option)
│       │   ├── ffmpeg.rs            # WinGet/PATH discovery, ffprobe, NVENC probe, video & audio-stage burn-in
│       │   ├── waveform.rs          # Streaming s16le -> 1000Hz .peaks.bin generator
│       │   ├── media_server.rs      # Loopback axum HTTP 206 Range server (video, audio, vocals, cover, peaks)
│       │   └── jobs.rs              # Cancellable async job manager emitting job://* events
│       └── worker/
│           ├── supervisor.rs        # Persistent stdio JSON-RPC client + 5-min idle VRAM unload
│           └── bootstrap.rs         # Linked .venv validator/upgrader + managed engine installer
└── worker/
    ├── requirements-cuda.txt
    ├── requirements-cpu.txt
    ├── main.py                      # JSON-Lines RPC loop + sequential VRAM cleanup
    ├── separator.py                 # htdemucs vocal isolation + immediate CUDA cache flush
    └── aligner.py                   # stable-ts + faster-whisper (int8 CUDA / CPU, stock Whisper fallback)
```

---

## 3. Execution Milestones

### Milestone 1 · Scaffold, Studio Dark Design System & 6-Panel Dockview Shell
1. Scaffold Tauri v2 + Vite + React 19 + TypeScript in `C:\Users\Yos\Desktop\TuneText`.
2. Set up **Tailwind CSS v4 + shadcn/ui** (`theme.css` Studio Dark tokens) and `dockview-react` (`dockview.css`).
3. Implement frameless `Titlebar`, `StatusBar`, `HomeScreen`, and `DockWorkspace` (6 panels + integrated `ToolStrip` + `Sync` / `Timeline` / `Review` presets).
- **Gate:** `cargo check` and `npm run typecheck` pass; native window renders cleanly with working docking and presets.

### Milestone 2 · Rust Core: Workspace Store, ID3 Tags, LRCLIB, Codecs & HTTP 206 Media Server
1. Implement `projects.rs` (link-in-place & copy modes, `settings.json`, restorable `history/<hash>.yaml` snapshots, and `LyricSyncer` legacy importer), `tags.rs` (`lofty` metadata + `cover.jpg`), and `lrclib.rs` (`lrclib.net` search).
2. Implement all format codecs: `lyricsfile.rs` (extended & strict YAML, `.lrc`, `.elrc`, `.txt`), `subtitles.rs` (`.srt`, `.vtt`), and `ass.rs` (`\k`/`\kf`, Lead/Bg styles, breath gaps).
3. Implement `ffmpeg.rs`, `waveform.rs` (`.peaks.bin`), and `media_server.rs` (`axum` HTTP `206` Range server).
- **Gate:** `cargo test` passes codec round-trips; importing `C:\Users\Yos\Desktop\LyricSyncer\projects\Naykilla---MMG-My-Mine-Gueh` loads media, cover/frames, and binary waveform peaks.

### Milestone 3 · Editor Store, Precision Edit Model & Dual-Stem Web Audio
1. Implement Zustand stores (`editorStore`, `playbackStore`, `projectStore`, `jobsStore`) with 300-step transaction Undo/Redo.
2. Implement `editOps.ts` (chained & breath-gap word edits, auto sub-lane assignment, park/place, tap & hold-`T` stamping, nudge, split/merge), `textDiff.ts` (LCS re-timing), and `issues.ts` (ad-lib-aware flags + 1-click quick fixes).
3. Implement `soundEngine.ts` (`Mix` / `Vocals` / `50-50 Blend`, 70 ms scrub grains, `P` word audition, `heardMs()` latency offset) + `AudioDelayDialog`.
- **Gate:** Frontend unit tests pass for LCS re-timing, breath-gap clamping, sub-lane assignment, and issue heuristics.

### Milestone 4 · 120fps Canvas Timeline & Complete Interactive Panels
1. Build `TimelineCanvas`, `renderer.ts`, `hitTest.ts`, and `dragController.ts` (dual waveforms, auto-sub-laned lines, breath-gap hatches, parked row, 5 tools, snap/fine/detach modifiers, guides, scrub-on-drag).
2. Build `ProgramPanel` (Video & Audio-Only Album-Art Blur Stage + live `\k`/`\kf` karaoke overlay), `LyricsPanel`, `WordBankPanel`, `InspectorPanel`, `ProjectSyncPanel`, `CommandPalette` (`Ctrl+K`), `StudioContextMenu`, Autosave (`tauri://close-requested`), and `SaveHistoryDialog` restore.
- **Gate:** Full interactive editing at 60–120fps verified on both video and audio-only projects.

### Milestone 5 · Warm Python AI Worker (`faster-whisper` `int8`) & Engine Manager
1. Implement `worker/` (`main.py`, `separator.py`, `aligner.py`) with sequential Demucs→Whisper VRAM handoff and `faster-whisper` `int8` CUDA mode (with graceful fallback to stock Whisper).
2. Implement Rust `supervisor.rs` (warm RPC process, 5-min idle VRAM auto-unload, `[Free VRAM]` trigger, instant cancel) and `bootstrap.rs` + `EngineSetupDialog.tsx` (auto-detecting & linking `C:\Users\Yos\Desktop\LyricSyncer\.venv` + installing `faster-whisper`, alongside 1-click standalone `%LOCALAPPDATA%\TuneText\engine` install).
3. Wire full Auto-Sync, `Shift+Click` Line-Range Re-Sync, and `yt-dlp` URL media import.
- **Gate:** Verify warm 3-line Re-Sync runs in ~1–2s on GTX 1660 Ti within 6 GB VRAM budget.

### Milestone 6 · NVENC Karaoke Video Export (Video + Audio Stage) & Production Build
1. Wire `ExportVideoDialog.tsx` to `ffmpeg.rs` (`h264_nvenc` hardware encode with `libx264` fallback, supporting both video framing and audio-only blurred album-art stage composition) + all text/subtitle export actions (`.yaml`, `.lrc`, `.elrc`, `.ass`, `.srt`, `.vtt`, `.txt`).
2. Final polish (`ShortcutsDialog`, `RelinkMediaDialog`, error states) and verify standalone Windows build (`npm run tauri build`).
- **Gate:** End-to-end verification of NVENC `.mp4` render and standalone `.exe` execution.

