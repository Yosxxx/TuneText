use crate::core::lyricsfile::{LyricsDoc, Word};
use serde::{Deserialize, Serialize};

fn default_sweep() -> String {
    "kf".to_string()
}
fn default_font_family() -> String {
    "Inter".to_string()
}
fn default_font_scale() -> f64 {
    1.0
}
fn default_active_color() -> String {
    "#FACC15".to_string()
}
fn default_base_color() -> String {
    "#FFFFFF".to_string()
}
fn default_outline_color() -> String {
    "#000000".to_string()
}
fn default_outline_px() -> f64 {
    0.0
}
fn default_shadow_px() -> f64 {
    2.0
}
fn default_position() -> String {
    "bottom".to_string()
}
fn default_margin_v_pct() -> f64 {
    7.0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KaraokeStyle {
    #[serde(default = "default_sweep")]
    pub sweep: String, // "k" | "kf"
    #[serde(default = "default_font_family")]
    pub font_family: String,
    #[serde(default = "default_font_scale")]
    pub font_scale: f64,
    #[serde(default = "default_active_color")]
    pub active_color: String,
    #[serde(default = "default_base_color")]
    pub base_color: String,
    #[serde(default = "default_outline_color")]
    pub outline_color: String,
    #[serde(default = "default_outline_px")]
    pub outline_px: f64,
    #[serde(default = "default_shadow_px")]
    pub shadow_px: f64,
    #[serde(default = "default_position")]
    pub position: String, // "bottom" | "center" | "top"
    #[serde(default = "default_margin_v_pct")]
    pub margin_v_pct: f64,
    #[serde(default)]
    pub show_next_line: bool,
}

impl Default for KaraokeStyle {
    fn default() -> Self {
        Self {
            sweep: default_sweep(),
            font_family: default_font_family(),
            font_scale: default_font_scale(),
            active_color: default_active_color(),
            base_color: default_base_color(),
            outline_color: default_outline_color(),
            outline_px: default_outline_px(),
            shadow_px: default_shadow_px(),
            position: default_position(),
            margin_v_pct: default_margin_v_pct(),
            show_next_line: false,
        }
    }
}

/// Convert `#RRGGBB` (or `RRGGBB` / `#RGB`) CSS hex color to ASS `&H{AA}{BB}{GG}{RR}`.
/// ASS alpha: `0x00` = fully opaque, `0xFF` = fully transparent.
pub fn css_hex_to_ass(hex: &str, alpha: u8) -> String {
    let s = hex.trim().trim_start_matches('#');
    let (r, g, b) = if s.len() == 6 {
        let r = u8::from_str_radix(&s[0..2], 16).unwrap_or(255);
        let g = u8::from_str_radix(&s[2..4], 16).unwrap_or(255);
        let b = u8::from_str_radix(&s[4..6], 16).unwrap_or(255);
        (r, g, b)
    } else if s.len() == 3 {
        let nibble = |c: &str| u8::from_str_radix(c, 16).map(|v| v * 17).unwrap_or(255);
        (nibble(&s[0..1]), nibble(&s[1..2]), nibble(&s[2..3]))
    } else {
        (255, 255, 255)
    };
    format!("&H{alpha:02X}{b:02X}{g:02X}{r:02X}")
}

fn format_ass_time(ms: u64) -> String {
    let cs = (ms % 1000) / 10;
    let total_s = ms / 1000;
    let hours = total_s / 3600;
    let minutes = (total_s % 3600) / 60;
    let seconds = total_s % 60;
    format!("{hours}:{minutes:02}:{seconds:02}.{cs:02}")
}

fn escape_ass_text(t: &str) -> String {
    t.replace('\\', "")
        .replace('{', "(")
        .replace('}', ")")
        .replace('\r', "")
        .replace('\n', "\\N")
}

/// Export LyricsDoc to Styled Karaoke ASS (.ass).
///
/// Defines `Lead` and `Bg` styles (plus `Next` when `style.show_next_line` is enabled),
/// supports `\k` (instant highlight) and `\kf` (smooth sweep), and inserts explicit
/// breath-gap pauses `{\k<word_cs>}word{\k<gap_cs>} ` whenever `word.end_ms < next_start`.
pub fn to_ass(doc: &LyricsDoc, width: u32, height: u32, style: &KaraokeStyle) -> String {
    let w = width.max(16);
    let h = height.max(16);
    let scale = style.font_scale.clamp(0.4, 3.0);
    let lead_size = ((h as f64) * 0.062 * scale).round().max(14.0) as u32;
    let bg_size = ((lead_size as f64) * 0.82).round().max(12.0) as u32;
    let next_size = ((lead_size as f64) * 0.72).round().max(12.0) as u32;

    let align = match style.position.as_str() {
        "top" => 8,
        "center" => 5,
        _ => 2,
    };

    let margin_lr = ((w as f64) * 0.05).round() as u32;
    let margin_v = ((h as f64) * (style.margin_v_pct.clamp(0.0, 45.0) / 100.0)).round() as u32;
    let bg_margin_v = margin_v + ((lead_size as f64) * 1.35).round() as u32;
    let next_margin_v = if align == 2 {
        margin_v.saturating_sub(((next_size as f64) * 1.15).round() as u32).max(8)
    } else {
        margin_v + ((lead_size as f64) * 1.15).round() as u32
    };

    let font = if style.font_family.trim().is_empty() {
        "Inter"
    } else {
        style.font_family.trim()
    };

    let outline = style.outline_px.clamp(0.0, 12.0);
    let bg_outline = if outline > 0.0 {
        (outline * 0.85).max(0.5)
    } else {
        0.0
    };
    let shadow = style.shadow_px.clamp(0.0, 12.0);

    let lead_primary = css_hex_to_ass(&style.active_color, 0x00);
    let lead_secondary = css_hex_to_ass(&style.base_color, 0x00);
    let lead_outline = css_hex_to_ass(&style.outline_color, 0x00);

    // Bg ad-lib style: slightly dimmer alpha (0x33) & italic
    let bg_primary = css_hex_to_ass(&style.active_color, 0x33);
    let bg_secondary = css_hex_to_ass(&style.base_color, 0x40);
    let bg_outline_col = css_hex_to_ass(&style.outline_color, 0x40);

    let next_primary = css_hex_to_ass(&style.base_color, 0x66);
    let next_secondary = css_hex_to_ass(&style.base_color, 0x66);
    let next_outline_col = css_hex_to_ass(&style.outline_color, 0x66);

    let mut out = String::new();
    out.push_str("[Script Info]\n");
    out.push_str("ScriptType: v4.00+\n");
    out.push_str(&format!("PlayResX: {w}\n"));
    out.push_str(&format!("PlayResY: {h}\n"));
    out.push_str("WrapStyle: 0\n");
    out.push_str("ScaledBorderAndShadow: yes\n\n");

    out.push_str("[V4+ Styles]\n");
    out.push_str(
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n",
    );
    out.push_str(&format!(
        "Style: Lead,{font},{lead_size},{lead_primary},{lead_secondary},{lead_outline},&H70000000,0,0,0,0,100,100,0,0,1,{outline:.1},{shadow:.1},{align},{margin_lr},{margin_lr},{margin_v},1\n"
    ));
    out.push_str(&format!(
        "Style: Bg,{font},{bg_size},{bg_primary},{bg_secondary},{bg_outline_col},&H90000000,0,-1,0,0,100,100,0,0,1,{bg_outline:.1},{shadow:.1},{align},{margin_lr},{margin_lr},{bg_margin_v},1\n"
    ));
    if style.show_next_line {
        out.push_str(&format!(
            "Style: Next,{font},{next_size},{next_primary},{next_secondary},{next_outline_col},&HA0000000,0,0,0,0,100,100,0,0,1,{bg_outline:.1},0,{align},{margin_lr},{margin_lr},{next_margin_v},1\n"
        ));
    }

    out.push_str("\n[Events]\n");
    out.push_str("Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n");

    let tag = if style.sweep == "k" { "k" } else { "kf" };
    let lines = &doc.lines;

    for (i, line) in lines.iter().enumerate() {
        let is_bg = line.role.as_deref() == Some("bg");
        let style_name = if is_bg { "Bg" } else { "Lead" };
        let layer = if is_bg { 0 } else { 1 };

        let lead_in_ms: u64 = 150;
        let start = line.start_ms.saturating_sub(lead_in_ms);
        let mut end = line.end_ms.saturating_add(300);

        // Only clamp end against next line of the same role so overlapping ad-libs don't truncate lead lines
        if let Some(next_same) = lines[i + 1..]
            .iter()
            .find(|nl| (nl.role.as_deref() == Some("bg")) == is_bg)
        {
            let cap = next_same.start_ms.saturating_sub(20).max(line.end_ms);
            end = end.min(cap);
        }

        let active_words: Vec<&Word> = line
            .words
            .as_deref()
            .unwrap_or(&[])
            .iter()
            .filter(|w| w.parked != Some(true))
            .collect();

        let text = if !active_words.is_empty() {
            let mut parts = String::new();
            let first_wait_cs =
                ((active_words[0].start_ms.saturating_sub(start)) as f64 / 10.0).round() as u64;
            parts.push_str(&format!("{{\\k{first_wait_cs}}}"));

            for (j, word) in active_words.iter().enumerate() {
                let next_start = active_words
                    .get(j + 1)
                    .map(|nw| nw.start_ms)
                    .unwrap_or(line.end_ms);

                if let Some(word_end) = word.end_ms {
                    if word_end > word.start_ms && word_end < next_start {
                        let word_cs = ((word_end - word.start_ms) as f64 / 10.0)
                            .round()
                            .max(1.0) as u64;
                        let gap_cs = ((next_start - word_end) as f64 / 10.0)
                            .round()
                            .max(1.0) as u64;

                        let trimmed = word.text.trim_end();
                        let trailing = &word.text[trimmed.len()..];
                        parts.push_str(&format!(
                            "{{\\{tag}{word_cs}}}{}{{\\{tag}{gap_cs}}}{trailing}",
                            escape_ass_text(trimmed)
                        ));
                        continue;
                    }
                }

                let dur_cs = ((next_start.saturating_sub(word.start_ms)) as f64 / 10.0)
                    .round()
                    .max(1.0) as u64;
                parts.push_str(&format!(
                    "{{\\{tag}{dur_cs}}}{}",
                    escape_ass_text(&word.text)
                ));
            }
            parts
        } else {
            let wait_cs = ((line.start_ms.saturating_sub(start)) as f64 / 10.0).round() as u64;
            let dur_cs = ((line.end_ms.saturating_sub(line.start_ms)) as f64 / 10.0)
                .round()
                .max(1.0) as u64;
            format!(
                "{{\\k{wait_cs}}}{{\\{tag}{dur_cs}}}{}",
                escape_ass_text(&line.text)
            )
        };

        out.push_str(&format!(
            "Dialogue: {layer},{},{},{style_name},,0,0,0,,{text}\n",
            format_ass_time(start),
            format_ass_time(end),
        ));

        // Optional upcoming next-line preview on layer 0 for Lead lines
        if style.show_next_line && !is_bg {
            if let Some(next_lead) = lines[i + 1..]
                .iter()
                .find(|nl| nl.role.as_deref() != Some("bg"))
            {
                let preview_end = next_lead.start_ms.saturating_sub(lead_in_ms).min(end);
                if preview_end > start {
                    out.push_str(&format!(
                        "Dialogue: 0,{},{},Next,,0,0,0,,{}\n",
                        format_ass_time(start),
                        format_ass_time(preview_end),
                        escape_ass_text(&next_lead.text)
                    ));
                }
            }
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::lyricsfile::{Line, LyricsMetadata};

    #[test]
    fn css_hex_converts_to_ass_bgr() {
        assert_eq!(css_hex_to_ass("#FACC15", 0x00), "&H0015CCFA");
        assert_eq!(css_hex_to_ass("#FFFFFF", 0x00), "&H00FFFFFF");
        assert_eq!(css_hex_to_ass("#000000", 0x00), "&H00000000");
        assert_eq!(css_hex_to_ass("#112233", 0x33), "&H33332211");
    }

    #[test]
    fn ass_export_k_and_kf_styles_and_breath_gaps() {
        let doc = LyricsDoc {
            version: "1.0".to_string(),
            metadata: LyricsMetadata::default(),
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
                            end_ms: Some(1500), // 50cs word, 70cs breath gap
                            parked: None,
                        },
                        Word {
                            text: "world".to_string(),
                            start_ms: 2200,
                            end_ms: None,
                            parked: None,
                        },
                    ]),
                },
                Line {
                    text: "(oh yeah)".to_string(),
                    start_ms: 2500,
                    end_ms: 3800,
                    role: Some("bg".to_string()),
                    words: None,
                },
                Line {
                    text: "Next lead line".to_string(),
                    start_ms: 5000,
                    end_ms: 7000,
                    role: None,
                    words: None,
                },
            ],
        };

        // Smooth sweep (\kf) + show_next_line
        let style_kf = KaraokeStyle {
            sweep: "kf".to_string(),
            active_color: "#FACC15".to_string(),
            base_color: "#FFFFFF".to_string(),
            show_next_line: true,
            ..Default::default()
        };
        let ass_kf = to_ass(&doc, 1920, 1080, &style_kf);
        assert!(ass_kf.contains("PlayResX: 1920"));
        assert!(ass_kf.contains("PlayResY: 1080"));
        assert!(ass_kf.contains("Style: Lead,Inter,"));
        assert!(ass_kf.contains("&H0015CCFA,&H00FFFFFF"));
        assert!(ass_kf.contains("Style: Bg,Inter,"));
        assert!(ass_kf.contains("Style: Next,Inter,"));
        // Breath gap: Hello is 50cs, gap is 70cs with trailing space
        assert!(ass_kf.contains("{\\kf50}Hello{\\kf70} {\\kf130}world"));
        assert!(ass_kf.contains(",Bg,,0,0,0,,{\\k15}{\\kf130}(oh yeah)"));
        assert!(ass_kf.contains(",Next,,0,0,0,,Next lead line"));

        // Instant highlight (\k)
        let style_k = KaraokeStyle {
            sweep: "k".to_string(),
            show_next_line: false,
            ..Default::default()
        };
        let ass_k = to_ass(&doc, 1280, 720, &style_k);
        assert!(!ass_k.contains("Style: Next,"));
        assert!(ass_k.contains("{\\k50}Hello{\\k70} {\\k130}world"));
    }
}
