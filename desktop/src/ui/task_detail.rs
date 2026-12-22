use crate::i18n::{self, Lang};
use crate::model::{DiffRow, Task};
use crate::state::AppController;
use crate::theme::Theme;
use crate::ui::diff_view;
use crate::ui::text_input::TextInput;
use crate::ui::{
    ButtonKind, button, inline_error, section_heading, status_text, vendor_dot, vendor_label,
};
use gpui::{AnyElement, Entity, UniformListScrollHandle, div, prelude::*, px};

pub struct TaskDetailProps<'a> {
    pub task: Option<&'a Task>,
    pub loading: bool,
    pub detail_error: Option<&'a str>,
    pub diff_rows: Vec<DiffRow>,
    pub diff_file_offsets: &'a [(String, usize)],
    pub diff_error: Option<&'a str>,
    pub diff_scroll: &'a UniformListScrollHandle,
    pub action_error: Option<&'a str>,
    pub thread_error: Option<&'a str>,
    pub busy: bool,
    pub show_reject_form: bool,
    pub confirm_discard: bool,
    pub is_owner: bool,
    pub message_input: Entity<TextInput>,
    pub reject_input: Entity<TextInput>,
    pub theme: Theme,
    pub lang: Lang,
}

pub fn render_task_detail(props: TaskDetailProps<'_>) -> AnyElement {
    let theme = props.theme;
    let lang = props.lang;

    let Some(task) = props.task else {
        if props.loading {
            return div()
                .size_full()
                .flex()
                .items_center()
                .justify_center()
                .text_size(px(13.))
                .text_color(theme.ink_muted)
                .child(i18n::t(lang, "Loading task details..."))
                .into_any_element();
        }
        if let Some(err) = props.detail_error {
            return div()
                .size_full()
                .p(px(18.))
                .child(inline_error(i18n::t(lang, err), theme))
                .into_any_element();
        }
        return div()
            .size_full()
            .flex()
            .items_center()
            .justify_center()
            .p(px(24.))
            .text_size(px(13.))
            .text_color(theme.ink_muted)
            .child(i18n::t(
                lang,
                "Select a task to inspect details, thread, and changes.",
            ))
            .into_any_element();
    };

    let status = task.status.as_str();
    let tid = task.id.clone();

    let mut action_bar = div().flex().flex_wrap().items_center().gap(px(6.));

    if matches!(status, "review" | "failed") {
        let check_failed = task.check_run.as_ref().is_some_and(|c| !c.ok);
        if !check_failed {
            let tid_app = tid.clone();
            action_bar = action_bar.child(
                button(
                    "act-approve",
                    i18n::t(lang, "Approve"),
                    ButtonKind::Primary,
                    theme,
                    props.busy,
                )
                .on_click(move |_, _, cx| {
                    AppController::run_task_action(
                        tid_app.clone(),
                        false,
                        |client, id| client.approve_task(id, false),
                        cx,
                    );
                }),
            );
        } else if props.is_owner {
            let tid_force = tid.clone();
            action_bar = action_bar.child(
                button(
                    "act-force-approve",
                    i18n::t(lang, "Force approve"),
                    ButtonKind::Amber,
                    theme,
                    props.busy,
                )
                .on_click(move |_, _, cx| {
                    AppController::run_task_action(
                        tid_force.clone(),
                        false,
                        |client, id| client.approve_task(id, true),
                        cx,
                    );
                }),
            );
        }

        action_bar = action_bar.child(
            button(
                "act-ask-changes",
                i18n::t(lang, "Ask for changes"),
                ButtonKind::Default,
                theme,
                props.busy,
            )
            .on_click(|_, _, cx| {
                let ctrl = cx.global_mut::<AppController>();
                ctrl.show_reject_form = !ctrl.show_reject_form;
                ctrl.confirm_discard = false;
                AppController::notify_view(cx);
            }),
        );

        action_bar = action_bar.child(
            button(
                "act-discard",
                i18n::t(lang, "Discard"),
                ButtonKind::Danger,
                theme,
                props.busy,
            )
            .on_click(|_, _, cx| {
                let ctrl = cx.global_mut::<AppController>();
                ctrl.confirm_discard = !ctrl.confirm_discard;
                ctrl.show_reject_form = false;
                AppController::notify_view(cx);
            }),
        );
    }

    if status == "backlog" {
        let tid_q = tid.clone();
        action_bar = action_bar.child(
            button(
                "act-start",
                i18n::t(lang, "Start"),
                ButtonKind::Primary,
                theme,
                props.busy,
            )
            .on_click(move |_, _, cx| {
                AppController::run_task_action(
                    tid_q.clone(),
                    false,
                    |client, id| client.queue_task(id),
                    cx,
                );
            }),
        );
    }

    if matches!(status, "failed" | "cancelled") {
        let tid_r = tid.clone();
        action_bar = action_bar.child(
            button(
                "act-retry",
                i18n::t(lang, "Retry"),
                ButtonKind::Default,
                theme,
                props.busy,
            )
            .on_click(move |_, _, cx| {
                AppController::run_task_action(
                    tid_r.clone(),
                    false,
                    |client, id| client.retry_task(id),
                    cx,
                );
            }),
        );
    }

    if matches!(
        status,
        "queued" | "running" | "checking" | "asking" | "limited"
    ) {
        let tid_c = tid.clone();
        action_bar = action_bar.child(
            button(
                "act-cancel",
                i18n::t(lang, "Cancel"),
                ButtonKind::Danger,
                theme,
                props.busy,
            )
            .on_click(move |_, _, cx| {
                AppController::run_task_action(
                    tid_c.clone(),
                    false,
                    |client, id| client.cancel_task(id),
                    cx,
                );
            }),
        );
    }

    if status == "done" && task.merged_commit.as_deref().is_some_and(|c| !c.is_empty()) {
        let tid_u = tid.clone();
        action_bar = action_bar.child(
            button(
                "act-undo",
                i18n::t(lang, "Undo"),
                ButtonKind::Danger,
                theme,
                props.busy,
            )
            .on_click(move |_, _, cx| {
                AppController::run_task_action(
                    tid_u.clone(),
                    false,
                    |client, id| client.undo_task(id),
                    cx,
                );
            }),
        );
    }

    if let Some(err) = props.action_error {
        action_bar = action_bar.child(inline_error(i18n::t(lang, err), theme));
    }

    // Header
    let header = div()
        .flex()
        .flex_col()
        .gap(px(8.))
        .pb(px(12.))
        .border_b_1()
        .border_color(theme.border)
        .child(
            div()
                .flex()
                .items_center()
                .gap(px(8.))
                .child(vendor_dot(task.display_vendor(), theme))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .text_size(px(16.))
                        .font_weight(gpui::FontWeight::BOLD)
                        .text_color(theme.ink)
                        .child(task.display_title().to_string()),
                )
                .child(status_text(i18n::t(lang, status), status, theme)),
        )
        .child(
            div()
                .flex()
                .flex_wrap()
                .gap(px(12.))
                .text_size(px(12.))
                .text_color(theme.ink_muted)
                .child(format!(
                    "{}: {}",
                    i18n::t(lang, "Agent"),
                    vendor_label(task.display_vendor())
                ))
                .when(!task.project.is_empty(), |el| {
                    el.child(format!("{}: {}", i18n::t(lang, "Project"), task.project))
                })
                .when_some(task.branch.as_deref().filter(|b| !b.is_empty()), |el, b| {
                    el.child(format!("{}: {b}", i18n::t(lang, "Branch")))
                })
                .when_some(task.changes.as_ref(), |el, ch| {
                    el.child(format!(
                        "{}: {}  +{} -{}",
                        i18n::t(lang, "Files"),
                        ch.files,
                        ch.added,
                        ch.removed
                    ))
                }),
        )
        .child(action_bar);

    let mut body = div()
        .id("task-detail-scroll")
        .size_full()
        .overflow_y_scroll()
        .p(px(16.))
        .flex()
        .flex_col()
        .gap(px(14.))
        .child(header);

    // Inline reject / ask for changes form
    if props.show_reject_form {
        let tid_rej = tid.clone();
        let rej_input = props.reject_input.clone();
        body = body.child(
            div()
                .p(px(10.))
                .rounded(px(3.))
                .bg(theme.bg_surface)
                .border_1()
                .border_color(theme.border_strong)
                .flex()
                .flex_col()
                .gap(px(8.))
                .child(props.reject_input.clone())
                .child(
                    div()
                        .flex()
                        .gap(px(6.))
                        .child(
                            button(
                                "act-reject-send",
                                i18n::t(lang, "Send feedback"),
                                ButtonKind::Primary,
                                theme,
                                props.busy,
                            )
                            .on_click(move |_, window, cx| {
                                let reason = rej_input.read(cx).text().trim().to_string();
                                if !reason.is_empty() {
                                    rej_input.update(cx, |inp, cx| inp.clear(window, cx));
                                    AppController::run_task_action(
                                        tid_rej.clone(),
                                        false,
                                        move |client, id| client.reject_task(id, &reason, true),
                                        cx,
                                    );
                                }
                            }),
                        )
                        .child(
                            button(
                                "act-reject-cancel",
                                i18n::t(lang, "Cancel"),
                                ButtonKind::Quiet,
                                theme,
                                false,
                            )
                            .on_click(|_, _, cx| {
                                let ctrl = cx.global_mut::<AppController>();
                                ctrl.show_reject_form = false;
                                AppController::notify_view(cx);
                            }),
                        ),
                ),
        );
    }

    // Inline discard confirmation
    if props.confirm_discard {
        let tid_disc = tid.clone();
        body = body.child(
            div()
                .p(px(10.))
                .rounded(px(3.))
                .bg(theme.rule_bg)
                .border_1()
                .border_color(theme.rule_border)
                .flex()
                .items_center()
                .justify_between()
                .gap(px(8.))
                .child(
                    div()
                        .text_size(px(12.5))
                        .text_color(theme.rule_red)
                        .child(i18n::t(
                            lang,
                            "Discard removes the worktree and cancels this task.",
                        )),
                )
                .child(
                    div()
                        .flex()
                        .gap(px(6.))
                        .child(
                            button(
                                "act-discard-confirm",
                                i18n::t(lang, "Confirm discard"),
                                ButtonKind::Danger,
                                theme,
                                props.busy,
                            )
                            .on_click(move |_, _, cx| {
                                AppController::run_task_action(
                                    tid_disc.clone(),
                                    false,
                                    |client, id| client.reject_task(id, "", false),
                                    cx,
                                );
                            }),
                        )
                        .child(
                            button(
                                "act-discard-cancel",
                                i18n::t(lang, "Cancel"),
                                ButtonKind::Quiet,
                                theme,
                                false,
                            )
                            .on_click(|_, _, cx| {
                                let ctrl = cx.global_mut::<AppController>();
                                ctrl.confirm_discard = false;
                                AppController::notify_view(cx);
                            }),
                        ),
                ),
        );
    }

    if let Some(err) = props.detail_error {
        body = body.child(inline_error(i18n::t(lang, err), theme));
    }

    if !task.reason.is_empty() {
        body = body.child(
            div()
                .p(px(10.))
                .rounded(px(3.))
                .bg(theme.bg_surface)
                .border_1()
                .border_color(theme.border)
                .text_size(px(12.5))
                .text_color(theme.ink)
                .child(task.reason.clone()),
        );
    }

    // Warnings
    if !task.warnings.is_empty() {
        let mut warn_box = div()
            .flex()
            .flex_col()
            .gap(px(6.))
            .child(section_heading(i18n::t(lang, "Warnings"), theme));
        for w in &task.warnings {
            warn_box = warn_box.child(
                div()
                    .p(px(8.))
                    .rounded(px(3.))
                    .bg(theme.amber_bg)
                    .border_1()
                    .border_color(theme.amber_border)
                    .text_size(px(12.))
                    .text_color(theme.amber_ink)
                    .child(match w.file.as_deref().filter(|f| !f.is_empty()) {
                        Some(file) => format!("[{}] {} — {file}", w.kind, w.text),
                        None => format!("[{}] {}", w.kind, w.text),
                    }),
            );
        }
        body = body.child(warn_box);
    }

    // Check result
    if let Some(check) = &task.check_run {
        let mono = if cfg!(target_os = "macos") {
            "Menlo"
        } else if cfg!(target_os = "windows") {
            "Consolas"
        } else {
            "monospace"
        };
        let label = if check.ok {
            i18n::t(lang, "Check passed")
        } else {
            i18n::t(lang, "Check failed")
        };
        let code_suffix = check
            .code
            .map(|c| format!(" (exit {c})"))
            .unwrap_or_default();
        body = body.child(
            div()
                .flex()
                .flex_col()
                .gap(px(6.))
                .child(section_heading(i18n::t(lang, "Check result"), theme))
                .child(
                    div()
                        .p(px(10.))
                        .rounded(px(3.))
                        .bg(if check.ok {
                            theme.diff_add_bg
                        } else {
                            theme.rule_bg
                        })
                        .border_1()
                        .border_color(if check.ok {
                            theme.border_strong
                        } else {
                            theme.rule_border
                        })
                        .flex()
                        .flex_col()
                        .gap(px(6.))
                        .child(
                            div()
                                .text_size(px(12.5))
                                .font_weight(gpui::FontWeight::SEMIBOLD)
                                .text_color(if check.ok {
                                    theme.diff_add_fg
                                } else {
                                    theme.rule_red
                                })
                                .child(format!("{label}{code_suffix}")),
                        )
                        .when(!check.output.trim().is_empty(), |el| {
                            el.child(
                                div()
                                    .max_h(px(140.))
                                    .id("check-output-scroll")
                                    .overflow_y_scroll()
                                    .font_family(mono)
                                    .text_size(px(11.5))
                                    .text_color(theme.ink)
                                    .child(check.output.trim().to_string()),
                            )
                        }),
                ),
        );
    }

    // Diff section (virtualized)
    body = body.child(diff_view::render_diff_section(
        props.diff_rows,
        props.diff_file_offsets,
        props.diff_scroll,
        props.loading,
        props.diff_error,
        theme,
        lang,
    ));

    // Thread + message box
    let mut thread_box = div()
        .flex()
        .flex_col()
        .gap(px(8.))
        .child(section_heading(i18n::t(lang, "Thread"), theme));

    if task.thread.is_empty() && task.result.trim().is_empty() {
        thread_box = thread_box.child(
            div()
                .text_size(px(12.5))
                .text_color(theme.ink_muted)
                .child(i18n::t(lang, "No messages yet.")),
        );
    } else {
        for entry in &task.thread {
            let author = if entry.from == "human" {
                i18n::t(lang, "You").to_string()
            } else if entry.from == "system" {
                i18n::t(lang, "System").to_string()
            } else if !entry.by.is_empty() {
                vendor_label(&entry.by).to_string()
            } else {
                vendor_label(&entry.from).to_string()
            };
            let is_waiting = entry.state == "waiting";
            thread_box = thread_box.child(
                div()
                    .p(px(9.))
                    .rounded(px(3.))
                    .bg(if entry.from == "human" {
                        theme.bg_subtle
                    } else {
                        theme.bg_surface
                    })
                    .border_1()
                    .border_color(theme.border)
                    .flex()
                    .flex_col()
                    .gap(px(4.))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .when(entry.from != "human" && entry.from != "system", |el| {
                                el.child(vendor_dot(&entry.from, theme))
                            })
                            .child(
                                div()
                                    .text_size(px(11.5))
                                    .font_weight(gpui::FontWeight::SEMIBOLD)
                                    .text_color(theme.ink_muted)
                                    .child(author),
                            )
                            .when(is_waiting, |el| {
                                el.child(
                                    div()
                                        .text_size(px(11.))
                                        .text_color(theme.amber_ink)
                                        .child(i18n::t(lang, "Waiting to be delivered")),
                                )
                            }),
                    )
                    .child(
                        div()
                            .text_size(px(12.5))
                            .text_color(theme.ink)
                            .child(entry.text.clone()),
                    ),
            );
        }
        if !task.result.trim().is_empty() && task.thread.is_empty() {
            thread_box = thread_box.child(
                div()
                    .p(px(9.))
                    .rounded(px(3.))
                    .bg(theme.bg_surface)
                    .border_1()
                    .border_color(theme.border)
                    .text_size(px(12.5))
                    .text_color(theme.ink)
                    .child(task.result.trim().to_string()),
            );
        }
    }

    let tid_later = tid.clone();
    let tid_now = tid;
    let msg_later = props.message_input.clone();
    let msg_now = props.message_input.clone();
    let mut composer_row = div()
        .flex()
        .flex_wrap()
        .items_center()
        .gap(px(6.))
        .child(
            button(
                "act-say-later",
                i18n::t(lang, "Send later"),
                ButtonKind::Default,
                theme,
                props.busy,
            )
            .on_click(move |_, window, cx| {
                let text = msg_later.read(cx).text().trim().to_string();
                if !text.is_empty() {
                    msg_later.update(cx, |inp, cx| inp.clear(window, cx));
                    AppController::run_task_action(
                        tid_later.clone(),
                        true,
                        move |client, id| client.say_task(id, &text, false),
                        cx,
                    );
                }
            }),
        )
        .child(
            button(
                "act-say-now",
                i18n::t(lang, "Interrupt now"),
                ButtonKind::Primary,
                theme,
                props.busy,
            )
            .on_click(move |_, window, cx| {
                let text = msg_now.read(cx).text().trim().to_string();
                if !text.is_empty() {
                    msg_now.update(cx, |inp, cx| inp.clear(window, cx));
                    AppController::run_task_action(
                        tid_now.clone(),
                        true,
                        move |client, id| client.say_task(id, &text, true),
                        cx,
                    );
                }
            }),
        );

    if let Some(err) = props.thread_error {
        composer_row = composer_row.child(inline_error(i18n::t(lang, err), theme));
    }

    // The office takes messages only while a task can still act on them.
    if matches!(
        task.status.as_str(),
        "queued" | "running" | "checking" | "asking" | "review" | "failed"
    ) {
        thread_box = thread_box.child(props.message_input).child(composer_row);
    }

    body = body.child(thread_box);
    body.into_any_element()
}
