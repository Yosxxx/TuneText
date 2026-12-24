# TuneText user guide

TuneText times song lyrics. You give it a song and the words, and it gives you a file that says when every line and every word starts and ends.

## Make your first timed lyrics

Click **New project** and choose a song or video from your computer, or paste a YouTube link. The **Steps** panel on the right then takes you through the rest. Finished steps get a tick, and you can click any step to change it.

1. **Add the song.** Already done if you chose one. A YouTube song shows its progress here.
2. **Add the lyrics.** Find them online, paste or type them, or open a file. You add the words. AI only times them, it doesn't write them.
3. **Who times the lyrics?**
   - **Let AI do it:** it listens to the song and times every word. Check the language first. The first time, AI needs a one-time setup that downloads about 3 GB. TuneText asks before it starts.
   - **Do it myself:** press **Space** to play, then **T** each time a word starts. Wrong tap? **Ctrl+Z** takes it back and rewinds the song a little. You can stop at any time: **Go on myself** continues at the first word without a time.

Lines say **Not timed** until AI or you have timed them.

Then play the song and check. The word being sung lights up in the **Preview**. Click any word that is off: the **Edit** panel opens with the tools to fix it. Click **Export** when you are happy.

The steps only guide you. You can ignore them and use the other panels in any order. YouTube links also need the AI download, so a link you add before that waits and then downloads by itself.

### Video quality for links

When you paste a link you can pick a **Video quality**, from **144p** to **Max**. It only changes the picture. The sound is always the best available, so AI times the words just as well at 144p. If the video doesn't have the quality you picked, you get the nearest one.

### If a download fails

YouTube sometimes refuses a download for a short while. TuneText tries several times by itself. If it still fails, click **Try again** after a few minutes, or use a song file from your computer.

## Pick a quality

| Quality | Use it when |
| --- | --- |
| **Fast** | You want a quick first try, or your computer is slow |
| **Balanced** | Most songs. This is the normal choice |
| **Best** | The singing is hard to follow and you can wait longer |

The first use of each quality downloads a little more.

While AI works, the lyrics are locked so nothing gets overwritten. You can still play the song, and you can cancel at any time. If you don't like the result, press **Ctrl+Z** to get your old timing back.

## Fix the timing

Three tools above the timeline do everything:

| Tool | Key | What it does |
| --- | --- | --- |
| **Select** | V | Move a line or word, or drag its edge to change its start or end |
| **Shift** | A | Move a line and everything after it |
| **Split** | C | Cut a line in two, at the gap between words closest to where you click |

- **Timing problems** are shown at the bottom and in the Lyrics panel. Press **N** to go to the next one. The **Edit** panel suggests a fix.
- **Only a few lines are wrong?** Click the first, hold **Shift** and click the last, then choose **Time these lines again**.
- **See the whole song:** click **Whole song** above the timeline. It works for songs of any length. Zoomed out that far, words are one block: zoom in to move them.
- **Type an exact time:** select a line or word and type its **Start** or **End** in the Edit panel, such as `28.5` or `0:28.5`, then press Enter. A new start moves a line with all its words. Esc puts the old value back.
- **Set start here** starts the word at the current position in the song. If you right-click a word on the timeline, it starts where you clicked.
- **Split at a word:** right-click the word in the Lyrics panel and choose **Split line before this word**.
- **Several lines at once:** click the first, hold **Shift** and click the last, then right-click to delete them or mark them as background vocals.
- **A pause between two words:** select the first word and choose **Add pause** in the Edit panel.
- **Background vocals:** put them in brackets when you add lyrics. See below.

### Files and pasted text

- Headings such as `[Chorus]` are left out, because nobody sings them. TuneText tells you which.
- In an `.lrc` file, lines without a time are kept as **Not timed**.
- Old text files don't say how their accented letters are written. TuneText goes by the language of the song and asks you to check them.
- A file without lyrics, or with a mistake in it, never replaces what you have.

### Background vocals

TuneText reads words in brackets as background vocals when you add lyrics:

| You add | You get |
| --- | --- |
| `word word word (word word)` | A main line, and a background line `(word word)` |
| `(word word word)` | A background line |

Each part has its own times, so they can overlap.

