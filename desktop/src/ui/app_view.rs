use crate::i18n::{self, Lang};
use crate::model;
use crate::state::{AppController, ConnectionStatus, ModalKind, NODEJS_URL, NavSection};
use crate::theme::Theme;
use crate::ui::modals::{
    NewTaskModalProps, render_lan_modal, render_new_task_modal, render_quit_modal,
};
use crate::ui::needs_you::render_needs_you;
use crate::ui::office_view::render_office_view;
use crate::ui::task_detail::TaskDetailProps;
use crate::ui::tasks::render_tasks_view;
use crate::ui::text_input::{TextInput, TextInputEvent};
use crate::ui::{ButtonKind, button, count_chip, folder_mark};
use gpui::{
    AnyElement, App, Context, Entity, FocusHandle, Focusable, KeyBinding, Role, SharedString,
    UniformListScrollHandle, Window, actions, div, prelude::*, px,
};
use std::collections::HashMap;

actions!(
    handoffice_app,
    [NewTaskAction, EscapeAction, TabNext, TabPrev, QuitAction]
);

pub fn bind_app_keys(cx: &mut App) {
    #[cfg(target_os = "macos")]
    let (k_new, k_quit) = ("cmd-n", "cmd-q");
    #[cfg(not(target_os = "macos"))]
    let (k_new, k_quit) = ("ctrl-n", "ctrl-q");

    cx.bind_keys([
        KeyBinding::new(k_new, NewTaskAction, None),
        KeyBinding::new(k_quit, QuitAction, None),
        KeyBinding::new("escape", EscapeAction, None),
        KeyBinding::new("tab", TabNext, None),
        KeyBinding::new("shift-tab", TabPrev, None),
    ]);
}

pub struct AppView {
    focus_handle: FocusHandle,
    theme: Theme,
    message_input: Entity<TextInput>,
    reject_input: Entity<TextInput>,
    new_task_prompt: Entity<TextInput>,
    question_inputs: HashMap<String, Entity<TextInput>>,
    tasks_scroll: UniformListScrollHandle,
    diff_scroll: UniformListScrollHandle,
    nt_folder: String,
    nt_vendor: String,
    last_diff_task_id: Option<String>,
}

impl Focusable for AppView {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus_handle.clone()
    }
}

impl AppView {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let theme = Theme::from_appearance(window.appearance());
        let focus_handle = cx.focus_handle();
        window.focus(&focus_handle, cx);

        let message_input = cx.new(|cx| {
            let mut inp = TextInput::new(cx, "Write a message to the agent...", true, theme);
            inp.set_heights(px(62.), px(140.));
            inp
        });
        let reject_input = cx.new(|cx| {
            let mut inp = TextInput::new(cx, "Describe the changes needed...", true, theme);
            inp.set_heights(px(58.), px(120.));
            inp
        });
        let new_task_prompt = cx.new(|cx| {
            let mut inp = TextInput::new(cx, "What should the agent do?", true, theme);
            inp.set_heights(px(90.), px(180.));
            inp
        });

        cx.subscribe(&new_task_prompt, |this, _, event: &TextInputEvent, cx| {
            if *event == TextInputEvent::Cancel {
                this.close_modal(cx);
            }
        })
        .detach();

        cx.subscribe(&reject_input, |_, _, event: &TextInputEvent, cx| {
            if *event == TextInputEvent::Cancel {
                let ctrl = cx.global_mut::<AppController>();
                ctrl.show_reject_form = false;
                AppController::notify_view(cx);
            }
        })
        .detach();

        let _ = cx.observe_window_appearance(window, |this, window, cx| {
            let next = Theme::from_appearance(window.appearance());
            this.theme = next;
            this.message_input.update(cx, |inp, _| inp.set_theme(next));
            this.reject_input.update(cx, |inp, _| inp.set_theme(next));
            this.new_task_prompt
                .update(cx, |inp, _| inp.set_theme(next));
            for inp in this.question_inputs.values() {
                inp.update(cx, |i, _| i.set_theme(next));
            }
            cx.notify();
        });

