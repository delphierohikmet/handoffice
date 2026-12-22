pub mod app_view;
pub mod diff_view;
pub mod modals;
pub mod needs_you;
pub mod office_view;
pub mod task_detail;
pub mod tasks;
pub mod text_input;

use crate::theme::Theme;
use gpui::{Div, ElementId, Role, SharedString, Stateful, div, prelude::*, px};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ButtonKind {
    Default,
    Primary,
    Quiet,
    Danger,
    Amber,
}

pub fn button(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    kind: ButtonKind,
    theme: Theme,
    disabled: bool,
) -> Stateful<Div> {
    let label: SharedString = label.into();
    let (bg, border, fg, hover_bg) = match kind {
        ButtonKind::Default => (theme.bg_paper, theme.border, theme.ink, theme.bg_subtle),
        ButtonKind::Primary => (
            theme.ink,
            theme.ink,
            theme.primary_text_on_ink(),
            theme.ink_muted,
        ),
        ButtonKind::Quiet => (
            gpui::rgba(0x00000000),
            gpui::rgba(0x00000000),
            theme.ink_muted,
            theme.bg_subtle,
        ),
        ButtonKind::Danger => (
            theme.rule_bg,
            theme.rule_border,
            theme.rule_red,
            theme.bg_subtle,
        ),
        ButtonKind::Amber => (
            theme.amber_bg,
            theme.amber_border,
            theme.amber_ink,
            theme.bg_subtle,
        ),
    };

    div()
        .id(id)
        .role(Role::Button)
        .aria_label(label.clone())
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .h(px(30.))
        .px(px(11.))
        .rounded(px(3.))
        .bg(bg)
        .border_1()
        .border_color(border)
        .text_size(px(12.5))
        .font_weight(gpui::FontWeight::MEDIUM)
        .text_color(fg)
        .whitespace_nowrap()
        .when(!disabled, |el| {
            el.tab_stop(true)
                .cursor_pointer()
                .hover(move |s| s.bg(hover_bg))
                .focus_visible(move |s| s.border_2().border_color(theme.ink))
        })
        .when(disabled, |el| el.opacity(0.55))
        .child(label)
}

/// The name people know an agent by. Agents added by plugins keep their own.
pub fn vendor_label(vendor: &str) -> &str {
    match vendor {
        "claude" => "Claude Code",
        "codex" => "Codex",
        "antigravity" => "Antigravity",
        "gemini" => "Gemini CLI",
        "opencode" => "OpenCode",
        "cursor" => "Cursor",
        "copilot" => "Copilot CLI",
        "aider" => "Aider",
        other => other,
    }
}

pub fn vendor_dot(vendor: &str, theme: Theme) -> Div {
    div()
        .size(px(9.))
        .flex_none()
        .rounded(px(2.))
        .bg(theme.vendor_color(vendor))
}

/// Compact geometric folder mark matching the web app wordmark (no emoji or external image).
pub fn folder_mark(theme: Theme) -> Div {
    div()
        .relative()
        .w(px(20.))
        .h(px(16.))
        .flex_none()
        .child(
            div()
                .absolute()
                .top(px(0.))
                .left(px(0.))
                .w(px(9.))
                .h(px(4.))
                .rounded_tl(px(2.))
                .rounded_tr(px(2.))
                .bg(theme.amber)
                .border_t_1()
                .border_l_1()
                .border_r_1()
                .border_color(theme.ink),
        )
        .child(
            div()
                .absolute()
                .top(px(3.))
                .left(px(0.))
                .w(px(20.))
                .h(px(13.))
                .rounded(px(2.))
                .bg(theme.amber)
                .border_1()
                .border_color(theme.ink)
                .child(div().mt(px(3.)).w_full().h(px(1.)).bg(theme.ink)),
        )
}

pub fn inline_error(msg: &str, theme: Theme) -> gpui::AnyElement {
    div()
        .id(SharedString::from(format!("alert-{msg}")))
        .role(Role::Alert)
        .aria_label(SharedString::from(msg.to_string()))
        .px(px(8.))
        .py(px(4.))
        .rounded(px(3.))
        .bg(theme.rule_bg)
        .border_1()
        .border_color(theme.rule_border)
        .text_size(px(12.))
        .text_color(theme.rule_red)
        .child(msg.to_string())
        .into_any_element()
}

pub fn status_text(label: &str, status: &str, theme: Theme) -> Div {
    div()
        .text_size(px(12.))
        .font_weight(gpui::FontWeight::SEMIBOLD)
        .text_color(theme.status_color(status))
        .whitespace_nowrap()
        .child(label.to_string())
}

pub fn section_heading(text: impl Into<SharedString>, theme: Theme) -> gpui::AnyElement {
    let label: SharedString = text.into();
    div()
        .id(SharedString::from(format!("hdr-{label}")))
        .role(Role::Heading)
        .aria_level(2)
        .aria_label(label.clone())
        .text_size(px(12.))
        .font_weight(gpui::FontWeight::SEMIBOLD)
        .text_color(theme.ink_subtle)
        .child(label)
        .into_any_element()
}

pub fn count_chip(count: usize, theme: Theme) -> Div {
    div()
        .px(px(5.))
        .py(px(1.))
        .rounded(px(3.))
        .bg(theme.bg_subtle)
        .text_size(px(11.5))
        .text_color(theme.ink_muted)
        .child(count.to_string())
}
