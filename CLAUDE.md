# TuneText

Windows desktop app that times song lyrics. Input: song + words. Output: YAML with start and end for every line and word. It does not make video, and it does not write lyrics: the user adds the words, AI only times them.

Users are regular lyric makers, not engineers. Prefer removing a choice over adding one.

What a user does: **New project** (song file, video, or YouTube link) > add the lyrics (LRCLIB search, paste, or file) > time them (AI, or by hand with T) > fix what is off > export.

## Rules from the owner

- NEVER build an exe, installer or release (`tauri build`, `cargo build`). Verify with the commands below only.
- `C:\Users\Yos\Desktop\LRCLIB SYNC` and `C:\Users\Yos\Desktop\LyricSyncer` are read-only. Never write to them, never reuse their Python environments.
- No pure black surfaces (`#000`, `#08080A`, `#0B0B0E`). Use the charcoal tokens in `src/styles/theme.css`.
- Do not bring back: LyricSyncer import, MCP, video export, lyric styling, Word Bank, layout presets, command palette, `.lrc`/`.srt`/`.ass`/`.vtt` export.
- Dev server is port 1455 (HMR 1456). Port 1420 belongs to another app.
- Shell is Windows PowerShell 5.1: chain with `;`, no `&&`.
- Commit to the `development` branch, not to `main`. One commit per feature.

## Commands

| Check | Command |
| --- | --- |
| Types | `npm run typecheck` |
| Frontend tests | `npm test` (one file: `node --test src/lib/__tests__/<name>.test.ts`) |
| Rust tests | `cargo test --lib` in `src-tauri` |
| Run live, only when asked | `bun run tauri dev` |

There is no linter and no test that drives the real app window. Say so when a change could only be checked in part.

## Words shown to users

Never show model names, GPU/VRAM/CUDA, stems, ports or library names. Quality is Fast / Balanced / Best (`SYNC_QUALITIES` in `src/lib/format.ts` maps them to the models).

| Say | Internal name |
| --- | --- |
| Preview, Edit, Steps | panel ids `program`, `inspector`, `sync` |
| Time the lyrics, Let AI do it | sync. Never show the word "sync" |
| Do it myself, Go on myself | hand timing with T (`handTimingId`) |
| Unplaced word | `_parked` |
| Not timed | `_untimed` line |
| Pause after word | word with an explicit `end_ms` before the next word ("breath gap") |
| Set start here | stamp |
| Background vocal | `role: "bg"` |
| Timing problem | issue |
| Song / Vocals / Both | stem mode `mix` / `vocals` / `blend` |

## How it works

Stack: Tauri v2, React 19, TS, Tailwind v4, Base UI, Dockview, Zustand; Rust backend; Python worker.

```
React (src/) -- commands, src/lib/tauri.ts --> Rust (src-tauri/) -- JSON lines on stdin/stdout --> Python (worker/)
             <-- job://update, engine://status --
             <-- song, vocals, cover, peaks over http://127.0.0.1:<random port> (media_server.rs) --
```

- `uiStore.view` is `home` (project cards) or `workspace` (docked panels: Lyrics, Preview, Edit, Steps, Timeline). All dialogs and the global listeners are mounted in `src/App.tsx`.
- **Jobs:** long work returns a `JobInfo` at once and reports through `job://update`. Kinds: `setup`, `download`, `sync` (whole song), `resync` (some lines), and `separate` (vocals only: the backend has it, no screen starts it). `installJobWatcher` in `syncController.ts` reacts when one ends. A finished job has already written its result to disk; `applyJobResult` reads it into the editor.
- **AI timing** (`commands/sync.rs`): save the lyrics > `source.wav` with ffmpeg > `vocals.wav` (Demucs) > align the known text (stable-ts + faster-whisper) > merge line by line, keeping `role` and `_shares_line` > save. The WAV and the vocals are kept and reused; choosing another song deletes them. `resync` cuts out only the chosen lines plus 2 s on each side.
- **Worker** (`worker/main.py`): commands `ping`, `separate`, `align`, `unload`, `download`, `shutdown`. stdout is only for JSON lines, everything else goes to stderr. `supervisor.rs` starts it when needed, unloads the model after 5 idle minutes and kills the process on cancel. Separation runs in its own process and the model is unloaded first, so it fits in 6 GB of graphics memory.
- **AI setup** (`bootstrap.rs`): makes the environment with `uv` (or the installed Python), picks `requirements-cuda.txt` or `requirements-cpu.txt`, and writes `.tunetext-ready` only after a checked install. Without that file AI counts as not set up.
- **ffmpeg** is not included. It is looked up on PATH, then in the WinGet package `Gyan.FFmpeg`.
- **Playback:** the clock is outside React (`getClockMs`, `subscribeClock`). `soundEngine` plays unpacked audio, or the `<audio>`/`<video>` element plays the file; `ProgramPanel` runs the loop and hands over between the two. `heardMs()` is the time minus the user's audio delay: use it for T presses.
- **Edits:** pure functions in `editOps.ts` go through `editorStore.mutateDoc` (one Undo step, `coalesceKey` joins repeated ones) or, for drags, `beginTransaction` / `previewTransaction` / `commitTransaction`. After each change the store works out `issues` and `subLanes` again. Autosave runs 1.5 s after the last change, at the latest after 10 s.

