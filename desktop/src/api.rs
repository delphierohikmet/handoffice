use crate::model::{Diff, NewTaskInput, OfficeState, Task};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::io::{BufRead, BufReader};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SseEvent {
    pub event: String,
    pub data: String,
}

#[derive(Default)]
pub struct SseParser {
    event: String,
    data_lines: Vec<String>,
}

impl SseParser {
    /// Feed a single line (with or without trailing `\r\n`).
    /// Returns a completed event when a blank line terminates a frame.
    pub fn feed_line(&mut self, raw_line: &str) -> Option<SseEvent> {
        let line = raw_line.trim_end_matches(['\r', '\n']);
        if line.is_empty() {
            if self.data_lines.is_empty() {
                self.event.clear();
                return None;
            }
            let event = if self.event.is_empty() {
                "message".to_string()
            } else {
                std::mem::take(&mut self.event)
            };
            let data = self.data_lines.join("\n");
            self.data_lines.clear();
            return Some(SseEvent { event, data });
        }

        if line.starts_with(':') {
            return None;
        }
        let (field, value) = match line.split_once(':') {
            Some((f, v)) => (f, v.strip_prefix(' ').unwrap_or(v)),
            None => (line, ""),
        };
        match field {
            "event" => self.event = value.to_string(),
            "data" => self.data_lines.push(value.to_string()),
            _ => {}
        }
        None
    }
}

#[derive(Deserialize)]
struct ApiErrorBody {
    error: Option<String>,
}

#[derive(Clone)]
pub struct ApiClient {
    base_url: String,
    agent: ureq::Agent,
    sse_agent: ureq::Agent,
}

