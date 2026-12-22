use std::collections::HashMap;
use std::sync::OnceLock;

const TR_JSON: &str = include_str!("../lang/tr.json");

static TR_MAP: OnceLock<HashMap<String, String>> = OnceLock::new();

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lang {
    En,
    Tr,
}

fn tr_map() -> &'static HashMap<String, String> {
    TR_MAP.get_or_init(|| serde_json::from_str(TR_JSON).unwrap_or_default())
}

/// Detect the operating system UI language, defaulting to English.
pub fn system_lang() -> Lang {
    #[cfg(target_os = "windows")]
    {
        unsafe extern "system" {
            fn GetUserDefaultLocaleName(lp_locale_name: *mut u16, cch_locale_name: i32) -> i32;
        }
        let mut buf = [0u16; 85];
        let len = unsafe { GetUserDefaultLocaleName(buf.as_mut_ptr(), buf.len() as i32) };
        if len > 1 {
            let name = String::from_utf16_lossy(&buf[..(len as usize - 1)]);
            if name.to_ascii_lowercase().starts_with("tr") {
                return Lang::Tr;
            }
        }
        Lang::En
    }
    #[cfg(not(target_os = "windows"))]
    {
        for key in ["LC_ALL", "LC_MESSAGES", "LANG"] {
            if let Ok(val) = std::env::var(key) {
                let lower = val.to_ascii_lowercase();
                if lower.starts_with("tr") {
                    return Lang::Tr;
                }
                if !lower.is_empty() && lower != "c" && lower != "posix" {
                    return Lang::En;
                }
            }
        }
        return Lang::En;
    }
}

/// Resolve UI language from `state.settings.lang`, falling back to system locale.
pub fn resolve_lang(state_lang: Option<&str>) -> Lang {
    match state_lang.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
        Some(code) if code.starts_with("tr") => Lang::Tr,
        Some(code) if code.starts_with("en") => Lang::En,
        _ => system_lang(),
    }
}

pub fn t(lang: Lang, key: &str) -> &str {
    if lang == Lang::Tr
        && let Some(val) = tr_map().get(key)
    {
        return val.as_str();
    }
    key
}

pub fn t_fmt(lang: Lang, key: &str, vars: &[(&str, &str)]) -> String {
    let mut out = t(lang, key).to_string();
    for (name, val) in vars {
        let token = format!("{{{name}}}");
        out = out.replace(&token, val);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_explicit_and_formats() {
        assert_eq!(resolve_lang(Some("tr")), Lang::Tr);
        assert_eq!(resolve_lang(Some("tr-TR")), Lang::Tr);
        assert_eq!(resolve_lang(Some("en")), Lang::En);
        assert_eq!(t(Lang::Tr, "Needs you"), "Seni bekliyor");
        assert_eq!(t(Lang::En, "Needs you"), "Needs you");
        assert_eq!(t(Lang::Tr, "Untranslated key"), "Untranslated key");
        assert_eq!(
            t_fmt(Lang::Tr, "Needs you: {n}", &[("n", "4")]),
            "Seni bekliyor: 4"
        );
    }
}
