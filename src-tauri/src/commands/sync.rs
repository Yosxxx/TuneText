use crate::core::ffmpeg;
use crate::core::jobs::{EngineStatus, JobInfo};
use crate::core::logger;
use crate::core::lyricsfile::{Line, LyricsDoc, LyricsMetadata, SongMeta, Word};
use crate::core::projects::{MediaMode, SaveProjectParams, WorkspaceStore};
use crate::core::waveform;
use crate::state::AppState;
use crate::worker::bootstrap::{self, PythonEnvReport};
use serde::Deserialize;
use serde_json::json;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, State};

#[derive(Debug, Deserialize)]
pub struct AutoSyncParams {
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub model: Option<String>,
    pub language: Option<String>,
    pub device: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ResyncRangeParams {
    #[serde(rename = "projectId")]
    pub project_id: String,
    #[serde(rename = "firstLine")]
    pub first_line: usize,
    #[serde(rename = "lastLine")]
    pub last_line: usize,
    #[serde(rename = "padMs")]
    pub pad_ms: Option<u64>,
    pub model: Option<String>,
    pub language: Option<String>,
    pub device: Option<String>,
}

#[derive(Debug, Deserialize)]
struct WorkerAlignedWord {
    text: String,
    start_ms: u64,
}

#[derive(Debug, Deserialize)]
struct WorkerAlignedLine {
    text: String,
    start_ms: u64,
    end_ms: u64,
    #[serde(default)]
    words: Vec<WorkerAlignedWord>,
}

fn collect_non_empty_range(lines: &[Line], first: usize, last: usize) -> Vec<(usize, String)> {
    if lines.is_empty() || first >= lines.len() {
        return Vec::new();
    }
    let end = last.min(lines.len() - 1);
    if first > end {
        return Vec::new();
    }
    (first..=end)
        .filter_map(|orig_idx| {
            let trimmed = lines[orig_idx].text.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some((orig_idx, trimmed.to_string()))
            }
        })
        .collect()
}

fn merge_aligned_lines(
    existing: &[Line],
    indexed: &[(usize, String)],
    aligned: Vec<Line>,
    offset_ms: u64,
) -> Result<Vec<Line>, String> {
    if aligned.len() != indexed.len() {
        return Err(format!(
            "Aligner returned {} line(s) for {} non-empty lyric line(s)",
            aligned.len(),
            indexed.len()
        ));
    }

    let mut merged = existing.to_vec();
    for ((orig_idx, _), mut new_ln) in indexed.iter().zip(aligned.into_iter()) {
        if offset_ms > 0 {
            new_ln.start_ms = new_ln.start_ms.saturating_add(offset_ms);
            new_ln.end_ms = new_ln.end_ms.saturating_add(offset_ms);
            if let Some(ref mut ws) = new_ln.words {
                for w in ws.iter_mut() {
                    w.start_ms = w.start_ms.saturating_add(offset_ms);
                }
            }
        }
        new_ln.role = merged[*orig_idx].role.clone();
        merged[*orig_idx] = new_ln;
    }
    Ok(merged)
}

fn apply_ytdlp_metadata_backfill(meta: &mut SongMeta, data: &serde_json::Value) -> bool {
    let mut changed = false;
    let title_is_blank_or_placeholder = meta.title.trim().is_empty()
        || meta.title.trim().eq_ignore_ascii_case("Untitled Project");
    if title_is_blank_or_placeholder {
        if let Some(t) = data
            .get("title")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            meta.title = t.to_string();
            changed = true;
        }
    }
    if meta.artist.trim().is_empty() {
        if let Some(a) = data
            .get("artist")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            meta.artist = a.to_string();
            changed = true;
        }
    }
    if meta.album.trim().is_empty() {
        if let Some(al) = data
            .get("album")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            meta.album = al.to_string();
            changed = true;
        }
    }
    changed
}

fn parse_aligned_lines(data: &serde_json::Value) -> Result<Vec<Line>, String> {
    let raw = data
        .get("lines")
        .cloned()
        .ok_or_else(|| "AI worker returned no aligned lines".to_string())?;
    let parsed: Vec<WorkerAlignedLine> = serde_json::from_value(raw)
        .map_err(|e| format!("Failed parsing aligned lines from worker: {e}"))?;

    Ok(parsed
        .into_iter()
        .map(|l| Line {
            text: l.text,
            start_ms: l.start_ms,
            end_ms: l.end_ms,
            role: None,
            words: if l.words.is_empty() {
                None
            } else {
                Some(
                    l.words
                        .into_iter()
                        .map(|w| Word {
                            text: w.text,
                            start_ms: w.start_ms,
                            end_ms: None,
                            parked: None,
                        })
                        .collect(),
                )
            },
        })
        .collect())
}

