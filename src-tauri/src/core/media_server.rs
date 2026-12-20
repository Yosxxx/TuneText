use crate::core::projects::{AppSettings, WorkspaceStore};
use crate::core::tags::sniff_image_mime;
use crate::core::waveform::{self, PEAK_RATE};
use axum::body::Body;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::header::{
    ACCEPT_RANGES, CACHE_CONTROL, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, RANGE,
};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use serde::Deserialize;
use std::io::SeekFrom;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use tokio::fs::File;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::net::TcpListener;
use tokio_util::io::ReaderStream;
use tower_http::cors::{Any, CorsLayer};

#[derive(Clone)]
pub struct MediaServerState {
    pub settings: Arc<RwLock<AppSettings>>,
}

#[derive(Debug, Deserialize)]
struct PeaksQuery {
    #[serde(default = "default_src")]
    src: String,
}

fn default_src() -> String {
    "audio".to_string()
}

pub fn build_router(settings: Arc<RwLock<AppSettings>>) -> Router {
    let cors = CorsLayer::permissive().expose_headers(Any);
    let state = MediaServerState { settings };

    Router::new()
        .route("/projects/{pid}/media", get(serve_media))
        .route("/projects/{pid}/vocals", get(serve_vocals))
        .route("/projects/{pid}/cover", get(serve_cover))
        .route("/projects/{pid}/peaks", get(serve_peaks))
        .layer(cors)
        .with_state(state)
}

/// Bind the loopback axum media server to `127.0.0.1:0` and spawn it onto Tokio.
/// Returns `(ephemeral_port, server_join_handle)`.
pub async fn start_media_server(
    settings: Arc<RwLock<AppSettings>>,
) -> Result<(u16, tokio::task::JoinHandle<()>), String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("Failed to bind media server on 127.0.0.1:0: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read bound port: {e}"))?
        .port();

    let router = build_router(settings);
    let handle = tokio::spawn(async move {
        if let Err(err) = axum::serve(listener, router).await {
            eprintln!("TuneText media server stopped with error: {err}");
        }
    });

    Ok((port, handle))
}

fn store_from_state(state: &MediaServerState) -> Result<WorkspaceStore, (StatusCode, String)> {
    let ws = state
        .settings
        .read()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Settings lock poisoned".to_string()))?
        .workspace_dir
        .clone();
    WorkspaceStore::new(ws).map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))
}

async fn serve_media(
    State(state): State<MediaServerState>,
    AxumPath(pid): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    let store = match store_from_state(&state) {
        Ok(s) => s,
        Err(e) => return e.into_response(),
    };
    let proj = match store.read_project(&pid) {
        Ok(p) => p,
        Err(e) => return (StatusCode::NOT_FOUND, e).into_response(),
    };
    let path = match store.resolve_media_path(&pid, &proj) {
        Ok(Some(p)) if p.is_file() => p,
        _ => return (StatusCode::NOT_FOUND, "Project media not found").into_response(),
    };
    stream_file_with_range(path, &headers).await
}

async fn serve_vocals(
    State(state): State<MediaServerState>,
    AxumPath(pid): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    let store = match store_from_state(&state) {
        Ok(s) => s,
        Err(e) => return e.into_response(),
    };
    let path = match store.vocals_path(&pid) {
        Ok(p) if p.is_file() => p,
        _ => return (StatusCode::NOT_FOUND, "Separated vocals not found").into_response(),
    };
    stream_file_with_range(path, &headers).await
}

async fn serve_cover(
    State(state): State<MediaServerState>,
    AxumPath(pid): AxumPath<String>,
) -> Response {
    let store = match store_from_state(&state) {
        Ok(s) => s,
        Err(e) => return e.into_response(),
    };
    let proj = match store.read_project(&pid) {
        Ok(p) => p,
        Err(e) => return (StatusCode::NOT_FOUND, e).into_response(),
    };
    let path = match store.resolve_cover_path(&pid, &proj) {
        Ok(Some(p)) if p.is_file() => p,
        _ => return (StatusCode::NOT_FOUND, "Cover art not found").into_response(),
    };

    match tokio::fs::read(&path).await {
        Ok(bytes) => {
            let mime = sniff_image_mime(&bytes);
            Response::builder()
                .status(StatusCode::OK)
                .header(CONTENT_TYPE, HeaderValue::from_static(mime))
                .header(CONTENT_LENGTH, bytes.len())
                .header(CACHE_CONTROL, "no-cache")
                .body(Body::from(bytes))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, format!("Failed to read cover: {e}")).into_response(),
    }
}

