pub mod state;

use state::AppState;

#[tauri::command]
fn get_media_server_port(state: tauri::State<'_, AppState>) -> u16 {
    state.media_server_port
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_state = AppState::default();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(app_state)
        .invoke_handler(tauri::generate_handler![get_media_server_port])
        .run(tauri::generate_context!())
        .expect("error while running TuneText");
}
