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

/// Refuse a file without sound, before a project depends on it.
fn check_playable(
    path: &Path,
    probe: Option<&ffmpeg::ProbeInfo>,
    can_read_tags: bool,
) -> Result<(), String> {
    const NOT_PLAYABLE: &str = "TuneText can't play this file. Choose another song or video.";
    match probe {
        Some(p) if p.has_audio => Ok(()),
        Some(p) if p.has_video => {
            Err("This video has no sound. Choose another song or video.".to_string())
        }
        Some(_) => Err(NOT_PLAYABLE.to_string()),
        None if ffmpeg::ffprobe_path().is_some() => Err(NOT_PLAYABLE.to_string()),
        // Without the probe, only the kinds of files that can be read here can be judged.
        None => {
            let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
            if can_read_tags || !matches!(ext.as_str(), "mp3" | "flac" | "wav" | "m4a" | "ogg") {
                Ok(())
            } else {
                Err(NOT_PLAYABLE.to_string())
            }
        }
    }
}

pub fn extract_tags(path: &Path) -> Result<ExtractedTags, String> {
    if !path.is_file() {
        return Err(format!("There is no file at {}", path.display()));
    }

    let mut title: Option<String> = None;
    let mut artist: Option<String> = None;
    let mut album: Option<String> = None;
    let mut duration_ms: u64 = 0;
    let mut has_cover_art = false;

    let tagged = lofty::probe::Probe::open(path).and_then(|p| p.read()).ok();
    let can_read_tags = tagged.is_some();
    if let Some(tagged) = tagged {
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
    check_playable(path, probe.as_ref(), can_read_tags)?;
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

/// A short, quiet tone for tests that need a real song.
#[cfg(test)]
pub(crate) fn write_test_wav(path: &Path, seconds: u32) {
    const RATE: u32 = 8000;
    let data_bytes = RATE * seconds * 2;
    let mut buf = Vec::with_capacity(44 + data_bytes as usize);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    buf.extend_from_slice(b"WAVEfmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes()); // PCM
    buf.extend_from_slice(&1u16.to_le_bytes()); // mono
    buf.extend_from_slice(&RATE.to_le_bytes());
    buf.extend_from_slice(&(RATE * 2).to_le_bytes());
    buf.extend_from_slice(&2u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_bytes.to_le_bytes());
    for i in 0..RATE * seconds {
        let v = ((i as f32 * 0.1).sin() * 12000.0) as i16;
        buf.extend_from_slice(&v.to_le_bytes());
    }
    std::fs::write(path, buf).unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_without_sound_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let song = dir.path().join("song.wav");
        write_test_wav(&song, 1);
        assert_eq!(extract_tags(&song).unwrap().duration_ms, 1000);

        for (name, bytes) in [("text.mp3", &b"not a song"[..]), ("empty.mp3", b""), ("empty.wav", b"")] {
            let path = dir.path().join(name);
            std::fs::write(&path, bytes).unwrap();
            assert!(extract_tags(&path).unwrap_err().contains("can't play"), "{name}");
        }
        assert!(extract_tags(&dir.path().join("gone.mp3")).unwrap_err().contains("no file"));
    }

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
