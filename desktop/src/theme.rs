use gpui::{Rgba, WindowAppearance, rgb, rgba};

/// Paper-office palette matching web/app.css in light and dark modes.
#[derive(Clone, Copy)]
pub struct Theme {
    pub dark: bool,

    pub bg_room: Rgba,
    pub bg_paper: Rgba,
    pub bg_surface: Rgba,
    pub bg_subtle: Rgba,

    pub ink: Rgba,
    pub ink_muted: Rgba,
    pub ink_subtle: Rgba,

    pub border: Rgba,
    pub border_strong: Rgba,

    pub amber: Rgba,
    pub amber_ink: Rgba,
    pub amber_bg: Rgba,
    pub amber_border: Rgba,

    pub rule_red: Rgba,
    pub rule_bg: Rgba,
    pub rule_border: Rgba,

    pub st_working: Rgba,
    pub st_waiting: Rgba,
    pub st_quiet: Rgba,
    pub st_done: Rgba,
    pub st_stalled: Rgba,
    pub st_error: Rgba,

    pub diff_add_bg: Rgba,
    pub diff_add_fg: Rgba,
    pub diff_del_bg: Rgba,
    pub diff_del_fg: Rgba,
    pub diff_hunk_bg: Rgba,
    pub diff_hunk_fg: Rgba,

    pub overlay: Rgba,
}

impl Theme {
    pub fn light() -> Self {
        Self {
            dark: false,
            bg_room: rgb(0xe4eae6),
            bg_paper: rgb(0xffffff),
            bg_surface: rgb(0xf5f7f5),
            bg_subtle: rgb(0xebefec),

            ink: rgb(0x1d2523),
            ink_muted: rgb(0x495752),
            ink_subtle: rgb(0x5a6963),

            border: rgb(0xc6d0ca),
            border_strong: rgb(0x9fb0a6),

            amber: rgb(0xe2a72e),
            amber_ink: rgb(0x6d4700),
            amber_bg: rgb(0xfcf4e0),
            amber_border: rgb(0xc99220),

            rule_red: rgb(0xa83a26),
            rule_bg: rgb(0xfbf2f0),
            rule_border: rgb(0xd59689),

            st_working: rgb(0x2f7d6b),
            st_waiting: rgb(0x995800),
            st_quiet: rgb(0x56645f),
            st_done: rgb(0x286646),
            st_stalled: rgb(0xa83a26),
            st_error: rgb(0xa12929),

            diff_add_bg: rgb(0xeaf5ee),
            diff_add_fg: rgb(0x1b4d33),
            diff_del_bg: rgb(0xfbeceb),
            diff_del_fg: rgb(0x7c2620),
            diff_hunk_bg: rgb(0xedf1ef),
            diff_hunk_fg: rgb(0x495752),

            overlay: rgba(0x1d252366),
        }
    }

    pub fn dark() -> Self {
        Self {
            dark: true,
            bg_room: rgb(0x151b19),
            bg_paper: rgb(0x1c2421),
            bg_surface: rgb(0x222c28),
            bg_subtle: rgb(0x28342f),

            ink: rgb(0xe8ede9),
            ink_muted: rgb(0xb0beb8),
            ink_subtle: rgb(0x94a59e),

            border: rgb(0x32403a),
            border_strong: rgb(0x475951),

            amber: rgb(0xe2a72e),
            amber_ink: rgb(0xf3c660),
            amber_bg: rgb(0x2c2516),
            amber_border: rgb(0x9f751d),

            rule_red: rgb(0xf08e7a),
            rule_bg: rgb(0x2b1d1a),
            rule_border: rgb(0x8c4032),

            st_working: rgb(0x5cb8a2),
            st_waiting: rgb(0xf0b354),
            st_quiet: rgb(0x9fb0a8),
            st_done: rgb(0x6ec496),
            st_stalled: rgb(0xf08e7a),
            st_error: rgb(0xf28585),

            diff_add_bg: rgb(0x1b3026),
            diff_add_fg: rgb(0x96d7b4),
            diff_del_bg: rgb(0x341f1d),
            diff_del_fg: rgb(0xf2a199),
            diff_hunk_bg: rgb(0x24302b),
            diff_hunk_fg: rgb(0x9fb0a8),

            overlay: rgba(0x0c110f99),
        }
    }

    pub fn from_appearance(appearance: WindowAppearance) -> Self {
        match appearance {
            WindowAppearance::Dark | WindowAppearance::VibrantDark => Self::dark(),
            WindowAppearance::Light | WindowAppearance::VibrantLight => Self::light(),
        }
    }

    pub fn vendor_color(&self, vendor: &str) -> Rgba {
        match vendor.to_ascii_lowercase().as_str() {
            "claude" => rgb(0xc8643c),
            "codex" => rgb(0x2f7d6b),
            "antigravity" => rgb(0x4a63c8),
            "gemini" => rgb(0x7a5bb0),
            "opencode" => rgb(0x5b6670),
            "cursor" => rgb(0x3d7399),
            "copilot" => rgb(0x4e6e58),
            "aider" => rgb(0x8b6a3b),
            "human" => rgb(0x4f5d57),
            _ => rgb(0x5b6670),
        }
    }

    pub fn status_color(&self, status: &str) -> Rgba {
        match status {
            "working" | "running" | "checking" => self.st_working,
            "waiting" | "asking" | "review" | "limited" | "queued" => self.st_waiting,
            "quiet" | "backlog" | "cancelled" => self.st_quiet,
            "done" => self.st_done,
            "stalled" => self.st_stalled,
            "failed" | "error" => self.st_error,
            _ => self.ink_muted,
        }
    }

    pub fn primary_text_on_ink(&self) -> Rgba {
        self.bg_paper
    }
}
