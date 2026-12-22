use crate::log;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub const MIN_NODE_VERSION: (u32, u32, u32) = (22, 13, 0);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NodeStatus {
    Found {
        path: PathBuf,
        version: (u32, u32, u32),
    },
    TooOld {
        path: PathBuf,
        version: (u32, u32, u32),
    },
    Missing,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UrlMatch {
    Started(String),
    AlreadyOpen(String),
}

pub fn parse_node_version(output: &str) -> Option<(u32, u32, u32)> {
    let trimmed = output.trim();
    let stripped = trimmed.strip_prefix('v').unwrap_or(trimmed);
    let mut parts = stripped.split('.');
    let major = parts.next()?.parse::<u32>().ok()?;
    let minor = parts.next()?.parse::<u32>().ok()?;
    let patch_raw = parts.next().unwrap_or("0");
    let patch_digits: String = patch_raw
        .chars()
        .take_while(|c| c.is_ascii_digit())
        .collect();
    let patch = if patch_digits.is_empty() {
        0
    } else {
        patch_digits.parse::<u32>().ok()?
    };
    Some((major, minor, patch))
}

pub fn is_node_supported(version: (u32, u32, u32)) -> bool {
    version >= MIN_NODE_VERSION
}

pub fn format_version(version: (u32, u32, u32)) -> String {
    format!("{}.{}.{}", version.0, version.1, version.2)
}

pub fn extract_office_url(line: &str) -> Option<UrlMatch> {
    let lower = line.to_ascii_lowercase();
    let (marker, is_already) = if let Some(pos) = lower.find("already open at ") {
        (pos + "already open at ".len(), true)
    } else if let Some(pos) = lower.find("already be open at ") {
        (pos + "already be open at ".len(), true)
    } else {
        let pos = lower.find("open at ")?;
        (pos + "open at ".len(), lower[..pos].contains("already"))
    };
    let rest = line[marker..].trim();
    let token = rest.split_whitespace().next()?;
    let url = token.trim_end_matches([',', '.', ';', ')', '"', '\'']);
    if url.starts_with("http://") || url.starts_with("https://") {
        if is_already {
            Some(UrlMatch::AlreadyOpen(url.to_string()))
        } else {
            Some(UrlMatch::Started(url.to_string()))
        }
    } else {
        None
    }
}

/// Split extra CLI arguments from `HANDOFFICE_ARGS`, supporting simple single/double quotes.
pub fn parse_extra_args(raw: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;

    for ch in raw.chars() {
        match quote {
            Some(q) if ch == q => quote = None,
            Some(_) => current.push(ch),
            None if ch == '"' || ch == '\'' => quote = Some(ch),
            None if ch.is_whitespace() => {
                if !current.is_empty() {
                    args.push(std::mem::take(&mut current));
                }
            }
            None => current.push(ch),
        }
    }
    if !current.is_empty() {
        args.push(current);
    }
    args
}

fn configure_hidden(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    #[cfg(not(target_os = "windows"))]
    let _ = cmd;
}

fn run_with_timeout(mut cmd: Command, timeout: Duration) -> Option<String> {
    configure_hidden(&mut cmd);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = cmd.spawn().ok()?;
    let stdout = child.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    let _ = thread::spawn(move || {
        use std::io::Read;
        let mut buf = String::new();
        let mut reader = stdout;
        let _ = reader.read_to_string(&mut buf);
        let _ = tx.send(buf);
    });

    let deadline = Instant::now() + timeout;
    loop {
        if let Ok(Some(status)) = child.try_wait() {
            if status.success() {
                return rx.recv_timeout(Duration::from_millis(500)).ok();
            }
            return None;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        thread::sleep(Duration::from_millis(25));
    }
}

#[cfg(not(target_os = "windows"))]
fn login_shell_path() -> Option<String> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
    let mut cmd = Command::new(shell);
    cmd.args(["-lc", "printf '%s' \"$PATH\""]);
    run_with_timeout(cmd, Duration::from_secs(5))
}

fn node_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    let exe_name = if cfg!(target_os = "windows") {
        "node.exe"
    } else {
        "node"
    };

    let mut path_dirs = Vec::new();
    if let Some(path_os) = std::env::var_os("PATH") {
        path_dirs.extend(std::env::split_paths(&path_os));
    }
    #[cfg(not(target_os = "windows"))]
    if let Some(shell_path) = login_shell_path() {
        for dir in std::env::split_paths(&shell_path) {
            if !path_dirs.contains(&dir) {
                path_dirs.push(dir);
            }
        }
    }

    for dir in path_dirs {
        candidates.push(dir.join(exe_name));
    }

    #[cfg(target_os = "windows")]
    {
        if let Some(pf) = std::env::var_os("ProgramFiles") {
            candidates.push(PathBuf::from(pf).join("nodejs").join("node.exe"));
        }
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(
                PathBuf::from(local)
                    .join("Programs")
                    .join("nodejs")
                    .join("node.exe"),
            );
        }
    }

    // Deduplicate while preserving order.
    let mut unique = Vec::new();
    for c in candidates {
        if c.is_file() && !unique.contains(&c) {
            unique.push(c);
        }
    }
    unique
}

