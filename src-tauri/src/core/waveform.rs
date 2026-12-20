use crate::core::ffmpeg;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::Path;
use std::process::Stdio;
use std::time::UNIX_EPOCH;

pub const PEAK_RATE: u32 = 1000;
const SAMPLE_RATE: u32 = 8000;
const SAMPLES_PER_PEAK: usize = (SAMPLE_RATE / PEAK_RATE) as usize; // 8 samples per 1ms peak

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PeakCacheMeta {
    source_path: String,
    source_size: u64,
    source_mtime_ms: u64,
    peak_rate: u32,
    count: usize,
}

fn file_fingerprint(path: &Path) -> Result<(u64, u64), String> {
    let meta = std::fs::metadata(path)
        .map_err(|e| format!("Cannot stat audio source {}: {e}", path.display()))?;
    let size = meta.len();
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok((size, mtime_ms))
}

fn sidecar_path(peaks_bin: &Path) -> std::path::PathBuf {
    let mut os = peaks_bin.as_os_str().to_os_string();
    os.push(".meta.json");
    std::path::PathBuf::from(os)
}

/// Ensure binary `.peaks.bin` exists for `source_media`, regenerating only when missing or stale.
/// Returns the number of peak bytes in `peaks_bin`.
pub fn ensure_peaks(source_media: &Path, peaks_bin: &Path) -> Result<usize, String> {
    let (size, mtime_ms) = file_fingerprint(source_media)?;
    let source_str = source_media.to_string_lossy().to_string();
    let meta_path = sidecar_path(peaks_bin);

    // Check cache validity
    if peaks_bin.is_file() && meta_path.is_file() {
        if let Ok(raw_meta) = std::fs::read_to_string(&meta_path) {
            if let Ok(cached) = serde_json::from_str::<PeakCacheMeta>(&raw_meta) {
                if cached.source_path == source_str
                    && cached.source_size == size
                    && cached.source_mtime_ms == mtime_ms
                    && cached.peak_rate == PEAK_RATE
                {
                    if let Ok(bin_meta) = std::fs::metadata(peaks_bin) {
                        if bin_meta.len() as usize == cached.count {
                            return Ok(cached.count);
                        }
                    }
                }
            }
        }
    }

    let peaks = compute_peaks_from_media(source_media)?;
    let count = peaks.len();

    if let Some(parent) = peaks_bin.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Failed to create work dir: {e}"))?;
    }

    // Write atomically via temp file
    let tmp_bin = peaks_bin.with_extension("bin.tmp");
    std::fs::write(&tmp_bin, &peaks)
        .map_err(|e| format!("Failed to write peaks binary: {e}"))?;
    std::fs::rename(&tmp_bin, peaks_bin)
        .map_err(|e| format!("Failed to move peaks binary: {e}"))?;

    let cache_meta = PeakCacheMeta {
        source_path: source_str,
        source_size: size,
        source_mtime_ms: mtime_ms,
        peak_rate: PEAK_RATE,
        count,
    };
    let meta_json = serde_json::to_string(&cache_meta)
        .map_err(|e| format!("Failed to serialize peak cache metadata: {e}"))?;
    let _ = std::fs::write(&meta_path, meta_json);

    Ok(count)
}

/// Stream s16le mono 8kHz PCM from `ffmpeg`, compute max abs per 8 samples (1ms),
/// and normalize with `(peak / max_peak).powf(0.6) * 255.0`.
pub fn compute_peaks_from_media(source_media: &Path) -> Result<Vec<u8>, String> {
    let ffmpeg = ffmpeg::ffmpeg_path()
        .ok_or_else(|| "ffmpeg not found. Install FFmpeg (winget install Gyan.FFmpeg).".to_string())?;

    let mut child = ffmpeg::new_silent_command(&ffmpeg)
        .args([
            "-v",
            "error",
            "-i",
        ])
        .arg(source_media)
        .args([
            "-vn",
            "-ac",
            "1",
            "-ar",
            "8000",
            "-f",
            "s16le",
            "-",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to spawn ffmpeg for waveform: {e}"))?;

    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Failed to capture ffmpeg stdout".to_string())?;

    let mut raw_peaks: Vec<f32> = Vec::with_capacity(240_000);
    let mut max_peak: f32 = 1e-6;

    // 16 bytes = 8 i16 samples = 1 ms peak
    const BYTES_PER_PEAK: usize = SAMPLES_PER_PEAK * 2;
    let mut buf = [0u8; 65536];
    let mut leftover = Vec::<u8>::with_capacity(BYTES_PER_PEAK);

    loop {
        let n = stdout
            .read(&mut buf)
            .map_err(|e| format!("Error reading ffmpeg PCM stream: {e}"))?;
        if n == 0 {
            break;
        }

        let mut slice = &buf[..n];

        // Complete any partial peak frame carried over from previous read
        if !leftover.is_empty() {
            let need = BYTES_PER_PEAK - leftover.len();
            if slice.len() < need {
                leftover.extend_from_slice(slice);
                continue;
            }
            leftover.extend_from_slice(&slice[..need]);
            let peak = peak_of_frame(&leftover);
            if peak > max_peak {
                max_peak = peak;
            }
            raw_peaks.push(peak);
            leftover.clear();
            slice = &slice[need..];
        }

        let full_chunks = slice.len() / BYTES_PER_PEAK;
        for c in 0..full_chunks {
            let start = c * BYTES_PER_PEAK;
            let peak = peak_of_frame(&slice[start..start + BYTES_PER_PEAK]);
            if peak > max_peak {
                max_peak = peak;
            }
            raw_peaks.push(peak);
        }

        let rem = slice.len() % BYTES_PER_PEAK;
        if rem > 0 {
            leftover.extend_from_slice(&slice[full_chunks * BYTES_PER_PEAK..]);
        }
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("Failed waiting on ffmpeg: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("ffmpeg waveform extraction failed: {}", stderr.trim()));
    }

    let inv_max = 1.0 / max_peak.max(1e-6);
    let normalized: Vec<u8> = raw_peaks
        .into_iter()
        .map(|p| {
            let norm = (p * inv_max).clamp(0.0, 1.0).powf(0.6);
            (norm * 255.0).round().clamp(0.0, 255.0) as u8
        })
        .collect();

    Ok(normalized)
}

#[inline]
fn peak_of_frame(frame: &[u8]) -> f32 {
    let mut max_abs: f32 = 0.0;
    for pair in frame.chunks_exact(2) {
        let sample = i16::from_le_bytes([pair[0], pair[1]]);
        let val = (sample as f32 / 32768.0).abs();
        if val > max_abs {
            max_abs = val;
        }
    }
    max_abs
}
