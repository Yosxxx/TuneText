use crate::core::projects::{
    CreateProjectParams, Project, ProjectBundle, ProjectSummary,
    SaveHistoryEntry, SaveProjectParams, WorkspaceStore,
};
use crate::state::AppState;
use tauri::State;

#[tauri::command]
pub fn list_projects(state: State<'_, AppState>) -> Result<Vec<ProjectSummary>, String> {
    let store = state.store()?;
    store.list_projects(state.media_server_port)
}

#[tauri::command]
pub fn get_project(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<ProjectBundle, String> {
    let store = state.store()?;
    store.get_project(&project_id, state.media_server_port)
}

#[tauri::command]
pub async fn create_project(
    state: State<'_, AppState>,
    params: CreateProjectParams,
) -> Result<ProjectBundle, String> {
    let ws_dir = state.workspace_dir()?;
    let port = state.media_server_port;
    tokio::task::spawn_blocking(move || {
        let store = WorkspaceStore::new(ws_dir)?;
        store.create_project(params, port)
    })
    .await
    .map_err(|e| format!("create_project task failed: {e}"))?
}

#[tauri::command]
pub fn save_project(
    state: State<'_, AppState>,
    params: SaveProjectParams,
) -> Result<Project, String> {
    let store = state.store()?;
    store.save_project(params)
}

#[tauri::command]
pub fn rename_project(
    state: State<'_, AppState>,
    project_id: String,
    name: String,
) -> Result<Project, String> {
    let store = state.store()?;
    store.rename_project(&project_id, &name)
}

#[tauri::command]
pub fn delete_project(state: State<'_, AppState>, project_id: String) -> Result<(), String> {
    let store = state.store()?;
    store.delete_project(&project_id)
}

#[tauri::command]
pub fn get_save_history(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<SaveHistoryEntry>, String> {
    let store = state.store()?;
    store.get_save_history(&project_id)
}

#[tauri::command]
pub fn restore_save_snapshot(
    state: State<'_, AppState>,
    project_id: String,
    hash: String,
) -> Result<ProjectBundle, String> {
    let store = state.store()?;
    store.restore_save_snapshot(&project_id, &hash, state.media_server_port)
}
