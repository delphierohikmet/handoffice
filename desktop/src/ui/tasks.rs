use crate::i18n;
use crate::model::{Task, TaskGroup, group_tasks};
use crate::state::AppController;
use crate::ui::task_detail::{TaskDetailProps, render_task_detail};
use crate::ui::{count_chip, status_text, vendor_dot};
use gpui::{AnyElement, Role, UniformListScrollHandle, div, prelude::*, px, uniform_list};

enum TaskListRow {
    Header { group: TaskGroup, count: usize },
    Item { task: Box<Task> },
}

pub fn render_tasks_view(
    tasks: &[Task],
    selected_task_id: Option<&str>,
    list_scroll: &UniformListScrollHandle,
    detail_props: TaskDetailProps<'_>,
) -> AnyElement {
    let theme = detail_props.theme;
    let lang = detail_props.lang;

    let mut rows = Vec::new();
    for (group, items) in group_tasks(tasks) {
        if items.is_empty() {
            continue;
        }
        rows.push(TaskListRow::Header {
            group,
            count: items.len(),
        });
        for t in items {
            rows.push(TaskListRow::Item {
                task: Box::new(t.clone()),
            });
        }
    }

    let left_pane = if rows.is_empty() {
        div()
            .w(px(290.))
            .flex_none()
            .h_full()
            .border_r_1()
            .border_color(theme.border)
            .bg(theme.bg_paper)
            .p(px(16.))
            .flex()
            .flex_col()
            .gap(px(6.))
            .child(
                div()
                    .text_size(px(13.5))
                    .font_weight(gpui::FontWeight::SEMIBOLD)
                    .text_color(theme.ink)
                    .child(i18n::t(lang, "No tasks yet")),
            )
            .child(
                div()
                    .text_size(px(12.5))
                    .text_color(theme.ink_muted)
                    .child(i18n::t(lang, "Create a task to assign work to an agent.")),
            )
            .into_any_element()
    } else {
        let selected_owned = selected_task_id.map(|s| s.to_string());
        let count = rows.len();
        let list = uniform_list("tasks-list", count, move |range, _window, _cx| {
            range
                .filter_map(|ix| {
                    let row = rows.get(ix)?;
                    Some(match row {
                        TaskListRow::Header { group, count } => div()
                            .id(("task-grp", ix))
                            .w_full()
                            .h(px(30.))
                            .px(px(12.))
                            .flex()
                            .items_center()
                            .justify_between()
                            .bg(theme.bg_surface)
                            .border_b_1()
                            .border_color(theme.border)
                            .text_size(px(11.5))
                            .font_weight(gpui::FontWeight::SEMIBOLD)
                            .text_color(theme.ink_subtle)
                            .child(i18n::t(lang, group.label_key()))
                            .child(count_chip(*count, theme))
                            .into_any_element(),
                        TaskListRow::Item { task } => {
                            let is_sel = selected_owned.as_deref() == Some(task.id.as_str());
                            let tid = task.id.clone();
                            let vendor_color = theme.vendor_color(task.display_vendor());
                            div()
                                .id(("task-item", ix))
                                .role(Role::ListItem)
                                .w_full()
                                .h(px(56.))
                                .px(px(12.))
                                .flex()
                                .flex_col()
                                .justify_center()
                                .gap(px(3.))
                                .bg(if is_sel {
                                    theme.bg_subtle
                                } else {
                                    theme.bg_paper
                                })
                                .border_b_1()
                                .border_color(theme.bg_subtle)
                                .relative()
                                .when(is_sel, |el| {
                                    el.child(
                                        div()
                                            .absolute()
                                            .left_0()
                                            .top_0()
                                            .bottom_0()
                                            .w(px(3.))
                                            .bg(vendor_color),
                                    )
                                })
                                .cursor_pointer()
                                .hover(move |s| s.bg(theme.bg_surface))
                                .on_click(move |_, _, cx| {
                                    AppController::select_task(tid.clone(), cx);
                                })
                                .child(
                                    div()
                                        .flex()
                                        .items_center()
                                        .gap(px(7.))
                                        .child(vendor_dot(task.display_vendor(), theme))
                                        .child(
                                            div()
                                                .flex_1()
                                                .min_w_0()
                                                .truncate()
                                                .text_size(px(13.))
                                                .font_weight(gpui::FontWeight::SEMIBOLD)
                                                .text_color(theme.ink)
                                                .child(task.display_title().to_string()),
                                        ),
                                )
                                .child(
                                    div()
                                        .flex()
                                        .items_center()
                                        .justify_between()
                                        .gap(px(6.))
                                        .pl(px(16.))
                                        .child(
                                            div()
                                                .truncate()
                                                .text_size(px(11.5))
                                                .text_color(theme.ink_subtle)
                                                .child(if task.project.is_empty() {
                                                    task.display_vendor().to_string()
                                                } else {
                                                    task.project.clone()
                                                }),
                                        )
                                        .child(status_text(
                                            i18n::t(lang, &task.status),
                                            &task.status,
                                            theme,
                                        )),
                                )
                                .into_any_element()
                        }
                    })
                })
                .collect::<Vec<_>>()
        })
        .track_scroll(list_scroll)
        .size_full();

        div()
            .w(px(290.))
            .flex_none()
            .h_full()
            .border_r_1()
            .border_color(theme.border)
            .bg(theme.bg_paper)
            .child(list)
            .into_any_element()
    };

    div()
        .size_full()
        .flex()
        .flex_row()
        .min_h_0()
        .child(left_pane)
        .child(
            div()
                .flex_1()
                .min_w_0()
                .h_full()
                .bg(theme.bg_paper)
                .child(render_task_detail(detail_props)),
        )
        .into_any_element()
}
