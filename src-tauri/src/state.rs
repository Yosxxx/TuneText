use crate::core::jobs::JobManager;
use crate::core::projects::{AppSettings, WorkspaceStore};
use crate::worker::supervisor::WorkerSupervisor;
use std::sync::{Arc, RwLock};

pub struct AppState {
    pub settings: Arc<RwLock<AppSettings>>,
    pub jobs: Arc<JobManager>,
    pub supervisor: Arc<WorkerSupervisor>,
    pub media_server_port: u16,
    pub nvenc_available: bool,
}

impl AppState {
    pub fn new(
        settings: Arc<RwLock<AppSettings>>,
        media_server_port: u16,
        nvenc_available: bool,
    ) -> Self {
        Self {
            settings,
            jobs: Arc::new(JobManager::new()),
            supervisor: Arc::new(WorkerSupervisor::new(nvenc_available)),
            media_server_port,
            nvenc_available,
        }
    }

    pub fn workspace_dir(&self) -> Result<String, String> {
        let guard = self
            .settings
            .read()
            .map_err(|_| "Settings lock poisoned".to_string())?;
        Ok(guard.workspace_dir.clone())
    }

    pub fn store(&self) -> Result<WorkspaceStore, String> {
        WorkspaceStore::new(self.workspace_dir()?)
    }
}