impl ApiClient {
    pub fn new(base_url: String) -> Self {
        let clean = base_url.trim_end_matches('/').to_string();
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .max_redirects(0)
            .proxy(None)
            .timeout_connect(Some(Duration::from_secs(5)))
            .timeout_global(Some(Duration::from_secs(20)))
            .build()
            .into();
        let sse_agent: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .max_redirects(0)
            .proxy(None)
            .timeout_connect(Some(Duration::from_secs(5)))
            .timeout_per_read(Some(Duration::from_secs(45)))
            .build()
            .into();
        Self {
            base_url: clean,
            agent,
            sse_agent,
        }
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    fn url(&self, path: &str) -> String {
        format!("{}{}", self.base_url, path)
    }

    fn read_response<T: DeserializeOwned>(
        &self,
        mut resp: ureq::http::Response<ureq::Body>,
    ) -> Result<T, String> {
        let status = resp.status().as_u16();
        let body = resp
            .body_mut()
            .read_to_string()
            .map_err(|e| format!("Failed to read response: {e}"))?;
        if !(200..300).contains(&status) {
            if let Ok(err) = serde_json::from_str::<ApiErrorBody>(&body)
                && let Some(msg) = err.error
                && !msg.trim().is_empty()
            {
                return Err(msg.trim().to_string());
            }
            return Err(format!("Request failed ({status})"));
        }
        serde_json::from_str(&body).map_err(|e| format!("Invalid server response: {e}"))
    }

    fn get_json<T: DeserializeOwned>(&self, path: &str) -> Result<T, String> {
        let resp = self
            .agent
            .get(&self.url(path))
            .header("Accept", "application/json")
            .call()
            .map_err(|e| format!("Connection error: {e}"))?;
        self.read_response(resp)
    }

    fn post_json<T: DeserializeOwned>(&self, path: &str, body: &Value) -> Result<T, String> {
        let payload = serde_json::to_vec(body).map_err(|e| format!("Encode error: {e}"))?;
        let resp = self
            .agent
            .post(&self.url(path))
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .send(payload.as_slice())
            .map_err(|e| format!("Connection error: {e}"))?;
        self.read_response(resp)
    }

    pub fn get_state(&self) -> Result<OfficeState, String> {
        self.get_json("/api/state")
    }

    pub fn get_task(&self, id: &str) -> Result<Task, String> {
        self.get_json(&format!("/api/tasks/{}", encode_segment(id)))
    }

    pub fn get_task_diff(&self, id: &str) -> Result<Diff, String> {
        self.get_json(&format!("/api/tasks/{}/diff", encode_segment(id)))
    }

    pub fn create_task(&self, input: &NewTaskInput) -> Result<Task, String> {
        let body = serde_json::to_value(input).map_err(|e| format!("Encode error: {e}"))?;
        self.post_json("/api/tasks", &body)
    }

    pub fn say_task(&self, id: &str, text: &str, now: bool) -> Result<Value, String> {
        self.post_json(
            &format!("/api/tasks/{}/say", encode_segment(id)),
            &json!({ "text": text, "now": now }),
        )
    }

    pub fn approve_task(&self, id: &str, force: bool) -> Result<Value, String> {
        self.post_json(
            &format!("/api/tasks/{}/approve", encode_segment(id)),
            &json!({ "force": force }),
        )
    }

    pub fn reject_task(&self, id: &str, reason: &str, again: bool) -> Result<Value, String> {
        self.post_json(
            &format!("/api/tasks/{}/reject", encode_segment(id)),
            &json!({ "reason": reason, "again": again }),
        )
    }

    pub fn undo_task(&self, id: &str) -> Result<Value, String> {
        self.post_json(
            &format!("/api/tasks/{}/undo", encode_segment(id)),
            &json!({}),
        )
    }

    pub fn queue_task(&self, id: &str) -> Result<Value, String> {
        self.post_json(
            &format!("/api/tasks/{}/queue", encode_segment(id)),
            &json!({}),
        )
    }

    pub fn retry_task(&self, id: &str) -> Result<Value, String> {
        self.post_json(
            &format!("/api/tasks/{}/retry", encode_segment(id)),
            &json!({}),
        )
    }

    pub fn cancel_task(&self, id: &str) -> Result<Value, String> {
        self.post_json(
            &format!("/api/tasks/{}/cancel", encode_segment(id)),
            &json!({}),
        )
    }

    pub fn answer_question(&self, id: &str, text: &str) -> Result<Value, String> {
        self.post_json(
            &format!("/api/questions/{}/answer", encode_segment(id)),
            &json!({ "text": text }),
        )
    }
}

fn encode_segment(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for b in raw.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

pub enum StreamEvent {
    Connected,
    State(Box<OfficeState>),
    Disconnected(String),
}

struct WakeState {
    stop: AtomicBool,
    lock: Mutex<bool>,
    cond: Condvar,
}

pub struct SseHandle {
    wake: Arc<WakeState>,
}

impl SseHandle {
    pub fn start(client: ApiClient, tx: async_channel::Sender<StreamEvent>) -> Self {
        let wake = Arc::new(WakeState {
            stop: AtomicBool::new(false),
            lock: Mutex::new(false),
            cond: Condvar::new(),
        });
        let wake_bg = wake.clone();

        let _ = thread::Builder::new()
            .name("handoffice-sse".into())
            .spawn(move || run_sse_loop(client, tx, wake_bg));

        Self { wake }
    }

    pub fn retry_now(&self) {
        if let Ok(mut woken) = self.wake.lock.lock() {
            *woken = true;
            self.wake.cond.notify_all();
        }
    }

    pub fn stop(&self) {
        self.wake.stop.store(true, Ordering::SeqCst);
        self.retry_now();
    }
}

impl Drop for SseHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

fn sleep_or_wake(wake: &WakeState, dur: Duration) {
    if let Ok(mut guard) = wake.lock.lock() {
        if !*guard && !wake.stop.load(Ordering::SeqCst) {
            match wake.cond.wait_timeout(guard, dur) {
                Ok((mut g, _)) => {
                    *g = false;
                    return;
                }
                Err(e) => {
                    let mut g = e.into_inner().0;
                    *g = false;
                    return;
                }
            }
        }
        *guard = false;
    }
}

fn run_sse_loop(client: ApiClient, tx: async_channel::Sender<StreamEvent>, wake: Arc<WakeState>) {
    let stream_url = client.url("/api/stream");
    let mut attempt: u32 = 0;

    while !wake.stop.load(Ordering::SeqCst) {
        let resp = client
            .sse_agent
            .get(&stream_url)
            .header("Accept", "text/event-stream")
            .header("Cache-Control", "no-cache")
            .call();

        let resp = match resp {
            Ok(r) if (200..300).contains(&r.status().as_u16()) => r,
            Ok(r) => {
                let code = r.status().as_u16();
                let _ = tx.send_blocking(StreamEvent::Disconnected(format!("HTTP {code}")));
                let delay = backoff(attempt);
                attempt = attempt.saturating_add(1);
                sleep_or_wake(&wake, delay);
                continue;
            }
            Err(e) => {
                let _ = tx.send_blocking(StreamEvent::Disconnected(e.to_string()));
                let delay = backoff(attempt);
                attempt = attempt.saturating_add(1);
                sleep_or_wake(&wake, delay);
                continue;
            }
        };

        attempt = 0;
        let _ = tx.send_blocking(StreamEvent::Connected);

        let reader = BufReader::new(resp.into_body().into_reader());
        let mut parser = SseParser::default();
        for line in reader.lines() {
            if wake.stop.load(Ordering::SeqCst) {
                return;
            }
            let Ok(line) = line else {
                break;
            };
            if let Some(evt) = parser.feed_line(&line)
                && (evt.event == "state" || evt.event == "message")
                && let Ok(state) = serde_json::from_str::<OfficeState>(&evt.data)
            {
                let _ = tx.send_blocking(StreamEvent::State(Box::new(state)));
            }
        }

        if wake.stop.load(Ordering::SeqCst) {
            return;
        }
        let _ = tx.send_blocking(StreamEvent::Disconnected("Stream closed".into()));
        let delay = backoff(attempt);
        attempt = attempt.saturating_add(1);
        sleep_or_wake(&wake, delay);
    }
}

fn backoff(attempt: u32) -> Duration {
    let ms = 500u64.saturating_mul(1u64 << attempt.min(5)).min(10_000);
    Duration::from_millis(ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_sse_frames_comments_crlf_and_multiline_data() {
        let mut parser = SseParser::default();
        assert_eq!(parser.feed_line(": ping\r\n"), None);
        assert_eq!(parser.feed_line("event: state\r\n"), None);
        assert_eq!(parser.feed_line("data: {\"a\":\r\n"), None);
        assert_eq!(parser.feed_line("data: 1}\r\n"), None);
        let evt = parser.feed_line("\r\n").expect("complete event");
        assert_eq!(evt.event, "state");
        assert_eq!(evt.data, "{\"a\":\n1}");

        // Blank line without data emits nothing.
        assert_eq!(parser.feed_line("event: state\n"), None);
        assert_eq!(parser.feed_line("\n"), None);

        // Default event name is "message".
        assert_eq!(parser.feed_line("data:hello\n"), None);
        let evt2 = parser.feed_line("\n").expect("default event");
        assert_eq!(evt2.event, "message");
        assert_eq!(evt2.data, "hello");
    }

    #[test]
    fn backoff_caps_at_ten_seconds() {
        assert_eq!(backoff(0), Duration::from_millis(500));
        assert_eq!(backoff(1), Duration::from_millis(1000));
        assert_eq!(backoff(4), Duration::from_millis(8000));
        assert_eq!(backoff(5), Duration::from_millis(10_000));
        assert_eq!(backoff(20), Duration::from_millis(10_000));
    }

    #[test]
    fn encodes_path_segments() {
        assert_eq!(encode_segment("t_abc-1.2"), "t_abc-1.2");
        assert_eq!(encode_segment("a/b c"), "a%2Fb%20c");
    }
}
