use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ProbeInfo {
    pub duration_ms: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
    pub has_video: bool,
    pub has_audio: bool,
}

#[derive(Debug, Clone)]
struct FfmpegBinaries {
    ffmpeg: Option<PathBuf>,
    ffprobe: Option<PathBuf>,
}

fn find_in_path(exe_name: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(exe_name);
        if candidate.is_file() {
            return Some(candidate);
        }
        #[cfg(windows)]
        if !exe_name.ends_with(".exe") {
            let candidate_exe = dir.join(format!("{exe_name}.exe"));
            if candidate_exe.is_file() {
                return Some(candidate_exe);
            }
        }
    }
    None
}

fn find_winget_bin_dir() -> Option<PathBuf> {
    let local_app_data = std::env::var_os("LOCALAPPDATA")?;
    let packages_dir = PathBuf::from(local_app_data)
        .join("Microsoft")
        .join("WinGet")
        .join("Packages");

    let entries = std::fs::read_dir(&packages_dir).ok()?;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if !name_str.starts_with("Gyan.FFmpeg") {
            continue;
        }
        let pkg_path = entry.path();
        // Check Gyan.FFmpeg*/*/bin
        if let Ok(sub_entries) = std::fs::read_dir(&pkg_path) {
            for sub in sub_entries.flatten() {
                let bin_dir = sub.path().join("bin");
                if bin_dir.join("ffmpeg.exe").is_file() && bin_dir.join("ffprobe.exe").is_file() {
                    return Some(bin_dir);
                }
            }
        }
        // Fallback: Gyan.FFmpeg*/bin
        let direct_bin = pkg_path.join("bin");
        if direct_bin.join("ffmpeg.exe").is_file() && direct_bin.join("ffprobe.exe").is_file() {
            return Some(direct_bin);
        }
    }
    None
}

fn discover_binaries() -> &'static FfmpegBinaries {
    static BINS: OnceLock<FfmpegBinaries> = OnceLock::new();
    BINS.get_or_init(|| {
        let mut ffmpeg = find_in_path("ffmpeg");
        let mut ffprobe = find_in_path("ffprobe");

        if ffmpeg.is_none() || ffprobe.is_none() {
            if let Some(winget_bin) = find_winget_bin_dir() {
                if ffmpeg.is_none() {
                    let cand = winget_bin.join("ffmpeg.exe");
                    if cand.is_file() {
                        ffmpeg = Some(cand);
                    }
                }
                if ffprobe.is_none() {
                    let cand = winget_bin.join("ffprobe.exe");
                    if cand.is_file() {
                        ffprobe = Some(cand);
                    }
                }
            }
        }

        FfmpegBinaries { ffmpeg, ffprobe }
    })
}

pub fn ffmpeg_path() -> Option<PathBuf> {
    discover_binaries().ffmpeg.clone()
}

pub fn ffprobe_path() -> Option<PathBuf> {
    discover_binaries().ffprobe.clone()
}

