use regex::Regex;
use serde::{Deserialize, Deserializer, Serialize};
use std::sync::OnceLock;

pub const FORMAT_VERSION: &str = "1.0";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SongMeta {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub language: String,
}

/// Times are whole milliseconds here, but files from other tools may say `1000.5`.
fn read_ms<'de, D: Deserializer<'de>>(deserializer: D) -> Result<u64, D::Error> {
    let ms = f64::deserialize(deserializer)?;
    if ms.is_finite() && ms >= 0.0 {
        Ok(ms.round() as u64)
    } else {
        Err(serde::de::Error::custom("a time cannot be negative"))
    }
}

fn read_optional_ms<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<u64>, D::Error> {
    #[derive(Deserialize)]
    struct Ms(#[serde(deserialize_with = "read_ms")] u64);
    Ok(Option::<Ms>::deserialize(deserializer)?.map(|ms| ms.0))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Word {
    pub text: String,
    #[serde(deserialize_with = "read_ms")]
    pub start_ms: u64,
    #[serde(
        default,
        deserialize_with = "read_optional_ms",
        skip_serializing_if = "Option::is_none"
    )]
    pub end_ms: Option<u64>,
    #[serde(rename = "_parked", default, skip_serializing_if = "Option::is_none")]
    pub parked: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Line {
    pub text: String,
    #[serde(deserialize_with = "read_ms")]
    pub start_ms: u64,
    /// LRCLIB files may leave this out. `parse_yaml` then fills it in.
    #[serde(default, deserialize_with = "read_ms")]
    pub end_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    /// `previous` or `next`: this background part was written on that main line.
    #[serde(rename = "_shares_line", default, skip_serializing_if = "Option::is_none")]
    pub shares_line: Option<String>,
    /// The line times are only spread over the song, nobody has timed this line yet. Saved, never
    /// exported.
    #[serde(rename = "_untimed", default, skip_serializing_if = "Option::is_none")]
    pub untimed: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub words: Option<Vec<Word>>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LyricsMetadata {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default, deserialize_with = "read_ms")]
    pub duration_ms: u64,
    #[serde(default)]
    pub instrumental: bool,
    #[serde(default)]
    pub language: String,
}

