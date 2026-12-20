use crate::core::jobs::PeaksMeta;
use crate::core::projects::{MediaMode, Project, WorkspaceStore};
use crate::core::tags::{self, ExtractedTags};
use crate::core::waveform::{self, PEAK_RATE};
use crate::state::AppState;
use std::path::PathBuf;
use tauri::State;

#[tauri::command]
pub async fn extract_media_tags(path: String) -> Result<ExtractedTags, String> {
    tokio::task::spawn_blocking(move || tags::extract_tags(&PathBuf::from(path)))
        .await
        .map_err(|e| format!("extract_media_tags task failed: {e}"))?
}

#[tauri::command]
pub async fn attach_media(
    state: State<'_, AppState>,
    project_id: String,
    path: String,
    mode: MediaMode,
) -> Result<Project, String> {
    let ws_dir = state.workspace_dir()?;
    tokio::task::spawn_blocking(move || {
        let store = WorkspaceStore::new(ws_dir)?;
        store.attach_media(&project_id, &PathBuf::from(path), mode)
    })
    .await
    .map_err(|e| format!("attach_media task failed: {e}"))?
}

#[tauri::command]
pub async fn relink_media(
    state: State<'_, AppState>,
    project_id: String,
    new_path: String,
) -> Result<Project, String> {
    let ws_dir = state.workspace_dir()?;
    tokio::task::spawn_blocking(move || {
        let store = WorkspaceStore::new(ws_dir)?;
        store.relink_media(&project_id, &PathBuf::from(new_path))
    })
    .await
    .map_err(|e| format!("relink_media task failed: {e}"))?
}

#[tauri::command]
pub async fn generate_peaks(
    state: State<'_, AppState>,
    project_id: String,
    src: String,
) -> Result<PeaksMeta, String> {
    let ws_dir = state.workspace_dir()?;
    let port = state.media_server_port;
    let src_clean = if src == "vocals" { "vocals" } else { "audio" }.to_string();
    let pid_for_url = project_id.clone();
    let src_for_url = src_clean.clone();

    let count = tokio::task::spawn_blocking(move || -> Result<usize, String> {
        let store = WorkspaceStore::new(ws_dir)?;
        let dir = store.project_dir(&project_id)?;

        let (source_path, peaks_bin) = if src_clean == "vocals" {
            let vocals = store.vocals_path(&project_id)?;
            if !vocals.is_file() {
                return Err("Vocals stem not found for this project".to_string());
            }
            (vocals, dir.join("work").join("vocals.peaks.bin"))
        } else {
            let proj = store.read_project(&project_id)?;
            let media = store
                .resolve_media_path(&project_id, &proj)?
                .filter(|p| p.is_file())
                .ok_or_else(|| "Project media file not found".to_string())?;
            (media, dir.join("work").join("audio.peaks.bin"))
        };

        waveform::ensure_peaks(&source_path, &peaks_bin)
    })
    .await
    .map_err(|e| format!("generate_peaks task failed: {e}"))??;

    Ok(PeaksMeta {
        rate: PEAK_RATE,
        count,
        url: format!("http://127.0.0.1:{port}/projects/{pid_for_url}/peaks?src={src_for_url}"),
    })
}
