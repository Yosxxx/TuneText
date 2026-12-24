# TuneText lyric file format

The files TuneText exports, and the exact rules for the files it can open. People and AI assistants can follow these rules to prepare lyrics for **Add lyrics**. The code is in `src-tauri/src/core/lyricsfile.rs`.

## What TuneText exports

| File | Contents |
| --- | --- |
| TuneText `.yaml` | Every line and every word, each with `start_ms` and `end_ms`. Background vocals are their own lines with `role: bg` |
| LRCLIB `.lyricsfile.yaml` | The same, without `role`. Background vocals are in brackets, see below |
| `.md` | Song title, then each line with its start and end time |
| `.txt` | Only the words, one line per row |

In a TuneText `.yaml` file:

- Every word has both `start_ms` and `end_ms`. A word ends where the next one starts, unless there is a pause after it. The last word ends with its line.
- Times are whole milliseconds from the start of the song.
- Background vocals have `role: bg`. Main vocals have no `role`.
- `_parked` and `_untimed` never appear. TuneText asks before it estimates a time for a word that has none.

```yaml
version: '1.0'
metadata:
  title: Midnight Signal
  artist: Neon Telemetry
  album: ''
  duration_ms: 30000
  instrumental: false
  language: en
lines:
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

**LRCLIB files** have no field for background vocals. A background part that was split from a main line goes back onto that line: `word word word (word word)`. If its words start before the last main word does, the times would run backwards, so it stays on a line of its own. A background line without brackets gets them. Lines are sorted by `start_ms`.

An exported `.yaml` file can be opened again. The rest of this page covers the files you can bring in.

---

## 1. Files you can open

| Format | Extensions | Internal kind | Line Timing | Word Timing | Background Track (`role: "bg"`) |
| --- | --- | --- | --- | --- | --- |
| **Plain Text** | `.txt` | `txt` | Auto-spaced placeholder | No | By brackets |
| **Standard LRC** | `.lrc` | `lrc` | `[mm:ss.xx]` | No | By brackets |
| **Enhanced LRC (eLRC)** | `.elrc`, `.lrc` | `lrc` | `[mm:ss.xx]` | `<mm:ss.xx>` | By brackets |
| **LyricsFile YAML** | `.lyricsfile.yaml`, `.yaml`, `.yml` | `yaml` | `start_ms`, `end_ms` (integer ms) | `words[]` (`start_ms`, optional `end_ms`, `_parked`) | `role: "bg"`, or by brackets |

> **Important:** Only **LyricsFile YAML** supports `role: "bg"` (background vocals) and `_parked` (unplaced words, which have no time yet). In LRC/eLRC and Plain Text, background vocals are recognised by their brackets instead.

### Brackets become background vocals

After any file or pasted text is read, words in `( )` are separated (`src/lib/backgroundVocals.ts`):

- A line that is only brackets gets `role: bg`.
- Brackets at the start or end of a line become their own `role: bg` line. Word times are kept. Without word times, the split point is estimated from the length of the text.
- Brackets in the middle of a line, unclosed brackets and repeat marks such as `(x2)` are left alone.
- A file that already has any `role: bg` line is trusted and not changed.

---

## 2. Plain Text (`.txt`)

### Rules
- Split on `\n` or `\r\n`, trim leading/trailing whitespace on each line, and **discard blank lines**.
- Lines that are only a heading in square brackets, such as `[Chorus]` or `[Verse 1: Ana] x2`, are left out. The app says how many.
- Each remaining line becomes one `Line` entry.
- Because plain text has no timestamps:
  - Project `synced` is marked `false`.
  - Lines are spaced evenly across `[8%, 88%]` of the media duration (or `3000 ms * line_count` if no media duration is known) so they are immediately visible on the timeline for timing by hand (`T`) or **Let AI do it**.

### Valid Example (`.txt`)
```text
City lights flicker through the midnight rain
Echoes on the wire calling out your name

