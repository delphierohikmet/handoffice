use crate::api::{ApiClient, SseHandle, StreamEvent};
use crate::autostart;
use crate::i18n::{self, Lang};
use crate::log;
use crate::model::{self, DiffRow, NeedsYouTracker, NewTaskInput, NotifyEvent, OfficeState, Task};
use crate::office::{self, NodeStatus, OfficeProcess};
use crate::prefs::{self, Prefs};
use crate::single_instance::SingleInstanceGuard;
use crate::tray::{TrayCommand, TrayController};
use crate::ui::app_view::AppView;
use gpui::{
    App, AppContext, Bounds, Global, SystemNotification, SystemNotificationResponse, WindowBounds,
    WindowHandle, WindowOptions, px, size,
};
use std::collections::HashMap;
use std::path::PathBuf;

pub const NODEJS_URL: &str = "https://nodejs.org/";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NavSection {
    NeedsYou,
    Tasks,
    Office,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConnectionStatus {
    Starting,
    Connected,
    Reconnecting(String),
    NodeMissing,
    NodeTooOld(String),
    CoreMissing,
    StartError(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ModalKind {
    None,
    NewTask,
    QuitConfirm,
    LanConfirm,
}

pub struct AppController {
    pub config_dir: PathBuf,
    pub prefs: Prefs,
    pub lang: Lang,
    pub status: ConnectionStatus,
    pub state: OfficeState,
    pub office: Option<OfficeProcess>,
    pub client: Option<ApiClient>,
    pub sse: Option<SseHandle>,
    pub tracker: NeedsYouTracker,
    pub nav: NavSection,
    pub selected_task_id: Option<String>,
    pub selected_task_detail: Option<Task>,
    pub selected_task_updated_at: i64,
    pub diff_rows: Vec<DiffRow>,
    pub diff_file_offsets: Vec<(String, usize)>,
    pub detail_loading: bool,
    pub detail_error: Option<String>,
    pub diff_error: Option<String>,
    pub task_action_error: Option<String>,
    pub thread_error: Option<String>,
    pub question_errors: HashMap<String, String>,
    pub new_task_error: Option<String>,
    pub busy: bool,
    pub modal: ModalKind,
    pub show_reject_form: bool,
    pub confirm_discard: bool,
    pub tray: Option<TrayController>,
    pub window: Option<WindowHandle<AppView>>,
    pub force_quit: bool,
    /// An office is being started; a second start waits for it.
    pub booting: bool,
    pub boot_again: bool,
    pub _instance_guard: SingleInstanceGuard,
}

impl Global for AppController {}

impl AppController {
    pub fn lang(&self) -> Lang {
        self.lang
    }

    pub fn base_url(&self) -> Option<&str> {
        self.client.as_ref().map(|c| c.base_url())
    }

    pub fn attached(&self) -> bool {
        self.office.as_ref().map(|o| o.attached).unwrap_or(false)
    }

    pub fn sync_tray(&self) {
        if let Some(tray) = &self.tray {
            tray.update(
                model::needs_you_count(&self.state),
                self.prefs.lan,
                self.prefs.start_on_login,
                self.lang,
            );
        }
    }

    pub fn notify_view(cx: &mut App) {
        if let Some(handle) = cx.global::<AppController>().window {
            let _ = handle.update(cx, |_view, _window, cx| {
                cx.notify();
            });
        }
    }

    pub fn open_or_focus_window(cx: &mut App) {
        let existing = cx.global::<AppController>().window;
        if let Some(handle) = existing {
            let ok = handle.update(cx, |_view, window, cx| {
                window.activate_window();
                cx.activate(true);
            });
            if ok.is_ok() {
                return;
            }
        }

        let bounds = Bounds::centered(None, size(px(1040.), px(720.)), cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(bounds)),
            window_min_size: Some(size(px(640.), px(480.))),
            titlebar: Some(gpui::TitlebarOptions {
                title: Some("Handoffice".into()),
                ..Default::default()
            }),
            ..Default::default()
        };

        let opening = cx.open_window(options, |window, cx| {
            window.on_window_should_close(cx, |window, cx| {
                // Keep running in the tray on Windows & macOS; on Linux (no tray) ask before quitting if agents run.
                if crate::tray::HAS_TRAY {
                    cx.global_mut::<AppController>().window = None;
                    return true;
                }
                let ctrl = cx.global::<AppController>();
                if ctrl.force_quit || !model::has_running_work(&ctrl.state) {
                    cx.quit();
                    return true;
                }
                cx.global_mut::<AppController>().modal = ModalKind::QuitConfirm;
                Self::notify_view(cx);
                let _ = window;
                false
            });
            cx.new(|cx| AppView::new(window, cx))
        });

        cx.spawn(async move |cx| match opening.await {
            Ok(handle) => {
                cx.update(|cx| {
                    cx.global_mut::<AppController>().window = Some(handle);
                    cx.activate(true);
                });
            }
            Err(e) => log::error(&format!("Failed to open main window: {e}")),
        })
        .detach();
    }

    pub fn start_office(cx: &mut App) {
        // Two starts at once would let the second attach to an office the first is about to close.
        let previous = {
            let ctrl = cx.global_mut::<AppController>();
            if ctrl.booting {
                ctrl.boot_again = true;
                return;
            }
            ctrl.booting = true;
            if let Some(sse) = ctrl.sse.take() {
                sse.stop();
            }
            ctrl.client = None;
            ctrl.status = ConnectionStatus::Starting;
            ctrl.office.take()
        };
        Self::notify_view(cx);

        let lan = cx.global::<AppController>().prefs.lan;
        let (tx, rx) = async_channel::bounded::<Result<OfficeProcess, ConnectionStatus>>(1);

        std::thread::Builder::new()
            .name("handoffice-boot".into())
            .spawn(move || {
                // Closing can take seconds, so it happens here and not on the window's thread.
                if let Some(mut office) = previous {
                    office.stop();
                }
                let node_path = match office::find_node() {
                    NodeStatus::Found { path, version } => {
                        log::info(&format!(
                            "Found Node.js {} at {}",
                            office::format_version(version),
                            path.display()
                        ));
                        path
                    }
                    NodeStatus::TooOld { version, .. } => {
                        let v = office::format_version(version);
                        log::warn(&format!("Node.js {v} is older than 22.13"));
                        let _ = tx.send_blocking(Err(ConnectionStatus::NodeTooOld(v)));
                        return;
                    }
                    NodeStatus::Missing => {
                        log::warn("Node.js not found on PATH");
                        let _ = tx.send_blocking(Err(ConnectionStatus::NodeMissing));
                        return;
                    }
                };

                let Some(core) = office::find_core() else {
                    log::error("Could not locate Handoffice core (bin/handoffice.js)");
                    let _ = tx.send_blocking(Err(ConnectionStatus::CoreMissing));
                    return;
                };

                match OfficeProcess::start(&node_path, &core, lan) {
                    Ok(proc) => {
                        let _ = tx.send_blocking(Ok(proc));
                    }
                    Err(e) => {
                        log::error(&format!("Failed to start office: {e}"));
                        let _ = tx.send_blocking(Err(ConnectionStatus::StartError(e)));
                    }
                }
            })
            .ok();

        cx.spawn(async move |cx| {
            let result = rx.recv().await.unwrap_or_else(|_| {
                Err(ConnectionStatus::StartError(
                    "The office could not be started.".into(),
                ))
            });
            let again = cx.update(|cx| {
                let ctrl = cx.global_mut::<AppController>();
                ctrl.booting = false;
                std::mem::take(&mut ctrl.boot_again)
            });
            if again {
                cx.update(|cx| {
                    cx.global_mut::<AppController>().office = result.ok();
                    Self::start_office(cx);
                });
                return;
            }
            cx.update(|cx| match result {
                Ok(proc) => {
                    let url = proc.url.clone();
                    let client = ApiClient::new(url.clone());
                    let (sse_tx, sse_rx) = async_channel::unbounded::<StreamEvent>();
                    let sse = SseHandle::start(client.clone(), sse_tx);

                    {
                        let ctrl = cx.global_mut::<AppController>();
                        ctrl.office = Some(proc);
                        ctrl.client = Some(client);
                        ctrl.sse = Some(sse);
                        ctrl.status = ConnectionStatus::Starting;
                        log::info(&format!("Office ready at {url}"));
                    }
                    Self::notify_view(cx);

                    cx.spawn(async move |cx| {
                        while let Ok(evt) = sse_rx.recv().await {
                            cx.update(|cx| Self::handle_stream_event(evt, cx));
                        }
                    })
                    .detach();
                }
                Err(status) => {
                    cx.global_mut::<AppController>().status = status;
                    Self::notify_view(cx);
                }
            });
        })
        .detach();
    }

    fn handle_stream_event(evt: StreamEvent, cx: &mut App) {
        match evt {
            StreamEvent::Connected => {
                cx.global_mut::<AppController>().status = ConnectionStatus::Connected;
                Self::notify_view(cx);
            }
            StreamEvent::Disconnected(reason) => {
                log::warn(&format!("SSE disconnected: {reason}"));
                cx.global_mut::<AppController>().status = ConnectionStatus::Reconnecting(reason);
                Self::notify_view(cx);
            }
            StreamEvent::State(mut next) => {
                // Finished sessions of the day belong to history, not to the list of who is here.
                next.agents.retain(|a| a.status != "done");
                let (events, lang, refresh_task) = {
                    let ctrl = cx.global_mut::<AppController>();
                    ctrl.status = ConnectionStatus::Connected;
                    let settings_lang = next
                        .settings
                        .as_ref()
                        .map(|s| s.lang.as_str())
                        .filter(|s| !s.is_empty());
                    ctrl.lang = i18n::resolve_lang(settings_lang);
                    let events = ctrl.tracker.update(&next);

                    let refresh_task = ctrl.selected_task_id.clone().and_then(|id| {
                        let t = next.tasks.iter().find(|t| t.id == id)?;
                        if t.updated_at != ctrl.selected_task_updated_at {
                            Some(id)
                        } else {
                            None
                        }
                    });

                    ctrl.state = *next;
                    ctrl.sync_tray();
                    let lang = ctrl.lang;
                    (events, lang, refresh_task)
                };

                for event in events {
                    show_notification(event, lang, cx);
                }

                if let Some(task_id) = refresh_task {
                    Self::load_task_detail(task_id, cx);
                }

                AppController::notify_view(cx);
            }
        }
    }

    pub fn handle_notification_click(response: SystemNotificationResponse, cx: &mut App) {
        let parts: Vec<&str> = response.tag.split(':').collect();
        match parts.as_slice() {
            ["question", _qid, task_id] if !task_id.is_empty() => {
                let ctrl = cx.global_mut::<AppController>();
                ctrl.nav = NavSection::Tasks;
                let id = (*task_id).to_string();
                ctrl.selected_task_id = Some(id.clone());
                Self::load_task_detail(id, cx);
            }
            ["question", ..] => {
                cx.global_mut::<AppController>().nav = NavSection::NeedsYou;
            }
            ["review", task_id] | ["failed", task_id] => {
                let ctrl = cx.global_mut::<AppController>();
                ctrl.nav = NavSection::Tasks;
                let id = (*task_id).to_string();
                ctrl.selected_task_id = Some(id.clone());
                Self::load_task_detail(id, cx);
            }
            _ => {}
        }
        Self::open_or_focus_window(cx);
        Self::notify_view(cx);
    }

    pub fn handle_tray_command(cmd: TrayCommand, cx: &mut App) {
        match cmd {
            TrayCommand::Open => {
                Self::open_or_focus_window(cx);
            }
            TrayCommand::OpenNeedsYou => {
                cx.global_mut::<AppController>().nav = NavSection::NeedsYou;
                Self::open_or_focus_window(cx);
                Self::notify_view(cx);
            }
            TrayCommand::ToggleLan => {
                let ctrl = cx.global::<AppController>();
                if !ctrl.attached() && model::has_running_work(&ctrl.state) {
                    // The tray already flipped its check mark; put it back until the person decides.
                    ctrl.sync_tray();
                    Self::open_or_focus_window(cx);
                    cx.global_mut::<AppController>().modal = ModalKind::LanConfirm;
                    Self::notify_view(cx);
                } else {
                    Self::toggle_lan(cx);
                }
            }
            TrayCommand::ToggleAutostart => {
                let ctrl = cx.global_mut::<AppController>();
                let next = !ctrl.prefs.start_on_login;
                match autostart::set_enabled(next) {
                    Ok(()) => {
                        ctrl.prefs.start_on_login = next;
                        let _ = prefs::save(&ctrl.config_dir, &ctrl.prefs);
                    }
                    Err(e) => {
                        log::warn(&e);
                    }
                }
                ctrl.sync_tray();
                Self::notify_view(cx);
            }
            TrayCommand::OpenBrowser => {
                if let Some(url) = cx.global::<AppController>().base_url() {
                    let url = url.to_string();
                    cx.open_url(&url);
                }
            }
            TrayCommand::Quit => {
                Self::request_quit(cx);
            }
        }
    }

    pub fn toggle_lan(cx: &mut App) {
        let ctrl = cx.global_mut::<AppController>();
        ctrl.modal = ModalKind::None;
        ctrl.prefs.lan = !ctrl.prefs.lan;
        if let Err(e) = prefs::save(&ctrl.config_dir, &ctrl.prefs) {
            log::warn(&e);
        }
        ctrl.sync_tray();
        Self::start_office(cx);
    }

    pub fn request_quit(cx: &mut App) {
        if model::has_running_work(&cx.global::<AppController>().state) {
            Self::open_or_focus_window(cx);
            cx.global_mut::<AppController>().modal = ModalKind::QuitConfirm;
            Self::notify_view(cx);
        } else {
            cx.global_mut::<AppController>().force_quit = true;
            cx.quit();
        }
    }

    pub fn shutdown(&mut self) {
        if let Some(sse) = self.sse.take() {
            sse.stop();
        }
        if let Some(mut off) = self.office.take() {
            off.stop();
        }
    }

    pub fn select_task(task_id: String, cx: &mut App) {
        {
            let ctrl = cx.global_mut::<AppController>();
            ctrl.nav = NavSection::Tasks;
            ctrl.selected_task_id = Some(task_id.clone());
            ctrl.selected_task_detail = None;
            ctrl.selected_task_updated_at = 0;
            ctrl.diff_rows.clear();
            ctrl.diff_file_offsets.clear();
            ctrl.detail_error = None;
            ctrl.diff_error = None;
            ctrl.task_action_error = None;
            ctrl.thread_error = None;
            ctrl.show_reject_form = false;
            ctrl.confirm_discard = false;
        }
        Self::notify_view(cx);
        Self::load_task_detail(task_id, cx);
    }

    pub fn load_task_detail(task_id: String, cx: &mut App) {
        let Some(client) = cx.global::<AppController>().client.clone() else {
            return;
        };
        cx.global_mut::<AppController>().detail_loading = true;
        Self::notify_view(cx);

        let id_bg = task_id.clone();
        let (tx, rx) = async_channel::bounded(1);
        std::thread::spawn(move || {
            let task_res = client.get_task(&id_bg);
            let diff_res = client
                .get_task_diff(&id_bg)
                .map(|d| model::parse_unified_diff(&d));
            let _ = tx.send_blocking((task_res, diff_res));
        });

        cx.spawn(async move |cx| {
            let Ok((task_res, diff_res)) = rx.recv().await else {
                return;
            };
            cx.update(|cx| {
                let ctrl = cx.global_mut::<AppController>();
                if ctrl.selected_task_id.as_deref() != Some(task_id.as_str()) {
                    return;
                }
                ctrl.detail_loading = false;
                match task_res {
                    Ok(t) => {
                        ctrl.selected_task_updated_at = t.updated_at;
                        ctrl.selected_task_detail = Some(t);
                        ctrl.detail_error = None;
                    }
                    Err(e) => {
                        ctrl.detail_error = Some(e);
                    }
                }
                match diff_res {
                    Ok((rows, offsets)) => {
                        ctrl.diff_rows = rows;
                        ctrl.diff_file_offsets = offsets;
                        ctrl.diff_error = None;
                    }
                    Err(e) => {
                        ctrl.diff_error = Some(e);
                    }
                }
                Self::notify_view(cx);
            });
        })
        .detach();
    }

    pub fn refresh_state_soon(cx: &mut App) {
        let Some(client) = cx.global::<AppController>().client.clone() else {
            return;
        };
        let (tx, rx) = async_channel::bounded(1);
        std::thread::spawn(move || {
            let _ = tx.send_blocking(client.get_state());
        });
        cx.spawn(async move |cx| {
            let Ok(Ok(state)) = rx.recv().await else {
                return;
            };
            cx.update(|cx| {
                Self::handle_stream_event(StreamEvent::State(Box::new(state)), cx);
            });
        })
        .detach();
    }

    pub fn answer_question(id: String, text: String, cx: &mut App) {
        let trimmed = text.trim().to_string();
        if trimmed.is_empty() {
            return;
        }
        let Some(client) = cx.global::<AppController>().client.clone() else {
            return;
        };
        let id_bg = id.clone();
        let (tx, rx) = async_channel::bounded(1);
        std::thread::spawn(move || {
            let _ = tx.send_blocking(client.answer_question(&id_bg, &trimmed));
        });
        cx.spawn(async move |cx| {
            let Ok(res) = rx.recv().await else {
                return;
            };
            cx.update(|cx| {
                match res {
                    Ok(_) => {
                        cx.global_mut::<AppController>().question_errors.remove(&id);
                        Self::refresh_state_soon(cx);
                    }
                    Err(e) => {
                        cx.global_mut::<AppController>()
                            .question_errors
                            .insert(id, e);
                    }
                }
                Self::notify_view(cx);
            });
        })
        .detach();
    }

    pub fn run_task_action<F>(task_id: String, is_thread: bool, op: F, cx: &mut App)
    where
        F: FnOnce(&ApiClient, &str) -> Result<serde_json::Value, String> + Send + 'static,
    {
        let Some(client) = cx.global::<AppController>().client.clone() else {
            return;
        };
        {
            let ctrl = cx.global_mut::<AppController>();
            ctrl.busy = true;
            if is_thread {
                ctrl.thread_error = None;
            } else {
                ctrl.task_action_error = None;
            }
        }
        Self::notify_view(cx);

        let id_bg = task_id.clone();
        let (tx, rx) = async_channel::bounded(1);
        std::thread::spawn(move || {
            let _ = tx.send_blocking(op(&client, &id_bg));
        });

        cx.spawn(async move |cx| {
            let Ok(res) = rx.recv().await else {
                return;
            };
            cx.update(|cx| {
                let ctrl = cx.global_mut::<AppController>();
                ctrl.busy = false;
                match res {
                    Ok(_) => {
                        ctrl.show_reject_form = false;
                        ctrl.confirm_discard = false;
                        if is_thread {
                            ctrl.thread_error = None;
                        } else {
                            ctrl.task_action_error = None;
                        }
                        Self::load_task_detail(task_id, cx);
                        Self::refresh_state_soon(cx);
                    }
                    Err(e) => {
                        if is_thread {
                            ctrl.thread_error = Some(e);
                        } else {
                            ctrl.task_action_error = Some(e);
                        }
                    }
                }
                Self::notify_view(cx);
            });
        })
        .detach();
    }

    pub fn create_task(input: NewTaskInput, cx: &mut App) {
        let Some(client) = cx.global::<AppController>().client.clone() else {
            return;
        };
        {
            let ctrl = cx.global_mut::<AppController>();
            ctrl.busy = true;
            ctrl.new_task_error = None;
        }
        Self::notify_view(cx);
        let (tx, rx) = async_channel::bounded(1);
        std::thread::spawn(move || {
            let _ = tx.send_blocking(client.create_task(&input));
        });
        cx.spawn(async move |cx| {
            let Ok(res) = rx.recv().await else {
                return;
            };
            cx.update(|cx| {
                let ctrl = cx.global_mut::<AppController>();
                ctrl.busy = false;
                match res {
                    Ok(task) => {
                        ctrl.modal = ModalKind::None;
                        ctrl.new_task_error = None;
                        let id = task.id.clone();
                        if !id.is_empty() {
                            Self::select_task(id, cx);
                        }
                        Self::refresh_state_soon(cx);
                    }
                    Err(e) => {
                        ctrl.new_task_error = Some(e);
                    }
                }
                Self::notify_view(cx);
            });
        })
        .detach();
    }
}

fn show_notification(event: NotifyEvent, lang: Lang, cx: &mut App) {
    let (tag, title, body) = match event {
        NotifyEvent::NewQuestion {
            id,
            task_id,
            project,
            text,
        } => {
            let tid = task_id.unwrap_or_default();
            let title = if project.is_empty() {
                i18n::t(lang, "New question").to_string()
            } else {
                i18n::t_fmt(lang, "Question from {project}", &[("project", &project)])
            };
            (format!("question:{id}:{tid}"), title, truncate(&text, 160))
        }
        NotifyEvent::TaskReview {
            id,
            title: task_title,
            project,
        } => {
            let title = i18n::t_fmt(lang, "Ready for review: {title}", &[("title", &task_title)]);
            (format!("review:{id}"), title, project)
        }
        NotifyEvent::TaskFailed {
            id,
            title: task_title,
            project,
            reason,
        } => {
            let title = i18n::t_fmt(lang, "Task failed: {title}", &[("title", &task_title)]);
            let body = if reason.is_empty() { project } else { reason };
            (format!("failed:{id}"), title, truncate(&body, 160))
        }
    };

    cx.show_system_notification(SystemNotification {
        tag: tag.into(),
        title: title.into(),
        body: body.into(),
        actions: Vec::new(),
    });
}

fn truncate(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        s.to_string()
    } else {
        let mut out: String = s.chars().take(max_chars.saturating_sub(1)).collect();
        out.push('…');
        out
    }
}
