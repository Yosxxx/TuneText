use crate::core::lyricsfile::{self, LyricsDoc};
use crate::core::projects::{ProjectBundle, SaveProjectParams};
use crate::state::AppState;
use std::path::Path;
use tauri::State;

#[tauri::command]
pub fn import_lyrics_text(
    state: State<'_, AppState>,
    project_id: String,
    kind: String,
    text: String,
) -> Result<ProjectBundle, String> {
    let store = state.store()?;
    let proj = store.read_project(&project_id)?;
    let duration_ms = proj.media.as_ref().map(|m| m.duration_ms).unwrap_or(0);

    let mut doc = match kind.as_str() {
        "yaml" => lyricsfile::parse_yaml(&text)?,
        "lrc" => lyricsfile::doc_from_lrc(&text, &proj.meta, duration_ms)?,
        "txt" => lyricsfile::doc_from_plain(&text, &proj.meta, duration_ms),
        other => return Err(format!("Unsupported lyrics import kind: {other}")),
    };

    if doc.metadata.duration_ms == 0 && duration_ms > 0 {
        doc.metadata.duration_ms = duration_ms;
    }
    if doc.metadata.title.trim().is_empty() && !proj.meta.title.trim().is_empty() {
        doc.metadata.title = proj.meta.title.clone();
    }
    if doc.metadata.artist.trim().is_empty() && !proj.meta.artist.trim().is_empty() {
        doc.metadata.artist = proj.meta.artist.clone();
    }
    if doc.metadata.album.trim().is_empty() && !proj.meta.album.trim().is_empty() {
        doc.metadata.album = proj.meta.album.clone();
    }
    if doc.metadata.language.trim().is_empty() && !proj.meta.language.trim().is_empty() {
        doc.metadata.language = proj.meta.language.clone();
    }

    let has_word_sync = doc
        .lines
        .iter()
        .any(|l| l.words.as_ref().map(|w| !w.is_empty()).unwrap_or(false));
    let synced = match kind.as_str() {
        "txt" => Some(false),
        _ => Some(has_word_sync),
    };

    store.save_project(SaveProjectParams {
        project_id: project_id.clone(),
        doc: Some(doc),
        meta: None,
        synced,
        reason: Some("import".to_string()),
    })?;

    store.get_project(&project_id, state.media_server_port)
}

/// Write the lyrics currently on screen to `save_path` as `yaml`, `txt` or `md`.
#[tauri::command]
pub fn export_lyrics_text(
    state: State<'_, AppState>,
    project_id: String,
    format: String,
    mut doc: LyricsDoc,
    save_path: String,
) -> Result<(), String> {
    let proj = state.store()?.read_project(&project_id)?;
    if doc.metadata.title.trim().is_empty() {
        doc.metadata.title = if proj.meta.title.trim().is_empty() {
            proj.name
        } else {
            proj.meta.title
        };
    }

    let rendered = match format.as_str() {
        "yaml" => lyricsfile::export_yaml(&doc)?,
        "txt" => lyricsfile::to_txt(&doc),
        "md" => lyricsfile::to_md(&doc),
        other => return Err(format!("Unsupported export format: {other}")),
    };

    let path = Path::new(&save_path);
    std::fs::write(path, rendered.as_bytes())
        .map_err(|e| format!("Could not write {}: {e}", path.display()))
}
