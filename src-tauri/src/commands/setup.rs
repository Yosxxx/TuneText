use crate::core::jobs::{EngineStatus, JobInfo};
use crate::core::projects::{self, AppSettings};
use crate::state::AppState;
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
    let settings = state
        .settings
        .read()
        .map(|s| s.clone())
        .unwrap_or_default();
    state.supervisor.current_status(&settings)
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