pub fn find_node() -> NodeStatus {
    let mut oldest_seen: Option<(PathBuf, (u32, u32, u32))> = None;

    for candidate in node_candidates() {
        let mut cmd = Command::new(&candidate);
        cmd.arg("--version");
        if let Some(out) = run_with_timeout(cmd, Duration::from_secs(5))
            && let Some(version) = parse_node_version(&out)
        {
            if is_node_supported(version) {
                return NodeStatus::Found {
                    path: candidate,
                    version,
                };
            }
            if oldest_seen.is_none() {
                oldest_seen = Some((candidate, version));
            }
        }
    }

    match oldest_seen {
        Some((path, version)) => NodeStatus::TooOld { path, version },
        None => NodeStatus::Missing,
    }
}

fn has_core_entry(dir: &Path) -> bool {
    dir.join("bin").join("handoffice.js").is_file()
}

pub fn find_core() -> Option<PathBuf> {
    if let Some(override_dir) = std::env::var_os("HANDOFFICE_CORE")
        && !override_dir.is_empty()
    {
        let p = PathBuf::from(override_dir);
        if has_core_entry(&p) {
            return Some(p);
        }
    }

    if let Ok(exe) = std::env::current_exe()
        && let Some(exe_dir) = exe.parent()
    {
        let bundled = exe_dir.join("core");
        if has_core_entry(&bundled) {
            return Some(bundled);
        }
        #[cfg(target_os = "macos")]
        {
            let mac_bundled = exe_dir.join("..").join("Resources").join("core");
            if has_core_entry(&mac_bundled) {
                return Some(mac_bundled);
            }
        }
        for anc in exe_dir.ancestors() {
            if has_core_entry(anc) {
                return Some(anc.to_path_buf());
            }
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        for anc in cwd.ancestors() {
            if has_core_entry(anc) {
                return Some(anc.to_path_buf());
            }
        }
    }

    None
}

enum OfficeHandle {
    Owned {
        child: Child,
        stdin: Option<ChildStdin>,
    },
    Attached,
}

pub struct OfficeProcess {
    pub url: String,
    pub attached: bool,
    handle: OfficeHandle,
}

impl OfficeProcess {
    pub fn start(node: &Path, core: &Path, lan: bool) -> Result<Self, String> {
        let entry = core.join("bin").join("handoffice.js");
        let mut cmd = Command::new(node);
        configure_hidden(&mut cmd);
        cmd.arg(&entry).arg("--no-open");

        let skip_attached = std::env::var("HANDOFFICE_SKIP_ATTACHED")
            .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
            .unwrap_or(false);
        if !skip_attached {
            cmd.arg("--attached");
        }
        if lan {
            cmd.arg("--lan");
        }
        if std::env::args().any(|a| a == "--demo") {
            // Its own port, so it never joins a real office that is already open.
            cmd.args(["--demo", "--port", "0"]);
        }
        if let Ok(extra) = std::env::var("HANDOFFICE_ARGS") {
            cmd.args(parse_extra_args(&extra));
        }

        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        log::info(&format!(
            "Starting office core={} lan={lan} attached={}",
            core.display(),
            !skip_attached
        ));

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to start Node.js: {e}"))?;

        let stdin = child.stdin.take();
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let (tx, rx) = mpsc::channel::<(bool, String)>();

        if let Some(out) = stdout {
            let tx = tx.clone();
            let _ = thread::Builder::new()
                .name("handoffice-node-stdout".into())
                .spawn(move || {
                    for line in BufReader::new(out).lines().map_while(Result::ok) {
                        log::info(&format!("office: {line}"));
                        let _ = tx.send((false, line));
                    }
                });
        }
        if let Some(err) = stderr {
            let tx = tx.clone();
            let _ = thread::Builder::new()
                .name("handoffice-node-stderr".into())
                .spawn(move || {
                    for line in BufReader::new(err).lines().map_while(Result::ok) {
                        log::warn(&format!("office err: {line}"));
                        let _ = tx.send((true, line));
                    }
                });
        }
        drop(tx);

        let deadline = Instant::now() + Duration::from_secs(15);
        let mut last_err = String::new();

        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                let mut owned = OfficeHandle::Owned { child, stdin };
                stop_handle(&mut owned);
                return Err("Timed out waiting for Handoffice to open.".into());
            }

            match rx.recv_timeout(remaining.min(Duration::from_millis(200))) {
                Ok((is_err, line)) => {
                    if let Some(matched) = extract_office_url(&line) {
                        match matched {
                            UrlMatch::Started(url) => {
                                return Ok(Self {
                                    url,
                                    attached: false,
                                    handle: OfficeHandle::Owned { child, stdin },
                                });
                            }
                            UrlMatch::AlreadyOpen(url) => {
                                // Stop the second instance that exited/failed to bind; never stop the existing office.
                                let _ = child.try_wait();
                                drop(stdin);
                                let _ = child.wait();
                                log::info(&format!("Attached to existing office at {url}"));
                                return Ok(Self {
                                    url,
                                    attached: true,
                                    handle: OfficeHandle::Attached,
                                });
                            }
                        }
                    }
                    if is_err && !line.trim().is_empty() {
                        last_err = line;
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if let Ok(Some(status)) = child.try_wait() {
                        let detail = if last_err.is_empty() {
                            format!("Office exited with status {status}.")
                        } else {
                            last_err
                        };
                        return Err(detail);
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    let _ = child.wait();
                    let detail = if last_err.is_empty() {
                        "Office closed before reporting its address.".into()
                    } else {
                        last_err
                    };
                    return Err(detail);
                }
            }
        }
    }

    pub fn stop(&mut self) {
        stop_handle(&mut self.handle);
    }
}

fn stop_handle(handle: &mut OfficeHandle) {
    let OfficeHandle::Owned { child, stdin } = handle else {
        return;
    };
    // Closing stdin asks the office server (--attached) to shut down cleanly.
    drop(stdin.take());
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return,
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(50)),
            _ => {
                log::warn("Office did not exit within 8 s; killing child process.");
                let _ = child.kill();
                let _ = child.wait();
                return;
            }
        }
    }
}

