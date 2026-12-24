//! Writes that can never leave a half-written file behind.
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::Path;
use std::time::Duration;

/// Write a temporary file next to `path`, then swap it in. If anything fails, the old file is
/// still there and complete.
pub fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "path has no file name"))?;
    let tmp = path.with_file_name(format!("{}.tmp", name.to_string_lossy()));

    let result = write_and_flush(&tmp, bytes).and_then(|()| replace(&tmp, path));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

fn write_and_flush(tmp: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = File::create(tmp)?;
    file.write_all(bytes)?;
    file.sync_all()
}

/// Virus scanners and backup programs may hold the old file for a moment, so try a few times.
fn replace(tmp: &Path, path: &Path) -> io::Result<()> {
    let mut attempts = 0;
    loop {
        match fs::rename(tmp, path) {
            Err(_) if attempts < 8 => {
                attempts += 1;
                std::thread::sleep(Duration::from_millis(40));
            }
            result => return result,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_the_file_and_keeps_the_old_one_when_it_cannot() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.yaml");
        write(&path, b"one").unwrap();
        write(&path, b"two").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"two");

        // A folder in the way stands in for a target that cannot be replaced.
        let blocked = dir.path().join("blocked");
        fs::create_dir(&blocked).unwrap();
        fs::write(blocked.join("inside"), b"x").unwrap();
        assert!(write(&blocked, b"three").is_err());
        assert!(blocked.join("inside").is_file());
        assert!(!dir.path().join("blocked.tmp").exists());
    }
}
