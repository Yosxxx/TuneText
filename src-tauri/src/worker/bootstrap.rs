use crate::core::ffmpeg::new_silent_command;
use crate::core::jobs::JobManager;
use crate::core::projects::AppSettings;
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PythonEnvReport {
    pub python_path: String,
    pub exists: bool,
    pub python_version: Option<String>,
    pub torch_version: Option<String>,
    pub cuda_available: bool,
    pub gpu_name: Option<String>,
    pub vram_total_mb: Option<u64>,
    pub has_demucs: bool,
    pub has_stable_ts: bool,
    pub has_faster_whisper: bool,
    pub has_yt_dlp: bool,
    pub error: Option<String>,
}

impl PythonEnvReport {
    fn missing(path: String, err: impl Into<String>) -> Self {
        Self {
            python_path: path,
            exists: false,
            python_version: None,
            torch_version: None,
            cuda_available: false,
            gpu_name: None,
            vram_total_mb: None,
            has_demucs: false,
            has_stable_ts: false,
            has_faster_whisper: false,
            has_yt_dlp: false,
            error: Some(err.into()),
        }
    }
}

pub fn managed_engine_dir() -> PathBuf {
    let base = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("TuneText").join("engine")
}

pub fn managed_engine_python_path() -> PathBuf {
    #[cfg(windows)]
    {
        managed_engine_dir().join("Scripts").join("python.exe")
    }
    #[cfg(not(windows))]
    {
        managed_engine_dir().join("bin").join("python")
    }
}

/// Auto-detect existing compatible Python virtual environments on disk (read-only).
pub fn detect_existing_venvs() -> Vec<String> {
    let mut out = Vec::new();
    let mut candidates = Vec::new();

    candidates.push(managed_engine_python_path());

    if let Some(desktop) = dirs::desktop_dir() {
        candidates.push(desktop.join("LyricSyncer").join(".venv").join("Scripts").join("python.exe"));
        candidates.push(desktop.join("LRCLIB SYNC").join(".venv").join("Scripts").join("python.exe"));
    }
    candidates.push(PathBuf::from(r"C:\Users\Yos\Desktop\LyricSyncer\.venv\Scripts\python.exe"));
    candidates.push(PathBuf::from(r"C:\Users\Yos\Desktop\LRCLIB SYNC\.venv\Scripts\python.exe"));

    for c in candidates {
        if c.is_file() {
            let s = c.to_string_lossy().to_string();
            if !out.iter().any(|existing: &String| existing.eq_ignore_ascii_case(&s)) {
                out.push(s);
            }
        }
    }
    out
}

pub fn resolve_active_python(settings: &AppSettings) -> Result<PathBuf, String> {
    if settings.python_env_mode == "managed" {
        let p = managed_engine_python_path();
        if p.is_file() {
            return Ok(p);
        }
        return Err(format!(
            "Managed TuneText AI engine not installed yet ({}). Open AI Engine Setup to install it or link an existing .venv.",
            p.display()
        ));
    }

    let linked = settings.linked_python_path.trim();
    if !linked.is_empty() {
        let p = PathBuf::from(linked);
        if p.is_file() {
            return Ok(p);
        }
    }

    if let Some(first) = detect_existing_venvs().into_iter().next() {
        return Ok(PathBuf::from(first));
    }

    Err(
        "No Python AI environment configured. Open AI Engine Setup to link an existing .venv or run the 1-click managed install."
            .to_string(),
    )
}

