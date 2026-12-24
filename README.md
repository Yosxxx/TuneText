<img src="public/logo.svg" width="96" alt="TuneText logo">

# TuneText

TuneText is a Windows desktop app that times song lyrics. You give it a song and the words, and it gives you a YAML file that says when every line and every word starts and ends.

It does not write lyrics and it does not make videos. You bring the words, and the timed file can be used wherever you need it.

## What it does

- **Takes a song** from your computer (audio or video), or from a YouTube link.
- **Takes the words** from an online lyrics search (LRCLIB), pasted text, or a file (`.yaml`, `.lrc`, `.txt`).
- **Times them for you with AI**, in Fast, Balanced or Best quality. Or do it by hand: play the song and press **T** each time a word starts.
- **Helps you fix the timing** on a timeline. It finds timing problems and suggests fixes.
- **Keeps background vocals apart** from the main vocals, each with its own times.
- **Saves by itself** and keeps earlier versions.

AI runs on your computer, so your songs are not uploaded. TuneText uses the internet only for the lyrics search, for links, and to download the AI.

## What you get

| File | Contents |
| --- | --- |
| TuneText `.yaml` | Every line and word with its start and end. Background vocals are marked `role: bg` |
| LRCLIB `.yaml` | The same times in the format LRCLIB uses, with background vocals in brackets |
| `.md` | The title, then each line with its start and end |
| `.txt` | Only the words |

```yaml
- text: Hello world
  start_ms: 12400
  end_ms: 14200
  words:
  - text: 'Hello '
    start_ms: 12400
    end_ms: 13100
  - text: world
    start_ms: 13100
    end_ms: 14200
```

Times are in milliseconds. All the rules are in the [lyric file format](docs/LYRIC_IMPORT_FORMAT.md).

## Run it

There is no installer yet, so you run TuneText from this folder.

You need:

- Windows 10 or 11
- [Node.js](https://nodejs.org) 22.18 or newer, and [Bun](https://bun.sh)
- [Rust](https://rustup.rs), with the Microsoft C++ Build Tools
- FFmpeg: `winget install Gyan.FFmpeg`
- For AI and YouTube links: [uv](https://docs.astral.sh/uv/) or Python 3.12

Get the packages once:

```powershell
npm install
```

Then start the app. The first start takes a few minutes.

```powershell
bun run tauri dev
```

AI is not included. TuneText asks you to set it up the first time you need it, and downloads about 3 GB. An NVIDIA graphics card makes it faster, but it also works without one.

Your projects are saved in `Documents\TuneText Projects`.

## Help

- [User guide](docs/USER_GUIDE.md): every feature and key. It is also in the app, in the **Help** menu.
- [Lyric file format](docs/LYRIC_IMPORT_FORMAT.md): what TuneText writes, and which files it can open.

## Work on the code

| Check | Command |
| --- | --- |
| Types | `npm run typecheck` |
| Interface tests | `npm test` |
| Backend tests | `cargo test --lib` in `src-tauri` |

| Folder | Contents |
| --- | --- |
| `src/` | The interface: React and TypeScript |
| `src-tauri/` | The backend: Rust and Tauri. Projects, files, exports, running jobs |
| `worker/` | Python: finding the vocals, timing the words, downloading links |
| `docs/` | User guide and file format |

New work goes to the `development` branch. [CLAUDE.md](CLAUDE.md) explains how everything fits together, with the rules to follow. Read it before you change something.
