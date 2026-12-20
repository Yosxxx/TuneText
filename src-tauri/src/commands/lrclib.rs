use crate::core::lrclib::{self, LrclibTrack, SearchLrclibParams};

#[tauri::command]
pub async fn search_lrclib(params: SearchLrclibParams) -> Result<Vec<LrclibTrack>, String> {
    lrclib::search_lrclib(params).await
}
