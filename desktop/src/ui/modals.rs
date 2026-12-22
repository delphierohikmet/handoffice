use crate::i18n::{self, Lang};
use crate::model::{Folder, NewTaskInput};
use crate::state::{AppController, ModalKind};
use crate::theme::Theme;
use crate::ui::text_input::TextInput;
use crate::ui::{ButtonKind, button, inline_error, vendor_dot, vendor_label};
use gpui::{AnyElement, Entity, PathPromptOptions, Role, SharedString, div, prelude::*, px};

pub struct NewTaskModalProps<'a> {
    pub prompt_input: Entity<TextInput>,
    pub folders: &'a [Folder],
    pub selected_folder: &'a str,
    pub runnable_vendors: &'a [String],
    pub selected_vendor: &'a str,
    pub error: Option<&'a str>,
    pub busy: bool,
    pub theme: Theme,
    pub lang: Lang,
}

pub fn render_new_task_modal(
    props: NewTaskModalProps<'_>,
    on_select_folder: impl Fn(String, &mut gpui::App) + Clone + 'static,
    on_select_vendor: impl Fn(String, &mut gpui::App) + Clone + 'static,
) -> AnyElement {
    let theme = props.theme;
    let lang = props.lang;
    let no_runnable = props.runnable_vendors.is_empty();

    let mut folder_list = div().flex().flex_wrap().gap(px(6.));
    for (ix, f) in props.folders.iter().enumerate() {
        let selected = props.selected_folder == f.path;
        let path_val = f.path.clone();
        let cb = on_select_folder.clone();
        let label = if f.name.trim().is_empty() {
            f.path.clone()
        } else {
            f.name.clone()
        };
        folder_list = folder_list.child(
            div()
                .id(("nt-folder", ix))
                .px(px(8.))
                .py(px(4.))
                .rounded(px(3.))
                .bg(if selected {
                    theme.ink
                } else {
                    theme.bg_surface
                })
                .border_1()
                .border_color(if selected { theme.ink } else { theme.border })
                .text_size(px(12.))
                .text_color(if selected {
                    theme.primary_text_on_ink()
                } else {
                    theme.ink
                })
                .tab_stop(true)
                .focus_visible(move |s| s.border_1().border_color(theme.ink))
                .cursor_pointer()
                .on_click(move |_, _, cx| {
                    cb(path_val.clone(), cx);
                })
                .child(label),
        );
    }

    let browse_cb = on_select_folder;
    let browse_btn = button(
        "nt-browse-folder",
        i18n::t(lang, "Choose folder..."),
        ButtonKind::Default,
        theme,
        false,
    )
    .on_click(move |_, _, cx| {
        let rx = cx.prompt_for_paths(PathPromptOptions {
            files: false,
            directories: true,
            multiple: false,
            prompt: Some("Select project folder".into()),
        });
        let cb = browse_cb.clone();
        cx.spawn(async move |cx| {
            if let Ok(Ok(Some(paths))) = rx.await
                && let Some(first) = paths.into_iter().next()
            {
                let chosen = first.to_string_lossy().to_string();
                cx.update(|cx| cb(chosen, cx));
            }
        })
        .detach();
    });

    let mut vendor_list = div().flex().flex_wrap().gap(px(6.));
    for (ix, v) in props.runnable_vendors.iter().enumerate() {
        let selected = props.selected_vendor == *v;
        let v_val = v.clone();
        let cb = on_select_vendor.clone();
        vendor_list = vendor_list.child(
            div()
                .id(("nt-vendor", ix))
                .role(Role::RadioButton)
                .aria_label(SharedString::from(vendor_label(v).to_string()))
                .px(px(9.))
                .py(px(5.))
                .rounded(px(3.))
                .bg(if selected {
                    theme.bg_subtle
                } else {
                    theme.bg_paper
                })
                .border_1()
                .border_color(if selected { theme.ink } else { theme.border })
                .flex()
                .items_center()
                .gap(px(6.))
                .text_size(px(12.5))
                .font_weight(if selected {
                    gpui::FontWeight::SEMIBOLD
                } else {
                    gpui::FontWeight::NORMAL
                })
                .text_color(theme.ink)
                .tab_stop(true)
                .focus_visible(move |s| s.border_1().border_color(theme.ink))
                .cursor_pointer()
                .on_click(move |_, _, cx| {
                    cb(v_val.clone(), cx);
                })
                .child(vendor_dot(v, theme))
                .child(vendor_label(v).to_string()),
        );
    }

    let prompt_start = props.prompt_input.clone();
    let folder_start = props.selected_folder.to_string();
    let vendor_start = props.selected_vendor.to_string();

    let prompt_save = props.prompt_input.clone();
    let folder_save = props.selected_folder.to_string();
    let vendor_save = props.selected_vendor.to_string();

    let card = div()
        .id("new-task-dialog")
        .role(Role::Dialog)
        .aria_label(SharedString::from(i18n::t(lang, "New task")))
        .w(px(540.))
        .max_w_full()
        .p(px(20.))
        .rounded(px(5.))
        .bg(theme.bg_paper)
        .border_1()
        .border_color(theme.border_strong)
        .flex()
        .flex_col()
        .gap(px(14.))
        .on_click(|_, _, cx| {
            cx.stop_propagation();
        })
        .child(
            div()
                .flex()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .text_size(px(16.))
                        .font_weight(gpui::FontWeight::BOLD)
                        .text_color(theme.ink)
                        .child(i18n::t(lang, "New task")),
                )
                .child(
                    button(
                        "nt-close",
                        i18n::t(lang, "Close"),
                        ButtonKind::Quiet,
                        theme,
                        false,
                    )
                    .on_click(|_, _, cx| {
                        let ctrl = cx.global_mut::<AppController>();
                        ctrl.modal = ModalKind::None;
                        ctrl.new_task_error = None;
                        AppController::notify_view(cx);
                    }),
                ),
        )
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(6.))
                .child(
                    div()
                        .text_size(px(12.))
                        .font_weight(gpui::FontWeight::SEMIBOLD)
                        .text_color(theme.ink_muted)
                        .child(i18n::t(lang, "What should the agent do?")),
                )
                .child(props.prompt_input),
        )
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(6.))
                .child(
                    div()
                        .flex()
                        .items_center()
                        .justify_between()
                        .child(
                            div()
                                .text_size(px(12.))
                                .font_weight(gpui::FontWeight::SEMIBOLD)
                                .text_color(theme.ink_muted)
                                .child(i18n::t(lang, "Folder")),
                        )
                        .child(browse_btn),
                )
                .when(!props.selected_folder.is_empty(), |el| {
                    el.child(
                        div()
                            .text_size(px(12.))
                            .text_color(theme.ink)
                            .truncate()
                            .child(props.selected_folder.to_string()),
                    )
                })
                .when(!props.folders.is_empty(), |el| el.child(folder_list)),
        )
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(6.))
                .child(
                    div()
                        .text_size(px(12.))
                        .font_weight(gpui::FontWeight::SEMIBOLD)
                        .text_color(theme.ink_muted)
                        .child(i18n::t(lang, "Agent")),
                )
                .when(no_runnable, |el| {
                    el.child(
                        div()
                            .p(px(8.))
                            .rounded(px(3.))
                            .bg(theme.bg_surface)
                            .border_1()
                            .border_color(theme.border)
                            .text_size(px(12.))
                            .text_color(theme.ink_muted)
                            .child(format!(
                                "{} {}",
                                i18n::t(lang, "No runnable agents found."),
                                i18n::t(
                                    lang,
                                    "Install a supported agent CLI and restart Handoffice."
                                )
                            )),
                    )
                })
                .when(!no_runnable, |el| el.child(vendor_list)),
        )
        .child(
            div()
                .flex()
                .flex_wrap()
                .items_center()
                .gap(px(8.))
                .child(
                    button(
                        "nt-start",
                        i18n::t(lang, "Start"),
                        ButtonKind::Primary,
                        theme,
                        props.busy || no_runnable,
                    )
                    .on_click(move |_, _, cx| {
                        let prompt = prompt_start.read(cx).text().trim().to_string();
                        submit_new_task(prompt, &folder_start, &vendor_start, true, cx);
                    }),
                )
                .child(
                    button(
                        "nt-save",
                        i18n::t(lang, "Save for later"),
                        ButtonKind::Default,
                        theme,
                        props.busy || no_runnable,
                    )
                    .on_click(move |_, _, cx| {
                        let prompt = prompt_save.read(cx).text().trim().to_string();
                        submit_new_task(prompt, &folder_save, &vendor_save, false, cx);
                    }),
                )
                .when_some(props.error, |el, err| {
                    el.child(inline_error(i18n::t(lang, err), theme))
                }),
        );

    div()
        .id("modal-backdrop")
        .absolute()
        .inset_0()
        .bg(theme.overlay)
        .flex()
        .items_center()
        .justify_center()
        .p(px(20.))
        .on_click(|_, _, cx| {
            let ctrl = cx.global_mut::<AppController>();
            ctrl.modal = ModalKind::None;
            ctrl.new_task_error = None;
            AppController::notify_view(cx);
        })
        .child(card)
        .into_any_element()
}