- **Lyrics you added before:** choose **Edit > Separate background vocals**. Undo brings the old lines back.
- **One line is wrong:** select it and choose **Main vocal** or **Background vocal** in the Edit panel.
- **Brackets in the middle**, like `word (word) word`, stay in the main line. So do repeat marks like `(x2)`.

### Time words by hand

Choose **Do it myself** in the **Steps** panel, or select any word. Press **Space** to play the song, then **T** each time a word starts. TuneText moves to the next word for you. Hold **T** for as long as the word is sung to set its end too.

If your words always land a little late, open **Edit > Fix audio delay** and tap along with the clicks. Bluetooth headphones often need this.

### Unplaced words

An unplaced word is in the lyrics but has no time yet. It waits in the **Unplaced** row of the timeline. Drag it into place, or select it and choose **Place word here**.

If you export while words are unplaced, TuneText asks first. You can go to them, or let it estimate their times in the exported file.

## Export

| File | What you get |
| --- | --- |
| **TuneText (.yaml)** | Every line and every word with its start and end. Background vocals are separate lines, marked `role: bg` |
| **LRCLIB (.yaml)** | The same times in the format LRCLIB uses. Background vocals are in brackets, back on their main line where they fit |
| **.md** | The song title, then each line with its start and end. Easy to read |
| **.txt** | Only the words |

After an export, **Show in folder** opens the place where the file is.

If lyrics, lines or words have no real times yet, TuneText asks before it exports. You can time them first, or export guessed times on purpose. **Words only (.txt)** never needs times. The title, artist, album and length in the file are the ones you see in the project.

A line in the `.yaml` file looks like this. Times are in milliseconds, so `12400` is 12.4 seconds.

```yaml
- text: Hello world
  start_ms: 12400
  end_ms: 14200
  words:
    - { text: "Hello ", start_ms: 12400, end_ms: 13100 }
    - { text: "world", start_ms: 13100, end_ms: 14200 }
```

The real file puts each value on its own line, but it means the same. For all the details, and for the files you can bring in, see the [lyric file format](LYRIC_IMPORT_FORMAT.md).

## Keys worth knowing

| Key | What it does |
| --- | --- |
| Space | Play or pause |
| ↑ / ↓ | Previous or next line |
| Ctrl+← / Ctrl+→ | Previous or next word |
| T | Start the word here |
| P | Play only the selected word or line |
| N | Next timing problem |
| Delete | Take the time off the selected word, or delete the selected line |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo |
| Ctrl+S | Save |
| ? | Show every key |

## Long songs

Songs of any length and thousands of lines work. A song longer than 10 minutes plays straight from its file. When you choose **Vocals** or **Both** for such a song, they need a few seconds to load.

## Change the name of a song

Click the title at the top of the window and type a new one. On the home screen, point at a project and click the pencil.

## Saving

TuneText saves by itself a moment after each change. The top of the window shows **Saved**, **Unsaved** or **Not saved**. You can still press Ctrl+S whenever you like.

- **Not saved** means the last changes could not be written, for example because the disk is full. TuneText keeps trying. If you leave the project in the meantime, it asks first instead of losing your work.
- **File > Save history** has earlier versions of your lyrics. After you restore one, Undo brings back what you had.
- Lyrics you typed in **Add lyrics** but did not add yet stay there, even after a restart.
- If you close TuneText while a song downloads, the download starts again next time.

## If something goes wrong

- **"Song file not found".** The song was moved or renamed. Choose **File > Choose song file** and show TuneText where it is.
- **AI isn't set up.** Click **AI needs setup** at the top right.
- **A YouTube download fails.** YouTube sometimes blocks downloads. Use a song file from your computer instead.
- **A damaged project file.** TuneText opens the last good version by itself and tells you. The damaged file stays in the project folder with `.damaged` at the end of its name.
- **You lost something.** Open **File > Save history** and restore an earlier version.
- **A panel is gone.** Choose it in the **Window** menu, and it comes back in its place. **Window > Reset layout** puts everything back.

Your projects are in `Documents\TuneText Projects`. Songs you pick from your computer stay where they are. AI runs on your computer, so your songs are not uploaded anywhere.