#[tauri::command]
pub async fn detect_python_envs() -> Vec<String> {
    tokio::task::spawn_blocking(bootstrap::detect_existing_venvs)
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn inspect_engine_env(
    state: State<'_, AppState>,
    python_path: Option<String>,
) -> Result<PythonEnvReport, String> {
    let target = match python_path.filter(|s| !s.trim().is_empty()) {
        Some(p) => PathBuf::from(p),
        None => {
            let settings = state
                .settings
                .read()
                .map_err(|_| "Settings lock poisoned".to_string())?
                .clone();
            match bootstrap::resolve_active_python(&settings) {
                Ok(p) => p,
                Err(_) => bootstrap::managed_engine_python_path(),
            }
        }
    };

    tokio::task::spawn_blocking(move || bootstrap::inspect_python_env(&target))
        .await
        .map_err(|e| format!("Inspect task panicked: {e}"))
}

#[tauri::command]
pub fn install_worker_packages(
    app: AppHandle,
    state: State<'_, AppState>,
    python_path: String,
    packages: Vec<String>,
) -> Result<JobInfo, String> {
    let (job, cancel) =
        state
            .jobs
            .create_job("setup", "engine", "Installing Python packages…", Some(&app));
    let job_id = job.id.clone();
    let jobs = Arc::clone(&state.jobs);
    let app_handle = app.clone();
    let py = PathBuf::from(python_path);

    tauri::async_runtime::spawn(async move {
        let j_clone = Arc::clone(&jobs);
        let jid = job_id.clone();
        let app_c = app_handle.clone();
        let res = tokio::task::spawn_blocking(move || {
            bootstrap::install_packages(&py, &packages, &jid, &j_clone, &cancel, Some(&app_c))
        })
        .await;

        match res {
            Ok(Ok(report)) => {
                jobs.finish_job(&job_id, serde_json::to_value(report).ok(), Some(&app_handle));
            }
            Ok(Err(e)) if e == "Cancelled" => {}
            Ok(Err(e)) => jobs.fail_job(&job_id, e, Some(&app_handle)),
            Err(e) => jobs.fail_job(&job_id, format!("Install task panicked: {e}"), Some(&app_handle)),
        }
    });

    Ok(job)
}

#[tauri::command]
pub fn setup_managed_engine(
    app: AppHandle,
    state: State<'_, AppState>,
    use_cuda: bool,
) -> Result<JobInfo, String> {
    let worker_dir = bootstrap::resolve_worker_dir(Some(&app))?;
    let (job, cancel) = state.jobs.create_job(
        "setup",
        "engine",
        "Setting up managed TuneText AI engine…",
        Some(&app),
    );
    let job_id = job.id.clone();
    let jobs = Arc::clone(&state.jobs);
    let settings_arc = Arc::clone(&state.settings);
    let app_handle = app.clone();

    tauri::async_runtime::spawn(async move {
        let j_clone = Arc::clone(&jobs);
        let jid = job_id.clone();
        let app_c = app_handle.clone();
        let res = tokio::task::spawn_blocking(move || {
            bootstrap::install_managed_engine(
                use_cuda,
                &worker_dir,
                &jid,
                &j_clone,
                &cancel,
                Some(&app_c),
            )
        })
        .await;

        match res {
            Ok(Ok(report)) => {
                if let Ok(mut guard) = settings_arc.write() {
                    guard.python_env_mode = "managed".to_string();
                    let _ = crate::core::projects::save_settings(&guard);
                }
                jobs.finish_job(&job_id, serde_json::to_value(report).ok(), Some(&app_handle));
            }
            Ok(Err(e)) if e == "Cancelled" => {}
            Ok(Err(e)) => jobs.fail_job(&job_id, e, Some(&app_handle)),
            Err(e) => jobs.fail_job(&job_id, format!("Engine setup panicked: {e}"), Some(&app_handle)),
        }
    });

    Ok(job)
}

#[tauri::command]
pub async fn free_vram(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<EngineStatus, String> {
    state.supervisor.unload_vram(Some(&app)).await
}

#[tauri::command]
pub fn separate_vocals_only(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    device: Option<String>,
) -> Result<JobInfo, String> {
    let settings = state
        .settings
        .read()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .clone();
    let python_path = bootstrap::resolve_active_python(&settings)?;
    let worker_script = bootstrap::resolve_worker_script(Some(&app))?;
    let store = WorkspaceStore::new(&settings.workspace_dir)?;
    let proj = store.read_project(&project_id)?;
    let media_path = store
        .resolve_media_path(&project_id, &proj)?
        .filter(|p| p.is_file())
        .ok_or_else(|| "Project media file is missing. Relink or attach media first.".to_string())?;
    let project_dir = store.project_dir(&project_id)?;

    let (job, cancel) =
        state
            .jobs
            .create_job("separate", &project_id, "Extracting audio…", Some(&app));
    let job_id = job.id.clone();
    let jobs = Arc::clone(&state.jobs);
    let supervisor = Arc::clone(&state.supervisor);
    let app_handle = app.clone();
    let dev = device.unwrap_or_else(|| "auto".to_string());

    tauri::async_runtime::spawn(async move {
        let work_dir = project_dir.join("work");
        let wav_path = work_dir.join("source.wav");

        jobs.update_progress(&job_id, Some("Extracting source audio…"), Some(0.1), None, Some(&app_handle));
        let mp = media_path.clone();
        let wp = wav_path.clone();
        let ext_res = tokio::task::spawn_blocking(move || ffmpeg::extract_audio(&mp, &wp)).await;
        match ext_res {
            Ok(Ok(_)) => {}
            Ok(Err(e)) => {
                jobs.fail_job(&job_id, e, Some(&app_handle));
                return;
            }
            Err(e) => {
                jobs.fail_job(&job_id, format!("Audio extract panicked: {e}"), Some(&app_handle));
                return;
            }
        }

        if cancel.load(Ordering::SeqCst) {
            return;
        }

        jobs.update_progress(
            &job_id,
            Some("Separating vocals (htdemucs)…"),
            Some(0.2),
            None,
            Some(&app_handle),
        );

        let payload = json!({
            "cmd": "separate",
            "wav_path": wav_path.to_string_lossy(),
            "work_dir": work_dir.to_string_lossy(),
            "device": dev,
        });

        let j_ref = Arc::clone(&jobs);
        let jid = job_id.clone();
        let app_c = app_handle.clone();
        let sep_res = supervisor
            .call(
                &python_path,
                &worker_script,
                payload,
                Some(cancel.clone()),
                Some(&app_handle),
                move |p| {
                    let mapped = p.progress.map(|v| 0.2 + v * 0.7);
                    j_ref.update_progress(&jid, p.step.as_deref(), mapped, p.log, Some(&app_c));
                },
            )
            .await;

        match sep_res {
            Ok(data) => {
                let vocals = work_dir.join("separated").join("htdemucs").join("vocals.wav");
                if vocals.is_file() {
                    jobs.update_progress(
                        &job_id,
                        Some("Generating vocals waveform peaks…"),
                        Some(0.93),
                        None,
                        Some(&app_handle),
                    );
                    let peaks_bin = work_dir.join("vocals.peaks.bin");
                    let _ = tokio::task::spawn_blocking(move || waveform::ensure_peaks(&vocals, &peaks_bin)).await;
                }
                jobs.finish_job(&job_id, Some(data), Some(&app_handle));
            }
            Err(e) if e == "Cancelled" => {}
            Err(e) => jobs.fail_job(&job_id, e, Some(&app_handle)),
        }
    });

    Ok(job)
}

#[tauri::command]
pub fn run_auto_sync(
    app: AppHandle,
    state: State<'_, AppState>,
    params: AutoSyncParams,
) -> Result<JobInfo, String> {
    let settings = state
        .settings
        .read()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .clone();
    let python_path = bootstrap::resolve_active_python(&settings)?;
    let worker_script = bootstrap::resolve_worker_script(Some(&app))?;
    let store = WorkspaceStore::new(&settings.workspace_dir)?;
    let proj = store.read_project(&params.project_id)?;
    let media_path = store
        .resolve_media_path(&params.project_id, &proj)?
        .filter(|p| p.is_file())
        .ok_or_else(|| "Attach or relink project media before running Auto-Sync.".to_string())?;
    let existing_doc = store
        .read_doc(&params.project_id)?
        .filter(|d| !d.lines.is_empty())
        .ok_or_else(|| "Import lyrics first before running Auto-Sync.".to_string())?;
    let project_dir = store.project_dir(&params.project_id)?;

    let indexed_lines = collect_non_empty_range(&existing_doc.lines, 0, existing_doc.lines.len() - 1);
    if indexed_lines.is_empty() {
        return Err("Import non-empty lyrics first before running Auto-Sync.".to_string());
    }

    let (job, cancel) = state.jobs.create_job(
        "sync",
        &params.project_id,
        "Preparing Auto-Sync…",
        Some(&app),
    );
    let job_id = job.id.clone();
    let jobs = Arc::clone(&state.jobs);
    let supervisor = Arc::clone(&state.supervisor);
    let app_handle = app.clone();
    let workspace_dir = settings.workspace_dir.clone();
    let model = params.model.unwrap_or_else(|| "large-v3-turbo".to_string());
    let language = params
        .language
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            if proj.meta.language.trim().is_empty() {
                "en".to_string()
            } else {
                proj.meta.language.clone()
            }
        });
    let device = params.device.unwrap_or_else(|| "auto".to_string());
    let project_id = params.project_id.clone();

    logger::log_event(
        "INFO",
        "sync",
        &format!(
            "auto-sync started project={} lines={} model={} lang={} device={}",
            project_id,
            indexed_lines.len(),
            model,
            language,
            device
        ),
    );

    tauri::async_runtime::spawn(async move {
        let work_dir = project_dir.join("work");
        let wav_path = work_dir.join("source.wav");
        let vocals_path = work_dir.join("separated").join("htdemucs").join("vocals.wav");

        // Step 1: Extract audio (mtime-cached)
        jobs.update_progress(&job_id, Some("Step 1/4: Extracting audio…"), Some(0.08), None, Some(&app_handle));
        let mp = media_path.clone();
        let wp = wav_path.clone();
        let ext_res = tokio::task::spawn_blocking(move || ffmpeg::extract_audio(&mp, &wp)).await;
        match ext_res {
            Ok(Ok(extracted)) => {
                if !extracted {
                    jobs.update_progress(&job_id, None, Some(0.16), Some("Reusing cached source.wav".to_string()), Some(&app_handle));
                }
            }
            Ok(Err(e)) => {
                jobs.fail_job(&job_id, e, Some(&app_handle));
                return;
            }
            Err(e) => {
                jobs.fail_job(&job_id, format!("Audio extraction panicked: {e}"), Some(&app_handle));
                return;
            }
        }

        if cancel.load(Ordering::SeqCst) {
            return;
        }

        // Step 2: Separate vocals (mtime-cached)
        let need_separate = if vocals_path.is_file() {
            let wm = std::fs::metadata(&wav_path).and_then(|m| m.modified()).ok();
            let vm = std::fs::metadata(&vocals_path).and_then(|m| m.modified()).ok();
            !matches!((wm, vm), (Some(w), Some(v)) if v >= w)
        } else {
            true
        };

        if need_separate {
            jobs.update_progress(
                &job_id,
                Some("Step 2/4: Separating vocals (htdemucs)…"),
                Some(0.20),
                None,
                Some(&app_handle),
            );
            let sep_payload = json!({
                "cmd": "separate",
                "wav_path": wav_path.to_string_lossy(),
                "work_dir": work_dir.to_string_lossy(),
                "device": device,
            });
            let j_ref = Arc::clone(&jobs);
            let jid = job_id.clone();
            let app_c = app_handle.clone();
            let sep_res = supervisor
                .call(
                    &python_path,
                    &worker_script,
                    sep_payload,
                    Some(cancel.clone()),
                    Some(&app_handle),
                    move |p| {
                        let mapped = p.progress.map(|v| 0.20 + v * 0.38);
                        j_ref.update_progress(&jid, p.step.as_deref(), mapped, p.log, Some(&app_c));
                    },
                )
                .await;
            if let Err(e) = sep_res {
                if e != "Cancelled" {
                    jobs.fail_job(&job_id, e, Some(&app_handle));
                }
                return;
            }
        } else {
            jobs.update_progress(
                &job_id,
                Some("Step 2/4: Reusing isolated vocals stem"),
                Some(0.55),
                Some("Reusing cached vocals.wav".to_string()),
                Some(&app_handle),
            );
        }

        if cancel.load(Ordering::SeqCst) {
            return;
        }

        // Step 3: Forced alignment via warm faster-whisper / stable-ts
        let line_texts: Vec<String> = indexed_lines.iter().map(|(_, t)| t.clone()).collect();

        jobs.update_progress(
            &job_id,
            Some(&format!("Step 3/4: Aligning {} lines ({})…", line_texts.len(), model)),
            Some(0.62),
            None,
            Some(&app_handle),
        );

        let align_payload = json!({
            "cmd": "align",
            "audio_path": vocals_path.to_string_lossy(),
            "lines": line_texts,
            "language": language,
            "model": model,
            "device": device,
        });

        let j_ref = Arc::clone(&jobs);
        let jid = job_id.clone();
        let app_c = app_handle.clone();
        let align_data = match supervisor
            .call(
                &python_path,
                &worker_script,
                align_payload,
                Some(cancel.clone()),
                Some(&app_handle),
                move |p| {
                    j_ref.update_progress(&jid, p.step.as_deref(), None, p.log, Some(&app_c));
                },
            )
            .await
        {
            Ok(d) => d,
            Err(e) => {
                if e != "Cancelled" {
                    jobs.fail_job(&job_id, e, Some(&app_handle));
                }
                return;
            }
        };

        // Step 4: Write .prealign.bak, preserve existing ad-lib roles by original line index, save doc & build vocals peaks
        jobs.update_progress(&job_id, Some("Step 4/4: Saving aligned lyrics…"), Some(0.92), None, Some(&app_handle));
        let parsed_aligned = match parse_aligned_lines(&align_data) {
            Ok(l) => l,
            Err(e) => {
                logger::log_event("ERROR", "sync", &format!("auto-sync parse error project={project_id}: {e}"));
                jobs.fail_job(&job_id, e, Some(&app_handle));
                return;
            }
        };

        let aligned_lines = match merge_aligned_lines(&existing_doc.lines, &indexed_lines, parsed_aligned, 0) {
            Ok(l) => l,
            Err(e) => {
                logger::log_event("ERROR", "sync", &format!("auto-sync merge error project={project_id}: {e}"));
                jobs.fail_job(&job_id, e, Some(&app_handle));
                return;
            }
        };

        let lyrics_path = project_dir.join("lyrics.lyricsfile.yaml");
        if lyrics_path.is_file() {
            let _ = std::fs::copy(&lyrics_path, project_dir.join("lyrics.lyricsfile.yaml.prealign.bak"));
        }

        let duration_ms = proj
            .media
            .as_ref()
            .map(|m| m.duration_ms)
            .filter(|d| *d > 0)
            .unwrap_or(existing_doc.metadata.duration_ms);

        let new_doc = LyricsDoc {
            version: "1.0".to_string(),
            metadata: LyricsMetadata {
                title: proj.meta.title.clone(),
                artist: proj.meta.artist.clone(),
                album: proj.meta.album.clone(),
                duration_ms,
                instrumental: false,
                language: language.clone(),
            },
            lines: aligned_lines,
        };

        let store_save = match WorkspaceStore::new(&workspace_dir) {
            Ok(s) => s,
            Err(e) => {
                jobs.fail_job(&job_id, e, Some(&app_handle));
                return;
            }
        };

        let mut updated_meta = proj.meta.clone();
        updated_meta.language = language;

        if let Err(e) = store_save.save_project(SaveProjectParams {
            project_id: project_id.clone(),
            doc: Some(new_doc),
            meta: Some(updated_meta),
            sequence: None,
            karaoke_style: None,
            synced: Some(true),
            reason: Some("before-action".to_string()),
        }) {
            jobs.fail_job(&job_id, e, Some(&app_handle));
            return;
        }

        if vocals_path.is_file() {
            let vp = vocals_path.clone();
            let peaks_bin = work_dir.join("vocals.peaks.bin");
            let _ = tokio::task::spawn_blocking(move || waveform::ensure_peaks(&vp, &peaks_bin)).await;
        }

        jobs.finish_job(
            &job_id,
            Some(json!({
                "project_id": project_id,
                "elapsed_sec": align_data.get("elapsed_sec"),
                "backend": align_data.get("backend"),
                "model": align_data.get("model"),
                "vram_mb": align_data.get("vram_mb"),
            })),
            Some(&app_handle),
        );
        logger::log_event("INFO", "sync", &format!("auto-sync finished project={project_id}"));
    });

    Ok(job)
}

