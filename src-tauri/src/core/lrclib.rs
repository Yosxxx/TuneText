use serde::{Deserialize, Serialize};
use std::time::Duration;

const LRCLIB_USER_AGENT: &str = "TuneText/0.1.0 (https://github.com/tunetext)";
const LRCLIB_SEARCH_URL: &str = "https://lrclib.net/api/search";

#[derive(Debug, Clone, Default, Deserialize)]
pub struct SearchLrclibParams {
    pub query: Option<String>,
    #[serde(rename = "trackName")]
    pub track_name: Option<String>,
    #[serde(rename = "artistName")]
    pub artist_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LrclibTrack {
    pub id: u64,
    #[serde(rename = "trackName")]
    pub track_name: String,
    #[serde(rename = "artistName")]
    pub artist_name: String,
    #[serde(rename = "albumName")]
    pub album_name: Option<String>,
    pub duration: Option<f64>,
    #[serde(default)]
    pub instrumental: bool,
    #[serde(rename = "plainLyrics")]
    pub plain_lyrics: Option<String>,
    #[serde(rename = "syncedLyrics")]
    pub synced_lyrics: Option<String>,
}

pub async fn search_lrclib(params: SearchLrclibParams) -> Result<Vec<LrclibTrack>, String> {
    let mut query_pairs: Vec<(&str, String)> = Vec::new();

    if let Some(q) = params.query.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        query_pairs.push(("q", q));
    }
    if let Some(t) = params
        .track_name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
    {
        query_pairs.push(("track_name", t));
    }
    if let Some(a) = params
        .artist_name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
    {
        query_pairs.push(("artist_name", a));
    }

    if query_pairs.is_empty() {
        return Ok(Vec::new());
    }

    let client = reqwest::Client::builder()
        .user_agent(LRCLIB_USER_AGENT)
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {e}"))?;

    let resp = client
        .get(LRCLIB_SEARCH_URL)
        .query(&query_pairs)
        .send()
        .await
        .map_err(|e| format!("LRCLIB request failed: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("LRCLIB returned HTTP {status}: {body}"));
    }

    resp.json::<Vec<LrclibTrack>>()
        .await
        .map_err(|e| format!("Failed to parse LRCLIB response: {e}"))
}
