use crate::i18n::{self, Lang};
use crate::model::{OfficeState, Question, Task};
use crate::state::AppController;
use crate::theme::Theme;
use crate::ui::text_input::TextInput;
use crate::ui::{
    ButtonKind, button, count_chip, inline_error, section_heading, status_text, vendor_dot,
    vendor_label,
};
use gpui::{AnyElement, Entity, Role, SharedString, div, prelude::*, px};
use std::collections::HashMap;

pub fn render_needs_you(
    state: &OfficeState,
    question_inputs: &HashMap<String, Entity<TextInput>>,
    question_errors: &HashMap<String, String>,
    theme: Theme,
    lang: Lang,
) -> AnyElement {
    let open_questions: Vec<&Question> = state.questions.iter().filter(|q| q.is_open()).collect();
    let review_tasks: Vec<&Task> = state
        .tasks
        .iter()
        .filter(|t| t.status == "review")
        .collect();
    let failed_tasks: Vec<&Task> = state
        .tasks
        .iter()
        .filter(|t| t.status == "failed")
        .collect();

    if open_questions.is_empty() && review_tasks.is_empty() && failed_tasks.is_empty() {
        return div()
            .size_full()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .gap_2()
            .p_6()
            .child(
                div()
                    .text_size(px(15.))
                    .font_weight(gpui::FontWeight::SEMIBOLD)
                    .text_color(theme.ink)
                    .child(i18n::t(lang, "Nothing waiting for you")),
            )
            .child(
                div()
                    .text_size(px(13.))
                    .text_color(theme.ink_muted)
                    .child(i18n::t(
                        lang,
                        "Questions, tasks ready for review, and failures will appear here.",
                    )),
            )
            .into_any_element();
    }

    let mut content = div()
        .id("needs-you-scroll")
        .size_full()
        .overflow_y_scroll()
        .p(px(18.))
        .flex()
        .flex_col()
        .gap(px(20.));

    if !open_questions.is_empty() {
        let mut group = div().flex().flex_col().gap(px(8.)).child(
            div()
                .flex()
                .items_center()
                .gap_2()
                .child(section_heading(i18n::t(lang, "Open questions"), theme))
                .child(count_chip(open_questions.len(), theme)),
        );

        for (ix, q) in open_questions.iter().enumerate() {
            let input = question_inputs.get(&q.id).cloned();
            let err = question_errors.get(&q.id).map(|s| s.as_str());
            group = group.child(render_question_card(ix, q, input, err, theme, lang));
        }
        content = content.child(group);
    }

    if !review_tasks.is_empty() {
        let mut group = div().flex().flex_col().gap(px(8.)).child(
            div()
                .flex()
                .items_center()
                .gap_2()
                .child(section_heading(i18n::t(lang, "In review"), theme))
                .child(count_chip(review_tasks.len(), theme)),
        );

        for (ix, t) in review_tasks.iter().enumerate() {
            group = group.child(render_task_card(ix, "review", t, theme, lang));
        }
        content = content.child(group);
    }

    if !failed_tasks.is_empty() {
        let mut group = div().flex().flex_col().gap(px(8.)).child(
            div()
                .flex()
                .items_center()
                .gap_2()
                .child(section_heading(i18n::t(lang, "Failed"), theme))
                .child(count_chip(failed_tasks.len(), theme)),
        );

        for (ix, t) in failed_tasks.iter().enumerate() {
            group = group.child(render_task_card(ix, "failed", t, theme, lang));
        }
        content = content.child(group);
    }

    content.into_any_element()
}

