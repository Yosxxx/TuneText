use crate::core::ffmpeg;
use crate::core::jobs::{EngineState, EngineStatus};
use crate::core::logger;
use crate::core::projects::AppSettings;
use crate::worker::bootstrap;
use serde_json::{json, Value};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::Mutex;
use uuid::Uuid;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

struct RunningProcess {
    python_path: PathBuf,
    child: Child,
    stdin: ChildStdin,
    stdout_lines: Lines<BufReader<ChildStdout>>,
    last_used: Instant,
    is_warm: bool,
}

#[derive(Debug, Clone)]
pub struct WorkerProgress {
    pub step: Option<String>,
    pub progress: Option<f64>,
    pub log: Option<String>,
}

/// Manages the persistent warm Python AI sidecar process over JSON-Lines stdio RPC,
/// tracking GPU VRAM state and enforcing idle auto-unload.
pub struct WorkerSupervisor {
    proc: Arc<Mutex<Option<RunningProcess>>>,
    status: Arc<RwLock<EngineStatus>>,
    nvenc_available: bool,
}

impl WorkerSupervisor {
    pub fn new(nvenc_available: bool) -> Self {
        let initial = EngineStatus {
            state: EngineState::Idle,
            device: "auto".to_string(),
            model: None,
            vram_mb: None,
            nvenc_available,
            ffmpeg_path: ffmpeg::ffmpeg_path().map(|p| p.to_string_lossy().to_string()),
        };

        Self {
            proc: Arc::new(Mutex::new(None)),
            status: Arc::new(RwLock::new(initial)),
            nvenc_available,
        }
    }

    pub fn current_status(&self, settings: &AppSettings) -> EngineStatus {
        let mut st = self
            .status
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|_| EngineStatus {
                state: EngineState::Idle,
                device: "auto".to_string(),
                model: None,
                vram_mb: None,
                nvenc_available: self.nvenc_available,
                ffmpeg_path: ffmpeg::ffmpeg_path().map(|p| p.to_string_lossy().to_string()),
            });