        Self {
            focus_handle,
            theme,
            message_input,
            reject_input,
            new_task_prompt,
            question_inputs: HashMap::new(),
            tasks_scroll: UniformListScrollHandle::new(),
            diff_scroll: UniformListScrollHandle::new(),
            nt_folder: String::new(),
            nt_vendor: String::new(),
            last_diff_task_id: None,
        }
    }

    fn close_modal(&mut self, cx: &mut Context<Self>) {
        let ctrl = cx.global_mut::<AppController>();
        if ctrl.modal != ModalKind::None {
            ctrl.modal = ModalKind::None;
            ctrl.new_task_error = None;
            cx.notify();
        } else if ctrl.show_reject_form || ctrl.confirm_discard {
            ctrl.show_reject_form = false;
            ctrl.confirm_discard = false;
            cx.notify();
        }
    }

    fn open_new_task(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (folders, runnable) = {
            let ctrl = cx.global::<AppController>();
            (
                ctrl.state.folders.clone(),
                model::runnable_vendors(&ctrl.state),
            )
        };
        if self.nt_folder.is_empty()
            && let Some(first) = folders.first()
        {
            self.nt_folder = first.path.clone();
        }
        if (self.nt_vendor.is_empty() || !runnable.contains(&self.nt_vendor))
            && let Some(first) = runnable.first()
        {
            self.nt_vendor = first.clone();
        }
        self.new_task_prompt
            .update(cx, |inp, cx| inp.clear(window, cx));
        let fh = self.new_task_prompt.read(cx).focus_handle(cx);
        window.focus(&fh, cx);
        let ctrl = cx.global_mut::<AppController>();
        ctrl.new_task_error = None;
        ctrl.modal = ModalKind::NewTask;
        cx.notify();
    }

    fn sync_question_inputs(&mut self, lang: Lang, cx: &mut Context<Self>) {
        let open_ids: Vec<String> = cx
            .global::<AppController>()
            .state
            .questions
            .iter()
            .filter(|q| q.is_open())
            .map(|q| q.id.clone())
            .collect();
        self.question_inputs.retain(|k, _| open_ids.contains(k));
        let theme = self.theme;
        let placeholder = i18n::t(lang, "Write an answer...").to_string();
        for id in open_ids {
            self.question_inputs.entry(id.clone()).or_insert_with(|| {
                let qid = id.clone();
                let inp = cx.new(|cx| TextInput::new(cx, placeholder.clone(), false, theme));
                cx.subscribe(&inp, move |_, entity, evt: &TextInputEvent, cx| {
                    if *evt == TextInputEvent::Submit {
                        let text = entity.read(cx).text().to_string();
                        if !text.trim().is_empty() {
                            entity.update(cx, |i, cx| i.set_text("", cx));
                            AppController::answer_question(qid.clone(), text, cx);
                        }
                    }
                })
                .detach();
                inp
            });
        }
    }

    fn sync_placeholders(&mut self, lang: Lang, cx: &mut Context<Self>) {
        self.message_input.update(cx, |inp, _| {
            inp.set_placeholder(i18n::t(lang, "Write a message to the agent..."))
        });
        self.reject_input.update(cx, |inp, _| {
            inp.set_placeholder(i18n::t(lang, "Describe the changes needed..."))
        });
        self.new_task_prompt.update(cx, |inp, _| {
            inp.set_placeholder(i18n::t(lang, "What should the agent do?"))
        });
        for inp in self.question_inputs.values() {
            inp.update(cx, |i, _| {
                i.set_placeholder(i18n::t(lang, "Write an answer..."))
            });
        }
    }

    fn render_setup_screen(
        &self,
        status: &ConnectionStatus,
        theme: Theme,
        lang: Lang,
    ) -> AnyElement {
        let (title, message, show_node_link) = match status {
            ConnectionStatus::NodeMissing => (
                i18n::t(lang, "Node.js is required").to_string(),
                i18n::t(
                    lang,
                    "Handoffice needs Node.js 22.13 or newer to run its local office server.",
                )
                .to_string(),
                true,
            ),
            ConnectionStatus::NodeTooOld(ver) => (
                i18n::t(lang, "Node.js is required").to_string(),
                i18n::t_fmt(
                    lang,
                    "This computer has Node.js {version}, which is too old. Please install Node.js 22.13 or newer.",
                    &[("version", ver)],
                ),
                true,
            ),
            ConnectionStatus::CoreMissing => (
                i18n::t(lang, "Office core files were not found").to_string(),
                i18n::t(
                    lang,
                    "Could not locate bin/handoffice.js next to the app or in HANDOFFICE_CORE.",
                )
                .to_string(),
                false,
            ),
            ConnectionStatus::StartError(err) => (
                i18n::t(lang, "Could not start Handoffice").to_string(),
                err.clone(),
                false,
            ),
            _ => (
                i18n::t(lang, "Starting office...").to_string(),
                String::new(),
                false,
            ),
        };

        div()
            .size_full()
            .bg(theme.bg_room)
            .flex()
            .items_center()
            .justify_center()
            .p(px(24.))
            .child(
                div()
                    .w(px(480.))
                    .max_w_full()
                    .p(px(24.))
                    .rounded(px(5.))
                    .bg(theme.bg_paper)
                    .border_1()
                    .border_color(theme.border_strong)
                    .flex()
                    .flex_col()
                    .gap(px(14.))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(10.))
                            .child(folder_mark(theme))
                            .child(
                                div()
                                    .text_size(px(17.))
                                    .font_weight(gpui::FontWeight::BOLD)
                                    .text_color(theme.ink)
                                    .child(title),
                            ),
                    )
                    .when(!message.is_empty(), |el| {
                        el.child(
                            div()
                                .text_size(px(13.))
                                .text_color(theme.ink_muted)
                                .child(message),
                        )
                    })
                    .when(!matches!(status, ConnectionStatus::Starting), |el| {
                        el.child(
                            div()
                                .flex()
                                .flex_wrap()
                                .gap(px(8.))
                                .when(show_node_link, |row| {
                                    row.child(
                                        button(
                                            "open-nodejs",
                                            i18n::t(lang, "Open nodejs.org"),
                                            ButtonKind::Primary,
                                            theme,
                                            false,
                                        )
                                        .on_click(
                                            |_, _, cx| {
                                                cx.open_url(NODEJS_URL);
                                            },
                                        ),
                                    )
                                })
                                .child(
                                    button(
                                        "retry-start",
                                        i18n::t(lang, "Try again"),
                                        if show_node_link {
                                            ButtonKind::Default
                                        } else {
                                            ButtonKind::Primary
                                        },
                                        theme,
                                        false,
                                    )
                                    .on_click(|_, _, cx| {
                                        AppController::start_office(cx);
                                    }),
                                ),
                        )
                    }),
            )
            .into_any_element()
    }
}