#[tauri::command]
pub fn run_resync_range(
    app: AppHandle,
    state: State<'_, AppState>,
    params: ResyncRangeParams,
) -> Result<JobInfo, String> {
    let settings = state
        .settings
        .read()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .clone();
    let python_path = bootstrap::resolve_active_python(&settings)?;
    let worker_script = bootstrap::resolve_worker_script(Some(&app))?;
    let store = WorkspaceStore::new(&settings.workspace_dir)?;
    let proj = store.read_project(&params.project_id)?;
    let media_path = store
        .resolve_media_path(&params.project_id, &proj)?
        .filter(|p| p.is_file())
        .ok_or_else(|| "Attach or relink project media before running Re-Sync.".to_string())?;
    let existing_doc = store
        .read_doc(&params.project_id)?
        .filter(|d| !d.lines.is_empty())
        .ok_or_else(|| "Project has no lyrics to re-sync.".to_string())?;

    let first = params.first_line.min(params.last_line);
    let last = params.first_line.max(params.last_line);
    if last >= existing_doc.lines.len() {
        return Err(format!(
            "Line range {}..={} is outside the {} lyric lines",
            first + 1,
            last + 1,
            existing_doc.lines.len()
        ));
    }

    let indexed_range = collect_non_empty_range(&existing_doc.lines, first, last);
    if indexed_range.is_empty() {
        return Err("Selected line range has no non-empty lyric lines to re-sync.".to_string());
    }

    let project_dir = store.project_dir(&params.project_id)?;
    let (job, cancel) = state.jobs.create_job(
        "resync",
        &params.project_id,
        format!("Re-syncing lines {}–{}…", first + 1, last + 1),
        Some(&app),
    );
    let job_id = job.id.clone();
    let jobs = Arc::clone(&state.jobs);
    let supervisor = Arc::clone(&state.supervisor);
    let app_handle = app.clone();
    let workspace_dir = settings.workspace_dir.clone();
    let pad_ms = params.pad_ms.unwrap_or(2000);
    let model = params.model.unwrap_or_else(|| "large-v3-turbo".to_string());
    let language = params
        .language
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            if proj.meta.language.trim().is_empty() {
                "en".to_string()
            } else {
                proj.meta.language.clone()
            }
        });
    let device = params.device.unwrap_or_else(|| "auto".to_string());
    let project_id = params.project_id.clone();

    logger::log_event(
        "INFO",
        "sync",
        &format!(
            "resync-range started project={} range={}..={} non_empty={} model={} lang={}",
            project_id,
            first + 1,
            last + 1,
            indexed_range.len(),
            model,
            language
        ),
    );

    tauri::async_runtime::spawn(async move {
        let work_dir = project_dir.join("work");
        let wav_path = work_dir.join("source.wav");
        let vocals_path = work_dir.join("separated").join("htdemucs").join("vocals.wav");

        // Ensure isolated vocals exist (separate on-demand if missing)
        if !vocals_path.is_file() {
            jobs.update_progress(&job_id, Some("Extracting source audio…"), Some(0.10), None, Some(&app_handle));
            let mp = media_path.clone();
            let wp = wav_path.clone();
            if let Err(e) = tokio::task::spawn_blocking(move || ffmpeg::extract_audio(&mp, &wp))
                .await
                .unwrap_or_else(|e| Err(format!("Extract panicked: {e}")))
            {
                jobs.fail_job(&job_id, e, Some(&app_handle));
                return;
            }
            if cancel.load(Ordering::SeqCst) {
                return;
            }
            jobs.update_progress(&job_id, Some("Separating vocals (htdemucs)…"), Some(0.20), None, Some(&app_handle));
            let sep_payload = json!({
                "cmd": "separate",
                "wav_path": wav_path.to_string_lossy(),
                "work_dir": work_dir.to_string_lossy(),
                "device": device,
            });
            let j_ref = Arc::clone(&jobs);
            let jid = job_id.clone();
            let app_c = app_handle.clone();
            if let Err(e) = supervisor
                .call(
                    &python_path,
                    &worker_script,
                    sep_payload,
                    Some(cancel.clone()),
                    Some(&app_handle),
                    move |p| {
                        let mapped = p.progress.map(|v| 0.20 + v * 0.35);
                        j_ref.update_progress(&jid, p.step.as_deref(), mapped, p.log, Some(&app_c));
                    },
                )
                .await
            {
                if e != "Cancelled" {
                    jobs.fail_job(&job_id, e, Some(&app_handle));
                }
                return;
            }
        }

        if cancel.load(Ordering::SeqCst) {
            return;
        }

        // Compute neighbor-clamped window (clamped at intro/outro edges so repeated choruses never drift)
        let lines = &existing_doc.lines;
        let duration_ms = proj
            .media
            .as_ref()
            .map(|m| m.duration_ms)
            .filter(|d| *d > 0)
            .or_else(|| (existing_doc.metadata.duration_ms > 0).then_some(existing_doc.metadata.duration_ms))
            .unwrap_or_else(|| lines.last().map(|l| l.end_ms + 5000).unwrap_or(60_000));

        let prev_end = if first > 0 {
            lines[first - 1].end_ms
        } else {
            lines[first].start_ms
        };
        let next_start = if last + 1 < lines.len() {
            lines[last + 1].start_ms
        } else {
            lines[last].end_ms
        };

        let window_start = prev_end.min(lines[first].start_ms).saturating_sub(pad_ms);
        let window_end = (next_start.max(lines[last].end_ms).saturating_add(pad_ms)).min(duration_ms);

        let excerpt = work_dir.join(format!("range_{}_{}.wav", first, last));
        jobs.update_progress(
            &job_id,
            Some(&format!(
                "Cutting vocals {:.1}s–{:.1}s…",
                window_start as f64 / 1000.0,
                window_end as f64 / 1000.0
            )),
            Some(0.60),
            None,
            Some(&app_handle),
        );

        let vp = vocals_path.clone();
        let ex = excerpt.clone();
        if let Err(e) = tokio::task::spawn_blocking(move || ffmpeg::cut_audio(&vp, window_start, window_end, &ex))
            .await
            .unwrap_or_else(|e| Err(format!("cut_audio panicked: {e}")))
        {
            jobs.fail_job(&job_id, e, Some(&app_handle));
            return;
        }

        let target_texts: Vec<String> = indexed_range.iter().map(|(_, t)| t.clone()).collect();

        jobs.update_progress(
            &job_id,
            Some(&format!("Aligning {} line(s) ({})…", target_texts.len(), model)),
            Some(0.72),
            None,
            Some(&app_handle),
        );

        let align_payload = json!({
            "cmd": "align",
            "audio_path": excerpt.to_string_lossy(),
            "lines": target_texts,
            "language": language,
            "model": model,
            "device": device,
        });

        let j_ref = Arc::clone(&jobs);
        let jid = job_id.clone();
        let app_c = app_handle.clone();
        let align_res = supervisor
            .call(
                &python_path,
                &worker_script,
                align_payload,
                Some(cancel.clone()),
                Some(&app_handle),
                move |p| {
                    j_ref.update_progress(&jid, p.step.as_deref(), None, p.log, Some(&app_c));
                },
            )
            .await;

        let _ = std::fs::remove_file(&excerpt);

        let align_data = match align_res {
            Ok(d) => d,
            Err(e) => {
                if e != "Cancelled" {
                    jobs.fail_job(&job_id, e, Some(&app_handle));
                }
                return;
            }
        };

        let parsed_spliced = match parse_aligned_lines(&align_data) {
            Ok(l) => l,
            Err(e) => {
                logger::log_event("ERROR", "sync", &format!("resync-range parse error project={project_id}: {e}"));
                jobs.fail_job(&job_id, e, Some(&app_handle));
                return;
            }
        };

        // Shift aligned timestamps back by window_start and splice by original non-empty line index
        let merged_lines = match merge_aligned_lines(
            &existing_doc.lines,
            &indexed_range,
            parsed_spliced,
            window_start,
        ) {
            Ok(l) => l,
            Err(e) => {
                logger::log_event("ERROR", "sync", &format!("resync-range merge error project={project_id}: {e}"));
                jobs.fail_job(&job_id, e, Some(&app_handle));
                return;
            }
        };

        let lyrics_path = project_dir.join("lyrics.lyricsfile.yaml");
        if lyrics_path.is_file() {
            let _ = std::fs::copy(&lyrics_path, project_dir.join("lyrics.lyricsfile.yaml.prerange.bak"));
        }

        let mut updated_doc = existing_doc.clone();
        updated_doc.lines = merged_lines;

        let store_save = match WorkspaceStore::new(&workspace_dir) {
            Ok(s) => s,
            Err(e) => {
                jobs.fail_job(&job_id, e, Some(&app_handle));
                return;
            }
        };

        if let Err(e) = store_save.save_project(SaveProjectParams {
            project_id: project_id.clone(),
            doc: Some(updated_doc),
            meta: None,
            sequence: None,
            karaoke_style: None,
            synced: Some(true),
            reason: Some("before-action".to_string()),
        }) {
            jobs.fail_job(&job_id, e, Some(&app_handle));
            return;
        }

        jobs.finish_job(
            &job_id,
            Some(json!({
                "project_id": project_id,
                "first_line": first,
                "last_line": last,
                "elapsed_sec": align_data.get("elapsed_sec"),
                "backend": align_data.get("backend"),
                "model": align_data.get("model"),
                "vram_mb": align_data.get("vram_mb"),
            })),
            Some(&app_handle),
        );
        logger::log_event(
            "INFO",
            "sync",
            &format!("resync-range finished project={project_id} range={}..={}", first + 1, last + 1),
        );
    });

    Ok(job)
}

