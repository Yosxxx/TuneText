use crate::core::lyricsfile::LyricsDoc;

fn format_srt_time(ms: u64) -> String {
    let hours = ms / 3_600_000;
    let minutes = (ms % 3_600_000) / 60_000;
    let seconds = (ms % 60_000) / 1_000;
    let millis = ms % 1_000;
    format!("{hours:02}:{minutes:02}:{seconds:02},{millis:03}")
}

fn format_vtt_time(ms: u64) -> String {
    let hours = ms / 3_600_000;
    let minutes = (ms % 3_600_000) / 60_000;
    let seconds = (ms % 60_000) / 1_000;
    let millis = ms % 1_000;
    format!("{hours:02}:{minutes:02}:{seconds:02}.{millis:03}")
}

/// Export LyricsDoc to SubRip (.srt):
/// 1-based sequence numbers, `HH:MM:SS,mmm --> HH:MM:SS,mmm`, blank line separator.
pub fn to_srt(doc: &LyricsDoc) -> String {
    if doc.lines.is_empty() {
        return String::new();
    }

    let mut blocks: Vec<String> = Vec::with_capacity(doc.lines.len());
    for (idx, line) in doc.lines.iter().enumerate() {
        let start = format_srt_time(line.start_ms);
        let end = format_srt_time(line.end_ms.max(line.start_ms));
        blocks.push(format!("{}\n{} --> {}\n{}", idx + 1, start, end, line.text));
    }

    format!("{}\n", blocks.join("\n\n"))
}

/// Export LyricsDoc to WebVTT (.vtt):
/// `WEBVTT\n\n` header, `HH:MM:SS.mmm --> HH:MM:SS.mmm`, blank line separator.
pub fn to_vtt(doc: &LyricsDoc) -> String {
    let mut out = String::from("WEBVTT\n\n");
    if doc.lines.is_empty() {
        return out;
    }

    let mut blocks: Vec<String> = Vec::with_capacity(doc.lines.len());
    for line in &doc.lines {
        let start = format_vtt_time(line.start_ms);
        let end = format_vtt_time(line.end_ms.max(line.start_ms));
        blocks.push(format!("{start} --> {end}\n{}", line.text));
    }

    out.push_str(&blocks.join("\n\n"));
    out.push('\n');
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::lyricsfile::{Line, LyricsMetadata};

    fn test_doc() -> LyricsDoc {
        LyricsDoc {
            version: "1.0".to_string(),
            metadata: LyricsMetadata::default(),
            lines: vec![
                Line {
                    text: "First line".to_string(),
                    start_ms: 1250,
                    end_ms: 4500,
                    role: None,
                    words: None,
                },
                Line {
                    text: "Second line".to_string(),
                    start_ms: 3_661_007, // 1h 1m 1s 7ms
                    end_ms: 3_665_999,
                    role: None,
                    words: None,
                },
            ],
        }
    }

    #[test]
    fn srt_format_uses_commas_and_1_based_indices() {
        let srt = to_srt(&test_doc());
        let expected = "\
1
00:00:01,250 --> 00:00:04,500
First line

2
01:01:01,007 --> 01:01:05,999
Second line
";
        assert_eq!(srt, expected);
    }

    #[test]
    fn vtt_format_uses_header_and_dots() {
        let vtt = to_vtt(&test_doc());
        let expected = "\
WEBVTT

00:00:01.250 --> 00:00:04.500
First line

01:01:01.007 --> 01:01:05.999
Second line
";
        assert_eq!(vtt, expected);
    }
}