fn default_version() -> String {
    FORMAT_VERSION.to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LyricsDoc {
    #[serde(default = "default_version")]
    pub version: String,
    #[serde(default)]
    pub metadata: LyricsMetadata,
    #[serde(default)]
    pub lines: Vec<Line>,
}

impl LyricsDoc {
    /// True when every line with text has times for all its words.
    pub fn is_timed(&self) -> bool {
        !self.lines.is_empty()
            && self.lines.iter().filter(|l| !l.text.trim().is_empty()).all(|l| {
                l.words
                    .as_ref()
                    .is_some_and(|w| !w.is_empty() && w.iter().all(|w| w.parked != Some(true)))
            })
    }
}

impl Default for LyricsDoc {
    fn default() -> Self {
        Self {
            version: FORMAT_VERSION.to_string(),
            metadata: LyricsMetadata::default(),
            lines: Vec::new(),
        }
    }
}

pub fn metadata_from_meta(meta: &SongMeta, duration_ms: u64) -> LyricsMetadata {
    LyricsMetadata {
        title: meta.title.clone(),
        artist: meta.artist.clone(),
        album: meta.album.clone(),
        duration_ms,
        instrumental: false,
        language: meta.language.clone(),
    }
}

pub fn new_doc(lines: Vec<Line>, meta: &SongMeta, duration_ms: u64) -> LyricsDoc {
    LyricsDoc {
        version: FORMAT_VERSION.to_string(),
        metadata: metadata_from_meta(meta, duration_ms),
        lines,
    }
}

/// Start of the next placed word after `idx`, or the line end when `idx` is the last one.
fn natural_word_end(words: &[Word], idx: usize, line_end_ms: u64) -> u64 {
    words[idx + 1..]
        .iter()
        .find(|w| w.parked != Some(true))
        .map(|w| w.start_ms)
        .unwrap_or(line_end_ms)
}

pub fn parse_yaml(yaml_str: &str) -> Result<LyricsDoc, String> {
    let mut doc: LyricsDoc =
        serde_yaml::from_str(yaml_str).map_err(|e| format!("Invalid lyrics YAML: {e}"))?;
    if doc.version.is_empty() {
        doc.version = FORMAT_VERSION.to_string();
    }
    for i in 0..doc.lines.len() {
        if doc.lines[i].end_ms == 0 {
            let start = doc.lines[i].start_ms;
            let next = doc.lines.get(i + 1).map(|l| l.start_ms).filter(|n| *n > start);
            doc.lines[i].end_ms = next.unwrap_or(start.saturating_add(4000));
        }
    }
    // Exported files give every word an end. When that end is just where the next word starts,
    // drop it so the two words stay joined in the editor. Real pauses are kept.
    for line in &mut doc.lines {
        if let Some(words) = &mut line.words {
            for i in 0..words.len() {
                if words[i].end_ms == Some(natural_word_end(words, i, line.end_ms)) {
                    words[i].end_ms = None;
                }
            }
        }
    }
    Ok(doc)
}

/// Read a YAML file the user opened, with errors a user can act on.
fn doc_from_yaml(text: &str, meta: &SongMeta, duration_ms: u64) -> Result<LyricsDoc, String> {
    /// LRCLIB files without times only have the words, as one text.
    #[derive(Default, Deserialize)]
    struct PlainOnly {
        #[serde(default)]
        plain: String,
    }

    if let Err(e) = serde_yaml::from_str::<LyricsDoc>(text) {
        return Err(match e.location() {
            Some(at) => format!(
                "TuneText can't read line {} of this file. Your lyrics were not changed.",
                at.line()
            ),
            None => "TuneText can't read this file. Your lyrics were not changed.".to_string(),
        });
    }
    let doc = parse_yaml(text)?;
    if doc.lines.is_empty() {
        let plain = serde_yaml::from_str::<PlainOnly>(text).unwrap_or_default().plain;
        return Ok(doc_from_plain(&plain, meta, duration_ms));
    }
    Ok(doc)
}

/// Lyrics from a file or from pasted text. `kind` is `yaml`, `lrc` or `txt`.
pub fn import_lyrics(
    kind: &str,
    text: &str,
    meta: &SongMeta,
    duration_ms: u64,
) -> Result<LyricsDoc, String> {
    let mut doc = match kind {
        "yaml" => doc_from_yaml(text, meta, duration_ms)?,
        "lrc" => doc_from_lrc(text, meta, duration_ms)?,
        "txt" => doc_from_plain(text, meta, duration_ms),
        other => return Err(format!("Unsupported lyrics import kind: {other}")),
    };
    if doc.lines.iter().all(|l| l.text.trim().is_empty()) {
        return Err("There are no lyrics in it. Your lyrics were not changed.".to_string());
    }

    let details = &mut doc.metadata;
    if details.duration_ms == 0 {
        details.duration_ms = duration_ms;
    }
    for (value, from_project) in [
        (&mut details.title, &meta.title),
        (&mut details.artist, &meta.artist),
        (&mut details.album, &meta.album),
        (&mut details.language, &meta.language),
    ] {
        if value.trim().is_empty() {
            value.clone_from(from_project);
        }
    }
    Ok(doc)
}

/// YAML used for saved projects and save history. Word ends are only stored for real pauses.
pub fn dump_yaml(doc: &LyricsDoc) -> Result<String, String> {
    let mut cleaned = doc.clone();
    if cleaned.version.is_empty() {
        cleaned.version = FORMAT_VERSION.to_string();
    }

    for line in &mut cleaned.lines {
        if let Some(words) = &mut line.words {
            if words.is_empty() {
                line.words = None;
            } else {
                for w in words.iter_mut() {
                    if w.parked == Some(false) {
                        w.parked = None;
                    }
                }
            }
        }
    }

    serde_yaml::to_string(&cleaned).map_err(|e| format!("Failed to write YAML: {e}"))
}

/// YAML that users export: every line and every word has both a start and an end.
pub fn export_yaml(doc: &LyricsDoc) -> Result<String, String> {
    let mut out = doc.clone();
    for line in &mut out.lines {
        line.shares_line = None;
        line.untimed = None;
        if let Some(words) = &mut line.words {
            for i in 0..words.len() {
                let natural = natural_word_end(words, i, line.end_ms);
                let start = words[i].start_ms;
                let end = words[i].end_ms.filter(|e| *e > start).unwrap_or(natural);
                words[i].end_ms = Some(end.max(start));
            }
            for w in words.iter_mut() {
                w.parked = None;
            }
        }
    }
    dump_yaml(&out)
}

fn format_md_time(ms: u64) -> String {
    format!("{:02}:{:02}.{:03}", ms / 60_000, (ms % 60_000) / 1_000, ms % 1_000)
}

fn escape_md(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.trim().chars() {
        if matches!(c, '\\' | '*' | '_' | '`' | '[' | ']' | '<' | '#') {
            out.push('\\');
        }
        out.push(if c == '\n' || c == '\r' { ' ' } else { c });
    }
    out
}

/// Markdown export: song title, then each line with its start and end time.
pub fn to_md(doc: &LyricsDoc) -> String {
    let title = match doc.metadata.title.trim() {
        "" => "Untitled song",
        t => t,
    };
    let mut out = format!("# {}\n", escape_md(title));

    let credits: Vec<String> = [&doc.metadata.artist, &doc.metadata.album]
        .into_iter()
        .filter(|s| !s.trim().is_empty())
        .map(|s| escape_md(s))
        .collect();
    if !credits.is_empty() {
        out.push_str(&format!("\n{}\n", credits.join(" · ")));
    }

    let mut wrote_line = false;
    for line in doc.lines.iter().filter(|l| !l.text.trim().is_empty()) {
        if !wrote_line {
            out.push('\n');
            wrote_line = true;
        }
        let note = if line.role.as_deref() == Some("bg") {
            " *(background vocal)*"
        } else {
            ""
        };
        out.push_str(&format!(
            "- `{} – {}` {}{note}\n",
            format_md_time(line.start_ms),
            format_md_time(line.end_ms),
            escape_md(&line.text)
        ));
    }
    out
}

fn lrc_stamp_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[(\d+):(\d+(?:[.:]\d+)?)\]").unwrap())
}