impl Drop for OfficeProcess {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_node_versions() {
        assert_eq!(parse_node_version("v22.13.0\n"), Some((22, 13, 0)));
        assert_eq!(parse_node_version("v24.20.0"), Some((24, 20, 0)));
        assert_eq!(parse_node_version("22.12.9-nightly"), Some((22, 12, 9)));
        assert_eq!(parse_node_version("invalid"), None);

        assert!(!is_node_supported((20, 18, 0)));
        assert!(!is_node_supported((22, 12, 9)));
        assert!(is_node_supported((22, 13, 0)));
        assert!(is_node_supported((24, 0, 0)));
    }

    #[test]
    fn extracts_started_and_already_open_urls() {
        assert_eq!(
            extract_office_url("Handoffice is open at http://127.0.0.1:4747  (demo data)"),
            Some(UrlMatch::Started("http://127.0.0.1:4747".into()))
        );
        assert_eq!(
            extract_office_url(
                "Port 4747 is taken. Handoffice may already be open at http://127.0.0.1:4747, or pick another port."
            ),
            Some(UrlMatch::AlreadyOpen("http://127.0.0.1:4747".into()))
        );
        assert_eq!(extract_office_url("no url here"), None);
    }

    #[test]
    fn splits_extra_args_with_quotes() {
        assert_eq!(
            parse_extra_args("--home \"C:\\my dir\\home\" --port 0"),
            vec!["--home", "C:\\my dir\\home", "--port", "0"]
        );
    }
}