pub fn new_silent_command(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn parse_frame_rate(rate: Option<&str>) -> Option<f64> {
    let s = rate?.trim();
    if s.is_empty() || s == "0/0" {
        return None;
    }
    if let Some((num_s, den_s)) = s.split_once('/') {
        let num: f64 = num_s.parse().ok()?;
        let den: f64 = den_s.parse().ok()?;
        if den <= 0.0 || num <= 0.0 {
            return None;
        }
        Some(((num / den) * 1000.0).round() / 1000.0)
    } else {
        let v: f64 = s.parse().ok()?;
        if v > 0.0 {
            Some((v * 1000.0).round() / 1000.0)
        } else {
            None
        }
    }
}

#[derive(Debug, Deserialize)]
struct FfprobeOutput {
    #[serde(default)]
    streams: Vec<FfprobeStream>,
    format: Option<FfprobeFormat>,
}

#[derive(Debug, Deserialize)]
struct FfprobeStream {
    codec_type: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    r_frame_rate: Option<String>,
    avg_frame_rate: Option<String>,
    disposition: Option<FfprobeDisposition>,
}

#[derive(Debug, Deserialize)]
struct FfprobeDisposition {
    attached_pic: Option<u8>,
}

#[derive(Debug, Deserialize)]
struct FfprobeFormat {
    duration: Option<String>,
}

pub fn probe_media(path: &Path) -> Result<ProbeInfo, String> {
    let ffprobe = ffprobe_path()
        .ok_or_else(|| "ffprobe not found. Install FFmpeg (winget install Gyan.FFmpeg).".to_string())?;

    let output = new_silent_command(&ffprobe)
        .args([
            "-v",
            "error",
            "-show_entries",
            "stream=codec_type,width,height,r_frame_rate,avg_frame_rate:stream_disposition=attached_pic:format=duration",
            "-of",
            "json",
        ])
        .arg(path)
        .output()
        .map_err(|e| format!("Failed to run ffprobe: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("ffprobe failed: {}", stderr.trim()));
    }

    let parsed: FfprobeOutput = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Failed to parse ffprobe JSON: {e}"))?;

    let duration_ms = parsed
        .format
        .and_then(|f| f.duration)
        .and_then(|d| d.parse::<f64>().ok())
        .map(|s| (s * 1000.0).round().max(0.0) as u64)
        .unwrap_or(0);

    let has_audio = parsed
        .streams
        .iter()
        .any(|s| s.codec_type.as_deref() == Some("audio"));

    // Real video stream (ignore attached_pic cover art inside MP3/FLAC/M4A)
    let video_stream = parsed.streams.iter().find(|s| {
        s.codec_type.as_deref() == Some("video")
            && s.disposition.as_ref().and_then(|d| d.attached_pic).unwrap_or(0) == 0
    });

    let has_video = video_stream.is_some();
    let width = video_stream.and_then(|v| v.width);
    let height = video_stream.and_then(|v| v.height);
    let fps = video_stream.and_then(|v| {
        parse_frame_rate(v.avg_frame_rate.as_deref())
            .or_else(|| parse_frame_rate(v.r_frame_rate.as_deref()))
    });

    Ok(ProbeInfo {
        duration_ms,
        width,
        height,
        fps,
        has_video,
        has_audio,
    })
}

/// Extract a representative thumbnail/cover frame from a video file (e.g. at 10% or 2s)
/// or embedded attached_pic from an audio container via ffmpeg.
pub fn extract_cover_frame(media_path: &Path, dest_jpg: &Path, is_video: bool) -> Result<bool, String> {
    let Some(ffmpeg) = ffmpeg_path() else {
        return Ok(false);
    };
    if let Some(parent) = dest_jpg.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("mkdir failed: {e}"))?;
    }

    let mut cmd = new_silent_command(&ffmpeg);
    cmd.args(["-y", "-v", "error"]);
    if is_video {
        cmd.args(["-ss", "2"]);
    }
    cmd.arg("-i").arg(media_path);
    if is_video {
        cmd.args([
            "-frames:v",
            "1",
            "-vf",
            "scale='min(640,iw)':-2",
            "-q:v",
            "3",
        ]);
    } else {
        cmd.args(["-an", "-vcodec", "mjpeg", "-frames:v", "1"]);
    }
    cmd.arg(dest_jpg)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());

    let ok = cmd.status().map(|s| s.success()).unwrap_or(false);
    if ok && dest_jpg.is_file() && std::fs::metadata(dest_jpg).map(|m| m.len() > 0).unwrap_or(false) {
        Ok(true)
    } else {
        let _ = std::fs::remove_file(dest_jpg);
        Ok(false)
    }
}

/// Extract stereo 44.1 kHz WAV soundtrack (mtime-cached against `media_path`).
pub fn extract_audio(media_path: &Path, wav_path: &Path) -> Result<bool, String> {
    let ffmpeg = ffmpeg_path()
        .ok_or_else(|| "ffmpeg not found. Install FFmpeg (winget install Gyan.FFmpeg).".to_string())?;

    if wav_path.is_file() {
        let src_mtime = std::fs::metadata(media_path).and_then(|m| m.modified()).ok();
        let wav_mtime = std::fs::metadata(wav_path).and_then(|m| m.modified()).ok();
        if let (Some(sm), Some(wm)) = (src_mtime, wav_mtime) {
            if wm >= sm {
                return Ok(false); // cache hit
            }
        }
    }

    if let Some(parent) = wav_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Failed creating work dir: {e}"))?;
    }

    let output = new_silent_command(&ffmpeg)
        .args(["-y", "-v", "error", "-i"])
        .arg(media_path)
        .args(["-vn", "-ac", "2", "-ar", "44100"])
        .arg(wav_path)
        .output()
        .map_err(|e| format!("Failed running ffmpeg audio extraction: {e}"))?;

    if !output.status.success() || !wav_path.is_file() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("ffmpeg audio extraction failed: {}", stderr.trim()));
    }
    Ok(true)
}

/// Cut a mono 16 kHz WAV excerpt for fast line-range forced alignment.
pub fn cut_audio(source_wav: &Path, start_ms: u64, end_ms: u64, out_wav: &Path) -> Result<(), String> {
    let ffmpeg = ffmpeg_path()
        .ok_or_else(|| "ffmpeg not found. Install FFmpeg (winget install Gyan.FFmpeg).".to_string())?;

    let dur_ms = end_ms.saturating_sub(start_ms).max(200);
    if let Some(parent) = out_wav.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Failed creating work dir: {e}"))?;
    }

    let output = new_silent_command(&ffmpeg)
        .args([
            "-y",
            "-v",
            "error",
            "-ss",
            &format!("{:.3}", start_ms as f64 / 1000.0),
            "-t",
            &format!("{:.3}", dur_ms as f64 / 1000.0),
            "-i",
        ])
        .arg(source_wav)
        .args(["-ac", "1", "-ar", "16000"])
        .arg(out_wav)
        .output()
        .map_err(|e| format!("Failed running ffmpeg cut_audio: {e}"))?;

    if !output.status.success() || !out_wav.is_file() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("ffmpeg cut_audio failed: {}", stderr.trim()));
    }
    Ok(())
}
