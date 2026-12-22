use crate::i18n::{self, Lang};
use crate::model::Agent;
use crate::theme::Theme;
use crate::ui::{count_chip, section_heading, status_text, vendor_dot, vendor_label};
use gpui::{AnyElement, Role, div, prelude::*, px};

pub fn render_office_view(agents: &[Agent], theme: Theme, lang: Lang) -> AnyElement {
    if agents.is_empty() {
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
                    .child(i18n::t(lang, "No agents active")),
            )
            .child(
                div()
                    .text_size(px(13.))
                    .text_color(theme.ink_muted)
                    .child(i18n::t(
                        lang,
                        "Agents working on your projects will appear here.",
                    )),
            )
            .into_any_element();
    }

    let mut list = div()
        .id("office-agents-scroll")
        .size_full()
        .overflow_y_scroll()
        .p(px(18.))
        .flex()
        .flex_col()
        .gap(px(8.))
        .child(
            div()
                .flex()
                .items_center()
                .gap_2()
                .pb(px(4.))
                .child(section_heading(i18n::t(lang, "Office"), theme))
                .child(count_chip(agents.len(), theme)),
        );

    for (ix, a) in agents.iter().enumerate() {
        let name = if a.name.trim().is_empty() {
            vendor_label(&a.vendor).to_string()
        } else {
            a.name.clone()
        };
        let same = name == vendor_label(&a.vendor);
        let step = if !a.now.trim().is_empty() {
            a.now.as_str()
        } else {
            a.task.as_str()
        };

        list = list.child(
            div()
                .id(("agent-row", ix))
                .role(Role::ListItem)
                .aria_label(gpui::SharedString::from(name.clone()))
                .p(px(12.))
                .rounded(px(4.))
                .bg(theme.bg_paper)
                .border_1()
                .border_color(theme.border)
                .flex()
                .flex_col()
                .gap(px(4.))
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(8.))
                        .child(vendor_dot(&a.vendor, theme))
                        .child(
                            div()
                                .text_size(px(13.5))
                                .font_weight(gpui::FontWeight::SEMIBOLD)
                                .text_color(theme.ink)
                                .child(name),
                        )
                        .when(!same, |el| {
                            el.child(
                                div()
                                    .text_size(px(12.))
                                    .text_color(theme.ink_subtle)
                                    .child(vendor_label(&a.vendor).to_string()),
                            )
                        })
                        .when_some(a.computer.as_deref().filter(|c| !c.is_empty()), |el, c| {
                            el.child(
                                div()
                                    .px(px(5.))
                                    .py(px(1.))
                                    .rounded(px(3.))
                                    .bg(theme.bg_subtle)
                                    .text_size(px(11.))
                                    .text_color(theme.ink_muted)
                                    .child(c.to_string()),
                            )
                        })
                        .child(div().ml_auto().child(status_text(
                            i18n::t(lang, &a.status),
                            &a.status,
                            theme,
                        ))),
                )
                .when(!a.project.is_empty(), |el| {
                    el.child(
                        div()
                            .pl(px(17.))
                            .text_size(px(12.))
                            .text_color(theme.ink_subtle)
                            .child(a.project.clone()),
                    )
                })
                .when(!step.trim().is_empty(), |el| {
                    el.child(
                        div()
                            .pl(px(17.))
                            .text_size(px(12.5))
                            .text_color(theme.ink_muted)
                            .child(step.to_string()),
                    )
                }),
        );
    }

    list.into_any_element()
}