Hold the tempo steady till the morning breaks
```
*(The blank line is ignored; 3 lyric lines are imported.)*

---

## 3. Standard LRC (`.lrc`) & Enhanced LRC (`.elrc`)

Both `.lrc` and `.elrc` are parsed by `parse_lrc` and `doc_from_timed` (and `parse_enhanced_body` when `<mm:ss.xx>` tags are present).

### 3.1 Timestamp Grammar
- **Line timestamp:** `\[(\d+):(\d+(?:[.:]\d+)?)\]` — e.g. `[00:04.20]`, `[00:04:20]` (the same time), `[1:05.5]`, `[02:14.250]`, `[03:00]`.
- **Word timestamp (eLRC):** `<(\d+):(\d+(?:[.:]\d+)?)>` — e.g. `<00:04.20>`, `<01:12.05>`.
- Minutes (`\d+`) and seconds (`\d+(?:\.\d+)?`) are converted via:
  ```text
  ms = round((minutes * 60.0 + seconds) * 1000.0)
  ```

### 3.2 Metadata Tags & Untimed Lines
- ID tags such as `[ti:Song Title]` or `[ar:Artist]`, headings such as `[Chorus]` and blank lines are **skipped**.
- `[offset:+500]` moves every line and word 500 ms **earlier**, a negative number moves them later.
- Other lines **without** a `[m:s]` timestamp are kept as lines that are not timed yet (`_untimed`), spread between the times around them.
- All `[...]` bracket sequences are stripped from the line body before trimming.
- If the input is non-empty and contains **zero** valid `[m:s]` timestamps, import fails. In the app, a file without any timestamp is read as plain text instead.

### 3.3 Multiple Timestamps per Line (Repeated Chorus)
A single line may have multiple `[mm:ss.xx]` prefixes:
```lrc
[00:10.00][00:30.50] Repeated chorus
[00:15.00]
[00:35.50]
```
The parser emits one `(timestamp_ms, body)` entry per prefix and sorts all entries ascending by `timestamp_ms`.

### 3.4 Silence / Clear Lines & `end_ms` Resolution
An empty timestamped line (e.g. `[00:15.00]`) is a **silence / clear marker**:
- It is **not** added as a lyric line.
- Instead, it sets the preceding line's exact `end_ms` to that timestamp (`nxt_ms`).
- If the next entry is another lyric line (not a clear marker), the preceding line's `end_ms` defaults to `nxt_ms - 50`.
- If a line is the final line with no trailing clear marker, `end_ms` defaults to `start_ms + 4000`.
- `end_ms` is clamped to `<= duration_ms` (when `duration_ms > 0`) and `>= start_ms + 200` (200 ms minimum line duration).

### 3.5 Enhanced LRC (`<mm:ss.xx>`) Word Timing & Trailing Spaces
Inside a timestamped line body, `<mm:ss.xx>` tags create per-word timings (`Line.words`):
1. **Word chunking:** Each `<mm:ss.xx>` tag starts a word whose `start_ms` is that tag's timestamp and whose `text` runs up to the next `<mm:ss.xx>` tag (or end of line).
2. **Prefix text:** Any non-whitespace text appearing before the first `<mm:ss.xx>` tag becomes a word starting at the line's `start_ms`.
3. **Trailing-space invariant:** Spaces between words belong at the **end** of each preceding word's `text`:
   - Correct: `[00:12.40] <00:12.40>Hello <00:13.10>world` -> `"Hello "` + `"world"`.
   - Incorrect: `[00:12.40] <00:12.40>Hello<00:13.10>world` -> `"Helloworld"` (words fuse together!).
   - The final word of the line automatically has trailing whitespace trimmed (`trim_end()`).
4. **Pauses inside a line (`<mm:ss.xx> `):**
   - A `<mm:ss.xx>` tag whose following chunk up to the next tag (or end of line) is empty or whitespace-only acts as a **word-end marker** for the previous word (`ts > prev.start_ms`):
     - If it is the **last** `<mm:ss.xx>` tag on the line and `ts >= line_end_ms`, it extends `line.end_ms = ts`.
     - Otherwise, it sets `prev.end_ms = ts`.
     - If another word follows the word-end tag and `chunk` contains whitespace (e.g. `<00:13.10> <00:14.20>world`), TuneText ensures `prev.text` ends with a single `' '` separator so `line.text` reconstructs cleanly as `"Hello world"`.
5. **Reconstructed `line.text`:** Concatenation of all `words[].text`, trimmed.

### Valid Examples (`.lrc` & `.elrc`)

**Standard `.lrc` with silence clear and repeated chorus:**
```lrc
[00:01.00] Line one
[00:02.00]
[00:05.00][00:25.00] Chorus line
[00:08.50]
[00:28.50]
```

**Enhanced `.elrc` with word timing and a pause (`13.10` to `14.20`):**
```lrc
[00:12.40] <00:12.40>Hello <00:13.10> <00:14.20>world <00:14.90>again
[00:15.80]
```

---

## 4. LyricsFile YAML (`.lyricsfile.yaml` / `.yaml` / `.yml`)

Parsed directly by `serde_yaml` into `LyricsDoc`.

### 4.1 Schema & Types
```yaml
version: "1.0"                 # string (optional; defaults to "1.0")
metadata:                      # object (optional; all subfields optional)
  title: string                # default "" (backfilled from project metadata if blank)
  artist: string               # default "" (backfilled from project metadata if blank)
  album: string                # default "" (backfilled from project metadata if blank)
  duration_ms: integer (u64)   # >= 0, default 0 (backfilled from project media if 0)
  instrumental: boolean        # default false
  language: string             # ISO code, e.g. "en" (backfilled from project metadata if blank)
