#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayCommand {
    Open,
    OpenNeedsYou,
    ToggleLan,
    ToggleAutostart,
    OpenBrowser,
    Quit,
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
mod imp {
    use super::TrayCommand;
    use crate::i18n::{self, Lang};
    use crate::log;
    use tray_icon::menu::{CheckMenuItem, Menu, MenuEvent, MenuId, MenuItem, PredefinedMenuItem};
    use tray_icon::{
        Icon, MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent,
    };

    pub const HAS_TRAY: bool = true;

    const TRAY_RGBA: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/tray_rgba.bin"));

    pub struct TrayController {
        _tray: TrayIcon,
        item_open: MenuItem,
        item_needs: MenuItem,
        item_lan: CheckMenuItem,
        item_autostart: CheckMenuItem,
        item_browser: MenuItem,
        item_quit: MenuItem,
    }

    impl TrayController {
        pub fn new(
            tx: async_channel::Sender<TrayCommand>,
            needs_you: usize,
            lan: bool,
            autostart: bool,
            lang: Lang,
        ) -> Option<Self> {
            let icon = match Icon::from_rgba(TRAY_RGBA.to_vec(), 32, 32) {
                Ok(i) => i,
                Err(e) => {
                    log::warn(&format!("Failed to build tray icon: {e}"));
                    return None;
                }
            };

            let id_open = MenuId::new("open");
            let id_needs = MenuId::new("needs");
            let id_lan = MenuId::new("lan");
            let id_autostart = MenuId::new("autostart");
            let id_browser = MenuId::new("browser");
            let id_quit = MenuId::new("quit");

            let item_open = MenuItem::with_id(id_open.clone(), i18n::t(lang, "Open"), true, None);
            let needs_label = i18n::t_fmt(lang, "Needs you: {n}", &[("n", &needs_you.to_string())]);
            let item_needs = MenuItem::with_id(id_needs.clone(), needs_label, true, None);
            let item_lan = CheckMenuItem::with_id(
                id_lan.clone(),
                i18n::t(lang, "Reachable from phones and other computers"),
                true,
                lan,
                None,
            );
            let item_autostart = CheckMenuItem::with_id(
                id_autostart.clone(),
                i18n::t(lang, "Start when I sign in"),
                true,
                autostart,
                None,
            );
            let item_browser = MenuItem::with_id(
                id_browser.clone(),
                i18n::t(lang, "Open full office in browser"),
                true,
                None,
            );
            let item_quit = MenuItem::with_id(id_quit.clone(), i18n::t(lang, "Quit"), true, None);

            let menu = Menu::new();
            let _ = menu.append(&item_open);
            let _ = menu.append(&item_needs);
            let _ = menu.append(&PredefinedMenuItem::separator());
            let _ = menu.append(&item_lan);
            let _ = menu.append(&item_autostart);
            let _ = menu.append(&PredefinedMenuItem::separator());
            let _ = menu.append(&item_browser);
            let _ = menu.append(&item_quit);

            let tx_menu = tx.clone();
            MenuEvent::set_event_handler(Some(std::sync::Arc::new(move |event: MenuEvent| {
                let cmd = match event.id.0.as_str() {
                    "open" => Some(TrayCommand::Open),
                    "needs" => Some(TrayCommand::OpenNeedsYou),
                    "lan" => Some(TrayCommand::ToggleLan),
                    "autostart" => Some(TrayCommand::ToggleAutostart),
                    "browser" => Some(TrayCommand::OpenBrowser),
                    "quit" => Some(TrayCommand::Quit),
                    _ => None,
                };
                if let Some(c) = cmd {
                    let _ = tx_menu.send_blocking(c);
                }
            })));

            let tx_icon = tx;
            TrayIconEvent::set_event_handler(Some(move |event: TrayIconEvent| {
                let open = matches!(
                    event,
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } | TrayIconEvent::DoubleClick {
                        button: MouseButton::Left,
                        ..
                    }
                );
                if open {
                    let _ = tx_icon.send_blocking(TrayCommand::Open);
                }
            }));

            let tooltip = if needs_you > 0 {
                format!(
                    "Handoffice — {}",
                    i18n::t_fmt(lang, "Needs you: {n}", &[("n", &needs_you.to_string())])
                )
            } else {
                "Handoffice".to_string()
            };

            let tray = match TrayIconBuilder::new()
                .with_menu(Box::new(menu))
                .with_tooltip(tooltip)
                .with_icon(icon)
                .with_menu_on_left_click(false)
                .build()
            {
                Ok(t) => t,
                Err(e) => {
                    log::warn(&format!("Failed to create tray icon: {e}"));
                    return None;
                }
            };

            Some(Self {
                _tray: tray,
                item_open,
                item_needs,
                item_lan,
                item_autostart,
                item_browser,
                item_quit,
            })
        }

        pub fn update(&self, needs_you: usize, lan: bool, autostart: bool, lang: Lang) {
            self.item_open.set_text(i18n::t(lang, "Open"));
            let needs_label = i18n::t_fmt(lang, "Needs you: {n}", &[("n", &needs_you.to_string())]);
            self.item_needs.set_text(&needs_label);
            self.item_lan
                .set_text(i18n::t(lang, "Reachable from phones and other computers"));
            self.item_lan.set_checked(lan);
            self.item_autostart
                .set_text(i18n::t(lang, "Start when I sign in"));
            self.item_autostart.set_checked(autostart);
            self.item_browser
                .set_text(i18n::t(lang, "Open full office in browser"));
            self.item_quit.set_text(i18n::t(lang, "Quit"));

            let tooltip = if needs_you > 0 {
                format!("Handoffice — {needs_label}")
            } else {
                "Handoffice".to_string()
            };
            let _ = self._tray.set_tooltip(Some(tooltip));
        }
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
mod imp {
    use super::TrayCommand;
    use crate::i18n::Lang;

    pub const HAS_TRAY: bool = false;

    pub struct TrayController;

    impl TrayController {
        pub fn new(
            _tx: async_channel::Sender<TrayCommand>,
            _needs_you: usize,
            _lan: bool,
            _autostart: bool,
            _lang: Lang,
        ) -> Option<Self> {
            None
        }

        pub fn update(&self, _needs_you: usize, _lan: bool, _autostart: bool, _lang: Lang) {}
    }
}

pub use imp::{HAS_TRAY, TrayController};
