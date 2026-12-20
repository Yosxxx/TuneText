use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

pub const FORMAT_VERSION: &str = "1.0";
pub const LRC_GAP_MS: u64 = 2000;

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
    pub end_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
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

pub fn parse_yaml(yaml_str: &str) -> Result<LyricsDoc, String> {
    let mut doc: LyricsDoc =
        serde_yaml::from_str(yaml_str).map_err(|e| format!("Invalid lyricsfile YAML: {e}"))?;
    if doc.version.is_empty() {
        doc.version = FORMAT_VERSION.to_string();
    }
    Ok(doc)
}

pub fn dump_yaml(doc: &LyricsDoc, strict_lrclib: bool) -> Result<String, String> {
    let mut cleaned = doc.clone();
    if cleaned.version.is_empty() {
        cleaned.version = FORMAT_VERSION.to_string();
    }

    for line in &mut cleaned.lines {
        if strict_lrclib {
            line.role = None;
        }
        if let Some(words) = &mut line.words {
            if words.is_empty() {
                line.words = None;
            } else {
                for w in words.iter_mut() {
                    if strict_lrclib {
                        w.end_ms = None;
                        w.parked = None;
                    } else if w.parked == Some(false) {
                        w.parked = None;
                    }
                }
            }
        }
    }

    serde_yaml::to_string(&cleaned).map_err(|e| format!("Failed to serialize YAML: {e}"))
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

pub fn format_lrc_time(ms: u64) -> String {
    let total_cs = (ms + 5) / 10;
    let minutes = total_cs / 6000;
    let secs = (total_cs % 6000) / 100;
    let cs = total_cs % 100;
    format!("{minutes:02}:{secs:02}.{cs:02}")
}

fn lrc_bracket_stamp(ms: u64) -> String {
    format!("[{}]", format_lrc_time(ms))
}

fn elrc_angle_stamp(ms: u64) -> String {
    format!("<{}>", format_lrc_time(ms))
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

    doc_from_timed(&pairs, meta, duration_ms)
}

/// Standard line-level LRC export.
/// Emits `[mm:ss.xx] text`, plus an empty `[mm:ss.xx]` silence clear whenever the gap
/// to the next line is >= 2000 ms or at the song outro.
pub fn to_lrc(doc: &LyricsDoc) -> String {
    let mut out: Vec<String> = Vec::new();
    for (i, line) in doc.lines.iter().enumerate() {
        out.push(format!("{} {}", lrc_bracket_stamp(line.start_ms), line.text));
        let next_start = doc.lines.get(i + 1).map(|l| l.start_ms);
        let should_clear = match next_start {
            None => true,
            Some(ns) => ns >= line.end_ms && (ns - line.end_ms) >= LRC_GAP_MS,
        };
        if should_clear {
            out.push(lrc_bracket_stamp(line.end_ms));
        }
    }
    if out.is_empty() {
        String::new()
    } else {
        format!("{}\n", out.join("\n"))
    }
}

/// Enhanced word-level LRC export:
/// `[mm:ss.xx] <mm:ss.xx>Word1 <mm:ss.xx>Word2`
/// Inserts an explicit `<mm:ss.xx>` silence token when `word.end_ms < next_word.start_ms`
/// (or when the last word has an explicit `end_ms < line.end_ms`).
pub fn to_elrc(doc: &LyricsDoc) -> String {
    let mut out: Vec<String> = Vec::new();

    for (i, line) in doc.lines.iter().enumerate() {
        let active_words: Vec<&Word> = line
            .words
            .as_deref()
            .unwrap_or(&[])
            .iter()
            .filter(|w| w.parked != Some(true))
            .collect();

        if active_words.is_empty() {
            out.push(format!("{} {}", lrc_bracket_stamp(line.start_ms), line.text));
        } else {
            let mut body = String::new();
            for (j, w) in active_words.iter().enumerate() {
                body.push_str(&elrc_angle_stamp(w.start_ms));
                body.push_str(&w.text);

                let next_start = active_words
                    .get(j + 1)
                    .map(|nw| nw.start_ms)
                    .unwrap_or(line.end_ms);

                if let Some(end_ms) = w.end_ms {
                    if end_ms > w.start_ms && end_ms < next_start {
                        body.push_str(&elrc_angle_stamp(end_ms));
                        if j + 1 < active_words.len() {
                            body.push(' ');
                        }
                    }
                }
            }
            out.push(format!("{} {}", lrc_bracket_stamp(line.start_ms), body));
        }

        let next_start = doc.lines.get(i + 1).map(|l| l.start_ms);
        let should_clear = match next_start {
            None => true,
            Some(ns) => ns >= line.end_ms && (ns - line.end_ms) >= LRC_GAP_MS,
        };
        if should_clear {
            out.push(lrc_bracket_stamp(line.end_ms));
        }
    }

    if out.is_empty() {
        String::new()
    } else {
        format!("{}\n", out.join("\n"))
    }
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
                    words: None,
                },
            ],
        }
    }

    #[test]
    fn yaml_extended_and_strict_roundtrip() {
        let doc = sample_doc();

        // Extended mode preserves role & word.end_ms
        let extended = dump_yaml(&doc, false).unwrap();
        assert!(extended.contains("role: bg"));
        assert!(extended.contains("end_ms: 1800"));
        let parsed_ext = parse_yaml(&extended).unwrap();
        assert_eq!(parsed_ext.lines[0].words.as_ref().unwrap()[0].end_ms, Some(1800));
        assert_eq!(parsed_ext.lines[1].role.as_deref(), Some("bg"));

        // Strict LRCLIB v1.0 mode strips role, word.end_ms, and _parked
        let strict = dump_yaml(&doc, true).unwrap();
        assert!(!strict.contains("role:"));
        assert!(!strict.contains("_parked"));
        let parsed_strict = parse_yaml(&strict).unwrap();
        assert_eq!(parsed_strict.lines[0].words.as_ref().unwrap()[0].end_ms, None);
        assert_eq!(parsed_strict.lines[1].role, None);
        assert_eq!(parsed_strict.lines[1].words.as_ref().unwrap()[1].parked, None);
    }

    #[test]
    fn lrc_export_gap_clears_and_roundtrip() {
        let doc = LyricsDoc {
            version: "1.0".to_string(),
            metadata: LyricsMetadata {
                title: "Gap Test".to_string(),
                artist: "Artist".to_string(),
                album: String::new(),
                duration_ms: 20000,
                instrumental: false,
                language: "en".to_string(),
            },
            lines: vec![
                Line {
                    text: "Line one".to_string(),
                    start_ms: 1000,
                    end_ms: 2000,
                    role: None,
                    words: None,
                },
                // 3000ms gap (>= 2000ms) -> must emit clear line [00:02.00]
                Line {
                    text: "Line two".to_string(),
                    start_ms: 5000,
                    end_ms: 6500,
                    role: None,
                    words: None,
                },
                // 500ms gap (< 2000ms) -> must NOT emit clear line
                Line {
                    text: "Line three".to_string(),
                    start_ms: 7000,
                    end_ms: 9000,
                    role: None,
                    words: None,
                },
                // Outro -> must emit clear line [00:09.00]
            ],
        };

        let lrc = to_lrc(&doc);
        let expected = "[00:01.00] Line one\n[00:02.00]\n[00:05.00] Line two\n[00:07.00] Line three\n[00:09.00]\n";
        assert_eq!(lrc, expected);

        let meta = SongMeta {
            title: "Gap Test".to_string(),
            artist: "Artist".to_string(),
            album: String::new(),
            language: "en".to_string(),
        };
        let parsed = doc_from_lrc(&lrc, &meta, 20000).unwrap();
        assert_eq!(parsed.lines.len(), 3);
        assert_eq!(parsed.lines[0].start_ms, 1000);
        assert_eq!(parsed.lines[0].end_ms, 2000); // exact recovery from gap clear!
        assert_eq!(parsed.lines[1].start_ms, 5000);
        assert_eq!(parsed.lines[1].end_ms, 6950); // next_start - 50
        assert_eq!(parsed.lines[2].start_ms, 7000);
        assert_eq!(parsed.lines[2].end_ms, 9000); // exact recovery from outro clear!
    }

    #[test]
    fn elrc_export_breath_gap_and_roundtrip() {
        let doc = LyricsDoc {
            version: "1.0".to_string(),
            metadata: LyricsMetadata {
                duration_ms: 20000,
                ..Default::default()
            },
            lines: vec![Line {
                text: "Hello world again".to_string(),
                start_ms: 12400,
                end_ms: 15800,
                role: None,
                words: Some(vec![
                    Word {
                        text: "Hello ".to_string(),
                        start_ms: 12400,
                        end_ms: Some(13100), // breath gap 13100..14200
                        parked: None,
                    },
                    Word {
                        text: "world ".to_string(),
                        start_ms: 14200,
                        end_ms: None,
                        parked: None,
                    },
                    Word {
                        text: "again".to_string(),
                        start_ms: 14900,
                        end_ms: None,
                        parked: None,
                    },
                ]),
            }],
        };

        let elrc = to_elrc(&doc);
        assert!(elrc.contains("[00:12.40] <00:12.40>Hello <00:13.10> <00:14.20>world <00:14.90>again"));
        assert!(elrc.contains("[00:15.80]"));

        let parsed = doc_from_lrc(&elrc, &SongMeta::default(), 20000).unwrap();
        assert_eq!(parsed.lines.len(), 1);
        let line = &parsed.lines[0];
        assert_eq!(line.text, "Hello world again");
        assert_eq!(line.start_ms, 12400);
        assert_eq!(line.end_ms, 15800);
        let words = line.words.as_ref().unwrap();
        assert_eq!(words.len(), 3);
        assert_eq!(words[0].text, "Hello ");
        assert_eq!(words[0].start_ms, 12400);
        assert_eq!(words[0].end_ms, Some(13100));
        assert_eq!(words[1].text, "world ");
        assert_eq!(words[1].start_ms, 14200);
        assert_eq!(words[1].end_ms, None);
        assert_eq!(words[2].text, "again");
        assert_eq!(words[2].start_ms, 14900);
        assert_eq!(words[2].end_ms, None);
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
