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

/// Test NVIDIA NVENC capability once per session and cache result.
pub fn probe_nvenc() -> bool {
    static NVENC: OnceLock<bool> = OnceLock::new();
    *NVENC.get_or_init(|| {
        let Some(ffmpeg) = ffmpeg_path() else {
            return false;
        };
        let status = new_silent_command(&ffmpeg)
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=black:s=64x64:d=0.1",
                "-c:v",
                "h264_nvenc",
                "-f",
                "null",
                "-",
            ])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
        matches!(status, Ok(s) if s.success())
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

#[derive(Debug, Clone)]
pub struct VideoExportOptions {
    pub media_path: PathBuf,
    pub is_video: bool,
    pub cover_path: Option<PathBuf>,
    pub audio_bg_style: String,
    pub exports_dir: PathBuf,
    pub ass_content: String,
    pub output_path: PathBuf,
    pub width: u32,
    pub height: u32,
    pub fit: String,
    pub duration_ms: u64,
    pub use_nvenc: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoExportResult {
    pub file_path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub encoder: String,
    pub width: u32,
    pub height: u32,
}

fn ensure_even(n: u32) -> u32 {
    let clamped = n.max(64);
    (clamped / 2) * 2
}

fn build_render_args(
    opts: &VideoExportOptions,
    w: u32,
    h: u32,
    use_nvenc: bool,
) -> Vec<String> {
    let mut args = vec![
        "-y".to_string(),
        "-v".to_string(),
        "error".to_string(),
        "-progress".to_string(),
        "pipe:1".to_string(),
        "-nostats".to_string(),
    ];

    if opts.is_video {
        args.push("-i".to_string());
        args.push(opts.media_path.to_string_lossy().to_string());

        let frame_vf = if opts.fit == "cover" {
            format!("scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}")
        } else {
            format!(
                "scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=#161618"
            )
        };
        args.push("-vf".to_string());
        args.push(format!("{frame_vf},ass=karaoke.ass"));
    } else if opts.audio_bg_style != "solid" && opts.cover_path.as_ref().is_some_and(|p| p.is_file()) {
        let cover = opts.cover_path.as_ref().unwrap();
        args.extend([
            "-loop".to_string(),
            "1".to_string(),
            "-framerate".to_string(),
            "30".to_string(),
            "-i".to_string(),
            cover.to_string_lossy().to_string(),
            "-i".to_string(),
            opts.media_path.to_string_lossy().to_string(),
        ]);

        let card = ensure_even(((w.min(h) as f64) * 0.44).round() as u32);
        let blur_sigma = if opts.audio_bg_style == "dark-card" { 18 } else { 28 };
        let dim = if opts.audio_bg_style == "dark-card" { -0.35 } else { -0.22 };
        let card_y = ((h as f64) * 0.16).round() as u32;

        // Single-pass blurred ambient backdrop + sharp centered album art card + ASS karaoke
        let fc = format!(
            "[0:v]split=2[bg0][fg0];\
             [bg0]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},boxblur={blur_sigma}:2,eq=brightness={dim}:saturation=1.15[bg];\
             [fg0]scale={card}:{card}:force_original_aspect_ratio=decrease[fg];\
             [bg][fg]overlay=(W-w)/2:{card_y}:shortest=1,ass=karaoke.ass[vout]"
        );

        args.extend([
            "-filter_complex".to_string(),
            fc,
            "-map".to_string(),
            "[vout]".to_string(),
            "-map".to_string(),
            "1:a:0".to_string(),
            "-shortest".to_string(),
        ]);
    } else {
        // Solid neutral charcoal studio stage for audio-only without cover art
        args.extend([
            "-f".to_string(),
            "lavfi".to_string(),
            "-i".to_string(),
            format!("color=c=#18181B:s={w}x{h}:r=30"),
            "-i".to_string(),
            opts.media_path.to_string_lossy().to_string(),
            "-vf".to_string(),
            "ass=karaoke.ass".to_string(),
            "-map".to_string(),
            "0:v:0".to_string(),
            "-map".to_string(),
            "1:a:0".to_string(),
            "-shortest".to_string(),
        ]);
    }

    if use_nvenc {
        args.extend([
            "-c:v".to_string(),
            "h264_nvenc".to_string(),
            "-preset".to_string(),
            "p4".to_string(),
            "-cq".to_string(),
            "20".to_string(),
        ]);
    } else {
        args.extend([
            "-c:v".to_string(),
            "libx264".to_string(),
            "-preset".to_string(),
            "veryfast".to_string(),
            "-crf".to_string(),
            "20".to_string(),
        ]);
    }

    args.extend([
        "-pix_fmt".to_string(),
        "yuv420p".to_string(),
        "-c:a".to_string(),
        "aac".to_string(),
        "-b:a".to_string(),
        "192k".to_string(),
        "-movflags".to_string(),
        "+faststart".to_string(),
        opts.output_path.to_string_lossy().to_string(),
    ]);

    args
}

fn run_ffmpeg_render_pass<F>(
    ffmpeg: &Path,
    cwd: &Path,
    args: &[String],
    duration_ms: u64,
    cancel: &std::sync::Arc<std::sync::atomic::AtomicBool>,
    on_progress: &mut F,
) -> Result<(), String>
where
    F: FnMut(f64, Option<String>),
{
    use std::io::{BufRead, BufReader};
    use std::process::Stdio;
    use std::sync::atomic::Ordering;

    let mut child = new_silent_command(ffmpeg)
        .current_dir(cwd)
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to launch ffmpeg: {e}"))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let err_lines = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let err_clone = err_lines.clone();
    let stderr_thread = std::thread::spawn(move || {
        if let Some(se) = stderr {
            for line in BufReader::new(se).lines().map_while(Result::ok) {
                let t = line.trim().to_string();
                if !t.is_empty() {
                    if let Ok(mut g) = err_clone.lock() {
                        g.push(t);
                    }
                }
            }
        }
    });

    if let Some(so) = stdout {
        for line in BufReader::new(so).lines().map_while(Result::ok) {
            if cancel.load(Ordering::SeqCst) {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Cancelled".to_string());
            }
            let trimmed = line.trim();
            if let Some(us_str) = trimmed
                .strip_prefix("out_time_us=")
                .or_else(|| trimmed.strip_prefix("out_time_ms="))
            {
                if let Ok(us) = us_str.parse::<u64>() {
                    if duration_ms > 0 {
                        let done_ms = us as f64 / 1000.0;
                        let frac = (done_ms / duration_ms as f64).clamp(0.0, 0.99);
                        on_progress(frac, None);
                    }
                }
            }
        }
    }

    let status = child
        .wait()
        .map_err(|e| format!("Failed waiting for ffmpeg: {e}"))?;
    let _ = stderr_thread.join();

    if cancel.load(Ordering::SeqCst) {
        return Err("Cancelled".to_string());
    }

    if !status.success() {
        let msg = err_lines
            .lock()
            .ok()
            .map(|v| v.join(" | "))
            .unwrap_or_default();
        return Err(if msg.is_empty() {
            format!("ffmpeg exited with status {status}")
        } else {
            format!("ffmpeg render error: {msg}")
        });
    }

    Ok(())
}

/// Render a burned-in karaoke `.mp4` (video or audio-only album-art stage) using
/// `h264_nvenc` when enabled & supported, with automatic `libx264` CPU fallback.
pub fn render_karaoke_video<F>(
    opts: &VideoExportOptions,
    cancel: &std::sync::Arc<std::sync::atomic::AtomicBool>,
    mut on_progress: F,
) -> Result<VideoExportResult, String>
where
    F: FnMut(f64, Option<String>),
{
    let ffmpeg = ffmpeg_path()
        .ok_or_else(|| "ffmpeg not found. Install FFmpeg (winget install Gyan.FFmpeg).".to_string())?;

    std::fs::create_dir_all(&opts.exports_dir)
        .map_err(|e| format!("Failed creating exports directory: {e}"))?;
    if let Some(parent) = opts.output_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed creating output directory: {e}"))?;
        }
    }

    let w = ensure_even(opts.width);
    let h = ensure_even(opts.height);

    // Write karaoke.ass inside exports_dir so `ass=karaoke.ass` avoids Windows drive-letter colon escaping
    let ass_file = opts.exports_dir.join("karaoke.ass");
    std::fs::write(&ass_file, opts.ass_content.as_bytes())
        .map_err(|e| format!("Failed writing karaoke.ass: {e}"))?;

    let want_nvenc = opts.use_nvenc && probe_nvenc();
    let mut active_encoder = if want_nvenc { "h264_nvenc" } else { "libx264" };

    on_progress(
        0.02,
        Some(format!(
            "Starting {}x{} karaoke render ({}, {})…",
            w,
            h,
            active_encoder,
            if opts.is_video { "video" } else { "audio-stage" }
        )),
    );

    let args = build_render_args(opts, w, h, want_nvenc);
    let first_attempt = run_ffmpeg_render_pass(
        &ffmpeg,
        &opts.exports_dir,
        &args,
        opts.duration_ms,
        cancel,
        &mut on_progress,
    );

    if let Err(err) = first_attempt {
        if err == "Cancelled" {
            let _ = std::fs::remove_file(&opts.output_path);
            return Err(err);
        }
        if want_nvenc {
            active_encoder = "libx264";
            on_progress(
                0.03,
                Some(format!(
                    "NVENC failed ({err}); falling back automatically to libx264 CPU…"
                )),
            );
            let cpu_args = build_render_args(opts, w, h, false);
            run_ffmpeg_render_pass(
                &ffmpeg,
                &opts.exports_dir,
                &cpu_args,
                opts.duration_ms,
                cancel,
                &mut on_progress,
            )?;
        } else {
            return Err(err);
        }
    }

    let meta = std::fs::metadata(&opts.output_path)
        .map_err(|_| "FFmpeg finished but output MP4 file is missing".to_string())?;
    if meta.len() == 0 {
        return Err("FFmpeg produced an empty MP4 file".to_string());
    }

    on_progress(1.0, Some(format!("Rendered {} ({} bytes)", opts.output_path.display(), meta.len())));

    Ok(VideoExportResult {
        file_path: opts.output_path.to_string_lossy().to_string(),
        file_name: opts
            .output_path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "export.mp4".to_string()),
        size_bytes: meta.len(),
        encoder: active_encoder.to_string(),
        width: w,
        height: h,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn render_karaoke_audio_stage_nvenc_or_cpu_smoke() {
        if ffmpeg_path().is_none() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let wav_path = dir.path().join("tone.wav");
        // Generate a 1-second silent/tone WAV via ffmpeg
        let status = new_silent_command(&ffmpeg_path().unwrap())
            .args([
                "-y",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=1.2",
                "-ar",
                "44100",
                "-ac",
                "2",
            ])
            .arg(&wav_path)
            .status()
            .unwrap();
        assert!(status.success());

        let doc = crate::core::lyricsfile::LyricsDoc {
            version: "1.0".to_string(),
            metadata: crate::core::lyricsfile::LyricsMetadata::default(),
            lines: vec![crate::core::lyricsfile::Line {
                text: "Hello TuneText".to_string(),
                start_ms: 100,
                end_ms: 1000,
                role: None,
                words: Some(vec![
                    crate::core::lyricsfile::Word {
                        text: "Hello ".to_string(),
                        start_ms: 100,
                        end_ms: None,
                        parked: None,
                    },
                    crate::core::lyricsfile::Word {
                        text: "TuneText".to_string(),
                        start_ms: 500,
                        end_ms: None,
                        parked: None,
                    },
                ]),
            }],
        };
        let style = crate::core::ass::KaraokeStyle::default();
        let ass_text = crate::core::ass::to_ass(&doc, 640, 360, &style);

        let out_mp4 = dir.path().join("exports").join("test_audio_stage.mp4");
        let opts = VideoExportOptions {
            media_path: wav_path,
            is_video: false,
            cover_path: None,
            audio_bg_style: "solid".to_string(),
            exports_dir: dir.path().join("exports"),
            ass_content: ass_text,
            output_path: out_mp4.clone(),
            width: 640,
            height: 360,
            fit: "contain".to_string(),
            duration_ms: 1200,
            use_nvenc: true,
        };
        let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let res = render_karaoke_video(&opts, &cancel, |_, _| {}).unwrap();
        assert!(out_mp4.is_file());
        assert!(res.size_bytes > 1000);
        assert_eq!(res.width, 640);
        assert_eq!(res.height, 360);
    }
}
