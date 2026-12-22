use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

pub const MAX_LOG_BYTES: u64 = 1_048_576; // 1 MB

static LOGGER: OnceLock<Mutex<LogState>> = OnceLock::new();

struct LogState {
    path: PathBuf,
    backup_path: PathBuf,
}

/// Platform config directory for Handoffice desktop app.
/// Honours `HANDOFFICE_CONFIG_DIR` for isolated development and tests.
pub fn app_config_dir() -> PathBuf {
    if let Some(custom) = std::env::var_os("HANDOFFICE_CONFIG_DIR")
        && !custom.is_empty()
    {
        return PathBuf::from(custom);
    }
    dirs::config_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("Handoffice")
}

pub fn init(config_dir: &Path) {
    let _ = fs::create_dir_all(config_dir);
    let path = config_dir.join("handoffice.log");
    let backup_path = config_dir.join("handoffice.log.1");
    let _ = LOGGER.set(Mutex::new(LogState { path, backup_path }));
}

pub fn info(msg: &str) {
    write_line("INFO", msg);
}

pub fn warn(msg: &str) {
    write_line("WARN", msg);
}

pub fn error(msg: &str) {
    write_line("ERROR", msg);
}

fn write_line(level: &str, msg: &str) {
    let Some(lock) = LOGGER.get() else {
        return;
    };
    let Ok(state) = lock.lock() else {
        return;
    };
    let clean = sanitize_log_line(msg);
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let line = format!("[{secs}] [{level}] {clean}\n");
    let _ = append_with_rotation(
        &state.path,
        &state.backup_path,
        line.as_bytes(),
        MAX_LOG_BYTES,
    );
}

pub fn append_with_rotation(
    path: &Path,
    backup_path: &Path,
    bytes: &[u8],
    max_bytes: u64,
) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(meta) = fs::metadata(path)
        && meta.len().saturating_add(bytes.len() as u64) > max_bytes
    {
        let _ = fs::remove_file(backup_path);
        let _ = fs::rename(path, backup_path);
    }
    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    file.write_all(bytes)?;
    Ok(())
}

/// Redact sensitive tokens, cookies, and Authorization headers from log lines.
pub fn sanitize_log_line(input: &str) -> String {
    let mut out = input.replace(['\r', '\n'], " ");
    for needle in ["token=", "handoffice=", "bearer "] {
        out = redact_after(&out, needle);
    }
    out
}

fn redact_after(input: &str, needle_lower: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let mut result = String::with_capacity(input.len());
    let mut cursor = 0usize;
    let nlen = needle_lower.len();

    while let Some(rel) = lower[cursor..].find(needle_lower) {
        let match_start = cursor + rel;
        let value_start = match_start + nlen;
        result.push_str(&input[cursor..value_start]);

        let mut value_end = value_start;
        for (i, ch) in input[value_start..].char_indices() {
            if matches!(ch, '&' | ';' | ' ' | '\t' | '"' | '\'' | ')' | ',' | '}') {
                break;
            }
            value_end = value_start + i + ch.len_utf8();
        }
        if value_end > value_start {
            result.push_str("[redacted]");
            cursor = value_end;
        } else {
            cursor = value_start;
        }
    }
    result.push_str(&input[cursor..]);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_tokens_and_bearer() {
        let line = "GET http://127.0.0.1:4747/?token=abcDEF_123-45&x=1 Authorization: Bearer secret.jwt Cookie: handoffice=xyz987;";
        let clean = sanitize_log_line(line);
        assert!(!clean.contains("abcDEF_123-45"));
        assert!(!clean.contains("secret.jwt"));
        assert!(!clean.contains("xyz987"));
        assert!(clean.contains("token=[redacted]&x=1"));
        assert!(clean.contains("Bearer [redacted]"));
        assert!(clean.contains("handoffice=[redacted];"));
    }

    #[test]
    fn rotates_at_limit() {
        let dir = std::env::temp_dir().join(format!(
            "handoffice-log-test-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let path = dir.join("handoffice.log");
        let backup = dir.join("handoffice.log.1");

        append_with_rotation(&path, &backup, b"0123456789", 15).expect("first write");
        assert!(path.exists());
        assert!(!backup.exists());

        append_with_rotation(&path, &backup, b"abcdef", 15).expect("second write");
        assert!(backup.exists());
        assert_eq!(
            fs::read_to_string(&backup).expect("read backup"),
            "0123456789"
        );
        assert_eq!(fs::read_to_string(&path).expect("read log"), "abcdef");

        let _ = fs::remove_dir_all(&dir);
    }
}
