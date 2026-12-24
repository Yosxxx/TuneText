use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024; // 5 MiB

static LOG_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn log_mutex() -> &'static Mutex<()> {
    LOG_LOCK.get_or_init(|| Mutex::new(()))
}

fn epoch_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn resolve_log_dir() -> PathBuf {
    if let Some(local) = std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()) {
        return PathBuf::from(local).join("TuneText").join("logs");
    }
    if let Some(local) = dirs::data_local_dir() {
        return local.join("TuneText").join("logs");
    }
    std::env::temp_dir().join("TuneText").join("logs")
}

pub fn format_log_line(ts_ms: u128, level: &str, category: &str, message: &str) -> String {
    let lvl = {
        let trimmed = level.trim();
        if trimmed.is_empty() {
            "INFO".to_string()
        } else {
            trimmed.to_ascii_uppercase()
        }
    };
    let cat = {
        let trimmed = category.trim();
        if trimmed.is_empty() {
            "app"
        } else {
            trimmed
        }
    };
    let clean_msg = message.replace(['\r', '\n'], " ");
    format!("[{ts_ms}] [{lvl}] [{cat}] {clean_msg}")
}

fn write_line_with_limit(log_path: &Path, line: &str, max_bytes: u64) -> std::io::Result<()> {
    if let Some(parent) = log_path.parent() {
        std::fs::create_dir_all(parent)?;
    }

    if let Ok(meta) = std::fs::metadata(log_path) {
        let incoming = line.len() as u64 + 1;
        if meta.len().saturating_add(incoming) > max_bytes {
            let mut backup_os = log_path.as_os_str().to_os_string();
            backup_os.push(".1");
            let backup_path = PathBuf::from(backup_os);
            let _ = std::fs::remove_file(&backup_path);
            let _ = std::fs::rename(log_path, &backup_path);
        }
    }

    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path)?;
    writeln!(file, "{line}")?;
    Ok(())
}

/// Write a thread-safe structured log line `[epoch_ms] [LEVEL] [category] message`
/// to `stderr` and `%LOCALAPPDATA%\TuneText\logs\tunetext.log` (rotating above 5 MiB).
pub fn log_event(level: &str, category: &str, message: &str) {
    let line = format_log_line(epoch_ms(), level, category, message);
    let _guard = log_mutex().lock().ok();

    eprintln!("{line}");

    let primary = resolve_log_dir().join("tunetext.log");
    if write_line_with_limit(&primary, &line, MAX_LOG_BYTES).is_err() {
        let fallback = std::env::temp_dir()
            .join("TuneText")
            .join("logs")
            .join("tunetext.log");
        if fallback != primary {
            let _ = write_line_with_limit(&fallback, &line, MAX_LOG_BYTES);
        }
    }
}

#[tauri::command]
pub fn log_frontend_event(level: String, category: String, message: String) {
    log_event(&level, &category, &message);
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn format_log_line_produces_expected_structure() {
        let formatted = format_log_line(1700000000123, "warn", "worker", "line1\nline2");
        assert_eq!(formatted, "[1700000000123] [WARN] [worker] line1 line2");
    }

    #[test]
    fn write_line_with_limit_rotates_when_exceeding_max_bytes() {
        let dir = tempdir().unwrap();
        let log_path = dir.path().join("logs").join("tunetext.log");
        let backup_path = dir.path().join("logs").join("tunetext.log.1");

        let line1 = "[100] [INFO] [test] first entry with enough bytes to fill";
        let line2 = "[101] [INFO] [test] second entry triggers rotation cleanly";

        write_line_with_limit(&log_path, line1, 64).unwrap();
        assert!(log_path.is_file());
        assert!(!backup_path.exists());

        write_line_with_limit(&log_path, line2, 64).unwrap();
        assert!(log_path.is_file());
        assert!(backup_path.is_file());

        let current = std::fs::read_to_string(&log_path).unwrap();
        let rotated = std::fs::read_to_string(&backup_path).unwrap();
        assert!(current.contains("second entry"));
        assert!(rotated.contains("first entry"));
    }

    #[test]
    fn log_event_is_safe_and_non_panicking() {
        log_event("info", "test", "logger smoke test");
    }
}
