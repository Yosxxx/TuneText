# TuneText

Windows desktop app that times song lyrics. Input: song + words. Output: YAML with start and end for every line and word. It does not make video.

Users are regular lyric makers, not engineers. Prefer removing a choice over adding one.

## Rules from the owner

- NEVER build an exe, installer or release (`tauri build`, `cargo build`). Verify with the commands below only.
- `C:\Users\Yos\Desktop\LRCLIB SYNC` and `C:\Users\Yos\Desktop\LyricSyncer` are read-only. Never write to them, never reuse their Python environments.
- No pure black surfaces (`#000`, `#08080A`, `#0B0B0E`). Use the charcoal tokens.
- Do not bring back: LyricSyncer import, MCP, video export, lyric styling, Word Bank, layout presets, command palette, `.lrc`/`.srt`/`.ass`/`.vtt` export.
- Dev server is port 1455 (HMR 1456). Port 1420 belongs to another app.
- Shell is Windows PowerShell 5.1: chain with `;`, no `&&`.

## Commands

| Check | Command |
| --- | --- |
| Types | `npm run typecheck` |
| Frontend tests | `npm test` (one file: `node --test src/lib/__tests__/<name>.test.ts`) |
| Rust tests | `cargo test --lib` in `src-tauri` |
| Run live, only when asked | `bun run tauri dev` |

## Words shown to users

Never show model names, GPU/VRAM/CUDA, stems, ports or library names. Quality is Fast / Balanced / Best (`SYNC_QUALITIES` in `src/lib/format.ts`).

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

## Map

Stack: Tauri v2, React 19, TS, Tailwind v4, Base UI, Dockview, Zustand; Rust backend; Python worker.

- `src/store/`: `editorStore` (lyrics, undo, `locked`), `projectStore` (load/save, `applyJobResult`), `playbackStore` (clock), `jobsStore`, `uiStore`
- `src/lib/syncController.ts`: the only place that starts syncs and reacts to finished jobs
- `src/lib/steps.ts`: which of the three steps (song, lyrics, timing) is done and which is next. Shown by `StepsPanel`
- `src/lib/exportLyrics.ts`: the only place that exports. `src/lib/exportCheck.ts`: which times would be missing or made up
- `src/lib/addedLyrics.ts`: headings and what to tell the user after adding lyrics. `src/lib/textFile.ts`: old text encodings
- `src/lib/leaveProject.ts`: the only way out of a project (home, new project, closing the window). `src/lib/autosave.ts`: saves after changes
- `src/lib/projectStorage.ts`: texts kept per project across restarts (`pendingLinks.ts`, `lyricsDrafts.ts`)
- `src/lib/backgroundVocals.ts`: brackets to background lines, and back again for LRCLIB
- `src/lib/editOps.ts`: pure lyric edits. `issues.ts`: timing problems and quick fixes
- `src/lib/handTiming.ts`: timing by hand. `src/lib/editPanel.ts`: when the Edit panel comes to the front
- `src/components/workspace/useVisibleRows.ts` + `src/lib/visibleRows.ts`: the Lyrics panel builds only the lines that can be seen
- `src/lib/errors.ts`: turns every error into a plain sentence (`explainError`)
- `src/lib/guide.ts` + `UserGuideDialog`: show `docs/USER_GUIDE.md` inside the app, so keep that file simple Markdown
- `src/lib/lineActions.ts`: edits shared by the Edit panel, menus and keys (set start here, split, delete, who sings)
- `src/components/workspace/CommitInput.tsx`: text box that applies once, on Enter or on leaving it
- `src/lib/tauri.ts`: every backend call
- `src/engine/timeline/`: canvas timeline (`snap.ts`: what a drag sticks to). `src/engine/audio/`: Web Audio
- `src-tauri/src/core/lyricsfile.rs`: YAML/LRC/TXT parsing and YAML/MD/TXT export
- `src-tauri/src/core/safe_file.rs`: writes that cannot leave a half file. `src-tauri/src/core/projects.rs`: project files. `commands/`: Tauri commands. `worker/`: AI install and process
- `public/logo.svg`: the only logo. After changing it, run `npx tauri icon public/logo.svg -o <temp folder>` and copy the four files used in `src-tauri/icons/`
- `worker/`: Python (vocal separation, alignment, link download)

## Behaviour to keep

