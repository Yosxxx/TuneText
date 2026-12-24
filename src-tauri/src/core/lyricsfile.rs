use regex::Regex;
use serde::{Deserialize, Serialize};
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Word {
    pub text: String,
    pub start_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_ms: Option<u64>,
    #[serde(rename = "_parked", default, skip_serializing_if = "Option::is_none")]
    pub parked: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Line {
    pub text: String,
    pub start_ms: u64,
    /// LRCLIB files may leave this out. `parse_yaml` then fills it in.
    #[serde(default)]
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
    #[serde(default)]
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
    RE.get_or_init(|| Regex::new(r"\[(\d+):(\d+(?:\.\d+)?)\]").unwrap())
}

fn lrc_any_bracket_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[[^\]]*\]").unwrap())
}

fn elrc_word_stamp_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<(\d+):(\d+(?:\.\d+)?)>").unwrap())
}

fn parse_mm_ss(minutes: &str, seconds: &str) -> u64 {
    let m: f64 = minutes.parse().unwrap_or(0.0);
    let s: f64 = seconds.parse().unwrap_or(0.0);
    ((m * 60.0 + s) * 1000.0).round().max(0.0) as u64
}

/// Parse line-level or enhanced LRC -> sorted `Vec<(start_ms, text)>`.
/// A line may carry multiple `[mm:ss.xx]` timestamps (repeated choruses).
/// An empty timestamped line comes back with text `""`: it marks where the preceding line ends.
pub fn parse_lrc(text: &str) -> Vec<(u64, String)> {
    let stamp_re = lrc_stamp_re();
    let strip_re = lrc_any_bracket_re();
    let mut out: Vec<(u64, String)> = Vec::new();

    for raw in text.lines() {
        let stamps: Vec<u64> = stamp_re
            .captures_iter(raw)
            .map(|cap| parse_mm_ss(&cap[1], &cap[2]))
            .collect();
        if stamps.is_empty() {
            continue;
        }
        let body = strip_re.replace_all(raw, "").trim().to_string();
        for ms in stamps {
            out.push((ms, body.clone()));
        }
    }

    out.sort_by_key(|(ms, _)| *ms);
    out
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
            text: prefix.to_string(),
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
            words.push(Word {
                text: chunk.to_string(),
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

pub fn doc_from_timed(pairs: &[(u64, String)], meta: &SongMeta, duration_ms: u64) -> LyricsDoc {
    let mut lines: Vec<Line> = Vec::new();

    for (i, (start, body)) in pairs.iter().enumerate() {
        if body.is_empty() {
            continue; // silence/gap marker
        }
        let nxt = pairs.get(i + 1);
        let mut end = match nxt {
            None => start.saturating_add(4000),
            Some((nxt_ms, nxt_body)) => {
                if nxt_body.is_empty() {
                    *nxt_ms
                } else {
                    nxt_ms.saturating_sub(50)
                }
            }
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
            untimed: None,
            words,
        });
    }

    new_doc(lines, meta, duration_ms)
}

pub fn doc_from_lrc(text: &str, meta: &SongMeta, duration_ms: u64) -> Result<LyricsDoc, String> {
    let pairs = parse_lrc(text);
    if pairs.is_empty() && !text.trim().is_empty() {
        return Err("No valid [mm:ss.xx] LRC timestamps found".to_string());
    }
    Ok(doc_from_timed(&pairs, meta, duration_ms))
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

    let pairs: Vec<(u64, String)> = texts
        .into_iter()
        .enumerate()
        .map(|(i, t)| ((first + i as f64 * step).round() as u64, t))
        .collect();

    let mut doc = doc_from_timed(&pairs, meta, duration_ms);
    for line in &mut doc.lines {
        line.untimed = Some(true);
    }
    doc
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
        let pairs = parse_lrc(raw);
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
}
