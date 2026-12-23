use crate::core::ass::KaraokeStyle;
use crate::core::lyricsfile::{self, LyricsDoc, SongMeta};
use crate::core::tags::{self, MediaKind};
use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

pub const LYRICS_FILENAME: &str = "lyrics.lyricsfile.yaml";
pub const SAVE_HISTORY_FILENAME: &str = "save-history.jsonl";
const SAVE_HISTORY_KEEP: usize = 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaMode {
    Linked,
    Copied,
}

impl Default for MediaMode {
    fn default() -> Self {
        Self::Linked
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AudioBgStyle {
    BlurredArt,
    DarkCard,
    Solid,
}

impl Default for AudioBgStyle {
    fn default() -> Self {
        Self::BlurredArt
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SequenceFit {
    Contain,
    Cover,
}

impl Default for SequenceFit {
    fn default() -> Self {
        Self::Contain
    }
}

fn default_preset() -> String {
    "match".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SequenceConfig {
    #[serde(default = "default_preset")]
    pub preset: String,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub fit: SequenceFit,
    #[serde(default)]
    pub audio_bg_style: AudioBgStyle,
}

impl Default for SequenceConfig {
    fn default() -> Self {
        Self {
            preset: default_preset(),
            width: None,
            height: None,
            fit: SequenceFit::Contain,
            audio_bg_style: AudioBgStyle::BlurredArt,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MediaInfo {
    pub kind: MediaKind,
    pub mode: MediaMode,
    pub path: String,
    pub file_size: u64,
    #[serde(default)]
    pub file_mtime_ms: Option<u64>,
    pub duration_ms: u64,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub fps: Option<f64>,
    #[serde(default)]
    pub cover_art: Option<String>,
    #[serde(default)]
    pub custom_bg: Option<String>,
    #[serde(default)]
    pub missing: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub created: u64,
    pub modified: u64,
    #[serde(default)]
    pub synced: bool,
    #[serde(default)]
    pub media: Option<MediaInfo>,
    #[serde(default)]
    pub meta: SongMeta,
    #[serde(default)]
    pub sequence: SequenceConfig,
    #[serde(default)]
    pub karaoke_style: KaraokeStyle,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub modified: u64,
    pub created: u64,
    pub has_media: bool,
    pub media_kind: Option<MediaKind>,
    pub media_missing: bool,
    pub has_lyrics: bool,
    pub synced: bool,
    pub duration_ms: u64,
    pub cover_art_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectBundle {
    pub project: Project,
    pub doc: Option<LyricsDoc>,
    pub has_vocals: bool,
    pub media_server_port: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveHistoryEntry {
    pub time: u64,
    pub reason: String,
    pub lines: usize,
    pub words: usize,
    #[serde(default)]
    pub hash: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum AutosaveMode {
    Minutes(u32),
    Mode(String), // "off" | "change"
}

impl Default for AutosaveMode {
    fn default() -> Self {
        Self::Minutes(5)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppSettings {
    pub workspace_dir: String,
    #[serde(default)]
    pub default_media_mode: MediaMode,
    #[serde(default = "default_python_env_mode")]
    pub python_env_mode: String,
    #[serde(default)]
    pub linked_python_path: String,
    #[serde(default)]
    pub latency_ms: i32,
    #[serde(default)]
    pub autosave_mode: AutosaveMode,
    #[serde(default = "default_true")]
    pub prefer_nvenc: bool,
    #[serde(default = "default_vram_idle")]
    pub vram_idle_unload_sec: u32,
}

fn default_python_env_mode() -> String {
    "linked".to_string()
}

fn default_true() -> bool {
    true
}

fn default_vram_idle() -> u32 {
    300
}

fn detect_existing_python_venv() -> String {
    let candidates = [
        r"C:\Users\Yos\Desktop\LyricSyncer\.venv\Scripts\python.exe",
        r"C:\Users\Yos\Desktop\LRCLIB SYNC\.venv\Scripts\python.exe",
    ];
    for c in candidates {
        if Path::new(c).is_file() {
            return c.to_string();
        }
    }
    String::new()
}

fn default_workspace_dir() -> PathBuf {
    dirs::document_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("TuneText Projects")
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            workspace_dir: default_workspace_dir().to_string_lossy().to_string(),
            default_media_mode: MediaMode::Linked,
            python_env_mode: "linked".to_string(),
            linked_python_path: detect_existing_python_venv(),
            latency_ms: 0,
            autosave_mode: AutosaveMode::Minutes(5),
            prefer_nvenc: true,
            vram_idle_unload_sec: 300,
        }
    }
}

pub fn settings_file_path() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("TuneText")
        .join("settings.json")
}

pub fn load_settings() -> AppSettings {
    let path = settings_file_path();
    if let Ok(raw) = std::fs::read_to_string(&path) {
        if let Ok(mut parsed) = serde_json::from_str::<AppSettings>(&raw) {
            if parsed.workspace_dir.trim().is_empty() {
                parsed.workspace_dir = default_workspace_dir().to_string_lossy().to_string();
            }
            return parsed;
        }
    }
    let defaults = AppSettings::default();
    let _ = save_settings(&defaults);
    defaults
}

pub fn save_settings(settings: &AppSettings) -> Result<(), String> {
    let path = settings_file_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create config directory: {e}"))?;
    }
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("Failed to serialize settings: {e}"))?;
    std::fs::write(&path, json).map_err(|e| format!("Failed to write settings.json: {e}"))
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct PartialSongMeta {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub language: Option<String>,
}

impl PartialSongMeta {
    pub fn into_song_meta(self) -> SongMeta {
        SongMeta {
            title: self.title.unwrap_or_default(),
            artist: self.artist.unwrap_or_default(),
            album: self.album.unwrap_or_default(),
            language: self
                .language
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "en".to_string()),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateProjectParams {
    pub name: String,
    #[serde(default)]
    pub meta: PartialSongMeta,
    #[serde(rename = "mediaPath", default)]
    pub media_path: Option<String>,
    #[serde(rename = "mediaMode", default)]
    pub media_mode: Option<MediaMode>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SaveProjectParams {
    #[serde(rename = "projectId")]
    pub project_id: String,
    #[serde(default)]
    pub doc: Option<LyricsDoc>,
    #[serde(default)]
    pub meta: Option<SongMeta>,
    #[serde(default)]
    pub sequence: Option<SequenceConfig>,
    #[serde(rename = "karaokeStyle", default)]
    pub karaoke_style: Option<KaraokeStyle>,
    #[serde(default)]
    pub synced: Option<bool>,
    #[serde(default)]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LegacyProjectInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub has_video: bool,
    pub has_lyrics: bool,
    pub has_vocals: bool,
    pub synced: bool,
    pub duration_ms: u64,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn file_size_and_mtime(path: &Path) -> Result<(u64, u64), String> {
    let meta = std::fs::metadata(path)
        .map_err(|e| format!("Failed to stat {}: {e}", path.display()))?;
    let size = meta.len();
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok((size, mtime))
}

fn slugify(s: &str) -> String {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"[^A-Za-z0-9._-]+").unwrap());
    let replaced = re.replace_all(s, "-");
    let trimmed = replaced.trim_matches(|c| c == '-' || c == '.');
    let truncated: String = trimmed.chars().take(48).collect();
    if truncated.is_empty() {
        "project".to_string()
    } else {
        truncated
    }
}

fn sha256_prefix16(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let full = hex::encode(digest);
    full[..16].to_string()
}

fn validate_safe_segment(seg: &str) -> Result<(), String> {
    if seg.is_empty()
        || seg == "."
        || seg == ".."
        || seg.contains('/')
        || seg.contains('\\')
        || seg.contains('\0')
    {
        return Err(format!("Invalid identifier: {seg}"));
    }
    Ok(())
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dst)
        .map_err(|e| format!("Failed to create dir {}: {e}", dst.display()))?;
    let entries = std::fs::read_dir(src)
        .map_err(|e| format!("Failed to read dir {}: {e}", src.display()))?;
    for entry in entries.flatten() {
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if from.is_dir() {
            copy_dir_recursive(&from, &to)?;
        } else if from.is_file() {
            std::fs::copy(&from, &to).map_err(|e| {
                format!(
                    "Failed to copy {} to {}: {e}",
                    from.display(),
                    to.display()
                )
            })?;
        }
    }
    Ok(())
}

pub struct WorkspaceStore {
    root: PathBuf,
}

impl WorkspaceStore {
    pub fn new(root: impl Into<PathBuf>) -> Result<Self, String> {
        let root = root.into();
        std::fs::create_dir_all(&root)
            .map_err(|e| format!("Failed to create workspace {}: {e}", root.display()))?;
        Ok(Self { root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn project_dir(&self, pid: &str) -> Result<PathBuf, String> {
        validate_safe_segment(pid)?;
        let dir = self.root.join(pid);
        if !dir.join("project.json").is_file() {
            return Err(format!("Project not found: {pid}"));
        }
        Ok(dir)
    }

    pub fn vocals_path(&self, pid: &str) -> Result<PathBuf, String> {
        Ok(self
            .project_dir(pid)?
            .join("work")
            .join("separated")
            .join("htdemucs")
            .join("vocals.wav"))
    }

    pub fn resolve_media_path(&self, pid: &str, project: &Project) -> Result<Option<PathBuf>, String> {
        let Some(ref media) = project.media else {
            return Ok(None);
        };
        let p = match media.mode {
            MediaMode::Copied => self.project_dir(pid)?.join(&media.path),
            MediaMode::Linked => PathBuf::from(&media.path),
        };
        Ok(Some(p))
    }

    pub fn resolve_cover_path(&self, pid: &str, project: &Project) -> Result<Option<PathBuf>, String> {
        let dir = self.project_dir(pid)?;
        if let Some(ref media) = project.media {
            if let Some(ref custom) = media.custom_bg {
                let p = PathBuf::from(custom);
                let resolved = if p.is_absolute() { p } else { dir.join(p) };
                if resolved.is_file() {
                    return Ok(Some(resolved));
                }
            }
            if let Some(ref cover) = media.cover_art {
                let p = PathBuf::from(cover);
                let resolved = if p.is_absolute() { p } else { dir.join(p) };
                if resolved.is_file() {
                    return Ok(Some(resolved));
                }
            }
        }
        let default_cover = dir.join("work").join("cover.jpg");
        if default_cover.is_file() {
            Ok(Some(default_cover))
        } else {
            Ok(None)
        }
    }

    pub fn read_project(&self, pid: &str) -> Result<Project, String> {
        let dir = self.project_dir(pid)?;
        let raw = std::fs::read_to_string(dir.join("project.json"))
            .map_err(|e| format!("Failed to read project.json for {pid}: {e}"))?;
        let mut proj: Project = serde_json::from_str(&raw)
            .map_err(|e| format!("Failed to parse project.json for {pid}: {e}"))?;

        if let Some(ref mut media) = proj.media {
            let resolved = match media.mode {
                MediaMode::Copied => dir.join(&media.path),
                MediaMode::Linked => PathBuf::from(&media.path),
            };
            media.missing = Some(!resolved.is_file());
        }

        Ok(proj)
    }

    fn write_project(&self, pid: &str, proj: &mut Project, touch: bool) -> Result<(), String> {
        let dir = self.project_dir(pid)?;
        if touch {
            proj.modified = now_ms();
        }
        let json = serde_json::to_string_pretty(proj)
            .map_err(|e| format!("Failed to serialize project.json: {e}"))?;
        std::fs::write(dir.join("project.json"), json)
            .map_err(|e| format!("Failed to write project.json: {e}"))
    }

    pub fn read_doc(&self, pid: &str) -> Result<Option<LyricsDoc>, String> {
        let path = self.project_dir(pid)?.join(LYRICS_FILENAME);
        if !path.is_file() {
            return Ok(None);
        }
        let raw = std::fs::read_to_string(&path)
            .map_err(|e| format!("Failed to read {LYRICS_FILENAME}: {e}"))?;
        let doc = lyricsfile::parse_yaml(&raw)?;
        Ok(Some(doc))
    }

    /// Save `doc` to `lyrics.lyricsfile.yaml`, creating a first-save `.bak` and writing
    /// a content-addressed snapshot to `history/<sha256_prefix16>.yaml`, then appending
    /// an entry to `save-history.jsonl`.
    pub fn save_doc_with_history(
        &self,
        pid: &str,
        doc: &LyricsDoc,
        reason: &str,
    ) -> Result<SaveHistoryEntry, String> {
        let dir = self.project_dir(pid)?;
        let lyrics_path = dir.join(LYRICS_FILENAME);
        let bak_path = dir.join(format!("{LYRICS_FILENAME}.bak"));
        if lyrics_path.is_file() && !bak_path.exists() {
            let _ = std::fs::copy(&lyrics_path, &bak_path);
        }

        let yaml_str = lyricsfile::dump_yaml(doc, false)?;
        std::fs::write(&lyrics_path, yaml_str.as_bytes())
            .map_err(|e| format!("Failed to write {LYRICS_FILENAME}: {e}"))?;

        let hash = self.write_history_snapshot(&dir, yaml_str.as_bytes())?;
        let word_count: usize = doc
            .lines
            .iter()
            .map(|l| l.words.as_ref().map(|w| w.len()).unwrap_or(0))
            .sum();

        let entry = SaveHistoryEntry {
            time: now_ms(),
            reason: reason.to_string(),
            lines: doc.lines.len(),
            words: word_count,
            hash: Some(hash),
        };
        self.append_save_history(&dir, &entry)?;
        Ok(entry)
    }

    fn write_history_snapshot(&self, project_dir: &Path, yaml_bytes: &[u8]) -> Result<String, String> {
        let hash = sha256_prefix16(yaml_bytes);
        let history_dir = project_dir.join("history");
        std::fs::create_dir_all(&history_dir)
            .map_err(|e| format!("Failed to create history dir: {e}"))?;
        let snap_path = history_dir.join(format!("{hash}.yaml"));
        if !snap_path.exists() {
            std::fs::write(&snap_path, yaml_bytes)
                .map_err(|e| format!("Failed to write snapshot {hash}.yaml: {e}"))?;
        }
        Ok(hash)
    }

    fn append_save_history(&self, project_dir: &Path, entry: &SaveHistoryEntry) -> Result<(), String> {
        let hist_path = project_dir.join(SAVE_HISTORY_FILENAME);
        let line = serde_json::to_string(entry)
            .map_err(|e| format!("Failed to serialize save history entry: {e}"))?;
        {
            let mut file = OpenOptions::new()
                .create(true)
                .append(true)
                .open(&hist_path)
                .map_err(|e| format!("Failed to open {SAVE_HISTORY_FILENAME}: {e}"))?;
            writeln!(file, "{line}")
                .map_err(|e| format!("Failed to write {SAVE_HISTORY_FILENAME}: {e}"))?;
        }

        // Trim if file grows well past limit
        if let Ok(meta) = std::fs::metadata(&hist_path) {
            if meta.len() > (200 * SAVE_HISTORY_KEEP) as u64 {
                if let Ok(raw) = std::fs::read_to_string(&hist_path) {
                    let lines: Vec<&str> = raw.lines().collect();
                    if lines.len() > SAVE_HISTORY_KEEP {
                        let kept = &lines[lines.len() - SAVE_HISTORY_KEEP..];
                        let _ = std::fs::write(&hist_path, format!("{}\n", kept.join("\n")));
                    }
                }
            }
        }
        Ok(())
    }

    pub fn list_projects(&self, media_server_port: u16) -> Result<Vec<ProjectSummary>, String> {
        let mut out = Vec::new();
        let entries = std::fs::read_dir(&self.root)
            .map_err(|e| format!("Failed to read workspace dir: {e}"))?;

        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() || !path.join("project.json").is_file() {
                continue;
            }
            let Some(pid) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let Ok(proj) = self.read_project(pid) else {
                continue;
            };
            let has_lyrics = path.join(LYRICS_FILENAME).is_file();
            let has_media = proj.media.is_some();
            let media_kind = proj.media.as_ref().map(|m| m.kind);
            let media_missing = proj
                .media
                .as_ref()
                .and_then(|m| m.missing)
                .unwrap_or(false);
            let duration_ms = proj.media.as_ref().map(|m| m.duration_ms).unwrap_or(0);
            let cover_art_url = if self
                .resolve_cover_path(pid, &proj)
                .ok()
                .flatten()
                .is_some()
                && media_server_port > 0
            {
                Some(format!(
                    "http://127.0.0.1:{media_server_port}/projects/{pid}/cover"
                ))
            } else {
                None
            };

            out.push(ProjectSummary {
                id: proj.id,
                name: proj.name,
                title: proj.meta.title,
                artist: proj.meta.artist,
                album: proj.meta.album,
                modified: proj.modified,
                created: proj.created,
                has_media,
                media_kind,
                media_missing,
                has_lyrics,
                synced: proj.synced,
                duration_ms,
                cover_art_url,
            });
        }

        out.sort_by(|a, b| b.modified.cmp(&a.modified));
        Ok(out)
    }

    pub fn get_project(&self, pid: &str, media_server_port: u16) -> Result<ProjectBundle, String> {
        let project = self.read_project(pid)?;
        let doc = self.read_doc(pid)?;
        let has_vocals = self.vocals_path(pid)?.is_file();
        Ok(ProjectBundle {
            project,
            doc,
            has_vocals,
            media_server_port,
        })
    }

    fn allocate_project_id(&self, name: &str) -> String {
        let base = slugify(name);
        let mut candidate = base.clone();
        let mut n = 2usize;
        while self.root.join(&candidate).exists() {
            candidate = format!("{base}-{n}");
            n += 1;
        }
        candidate
    }

    pub fn create_project(
        &self,
        params: CreateProjectParams,
        media_server_port: u16,
    ) -> Result<ProjectBundle, String> {
        let name = if params.name.trim().is_empty() {
            "Untitled Project".to_string()
        } else {
            params.name.trim().to_string()
        };

        let pid = self.allocate_project_id(&name);
        let dir = self.root.join(&pid);
        std::fs::create_dir_all(dir.join("work"))
            .map_err(|e| format!("Failed to create work dir: {e}"))?;
        std::fs::create_dir_all(dir.join("exports"))
            .map_err(|e| format!("Failed to create exports dir: {e}"))?;
        std::fs::create_dir_all(dir.join("history"))
            .map_err(|e| format!("Failed to create history dir: {e}"))?;

        let now = now_ms();
        let proj = Project {
            id: pid.clone(),
            name,
            created: now,
            modified: now,
            synced: false,
            media: None,
            meta: params.meta.into_song_meta(),
            sequence: SequenceConfig::default(),
            karaoke_style: KaraokeStyle::default(),
        };

        let json = serde_json::to_string_pretty(&proj)
            .map_err(|e| format!("Failed to serialize project.json: {e}"))?;
        std::fs::write(dir.join("project.json"), json)
            .map_err(|e| format!("Failed to write project.json: {e}"))?;

        if let Some(media_path) = params
            .media_path
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
        {
            let mode = params.media_mode.unwrap_or(MediaMode::Linked);
            let _ = self.attach_media(&pid, Path::new(&media_path), mode)?;
        }

        self.get_project(&pid, media_server_port)
    }

    pub fn save_project(&self, params: SaveProjectParams) -> Result<Project, String> {
        let mut proj = self.read_project(&params.project_id)?;

        if let Some(meta) = params.meta {
            proj.meta = meta;
        }
        if let Some(seq) = params.sequence {
            proj.sequence = seq;
        }
        if let Some(style) = params.karaoke_style {
            proj.karaoke_style = style;
        }
        if let Some(synced) = params.synced {
            proj.synced = synced;
        }

        if let Some(doc) = params.doc {
            let reason = params.reason.as_deref().unwrap_or("manual");
            self.save_doc_with_history(&params.project_id, &doc, reason)?;
        }

        self.write_project(&params.project_id, &mut proj, true)?;
        Ok(proj)
    }

    pub fn rename_project(&self, pid: &str, name: &str) -> Result<Project, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("Project name cannot be empty".to_string());
        }
        let mut proj = self.read_project(pid)?;
        proj.name = trimmed.to_string();
        self.write_project(pid, &mut proj, true)?;
        Ok(proj)
    }

    pub fn delete_project(&self, pid: &str) -> Result<(), String> {
        let dir = self.project_dir(pid)?;
        std::fs::remove_dir_all(&dir)
            .map_err(|e| format!("Failed to delete project {pid}: {e}"))
    }

    pub fn get_save_history(&self, pid: &str) -> Result<Vec<SaveHistoryEntry>, String> {
        let path = self.project_dir(pid)?.join(SAVE_HISTORY_FILENAME);
        if !path.is_file() {
            return Ok(Vec::new());
        }
        let raw = std::fs::read_to_string(&path)
            .map_err(|e| format!("Failed to read {SAVE_HISTORY_FILENAME}: {e}"))?;
        let mut entries: Vec<SaveHistoryEntry> = raw
            .lines()
            .filter_map(|line| serde_json::from_str::<SaveHistoryEntry>(line).ok())
            .collect();
        if entries.len() > 300 {
            entries.drain(0..entries.len() - 300);
        }
        entries.reverse();
        Ok(entries)
    }

    pub fn restore_save_snapshot(
        &self,
        pid: &str,
        hash: &str,
        media_server_port: u16,
    ) -> Result<ProjectBundle, String> {
        validate_safe_segment(hash)?;
        let dir = self.project_dir(pid)?;
        let snap_path = dir.join("history").join(format!("{hash}.yaml"));
        if !snap_path.is_file() {
            return Err(format!("Snapshot not found for hash: {hash}"));
        }

        let yaml_str = std::fs::read_to_string(&snap_path)
            .map_err(|e| format!("Failed to read snapshot {hash}: {e}"))?;
        let doc = lyricsfile::parse_yaml(&yaml_str)?;

        self.save_doc_with_history(pid, &doc, "restore")?;
        let mut proj = self.read_project(pid)?;
        self.write_project(pid, &mut proj, true)?;

        self.get_project(pid, media_server_port)
    }

    pub fn attach_media(&self, pid: &str, source_path: &Path, mode: MediaMode) -> Result<Project, String> {
        if !source_path.is_file() {
            return Err(format!("Media file not found: {}", source_path.display()));
        }

        let dir = self.project_dir(pid)?;
        let mut proj = self.read_project(pid)?;
        let had_media = proj.media.is_some();
        let extracted = tags::extract_tags(source_path)?;

        let (stored_path, resolved_path) = match mode {
            MediaMode::Linked => {
                let abs = std::fs::canonicalize(source_path)
                    .unwrap_or_else(|_| source_path.to_path_buf());
                // Strip Windows extended-length \\?\ prefix for clean display & ffmpeg compatibility
                let cleaned = strip_verbatim_prefix(&abs);
                (cleaned.to_string_lossy().to_string(), cleaned)
            }
            MediaMode::Copied => {
                let ext = source_path
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.to_ascii_lowercase())
                    .unwrap_or_else(|| "mp4".to_string());
                let filename = format!("media.{ext}");
                let dest = dir.join(&filename);
                std::fs::copy(source_path, &dest)
                    .map_err(|e| format!("Failed to copy media into project: {e}"))?;
                (filename, dest)
            }
        };

        let (file_size, file_mtime_ms) = file_size_and_mtime(&resolved_path)?;

        if had_media {
            let work_dir = dir.join("work");
            let _ = std::fs::remove_file(work_dir.join("source.wav"));
            let _ = std::fs::remove_file(work_dir.join("audio.peaks.bin"));
            let _ = std::fs::remove_file(work_dir.join("audio.peaks.bin.meta.json"));
            let _ = std::fs::remove_file(work_dir.join("vocals.peaks.bin"));
            let _ = std::fs::remove_file(work_dir.join("vocals.peaks.bin.meta.json"));
            let _ = std::fs::remove_dir_all(work_dir.join("separated"));
        }

        let cover_dest = dir.join("work").join("cover.jpg");
        let cover_art = match tags::extract_cover_art(&resolved_path, &cover_dest) {
            Ok(true) => Some("work/cover.jpg".to_string()),
            _ => None,
        };

        let existing_custom_bg = proj.media.as_ref().and_then(|m| m.custom_bg.clone());

        proj.media = Some(MediaInfo {
            kind: extracted.kind,
            mode,
            path: stored_path,
            file_size,
            file_mtime_ms: Some(file_mtime_ms),
            duration_ms: extracted.duration_ms,
            width: extracted.width,
            height: extracted.height,
            fps: extracted.fps,
            cover_art,
            custom_bg: existing_custom_bg,
            missing: Some(false),
        });

        // Fill blank metadata fields from extracted tags
        if proj.meta.title.trim().is_empty() {
            if let Some(t) = extracted.title {
                proj.meta.title = t;
            }
        }
        if proj.meta.artist.trim().is_empty() {
            if let Some(a) = extracted.artist {
                proj.meta.artist = a;
            }
        }
        if proj.meta.album.trim().is_empty() {
            if let Some(al) = extracted.album {
                proj.meta.album = al;
            }
        }

        self.write_project(pid, &mut proj, true)?;
        Ok(proj)
    }

    pub fn relink_media(&self, pid: &str, new_path: &Path) -> Result<Project, String> {
        self.attach_media(pid, new_path, MediaMode::Linked)
    }

    // -----------------------------------------------------------------------
    // Legacy LyricSyncer / LRCLIB SYNC scanner & importer (READ-ONLY on source)
    // -----------------------------------------------------------------------

    pub fn scan_legacy_projects(dir_path: Option<&Path>) -> Result<Vec<LegacyProjectInfo>, String> {
        let mut roots: Vec<PathBuf> = Vec::new();
        if let Some(p) = dir_path {
            roots.push(p.to_path_buf());
        } else {
            for candidate in [
                r"C:\Users\Yos\Desktop\LyricSyncer\projects",
                r"C:\Users\Yos\Desktop\LRCLIB SYNC\projects",
            ] {
                let p = PathBuf::from(candidate);
                if p.is_dir() {
                    roots.push(p);
                }
            }
        }

        let mut seen_paths = HashSet::<PathBuf>::new();
        let mut results = Vec::new();

        for root in roots {
            if !root.is_dir() {
                continue;
            }

            // Support pointing directly at a single legacy project directory
            if root.join("project.json").is_file() {
                if let Some(info) = inspect_legacy_project_dir(&root) {
                    let canon = std::fs::canonicalize(&root).unwrap_or_else(|_| root.clone());
                    if seen_paths.insert(canon) {
                        results.push(info);
                    }
                }
                continue;
            }

            let Ok(entries) = std::fs::read_dir(&root) else {
                continue;
            };
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_dir() || !p.join("project.json").is_file() {
                    continue;
                }
                let canon = std::fs::canonicalize(&p).unwrap_or_else(|_| p.clone());
                if !seen_paths.insert(canon) {
                    continue;
                }
                if let Some(info) = inspect_legacy_project_dir(&p) {
                    results.push(info);
                }
            }
        }

        results.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(results)
    }

    pub fn import_legacy_project(
        &self,
        source_dir: &Path,
        media_mode: MediaMode,
        media_server_port: u16,
    ) -> Result<ProjectBundle, String> {
        let legacy_json_path = source_dir.join("project.json");
        if !legacy_json_path.is_file() {
            return Err(format!(
                "Legacy project.json not found in {}",
                source_dir.display()
            ));
        }

        let raw_json = std::fs::read_to_string(&legacy_json_path)
            .map_err(|e| format!("Failed to read legacy project.json: {e}"))?;
        let legacy: LegacyProjectJson = serde_json::from_str(&raw_json)
            .map_err(|e| format!("Failed to parse legacy project.json: {e}"))?;

        let name = if !legacy.name.trim().is_empty() {
            legacy.name.clone()
        } else if !legacy.id.trim().is_empty() {
            legacy.id.clone()
        } else {
            source_dir
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("Imported Project")
                .to_string()
        };

        let pid = self.allocate_project_id(&name);
        let dest_dir = self.root.join(&pid);
        std::fs::create_dir_all(dest_dir.join("work"))
            .map_err(|e| format!("Failed to create work dir: {e}"))?;
        std::fs::create_dir_all(dest_dir.join("exports"))
            .map_err(|e| format!("Failed to create exports dir: {e}"))?;
        std::fs::create_dir_all(dest_dir.join("history"))
            .map_err(|e| format!("Failed to create history dir: {e}"))?;

        let now = now_ms();
        let sequence = legacy.sequence.unwrap_or_default();
        let mut proj = Project {
            id: pid.clone(),
            name,
            created: if legacy.created > 0 { legacy.created } else { now },
            modified: if legacy.modified > 0 { legacy.modified } else { now },
            synced: legacy.synced,
            media: None,
            meta: legacy.meta.unwrap_or_default(),
            sequence,
            karaoke_style: KaraokeStyle::default(),
        };

        // Write initial project.json so attach_media / helpers can work on `pid`
        let init_json = serde_json::to_string_pretty(&proj)
            .map_err(|e| format!("Failed to serialize project.json: {e}"))?;
        std::fs::write(dest_dir.join("project.json"), init_json)
            .map_err(|e| format!("Failed to write project.json: {e}"))?;

        // Attach legacy video (or media) WITHOUT modifying source_dir
        if let Some(ref video_rel) = legacy.video {
            let legacy_video = source_dir.join(video_rel);
            if legacy_video.is_file() {
                if let Ok(mut updated) = self.attach_media(&pid, &legacy_video, media_mode) {
                    // Fill any probe fields that might be missing with legacy values
                    if let Some(ref mut m) = updated.media {
                        if m.duration_ms == 0 && legacy.duration_ms > 0 {
                            m.duration_ms = legacy.duration_ms;
                        }
                        if m.width.is_none() {
                            m.width = legacy.width;
                        }
                        if m.height.is_none() {
                            m.height = legacy.height;
                        }
                        if m.fps.is_none() {
                            m.fps = legacy.fps;
                        }
                    }
                    proj = updated;
                    self.write_project(&pid, &mut proj, false)?;
                }
            }
        }

        // Copy work/separated if present so vocals.wav works immediately
        let legacy_separated = source_dir.join("work").join("separated");
        if legacy_separated.is_dir() {
            let _ = copy_dir_recursive(&legacy_separated, &dest_dir.join("work").join("separated"));
        }

        // Import lyrics.lyricsfile.yaml + create an initial deduplicated history snapshot
        let mut imported_hash: Option<String> = None;
        let legacy_lyrics = source_dir.join(LYRICS_FILENAME);
        if legacy_lyrics.is_file() {
            let raw_yaml = std::fs::read_to_string(&legacy_lyrics)
                .map_err(|e| format!("Failed to read legacy {LYRICS_FILENAME}: {e}"))?;
            // Validate & preserve canonical YAML
            let parsed_doc = lyricsfile::parse_yaml(&raw_yaml)?;
            let dumped = lyricsfile::dump_yaml(&parsed_doc, false)?;
            std::fs::write(dest_dir.join(LYRICS_FILENAME), dumped.as_bytes())
                .map_err(|e| format!("Failed to write imported {LYRICS_FILENAME}: {e}"))?;
            let hash = self.write_history_snapshot(&dest_dir, dumped.as_bytes())?;
            imported_hash = Some(hash);
        }

        // Migrate save-history.jsonl (read-only on source)
        let legacy_hist = source_dir.join(SAVE_HISTORY_FILENAME);
        if legacy_hist.is_file() {
            if let Ok(raw_hist) = std::fs::read_to_string(&legacy_hist) {
                let mut migrated: Vec<SaveHistoryEntry> = raw_hist
                    .lines()
                    .filter_map(|l| serde_json::from_str::<SaveHistoryEntry>(l).ok())
                    .collect();
                if let (Some(last), Some(ref hash)) = (migrated.last_mut(), &imported_hash) {
                    if last.hash.is_none() {
                        last.hash = Some(hash.clone());
                    }
                }
                let out_lines: Vec<String> = migrated
                    .iter()
                    .filter_map(|e| serde_json::to_string(e).ok())
                    .collect();
                if !out_lines.is_empty() {
                    let _ = std::fs::write(
                        dest_dir.join(SAVE_HISTORY_FILENAME),
                        format!("{}\n", out_lines.join("\n")),
                    );
                }
            }
        } else if let Some(hash) = imported_hash {
            if let Ok(Some(doc)) = self.read_doc(&pid) {
                let words = doc
                    .lines
                    .iter()
                    .map(|l| l.words.as_ref().map(|w| w.len()).unwrap_or(0))
                    .sum();
                let entry = SaveHistoryEntry {
                    time: now,
                    reason: "import".to_string(),
                    lines: doc.lines.len(),
                    words,
                    hash: Some(hash),
                };
                let _ = self.append_save_history(&dest_dir, &entry);
            }
        }

        self.get_project(&pid, media_server_port)
    }
}

#[derive(Debug, Deserialize)]
struct LegacyProjectJson {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    created: u64,
    #[serde(default)]
    modified: u64,
    #[serde(default)]
    video: Option<String>,
    #[serde(default)]
    duration_ms: u64,
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
    #[serde(default)]
    fps: Option<f64>,
    #[serde(default)]
    synced: bool,
    #[serde(default)]
    meta: Option<SongMeta>,
    #[serde(default)]
    sequence: Option<SequenceConfig>,
}

fn inspect_legacy_project_dir(dir: &Path) -> Option<LegacyProjectInfo> {
    let raw = std::fs::read_to_string(dir.join("project.json")).ok()?;
    let legacy: LegacyProjectJson = serde_json::from_str(&raw).ok()?;
    let meta = legacy.meta.unwrap_or_default();
    let has_video = legacy
        .video
        .as_deref()
        .map(|v| dir.join(v).is_file())
        .unwrap_or(false);
    let has_lyrics = dir.join(LYRICS_FILENAME).is_file();
    let has_vocals = dir
        .join("work")
        .join("separated")
        .join("htdemucs")
        .join("vocals.wav")
        .is_file();
    let dir_name = dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("legacy")
        .to_string();

    Some(LegacyProjectInfo {
        id: if legacy.id.is_empty() { dir_name.clone() } else { legacy.id },
        name: if legacy.name.is_empty() { dir_name } else { legacy.name },
        path: strip_verbatim_prefix(dir).to_string_lossy().to_string(),
        title: meta.title,
        artist: meta.artist,
        has_video,
        has_lyrics,
        has_vocals,
        synced: legacy.synced,
        duration_ms: legacy.duration_ms,
    })
}

fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(stripped) = s.strip_prefix(r"\\?\") {
        PathBuf::from(stripped)
    } else {
        path.to_path_buf()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::lyricsfile::{Line, LyricsMetadata, Word};
    use tempfile::tempdir;

    #[test]
    fn workspace_create_link_missing_and_deduplicated_snapshot_restore() {
        let ws_dir = tempdir().unwrap();
        let media_dir = tempdir().unwrap();
        let fake_mp3 = media_dir.path().join("track.mp3");
        std::fs::write(&fake_mp3, b"fake mp3 bytes").unwrap();

        let store = WorkspaceStore::new(ws_dir.path()).unwrap();

        // Create project linking fake_mp3
        let bundle = store
            .create_project(
                CreateProjectParams {
                    name: "My Song".to_string(),
                    meta: PartialSongMeta {
                        title: Some("My Song".to_string()),
                        artist: Some("Tester".to_string()),
                        album: None,
                        language: Some("en".to_string()),
                    },
                    media_path: Some(fake_mp3.to_string_lossy().to_string()),
                    media_mode: Some(MediaMode::Linked),
                },
                12345,
            )
            .unwrap();

        let pid = bundle.project.id.clone();
        assert_eq!(bundle.project.media.as_ref().unwrap().mode, MediaMode::Linked);
        assert_eq!(bundle.project.media.as_ref().unwrap().missing, Some(false));

        // Save v1 doc
        let doc_v1 = LyricsDoc {
            version: "1.0".to_string(),
            metadata: LyricsMetadata {
                title: "My Song".to_string(),
                duration_ms: 10000,
                ..Default::default()
            },
            lines: vec![Line {
                text: "Version one".to_string(),
                start_ms: 1000,
                end_ms: 2000,
                role: None,
                words: Some(vec![Word {
                    text: "Version ".to_string(),
                    start_ms: 1000,
                    end_ms: Some(1400),
                    parked: None,
                }]),
            }],
        };

        store
            .save_project(SaveProjectParams {
                project_id: pid.clone(),
                doc: Some(doc_v1.clone()),
                meta: None,
                sequence: None,
                karaoke_style: None,
                synced: None,
                reason: Some("manual".to_string()),
            })
            .unwrap();

        // Save identical doc_v1 again -> deduplicated snapshot hash!
        store
            .save_project(SaveProjectParams {
                project_id: pid.clone(),
                doc: Some(doc_v1.clone()),
                meta: None,
                sequence: None,
                karaoke_style: None,
                synced: None,
                reason: Some("autosave".to_string()),
            })
            .unwrap();

        // Save v2 doc
        let mut doc_v2 = doc_v1.clone();
        doc_v2.lines[0].text = "Version two".to_string();
        store
            .save_project(SaveProjectParams {
                project_id: pid.clone(),
                doc: Some(doc_v2.clone()),
                meta: None,
                sequence: None,
                karaoke_style: None,
                synced: None,
                reason: Some("manual".to_string()),
            })
            .unwrap();

        let hist = store.get_save_history(&pid).unwrap();
        assert_eq!(hist.len(), 3);
        // Newest is v2, previous two share the exact same deduplicated hash!
        let hash_v2 = hist[0].hash.clone().unwrap();
        let hash_v1_a = hist[1].hash.clone().unwrap();
        let hash_v1_b = hist[2].hash.clone().unwrap();
        assert_eq!(hash_v1_a, hash_v1_b);
        assert_ne!(hash_v2, hash_v1_a);

        // Verify only 2 snapshot files exist in history/
        let snap_count = std::fs::read_dir(ws_dir.path().join(&pid).join("history"))
            .unwrap()
            .count();
        assert_eq!(snap_count, 2);

        // Restore v1 snapshot
        let restored = store.restore_save_snapshot(&pid, &hash_v1_a, 12345).unwrap();
        assert_eq!(restored.doc.unwrap().lines[0].text, "Version one");

        // Delete the linked external media -> missing: true on load!
        std::fs::remove_file(&fake_mp3).unwrap();
        let loaded = store.get_project(&pid, 12345).unwrap();
        assert_eq!(loaded.project.media.as_ref().unwrap().missing, Some(true));
    }

    #[test]
    fn synthetic_legacy_project_import_preserves_source_readonly() {
        let legacy_root = tempdir().unwrap();
        let legacy_proj = legacy_root.path().join("Artist---Track");
        std::fs::create_dir_all(legacy_proj.join("work/separated/htdemucs")).unwrap();

        std::fs::write(
            legacy_proj.join("project.json"),
            r#"{
              "id": "Artist---Track",
              "name": "Artist - Track",
              "created": 1700000000000,
              "modified": 1700000005000,
              "video": "video.mp4",
              "duration_ms": 15000,
              "width": 1280,
              "height": 720,
              "fps": 30.0,
              "synced": true,
              "meta": { "title": "Track", "artist": "Artist", "album": "LP", "language": "en" },
              "sequence": { "preset": "16:9", "width": 1920, "height": 1080, "fit": "cover" }
            }"#,
        )
        .unwrap();
        std::fs::write(legacy_proj.join("video.mp4"), b"dummy video bytes").unwrap();
        std::fs::write(
            legacy_proj.join("work/separated/htdemucs/vocals.wav"),
            b"dummy vocals wav",
        )
        .unwrap();
        std::fs::write(
            legacy_proj.join(LYRICS_FILENAME),
            "version: '1.0'\nmetadata:\n  title: Track\n  artist: Artist\n  album: LP\n  duration_ms: 15000\n  instrumental: false\n  language: en\nlines:\n- text: Hello legacy\n  start_ms: 1000\n  end_ms: 3000\n",
        )
        .unwrap();
        std::fs::write(
            legacy_proj.join(SAVE_HISTORY_FILENAME),
            "{\"time\": 1700000005000, \"reason\": \"manual\", \"lines\": 1, \"words\": 0}\n",
        )
        .unwrap();

        // Scan
        let scanned = WorkspaceStore::scan_legacy_projects(Some(legacy_root.path())).unwrap();
        assert_eq!(scanned.len(), 1);
        assert!(scanned[0].has_video);
        assert!(scanned[0].has_lyrics);
        assert!(scanned[0].has_vocals);

        // Import into fresh workspace (linked mode)
        let ws_dir = tempdir().unwrap();
        let store = WorkspaceStore::new(ws_dir.path()).unwrap();
        let bundle = store
            .import_legacy_project(&legacy_proj, MediaMode::Linked, 9999)
            .unwrap();

        assert_eq!(bundle.project.meta.title, "Track");
        assert_eq!(bundle.project.meta.artist, "Artist");
        assert!(bundle.project.synced);
        assert!(bundle.has_vocals);
        assert_eq!(bundle.project.sequence.preset, "16:9");
        assert_eq!(bundle.project.sequence.fit, SequenceFit::Cover);
        assert_eq!(bundle.doc.as_ref().unwrap().lines.len(), 1);
        assert_eq!(bundle.doc.as_ref().unwrap().lines[0].text, "Hello legacy");
        assert_eq!(bundle.project.media.as_ref().unwrap().duration_ms, 15000);
        assert_eq!(bundle.project.media.as_ref().unwrap().width, Some(1280));
        assert_eq!(bundle.project.media.as_ref().unwrap().mode, MediaMode::Linked);

        // Migrated save history should now have a restorable snapshot hash
        let hist = store.get_save_history(&bundle.project.id).unwrap();
        assert_eq!(hist.len(), 1);
        assert!(hist[0].hash.is_some());
    }

    #[test]
    fn copied_media_mode_and_autosave_serde() {
        let ws_dir = tempdir().unwrap();
        let src_dir = tempdir().unwrap();
        let src_audio = src_dir.path().join("demo.flac");
        std::fs::write(&src_audio, b"fake flac payload").unwrap();

        let store = WorkspaceStore::new(ws_dir.path()).unwrap();
        let bundle = store
            .create_project(
                CreateProjectParams {
                    name: "Copied Demo".to_string(),
                    meta: PartialSongMeta::default(),
                    media_path: Some(src_audio.to_string_lossy().to_string()),
                    media_mode: Some(MediaMode::Copied),
                },
                0,
            )
            .unwrap();

        let pid = bundle.project.id.clone();
        let media = bundle.project.media.as_ref().unwrap();
        assert_eq!(media.mode, MediaMode::Copied);
        assert_eq!(media.path, "media.flac");
        assert_eq!(media.kind, MediaKind::Audio);

        // Even after deleting original external file, copied media stays present!
        std::fs::remove_file(&src_audio).unwrap();
        let reloaded = store.get_project(&pid, 0).unwrap();
        assert_eq!(reloaded.project.media.as_ref().unwrap().missing, Some(false));

        // Verify AutosaveMode JSON round-trip matches TypeScript `'off' | 'change' | number`
        assert_eq!(serde_json::to_string(&AutosaveMode::Minutes(5)).unwrap(), "5");
        assert_eq!(
            serde_json::to_string(&AutosaveMode::Mode("off".to_string())).unwrap(),
            "\"off\""
        );
        assert_eq!(
            serde_json::from_str::<AutosaveMode>("10").unwrap(),
            AutosaveMode::Minutes(10)
        );
        assert_eq!(
            serde_json::from_str::<AutosaveMode>("\"change\"").unwrap(),
            AutosaveMode::Mode("change".to_string())
        );
    }

    #[test]
    fn attach_media_clears_stale_work_cache_when_replacing_media() {
        let ws_dir = tempdir().unwrap();
        let media_dir = tempdir().unwrap();
        let first_track = media_dir.path().join("first.mp3");
        let second_track = media_dir.path().join("second.mp3");
        std::fs::write(&first_track, b"first audio bytes").unwrap();
        std::fs::write(&second_track, b"second audio bytes").unwrap();

        let store = WorkspaceStore::new(ws_dir.path()).unwrap();
        let bundle = store
            .create_project(
                CreateProjectParams {
                    name: "Cache Test".to_string(),
                    meta: PartialSongMeta::default(),
                    media_path: Some(first_track.to_string_lossy().to_string()),
                    media_mode: Some(MediaMode::Linked),
                },
                0,
            )
            .unwrap();
        let pid = bundle.project.id;
        let work_dir = store.project_dir(&pid).unwrap().join("work");

        // Populate stale work cache artifacts from the first track
        std::fs::create_dir_all(work_dir.join("separated").join("htdemucs")).unwrap();
        std::fs::write(work_dir.join("source.wav"), b"old wav").unwrap();
        std::fs::write(work_dir.join("audio.peaks.bin"), b"old audio peaks").unwrap();
        std::fs::write(work_dir.join("audio.peaks.bin.meta.json"), b"{}").unwrap();
        std::fs::write(work_dir.join("vocals.peaks.bin"), b"old vocals peaks").unwrap();
        std::fs::write(work_dir.join("vocals.peaks.bin.meta.json"), b"{}").unwrap();
        std::fs::write(
            work_dir.join("separated").join("htdemucs").join("vocals.wav"),
            b"old separated vocals",
        )
        .unwrap();

        // Replace media on project that already had media
        let updated = store
            .attach_media(&pid, &second_track, MediaMode::Linked)
            .unwrap();
        assert!(updated.media.unwrap().path.ends_with("second.mp3"));

        assert!(!work_dir.join("source.wav").exists());
        assert!(!work_dir.join("audio.peaks.bin").exists());
        assert!(!work_dir.join("audio.peaks.bin.meta.json").exists());
        assert!(!work_dir.join("vocals.peaks.bin").exists());
        assert!(!work_dir.join("vocals.peaks.bin.meta.json").exists());
        assert!(!work_dir.join("separated").exists());
    }
}