- Times are integer milliseconds. Words carry their trailing space, so joined words equal `line.text`.
- Word end = `end_ms`, else the next placed word's start, else the line end (`getWordEffectiveEnd`). Export always writes `end_ms`.
- Projects and TuneText YAML keep background vocals as separate `role: bg` lines. LRCLIB YAML has no such field, so they go in brackets. The format is chosen at export, never per project.
- `_shares_line` (`previous`/`next`) marks a background part split from a main line, so LRCLIB export can rejoin it. It is saved but never exported.
- Saving keeps unplaced words as they are. Only export may estimate their times, in the file only, after asking.
- During a sync the lyrics are locked: every edit path in `editorStore` refuses, and saves are skipped. Playback still works. The result goes in through `replaceDoc`, so Undo restores the old timing.
- Never lose work: a failed save must keep the project open (`leaveBlocked` asks what to do). `saveActiveProject` resolves to false when it failed. There is no autosave setting.
- Write project files only with `safe_file::write`, and only while holding `lock_writes()`. Change details with `update_project`, never by writing back a `Project` that was read earlier.
- Autosaves replace each other in the save history, so versions stay about 5 minutes apart. Other versions are never dropped.
- Opening a damaged project repairs it and reports that in `ProjectBundle.recovered`.
- Deleting a project stops its jobs first, and its id is not used again until the app restarts.
- Text and times in the Edit panel apply once, never on every key: half-typed numbers damaged the words around them. Call `commitTyping()` before anything that skips the blur (save by key, leaving, timeline clicks).
- Song times shown to users are `00:28.500` or seconds, never milliseconds. Read typed ones with `parseTimeMs`. Refuse a time outside `getEdgeRange` with a reason instead of clamping it.
- A drag preview always starts from the lyrics at the start of the drag, never from the last preview.
- Snap only goes the way the user drags, and never to something that moves along.
- Splitting always cuts between two words. A quick fix is offered only when it solves the problem.
- `previewTransaction` does nothing without `beginTransaction`, so a cancelled drag stays cancelled.
- Link downloads need the AI setup. A link waits in `src/lib/pendingLinks.ts` until its song has arrived, so it survives a restart and starts again by itself. After a failed or cancelled download only the user starts it again.
- After a project is created no window may open by itself. The Steps panel guides, one question at a time, and never blocks other panels. **Let AI do it** sets `syncWhenReadyId`; `continueWaitingSync` asks for what is missing and then starts. Leaving the project or a failed step clears it.
- Whether the timing is done is worked out from the lyrics (`isTimed` in `steps.ts`), so Undo changes it too. `project.synced` is only written on save, and lets a finished song keep one word unplaced.
- Errors on screen go through `explainError`. The original text goes to the log only.
- The three tools are buttons in the timeline bar, there is no Tools panel. A closed panel opens again in its own place (`findPanelPlace`), and `sizesByPanels` keeps the sizes.
- Space belongs to the song, also after a click on a button. Only after Tab does it press the focused button. Open menus get all keys (`isMenuOpen` counts only visible ones).
- Text is 11 px or more with at least 4.5 : 1 contrast (no faded `text-muted-foreground/70`), buttons are 24 px or more. White text goes on `--primary`, blue text uses `text-playhead`.
- `playSpan` plays one line or word through the normal player, so the marker and words follow.
- Speed must not depend on the number of lines. A line outside the view is not in the page: reach it with `scrollToRow`, never with `querySelector`. The jump may only move the focus between lines.
- Songs over `UNPACK_UP_TO_MS` play from the file and are unpacked only for Vocals or Both.
- The lowest zoom depends on the song and the window (`lowestZoom`). What is drawn as one block cannot be grabbed (`wordsAreOneBlock` is used for drawing and clicking).
- `openProject` ignores an answer when another project was opened since (`openingId`).
- Be honest about files: ask before exporting made-up times (`findMissingTimes`), never draw a wave that is not from the song, and say what was left out of a file. A file that can't be read or has no lyrics must not change anything.
- Song details in an exported file come from the project, not from `doc.metadata`.
- `extract_tags` refuses files without sound. Tests need a real one: `tags::write_test_wav`.
- Never invent times. Plain lyrics get `_untimed` lines (saved, never exported, shown as "Not timed"), fixing their text leaves them without words, and in timing by hand a word stays `_parked` until T was pressed for it.
- While timing by hand, T starts a stopped song and Ctrl+Z also rewinds (`undoTap`).
- Clicking a word or a problem brings the Edit panel to the front with `revealPanel`, which never opens a closed panel. Not while timing by hand.
- A finished download must not replace lyrics the user edited meanwhile.
- AI installs only into `%LOCALAPPDATA%\TuneText\engine`, only when the user clicks "Set up AI". It is a multi-gigabyte download: never start it yourself.
- Old projects still open. Their styling settings are ignored.

## Traps

- While the owner runs `bun run tauri dev`, any change inside `src-tauri/` (icons too) restarts their app and kills a running AI setup, sync or download. Check for a running `tunetext.exe` first.
- Keep `"dragDropEnabled": false` in `tauri.conf.json`, or panel dragging breaks.
- `DropdownMenuLabel` must be inside `DropdownMenuGroup`, or it crashes.
- `<SelectValue>` needs its label as children.
- The timeline and preview draw through refs during playback. Do not add React state that changes every frame.
- Tests run TypeScript directly in Node: files a test imports need relative imports ending in `.ts`. `uiInteractions` and `storeRegressions` bundle the real app with esbuild instead.

User docs: `docs/USER_GUIDE.md`. File format: `docs/LYRIC_IMPORT_FORMAT.md`. Update them when behaviour changes.
