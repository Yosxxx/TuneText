use crate::core::logger;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::time::Instant;
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum JobStatus {
    Running,
    Done,
    Error,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JobInfo {
    pub id: String,
    pub kind: String,
    pub project_id: String,
    pub status: JobStatus,
    pub step: String,
    pub progress: f64,
    pub elapsed_sec: f64,
    pub log: Vec<String>,
    pub error: Option<String>,
    pub result: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EngineState {
    Idle,
    Loading,
    Warm,
    Busy,
    Unconfigured,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EngineStatus {
    pub state: EngineState,
    pub device: String,
    pub model: Option<String>,
    pub vram_mb: Option<u64>,
    pub ffmpeg_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PeaksMeta {
    pub rate: u32,
    pub count: usize,
    pub url: String,
}

struct ManagedJob {
    info: JobInfo,
    started_at: Instant,
    cancelled: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct JobManager {
    jobs: RwLock<HashMap<String, ManagedJob>>,
}

impl JobManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn create_job(
        &self,
        kind: impl Into<String>,
        project_id: impl Into<String>,
        step: impl Into<String>,
        app: Option<&AppHandle>,
    ) -> (JobInfo, Arc<AtomicBool>) {
        let id = Uuid::new_v4().to_string();
        let cancelled = Arc::new(AtomicBool::new(false));
        let info = JobInfo {
            id: id.clone(),
            kind: kind.into(),
            project_id: project_id.into(),
            status: JobStatus::Running,
            step: step.into(),
            progress: 0.0,
            elapsed_sec: 0.0,
            log: Vec::new(),
            error: None,
            result: None,
        };

        let managed = ManagedJob {
            info: info.clone(),
            started_at: Instant::now(),
            cancelled: cancelled.clone(),
        };

        if let Ok(mut guard) = self.jobs.write() {
            guard.insert(id, managed);
        }

        logger::log_event(
            "INFO",
            "job",
            &format!(
                "created id={} kind={} project={} step={}",
                info.id, info.kind, info.project_id, info.step
            ),
        );

        if let Some(handle) = app {
            let _ = handle.emit("job://update", &info);
        }

        (info, cancelled)
    }

    pub fn update_progress(
        &self,
        job_id: &str,
        step: Option<&str>,
        progress: Option<f64>,
        log_line: Option<String>,
        app: Option<&AppHandle>,
    ) {
        let updated = {
            let Ok(mut guard) = self.jobs.write() else {
                return;
            };
            let Some(job) = guard.get_mut(job_id) else {
                return;
            };
            job.info.elapsed_sec = job.started_at.elapsed().as_secs_f64();
            if let Some(s) = step {
                job.info.step = s.to_string();
            }
            if let Some(p) = progress {
                job.info.progress = p.clamp(0.0, 1.0);
            }
            if let Some(line) = log_line {
                job.info.log.push(line);
                if job.info.log.len() > 400 {
                    let excess = job.info.log.len() - 400;
                    job.info.log.drain(0..excess);
                }
            }
            job.info.clone()
        };

        if let Some(handle) = app {
            let _ = handle.emit("job://update", &updated);
        }
    }

    pub fn finish_job(
        &self,
        job_id: &str,
        result: Option<serde_json::Value>,
        app: Option<&AppHandle>,
    ) {
        let (updated, transitioned) = {
            let Ok(mut guard) = self.jobs.write() else {
                return;
            };
            let Some(job) = guard.get_mut(job_id) else {
                return;
            };
            job.info.elapsed_sec = job.started_at.elapsed().as_secs_f64();
            let mut transitioned = false;
            if job.info.status == JobStatus::Running {
                job.info.status = JobStatus::Done;
                job.info.progress = 1.0;
                job.info.result = result;
                transitioned = true;
            }
            (job.info.clone(), transitioned)
        };

        if transitioned {
            logger::log_event(
                "INFO",
                "job",
                &format!(
                    "done id={} kind={} project={} elapsed={:.2}s",
                    updated.id, updated.kind, updated.project_id, updated.elapsed_sec
                ),
            );
        }

        if let Some(handle) = app {
            let _ = handle.emit("job://update", &updated);
        }
    }

    pub fn fail_job(&self, job_id: &str, error: impl Into<String>, app: Option<&AppHandle>) {
        let (updated, transitioned) = {
            let Ok(mut guard) = self.jobs.write() else {
                return;
            };
            let Some(job) = guard.get_mut(job_id) else {
                return;
            };
            job.info.elapsed_sec = job.started_at.elapsed().as_secs_f64();
            let mut transitioned = false;
            if job.info.status == JobStatus::Running {
                job.info.status = JobStatus::Error;
                job.info.error = Some(error.into());
                transitioned = true;
            }
            (job.info.clone(), transitioned)
        };

        if transitioned {
            logger::log_event(
                "ERROR",
                "job",
                &format!(
                    "error id={} kind={} project={} err={}",
                    updated.id,
                    updated.kind,
                    updated.project_id,
                    updated.error.as_deref().unwrap_or("")
                ),
            );
        }

        if let Some(handle) = app {
            let _ = handle.emit("job://update", &updated);
        }
    }

    pub fn cancel_job(&self, job_id: &str, app: Option<&AppHandle>) -> Result<(), String> {
        let (updated, transitioned) = {
            let Ok(mut guard) = self.jobs.write() else {
                return Err("Job manager lock poisoned".to_string());
            };
            let Some(job) = guard.get_mut(job_id) else {
                return Err(format!("Job not found: {job_id}"));
            };
            job.cancelled.store(true, Ordering::SeqCst);
            job.info.elapsed_sec = job.started_at.elapsed().as_secs_f64();
            let mut transitioned = false;
            if job.info.status == JobStatus::Running {
                job.info.status = JobStatus::Cancelled;
                job.info.step = "Cancelled".to_string();
                transitioned = true;
            }
            (job.info.clone(), transitioned)
        };

        if transitioned {
            logger::log_event(
                "WARN",
                "job",
                &format!(
                    "cancelled id={} kind={} project={}",
                    updated.id, updated.kind, updated.project_id
                ),
            );
        }

        if let Some(handle) = app {
            let _ = handle.emit("job://update", &updated);
        }
        Ok(())
    }

    /// Stop everything that still works on a project.
    pub fn cancel_project_jobs(&self, project_id: &str, app: Option<&AppHandle>) {
        for job in self.list_jobs() {
            if job.project_id == project_id && job.status == JobStatus::Running {
                let _ = self.cancel_job(&job.id, app);
            }
        }
    }

    pub fn get_job(&self, job_id: &str) -> Result<JobInfo, String> {
        let guard = self
            .jobs
            .read()
            .map_err(|_| "Job manager lock poisoned".to_string())?;
        let job = guard
            .get(job_id)
            .ok_or_else(|| format!("Job not found: {job_id}"))?;
        let mut info = job.info.clone();
        if info.status == JobStatus::Running {
            info.elapsed_sec = job.started_at.elapsed().as_secs_f64();
        }
        Ok(info)
    }

    pub fn list_jobs(&self) -> Vec<JobInfo> {
        let Ok(guard) = self.jobs.read() else {
            return Vec::new();
        };
        guard
            .values()
            .map(|job| {
                let mut info = job.info.clone();
                if info.status == JobStatus::Running {
                    info.elapsed_sec = job.started_at.elapsed().as_secs_f64();
                }
                info
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn job_manager_lifecycle_and_cancellation() {
        let mgr = JobManager::new();
        let (job, cancel_flag) = mgr.create_job("sync", "proj-1", "Separating", None);
        assert_eq!(job.status, JobStatus::Running);
        assert!(!cancel_flag.load(Ordering::SeqCst));

        mgr.update_progress(&job.id, Some("Aligning"), Some(0.5), Some("line 1".to_string()), None);
        let mid = mgr.get_job(&job.id).unwrap();
        assert_eq!(mid.step, "Aligning");
        assert!((mid.progress - 0.5).abs() < 1e-6);
        assert_eq!(mid.log, vec!["line 1".to_string()]);

        mgr.cancel_job(&job.id, None).unwrap();
        assert!(cancel_flag.load(Ordering::SeqCst));
        let cancelled = mgr.get_job(&job.id).unwrap();
        assert_eq!(cancelled.status, JobStatus::Cancelled);
        assert_eq!(mgr.list_jobs().len(), 1);
    }

    #[test]
    fn cancelling_a_project_stops_only_its_own_jobs() {
        let mgr = JobManager::new();
        let (sync, sync_flag) = mgr.create_job("sync", "song-a", "", None);
        let (download, download_flag) = mgr.create_job("download", "song-a", "", None);
        let (other, other_flag) = mgr.create_job("sync", "song-b", "", None);
        mgr.finish_job(&download.id, None, None);

        mgr.cancel_project_jobs("song-a", None);

        assert!(sync_flag.load(Ordering::SeqCst));
        assert_eq!(mgr.get_job(&sync.id).unwrap().status, JobStatus::Cancelled);
        assert!(!download_flag.load(Ordering::SeqCst));
        assert_eq!(mgr.get_job(&download.id).unwrap().status, JobStatus::Done);
        assert!(!other_flag.load(Ordering::SeqCst));
        assert_eq!(mgr.get_job(&other.id).unwrap().status, JobStatus::Running);
    }
}
