use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Prefs {
    pub lan: bool,
    pub start_on_login: bool,
}

fn prefs_path(config_dir: &Path) -> PathBuf {
    config_dir.join("preferences.json")
}

pub fn load(config_dir: &Path) -> Prefs {
    let path = prefs_path(config_dir);
    let Ok(raw) = fs::read_to_string(&path) else {
        return Prefs::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save(config_dir: &Path, prefs: &Prefs) -> Result<(), String> {
    fs::create_dir_all(config_dir).map_err(|e| format!("Failed to create config folder: {e}"))?;
    let path = prefs_path(config_dir);
    let tmp = config_dir.join("preferences.json.tmp");
    let json = serde_json::to_string_pretty(prefs)
        .map_err(|e| format!("Failed to serialize preferences: {e}"))?;
    fs::write(&tmp, json).map_err(|e| format!("Failed to write preferences: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Failed to save preferences: {e}"))?;
    Ok(())
}
