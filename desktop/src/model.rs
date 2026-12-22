use serde::{Deserialize, Deserializer, Serialize};
use std::collections::{BTreeMap, HashSet};

fn null_string<'de, D: Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    Ok(Option::<String>::deserialize(d)?.unwrap_or_default())
}

fn null_vec<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Vec<T>, D::Error> {
    Ok(Option::<Vec<T>>::deserialize(d)?.unwrap_or_default())
}

fn null_bool<'de, D: Deserializer<'de>>(d: D) -> Result<bool, D::Error> {
    Ok(Option::<bool>::deserialize(d)?.unwrap_or(false))
}

fn null_i64<'de, D: Deserializer<'de>>(d: D) -> Result<i64, D::Error> {
    Ok(Option::<i64>::deserialize(d)?.unwrap_or(0))
}

fn null_map<'de, D: Deserializer<'de>, V: Deserialize<'de>>(
    d: D,
) -> Result<BTreeMap<String, V>, D::Error> {
    Ok(Option::<BTreeMap<String, V>>::deserialize(d)?.unwrap_or_default())
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OfficeState {
    #[serde(deserialize_with = "null_i64")]
    pub now: i64,
    #[serde(deserialize_with = "null_string")]
    pub version: String,
    #[serde(deserialize_with = "null_bool")]
    pub demo: bool,
    #[serde(deserialize_with = "null_string")]
    pub home: String,
    pub me: Option<User>,
    #[serde(deserialize_with = "null_vec")]
    pub agents: Vec<Agent>,
    #[serde(deserialize_with = "null_vec")]
    pub tasks: Vec<Task>,
    #[serde(deserialize_with = "null_vec")]
    pub questions: Vec<Question>,
    #[serde(deserialize_with = "null_vec")]
    pub folders: Vec<Folder>,
    #[serde(deserialize_with = "null_map")]
    pub vendors: BTreeMap<String, VendorInfo>,
    #[serde(deserialize_with = "null_vec")]
    pub jobs: Vec<JobSummary>,
    pub settings: Option<StateSettings>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct User {
    #[serde(deserialize_with = "null_string")]
    pub id: String,
    #[serde(deserialize_with = "null_string")]
    pub name: String,
    #[serde(deserialize_with = "null_string")]
    pub role: String,
    #[serde(deserialize_with = "null_bool")]
    pub local: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StateSettings {
    #[serde(deserialize_with = "null_string")]
    pub name: String,
    pub max_parallel: Option<u32>,
    #[serde(deserialize_with = "null_string")]
    pub lang: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct VendorInfo {
    #[serde(deserialize_with = "null_bool")]
    pub found: bool,
    #[serde(deserialize_with = "null_bool")]
    pub runnable: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Folder {
    #[serde(deserialize_with = "null_string")]
    pub path: String,
    #[serde(deserialize_with = "null_string")]
    pub name: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Agent {
    #[serde(deserialize_with = "null_string")]
    pub id: String,
    #[serde(deserialize_with = "null_string")]
    pub vendor: String,
    #[serde(deserialize_with = "null_string")]
    pub name: String,
    #[serde(deserialize_with = "null_string")]
    pub role: String,
    #[serde(deserialize_with = "null_string")]
    pub project: String,
    #[serde(deserialize_with = "null_string")]
    pub cwd: String,
    #[serde(deserialize_with = "null_string")]
    pub task: String,
    #[serde(deserialize_with = "null_string")]
    pub now: String,
    #[serde(deserialize_with = "null_string")]
    pub status: String,
    pub computer: Option<String>,
    pub last_at: Option<i64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct JobSummary {
    #[serde(deserialize_with = "null_string")]
    pub id: String,
    #[serde(deserialize_with = "null_string")]
    pub vendor: String,
    #[serde(deserialize_with = "null_string")]
    pub status: String,
    pub task_id: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Task {
    #[serde(deserialize_with = "null_string")]
    pub id: String,
    #[serde(deserialize_with = "null_string")]
    pub title: String,
    #[serde(deserialize_with = "null_string")]
    pub prompt: String,
    #[serde(deserialize_with = "null_string")]
    pub cwd: String,
    #[serde(deserialize_with = "null_string")]
    pub project: String,
    #[serde(deserialize_with = "null_string")]
    pub vendor: String,
    pub active_vendor: Option<String>,
    #[serde(deserialize_with = "null_string")]
    pub status: String,
    pub priority: Option<i32>,
    pub branch: Option<String>,
    pub base: Option<TaskBase>,
    pub worktree: Option<String>,
    #[serde(deserialize_with = "null_vec")]
    pub warnings: Vec<TaskWarning>,
    pub check_run: Option<CheckRun>,
    pub changes: Option<TaskChanges>,
    #[serde(deserialize_with = "null_vec")]
    pub thread: Vec<ThreadEntry>,
    #[serde(deserialize_with = "null_string")]
    pub result: String,
    #[serde(deserialize_with = "null_string")]
    pub reason: String,
    pub merged_commit: Option<String>,
    #[serde(deserialize_with = "null_i64")]
    pub created_at: i64,
    #[serde(deserialize_with = "null_i64")]
    pub updated_at: i64,
}

impl Task {
    pub fn display_vendor(&self) -> &str {
        self.active_vendor
            .as_deref()
            .filter(|v| !v.is_empty())
            .unwrap_or(&self.vendor)
    }

    pub fn display_title(&self) -> &str {
        let t = self.title.trim();
        if !t.is_empty() {
            t
        } else {
            let p = self.prompt.trim();
            if p.is_empty() { self.id.as_str() } else { p }
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TaskBase {
    #[serde(deserialize_with = "null_string")]
    pub branch: String,
    #[serde(deserialize_with = "null_string")]
    pub commit: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CheckRun {
    #[serde(deserialize_with = "null_bool")]
    pub ok: bool,
    pub code: Option<i32>,
    #[serde(deserialize_with = "null_string")]
    pub output: String,
    pub at: Option<i64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TaskWarning {
    #[serde(deserialize_with = "null_string")]
    pub kind: String,
    #[serde(deserialize_with = "null_string")]
    pub text: String,
    pub file: Option<String>,
    pub rule_text: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TaskChanges {
    pub files: usize,
    pub added: usize,
    pub removed: usize,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ThreadEntry {
    #[serde(deserialize_with = "null_string")]
    pub id: String,
    #[serde(deserialize_with = "null_i64")]
    pub at: i64,
    #[serde(deserialize_with = "null_string")]
    pub from: String,
    #[serde(deserialize_with = "null_string")]
    pub by: String,
    #[serde(deserialize_with = "null_string")]
    pub text: String,
    #[serde(deserialize_with = "null_string")]
    pub state: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Question {
    #[serde(deserialize_with = "null_string")]
    pub id: String,
    pub task_id: Option<String>,
    #[serde(deserialize_with = "null_string")]
    pub vendor: String,
    #[serde(deserialize_with = "null_string")]
    pub cwd: String,
    #[serde(deserialize_with = "null_string")]
    pub project: String,
    #[serde(deserialize_with = "null_string")]
    pub text: String,
    #[serde(deserialize_with = "null_vec")]
    pub options: Vec<String>,
    #[serde(deserialize_with = "null_string")]
    pub status: String,
    pub created_at: Option<i64>,
}

impl Question {
    pub fn is_open(&self) -> bool {
        self.status.is_empty() || self.status == "open"
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Diff {
    #[serde(deserialize_with = "null_vec")]
    pub files: Vec<DiffFile>,
    #[serde(deserialize_with = "null_bool")]
    pub truncated: bool,
    pub base: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DiffFile {
    #[serde(deserialize_with = "null_string")]
    pub path: String,
    pub old_path: Option<String>,
    #[serde(deserialize_with = "null_string")]
    pub status: String,
    pub added: usize,
    pub removed: usize,
    #[serde(deserialize_with = "null_bool")]
    pub binary: bool,
    #[serde(deserialize_with = "null_string")]
    pub patch: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTaskInput {
    pub title: String,
    pub prompt: String,
    pub cwd: String,
    pub vendor: String,
    pub queue: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum TaskGroup {
    Working,
    Queue,
    NeedsYou,
    Done,
}

impl TaskGroup {
    pub fn label_key(self) -> &'static str {
        match self {
            TaskGroup::Working => "Working",
            TaskGroup::Queue => "Queue",
            TaskGroup::NeedsYou => "Needs you",
            TaskGroup::Done => "Done",
        }
    }
}

/// Group tasks into the four board buckets described in PLAN2.
pub fn task_group(status: &str) -> TaskGroup {
    match status {
        "running" | "checking" => TaskGroup::Working,
        "queued" | "backlog" | "limited" => TaskGroup::Queue,
        "asking" | "review" | "failed" => TaskGroup::NeedsYou,
        "done" | "cancelled" => TaskGroup::Done,
        _ => TaskGroup::Done,
    }
}

pub fn group_tasks(tasks: &[Task]) -> Vec<(TaskGroup, Vec<&Task>)> {
    let mut working = Vec::new();
    let mut queue = Vec::new();
    let mut needs_you = Vec::new();
    let mut done = Vec::new();

    for task in tasks {
        match task_group(&task.status) {
            TaskGroup::Working => working.push(task),
            TaskGroup::Queue => queue.push(task),
            TaskGroup::NeedsYou => needs_you.push(task),
            TaskGroup::Done => done.push(task),
        }
    }

    vec![
        (TaskGroup::Working, working),
        (TaskGroup::Queue, queue),
        (TaskGroup::NeedsYou, needs_you),
        (TaskGroup::Done, done),
    ]
}

pub fn needs_you_count(state: &OfficeState) -> usize {
    let open_questions = state.questions.iter().filter(|q| q.is_open()).count();
    let tasks_waiting = state
        .tasks
        .iter()
        .filter(|t| matches!(t.status.as_str(), "review" | "failed"))
        .count();
    open_questions + tasks_waiting
}

/// Work that stops with the office. Agents the person runs in their own terminals do not.
pub fn has_running_work(state: &OfficeState) -> bool {
    state
        .tasks
        .iter()
        .any(|t| matches!(t.status.as_str(), "running" | "checking" | "asking"))
}

pub fn runnable_vendors(state: &OfficeState) -> Vec<String> {
    let mut out: Vec<String> = state
        .vendors
        .iter()
        .filter(|(_, info)| info.runnable)
        .map(|(k, _)| k.clone())
        .collect();
    // Preferred ordering from errors.js / PLAN2.
    const ORDER: &[&str] = &[
        "claude",
        "codex",
        "antigravity",
        "gemini",
        "opencode",
        "cursor",
        "copilot",
        "aider",
    ];
    out.sort_by_key(|v| {
        let idx = ORDER.iter().position(|o| o == v).unwrap_or(ORDER.len());
        (idx, v.clone())
    });
    out
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NotifyEvent {
    NewQuestion {
        id: String,
        task_id: Option<String>,
        project: String,
        text: String,
    },
    TaskReview {
        id: String,
        title: String,
        project: String,
    },
    TaskFailed {
        id: String,
        title: String,
        project: String,
        reason: String,
    },
}

/// Tracks items already waiting for the user so startup never spams notifications.
#[derive(Debug, Default)]
pub struct NeedsYouTracker {
    initialized: bool,
    seen_questions: HashSet<String>,
    seen_reviews: HashSet<String>,
    seen_failed: HashSet<String>,
}

impl NeedsYouTracker {
    pub fn update(&mut self, state: &OfficeState) -> Vec<NotifyEvent> {
        let mut next_questions = HashSet::new();
        let mut next_reviews = HashSet::new();
        let mut next_failed = HashSet::new();
        let mut events = Vec::new();

        for q in &state.questions {
            if !q.is_open() || q.id.is_empty() {
                continue;
            }
            next_questions.insert(q.id.clone());
            if self.initialized && !self.seen_questions.contains(&q.id) {
                events.push(NotifyEvent::NewQuestion {
                    id: q.id.clone(),
                    task_id: q.task_id.clone(),
                    project: q.project.clone(),
                    text: q.text.clone(),
                });
            }
        }

        for t in &state.tasks {
            if t.id.is_empty() {
                continue;
            }
            match t.status.as_str() {
                "review" => {
                    next_reviews.insert(t.id.clone());
                    if self.initialized && !self.seen_reviews.contains(&t.id) {
                        events.push(NotifyEvent::TaskReview {
                            id: t.id.clone(),
                            title: t.display_title().to_string(),
                            project: t.project.clone(),
                        });
                    }
                }
                "failed" => {
                    next_failed.insert(t.id.clone());
                    if self.initialized && !self.seen_failed.contains(&t.id) {
                        events.push(NotifyEvent::TaskFailed {
                            id: t.id.clone(),
                            title: t.display_title().to_string(),
                            project: t.project.clone(),
                            reason: t.reason.clone(),
                        });
                    }
                }
                _ => {}
            }
        }

        self.initialized = true;
        self.seen_questions = next_questions;
        self.seen_reviews = next_reviews;
        self.seen_failed = next_failed;
        events
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DiffRow {
    FileHeader {
        path: String,
        status: String,
        added: usize,
        removed: usize,
    },
    HunkHeader {
        text: String,
    },
    Added {
        new_line: Option<usize>,
        text: String,
    },
    Removed {
        old_line: Option<usize>,
        text: String,
    },
    Context {
        old_line: Option<usize>,
        new_line: Option<usize>,
        text: String,
    },
    Notice {
        text: String,
    },
}

fn parse_hunk_start(header: &str) -> Option<(usize, usize)> {
    // Expected format: @@ -old_start[,old_len] +new_start[,new_len] @@ ...
    let rest = header.strip_prefix("@@")?;
    let mut old_start = None;
    let mut new_start = None;
    for tok in rest.split_whitespace() {
        if tok == "@@" {
            break;
        }
        if let Some(s) = tok.strip_prefix('-') {
            let num = s.split(',').next().unwrap_or(s);
            old_start = num.parse::<usize>().ok();
        } else if let Some(s) = tok.strip_prefix('+') {
            let num = s.split(',').next().unwrap_or(s);
            new_start = num.parse::<usize>().ok();
        }
    }
    Some((old_start?, new_start?))
}

/// Flatten a unified diff into uniform-height rows plus a jump index per file.
pub fn parse_unified_diff(diff: &Diff) -> (Vec<DiffRow>, Vec<(String, usize)>) {
    let mut rows = Vec::new();
    let mut file_offsets = Vec::with_capacity(diff.files.len());

    for file in &diff.files {
        file_offsets.push((file.path.clone(), rows.len()));
        rows.push(DiffRow::FileHeader {
            path: file.path.clone(),
            status: file.status.clone(),
            added: file.added,
            removed: file.removed,
        });

        if file.binary {
            rows.push(DiffRow::Notice {
                text: "Binary file".into(),
            });
            continue;
        }

        let mut old_ln: Option<usize> = None;
        let mut new_ln: Option<usize> = None;

        for raw in file.patch.lines() {
            let line = raw.trim_end_matches('\r');
            // Skip unified diff preamble headers once we already show the file header.
            if line.starts_with("diff --git ")
                || line.starts_with("index ")
                || line.starts_with("--- ")
                || line.starts_with("+++ ")
                || line.starts_with("new file mode ")
                || line.starts_with("deleted file mode ")
                || line.starts_with("rename from ")
                || line.starts_with("rename to ")
                || line.starts_with("similarity index ")
            {
                continue;
            }
            if line.starts_with("@@") {
                if let Some((o, n)) = parse_hunk_start(line) {
                    old_ln = Some(o);
                    new_ln = Some(n);
                }
                rows.push(DiffRow::HunkHeader {
                    text: line.to_string(),
                });
            } else if let Some(rest) = line.strip_prefix('+') {
                rows.push(DiffRow::Added {
                    new_line: new_ln,
                    text: rest.to_string(),
                });
                if let Some(n) = new_ln.as_mut() {
                    *n += 1;
                }
            } else if let Some(rest) = line.strip_prefix('-') {
                rows.push(DiffRow::Removed {
                    old_line: old_ln,
                    text: rest.to_string(),
                });
                if let Some(o) = old_ln.as_mut() {
                    *o += 1;
                }
            } else if let Some(rest) = line.strip_prefix(' ') {
                rows.push(DiffRow::Context {
                    old_line: old_ln,
                    new_line: new_ln,
                    text: rest.to_string(),
                });
                if let Some(o) = old_ln.as_mut() {
                    *o += 1;
                }
                if let Some(n) = new_ln.as_mut() {
                    *n += 1;
                }
            } else if !line.is_empty() {
                rows.push(DiffRow::Notice {
                    text: line.to_string(),
                });
            }
        }
    }

    if diff.truncated {
        rows.push(DiffRow::Notice {
            text: "Diff truncated to fit display limits.".into(),
        });
    }

    (rows, file_offsets)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_tolerant_state_with_missing_extra_and_null_fields() {
        let raw = r#"{
            "now": 123456,
            "version": "0.2.0",
            "demo": true,
            "extraUnknownField": { "nested": 1 },
            "agents": [{ "id": "a1", "vendor": "claude", "status": "working", "unknown": 42 }],
            "tasks": [{ "id": "t_1", "title": "Fix bug", "status": "review", "warnings": null, "thread": null }],
            "questions": [{ "id": "q_1", "text": "Which?", "options": ["A", "B"], "status": "open" }],
            "vendors": { "claude": { "found": true, "runnable": true }, "gemini": { "found": true } }
        }"#;
        let state: OfficeState = serde_json::from_str(raw).expect("decode state");
        assert!(state.demo);
        assert_eq!(state.agents.len(), 1);
        assert_eq!(state.tasks.len(), 1);
        assert_eq!(state.tasks[0].warnings.len(), 0);
        assert_eq!(state.questions.len(), 1);
        assert_eq!(runnable_vendors(&state), vec!["claude".to_string()]);
        assert_eq!(needs_you_count(&state), 2);
    }

    #[test]
    fn decodes_demo_v1_state_without_tasks_or_questions() {
        let raw = r#"{ "now": 1, "version": "0.1.0", "demo": true, "agents": [], "handoffs": [], "folders": [] }"#;
        let state: OfficeState = serde_json::from_str(raw).expect("decode v1 state");
        assert!(state.tasks.is_empty());
        assert!(state.questions.is_empty());
        assert_eq!(needs_you_count(&state), 0);
    }

    #[test]
    fn groups_all_statuses_and_handles_100_tasks() {
        let statuses = [
            ("running", TaskGroup::Working),
            ("checking", TaskGroup::Working),
            ("queued", TaskGroup::Queue),
            ("backlog", TaskGroup::Queue),
            ("limited", TaskGroup::Queue),
            ("asking", TaskGroup::NeedsYou),
            ("review", TaskGroup::NeedsYou),
            ("failed", TaskGroup::NeedsYou),
            ("done", TaskGroup::Done),
            ("cancelled", TaskGroup::Done),
        ];
        for (status, expected) in statuses {
            assert_eq!(task_group(status), expected, "status {status}");
        }

        let tasks: Vec<Task> = (0..100)
            .map(|i| Task {
                id: format!("t_{i}"),
                status: statuses[i % statuses.len()].0.into(),
                ..Default::default()
            })
            .collect();
        let grouped = group_tasks(&tasks);
        assert_eq!(grouped[0].1.len(), 20); // Working
        assert_eq!(grouped[1].1.len(), 30); // Queue
        assert_eq!(grouped[2].1.len(), 30); // NeedsYou
        assert_eq!(grouped[3].1.len(), 20); // Done
    }

    #[test]
    fn needs_you_tracker_skips_initial_and_detects_new_and_reentry() {
        let mut tracker = NeedsYouTracker::default();
        let initial = OfficeState {
            questions: vec![Question {
                id: "q_1".into(),
                status: "open".into(),
                text: "Initial?".into(),
                ..Default::default()
            }],
            tasks: vec![Task {
                id: "t_1".into(),
                title: "Already in review".into(),
                status: "review".into(),
                ..Default::default()
            }],
            ..Default::default()
        };
        assert!(tracker.update(&initial).is_empty());
        assert!(tracker.update(&initial).is_empty());

        let next = OfficeState {
            questions: vec![
                Question {
                    id: "q_1".into(),
                    status: "open".into(),
                    text: "Initial?".into(),
                    ..Default::default()
                },
                Question {
                    id: "q_2".into(),
                    status: "open".into(),
                    project: "shop".into(),
                    text: "Deploy?".into(),
                    ..Default::default()
                },
            ],
            tasks: vec![
                Task {
                    id: "t_2".into(),
                    title: "New review".into(),
                    status: "review".into(),
                    ..Default::default()
                },
                Task {
                    id: "t_3".into(),
                    title: "Broken build".into(),
                    status: "failed".into(),
                    reason: "exit 1".into(),
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        let events = tracker.update(&next);
        assert_eq!(events.len(), 3);

        // t_1 left review above; returning to review should notify again.
        let mut reentry = next;
        reentry.tasks.push(Task {
            id: "t_1".into(),
            title: "Already in review".into(),
            status: "review".into(),
            ..Default::default()
        });
        let events = tracker.update(&reentry);
        assert_eq!(events.len(), 1);
        assert!(matches!(&events[0], NotifyEvent::TaskReview { id, .. } if id == "t_1"));
    }

    #[test]
    fn parses_unified_diff_and_large_200kb_diff() {
        let diff = Diff {
            truncated: true,
            files: vec![
                DiffFile {
                    path: "src/app.js".into(),
                    status: "modified".into(),
                    added: 1,
                    removed: 1,
                    patch: "diff --git a/src/app.js b/src/app.js\nindex 111..222 100644\n--- a/src/app.js\n+++ b/src/app.js\n@@ -10,3 +10,3 @@ fn main\n keep\n-old\n+new\n".into(),
                    ..Default::default()
                },
                DiffFile {
                    path: "img.png".into(),
                    status: "added".into(),
                    binary: true,
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        let (rows, offsets) = parse_unified_diff(&diff);
        assert_eq!(offsets.len(), 2);
        assert_eq!(offsets[0].1, 0);
        assert_eq!(
            rows[2],
            DiffRow::Context {
                old_line: Some(10),
                new_line: Some(10),
                text: "keep".into()
            }
        );
        assert_eq!(
            rows[3],
            DiffRow::Removed {
                old_line: Some(11),
                text: "old".into()
            }
        );
        assert_eq!(
            rows[4],
            DiffRow::Added {
                new_line: Some(11),
                text: "new".into()
            }
        );
        assert_eq!(
            rows.last(),
            Some(&DiffRow::Notice {
                text: "Diff truncated to fit display limits.".into()
            })
        );

        // Verify 200 KB diff parses smoothly and completely.
        let mut big = String::from("@@ -1,4000 +1,4000 @@\n");
        for i in 0..4000 {
            big.push_str(&format!(
                "+const line_{i} = 'a very representative line of code';\n"
            ));
        }
        assert!(big.len() > 200_000);
        let big_diff = Diff {
            files: vec![DiffFile {
                path: "big.js".into(),
                status: "added".into(),
                added: 4000,
                patch: big,
                ..Default::default()
            }],
            ..Default::default()
        };
        let (big_rows, _) = parse_unified_diff(&big_diff);
        assert_eq!(big_rows.len(), 4002); // header + hunk + 4000 lines
    }

    #[test]
    fn handles_malformed_hunk_header_without_panicking() {
        assert_eq!(parse_hunk_start("@@ bad @@"), None);
        assert_eq!(parse_hunk_start("@@ -12 +34,2 @@"), Some((12, 34)));
        assert_eq!(parse_hunk_start("@@ -0,0 +1,5 @@"), Some((0, 1)));
    }
}
