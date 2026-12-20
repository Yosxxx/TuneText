use crate::core::ffmpeg;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::PictureType;
use lofty::tag::Accessor;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaKind {
    Video,
    Audio,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtractedTags {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub duration_ms: u64,
    pub has_cover_art: bool,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
    pub kind: MediaKind,
}

pub fn classify_media_kind(path: &Path, probe_has_video: Option<bool>) -> MediaKind {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());

    match ext.as_deref() {
        Some("mp3" | "flac" | "wav" | "m4a" | "ogg" | "aac" | "opus" | "wma") => MediaKind::Audio,
        Some("mp4" | "mkv" | "webm" | "mov" | "m4v" | "avi" | "wmv" | "ts") => MediaKind::Video,
        _ => {
            if probe_has_video.unwrap_or(false) {
                MediaKind::Video
            } else {
                MediaKind::Audio
            }
        }
    }
}

pub fn extract_tags(path: &Path) -> Result<ExtractedTags, String> {
    if !path.is_file() {
        return Err(format!("Media file not found: {}", path.display()));
    }

    let mut title: Option<String> = None;
    let mut artist: Option<String> = None;
    let mut album: Option<String> = None;
    let mut duration_ms: u64 = 0;
    let mut has_cover_art = false;

    if let Ok(tagged) = lofty::probe::Probe::open(path).and_then(|p| p.read()) {
        let props_ms = tagged.properties().duration().as_millis() as u64;
        if props_ms > 0 {
            duration_ms = props_ms;
        }
        if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
            title = tag
                .title()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            artist = tag
                .artist()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            album = tag
                .album()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            has_cover_art = !tag.pictures().is_empty();
        }
    }

    let probe = ffmpeg::probe_media(path).ok();
    if let Some(ref p) = probe {
        if p.duration_ms > 0 {
            duration_ms = p.duration_ms;
        }
    }

    let kind = classify_media_kind(path, probe.as_ref().map(|p| p.has_video));

    Ok(ExtractedTags {
        title,
        artist,
        album,
        duration_ms,
        has_cover_art,
        width: probe.as_ref().and_then(|p| p.width),
        height: probe.as_ref().and_then(|p| p.height),
        fps: probe.as_ref().and_then(|p| p.fps),
        kind,
    })
}

/// Extract embedded front cover art via `lofty`, falling back to an ffmpeg thumbnail
/// for video files or containers lofty couldn't read.
pub fn extract_cover_art(path: &Path, dest_jpg: &Path) -> Result<bool, String> {
    if !path.is_file() {
        return Ok(false);
    }

    if let Some(parent) = dest_jpg.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Failed to create cover dir: {e}"))?;
    }

    if let Ok(tagged) = lofty::probe::Probe::open(path).and_then(|p| p.read()) {
        if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
            let pictures = tag.pictures();
            let chosen = pictures
                .iter()
                .find(|p| p.pic_type() == PictureType::CoverFront)
                .or_else(|| pictures.first());

            if let Some(pic) = chosen {
                let bytes = pic.data();
                if !bytes.is_empty() {
                    std::fs::write(dest_jpg, bytes)
                        .map_err(|e| format!("Failed to write cover art: {e}"))?;
                    return Ok(true);
                }
            }
        }
    }

    let kind = classify_media_kind(path, None);
    ffmpeg::extract_cover_frame(path, dest_jpg, kind == MediaKind::Video)
}

/// Detect image MIME type from file header magic bytes.
pub fn sniff_image_mime(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47]) {
        "image/png"
    } else if bytes.starts_with(b"RIFF") && bytes.len() >= 12 && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else if bytes.starts_with(b"GIF8") {
        "image/gif"
    } else {
        "image/jpeg"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_kind_classification_by_extension() {
        assert_eq!(classify_media_kind(Path::new("song.mp3"), None), MediaKind::Audio);
        assert_eq!(classify_media_kind(Path::new("song.FLAC"), None), MediaKind::Audio);
        assert_eq!(classify_media_kind(Path::new("song.m4a"), None), MediaKind::Audio);
        assert_eq!(classify_media_kind(Path::new("song.ogg"), None), MediaKind::Audio);
        assert_eq!(classify_media_kind(Path::new("song.opus"), None), MediaKind::Audio);
        assert_eq!(classify_media_kind(Path::new("clip.mp4"), None), MediaKind::Video);
        assert_eq!(classify_media_kind(Path::new("clip.mkv"), None), MediaKind::Video);
        assert_eq!(classify_media_kind(Path::new("clip.webm"), None), MediaKind::Video);
        assert_eq!(classify_media_kind(Path::new("clip.mov"), None), MediaKind::Video);
        assert_eq!(classify_media_kind(Path::new("unknown.bin"), Some(true)), MediaKind::Video);
        assert_eq!(classify_media_kind(Path::new("unknown.bin"), Some(false)), MediaKind::Audio);
    }

    #[test]
    fn image_mime_sniffing() {
        assert_eq!(sniff_image_mime(&[0x89, 0x50, 0x4E, 0x47, 0x0D]), "image/png");
        assert_eq!(sniff_image_mime(&[0xFF, 0xD8, 0xFF, 0xE0]), "image/jpeg");
        assert_eq!(sniff_image_mime(b"RIFFxxxxWEBP"), "image/webp");
    }
}