async fn serve_peaks(
    State(state): State<MediaServerState>,
    AxumPath(pid): AxumPath<String>,
    Query(query): Query<PeaksQuery>,
) -> Response {
    let store = match store_from_state(&state) {
        Ok(s) => s,
        Err(e) => return e.into_response(),
    };

    let dir = match store.project_dir(&pid) {
        Ok(d) => d,
        Err(e) => return (StatusCode::NOT_FOUND, e).into_response(),
    };

    let (source_path, peaks_bin) = if query.src == "vocals" {
        let vocals = match store.vocals_path(&pid) {
            Ok(p) if p.is_file() => p,
            _ => return (StatusCode::NOT_FOUND, "Vocals stem not found").into_response(),
        };
        (vocals, dir.join("work").join("vocals.peaks.bin"))
    } else {
        let proj = match store.read_project(&pid) {
            Ok(p) => p,
            Err(e) => return (StatusCode::NOT_FOUND, e).into_response(),
        };
        let media = match store.resolve_media_path(&pid, &proj) {
            Ok(Some(p)) if p.is_file() => p,
            _ => return (StatusCode::NOT_FOUND, "Project media not found").into_response(),
        };
        (media, dir.join("work").join("audio.peaks.bin"))
    };

    let peaks_bin_clone = peaks_bin.clone();
    let gen_res = tokio::task::spawn_blocking(move || {
        waveform::ensure_peaks(&source_path, &peaks_bin_clone)
    })
    .await;

    match gen_res {
        Ok(Ok(_count)) => {}
        Ok(Err(e)) => return (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Waveform worker panicked: {e}"),
            )
                .into_response()
        }
    }

    match tokio::fs::read(&peaks_bin).await {
        Ok(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header(CONTENT_TYPE, "application/octet-stream")
            .header(CONTENT_LENGTH, bytes.len())
            .header("X-Peak-Rate", PEAK_RATE.to_string())
            .header(CACHE_CONTROL, "no-cache")
            .body(Body::from(bytes))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response()),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to read peaks binary: {e}"),
        )
            .into_response(),
    }
}

/// Parse an HTTP `Range: bytes=...` header into inclusive `(start, end)` byte offsets.
fn parse_byte_range(range_header: &str, file_size: u64) -> Option<(u64, u64)> {
    if file_size == 0 {
        return None;
    }
    let spec = range_header.trim().strip_prefix("bytes=")?;
    // Use first range spec if multiple comma-separated ranges were sent
    let first = spec.split(',').next()?.trim();
    let (start_str, end_str) = first.split_once('-')?;

    if start_str.is_empty() {
        // Suffix range: bytes=-500 (last 500 bytes)
        let suffix: u64 = end_str.trim().parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = file_size.saturating_sub(suffix);
        return Some((start, file_size - 1));
    }

    let start: u64 = start_str.trim().parse().ok()?;
    if start >= file_size {
        return None;
    }

    let end = if end_str.trim().is_empty() {
        file_size - 1
    } else {
        let parsed_end: u64 = end_str.trim().parse().ok()?;
        if parsed_end < start {
            return None;
        }
        parsed_end.min(file_size - 1)
    };

    Some((start, end))
}

