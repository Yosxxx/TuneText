use crate::core::ass;
use crate::core::lyricsfile;
use crate::core::projects::{Project, ProjectBundle, SaveProjectParams};
use crate::core::subtitles;
use crate::state::AppState;
use std::path::Path;
use tauri::State;

fn resolve_ass_dimensions(project: &Project) -> (u32, u32) {
    if project.sequence.preset != "match" {
        if let (Some(w), Some(h)) = (project.sequence.width, project.sequence.height) {
            if w > 0 && h > 0 {
                return (w, h);
            }
        }
        match project.sequence.preset.as_str() {
            "16:9" => return (1920, 1080),
            "9:16" => return (1080, 1920),
            "1:1" => return (1080, 1080),
            "4:5" => return (1080, 1350),
            _ => {}
        }
    }
    if let Some(ref media) = project.media {
        if let (Some(w), Some(h)) = (media.width, media.height) {
            if w > 0 && h > 0 {
                return (w, h);
            }
        }
    }
    (1920, 1080)
}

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
        sequence: None,
        karaoke_style: None,
        synced,
        reason: Some("import".to_string()),
    })?;

    store.get_project(&project_id, state.media_server_port)
}

#[tauri::command]
pub fn export_lyrics_text(
    state: State<'_, AppState>,
    project_id: String,
    format: String,
    save_path: Option<String>,
) -> Result<String, String> {
    let store = state.store()?;
    let proj = store.read_project(&project_id)?;
    let doc = store
        .read_doc(&project_id)?
        .ok_or_else(|| "This project does not have lyrics to export yet".to_string())?;

    let rendered = match format.as_str() {
        "yaml" => lyricsfile::dump_yaml(&doc, false)?,
        "yaml_strict" => lyricsfile::dump_yaml(&doc, true)?,
        "lrc" => lyricsfile::to_lrc(&doc),
        "elrc" => lyricsfile::to_elrc(&doc),
        "ass" => {
            let (w, h) = resolve_ass_dimensions(&proj);
            ass::to_ass(&doc, w, h, &proj.karaoke_style)
        }
        "srt" => subtitles::to_srt(&doc),
        "vtt" => subtitles::to_vtt(&doc),
        "txt" => lyricsfile::to_txt(&doc),
        other => return Err(format!("Unsupported export format: {other}")),
    };

    if let Some(path_str) = save_path.filter(|s| !s.trim().is_empty()) {
        let p = Path::new(&path_str);
        if let Some(parent) = p.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create export directory: {e}"))?;
            }
        }
        std::fs::write(p, rendered.as_bytes())
            .map_err(|e| format!("Failed to write export file {}: {e}", p.display()))?;
    }

    Ok(rendered)
}