### Lyrics data (`src/types/lyrics.ts`, `core/lyricsfile.rs`: keep both the same)

```
LyricsDoc { version "1.0", metadata { title, artist, album, duration_ms, instrumental, language }, lines[] }
Line      { text, start_ms, end_ms, role?: "bg", _shares_line?, _untimed?, words? }
Word      { text, start_ms, end_ms?, _parked? }
```

Names starting with `_` are for the project file only and never exported. `dump_yaml` writes projects, `export_yaml` writes files for users. On reading, a word end that equals the next start is dropped again, so the words stay joined.

### Files on disk

| Place | Contents |
| --- | --- |
| `Documents\TuneText Projects\<id>\` | One project |
| `project.json` (+ `.bak`) | Name, song details, media path, `synced` |
| `lyrics.lyricsfile.yaml` | The lyrics. `.bak`, `.prealign.bak`, `.prerange.bak`: older copies. `.damaged`: a broken one, kept |
| `history\<hash>.yaml`, `save-history.jsonl` | Save history |
| `media.<ext>` | Only for downloaded songs (`copied`). Songs from the computer stay where they are (`linked`) |
| `work\` | Can be made again: `source.wav`, `separated\htdemucs\vocals.wav`, `*.peaks.bin` (1 byte per ms), `cover.jpg` |
| `%LOCALAPPDATA%\TuneText\` | `settings.json` (project folder, audio delay), `logs\`, `engine\` (AI) |
| `localStorage`, keys `tunetext.*` | Panel layout (`tunetext.dock.v4`), video quality, waiting links, lyrics drafts |

`.deleted-*` folders are projects on their way out and never listed.

## Map

**State, `src/store/`**
- `editorStore`: lyrics, selection, undo, `issues`, `dirty`, `locked`
- `projectStore`: list, open, save, history, media, `applyJobResult`
- `playbackStore`: clock, `playSpan`, stem mode, delay. `jobsStore`: jobs and AI state. `uiStore`: view, tools, zoom, dialogs, panels

**Timing and guidance, `src/lib/`**
- `syncController.ts`: the only place that starts syncs and downloads and reacts to finished jobs. `aiStatus.ts`: ready / working / needs setup
- `steps.ts`: which of the three steps (song, lyrics, timing) is done and which is next. Shown by `StepsPanel`
- `handTiming.ts`: timing by hand. `shortcuts.ts`: the keys for the whole app (Ctrl+N is in `App.tsx`). A new key also goes into `ShortcutsDialog`
- `editOps.ts`: pure lyric edits. `lineActions.ts`: edits shared by the Edit panel, menus and keys (set start here, split, delete, who sings)
- `issues.ts`: timing problems and quick fixes. `problemStyle.ts`: the look of their counters. `textDiff.ts`: keeps word times when the text of a line changes
- `editPanel.ts`: when the Edit panel comes to the front. `commitTyping.ts`: applies half-typed text boxes

**Lyrics in and out, `src/lib/`**
- `lyricsKind.ts`: guesses yaml / lrc / txt. `textFile.ts`: old text encodings. `addedLyrics.ts`: headings and what to tell the user after adding lyrics
- `backgroundVocals.ts`: brackets to background lines, and back again for LRCLIB
- `exportLyrics.ts`: the only place that exports. `exportCheck.ts`: which times would be missing or made up

**Projects and the rest, `src/lib/`**
- `leaveProject.ts`: the only way out of a project (home, new project, closing the window). `autosave.ts`: saves after changes
- `projectStorage.ts`: texts kept per project across restarts (`pendingLinks.ts`, `lyricsDrafts.ts`)
- `tauri.ts`: every backend call. `errors.ts`: turns every error into a plain sentence (`explainError`). `logger.ts`: what the user did, for the log file
- `guide.ts` + `UserGuideDialog`: show `docs/USER_GUIDE.md` inside the app, so keep that file simple Markdown
- `format.ts`: times, languages, qualities. `timelineZoom.ts`: zoom math. `workspaceLayout.ts`: panel names, sizes and places. `lyricSync.ts`: is this word being sung

**Screens, `src/components/`**
- `home/HomeScreen.tsx`: project cards and the New project dialog. `dialogs/`: one file per dialog
- `shell/`: title bar with menus, status bar, right-click menu (`StudioContextMenu`), AI progress (`SyncBanner`), downloads (`DownloadProgressWidget`)
- `workspace/DockWorkspace.tsx`: panel layout. `workspace/ToolStrip.tsx`: tools, zoom, Song / Vocals / Both. `workspace/panels/`: `LyricsPanel`, `ProgramPanel`, `InspectorPanel`, `StepsPanel`, `TimelinePanel`
- `workspace/CommitInput.tsx`: text box that applies once, on Enter or on leaving it
- `workspace/useVisibleRows.ts` + `src/lib/visibleRows.ts`: the Lyrics panel builds only the lines that can be seen
- `workspace/QualityPicker.tsx`, `VideoQualitySelect.tsx`, `RenameInput.tsx`: small parts used in several places
- `ui/`: Base UI parts with our styles. Colours: `src/styles/theme.css`, panels: `src/styles/dockview.css`

**Engines, `src/engine/`**
- `timeline/`: canvas timeline. `TimelineCanvas.tsx` holds it together, `renderer.ts` draws, `hitTest.ts` finds what is under the mouse, `dragController.ts` drags, `snap.ts`: what a drag sticks to
- `audio/soundEngine.ts`: Web Audio

**Backend, `src-tauri/src/`**
- `lib.rs`: start and command list. `commands/`: Tauri commands. A new one needs `commands/`, `lib.rs` and `src/lib/tauri.ts`
- `core/projects.rs`: project files. `core/safe_file.rs`: writes that cannot leave a half file
- `core/lyricsfile.rs`: YAML/LRC/TXT parsing and YAML/MD/TXT export. `core/lrclib.rs`: lyrics search
- `core/tags.rs`, `ffmpeg.rs`, `waveform.rs`: song details, conversion, waves. `core/media_server.rs`: files for the page. `core/jobs.rs`, `core/logger.rs`
- `worker/`: AI install (`bootstrap.rs`) and process (`supervisor.rs`)

**Python, `worker/`**: `main.py` (commands, link download with retries), `separator.py`, `aligner.py`

**Logo:** `public/logo.svg` is the only one. After changing it, run `npx tauri icon public/logo.svg -o <temp folder>` and copy the four files used in `src-tauri/icons/`

## Behaviour to keep

### Times and words
- Times are integer milliseconds. Words carry their trailing space, so joined words equal `line.text`.
- Word end = `end_ms`, else the next placed word's start, else the line end (`getWordEffectiveEnd`). Export always writes `end_ms`.
- Never invent times. Plain lyrics get `_untimed` lines (saved, never exported, shown as "Not timed"), fixing their text leaves them without words, and in timing by hand a word stays `_parked` until T was pressed for it.
- Song times shown to users are `00:28.500` or seconds, never milliseconds. Read typed ones with `parseTimeMs`. Refuse a time outside `getEdgeRange` with a reason instead of clamping it.
- Splitting always cuts between two words. A quick fix is offered only when it solves the problem.

### Background vocals and files
- Projects and TuneText YAML keep background vocals as separate `role: bg` lines. LRCLIB YAML has no such field, so they go in brackets. The format is chosen at export, never per project.
- `_shares_line` (`previous`/`next`) marks a background part split from a main line, so LRCLIB export can rejoin it. It is saved but never exported.
- Saving keeps unplaced words as they are. Only export may estimate their times, in the file only, after asking.
- Be honest about files: ask before exporting made-up times (`findMissingTimes`), never draw a wave that is not from the song, and say what was left out of a file. A file that can't be read or has no lyrics must not change anything.
- Song details in an exported file come from the project, not from `doc.metadata`.
- `extract_tags` refuses files without sound. Tests need a real one: `tags::write_test_wav`.

### Never lose work
- During a sync the lyrics are locked: every edit path in `editorStore` refuses, and saves are skipped. Playback still works. The result goes in through `replaceDoc`, so Undo restores the old timing.
- A failed save must keep the project open (`leaveBlocked` asks what to do). `saveActiveProject` resolves to false when it failed. There is no autosave setting.
- Write project files only with `safe_file::write`, and only while holding `lock_writes()`. Change details with `update_project`, never by writing back a `Project` that was read earlier.
- Autosaves replace each other in the save history, so versions stay about 5 minutes apart. Other versions are never dropped.
- Opening a damaged project repairs it and reports that in `ProjectBundle.recovered`.
- Deleting a project stops its jobs first, and its id is not used again until the app restarts.
- `openProject` ignores an answer when another project was opened since (`openingId`).
- A finished download must not replace lyrics the user edited meanwhile.
- Old projects still open. Their styling settings are ignored.

### Editing
- Text and times in the Edit panel apply once, never on every key: half-typed numbers damaged the words around them. Call `commitTyping()` before anything that skips the blur (save by key, leaving, timeline clicks).
- A drag preview always starts from the lyrics at the start of the drag, never from the last preview.
- `previewTransaction` does nothing without `beginTransaction`, so a cancelled drag stays cancelled.
- Snap only goes the way the user drags, and never to something that moves along.
- While timing by hand, T starts a stopped song and Ctrl+Z also rewinds (`undoTap`).

### Guided steps, AI and downloads
- After a project is created no window may open by itself. The Steps panel guides, one question at a time, and never blocks other panels. **Let AI do it** sets `syncWhenReadyId`; `continueWaitingSync` asks for what is missing and then starts. Leaving the project or a failed step clears it.
- Whether the timing is done is worked out from the lyrics (`isTimed` in `steps.ts`), so Undo changes it too. `project.synced` is only written on save, and lets a finished song keep one word unplaced.
- Link downloads need the AI setup. A link waits in `src/lib/pendingLinks.ts` until its song has arrived, so it survives a restart and starts again by itself. After a failed or cancelled download only the user starts it again.
- AI installs only into `%LOCALAPPDATA%\TuneText\engine`, only when the user clicks "Set up AI". It is a multi-gigabyte download: never start it yourself.
- Errors on screen go through `explainError`. The original text goes to the log only.

### Panels, keys and looks
- The three tools are buttons in the timeline bar, there is no Tools panel. A closed panel opens again in its own place (`findPanelPlace`), and `sizesByPanels` keeps the sizes.
- Clicking a word or a problem brings the Edit panel to the front with `revealPanel`, which never opens a closed panel. Not while timing by hand.
- Space belongs to the song, also after a click on a button. Only after Tab does it press the focused button. Open menus get all keys (`isMenuOpen` counts only visible ones).
- Text is 11 px or more with at least 4.5 : 1 contrast (no faded `text-muted-foreground/70`), buttons are 24 px or more. White text goes on `--primary`, blue text uses `text-playhead`.
- `playSpan` plays one line or word through the normal player, so the marker and words follow.

### Speed and long songs
- Speed must not depend on the number of lines. A line outside the view is not in the page: reach it with `scrollToRow`, never with `querySelector`. The jump may only move the focus between lines.
- Songs over `UNPACK_UP_TO_MS` play from the file and are unpacked only for Vocals or Both.
- The lowest zoom depends on the song and the window (`lowestZoom`). What is drawn as one block cannot be grabbed (`wordsAreOneBlock` is used for drawing and clicking).
- The timeline and preview draw through refs during playback. Do not add React state that changes every frame.

## Traps

- While the owner runs `bun run tauri dev`, any change inside `src-tauri/` (icons too) restarts their app and kills a running AI setup, sync or download. Check for a running `tunetext.exe` first.
- Keep `"dragDropEnabled": false` in `tauri.conf.json`, or panel dragging breaks.
- `DropdownMenuLabel` must be inside `DropdownMenuGroup`, or it crashes.
- `<SelectValue>` needs its label as children.
- A field added to `Line` or `Word` is lost on save until `lyricsfile.rs` knows it too.
- Tests run TypeScript directly in Node: files a test imports need relative imports ending in `.ts`. `uiInteractions` and `storeRegressions` bundle the real app with esbuild instead.

Introduction and how to run: `README.md`. User docs: `docs/USER_GUIDE.md`. File format: `docs/LYRIC_IMPORT_FORMAT.md`. Update them, and this file, when behaviour changes.
