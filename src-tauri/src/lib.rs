pub mod commands;
pub mod core;
pub mod state;
pub mod worker;

use crate::commands::{exports, lrclib, media, projects, setup, sync};
use crate::core::{ffmpeg, logger, media_server, projects as core_projects};
use crate::state::AppState;
use std::sync::{Arc, RwLock};
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(|app| {
            let settings = Arc::new(RwLock::new(core_projects::load_settings()));
            let nvenc_available = ffmpeg::probe_nvenc();

            let (media_server_port, _server_handle) = tauri::async_runtime::block_on(
                media_server::start_media_server(settings.clone()),
            )
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;

            let app_state = AppState::new(settings.clone(), media_server_port, nvenc_available);
            logger::log_event(
                "INFO",
                "app",
                &format!(
                    "TuneText started (nvenc_available={}, media_server_port={})",
                    nvenc_available, media_server_port
                ),
            );
            app_state
                .supervisor
                .spawn_idle_watchdog(settings, app.handle().clone());
            app.manage(app_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Settings, engine & jobs
            setup::get_settings,
            setup::save_settings,
            setup::get_media_server_port,
            setup::get_engine_status,
            setup::list_jobs,
            setup::get_job,
            setup::cancel_job,
            // Projects CRUD & save history & legacy import
            projects::list_projects,
            projects::get_project,
            projects::create_project,
            projects::save_project,
            projects::rename_project,
            projects::delete_project,
            projects::get_save_history,
            projects::restore_save_snapshot,
            projects::scan_legacy_projects,
            projects::import_legacy_project,
            // Media, tags, waveforms
            media::extract_media_tags,
            media::attach_media,
            media::relink_media,
            media::generate_peaks,
            // Lyrics import/export, video render & LRCLIB
            exports::import_lyrics_text,
            exports::export_lyrics_text,
            exports::export_karaoke_video,
            lrclib::search_lrclib,
            // Warm AI Worker, Engine Setup & URL Download
            sync::detect_python_envs,
            sync::inspect_engine_env,
            sync::install_worker_packages,
            sync::setup_managed_engine,
            sync::free_vram,
            sync::separate_vocals_only,
            sync::run_auto_sync,
            sync::run_resync_range,
            sync::download_media_url,
            logger::log_frontend_event,
        ])
        .run(tauri::generate_context!())
        .expect("error while running TuneText");
}
