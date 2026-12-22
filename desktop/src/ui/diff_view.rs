use crate::i18n::{self, Lang};
use crate::model::DiffRow;
use crate::theme::Theme;
use gpui::{
    AnyElement, ScrollStrategy, UniformListScrollHandle, div, prelude::*, px, uniform_list,
};

pub fn render_diff_section(
    rows: Vec<DiffRow>,
    file_offsets: &[(String, usize)],
    scroll_handle: &UniformListScrollHandle,
    loading: bool,
    error: Option<&str>,
    theme: Theme,
    lang: Lang,
) -> AnyElement {
    let header = div()
        .flex()
        .items_center()
        .justify_between()
        .gap_2()
        .child(super::section_heading(
            i18n::t(lang, "Changed files"),
            theme,
        ))
        .when(!file_offsets.is_empty(), |el| {
            el.child(super::count_chip(file_offsets.len(), theme))
        });

    if loading && rows.is_empty() {
        return div()
            .flex()
            .flex_col()
            .gap_2()
            .child(header)
            .child(
                div()
                    .text_size(px(12.5))
                    .text_color(theme.ink_muted)
                    .child(i18n::t(lang, "Loading task details...")),
            )
            .into_any_element();
    }

    if let Some(err) = error {
        return div()
            .flex()
            .flex_col()
            .gap_2()
            .child(header)
            .child(super::inline_error(i18n::t(lang, err), theme))
            .into_any_element();
    }

    if rows.is_empty() {
        return div()
            .flex()
            .flex_col()
            .gap_2()
            .child(header)
            .child(
                div()
                    .text_size(px(12.5))
                    .text_color(theme.ink_muted)
                    .child(i18n::t(lang, "No file changes.")),
            )
            .into_any_element();
    }

    let file_jump_bar =
        div()
            .flex()
            .flex_wrap()
            .gap_1()
            .children(file_offsets.iter().enumerate().map(|(ix, (path, row_ix))| {
                let handle = scroll_handle.clone();
                let target = *row_ix;
                let short = path.rsplit(['/', '\\']).next().unwrap_or(path.as_str());
                div()
                    .id(("diff-file-jump", ix))
                    .px(px(7.))
                    .py(px(3.))
                    .rounded(px(3.))
                    .bg(theme.bg_surface)
                    .border_1()
                    .border_color(theme.border)
                    .text_size(px(11.5))
                    .text_color(theme.ink_muted)
                    .cursor_pointer()
                    .hover(move |s| s.bg(theme.bg_subtle).text_color(theme.ink))
                    .on_click(move |_, _, _| {
                        handle.scroll_to_item(target, ScrollStrategy::Top);
                    })
                    .child(short.to_string())
            }));

    let count = rows.len();
    let list_el = uniform_list("task-diff-list", count, move |range, _window, _cx| {
        range
            .filter_map(|ix| {
                let row = rows.get(ix)?;
                Some(render_diff_row(ix, row, theme, lang))
            })
            .collect::<Vec<_>>()
    })
    .track_scroll(scroll_handle)
    .w_full()
    .h(px((count as f32 * 22.).min(360.)));

    div()
        .flex()
        .flex_col()
        .gap_2()
        .child(header)
        .child(file_jump_bar)
        .child(
            div()
                .w_full()
                .rounded(px(3.))
                .border_1()
                .border_color(theme.border)
                .bg(theme.bg_paper)
                .overflow_hidden()
                .child(list_el),
        )
        .into_any_element()
}

fn format_ln(ln: Option<usize>) -> String {
    match ln {
        Some(n) => format!("{n:>4}"),
        None => "    ".to_string(),
    }
}