impl Render for AppView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = self.theme;
        let lang = cx.global::<AppController>().lang();
        self.sync_question_inputs(lang, cx);
        self.sync_placeholders(lang, cx);

        let status = cx.global::<AppController>().status.clone();
        let selected_id = cx.global::<AppController>().selected_task_id.clone();
        if selected_id != self.last_diff_task_id {
            self.last_diff_task_id = selected_id.clone();
            self.diff_scroll
                .scroll_to_item(0, gpui::ScrollStrategy::Top);
        }

        let is_boot_screen = matches!(
            status,
            ConnectionStatus::NodeMissing
                | ConnectionStatus::NodeTooOld(_)
                | ConnectionStatus::CoreMissing
                | ConnectionStatus::StartError(_)
        );

        let root = div()
            .id("handoffice-root")
            .role(Role::Application)
            .aria_label("Handoffice")
            .track_focus(&self.focus_handle)
            .on_action(cx.listener(|this, _: &NewTaskAction, window, cx| {
                this.open_new_task(window, cx);
            }))
            .on_action(cx.listener(|this, _: &EscapeAction, _, cx| {
                this.close_modal(cx);
            }))
            .on_action(|_: &TabNext, window, cx| window.focus_next(cx))
            .on_action(|_: &TabPrev, window, cx| window.focus_prev(cx))
            .on_action(|_: &QuitAction, _, cx| AppController::request_quit(cx))
            .relative()
            .size_full()
            .flex()
            .flex_col()
            .bg(theme.bg_room)
            .text_color(theme.ink)
            .font_family(if cfg!(target_os = "macos") {
                ".SystemUIFont"
            } else if cfg!(target_os = "windows") {
                "Segoe UI"
            } else {
                "sans-serif"
            });

        if is_boot_screen {
            return root.child(self.render_setup_screen(&status, theme, lang));
        }

        let ctrl = cx.global::<AppController>();
        let nav = ctrl.nav;
        let demo = ctrl.state.demo;
        let needs_count = model::needs_you_count(&ctrl.state);
        let tasks_count = ctrl.state.tasks.len();
        let agents_count = ctrl.state.agents.len();
        let base_url = ctrl.base_url().map(|s| s.to_string());
        let lan = ctrl.prefs.lan;
        let attached = ctrl.attached();
        let is_owner = ctrl
            .state
            .me
            .as_ref()
            .map(|u| u.role == "owner" || u.local)
            .unwrap_or(true);
        let modal = ctrl.modal.clone();

        // Top bar
        let topbar = div()
            .h(px(48.))
            .flex_none()
            .w_full()
            .px(px(14.))
            .bg(theme.bg_paper)
            .border_b_1()
            .border_color(theme.border)
            .flex()
            .items_center()
            .justify_between()
            .gap(px(12.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(10.))
                    .child(folder_mark(theme))
                    .child(
                        div()
                            .text_size(px(15.))
                            .font_weight(gpui::FontWeight::BOLD)
                            .text_color(theme.ink)
                            .child("Handoffice"),
                    )
                    .when(demo, |el| {
                        el.child(
                            div()
                                .px(px(7.))
                                .py(px(2.))
                                .rounded(px(3.))
                                .bg(theme.amber_bg)
                                .border_1()
                                .border_color(theme.amber_border)
                                .text_size(px(11.5))
                                .font_weight(gpui::FontWeight::SEMIBOLD)
                                .text_color(theme.amber_ink)
                                .child(i18n::t(lang, "Demo data")),
                        )
                    })
                    .when(matches!(status, ConnectionStatus::Starting), |el| {
                        el.child(
                            div()
                                .text_size(px(12.))
                                .text_color(theme.ink_muted)
                                .child(i18n::t(lang, "Starting office...")),
                        )
                    })
                    .when(matches!(status, ConnectionStatus::Reconnecting(_)), |el| {
                        el.child(
                            div()
                                .flex()
                                .items_center()
                                .gap(px(6.))
                                .px(px(7.))
                                .py(px(2.))
                                .rounded(px(3.))
                                .bg(theme.rule_bg)
                                .border_1()
                                .border_color(theme.rule_border)
                                .text_size(px(11.5))
                                .text_color(theme.rule_red)
                                .child(i18n::t(lang, "Reconnecting"))
                                .child(div().text_color(theme.rule_border).child("·"))
                                .child(
                                    div()
                                        .id("conn-retry")
                                        .font_weight(gpui::FontWeight::SEMIBOLD)
                                        .cursor_pointer()
                                        .underline()
                                        .on_click(|_, _, cx| {
                                            if let Some(sse) = &cx.global::<AppController>().sse {
                                                sse.retry_now();
                                            }
                                        })
                                        .child(i18n::t(lang, "Retry")),
                                ),
                        )
                    }),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .child(
                        button(
                            "top-new-task",
                            i18n::t(lang, "New task"),
                            ButtonKind::Primary,
                            theme,
                            base_url.is_none(),
                        )
                        .on_click(cx.listener(|this, _, window, cx| {
                            this.open_new_task(window, cx);
                        })),
                    )
                    .child(
                        button(
                            "top-open-browser",
                            i18n::t(lang, "Open full office"),
                            ButtonKind::Default,
                            theme,
                            base_url.is_none(),
                        )
                        .on_click(move |_, _, cx| {
                            if let Some(url) = base_url.as_deref() {
                                cx.open_url(url);
                            }
                        }),
                    ),
            );

        // Left navigation list
        let nav_item =
            |id: &'static str, section: NavSection, label_key: &'static str, count: usize| {
                let active = nav == section;
                div()
                    .id(id)
                    .role(Role::Tab)
                    .aria_label(SharedString::from(i18n::t(lang, label_key)))
                    .tab_stop(true)
                    .w_full()
                    .h(px(36.))
                    .px(px(12.))
                    .rounded(px(3.))
                    .flex()
                    .items_center()
                    .justify_between()
                    .bg(if active {
                        theme.bg_subtle
                    } else {
                        gpui::rgba(0x00000000)
                    })
                    .border_1()
                    .border_color(if active {
                        theme.border
                    } else {
                        gpui::rgba(0x00000000)
                    })
                    .text_size(px(13.))
                    .font_weight(if active {
                        gpui::FontWeight::SEMIBOLD
                    } else {
                        gpui::FontWeight::MEDIUM
                    })
                    .text_color(if active { theme.ink } else { theme.ink_muted })
                    .cursor_pointer()
                    .hover(move |s| s.bg(theme.bg_subtle).text_color(theme.ink))
                    .focus_visible(move |s| s.border_2().border_color(theme.ink))
                    .on_click(move |_, _, cx| {
                        cx.global_mut::<AppController>().nav = section;
                        AppController::notify_view(cx);
                    })
                    .child(i18n::t(lang, label_key))
                    .when(count > 0, |el| el.child(count_chip(count, theme)))
            };

        let port_label = ctrl
            .base_url()
            .and_then(|u| u.rsplit(':').next())
            .unwrap_or("")
            .to_string();
        let footer_text = if lan {
            format!("{} · {port_label}", i18n::t(lang, "LAN on"))
        } else {
            format!("{} · {port_label}", i18n::t(lang, "Local only"))
        };

        let sidebar = div()
            .id("sidebar-nav")
            .role(Role::Navigation)
            .aria_label("Navigation")
            .w(px(196.))
            .flex_none()
            .h_full()
            .p(px(10.))
            .bg(theme.bg_surface)
            .border_r_1()
            .border_color(theme.border)
            .flex()
            .flex_col()
            .justify_between()
            .child(
                div()
                    .id("sidebar-tablist")
                    .role(Role::TabList)
                    .flex()
                    .flex_col()
                    .gap(px(4.))
                    .child(nav_item(
                        "nav-needs-you",
                        NavSection::NeedsYou,
                        "Needs you",
                        needs_count,
                    ))
                    .child(nav_item(
                        "nav-tasks",
                        NavSection::Tasks,
                        "Tasks",
                        tasks_count,
                    ))
                    .child(nav_item(
                        "nav-office",
                        NavSection::Office,
                        "Office",
                        agents_count,
                    )),
            )
            .child(
                div()
                    .px(px(6.))
                    .pt(px(8.))
                    .border_t_1()
                    .border_color(theme.border)
                    .flex()
                    .flex_col()
                    .gap(px(2.))
                    .when(attached, |el| {
                        el.child(
                            div()
                                .text_size(px(11.))
                                .text_color(theme.amber_ink)
                                .child(i18n::t(lang, "Attached to running office")),
                        )
                    })
                    .when(!port_label.is_empty(), |el| {
                        el.child(
                            div()
                                .text_size(px(11.5))
                                .text_color(theme.ink_subtle)
                                .child(footer_text),
                        )
                    }),
            );

        // Active main panel
        let main_panel: AnyElement = match nav {
            NavSection::NeedsYou => render_needs_you(
                &ctrl.state,
                &self.question_inputs,
                &ctrl.question_errors,
                theme,
                lang,
            ),
            NavSection::Tasks => {
                let detail_task = ctrl.selected_task_detail.as_ref().or_else(|| {
                    let id = ctrl.selected_task_id.as_deref()?;
                    ctrl.state.tasks.iter().find(|t| t.id == id)
                });
                let props = TaskDetailProps {
                    task: detail_task,
                    loading: ctrl.detail_loading,
                    detail_error: ctrl.detail_error.as_deref(),
                    diff_rows: ctrl.diff_rows.clone(),
                    diff_file_offsets: &ctrl.diff_file_offsets,
                    diff_error: ctrl.diff_error.as_deref(),
                    diff_scroll: &self.diff_scroll,
                    action_error: ctrl.task_action_error.as_deref(),
                    thread_error: ctrl.thread_error.as_deref(),
                    busy: ctrl.busy,
                    show_reject_form: ctrl.show_reject_form,
                    confirm_discard: ctrl.confirm_discard,
                    is_owner,
                    message_input: self.message_input.clone(),
                    reject_input: self.reject_input.clone(),
                    theme,
                    lang,
                };
                render_tasks_view(
                    &ctrl.state.tasks,
                    ctrl.selected_task_id.as_deref(),
                    &self.tasks_scroll,
                    props,
                )
            }
            NavSection::Office => render_office_view(&ctrl.state.agents, theme, lang),
        };

        let mut view = root.child(topbar).child(
            div()
                .flex_1()
                .min_h_0()
                .flex()
                .flex_row()
                .child(sidebar)
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .min_h_0()
                        .bg(theme.bg_room)
                        .child(main_panel),
                ),
        );

        if modal == ModalKind::NewTask {
            let view_for_folder = cx.entity().downgrade();
            let view_for_vendor = cx.entity().downgrade();
            let runnable = model::runnable_vendors(&ctrl.state);
            let modal_el = render_new_task_modal(
                NewTaskModalProps {
                    prompt_input: self.new_task_prompt.clone(),
                    folders: &ctrl.state.folders,
                    selected_folder: &self.nt_folder,
                    runnable_vendors: &runnable,
                    selected_vendor: &self.nt_vendor,
                    error: ctrl.new_task_error.as_deref(),
                    busy: ctrl.busy,
                    theme,
                    lang,
                },
                move |folder, cx| {
                    let _ = view_for_folder.update(cx, |this, cx| {
                        this.nt_folder = folder;
                        cx.notify();
                    });
                },
                move |vendor, cx| {
                    let _ = view_for_vendor.update(cx, |this, cx| {
                        this.nt_vendor = vendor;
                        cx.notify();
                    });
                },
            );
            view = view.child(modal_el);
        } else if modal == ModalKind::QuitConfirm {
            view = view.child(render_quit_modal(theme, lang));
        } else if modal == ModalKind::LanConfirm {
            view = view.child(render_lan_modal(theme, lang));
        }

        let _ = window;
        view
    }
}