fn lrc_any_bracket_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[[^\]]*\]").unwrap())
}

fn elrc_word_stamp_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<(\d+):(\d+(?:[.:]\d+)?)>").unwrap())
}

fn parse_mm_ss(minutes: &str, seconds: &str) -> u64 {
    let m: f64 = minutes.parse().unwrap_or(0.0);
    // Some tools write 00:05:20 for 5.20 seconds.
    let s: f64 = seconds.replace(':', ".").parse().unwrap_or(0.0);
    ((m * 60.0 + s) * 1000.0).round().max(0.0) as u64
}

/// One lyric line of an LRC file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LrcLine {
    pub start_ms: u64,
    /// Empty for a stamp without words: it marks where the line before it ends.
    pub text: String,
    /// The file gives this line no time, so `start_ms` is only its place between the others.
    pub untimed: bool,
}

/// `[offset:+500]` moves every line 0.5 seconds earlier, a negative number moves them later.
fn lrc_offset_ms(text: &str) -> i64 {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?im)^\s*\[offset:\s*([+-]?\d+)\s*\]").unwrap())
        .captures(text)
        .and_then(|cap| cap[1].parse().ok())
        .unwrap_or(0)
}

/// Parse line-level or enhanced LRC, sorted by time.
/// A line may carry multiple `[mm:ss.xx]` timestamps (repeated choruses).
pub fn parse_lrc(text: &str) -> Vec<LrcLine> {
    let stamp_re = lrc_stamp_re();
    let strip_re = lrc_any_bracket_re();
    let mut out: Vec<LrcLine> = Vec::new();
    // Lines without a time wait here until the next time is known.
    let mut waiting: Vec<String> = Vec::new();
    let mut last_stamp: Option<u64> = None;

    for raw in text.lines() {
        let stamps: Vec<u64> = stamp_re
            .captures_iter(raw)
            .map(|cap| parse_mm_ss(&cap[1], &cap[2]))
            .collect();
        // Also removes tags such as [ar:Artist] and headings such as [Chorus].
        let body = strip_re.replace_all(raw, "").trim().to_string();
        let Some(&first) = stamps.first() else {
            if !body.is_empty() {
                waiting.push(body);
            }
            continue;
        };
        place_between(&mut out, &mut waiting, last_stamp, Some(first));
        last_stamp = Some(first);
        out.extend(stamps.into_iter().map(|start_ms| LrcLine {
            start_ms,
            text: body.clone(),
            untimed: false,
        }));
    }
    if last_stamp.is_some() {
        place_between(&mut out, &mut waiting, last_stamp, None);
    }

    out.sort_by_key(|line| line.start_ms);
    out
}

