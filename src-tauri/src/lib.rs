pub mod commands;
pub mod core;
pub mod state;

use crate::commands::{exports, lrclib, media, projects, setup};
use crate::core::{ffmpeg, media_server, projects as core_projects};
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

            let app_state = AppState::new(settings, media_server_port, nvenc_available);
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
            // Lyrics import/export & LRCLIB
            exports::import_lyrics_text,
            exports::export_lyrics_text,
            lrclib::search_lrclib,
        ])
        .run(tauri::generate_context!())
        .expect("error while running TuneText");
}