async fn stream_file_with_range(path: PathBuf, headers: &HeaderMap) -> Response {
    let mut file = match File::open(&path).await {
        Ok(f) => f,
        Err(e) => return (StatusCode::NOT_FOUND, format!("Cannot open file: {e}")).into_response(),
    };
    let meta = match file.metadata().await {
        Ok(m) => m,
        Err(e) => {
            return (StatusCode::INTERNAL_SERVER_ERROR, format!("Cannot stat file: {e}"))
                .into_response()
        }
    };
    let file_size = meta.len();
    let content_type = mime_guess::from_path(&path)
        .first_or_octet_stream()
        .to_string();

    if let Some(range_val) = headers.get(RANGE).and_then(|v| v.to_str().ok()) {
        let Some((start, end)) = parse_byte_range(range_val, file_size) else {
            return Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(CONTENT_RANGE, format!("bytes */{file_size}"))
                .header(ACCEPT_RANGES, "bytes")
                .body(Body::empty())
                .unwrap_or_else(|_| StatusCode::RANGE_NOT_SATISFIABLE.into_response());
        };

        let chunk_len = end - start + 1;
        if let Err(e) = file.seek(SeekFrom::Start(start)).await {
            return (StatusCode::INTERNAL_SERVER_ERROR, format!("Seek failed: {e}")).into_response();
        }
        let limited = file.take(chunk_len);
        let stream = ReaderStream::new(limited);

        return Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(CONTENT_TYPE, content_type)
            .header(ACCEPT_RANGES, "bytes")
            .header(CONTENT_LENGTH, chunk_len)
            .header(CONTENT_RANGE, format!("bytes {start}-{end}/{file_size}"))
            .body(Body::from_stream(stream))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }

    let stream = ReaderStream::new(file);
    Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, content_type)
        .header(ACCEPT_RANGES, "bytes")
        .header(CONTENT_LENGTH, file_size)
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::projects::MediaMode;
    use std::path::Path;
    use tempfile::tempdir;

    #[test]
    fn range_header_parser() {
        assert_eq!(parse_byte_range("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_byte_range("bytes=500-", 1000), Some((500, 999)));
        assert_eq!(parse_byte_range("bytes=500-5000", 1000), Some((500, 999)));
        assert_eq!(parse_byte_range("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(parse_byte_range("bytes=1000-1050", 1000), None);
        assert_eq!(parse_byte_range("bytes=200-100", 1000), None);
    }

    #[tokio::test]
    async fn integration_import_real_legacy_project_peaks_and_http_206() {
        let candidates = [
            Path::new(r"C:\Users\Yos\Desktop\LyricSyncer\projects\Naykilla---MMG-My-Mine-Gueh"),
            Path::new(r"C:\Users\Yos\Desktop\LRCLIB SYNC\projects\Naykilla---MMG-My-Mine-Gueh"),
        ];
        let Some(source_dir) = candidates.into_iter().find(|p| p.join("project.json").is_file()) else {
            // Skip cleanly on CI machines without the local reference project
            return;
        };

        // Import into a temporary TuneText workspace (100% read-only on source_dir!)
        let ws_dir = tempdir().unwrap();
        let settings = Arc::new(RwLock::new(AppSettings {
            workspace_dir: ws_dir.path().to_string_lossy().to_string(),
            ..Default::default()
        }));

        let (port, server_handle) = start_media_server(settings.clone()).await.unwrap();
        let store = WorkspaceStore::new(ws_dir.path()).unwrap();

        let bundle = store
            .import_legacy_project(source_dir, MediaMode::Linked, port)
            .unwrap();

        // Verify metadata & 40+ lyrics lines
        assert_eq!(bundle.project.meta.artist, "Naykilla");
        assert!(bundle.project.meta.title.contains("MMG"));
        assert!(bundle.project.synced);
        let doc = bundle.doc.as_ref().expect("lyrics doc should be loaded");
        assert!(
            doc.lines.len() >= 40,
            "expected >=40 lines, got {}",
            doc.lines.len()
        );

        // Verify video probe
        let media = bundle.project.media.as_ref().expect("media should be attached");
        assert_eq!(media.mode, MediaMode::Linked);
        assert_eq!(media.missing, Some(false));
        assert!(media.duration_ms > 180_000);
        assert_eq!(media.width, Some(1280));
        assert_eq!(media.height, Some(720));

        // Verify HTTP 206 Partial Content range streaming against the live axum server
        let client = reqwest::Client::new();
        let media_url = format!("http://127.0.0.1:{port}/projects/{}/media", bundle.project.id);
        let resp = client
            .get(&media_url)
            .header("Range", "bytes=0-1023")
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), reqwest::StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            resp.headers().get("accept-ranges").and_then(|v| v.to_str().ok()),
            Some("bytes")
        );
        let content_range = resp
            .headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        assert!(content_range.starts_with("bytes 0-1023/"));
        let bytes = resp.bytes().await.unwrap();
        assert_eq!(bytes.len(), 1024);

        // Verify binary waveform peaks generation & serving (when ffmpeg is installed)
        if crate::core::ffmpeg::ffmpeg_path().is_some() {
            let peaks_url = format!(
                "http://127.0.0.1:{port}/projects/{}/peaks?src=audio",
                bundle.project.id
            );
            let peaks_resp = client.get(&peaks_url).send().await.unwrap();
            assert_eq!(peaks_resp.status(), reqwest::StatusCode::OK);
            assert_eq!(
                peaks_resp
                    .headers()
                    .get("x-peak-rate")
                    .and_then(|v| v.to_str().ok()),
                Some("1000")
            );
            let peak_bytes = peaks_resp.bytes().await.unwrap();
            // ~219.6s at 1000 peaks/s -> ~219,000 bytes
            assert!(
                peak_bytes.len() > 200_000,
                "expected >200,000 peak bytes, got {}",
                peak_bytes.len()
            );
        }

        server_handle.abort();
    }
}