fn submit_new_task(prompt: String, folder: &str, vendor: &str, queue: bool, cx: &mut gpui::App) {
    if prompt.is_empty() {
        let ctrl = cx.global_mut::<AppController>();
        ctrl.new_task_error = Some("Describe the task before starting.".into());
        AppController::notify_view(cx);
        return;
    }
    if folder.trim().is_empty() {
        let ctrl = cx.global_mut::<AppController>();
        ctrl.new_task_error = Some("Select a folder first.".into());
        AppController::notify_view(cx);
        return;
    }
    if vendor.trim().is_empty() {
        let ctrl = cx.global_mut::<AppController>();
        ctrl.new_task_error = Some("Select an agent first.".into());
        AppController::notify_view(cx);
        return;
    }
    let first_line = prompt.lines().next().unwrap_or(&prompt).trim();
    let title: String = first_line.chars().take(72).collect();
    AppController::create_task(
        NewTaskInput {
            title,
            prompt,
            cwd: folder.trim().to_string(),
            vendor: vendor.trim().to_string(),
            queue,
        },
        cx,
    );
}

/// Asks before something that stops the office while tasks are running.
fn render_stop_modal(
    theme: Theme,
    lang: Lang,
    text: &'static str,
    confirm: &'static str,
    on_confirm: fn(&mut gpui::App),
) -> AnyElement {
    div()
        .id("quit-backdrop")
        .absolute()
        .inset_0()
        .bg(theme.overlay)
        .flex()
        .items_center()
        .justify_center()
        .p(px(20.))
        .child(
            div()
                .id("quit-dialog")
                .role(Role::Dialog)
                .aria_label(SharedString::from(i18n::t(
                    lang,
                    "Agents are still running",
                )))
                .w(px(420.))
                .max_w_full()
                .p(px(20.))
                .rounded(px(5.))
                .bg(theme.bg_paper)
                .border_1()
                .border_color(theme.border_strong)
                .flex()
                .flex_col()
                .gap(px(12.))
                .child(
                    div()
                        .text_size(px(15.5))
                        .font_weight(gpui::FontWeight::BOLD)
                        .text_color(theme.ink)
                        .child(i18n::t(lang, "Agents are still running")),
                )
                .child(
                    div()
                        .text_size(px(13.))
                        .text_color(theme.ink_muted)
                        .child(i18n::t(lang, text)),
                )
                .child(
                    div()
                        .flex()
                        .justify_end()
                        .gap(px(8.))
                        .child(
                            button(
                                "quit-cancel",
                                i18n::t(lang, "Keep running"),
                                ButtonKind::Default,
                                theme,
                                false,
                            )
                            .on_click(|_, _, cx| {
                                let ctrl = cx.global_mut::<AppController>();
                                ctrl.modal = ModalKind::None;
                                AppController::notify_view(cx);
                            }),
                        )
                        .child(
                            button(
                                "quit-confirm",
                                i18n::t(lang, confirm),
                                ButtonKind::Danger,
                                theme,
                                false,
                            )
                            .on_click(move |_, _, cx| on_confirm(cx)),
                        ),
                ),
        )
        .into_any_element()
}

pub fn render_quit_modal(theme: Theme, lang: Lang) -> AnyElement {
    render_stop_modal(
        theme,
        lang,
        "Closing now will stop the local office while work is in progress.",
        "Quit anyway",
        |cx| {
            cx.global_mut::<AppController>().force_quit = true;
            cx.quit();
        },
    )
}

pub fn render_lan_modal(theme: Theme, lang: Lang) -> AnyElement {
    render_stop_modal(
        theme,
        lang,
        "Changing phone access restarts the office and stops the tasks that are running.",
        "Restart anyway",
        AppController::toggle_lan,
    )
}