fn render_diff_row(ix: usize, row: &DiffRow, theme: Theme, lang: Lang) -> AnyElement {
    let mono = if cfg!(target_os = "macos") {
        "Menlo"
    } else if cfg!(target_os = "windows") {
        "Consolas"
    } else {
        "monospace"
    };

    match row {
        DiffRow::FileHeader {
            path,
            status,
            added,
            removed,
        } => div()
            .id(("diff-row", ix))
            .w_full()
            .h(px(22.))
            .px(px(8.))
            .flex()
            .items_center()
            .justify_between()
            .bg(theme.bg_subtle)
            .border_b_1()
            .border_color(theme.border)
            .text_size(px(12.))
            .font_weight(gpui::FontWeight::SEMIBOLD)
            .text_color(theme.ink)
            .child(
                div()
                    .truncate()
                    .child(format!("{path}  ({})", i18n::t(lang, status))),
            )
            .child(
                div()
                    .flex_none()
                    .flex()
                    .gap_2()
                    .text_size(px(11.5))
                    .child(
                        div()
                            .text_color(theme.diff_add_fg)
                            .child(format!("+{added}")),
                    )
                    .child(
                        div()
                            .text_color(theme.diff_del_fg)
                            .child(format!("-{removed}")),
                    ),
            )
            .into_any_element(),
        DiffRow::HunkHeader { text } => div()
            .id(("diff-row", ix))
            .w_full()
            .h(px(22.))
            .px(px(8.))
            .flex()
            .items_center()
            .bg(theme.diff_hunk_bg)
            .font_family(mono)
            .text_size(px(11.5))
            .text_color(theme.diff_hunk_fg)
            .whitespace_nowrap()
            .child(text.clone())
            .into_any_element(),
        DiffRow::Added { new_line, text } => div()
            .id(("diff-row", ix))
            .w_full()
            .h(px(22.))
            .flex()
            .items_center()
            .bg(theme.diff_add_bg)
            .font_family(mono)
            .text_size(px(11.5))
            .text_color(theme.diff_add_fg)
            .whitespace_nowrap()
            .child(
                div()
                    .w(px(76.))
                    .flex_none()
                    .px(px(6.))
                    .text_color(theme.ink_subtle)
                    .child(format!("     {}", format_ln(*new_line))),
            )
            .child(div().w(px(14.)).flex_none().child("+"))
            .child(div().flex_1().truncate().child(text.clone()))
            .into_any_element(),
        DiffRow::Removed { old_line, text } => div()
            .id(("diff-row", ix))
            .w_full()
            .h(px(22.))
            .flex()
            .items_center()
            .bg(theme.diff_del_bg)
            .font_family(mono)
            .text_size(px(11.5))
            .text_color(theme.diff_del_fg)
            .whitespace_nowrap()
            .child(
                div()
                    .w(px(76.))
                    .flex_none()
                    .px(px(6.))
                    .text_color(theme.ink_subtle)
                    .child(format!("{}     ", format_ln(*old_line))),
            )
            .child(div().w(px(14.)).flex_none().child("-"))
            .child(div().flex_1().truncate().child(text.clone()))
            .into_any_element(),
        DiffRow::Context {
            old_line,
            new_line,
            text,
        } => div()
            .id(("diff-row", ix))
            .w_full()
            .h(px(22.))
            .flex()
            .items_center()
            .bg(theme.bg_paper)
            .font_family(mono)
            .text_size(px(11.5))
            .text_color(theme.ink)
            .whitespace_nowrap()
            .child(
                div()
                    .w(px(76.))
                    .flex_none()
                    .px(px(6.))
                    .text_color(theme.ink_subtle)
                    .child(format!("{} {}", format_ln(*old_line), format_ln(*new_line))),
            )
            .child(div().w(px(14.)).flex_none().child(" "))
            .child(div().flex_1().truncate().child(text.clone()))
            .into_any_element(),
        DiffRow::Notice { text } => div()
            .id(("diff-row", ix))
            .w_full()
            .h(px(22.))
            .px(px(8.))
            .flex()
            .items_center()
            .bg(theme.bg_surface)
            .text_size(px(11.5))
            .text_color(theme.ink_muted)
            .child(i18n::t(lang, text).to_string())
            .into_any_element(),
    }
}
