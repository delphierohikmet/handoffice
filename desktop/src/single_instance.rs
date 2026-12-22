use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub enum SingleInstance {
    Primary(SingleInstanceGuard),
    AlreadyRunning,
}

pub struct SingleInstanceGuard {
    _lock: File,
    addr_path: PathBuf,
    stop: Arc<AtomicBool>,
    addr: SocketAddr,
}

impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect_timeout(&self.addr, Duration::from_millis(100));
        let _ = fs::remove_file(&self.addr_path);
    }
}

fn generate_nonce() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();
    format!("{pid:x}-{nanos:x}")
}

/// Ensures only one desktop app instance runs per config directory.
/// A second start pings the primary over localhost so it brings its window forward.
pub fn acquire(config_dir: &Path, show_tx: async_channel::Sender<()>) -> SingleInstance {
    let _ = fs::create_dir_all(config_dir);
    let lock_path = config_dir.join("instance.lock");
    let addr_path = config_dir.join("instance.addr");

    let Ok(lock_file) = OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .truncate(false)
        .open(&lock_path)
    else {
        // If we cannot open the lock file at all, still let the app run.
        return match start_listener(addr_path, show_tx, None) {
            Some(guard) => SingleInstance::Primary(guard),
            None => SingleInstance::AlreadyRunning,
        };
    };

    match lock_file.try_lock() {
        Ok(()) => {
            if let Some(guard) = start_listener(addr_path, show_tx, Some(lock_file)) {
                SingleInstance::Primary(guard)
            } else {
                SingleInstance::AlreadyRunning
            }
        }
        Err(_) => {
            notify_existing(&addr_path);
            SingleInstance::AlreadyRunning
        }
    }
}

fn start_listener(
    addr_path: PathBuf,
    show_tx: async_channel::Sender<()>,
    lock_file: Option<File>,
) -> Option<SingleInstanceGuard> {
    let listener = TcpListener::bind("127.0.0.1:0").ok()?;
    let addr = listener.local_addr().ok()?;
    let nonce = generate_nonce();
    let payload = format!("{} {nonce}\n", addr.port());
    let tmp = addr_path.with_extension("addr.tmp");
    if fs::write(&tmp, &payload).is_ok() {
        let _ = fs::rename(&tmp, &addr_path);
    } else {
        let _ = fs::write(&addr_path, &payload);
    }

    let stop = Arc::new(AtomicBool::new(false));
    let stop_bg = stop.clone();
    let expected = format!("SHOW {nonce}");

    let _ = thread::Builder::new()
        .name("handoffice-single-instance".into())
        .spawn(move || {
            for stream in listener.incoming() {
                if stop_bg.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(stream) = stream else {
                    continue;
                };
                let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
                let mut line = String::new();
                let mut reader = BufReader::new(stream);
                if reader.read_line(&mut line).is_ok() && line.trim() == expected {
                    let _ = show_tx.send_blocking(());
                }
            }
        });

    let _lock = lock_file.or_else(|| {
        OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(false)
            .open(addr_path.with_extension("lock"))
            .ok()
    })?;

    Some(SingleInstanceGuard {
        _lock,
        addr_path,
        stop,
        addr,
    })
}

fn notify_existing(addr_path: &Path) {
    // Wait briefly in case the primary just acquired the lock and is still writing instance.addr.
    for _ in 0..6 {
        if let Ok(raw) = fs::read_to_string(addr_path) {
            let mut parts = raw.split_whitespace();
            if let (Some(port_str), Some(nonce)) = (parts.next(), parts.next())
                && let Ok(port) = port_str.parse::<u16>()
            {
                let addr = SocketAddr::from(([127, 0, 0, 1], port));
                if let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_secs(1)) {
                    let _ = stream.set_write_timeout(Some(Duration::from_secs(1)));
                    let _ = writeln!(stream, "SHOW {nonce}");
                    let _ = stream.flush();
                    return;
                }
            }
        }
        thread::sleep(Duration::from_millis(50));
    }
}
