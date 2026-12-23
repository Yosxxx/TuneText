# TuneText user guide

TuneText times song lyrics. You give it a song and the words, and it gives you a file that says when every line and every word starts and ends.

## Make your first timed lyrics

1. **Start a project.** Click **New project** and choose a song or video from your computer, or paste a YouTube link. Link downloads need step 3, so a link you add early waits and then downloads by itself. A progress bar shows at the bottom right. TuneText then asks if you want to sync right away. **Sync now** walks you through the next steps and starts by itself when everything is ready. **Not now** just opens your project.
2. **Add the lyrics.** Click **Add lyrics**, then paste the words, open a file, or search online.
3. **Set up AI.** You do this once. Click **Set up AI** and leave it to download. It is several gigabytes.
4. **Sync.** In the **Sync** panel, pick the language and an AI quality, then click **Sync with AI**. The button turns on once the song and the words are in.
5. **Check it.** Play the song. The word being sung lights up in the **Preview**. Fix anything that is off.
6. **Export.** Click **Export** at the top right.

There are two ways to time the words: **Sync with AI** does it for you, and **Time by hand** lets you do it yourself. See [Time words by hand](#time-words-by-hand). AI doesn't write the lyrics. You add the words first either way.

### Video quality for links

When you paste a link you can pick a **Video quality**, from **144p** to **Max**. It only changes the picture. The sound is always the best available, so syncing works just as well at 144p. If the video doesn't have the quality you picked, you get the nearest one.

## Pick a quality

| Quality | Use it when |
| --- | --- |
| **Fast** | You want a quick first try, or your computer is slow |
| **Balanced** | Most songs. This is the normal choice |
| **Best** | The singing is hard to follow and you can wait longer |

The first sync at each quality downloads a little more.

While a sync runs, the lyrics are locked so nothing gets overwritten. You can still play the song, and you can cancel at any time. If you don't like the result, press **Ctrl+Z** to get your old timing back.

## Fix the timing

Three tools do everything on the timeline:

| Tool | Key | What it does |
| --- | --- | --- |
| **Select** | V | Move a line or word, or drag its edge to change its start or end |
| **Shift** | A | Move a line and everything after it |
| **Split** | C | Cut a line in two |

- **Timing problems** are shown at the bottom and in the Lyrics panel. Press **N** to go to the next one. The **Edit** panel suggests a fix.
- **Only a few lines are wrong?** Click the first, hold **Shift** and click the last, then choose **Sync these lines again**.
- **A pause between two words:** select the first word and choose **Add pause** in the Edit panel.
- **Background vocals:** put them in brackets when you add lyrics. See below.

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

Click **Time by hand** in the **Sync** panel, or select any word. Press **Space** to play the song, then **T** each time a word starts. TuneText moves to the next word for you. Hold **T** for as long as the word is sung to set its end too.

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
| T | Start the word here |
| P | Play only the selected word or line |
| N | Next timing problem |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo |
| Ctrl+S | Save |
| ? | Show every key |

## If something goes wrong

- **"Song file not found".** The song was moved or renamed. Choose **File > Choose song file** and show TuneText where it is.
- **Sync says AI isn't set up.** Click **AI needs setup** at the top right.
- **A YouTube download fails.** YouTube sometimes blocks downloads. Use a song file from your computer instead.
- **You lost something.** Open **File > Save history** and restore an earlier version.
- **The panels are a mess.** Choose **Window > Reset layout**.

Your projects are in `Documents\TuneText Projects`. Songs you pick from your computer stay where they are. Syncing runs on your computer, so your songs are not uploaded anywhere.
