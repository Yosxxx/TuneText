use crate::core::logger;
use crate::core::lyricsfile::{self, LyricsDoc, SongMeta};
use crate::core::safe_file;
use crate::core::tags::{self, MediaKind};
use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const LYRICS_FILENAME: &str = "lyrics.lyricsfile.yaml";
pub const SAVE_HISTORY_FILENAME: &str = "save-history.jsonl";
const SAVE_HISTORY_KEEP: usize = 1000;
const PROJECT_FILENAME: &str = "project.json";
const PROJECT_BACKUP_FILENAME: &str = "project.json.bak";
/// Autosaves run every few seconds. Older ones are kept this far apart, plus always the newest.
const AUTOSAVE_KEEP_EVERY_MS: u64 = 5 * 60 * 1000;
/// Folders on their way out. They are never listed as projects.
const DELETED_PREFIX: &str = ".deleted-";

/// Held for every read-change-write of project files, so two tasks can never undo each other.
static PROJECT_WRITES: Mutex<()> = Mutex::new(());
/// Folders deleted since the app started. A new project never gets one of these, because an old
/// task or window could still know the name.
static DELETED_DIRS: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

fn lock_writes() -> MutexGuard<'static, ()> {
    PROJECT_WRITES.lock().unwrap_or_else(|e| e.into_inner())
}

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
    /// The song is in the project folder, so deleting the project deletes it too.
    #[serde(default)]
    pub media_copied: bool,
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
    /// What had to be repaired while opening: "details", "lyrics" (an earlier version was opened)
    /// or "lyrics-lost" (there was no earlier version).
    #[serde(default)]
    pub recovered: Vec<String>,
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
pub struct AppSettings {
    pub workspace_dir: String,
    #[serde(default)]
    pub default_media_mode: MediaMode,
    #[serde(default)]
    pub latency_ms: i32,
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
            latency_ms: 0,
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
    safe_file::write(&path, json.as_bytes())
        .map_err(|e| format!("Failed to write settings.json: {e}"))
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
    pub synced: Option<bool>,
    #[serde(default)]
    pub reason: Option<String>,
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

/// Saved lyrics, or `None` when the file is empty or unreadable.
fn parse_saved_lyrics(bytes: &[u8]) -> Option<LyricsDoc> {
    let text = std::str::from_utf8(bytes).ok()?;
    if text.trim_matches(|c: char| c == '\0' || c.is_whitespace()).is_empty() {
        return None;
    }
    lyricsfile::parse_yaml(text).ok()
}

fn read_history_entries(project_dir: &Path) -> Vec<SaveHistoryEntry> {
    std::fs::read_to_string(project_dir.join(SAVE_HISTORY_FILENAME))
        .unwrap_or_default()
        .lines()
        .filter_map(|line| serde_json::from_str(line).ok())
        .collect()
}

/// The newest earlier version of the lyrics that is complete.
fn newest_good_lyrics(project_dir: &Path) -> Option<LyricsDoc> {
    let history = project_dir.join("history");
    let mut candidates: Vec<PathBuf> = read_history_entries(project_dir)
        .into_iter()
        .rev()
        .filter_map(|entry| entry.hash)
        .filter(|hash| validate_safe_segment(hash).is_ok())
        .map(|hash| history.join(format!("{hash}.yaml")))
        .collect();

    // The list itself can be damaged too, so look at every version, newest first.
    let mut on_disk: Vec<(SystemTime, PathBuf)> = std::fs::read_dir(&history)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    on_disk.sort_by(|a, b| b.0.cmp(&a.0));
    candidates.extend(on_disk.into_iter().map(|(_, path)| path));

    let from_history = candidates.into_iter().find_map(|path| {
        let bytes = std::fs::read(&path).ok()?;
        // Versions are named after their content, so a cut-off one gives itself away.
        let intact = path.file_stem()?.to_str()? == sha256_prefix16(&bytes);
        intact.then(|| parse_saved_lyrics(&bytes)).flatten()
    });
    from_history.or_else(|| {
        ["prealign.bak", "prerange.bak", "bak"].iter().find_map(|suffix| {
            let bytes = std::fs::read(project_dir.join(format!("{LYRICS_FILENAME}.{suffix}"))).ok()?;
            parse_saved_lyrics(&bytes)
        })
    })
}

/// Put a project back together from what is left in its folder.
fn rebuild_project(dir: &Path, pid: &str) -> Project {
    let doc = std::fs::read(dir.join(LYRICS_FILENAME))
        .ok()
        .and_then(|bytes| parse_saved_lyrics(&bytes))
        .or_else(|| newest_good_lyrics(dir));
    let meta = doc
        .as_ref()
        .map(|d| SongMeta {
            title: d.metadata.title.clone(),
            artist: d.metadata.artist.clone(),
            album: d.metadata.album.clone(),
            language: d.metadata.language.clone(),
        })
        .unwrap_or_else(|| PartialSongMeta::default().into_song_meta());
    let synced = doc.is_some_and(|d| d.is_timed());

    // A song inside the project folder is found again. A song elsewhere has to be chosen again.
    let media = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .find(|p| p.is_file() && p.file_stem().is_some_and(|stem| stem == "media"))
        .and_then(|path| {
            let found = tags::extract_tags(&path).ok()?;
            let (file_size, mtime) = file_size_and_mtime(&path).ok()?;
            Some(MediaInfo {
                kind: found.kind,
                mode: MediaMode::Copied,
                path: path.file_name()?.to_string_lossy().to_string(),
                file_size,
                file_mtime_ms: Some(mtime),
                duration_ms: found.duration_ms,
                width: found.width,
                height: found.height,
                fps: found.fps,
                cover_art: dir
                    .join("work")
                    .join("cover.jpg")
                    .is_file()
                    .then(|| "work/cover.jpg".to_string()),
                custom_bg: None,
                missing: Some(false),
            })
        });

    let modified = file_size_and_mtime(&dir.join(PROJECT_FILENAME))
        .map(|(_, mtime)| mtime)
        .unwrap_or_else(|_| now_ms());
    Project {
        id: pid.to_string(),
        name: if meta.title.trim().is_empty() {
            pid.to_string()
        } else {
            meta.title.clone()
        },
        created: modified,
        modified,
        synced,
        media,
        meta,
    }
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
        if !dir.join(PROJECT_FILENAME).is_file() {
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
        self.load_project(pid).map(|(proj, _)| proj)
    }

    /// Read a project. When its file is damaged, use the backup or rebuild it from the folder;
    /// the second value is then true. Nothing is written here.
    fn load_project(&self, pid: &str) -> Result<(Project, bool), String> {
        let dir = self.project_dir(pid)?;
        let raw = std::fs::read(dir.join(PROJECT_FILENAME))
            .map_err(|e| format!("Failed to read project.json for {pid}: {e}"))?;
        let (mut proj, repaired) = match serde_json::from_slice::<Project>(&raw) {
            Ok(proj) => (proj, false),
            Err(_) => {
                let backup = std::fs::read(dir.join(PROJECT_BACKUP_FILENAME))
                    .ok()
                    .and_then(|raw| serde_json::from_slice::<Project>(&raw).ok());
                (backup.unwrap_or_else(|| rebuild_project(&dir, pid)), true)
            }
        };

        if let Some(ref mut media) = proj.media {
            let resolved = match media.mode {
                MediaMode::Copied => dir.join(&media.path),
                MediaMode::Linked => PathBuf::from(&media.path),
            };
            media.missing = Some(!resolved.is_file());
        }

        Ok((proj, repaired))
    }

    /// Change a project with the newest file as the starting point, so changes made by other
    /// tasks in the meantime are kept.
    pub fn update_project(
        &self,
        pid: &str,
        change: impl FnOnce(&mut Project),
    ) -> Result<Project, String> {
        let _guard = lock_writes();
        let mut proj = self.read_project(pid)?;
        change(&mut proj);
        self.write_project(pid, &mut proj, true)?;
        Ok(proj)
    }

    /// The caller must hold `lock_writes()`.
    fn write_project(&self, pid: &str, proj: &mut Project, touch: bool) -> Result<(), String> {
        let dir = self.project_dir(pid)?;
        if touch {
            proj.modified = now_ms();
        }
        let json = serde_json::to_string_pretty(proj)
            .map_err(|e| format!("Failed to serialize project.json: {e}"))?;
        safe_file::write(&dir.join(PROJECT_FILENAME), json.as_bytes())
            .map_err(|e| format!("Failed to write project.json: {e}"))?;
        let _ = safe_file::write(&dir.join(PROJECT_BACKUP_FILENAME), json.as_bytes());
        Ok(())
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

    /// Read the lyrics to open them. A damaged file is kept as `.damaged` and replaced by the
    /// newest good version. The caller must hold `lock_writes()`.
    fn read_or_repair_doc(
        &self,
        pid: &str,
        recovered: &mut Vec<String>,
    ) -> Result<Option<LyricsDoc>, String> {
        let dir = self.project_dir(pid)?;
        let path = dir.join(LYRICS_FILENAME);
        if !path.is_file() {
            return Ok(None);
        }
        let raw = std::fs::read(&path).map_err(|e| format!("Failed to read {LYRICS_FILENAME}: {e}"))?;
        if let Some(doc) = parse_saved_lyrics(&raw) {
            return Ok(Some(doc));
        }

        let _ = std::fs::copy(&path, dir.join(format!("{LYRICS_FILENAME}.damaged")));
        let good = newest_good_lyrics(&dir);
        logger::log_event(
            "WARN",
            "project",
            &format!("damaged lyrics project={pid} recovered={}", good.is_some()),
        );
        let Some(doc) = good else {
            recovered.push("lyrics-lost".to_string());
            return Ok(None);
        };
        safe_file::write(&path, lyricsfile::dump_yaml(&doc)?.as_bytes())
            .map_err(|e| format!("Failed to write {LYRICS_FILENAME}: {e}"))?;
        recovered.push("lyrics".to_string());
        Ok(Some(doc))
    }

    /// Save `doc` to `lyrics.lyricsfile.yaml`, creating a first-save `.bak` and writing
    /// a content-addressed snapshot to `history/<sha256_prefix16>.yaml`, then appending
    /// an entry to `save-history.jsonl`. The caller must hold `lock_writes()`.
    fn save_doc_with_history(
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

        let yaml_str = lyricsfile::dump_yaml(doc)?;
        safe_file::write(&lyrics_path, yaml_str.as_bytes())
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
            safe_file::write(&snap_path, yaml_bytes)
                .map_err(|e| format!("Failed to write snapshot {hash}.yaml: {e}"))?;
        }
        Ok(hash)
    }

    fn append_save_history(&self, project_dir: &Path, entry: &SaveHistoryEntry) -> Result<(), String> {
        let hist_path = project_dir.join(SAVE_HISTORY_FILENAME);
        if entry.reason == "autosave" {
            self.drop_recent_autosave(project_dir, entry)?;
        }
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
                        let _ = safe_file::write(
                            &hist_path,
                            format!("{}\n", kept.join("\n")).as_bytes(),
                        );
                    }
                }
            }
        }
        Ok(())
    }

    /// Make room for the autosave `next`: when the last version is also an autosave and came soon
    /// after the one before it, `next` takes its place. Versions the user made are never dropped.
    fn drop_recent_autosave(&self, project_dir: &Path, next: &SaveHistoryEntry) -> Result<(), String> {
        let mut entries = read_history_entries(project_dir);
        let [.., before, last] = entries.as_slice() else {
            return Ok(());
        };
        if last.reason != "autosave" || last.time.saturating_sub(before.time) >= AUTOSAVE_KEEP_EVERY_MS {
            return Ok(());
        }
        let dropped = entries.pop().and_then(|e| e.hash);

        let mut out = String::new();
        for entry in &entries {
            out.push_str(
                &serde_json::to_string(entry)
                    .map_err(|e| format!("Failed to serialize save history entry: {e}"))?,
            );
            out.push('\n');
        }
        safe_file::write(&project_dir.join(SAVE_HISTORY_FILENAME), out.as_bytes())
            .map_err(|e| format!("Failed to write {SAVE_HISTORY_FILENAME}: {e}"))?;

        if let Some(hash) = dropped {
            let still_used =
                next.hash.as_ref() == Some(&hash) || entries.iter().any(|e| e.hash.as_ref() == Some(&hash));
            if !still_used && validate_safe_segment(&hash).is_ok() {
                let _ = std::fs::remove_file(project_dir.join("history").join(format!("{hash}.yaml")));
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
            if !path.is_dir() || !path.join(PROJECT_FILENAME).is_file() {
                continue;
            }
            let Some(pid) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if pid.starts_with(DELETED_PREFIX) {
                continue;
            }
            let proj = match self.read_project(pid) {
                Ok(proj) => proj,
                Err(e) => {
                    logger::log_event("ERROR", "project", &format!("cannot list project={pid}: {e}"));
                    continue;
                }
            };
            let has_lyrics = path.join(LYRICS_FILENAME).is_file();
            let has_media = proj.media.is_some();
            let media_kind = proj.media.as_ref().map(|m| m.kind);
            let media_copied = proj.media.as_ref().is_some_and(|m| m.mode == MediaMode::Copied);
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
                media_copied,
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
        let _guard = lock_writes();
        let mut recovered = Vec::new();
        let (mut project, repaired) = self.load_project(pid)?;
        if repaired {
            let dir = self.project_dir(pid)?;
            logger::log_event("WARN", "project", &format!("damaged project.json project={pid}"));
            let _ = std::fs::copy(
                dir.join(PROJECT_FILENAME),
                dir.join(format!("{PROJECT_FILENAME}.damaged")),
            );
            self.write_project(pid, &mut project, false)?;
            recovered.push("details".to_string());
        }
        let doc = self.read_or_repair_doc(pid, &mut recovered)?;
        let has_vocals = self.vocals_path(pid)?.is_file();
        Ok(ProjectBundle {
            project,
            doc,
            has_vocals,
            media_server_port,
            recovered,
        })
    }

    fn allocate_project_id(&self, name: &str) -> String {
        let base = slugify(name);
        let mut candidate = base.clone();
        let mut n = 2usize;
        let deleted = DELETED_DIRS.lock().unwrap_or_else(|e| e.into_inner());
        while self.root.join(&candidate).exists() || deleted.contains(&self.root.join(&candidate)) {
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
            UNTITLED.to_string()
        } else {
            params.name.trim().to_string()
        };

        let pid = self.allocate_project_id(&name);
        let dir = self.root.join(&pid);
        std::fs::create_dir_all(dir.join("work"))
            .map_err(|e| format!("Failed to create work dir: {e}"))?;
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
        };

        let json = serde_json::to_string_pretty(&proj)
            .map_err(|e| format!("Failed to serialize project.json: {e}"))?;
        safe_file::write(&dir.join(PROJECT_FILENAME), json.as_bytes())
            .map_err(|e| format!("Failed to write project.json: {e}"))?;
        let _ = safe_file::write(&dir.join(PROJECT_BACKUP_FILENAME), json.as_bytes());

        if let Some(media_path) = params
            .media_path
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
        {
            let mode = params.media_mode.unwrap_or(MediaMode::Linked);
            if let Err(e) = self.attach_media(&pid, Path::new(&media_path), mode) {
                // The user is told that nothing was created, so nothing may stay behind.
                let _ = std::fs::remove_dir_all(&dir);
                return Err(e);
            }
        }

        self.get_project(&pid, media_server_port)
    }

    pub fn save_project(&self, params: SaveProjectParams) -> Result<Project, String> {
        let _guard = lock_writes();
        let mut proj = self.read_project(&params.project_id)?;

        if let Some(meta) = params.meta {
            proj.meta = meta;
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
        // The title is what the app shows, so both change together.
        self.update_project(pid, |proj| {
            proj.name = trimmed.to_string();
            proj.meta.title = trimmed.to_string();
        })
    }

    /// Delete a project. The folder is renamed first, which works for all of it or for none, so
    /// a file that is still in use can never leave half a project behind.
    pub fn delete_project(&self, pid: &str) -> Result<(), String> {
        let dir = self.project_dir(pid)?;
        let trash = self.root.join(format!("{DELETED_PREFIX}{pid}-{}", now_ms()));
        let mut attempts = 0;
        loop {
            let renamed = {
                let _guard = lock_writes();
                std::fs::rename(&dir, &trash)
            };
            match renamed {
                Ok(()) => break,
                // Stopping AI takes a moment to let go of the song.
                Err(_) if attempts < 25 => {
                    attempts += 1;
                    std::thread::sleep(Duration::from_millis(200));
                }
                Err(e) => {
                    logger::log_event("ERROR", "project", &format!("delete failed project={pid}: {e}"));
                    return Err("its files are still in use. Wait a moment and try again.".to_string());
                }
            }
        }
        DELETED_DIRS
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push(dir);

        // Also clears what an earlier delete could not remove.
        for entry in std::fs::read_dir(&self.root).into_iter().flatten().flatten() {
            if entry.file_name().to_string_lossy().starts_with(DELETED_PREFIX) {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
        Ok(())
    }

    pub fn get_save_history(&self, pid: &str) -> Result<Vec<SaveHistoryEntry>, String> {
        let mut entries = read_history_entries(&self.project_dir(pid)?);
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

        {
            let _guard = lock_writes();
            self.save_doc_with_history(pid, &doc, "restore")?;
            let mut proj = self.read_project(pid)?;
            self.write_project(pid, &mut proj, true)?;
        }

        self.get_project(pid, media_server_port)
    }

    pub fn attach_media(&self, pid: &str, source_path: &Path, mode: MediaMode) -> Result<Project, String> {
        if !source_path.is_file() {
            return Err(format!("There is no file at {}", source_path.display()));
        }

        let dir = self.project_dir(pid)?;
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

        let cover_dest = dir.join("work").join("cover.jpg");
        let cover_art = match tags::extract_cover_art(&resolved_path, &cover_dest) {
            Ok(true) => Some("work/cover.jpg".to_string()),
            _ => None,
        };

        // Copying a song can take seconds. Only now read the project, so nothing that was saved in
        // the meantime is put back.
        let _guard = lock_writes();
        let mut proj = self.read_project(pid)?;
        if proj.media.is_some() {
            let work_dir = dir.join("work");
            let _ = std::fs::remove_file(work_dir.join("source.wav"));
            let _ = std::fs::remove_file(work_dir.join("audio.peaks.bin"));
            let _ = std::fs::remove_file(work_dir.join("audio.peaks.bin.meta.json"));
            let _ = std::fs::remove_file(work_dir.join("vocals.peaks.bin"));
            let _ = std::fs::remove_file(work_dir.join("vocals.peaks.bin.meta.json"));
            let _ = std::fs::remove_dir_all(work_dir.join("separated"));
        }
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
        if is_blank_title(&proj.meta.title) {
            let file_name = source_path.file_stem().map(|s| s.to_string_lossy().to_string());
            // A downloaded song gets its title from the site, its file name says nothing.
            let from_name = (mode == MediaMode::Linked).then_some(file_name).flatten();
            if let Some(t) = extracted.title.or(from_name) {
                if is_blank_title(&proj.name) {
                    proj.name = t.clone();
                }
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
}

const UNTITLED: &str = "Untitled Project";

/// The user never gave it a title.
pub fn is_blank_title(title: &str) -> bool {
    let title = title.trim();
    title.is_empty() || title.eq_ignore_ascii_case(UNTITLED)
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
    use crate::core::tags::write_test_wav;
    use tempfile::tempdir;

    #[test]
    fn workspace_create_link_missing_and_deduplicated_snapshot_restore() {
        let ws_dir = tempdir().unwrap();
        let media_dir = tempdir().unwrap();
        let song_file = media_dir.path().join("track.wav");
        write_test_wav(&song_file, 1);

        let store = WorkspaceStore::new(ws_dir.path()).unwrap();

        // Create project linking song_file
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
                    media_path: Some(song_file.to_string_lossy().to_string()),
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
                shares_line: None,
                untimed: None,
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
        std::fs::remove_file(&song_file).unwrap();
        let loaded = store.get_project(&pid, 12345).unwrap();
        assert_eq!(loaded.project.media.as_ref().unwrap().missing, Some(true));
    }

    #[test]
    fn older_projects_and_settings_with_removed_fields_still_load() {
        let project: Project = serde_json::from_str(
            r##"{"id":"a","name":"Old","created":1,"modified":2,
                "sequence":{"preset":"16:9","width":1920,"height":1080,"fit":"cover"},
                "karaoke_style":{"sweep":"kf","font_family":"Inter","active_color":"#FACC15"}}"##,
        )
        .unwrap();
        assert_eq!(project.name, "Old");

        let settings: AppSettings = serde_json::from_str(
            r#"{"workspace_dir":"W","python_env_mode":"linked","linked_python_path":"P",
                "prefer_nvenc":true,"autosave_mode":5,"vram_idle_unload_sec":0,"latency_ms":40}"#,
        )
        .unwrap();
        assert_eq!(settings.latency_ms, 40);
        assert!(!serde_json::to_string(&settings).unwrap().contains("linked_python_path"));
    }

    #[test]
    fn copied_media_stays_when_the_original_is_deleted() {
        let ws_dir = tempdir().unwrap();
        let src_dir = tempdir().unwrap();
        let src_audio = src_dir.path().join("demo.wav");
        write_test_wav(&src_audio, 1);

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
        assert_eq!(media.path, "media.wav");
        assert_eq!(media.kind, MediaKind::Audio);

        // Even after deleting original external file, copied media stays present!
        std::fs::remove_file(&src_audio).unwrap();
        let reloaded = store.get_project(&pid, 0).unwrap();
        assert_eq!(reloaded.project.media.as_ref().unwrap().missing, Some(false));
    }

    #[test]
    fn attach_media_clears_stale_work_cache_when_replacing_media() {
        let ws_dir = tempdir().unwrap();
        let media_dir = tempdir().unwrap();
        let first_track = media_dir.path().join("first.wav");
        let second_track = media_dir.path().join("second.wav");
        write_test_wav(&first_track, 1);
        write_test_wav(&second_track, 2);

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
        assert!(updated.media.unwrap().path.ends_with("second.wav"));

        assert!(!work_dir.join("source.wav").exists());
        assert!(!work_dir.join("audio.peaks.bin").exists());
        assert!(!work_dir.join("audio.peaks.bin.meta.json").exists());
        assert!(!work_dir.join("vocals.peaks.bin").exists());
        assert!(!work_dir.join("vocals.peaks.bin.meta.json").exists());
        assert!(!work_dir.join("separated").exists());
    }

    fn doc_with(texts: &[&str]) -> LyricsDoc {
        LyricsDoc {
            metadata: LyricsMetadata {
                title: "Harbor".to_string(),
                artist: "Tester".to_string(),
                language: "id".to_string(),
                ..Default::default()
            },
            lines: texts
                .iter()
                .enumerate()
                .map(|(i, text)| Line {
                    text: text.to_string(),
                    start_ms: i as u64 * 1000,
                    end_ms: i as u64 * 1000 + 900,
                    role: None,
                    shares_line: None,
                    untimed: None,
                    words: None,
                })
                .collect(),
            ..Default::default()
        }
    }

    fn new_project(store: &WorkspaceStore, name: &str) -> String {
        let params = CreateProjectParams {
            name: name.to_string(),
            meta: PartialSongMeta::default(),
            media_path: None,
            media_mode: None,
        };
        store.create_project(params, 0).unwrap().project.id
    }

    fn save(store: &WorkspaceStore, pid: &str, texts: &[&str], reason: &str) {
        store
            .save_project(SaveProjectParams {
                project_id: pid.to_string(),
                doc: Some(doc_with(texts)),
                meta: None,
                synced: None,
                reason: Some(reason.to_string()),
            })
            .unwrap();
    }

    #[test]
    fn damaged_lyrics_open_as_the_newest_good_version() {
        let ws = tempdir().unwrap();
        let store = WorkspaceStore::new(ws.path()).unwrap();
        let pid = new_project(&store, "Harbor");
        let dir = ws.path().join(&pid);
        save(&store, &pid, &["one"], "manual");
        save(&store, &pid, &["one", "two"], "manual");
        assert!(store.get_project(&pid, 0).unwrap().recovered.is_empty());

        // The newest version is cut short as well, so only the first one is still complete.
        let newest = store.get_save_history(&pid).unwrap()[0].hash.clone().unwrap();
        std::fs::write(dir.join("history").join(format!("{newest}.yaml")), "version: '1.0'\n").unwrap();
        std::fs::write(dir.join(LYRICS_FILENAME), "lines:\n- text: 'one").unwrap();

        let bundle = store.get_project(&pid, 0).unwrap();
        assert_eq!(bundle.recovered, ["lyrics"]);
        assert_eq!(bundle.doc.unwrap().lines.len(), 1);
        assert!(dir.join(format!("{LYRICS_FILENAME}.damaged")).is_file());
        assert!(store.get_project(&pid, 0).unwrap().recovered.is_empty(), "repaired on disk");

        // Without any version left the project still opens, so the user can add the lyrics again.
        std::fs::remove_dir_all(dir.join("history")).unwrap();
        std::fs::remove_file(dir.join(format!("{LYRICS_FILENAME}.bak"))).unwrap();
        std::fs::write(dir.join(LYRICS_FILENAME), "").unwrap();
        let bundle = store.get_project(&pid, 0).unwrap();
        assert_eq!(bundle.recovered, ["lyrics-lost"]);
        assert!(bundle.doc.is_none());
    }

    #[test]
    fn a_damaged_project_file_never_hides_the_project() {
        let ws = tempdir().unwrap();
        let store = WorkspaceStore::new(ws.path()).unwrap();
        let pid = new_project(&store, "My Harbor");
        let dir = ws.path().join(&pid);
        save(&store, &pid, &["one"], "manual");

        std::fs::write(dir.join(PROJECT_FILENAME), "").unwrap();
        assert_eq!(store.list_projects(0).unwrap()[0].name, "My Harbor");
        let bundle = store.get_project(&pid, 0).unwrap();
        assert_eq!(bundle.recovered, ["details"]);
        assert_eq!(bundle.project.name, "My Harbor");
        assert!(store.get_project(&pid, 0).unwrap().recovered.is_empty(), "repaired on disk");

        // Projects from before this version have no backup: rebuilt from the lyrics.
        std::fs::write(dir.join(PROJECT_FILENAME), "{\"id\":").unwrap();
        std::fs::remove_file(dir.join(PROJECT_BACKUP_FILENAME)).unwrap();
        let project = store.get_project(&pid, 0).unwrap().project;
        assert_eq!((project.id.as_str(), project.name.as_str()), (pid.as_str(), "Harbor"));
        assert_eq!(project.meta.artist, "Tester");
        assert_eq!(project.meta.language, "id");
        assert!(!project.synced);
    }

    #[test]
    fn a_project_with_an_unusable_song_is_not_created() {
        let ws = tempdir().unwrap();
        let songs = tempdir().unwrap();
        let broken = songs.path().join("broken.mp3");
        std::fs::write(&broken, b"not a song").unwrap();
        let store = WorkspaceStore::new(ws.path()).unwrap();
        for path in [broken, songs.path().join("gone.mp3")] {
            let params = CreateProjectParams {
                name: "Harbor".to_string(),
                meta: PartialSongMeta::default(),
                media_path: Some(path.to_string_lossy().to_string()),
                media_mode: None,
            };
            assert!(store.create_project(params, 0).is_err());
            assert_eq!(std::fs::read_dir(ws.path()).unwrap().count(), 0);
        }
    }

    #[test]
    fn an_untitled_project_takes_the_name_of_its_song() {
        let ws = tempdir().unwrap();
        let songs = tempdir().unwrap();
        let song = songs.path().join("Midnight Harbor.wav");
        write_test_wav(&song, 1);
        let store = WorkspaceStore::new(ws.path()).unwrap();
        let pid = new_project(&store, "");
        let project = store.relink_media(&pid, &song).unwrap();
        assert_eq!((project.name.as_str(), project.meta.title.as_str()), ("Midnight Harbor", "Midnight Harbor"));

        // A title the user chose stays, and renaming changes what the app shows.
        let renamed = store.rename_project(&pid, " My song ").unwrap();
        assert_eq!((renamed.name.as_str(), renamed.meta.title.as_str()), ("My song", "My song"));
        assert_eq!(store.relink_media(&pid, &song).unwrap().meta.title, "My song");
        assert!(!store.list_projects(0).unwrap()[0].media_copied);
    }

    #[test]
    fn deleting_removes_the_whole_project_and_never_reuses_its_name() {
        let ws = tempdir().unwrap();
        let store = WorkspaceStore::new(ws.path()).unwrap();
        let first = new_project(&store, "Song A");
        // Left behind by an earlier delete.
        std::fs::create_dir(ws.path().join(".deleted-old-1")).unwrap();
        std::fs::write(ws.path().join(".deleted-old-1").join(PROJECT_FILENAME), "{}").unwrap();
        assert_eq!(store.list_projects(0).unwrap().len(), 1);

        store.delete_project(&first).unwrap();
        assert_eq!(std::fs::read_dir(ws.path()).unwrap().count(), 0);
        assert_ne!(new_project(&store, "Song A"), first);
    }

    #[test]
    fn autosaves_do_not_push_other_versions_out_of_the_history() {
        let ws = tempdir().unwrap();
        let store = WorkspaceStore::new(ws.path()).unwrap();
        let pid = new_project(&store, "Harbor");
        let dir = ws.path().join(&pid);
        save(&store, &pid, &["one"], "manual");
        save(&store, &pid, &["one", "two"], "autosave");
        save(&store, &pid, &["one", "two", "three"], "autosave");
        save(&store, &pid, &["1", "2", "3", "4"], "autosave");

        let lines = || -> Vec<(String, usize)> {
            let entries = store.get_save_history(&pid).unwrap();
            entries.into_iter().map(|e| (e.reason, e.lines)).collect()
        };
        assert_eq!(lines(), [("autosave".to_string(), 4), ("manual".to_string(), 1)]);
        assert_eq!(std::fs::read_dir(dir.join("history")).unwrap().count(), 2);

        // The last autosave is far enough from the version before it, so it stays.
        let mut entries = read_history_entries(&dir);
        entries[0].time -= AUTOSAVE_KEEP_EVERY_MS;
        let raw: Vec<String> = entries.iter().map(|e| serde_json::to_string(e).unwrap()).collect();
        std::fs::write(dir.join(SAVE_HISTORY_FILENAME), raw.join("\n") + "\n").unwrap();
        save(&store, &pid, &["five"], "autosave");
        assert_eq!(lines().len(), 3);
    }

    #[test]
    fn details_saved_while_a_song_is_added_are_kept() {
        let ws = tempdir().unwrap();
        let songs = tempdir().unwrap();
        let song = songs.path().join("song.wav");
        write_test_wav(&song, 1200);
        let store = WorkspaceStore::new(ws.path()).unwrap();
        let pid = new_project(&store, "Harbor");

        std::thread::scope(|scope| {
            let adding = scope.spawn(|| store.attach_media(&pid, &song, MediaMode::Copied).unwrap());
            let mut i = 0;
            while !adding.is_finished() {
                i += 1;
                store.update_project(&pid, |p| p.meta.album = format!("Album {i}")).unwrap();
            }
            let project = store.read_project(&pid).unwrap();
            assert!(project.media.is_some(), "the song must not be lost either");
            assert_eq!(project.meta.album, format!("Album {i}"));
        });
    }
}
