use crate::core::ffmpeg;
use crate::core::jobs::{EngineState, EngineStatus, JobInfo};
use crate::core::projects::{self, AppSettings};
use crate::state::AppState;
use std::path::Path;
use tauri::{AppHandle, State};

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    let guard = state
        .settings
        .read()
        .map_err(|_| "Settings lock poisoned".to_string())?;
    Ok(guard.clone())
}

#[tauri::command]
pub fn save_settings(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    projects::save_settings(&settings)?;
    let mut guard = state
        .settings
        .write()
        .map_err(|_| "Settings lock poisoned".to_string())?;
    *guard = settings.clone();
    Ok(settings)
}

#[tauri::command]
pub fn get_media_server_port(state: State<'_, AppState>) -> u16 {
    state.media_server_port
}

#[tauri::command]
pub fn get_engine_status(state: State<'_, AppState>) -> EngineStatus {
    let settings = state.settings.read().ok().map(|s| s.clone());
    let has_python = settings
        .as_ref()
        .map(|s| !s.linked_python_path.trim().is_empty() && Path::new(&s.linked_python_path).is_file())
        .unwrap_or(false);

    let engine_state = if has_python {
        EngineState::Idle
    } else {
        EngineState::Unconfigured
    };

    EngineStatus {
        state: engine_state,
        device: if state.nvenc_available {
            "cuda".to_string()
        } else {
            "cpu".to_string()
        },
        model: None,
        vram_mb: None,
        nvenc_available: state.nvenc_available,
        ffmpeg_path: ffmpeg::ffmpeg_path().map(|p| p.to_string_lossy().to_string()),
    }
}

#[tauri::command]
pub fn list_jobs(state: State<'_, AppState>) -> Vec<JobInfo> {
    state.jobs.list_jobs()
}

#[tauri::command]
pub fn get_job(state: State<'_, AppState>, job_id: String) -> Result<JobInfo, String> {
    state.jobs.get_job(&job_id)
}

#[tauri::command]
pub fn cancel_job(
    app: AppHandle,
    state: State<'_, AppState>,
    job_id: String,
) -> Result<(), String> {
    state.jobs.cancel_job(&job_id, Some(&app))
}