/// Spread lines without a time over the space between the times around them.
fn place_between(
    out: &mut Vec<LrcLine>,
    waiting: &mut Vec<String>,
    after: Option<u64>,
    before: Option<u64>,
) {
    let count = waiting.len() as u64;
    let from = after.unwrap_or(0);
    let to = before.filter(|ms| *ms > from).unwrap_or(from + (count + 1) * 4000);
    for (i, text) in waiting.drain(..).enumerate() {
        out.push(LrcLine {
            start_ms: from + (to - from) * (i as u64 + 1) / (count + 1),
            text,
            untimed: true,
        });
    }
}

/// Parse enhanced word tags `<mm:ss.xx>word` inside a line body.
/// Returns `(plain_line_text, Some(words))` if `<mm:ss.xx>` tokens exist, else `(body, None)`.
fn parse_enhanced_body(body: &str, line_start_ms: u64, line_end_ms: u64) -> (String, Option<Vec<Word>>, u64) {
    let re = elrc_word_stamp_re();
    let matches: Vec<(usize, usize, u64)> = re
        .captures_iter(body)
        .map(|cap| {
            let m = cap.get(0).unwrap();
            let ms = parse_mm_ss(&cap[1], &cap[2]);
            (m.start(), m.end(), ms)
        })
        .collect();

    if matches.is_empty() {
        return (body.to_string(), None, line_end_ms);
    }

    let mut words: Vec<Word> = Vec::new();
    let mut effective_end_ms = line_end_ms;

    // Handle any text before the first `<mm:ss.xx>` tag (rare, but valid in some ELRC files).
    let prefix = &body[..matches[0].0];
    if !prefix.trim().is_empty() {
        words.push(Word {
            text: prefix.trim_start().to_string(),
            start_ms: line_start_ms,
            end_ms: None,
            parked: None,
        });
    }

    for (idx, &(_, end_idx, ts)) in matches.iter().enumerate() {
        let next_start_idx = if idx + 1 < matches.len() {
            matches[idx + 1].0
        } else {
            body.len()
        };
        let chunk = &body[end_idx..next_start_idx];

        if chunk.trim().is_empty() {
            // Explicit silence / breath-gap token `<mm:ss.xx>`
            if let Some(prev) = words.last_mut() {
                if ts > prev.start_ms {
                    let is_last_tag = idx + 1 == matches.len();
                    if is_last_tag && ts >= effective_end_ms {
                        effective_end_ms = ts;
                    } else {
                        prev.end_ms = Some(ts);
                    }
                }
                // Preserve a space separator if the previous word didn't have trailing whitespace
                // and there's another word coming after this gap token.
                if idx + 1 < matches.len() && !chunk.is_empty() && !prev.text.ends_with(char::is_whitespace) {
                    prev.text.push(' ');
                }
            }
        } else {
            // The space between two words belongs to the first one, wherever the file has it.
            if let Some(prev) = words.last_mut() {
                if chunk.starts_with(char::is_whitespace) && !prev.text.ends_with(' ') {
                    prev.text.push(' ');
                }
            }
            let word = chunk.trim();
            let space = if chunk.ends_with(char::is_whitespace) { " " } else { "" };
            words.push(Word {
                text: format!("{word}{space}"),
                start_ms: ts,
                end_ms: None,
                parked: None,
            });
        }
    }

    // Trim trailing whitespace on the final word (lyricsfile convention: all words except last keep trailing space)
    if let Some(last) = words.last_mut() {
        let trimmed = last.text.trim_end().to_string();
        last.text = trimmed;
    }

    let plain: String = words.iter().map(|w| w.text.as_str()).collect::<String>().trim().to_string();
    if words.is_empty() {
        (plain, None, effective_end_ms)
    } else {
        (plain, Some(words), effective_end_ms)
    }
}

