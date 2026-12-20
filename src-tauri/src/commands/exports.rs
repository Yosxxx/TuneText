use crate::core::ass;
use crate::core::ffmpeg::{self, VideoExportOptions};
use crate::core::jobs::JobInfo;
use crate::core::lyricsfile;
use crate::core::projects::{AudioBgStyle, Project, ProjectBundle, SaveProjectParams, SequenceFit};
use crate::core::subtitles;
use crate::core::tags::MediaKind;
use crate::state::AppState;
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, State};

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

#[derive(Debug, Deserialize)]
pub struct ExportVideoParams {
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub height: Option<u32>,
    #[serde(rename = "useNvenc")]
    pub use_nvenc: Option<bool>,
    #[serde(rename = "outputPath")]
    pub output_path: Option<String>,
}

fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('_');
    if trimmed.is_empty() {
        "export".to_string()
    } else {
        trimmed.to_string()
    }
}

#[tauri::command]
pub fn export_karaoke_video(
    app: AppHandle,
    state: State<'_, AppState>,
    params: ExportVideoParams,
) -> Result<JobInfo, String> {
    let store = state.store()?;
    let proj = store.read_project(&params.project_id)?;
    let doc = store
        .read_doc(&params.project_id)?
        .ok_or_else(|| "Import or create lyrics before rendering karaoke video.".to_string())?;
    let media_info = proj
        .media
        .as_ref()
        .ok_or_else(|| "Attach audio or video media before rendering karaoke video.".to_string())?;
    let media_path = store
        .resolve_media_path(&params.project_id, &proj)?
        .filter(|p| p.is_file())
        .ok_or_else(|| "Project media file is missing. Relink it first.".to_string())?;

    let (base_w, base_h) = resolve_ass_dimensions(&proj);
    let target_h = params
        .height
        .filter(|h| *h >= 144 && *h <= 4320)
        .unwrap_or(base_h);
    let target_w = ((base_w as f64) * (target_h as f64) / (base_h.max(1) as f64))
        .round()
        .max(144.0) as u32;
    let even_w = (target_w / 2) * 2;
    let even_h = (target_h / 2) * 2;

    let ass_content = ass::to_ass(&doc, even_w, even_h, &proj.karaoke_style);
    let project_dir = store.project_dir(&params.project_id)?;
    let exports_dir = project_dir.join("exports");

    let safe = sanitize_filename(if !proj.meta.title.trim().is_empty() {
        &proj.meta.title
    } else {
        &proj.name
    });
    let output_path = params
        .output_path
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| exports_dir.join(format!("{safe}_karaoke_{even_w}x{even_h}.mp4")));

    let cover_path = store.resolve_cover_path(&params.project_id, &proj).ok().flatten();
    let prefer_nvenc = params.use_nvenc.unwrap_or_else(|| {
        state
            .settings
            .read()
            .map(|s| s.prefer_nvenc)
            .unwrap_or(true)
    });

    let opts = VideoExportOptions {
        media_path,
        is_video: media_info.kind == MediaKind::Video,
        cover_path,
        audio_bg_style: match proj.sequence.audio_bg_style {
            AudioBgStyle::BlurredArt => "blurred-art".to_string(),
            AudioBgStyle::DarkCard => "dark-card".to_string(),
            AudioBgStyle::Solid => "solid".to_string(),
        },
        exports_dir,
        ass_content,
        output_path,
        width: even_w,
        height: even_h,
        fit: match proj.sequence.fit {
            SequenceFit::Contain => "contain".to_string(),
            SequenceFit::Cover => "cover".to_string(),
        },
        duration_ms: media_info.duration_ms.max(doc.metadata.duration_ms),
        use_nvenc: prefer_nvenc,
    };

    let (job, cancel) = state.jobs.create_job(
        "export",
        &params.project_id,
        format!("Rendering {even_w}x{even_h} karaoke video…"),
        Some(&app),
    );
    let job_id = job.id.clone();
    let jobs = Arc::clone(&state.jobs);
    let app_handle = app.clone();

    tauri::async_runtime::spawn(async move {
        let j_clone = Arc::clone(&jobs);
        let jid = job_id.clone();
        let app_c = app_handle.clone();
        let res = tokio::task::spawn_blocking(move || {
            ffmpeg::render_karaoke_video(&opts, &cancel, |progress, log_line| {
                let step = format!("Rendering {}x{} ({}%)", opts.width, opts.height, (progress * 100.0).round() as u32);
                j_clone.update_progress(&jid, Some(&step), Some(progress), log_line, Some(&app_c));
            })
        })
        .await;

        match res {
            Ok(Ok(export_res)) => {
                jobs.finish_job(&job_id, serde_json::to_value(export_res).ok(), Some(&app_handle));
            }
            Ok(Err(e)) if e == "Cancelled" => {}
            Ok(Err(e)) => jobs.fail_job(&job_id, e, Some(&app_handle)),
            Err(e) => jobs.fail_job(&job_id, format!("Render task panicked: {e}"), Some(&app_handle)),
        }
    });

    Ok(job)
}