        if st.state == EngineState::Idle && bootstrap::resolve_active_python(settings).is_err() {
            st.state = EngineState::Unconfigured;
        }
        st
    }

    pub fn update_status<F>(&self, app: Option<&AppHandle>, mutator: F)
    where
        F: FnOnce(&mut EngineStatus),
    {
        let snapshot = {
            let Ok(mut guard) = self.status.write() else {
                return;
            };
            mutator(&mut guard);
            guard.clone()
        };
        if let Some(handle) = app {
            let _ = handle.emit("engine://status", &snapshot);
        }
    }

    /// Spawn a background watchdog that automatically sends `unload` if the worker
    /// has stayed warm without activity past `settings.vram_idle_unload_sec`.
    pub fn spawn_idle_watchdog(
        self: &Arc<Self>,
        settings: Arc<RwLock<AppSettings>>,
        app: AppHandle,
    ) {
        let sup = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_secs(15));
            loop {
                ticker.tick().await;
                let idle_limit_sec = settings
                    .read()
                    .map(|s| s.vram_idle_unload_sec)
                    .unwrap_or(300);
                if idle_limit_sec == 0 {
                    continue;
                }

                let should_unload = {
                    let guard = sup.proc.lock().await;
                    match guard.as_ref() {
                        Some(rp) if rp.is_warm => {
                            rp.last_used.elapsed() >= Duration::from_secs(idle_limit_sec as u64)
                        }
                        _ => false,
                    }
                };

                if should_unload {
                    let _ = sup.unload_vram(Some(&app)).await;
                }
            }
        });
    }

    fn prepend_dirs_to_path(prepend: &[PathBuf], existing: Option<&std::ffi::OsStr>) -> Option<OsString> {
        let mut merged: Vec<PathBuf> = Vec::new();
        for dir in prepend {
            if !dir.as_os_str().is_empty() && !merged.iter().any(|p| p == dir) {
                merged.push(dir.clone());
            }
        }
        if let Some(raw) = existing {
            for dir in std::env::split_paths(raw) {
                if !merged.iter().any(|p| p == &dir) {
                    merged.push(dir);
                }
            }
        }
        if merged.is_empty() {
            None
        } else {
            std::env::join_paths(merged).ok()
        }
    }

    async fn spawn_worker(python_path: &Path, worker_script: &Path) -> Result<RunningProcess, String> {
        logger::log_event(
            "INFO",
            "worker",
            &format!(
                "Spawning Python AI worker: python={} script={}",
                python_path.display(),
                worker_script.display()
            ),
        );

        let mut cmd = Command::new(python_path);
        cmd.arg("-u")
            .arg(worker_script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .env("PYTHONIOENCODING", "utf-8")
            .env("PYTHONUNBUFFERED", "1")
            .kill_on_drop(true);

        let mut prepend_dirs = Vec::new();
        if let Some(dir) = ffmpeg::ffmpeg_path().and_then(|p| p.parent().map(PathBuf::from)) {
            prepend_dirs.push(dir);
        }
        if let Some(dir) = ffmpeg::ffprobe_path().and_then(|p| p.parent().map(PathBuf::from)) {
            prepend_dirs.push(dir);
        }
        if let Some(joined_path) = Self::prepend_dirs_to_path(&prepend_dirs, std::env::var_os("PATH").as_deref()) {
            cmd.env("PATH", joined_path);
        }

        #[cfg(windows)]
        {
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn Python AI worker ({}): {e}", python_path.display()))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Failed to open stdin pipe for AI worker".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to open stdout pipe for AI worker".to_string())?;
        let mut stdout_lines = BufReader::new(stdout).lines();

        // Wait for the initial {"type":"ready"} handshake
        let ready_line = tokio::time::timeout(Duration::from_secs(30), stdout_lines.next_line())
            .await
            .map_err(|_| "Timed out waiting for Python AI worker handshake".to_string())?
            .map_err(|e| format!("Failed reading worker handshake: {e}"))?
            .ok_or_else(|| "Python AI worker exited immediately before ready handshake".to_string())?;

        let parsed: Value = serde_json::from_str(ready_line.trim())
            .map_err(|e| format!("Invalid worker ready line ({ready_line}): {e}"))?;
        if parsed.get("type").and_then(|v| v.as_str()) != Some("ready") {
            return Err(format!("Unexpected worker startup message: {ready_line}"));
        }

        logger::log_event("INFO", "worker", "Python AI worker ready");

        Ok(RunningProcess {
            python_path: python_path.to_path_buf(),
            child,
            stdin,
            stdout_lines,
            last_used: Instant::now(),
            is_warm: false,
        })
    }

    /// Execute one JSON-Lines RPC request against the persistent warm worker.
    /// Automatically spawns (or respawns if exited / python path changed) the worker.
    pub async fn call<F>(
        &self,
        python_path: &Path,
        worker_script: &Path,
        mut payload: Value,
        cancel: Option<Arc<AtomicBool>>,
        app: Option<&AppHandle>,
        mut on_progress: F,
    ) -> Result<Value, String>
    where
        F: FnMut(WorkerProgress),
    {
        let cmd_name = payload
            .get("cmd")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let req_id = Uuid::new_v4().to_string();
        if let Some(obj) = payload.as_object_mut() {
            obj.insert("id".to_string(), Value::String(req_id.clone()));
        }

        let mut guard = self.proc.lock().await;

        // Check if existing process is alive and matches the requested python executable
        let need_spawn = match guard.as_mut() {
            None => true,
            Some(rp) => {
                let exited = matches!(rp.child.try_wait(), Ok(Some(_)) | Err(_));
                exited || rp.python_path != python_path
            }
        };

        if need_spawn {
            if let Some(mut old) = guard.take() {
                let _ = old.child.kill().await;
            }
            self.update_status(app, |st| {
                st.state = EngineState::Loading;
            });
            match Self::spawn_worker(python_path, worker_script).await {
                Ok(rp) => *guard = Some(rp),
                Err(err) => {
                    logger::log_event("ERROR", "worker", &format!("Worker spawn failed: {err}"));
                    self.update_status(app, |st| {
                        st.state = EngineState::Error;
                    });
                    return Err(err);
                }
            }
        }

        if cmd_name == "align" || cmd_name == "separate" {
            self.update_status(app, |st| {
                st.state = EngineState::Busy;
            });
        }

        let rp = guard
            .as_mut()
            .ok_or_else(|| "AI worker handle missing after spawn".to_string())?;

        let serialized = serde_json::to_string(&payload)
            .map_err(|e| format!("Failed to serialize worker command: {e}"))?;
        if let Err(e) = rp.stdin.write_all(format!("{serialized}\n").as_bytes()).await {
            *guard = None;
            self.update_status(app, |st| st.state = EngineState::Error);
            return Err(format!("Failed sending command to AI worker: {e}"));
        }
        if let Err(e) = rp.stdin.flush().await {
            *guard = None;
            self.update_status(app, |st| st.state = EngineState::Error);
            return Err(format!("Failed flushing AI worker stdin: {e}"));
        }

        loop {
            if cancel
                .as_ref()
                .map(|c| c.load(Ordering::SeqCst))
                .unwrap_or(false)
            {
                if let Some(mut dead) = guard.take() {
                    let _ = dead.child.kill().await;
                }
                self.update_status(app, |st| {
                    st.state = EngineState::Idle;
                    st.vram_mb = None;
                });
                return Err("Cancelled".to_string());
            }

            let next = tokio::time::timeout(Duration::from_millis(250), rp.stdout_lines.next_line()).await;
            let line = match next {
                Err(_) => continue, // timeout tick so we can check cancel flag promptly
                Ok(Ok(Some(l))) => l,
                Ok(Ok(None)) => {
                    *guard = None;
                    logger::log_event("ERROR", "worker", "Python AI worker terminated unexpectedly");
                    self.update_status(app, |st| {
                        st.state = EngineState::Error;
                        st.model = None;
                        st.vram_mb = None;
                    });
                    return Err("Python AI worker terminated unexpectedly".to_string());
                }
                Ok(Err(e)) => {
                    *guard = None;
                    logger::log_event("ERROR", "worker", &format!("Error reading from AI worker: {e}"));
                    self.update_status(app, |st| {
                        st.state = EngineState::Error;
                        st.model = None;
                        st.vram_mb = None;
                    });
                    return Err(format!("Error reading from AI worker: {e}"));
                }
            };

            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let msg: Value = match serde_json::from_str(trimmed) {
                Ok(v) => v,
                Err(_) => {
                    on_progress(WorkerProgress {
                        step: None,
                        progress: None,
                        log: Some(trimmed.to_string()),
                    });
                    continue;
                }
            };

            let msg_type = msg.get("type").and_then(|v| v.as_str()).unwrap_or("");
            match msg_type {
                "progress" => {
                    on_progress(WorkerProgress {
                        step: msg.get("step").and_then(|v| v.as_str()).map(|s| s.to_string()),
                        progress: msg.get("progress").and_then(|v| v.as_f64()),
                        log: msg.get("log").and_then(|v| v.as_str()).map(|s| s.to_string()),
                    });
                }
                "result" => {
                    rp.last_used = Instant::now();
                    let data = msg.get("data").cloned().unwrap_or(Value::Null);
                    if cmd_name == "align" {
                        rp.is_warm = true;
                        let vram_mb = data.get("vram_mb").and_then(|v| v.as_u64());
                        let model = data.get("model").and_then(|v| v.as_str()).map(|s| s.to_string());
                        let dev = data
                            .get("device")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_uppercase())
                            .unwrap_or_else(|| "CUDA".to_string());
                        self.update_status(app, |st| {
                            st.state = EngineState::Warm;
                            st.device = dev;
                            if model.is_some() {
                                st.model = model;
                            }
                            st.vram_mb = vram_mb;
                        });
                    } else if cmd_name == "unload" {
                        rp.is_warm = false;
                        self.update_status(app, |st| {
                            st.state = EngineState::Idle;
                            st.model = None;
                            st.vram_mb = None;
                        });
                    } else if cmd_name == "separate" {
                        rp.is_warm = false;
                        self.update_status(app, |st| {
                            st.state = EngineState::Idle;
                            st.model = None;
                            st.vram_mb = None;
                        });
                    }
                    return Ok(data);
                }
                "error" => {
                    rp.last_used = Instant::now();
                    let err_msg = msg
                        .get("error")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Unknown worker error")
                        .to_string();
                    logger::log_event(
                        "ERROR",
                        "worker",
                        &format!("Worker command '{cmd_name}' failed: {err_msg}"),
                    );
                    self.update_status(app, |st| {
                        st.state = if rp.is_warm {
                            EngineState::Warm
                        } else {
                            EngineState::Idle
                        };
                    });
                    return Err(err_msg);
                }
                _ => {}
            }
        }
    }

    /// Release GPU VRAM from the warm aligner without killing the worker process.
    pub async fn unload_vram(&self, app: Option<&AppHandle>) -> Result<EngineStatus, String> {
        let mut guard = self.proc.lock().await;
        if let Some(rp) = guard.as_mut() {
            let alive = matches!(rp.child.try_wait(), Ok(None));
            if alive {
                let req = json!({ "id": Uuid::new_v4().to_string(), "cmd": "unload" });
                if rp
                    .stdin
                    .write_all(format!("{}\n", req).as_bytes())
                    .await
                    .is_ok()
                    && rp.stdin.flush().await.is_ok()
                {
                    let _ = tokio::time::timeout(Duration::from_secs(10), rp.stdout_lines.next_line()).await;
                }
                rp.is_warm = false;
                rp.last_used = Instant::now();
            } else {
                *guard = None;
            }
        }
        drop(guard);

        logger::log_event("INFO", "worker", "Unloaded Python AI worker VRAM");

        self.update_status(app, |st| {
            st.state = EngineState::Idle;
            st.model = None;
            st.vram_mb = None;
        });

        Ok(self
            .status
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|_| EngineStatus {
                state: EngineState::Idle,
                device: "auto".to_string(),
                model: None,
                vram_mb: None,
                nvenc_available: self.nvenc_available,
                ffmpeg_path: ffmpeg::ffmpeg_path().map(|p| p.to_string_lossy().to_string()),
            }))
    }

    pub async fn kill_worker(&self, app: Option<&AppHandle>) {
        let mut guard = self.proc.lock().await;
        if let Some(mut rp) = guard.take() {
            let _ = rp.child.kill().await;
            logger::log_event("WARN", "worker", "Killed Python AI worker process");
        }
        drop(guard);
        self.update_status(app, |st| {
            st.state = EngineState::Idle;
            st.model = None;
            st.vram_mb = None;
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prepend_dirs_to_path_puts_ffmpeg_first_and_deduplicates() {
        let dir_a = PathBuf::from(r"C:\ffmpeg\bin");
        let dir_b = PathBuf::from(r"C:\other\bin");
        let existing = std::env::join_paths([&dir_b, &dir_a]).unwrap();
        let merged = WorkerSupervisor::prepend_dirs_to_path(
            &[dir_a.clone(), dir_a.clone()],
            Some(existing.as_os_str()),
        )
        .unwrap();
        let parts: Vec<PathBuf> = std::env::split_paths(&merged).collect();
        assert_eq!(parts, vec![dir_a, dir_b]);
    }
}