pub fn resolve_worker_dir(app: Option<&AppHandle>) -> Result<PathBuf, String> {
    if let Some(handle) = app {
        if let Ok(res_dir) = handle.path().resource_dir() {
            let bundled = res_dir.join("worker");
            if bundled.join("main.py").is_file() {
                return Ok(bundled);
            }
            let up_bundled = res_dir.join("_up_").join("worker");
            if up_bundled.join("main.py").is_file() {
                return Ok(up_bundled);
            }
        }
    }

    // Dev/workspace fallbacks
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    if let Some(repo_root) = manifest_dir.parent() {
        let dev_worker = repo_root.join("worker");
        if dev_worker.join("main.py").is_file() {
            return Ok(dev_worker);
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        for cand in [cwd.join("worker"), cwd.join("..").join("worker")] {
            if cand.join("main.py").is_file() {
                return Ok(cand);
            }
        }
    }

    Err("Could not locate TuneText worker/main.py script.".to_string())
}

pub fn resolve_worker_script(app: Option<&AppHandle>) -> Result<PathBuf, String> {
    Ok(resolve_worker_dir(app)?.join("main.py"))
}

const INSPECT_SNIPPET: &str = r#"
import importlib.util, json, sys
def has(n):
    try:
        return importlib.util.find_spec(n) is not None
    except Exception:
        return False
info = {
    "python_version": sys.version.split()[0],
    "torch_version": None,
    "cuda_available": False,
    "gpu_name": None,
    "vram_total_mb": None,
    "has_demucs": has("demucs"),
    "has_stable_ts": has("stable_whisper"),
    "has_faster_whisper": has("faster_whisper"),
    "has_yt_dlp": has("yt_dlp"),
}
try:
    import torch
    info["torch_version"] = getattr(torch, "__version__", None)
    if torch.cuda.is_available():
        props = torch.cuda.get_device_properties(0)
        info["cuda_available"] = True
        info["gpu_name"] = props.name
        info["vram_total_mb"] = int(props.total_memory // (1024 * 1024))
except Exception:
    pass
print(json.dumps(info))
"#;

#[derive(Debug, Deserialize)]
struct RawInspect {
    python_version: Option<String>,
    torch_version: Option<String>,
    cuda_available: bool,
    gpu_name: Option<String>,
    vram_total_mb: Option<u64>,
    has_demucs: bool,
    has_stable_ts: bool,
    has_faster_whisper: bool,
    has_yt_dlp: bool,
}

pub fn inspect_python_env(python_path: &Path) -> PythonEnvReport {
    let path_str = python_path.to_string_lossy().to_string();
    if !python_path.is_file() {
        return PythonEnvReport::missing(path_str, "Python executable not found at path");
    }

    let output = new_silent_command(python_path)
        .args(["-c", INSPECT_SNIPPET])
        .output();

    let output = match output {
        Ok(o) => o,
        Err(e) => return PythonEnvReport::missing(path_str, format!("Failed to invoke python: {e}")),
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return PythonEnvReport {
            python_path: path_str,
            exists: true,
            python_version: None,
            torch_version: None,
            cuda_available: false,
            gpu_name: None,
            vram_total_mb: None,
            has_demucs: false,
            has_stable_ts: false,
            has_faster_whisper: false,
            has_yt_dlp: false,
            error: Some(if stderr.is_empty() {
                format!("Python exited with status {}", output.status)
            } else {
                stderr
            }),
        };
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let last_line = stdout.lines().rev().find(|l| l.trim().starts_with('{'));
    match last_line.and_then(|l| serde_json::from_str::<RawInspect>(l.trim()).ok()) {
        Some(raw) => PythonEnvReport {
            python_path: path_str,
            exists: true,
            python_version: raw.python_version,
            torch_version: raw.torch_version,
            cuda_available: raw.cuda_available,
            gpu_name: raw.gpu_name,
            vram_total_mb: raw.vram_total_mb,
            has_demucs: raw.has_demucs,
            has_stable_ts: raw.has_stable_ts,
            has_faster_whisper: raw.has_faster_whisper,
            has_yt_dlp: raw.has_yt_dlp,
            error: None,
        },
        None => PythonEnvReport {
            python_path: path_str,
            exists: true,
            python_version: None,
            torch_version: None,
            cuda_available: false,
            gpu_name: None,
            vram_total_mb: None,
            has_demucs: false,
            has_stable_ts: false,
            has_faster_whisper: false,
            has_yt_dlp: false,
            error: Some(format!("Unexpected python inspect output: {}", stdout.trim())),
        },
    }
}

fn find_program_in_path(names: &[&str]) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for name in names {
        for dir in std::env::split_paths(&path_var) {
            let cand = dir.join(name);
            if cand.is_file() {
                return Some(cand);
            }
            #[cfg(windows)]
            if !name.ends_with(".exe") {
                let exe = dir.join(format!("{name}.exe"));
                if exe.is_file() {
                    return Some(exe);
                }
            }
        }
    }
    None
}

fn run_streaming_command(
    program: &Path,
    args: &[String],
    job_id: &str,
    step: &str,
    base_progress: f64,
    jobs: &JobManager,
    cancel: &Arc<AtomicBool>,
    app: Option<&AppHandle>,
) -> Result<(), String> {
    jobs.update_progress(
        job_id,
        Some(step),
        Some(base_progress),
        Some(format!("$ {} {}", program.display(), args.join(" "))),
        app,
    );

    let mut child = new_silent_command(program)
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to start {}: {e}", program.display()))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let jobs_err = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let stderr_buf = jobs_err.clone();
    let stderr_handle = std::thread::spawn(move || {
        if let Some(se) = stderr {
            let reader = BufReader::new(se);
            for line in reader.lines().map_while(Result::ok) {
                let trimmed = line.trim().to_string();
                if !trimmed.is_empty() {
                    if let Ok(mut g) = stderr_buf.lock() {
                        if g.len() > 200 {
                            g.remove(0);
                        }
                        g.push(trimmed);
                    }
                }
            }
        }
    });

    if let Some(so) = stdout {
        let reader = BufReader::new(so);
        for line in reader.lines().map_while(Result::ok) {
            if cancel.load(Ordering::SeqCst) {
                let _ = child.kill();
                return Err("Cancelled".to_string());
            }
            let trimmed = line.trim().to_string();
            if !trimmed.is_empty() {
                jobs.update_progress(job_id, None, None, Some(trimmed), app);
            }
        }
    }

    let status = child
        .wait()
        .map_err(|e| format!("Failed waiting for {}: {e}", program.display()))?;
    let _ = stderr_handle.join();

    if cancel.load(Ordering::SeqCst) {
        return Err("Cancelled".to_string());
    }

    if !status.success() {
        let tail = jobs_err
            .lock()
            .ok()
            .map(|v| v.iter().rev().take(8).cloned().collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n"))
            .unwrap_or_default();
        return Err(if tail.is_empty() {
            format!("Command failed with exit status {status}")
        } else {
            format!("Command failed ({status}): {tail}")
        });
    }

    Ok(())
}

/// Install specific pip packages (e.g. `faster-whisper`) into a user-chosen Python environment.
pub fn install_packages(
    python_path: &Path,
    packages: &[String],
    job_id: &str,
    jobs: &JobManager,
    cancel: &Arc<AtomicBool>,
    app: Option<&AppHandle>,
) -> Result<PythonEnvReport, String> {
    if !python_path.is_file() {
        return Err(format!("Python executable not found: {}", python_path.display()));
    }
    if packages.is_empty() {
        return Err("No packages specified".to_string());
    }

    let mut args = vec![
        "-m".to_string(),
        "pip".to_string(),
        "install".to_string(),
        "--upgrade".to_string(),
    ];
    args.extend(packages.iter().cloned());

    run_streaming_command(
        python_path,
        &args,
        job_id,
        &format!("Installing {}", packages.join(", ")),
        0.15,
        jobs,
        cancel,
        app,
    )?;

    jobs.update_progress(job_id, Some("Verifying environment…"), Some(0.9), None, app);
    Ok(inspect_python_env(python_path))
}

/// Create and populate the standalone managed engine in `%LOCALAPPDATA%\TuneText\engine`.
pub fn install_managed_engine(
    use_cuda: bool,
    worker_dir: &Path,
    job_id: &str,
    jobs: &JobManager,
    cancel: &Arc<AtomicBool>,
    app: Option<&AppHandle>,
) -> Result<PythonEnvReport, String> {
    let engine_dir = managed_engine_dir();
    if let Some(parent) = engine_dir.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create engine directory: {e}"))?;
    }

    let req_file = worker_dir.join(if use_cuda {
        "requirements-cuda.txt"
    } else {
        "requirements-cpu.txt"
    });
    if !req_file.is_file() {
        return Err(format!("Requirements file not found: {}", req_file.display()));
    }

    let managed_py = managed_engine_python_path();
    let uv = find_program_in_path(&["uv"]);

    if !managed_py.is_file() {
        if let Some(ref uv_bin) = uv {
            run_streaming_command(
                uv_bin,
                &[
                    "venv".to_string(),
                    "--python".to_string(),
                    "3.12".to_string(),
                    engine_dir.to_string_lossy().to_string(),
                ],
                job_id,
                "Creating managed Python 3.12 environment (uv)…",
                0.10,
                jobs,
                cancel,
                app,
            )?;
        } else {
            let sys_py = find_program_in_path(&["python", "python3", "py"])
                .ok_or_else(|| "Neither `uv` nor `python` was found on PATH. Install Python 3.12 or link an existing .venv.".to_string())?;
            run_streaming_command(
                &sys_py,
                &[
                    "-m".to_string(),
                    "venv".to_string(),
                    engine_dir.to_string_lossy().to_string(),
                ],
                job_id,
                "Creating managed Python environment…",
                0.10,
                jobs,
                cancel,
                app,
            )?;
        }
    }

    if let Some(uv_bin) = uv {
        run_streaming_command(
            &uv_bin,
            &[
                "pip".to_string(),
                "install".to_string(),
                "--python".to_string(),
                managed_py.to_string_lossy().to_string(),
                "-r".to_string(),
                req_file.to_string_lossy().to_string(),
            ],
            job_id,
            if use_cuda {
                "Installing CUDA AI engine packages (uv)…"
            } else {
                "Installing CPU AI engine packages (uv)…"
            },
            0.30,
            jobs,
            cancel,
            app,
        )?;
    } else {
        run_streaming_command(
            &managed_py,
            &[
                "-m".to_string(),
                "pip".to_string(),
                "install".to_string(),
                "-r".to_string(),
                req_file.to_string_lossy().to_string(),
            ],
            job_id,
            if use_cuda {
                "Installing CUDA AI engine packages (pip)…"
            } else {
                "Installing CPU AI engine packages (pip)…"
            },
            0.30,
            jobs,
            cancel,
            app,
        )?;
    }

    jobs.update_progress(job_id, Some("Verifying managed engine…"), Some(0.92), None, app);
    Ok(inspect_python_env(&managed_py))
}