fn render_question_card(
    ix: usize,
    q: &Question,
    input: Option<Entity<TextInput>>,
    error: Option<&str>,
    theme: Theme,
    lang: Lang,
) -> AnyElement {
    let qid = q.id.clone();
    let mut card = div()
        .id(("question-card", ix))
        .role(Role::ListItem)
        .aria_label(SharedString::from(q.text.clone()))
        .p(px(14.))
        .rounded(px(4.))
        .bg(theme.bg_paper)
        .border_1()
        .border_color(theme.border)
        .flex()
        .flex_col()
        .gap(px(10.))
        .child(
            div()
                .flex()
                .items_center()
                .gap_2()
                .child(vendor_dot(&q.vendor, theme))
                .child(
                    div()
                        .text_size(px(12.))
                        .font_weight(gpui::FontWeight::SEMIBOLD)
                        .text_color(theme.ink)
                        .child(if q.project.is_empty() {
                            vendor_label(&q.vendor).to_string()
                        } else {
                            format!("{} · {}", vendor_label(&q.vendor), q.project)
                        }),
                )
                .when_some(q.task_id.clone(), |el, tid| {
                    el.child(
                        div()
                            .id(("q-open-task", ix))
                            .ml_auto()
                            .text_size(px(12.))
                            .text_color(theme.ink_muted)
                            .cursor_pointer()
                            .hover(move |s| s.text_color(theme.ink))
                            .on_click(move |_, _, cx| {
                                AppController::select_task(tid.clone(), cx);
                            })
                            .child(i18n::t(lang, "Open")),
                    )
                }),
        )
        .child(
            div()
                .text_size(px(13.5))
                .text_color(theme.ink)
                .child(q.text.clone()),
        );

    if !q.options.is_empty() {
        let mut opts = div().flex().flex_wrap().gap(px(6.));
        for (ox, opt) in q.options.iter().enumerate() {
            let qid_opt = qid.clone();
            let opt_val = opt.clone();
            opts = opts.child(
                button(
                    SharedString::from(format!("q-opt-{ix}-{ox}")),
                    opt.clone(),
                    ButtonKind::Default,
                    theme,
                    false,
                )
                .on_click(move |_, _, cx| {
                    AppController::answer_question(qid_opt.clone(), opt_val.clone(), cx);
                }),
            );
        }
        card = card.child(opts);
    }

    if let Some(input_entity) = input {
        let qid_send = qid.clone();
        let input_for_send = input_entity.clone();
        let mut row = div()
            .flex()
            .items_center()
            .gap(px(8.))
            .child(div().flex_1().min_w_0().child(input_entity))
            .child(
                button(
                    ("q-answer-btn", ix),
                    i18n::t(lang, "Answer"),
                    ButtonKind::Primary,
                    theme,
                    false,
                )
                .on_click(move |_, window, cx| {
                    let text = input_for_send.read(cx).text().to_string();
                    if !text.trim().is_empty() {
                        input_for_send.update(cx, |inp, cx| inp.clear(window, cx));
                        AppController::answer_question(qid_send.clone(), text, cx);
                    }
                }),
            );
        if let Some(err) = error {
            row = row.child(inline_error(i18n::t(lang, err), theme));
        }
        card = card.child(row);
    } else if let Some(err) = error {
        card = card.child(inline_error(i18n::t(lang, err), theme));
    }

    card.into_any_element()
}

fn render_task_card(ix: usize, prefix: &str, task: &Task, theme: Theme, lang: Lang) -> AnyElement {
    let tid = task.id.clone();
    let tid_retry = task.id.clone();
    let is_failed = task.status == "failed";

    div()
        .id(SharedString::from(format!("ny-task-{prefix}-{ix}")))
        .role(Role::ListItem)
        .aria_label(SharedString::from(task.display_title().to_string()))
        .p(px(12.))
        .rounded(px(4.))
        .bg(theme.bg_paper)
        .border_1()
        .border_color(if is_failed {
            theme.rule_border
        } else {
            theme.border
        })
        .flex()
        .flex_col()
        .gap(px(6.))
        .tab_stop(true)
        .focus_visible(move |s| s.border_1().border_color(theme.ink))
        .cursor_pointer()
        .hover(move |s| s.bg(theme.bg_surface))
        .on_click(move |_, _, cx| {
            AppController::select_task(tid.clone(), cx);
        })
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
                        .truncate()
                        .text_size(px(13.5))
                        .font_weight(gpui::FontWeight::SEMIBOLD)
                        .text_color(theme.ink)
                        .child(task.display_title().to_string()),
                )
                .child(status_text(
                    i18n::t(lang, &task.status),
                    &task.status,
                    theme,
                )),
        )
        .child(
            div()
                .flex()
                .items_center()
                .justify_between()
                .gap_2()
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(10.))
                        .text_size(px(12.))
                        .text_color(theme.ink_muted)
                        .child(if task.project.is_empty() {
                            vendor_label(task.display_vendor()).to_string()
                        } else {
                            format!("{} · {}", vendor_label(task.display_vendor()), task.project)
                        })
                        .when_some(task.changes.as_ref(), |el, ch| {
                            el.child(format!("+{} -{}", ch.added, ch.removed))
                        })
                        .when(!task.warnings.is_empty(), |el| {
                            el.child(div().text_color(theme.amber_ink).child(format!(
                                "{} {}",
                                task.warnings.len(),
                                i18n::t(lang, "Warnings")
                            )))
                        }),
                )
                .when(is_failed, |el| {
                    el.child(
                        button(
                            SharedString::from(format!("ny-retry-{ix}")),
                            i18n::t(lang, "Retry"),
                            ButtonKind::Default,
                            theme,
                            false,
                        )
                        .on_click(move |_, _, cx| {
                            cx.stop_propagation();
                            AppController::run_task_action(
                                tid_retry.clone(),
                                false,
                                |client, id| client.retry_task(id),
                                cx,
                            );
                        }),
                    )
                }),
        )
        .when(!task.reason.is_empty() && is_failed, |el| {
            el.child(
                div()
                    .text_size(px(12.))
                    .text_color(theme.rule_red)
                    .child(task.reason.clone()),
            )
        })
        .into_any_element()
}