fn doc_from_timed(entries: &[LrcLine], meta: &SongMeta, duration_ms: u64) -> LyricsDoc {
    let mut lines: Vec<Line> = Vec::new();

    for (i, entry) in entries.iter().enumerate() {
        let (start, body) = (&entry.start_ms, &entry.text);
        if body.is_empty() {
            continue; // silence/gap marker
        }
        // A line without a time must not cut a timed one short.
        let next = entries[i + 1..].iter().find(|n| entry.untimed || !n.untimed);
        let mut end = match next {
            None => start.saturating_add(4000),
            Some(n) if n.text.is_empty() => n.start_ms,
            Some(n) => n.start_ms.saturating_sub(50),
        };
        if duration_ms > 0 {
            end = end.min(duration_ms);
        }
        end = end.max(start.saturating_add(200));

        let (plain_text, words, effective_end) = parse_enhanced_body(body, *start, end);
        if plain_text.is_empty() {
            continue;
        }
        lines.push(Line {
            text: plain_text,
            start_ms: *start,
            end_ms: effective_end.max(start.saturating_add(200)),
            role: None,
            shares_line: None,
            untimed: entry.untimed.then_some(true),
            words,
        });
    }

    new_doc(lines, meta, duration_ms)
}

pub fn doc_from_lrc(text: &str, meta: &SongMeta, duration_ms: u64) -> Result<LyricsDoc, String> {
    let entries = parse_lrc(text);
    if entries.is_empty() && !text.trim().is_empty() {
        return Err("There are no times such as [00:12.50] in it.".to_string());
    }
    let mut doc = doc_from_timed(&entries, meta, duration_ms);
    let offset = lrc_offset_ms(text);
    let moved = |ms: u64| ms.saturating_add_signed(-offset);
    for line in &mut doc.lines {
        line.start_ms = moved(line.start_ms);
        line.end_ms = moved(line.end_ms);
        for word in line.words.iter_mut().flatten() {
            word.start_ms = moved(word.start_ms);
            word.end_ms = word.end_ms.map(moved);
        }
    }
    Ok(doc)
}

pub fn lyric_lines(text: &str) -> Vec<String> {
    text.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(str::to_string)
        .collect()
}

pub fn doc_from_plain(text: &str, meta: &SongMeta, duration_ms: u64) -> LyricsDoc {
    let texts = lyric_lines(text);
    let count = texts.len().max(1);
    let total = if duration_ms > 0 {
        duration_ms as f64
    } else {
        3000.0 * count as f64
    };
    let first = total * 0.08;
    let step = (total * 0.8) / count as f64;

    let entries: Vec<LrcLine> = texts
        .into_iter()
        .enumerate()
        .map(|(i, text)| LrcLine {
            start_ms: (first + i as f64 * step).round() as u64,
            text,
            untimed: true,
        })
        .collect();

    doc_from_timed(&entries, meta, duration_ms)
}

