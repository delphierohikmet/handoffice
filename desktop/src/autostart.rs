use auto_launch::AutoLaunchBuilder;

fn build_launcher() -> Result<auto_launch::AutoLaunch, String> {
    let exe = std::env::current_exe().map_err(|e| format!("Could not resolve exe path: {e}"))?;
    let exe_str = exe
        .to_str()
        .ok_or_else(|| "Executable path is not valid UTF-8".to_string())?;

    let mut builder = AutoLaunchBuilder::new();
    builder.set_app_name("Handoffice").set_app_path(exe_str);

    #[cfg(target_os = "windows")]
    builder.set_windows_enable_mode(auto_launch::WindowsEnableMode::CurrentUser);

    #[cfg(target_os = "macos")]
    builder.set_macos_launch_mode(auto_launch::MacOSLaunchMode::LaunchAgent);

    builder
        .build()
        .map_err(|e| format!("Auto-start unavailable: {e}"))
}

pub fn set_enabled(enabled: bool) -> Result<(), String> {
    let launcher = build_launcher()?;
    if enabled {
        launcher
            .enable()
            .map_err(|e| format!("Failed to enable auto-start: {e}"))
    } else if launcher.is_enabled().unwrap_or(false) {
        launcher
            .disable()
            .map_err(|e| format!("Failed to disable auto-start: {e}"))
    } else {
        Ok(())
    }
}

pub fn is_enabled() -> bool {
    build_launcher()
        .and_then(|l| l.is_enabled().map_err(|e| e.to_string()))
        .unwrap_or(false)
}
