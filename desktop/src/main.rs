#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod api;
mod autostart;
mod i18n;
mod log;
mod model;
mod office;
mod prefs;
mod single_instance;
mod state;
mod theme;
mod tray;
mod ui;

use crate::model::NeedsYouTracker;
use crate::single_instance::SingleInstance;
use crate::state::{AppController, ConnectionStatus, ModalKind, NavSection};
use crate::tray::{TrayCommand, TrayController};
use crate::ui::{app_view, text_input};
use gpui::App;
use gpui_platform::application;
use std::collections::HashMap;

fn main() {
    let config_dir = log::app_config_dir();
    log::init(&config_dir);
    log::info("Handoffice desktop starting");

    let (show_tx, show_rx) = async_channel::unbounded::<()>();
    let instance_guard = match single_instance::acquire(&config_dir, show_tx) {
        SingleInstance::Primary(guard) => guard,
        SingleInstance::AlreadyRunning => {
            log::info("Another instance is already running; brought it to front.");
            return;
        }
    };

    let mut loaded_prefs = prefs::load(&config_dir);
    loaded_prefs.start_on_login = autostart::is_enabled();
    let initial_lang = i18n::resolve_lang(None);

    // Closing the window leaves the office in the tray; without a tray it means quitting.
    let app = application().with_quit_mode(if tray::HAS_TRAY {
        gpui::QuitMode::Explicit
    } else {
        gpui::QuitMode::LastWindowClosed
    });
    app.on_reopen(|cx| {
        AppController::open_or_focus_window(cx);
    });
    app.run(move |cx: &mut App| {
        cx.set_app_identity("dev.handoffice.desktop", "Handoffice");
        app_view::bind_app_keys(cx);
        text_input::bind_input_keys(cx);

        let (tray_tx, tray_rx) = async_channel::unbounded::<TrayCommand>();
        let tray = TrayController::new(
            tray_tx,
            0,
            loaded_prefs.lan,
            loaded_prefs.start_on_login,
            initial_lang,
        );

        cx.set_global(AppController {
            config_dir,
            prefs: loaded_prefs,
            lang: initial_lang,
            status: ConnectionStatus::Starting,
            state: model::OfficeState::default(),
            office: None,
            client: None,
            sse: None,
            tracker: NeedsYouTracker::default(),
            nav: NavSection::NeedsYou,
            selected_task_id: None,
            selected_task_detail: None,
            selected_task_updated_at: 0,
            diff_rows: Vec::new(),
            diff_file_offsets: Vec::new(),
            detail_loading: false,
            detail_error: None,
            diff_error: None,
            task_action_error: None,
            thread_error: None,
            question_errors: HashMap::new(),
            new_task_error: None,
            busy: false,
            modal: ModalKind::None,
            show_reject_form: false,
            confirm_discard: false,
            tray,
            window: None,
            force_quit: false,
            booting: false,
            boot_again: false,
            _instance_guard: instance_guard,
        });

        cx.on_system_notification_response(|response, cx| {
            AppController::handle_notification_click(response, cx);
        });

        cx.on_app_quit(|cx| {
            cx.global_mut::<AppController>().shutdown();
            async {}
        })
        .detach();

        // Listen for tray events.
        cx.spawn(async move |cx| {
            while let Ok(cmd) = tray_rx.recv().await {
                cx.update(|cx| AppController::handle_tray_command(cmd, cx));
            }
        })
        .detach();

        // Listen for second-instance wake-up pings.
        cx.spawn(async move |cx| {
            while show_rx.recv().await.is_ok() {
                cx.update(AppController::open_or_focus_window);
            }
        })
        .detach();

        AppController::open_or_focus_window(cx);
        AppController::start_office(cx);
    });
}