#[tauri::command]
pub fn download_media_url(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    url: String,
) -> Result<JobInfo, String> {
    let trimmed = url.trim().to_string();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err("Enter a full http(s):// media URL".to_string());
    }

    let settings = state
        .settings
        .read()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .clone();
    let python_path = bootstrap::resolve_active_python(&settings)?;
    let worker_script = bootstrap::resolve_worker_script(Some(&app))?;
    let store = WorkspaceStore::new(&settings.workspace_dir)?;
    let project_dir = store.project_dir(&project_id)?;

    let (job, cancel) =
        state
            .jobs
            .create_job("download", &project_id, "Downloading media URL…", Some(&app));
    let job_id = job.id.clone();
    let jobs = Arc::clone(&state.jobs);
    let supervisor = Arc::clone(&state.supervisor);
    let app_handle = app.clone();
    let workspace_dir = settings.workspace_dir.clone();

    logger::log_event(
        "INFO",
        "download",
        &format!("yt-dlp download started project={} url={}", project_id, trimmed),
    );

    tauri::async_runtime::spawn(async move {
        let dl_dir = project_dir.join("work").join("downloads");
        let payload = json!({
            "cmd": "download",
            "url": trimmed,
            "out_dir": dl_dir.to_string_lossy(),
        });

        let j_ref = Arc::clone(&jobs);
        let jid = job_id.clone();
        let app_c = app_handle.clone();
        let dl_res = supervisor
            .call(
                &python_path,
                &worker_script,
                payload,
                Some(cancel.clone()),
                Some(&app_handle),
                move |p| {
                    j_ref.update_progress(&jid, p.step.as_deref(), p.progress, p.log, Some(&app_c));
                },
            )
            .await;

        let data = match dl_res {
            Ok(d) => d,
            Err(e) => {
                let _ = std::fs::remove_dir_all(&dl_dir);
                if e != "Cancelled" {
                    logger::log_event("ERROR", "download", &format!("yt-dlp download failed project={project_id}: {e}"));
                    jobs.fail_job(&job_id, e, Some(&app_handle));
                }
                return;
            }
        };

        let Some(file_path_str) = data.get("file_path").and_then(|v| v.as_str()) else {
            let _ = std::fs::remove_dir_all(&dl_dir);
            logger::log_event("ERROR", "download", &format!("yt-dlp returned no file_path project={project_id}"));
            jobs.fail_job(&job_id, "Downloader did not return a file path", Some(&app_handle));
            return;
        };
        let file_path = PathBuf::from(file_path_str);

        jobs.update_progress(&job_id, Some("Attaching downloaded media…"), Some(0.97), None, Some(&app_handle));
        let pid_c = project_id.clone();
        let ws_c = workspace_dir.clone();
        let fp_c = file_path.clone();
        let dl_dir_c = dl_dir.clone();
        let data_c = data.clone();
        let attach_res = tokio::task::spawn_blocking(move || {
            let s = WorkspaceStore::new(&ws_c)?;
            let mut proj = s.attach_media(&pid_c, &fp_c, MediaMode::Copied)?;
            let _ = std::fs::remove_dir_all(&dl_dir_c);
            if apply_ytdlp_metadata_backfill(&mut proj.meta, &data_c) {
                proj = s.save_project(SaveProjectParams {
                    project_id: pid_c,
                    doc: None,
                    meta: Some(proj.meta.clone()),
                    sequence: None,
                    karaoke_style: None,
                    synced: None,
                    reason: None,
                })?;
            }
            Ok::<_, String>(proj)
        })
        .await;

        match attach_res {
            Ok(Ok(proj)) => {
                logger::log_event(
                    "INFO",
                    "download",
                    &format!(
                        "yt-dlp download finished project={} title={}",
                        project_id, proj.meta.title
                    ),
                );
                jobs.finish_job(
                    &job_id,
                    Some(json!({
                        "project_id": project_id,
                        "title": proj.meta.title,
                        "artist": proj.meta.artist,
                        "duration_ms": proj.media.as_ref().map(|m| m.duration_ms).unwrap_or(0),
                    })),
                    Some(&app_handle),
                );
            }
            Ok(Err(e)) => {
                let _ = std::fs::remove_dir_all(&dl_dir);
                logger::log_event("ERROR", "download", &format!("attach downloaded media failed project={project_id}: {e}"));
                jobs.fail_job(&job_id, e, Some(&app_handle));
            }
            Err(e) => {
                let _ = std::fs::remove_dir_all(&dl_dir);
                logger::log_event("ERROR", "download", &format!("attach downloaded media panicked project={project_id}: {e}"));
                jobs.fail_job(&job_id, format!("Attach media panicked: {e}"), Some(&app_handle));
            }
        }
    });

    Ok(job)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_line(text: &str, start_ms: u64, end_ms: u64, role: Option<&str>) -> Line {
        Line {
            text: text.to_string(),
            start_ms,
            end_ms,
            role: role.map(|r| r.to_string()),
            words: None,
        }
    }

    fn mk_aligned(text: &str, start_ms: u64, end_ms: u64) -> Line {
        Line {
            text: text.to_string(),
            start_ms,
            end_ms,
            role: None,
            words: Some(vec![Word {
                text: text.to_string(),
                start_ms,
                end_ms: None,
                parked: None,
            }]),
        }
    }

    #[test]
    fn auto_sync_preserves_bg_roles_with_blank_lines() {
        let existing = vec![
            mk_line("Lead one", 0, 1000, None),
            mk_line("   ", 1000, 1500, None),
            mk_line("(Ooh yeah)", 1500, 2500, Some("bg")),
            mk_line("", 2500, 3000, None),
            mk_line("Lead two", 3000, 4000, None),
        ];

        let indexed = collect_non_empty_range(&existing, 0, existing.len() - 1);
        assert_eq!(
            indexed,
            vec![
                (0, "Lead one".to_string()),
                (2, "(Ooh yeah)".to_string()),
                (4, "Lead two".to_string()),
            ]
        );

        let aligned = vec![
            mk_aligned("Lead one", 120, 980),
            mk_aligned("(Ooh yeah)", 1520, 2480),
            mk_aligned("Lead two", 3100, 3950),
        ];

        let merged = merge_aligned_lines(&existing, &indexed, aligned, 0).unwrap();
        assert_eq!(merged.len(), 5);
        assert_eq!(merged[0].role, None);
        assert_eq!(merged[0].start_ms, 120);
        assert_eq!(merged[1].text, "   ");
        assert_eq!(merged[1].start_ms, 1000);
        assert_eq!(merged[2].role.as_deref(), Some("bg"));
        assert_eq!(merged[2].start_ms, 1520);
        assert_eq!(merged[3].text, "");
        assert_eq!(merged[4].role, None);
        assert_eq!(merged[4].start_ms, 3100);
    }

    #[test]
    fn resync_range_preserves_bg_roles_and_offsets_with_blank_lines() {
        let existing = vec![
            mk_line("Before", 500, 1000, None),
            mk_line("Target one", 2000, 3000, None),
            mk_line("", 3000, 3500, None),
            mk_line("(Backing line)", 3500, 4500, Some("bg")),
            mk_line("After", 5000, 6000, Some("bg")),
        ];

        let indexed = collect_non_empty_range(&existing, 1, 3);
        assert_eq!(
            indexed,
            vec![
                (1, "Target one".to_string()),
                (3, "(Backing line)".to_string()),
            ]
        );

        let aligned = vec![
            mk_aligned("Target one", 200, 1100),
            mk_aligned("(Backing line)", 1600, 2600),
        ];

        let merged = merge_aligned_lines(&existing, &indexed, aligned, 2000).unwrap();
        assert_eq!(merged[0], existing[0]);
        assert_eq!(merged[1].start_ms, 2200);
        assert_eq!(merged[1].end_ms, 3100);
        assert_eq!(merged[1].role, None);
        assert_eq!(merged[2], existing[2]);
        assert_eq!(merged[3].start_ms, 3600);
        assert_eq!(merged[3].end_ms, 4600);
        assert_eq!(merged[3].words.as_ref().unwrap()[0].start_ms, 3600);
        assert_eq!(merged[3].role.as_deref(), Some("bg"));
        assert_eq!(merged[4], existing[4]);
    }

    #[test]
    fn merge_aligned_lines_errors_on_count_mismatch() {
        let existing = vec![mk_line("Only line", 0, 1000, Some("bg"))];
        let indexed = collect_non_empty_range(&existing, 0, 0);
        let err = merge_aligned_lines(&existing, &indexed, Vec::new(), 0).unwrap_err();
        assert!(err.contains("Aligner returned 0"));
    }

    #[test]
    fn ytdlp_metadata_backfill_handles_blank_and_placeholder_fields() {
        let mut meta = SongMeta {
            title: "Untitled Project".to_string(),
            artist: "   ".to_string(),
            album: "".to_string(),
            language: "en".to_string(),
        };
        let payload = json!({
            "title": "Midnight City",
            "artist": "M83",
            "album": "Hurry Up, We're Dreaming"
        });
        assert!(apply_ytdlp_metadata_backfill(&mut meta, &payload));
        assert_eq!(meta.title, "Midnight City");
        assert_eq!(meta.artist, "M83");
        assert_eq!(meta.album, "Hurry Up, We're Dreaming");

        // Existing non-placeholder metadata is preserved
        let payload2 = json!({ "title": "Other", "artist": "Other Artist" });
        assert!(!apply_ytdlp_metadata_backfill(&mut meta, &payload2));
        assert_eq!(meta.title, "Midnight City");
        assert_eq!(meta.artist, "M83");
    }
}