lines:                         # array of Line objects (default [])
  - text: string               # REQUIRED — full line text
    start_ms: integer (u64)    # REQUIRED — >= 0
    end_ms: integer (u64)      # Recommended — if left out, the next line's start, or start_ms + 4000
    role: string | null        # OPTIONAL — omit/null for lead vocal, "bg" for background vocals
    words:                     # OPTIONAL — array of Word objects (omit/null for line-only timing)
      - text: string           # REQUIRED — include trailing " " on non-final words, omit on final word
        start_ms: integer (u64)# REQUIRED — >= 0
        end_ms: integer (u64)  # OPTIONAL — explicit word end (if left out, the word lasts until the next one)
        _parked: boolean       # OPTIONAL — true if the word has no time yet (exact key: _parked)
```

### 4.2 Field Invariants
- All timestamps (`duration_ms`, `start_ms`, `end_ms`) are milliseconds. Decimals (`1200.5`) are rounded. Negative numbers (`-50`) and text (`"00:01.20"`) are refused with the number of the line.
- A file without any lyric line is refused and changes nothing. An LRCLIB file with only `plain` text is read as plain lyrics.
- **`words[].text` trailing-space invariant:**
  - Non-final words keep their trailing space: `"City "`, `"lights "`, `"(yeah "`
  - The last word in `line.words` has **no** trailing space: `"rain"`, `"yeah)"`
  - Concatenating `words.map(w => w.text).join("")` should equal `line.text`.
- **`role`:**
  - Lead vocal lines omit `role` (or set `role: null`).
  - Background vocal lines set `role: "bg"`.
- **`_parked`:**
  - Exact YAML key is `_parked` (with leading underscore). Use `_parked: true` only for words that have no time yet; leave it out for timed words. TuneText shows them as unplaced words.

### 4.3 Valid Example (`.lyricsfile.yaml`)
```yaml
version: "1.0"
metadata:
  title: "Midnight Signal"
  artist: "Neon Telemetry"
  album: "Studio Sessions"
  duration_ms: 30000
  instrumental: false
  language: "en"
lines:
  - text: "Hello world"
    start_ms: 1000
    end_ms: 3500
    words:
      - text: "Hello "
        start_ms: 1000
        end_ms: 1800
      - text: "world"
        start_ms: 2500
        end_ms: 3500
  - text: "(yeah yeah)"
    start_ms: 3000
    end_ms: 4200
    role: "bg"
    words:
      - text: "(yeah "
        start_ms: 3000
        end_ms: 3600
      - text: "yeah)"
        start_ms: 3600
        _parked: true
  - text: "After instrumental"
    start_ms: 8000
    end_ms: 10000
```

---

## 5. Invalid Examples (Common Errors to Avoid)

1. **Text or negative timestamps in YAML:**
   ```yaml
   # INVALID
   lines:
     - text: "Hello"
       start_ms: -5           # Must be 0 or more
       end_ms: "00:03.00"     # Must be integer 3000
   ```
2. **Wrong key name `parked` instead of `_parked` in YAML (silently ignored):**
   ```yaml
   # INVALID (ignored by parser)
   words:
     - text: "yeah)"
       start_ms: 3600
       parked: true           # Must be _parked: true
   ```
3. **Missing trailing space between eLRC word tokens (merges words into `"Helloworld"`):**
   ```lrc
   # INVALID word spacing
   [00:12.40] <00:12.40>Hello<00:13.10>world
   ```
4. **LRC header-only file without `[mm:ss.xx]` lyric lines (rejected):**
   ```lrc
   # INVALID (there are no lyrics in it)
   [ti:Midnight Signal]
   [ar:Neon Telemetry]
   ```

---

## 6. AI Assistant Generation Checklist

Before outputting lyrics for TuneText, verify every item:

- [ ] **Format chosen matches intent:**
  - Use `.lyricsfile.yaml` if background vocals (`role: "bg"`), explicit word `end_ms`, or `_parked` flags are needed.
  - Use `.elrc` for portable word-level timing without `role: "bg"`.
  - Use `.lrc` for line-level timing, or `.txt` for untimed lyrics.
- [ ] **LRC/eLRC checks:**
  - Every lyric line begins with `[mm:ss.xx]` (no untimed lyric lines).
  - Empty `[mm:ss.xx]` silence clear lines are placed after lines with `>= 2000 ms` gaps and after the final line.
  - Every eLRC word except the last keeps a trailing space before the next `<mm:ss.xx>` tag (`<00:01.00>Word1 <00:01.50>Word2`).
  - Pauses inside a line use `<end_ms> <next_start_ms>NextWord`.
- [ ] **YAML checks:**
  - `version: "1.0"` is a quoted string.
  - All `start_ms`, `end_ms`, and `duration_ms` values are non-negative **integers** in milliseconds (`end_ms >= start_ms`).
  - Each `Line` has `text`, `start_ms`, `end_ms`; background lines use `role: "bg"`.
  - Each `Word` has `text` and `start_ms`; non-final words keep a single trailing space `" "`, final word has no trailing space, and `words.map(w => w.text).join("") === line.text`.
  - Words without a time use the exact key `_parked: true`.