/// Plain text export: one line per lyric line.
pub fn to_txt(doc: &LyricsDoc) -> String {
    if doc.lines.is_empty() {
        return String::new();
    }
    let lines: Vec<&str> = doc.lines.iter().map(|l| l.text.as_str()).collect();
    format!("{}\n", lines.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_doc() -> LyricsDoc {
        LyricsDoc {
            version: "1.0".to_string(),
            metadata: LyricsMetadata {
                title: "Test Song".to_string(),
                artist: "Test Artist".to_string(),
                album: "Test Album".to_string(),
                duration_ms: 30000,
                instrumental: false,
                language: "en".to_string(),
            },
            lines: vec![
                Line {
                    text: "Hello world".to_string(),
                    start_ms: 1000,
                    end_ms: 3500,
                    role: None,
                    shares_line: None,
                    untimed: None,
                    words: Some(vec![
                        Word {
                            text: "Hello ".to_string(),
                            start_ms: 1000,
                            end_ms: Some(1800),
                            parked: None,
                        },
                        Word {
                            text: "world".to_string(),
                            start_ms: 2500,
                            end_ms: None,
                            parked: None,
                        },
                    ]),
                },
                Line {
                    text: "(yeah yeah)".to_string(),
                    start_ms: 3000,
                    end_ms: 4200,
                    role: Some("bg".to_string()),
                    shares_line: None,
                    untimed: None,
                    words: Some(vec![
                        Word {
                            text: "(yeah ".to_string(),
                            start_ms: 3000,
                            end_ms: None,
                            parked: None,
                        },
                        Word {
                            text: "yeah)".to_string(),
                            start_ms: 3600,
                            end_ms: None,
                            parked: Some(true),
                        },
                    ]),
                },
                Line {
                    text: "After instrumental".to_string(),
                    start_ms: 8000,
                    end_ms: 10000,
                    role: None,
                    shares_line: None,
                    untimed: None,
                    words: None,
                },
            ],
        }
    }

    #[test]
    fn opens_lrclib_files_without_line_ends() {
        let doc = parse_yaml(
            "version: '1.0'\nmetadata:\n  title: T\n  offset_ms: 0\nlines:\n- text: One (two)\n  start_ms: 1000\n- text: Three\n  start_ms: 3000\nplain: |\n  One (two)\n",
        )
        .unwrap();
        assert_eq!(doc.lines[0].end_ms, 3000);
        assert_eq!(doc.lines[1].end_ms, 7000);
    }

    #[test]
    fn shared_line_marker_is_saved_but_never_exported() {
        let mut doc = sample_doc();
        doc.lines[1].shares_line = Some("previous".to_string());
        let saved = dump_yaml(&doc).unwrap();
        assert!(saved.contains("_shares_line: previous"));
        assert_eq!(parse_yaml(&saved).unwrap().lines[1].shares_line.as_deref(), Some("previous"));
        assert!(!export_yaml(&doc).unwrap().contains("_shares_line"));
    }

    #[test]
    fn plain_lyrics_say_that_their_times_are_guesses() {
        let meta = SongMeta::default();
        let plain = doc_from_plain("one two\nthree", &meta, 60_000);
        assert!(plain.lines.iter().all(|l| l.untimed == Some(true)));
        assert!(!plain.is_timed());
        let saved = dump_yaml(&plain).unwrap();
        assert_eq!(parse_yaml(&saved).unwrap(), plain);
        assert!(!export_yaml(&plain).unwrap().contains("_untimed"));

        let lrc = doc_from_lrc("[00:01.00]one two", &meta, 60_000).unwrap();
        assert_eq!(lrc.lines[0].untimed, None);
        assert!(!lrc.is_timed(), "the words still have no times");
        let mut timed = lrc;
        timed.lines[0].words = Some(vec![Word {
            text: "one two".to_string(),
            start_ms: 1000,
            end_ms: None,
            parked: None,
        }]);
        assert!(timed.is_timed());
    }

    #[test]
    fn saved_yaml_keeps_pauses_roles_and_unplaced_words() {
        let saved = dump_yaml(&sample_doc()).unwrap();
        assert!(saved.contains("role: bg"));
        let parsed = parse_yaml(&saved).unwrap();
        assert_eq!(parsed, sample_doc());
    }

    #[test]
    fn exported_yaml_gives_every_word_a_start_and_end() {
        let yaml = export_yaml(&sample_doc()).unwrap();
        assert!(!yaml.contains("_parked"));
        assert!(yaml.contains("role: bg"));

        let raw: LyricsDoc = serde_yaml::from_str(&yaml).unwrap();
        let lead = raw.lines[0].words.as_ref().unwrap();
        assert_eq!(lead[0].end_ms, Some(1800)); // real pause is kept
        assert_eq!(lead[1].end_ms, Some(3500)); // last word ends with its line
        for line in &raw.lines {
            for w in line.words.as_deref().unwrap_or(&[]) {
                assert!(w.end_ms.unwrap() >= w.start_ms);
            }
        }
    }

    #[test]
    fn importing_an_exported_yaml_keeps_words_joined() {
        let mut doc = sample_doc();
        doc.lines[1].words.as_mut().unwrap()[1].parked = None;
        let back = parse_yaml(&export_yaml(&doc).unwrap()).unwrap();
        assert_eq!(back, doc);
    }

    #[test]
    fn markdown_has_title_and_line_times() {
        let md = to_md(&sample_doc());
        assert!(md.starts_with("# Test Song\n\nTest Artist · Test Album\n\n"));
        assert!(md.contains("- `00:01.000 – 00:03.500` Hello world\n"));
        assert!(md.contains("(yeah yeah) *(background vocal)*\n"));

        let mut plain = LyricsDoc::default();
        assert_eq!(to_md(&plain), "# Untitled song\n");
        plain.metadata.title = "f**k_it".to_string();
        assert_eq!(to_md(&plain), "# f\\*\\*k\\_it\n");
    }

    #[test]
    fn lrc_import_uses_empty_stamps_as_line_ends() {
        let lrc = "[00:01.00] Line one\n[00:02.00]\n[00:05.00] Line two\n[00:07.00] Line three\n[00:09.00]\n";
        let parsed = doc_from_lrc(lrc, &SongMeta::default(), 20000).unwrap();
        assert_eq!(parsed.lines.len(), 3);
        assert_eq!((parsed.lines[0].start_ms, parsed.lines[0].end_ms), (1000, 2000));
        assert_eq!((parsed.lines[1].start_ms, parsed.lines[1].end_ms), (5000, 6950));
        assert_eq!((parsed.lines[2].start_ms, parsed.lines[2].end_ms), (7000, 9000));
    }

    #[test]
    fn enhanced_lrc_import_reads_words_and_pauses() {
        let elrc = "[00:12.40] <00:12.40>Hello <00:13.10> <00:14.20>world <00:14.90>again\n[00:15.80]\n";
        let parsed = doc_from_lrc(elrc, &SongMeta::default(), 20000).unwrap();
        let line = &parsed.lines[0];
        assert_eq!(line.text, "Hello world again");
        assert_eq!((line.start_ms, line.end_ms), (12400, 15800));
        let words = line.words.as_ref().unwrap();
        assert_eq!(words.len(), 3);
        assert_eq!((words[0].start_ms, words[0].end_ms), (12400, Some(13100)));
        assert_eq!((words[1].start_ms, words[1].end_ms), (14200, None));
        assert_eq!((words[2].start_ms, words[2].end_ms), (14900, None));
    }

    #[test]
    fn parse_lrc_multiple_timestamps_per_line() {
        let raw = "[00:10.00][00:30.50] Repeated chorus\n[00:15.00]\n[00:35.50]\n";
        let pairs: Vec<(u64, String)> =
            parse_lrc(raw).into_iter().map(|l| (l.start_ms, l.text)).collect();
        assert_eq!(pairs.len(), 4);
        assert_eq!(pairs[0], (10000, "Repeated chorus".to_string()));
        assert_eq!(pairs[1], (15000, "".to_string()));
        assert_eq!(pairs[2], (30500, "Repeated chorus".to_string()));
        assert_eq!(pairs[3], (35500, "".to_string()));
    }

    #[test]
    fn plain_lyrics_and_to_txt() {
        let doc = doc_from_plain("First line\n\nSecond line\n", &SongMeta::default(), 10000);
        assert_eq!(doc.lines.len(), 2);
        assert!(doc.lines[0].start_ms < doc.lines[1].start_ms);
        assert_eq!(to_txt(&doc), "First line\nSecond line\n");
    }

    fn import(kind: &str, text: &str) -> Result<LyricsDoc, String> {
        import_lyrics(kind, text, &SongMeta::default(), 60_000)
    }

    #[test]
    fn a_yaml_file_that_makes_no_sense_changes_nothing() {
        let other_layout = import("yaml", "title: Song\nlyrics:\n- one\n").unwrap_err();
        assert!(other_layout.contains("no lyrics"), "{other_layout}");
        let broken = import("yaml", "lines:\n- text: One\n  start_ms: soon\n").unwrap_err();
        assert!(broken.contains("line 3"), "{broken}");
        assert!(!broken.contains("invalid type"), "{broken}");
        assert!(import("yaml", "lines:\n- text: One\n  start_ms: -5\n").is_err());
        assert!(import("txt", " \n").is_err());

        // Times with decimals are fine, and so are LRCLIB files that only have the words.
        let decimals = import(
            "yaml",
            "lines:\n- text: One\n  start_ms: 1000.5\n  end_ms: 2000\n  words:\n  - text: One\n    start_ms: 1000.4\n    end_ms: 1500.6\n",
        )
        .unwrap();
        let word = &decimals.lines[0].words.as_ref().unwrap()[0];
        assert_eq!((decimals.lines[0].start_ms, word.start_ms, word.end_ms), (1001, 1000, Some(1501)));
        let plain = import("yaml", "version: '1.0'\nlines: []\nplain: |\n  One\n  Two\n").unwrap();
        assert_eq!(plain.lines.len(), 2);
        assert_eq!(plain.lines[0].untimed, Some(true));
    }

    #[test]
    fn lrc_keeps_lines_without_a_time() {
        let doc = import(
            "lrc",
            "[ar:Someone]\n[Verse 1]\nBefore\n[00:10.00]One\nIn between\n[00:20.00]Two\nLast\n",
        )
        .unwrap();
        let lines: Vec<(&str, u64, u64, bool)> = doc
            .lines
            .iter()
            .map(|l| (l.text.as_str(), l.start_ms, l.end_ms, l.untimed == Some(true)))
            .collect();
        assert_eq!(
            lines,
            [
                ("Before", 5000, 9950, true),
                ("One", 10_000, 19_950, false),
                ("In between", 15_000, 19_950, true),
                ("Two", 20_000, 24_000, false),
                ("Last", 24_000, 28_000, true),
            ]
        );
    }

    #[test]
    fn lrc_reads_colon_times_and_the_offset() {
        let doc = import("lrc", "[00:05:20]One\n[01:10:00]Two\n").unwrap();
        assert_eq!((doc.lines[0].start_ms, doc.lines[1].start_ms), (5200, 70_000));
        assert_eq!(doc.lines[0].text, "One");

        // A positive offset makes the lyrics appear sooner.
        let sooner = import("lrc", "[offset:+3000]\n[00:10.00]One <00:10.50>two\n[00:01.00]Early\n").unwrap();
        let starts: Vec<u64> = sooner.lines.iter().map(|l| l.start_ms).collect();
        assert_eq!(starts, [0, 7000]);
        assert_eq!(sooner.lines[1].words.as_ref().unwrap()[1].start_ms, 7500);
        let later = import("lrc", "[offset: -500]\n[00:10.00]One\n").unwrap();
        assert_eq!(later.lines[0].start_ms, 10_500);
    }

    #[test]
    fn word_timed_lrc_has_one_space_between_words() {
        let doc = import("lrc", "[00:05.00] <00:05.00> Hello <00:06.00> big <00:07.00> world\n").unwrap();
        assert_eq!(doc.lines[0].text, "Hello big world");
        let words = doc.lines[0].words.as_ref().unwrap();
        assert_eq!(words.iter().map(|w| w.text.as_str()).collect::<Vec<_>>(), ["Hello ", "big ", "world"]);
        assert_eq!(words[1].start_ms, 6000);
    }
}
