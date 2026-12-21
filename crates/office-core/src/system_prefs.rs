use std::collections::HashMap;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

#[cfg(target_os = "windows")]
const WINDOWS_RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(target_os = "windows")]
const AUTOSTART_VALUE_NAME: &str = "UniversalOffice";
#[cfg(target_os = "windows")]
const WINDOWS_FONTS_KEY: &str = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts";

#[cfg(target_os = "macos")]
const MACOS_PLIST_LABEL: &str = "com.uoffice.desktop";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AutostartState {
    pub supported: bool,
    pub enabled: bool,
    pub minimized: bool,
    pub executable_path: String,
    pub repaired: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SystemFontInfo {
    pub family: String,
    pub is_mono: bool,
    pub is_cjk: bool,
}

// -----------------------------------------------------------------------------
// Autostart Command Formatting & Parsing
// -----------------------------------------------------------------------------

pub fn format_autostart_command(exe_path: &str, minimized: bool) -> String {
    let mut trimmed = exe_path.trim();
    if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        trimmed = &trimmed[1..trimmed.len() - 1];
    }
    let escaped = trimmed.replace('"', "\\\"");
    if minimized {
        format!("\"{escaped}\" --minimized")
    } else {
        format!("\"{escaped}\"")
    }
}

pub fn parse_autostart_command(raw: &str) -> (String, bool) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return (String::new(), false);
    }

    if let Some(rest) = trimmed.strip_prefix('"') {
        let mut exe = String::new();
        let mut chars = rest.chars().peekable();
        let mut remainder = String::new();
        let mut closed = false;

        while let Some(ch) = chars.next() {
            if ch == '\\' && chars.peek() == Some(&'"') {
                exe.push('"');
                chars.next();
            } else if ch == '"' {
                closed = true;
                remainder = chars.collect();
                break;
            } else {
                exe.push(ch);
            }
        }

        if closed {
            let minimized = remainder
                .split_whitespace()
                .any(|token| token == "--minimized");
            return (exe.trim().to_string(), minimized);
        }
    }

    if let Some(rest) = trimmed.strip_prefix('\'') {
        if let Some(end_idx) = rest.find('\'') {
            let exe = rest[..end_idx].trim().to_string();
            let remainder = &rest[end_idx + 1..];
            let minimized = remainder
                .split_whitespace()
                .any(|token| token == "--minimized");
            return (exe, minimized);
        }
    }

    // Unquoted command line (may contain spaces in the path, e.g. C:\Program Files\App\app.exe --minimized)
    let mut exe_part = trimmed;
    let mut args_part = "";

    if let Some(flag_idx) = find_cli_flag_start(trimmed) {
        exe_part = trimmed[..flag_idx].trim_end();
        args_part = trimmed[flag_idx..].trim_start();
    }

    let minimized = args_part
        .split_whitespace()
        .any(|token| token == "--minimized");

    (exe_part.trim().to_string(), minimized)
}

fn find_cli_flag_start(s: &str) -> Option<usize> {
    let bytes = s.as_bytes();
    for i in 0..bytes.len() {
        if bytes[i].is_ascii_whitespace() {
            let mut j = i;
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if j + 1 < bytes.len() && bytes[j] == b'-' && bytes[j + 1] == b'-' {
                return Some(i);
            }
        }
    }
    None
}

fn strip_windows_verbatim(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let s = path.to_string_lossy();
        if let Some(stripped) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{stripped}"));
        }
        if let Some(stripped) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(stripped);
        }
    }
    path
}

fn current_exe_path_string() -> AppResult<String> {
    let exe = std::env::current_exe()
        .map_err(|e| AppError::Io(format!("Failed to resolve current executable path: {e}")))?;
    let cleaned = strip_windows_verbatim(exe);
    Ok(cleaned.to_string_lossy().into_owned())
}

fn exe_paths_equal(a: &str, b: &str) -> bool {
    let a_trim = a.trim();
    let b_trim = b.trim();
    #[cfg(target_os = "windows")]
    {
        let norm = |s: &str| {
            s.trim_start_matches(r"\\?\")
                .replace('/', "\\")
                .to_ascii_lowercase()
        };
        norm(a_trim) == norm(b_trim)
    }
    #[cfg(not(target_os = "windows"))]
    {
        a_trim == b_trim
    }
}

// -----------------------------------------------------------------------------
// Autostart Platform Implementations
// -----------------------------------------------------------------------------

pub fn get_autostart_state() -> AppResult<AutostartState> {
    platform_autostart::get_autostart_state()
}

pub fn set_autostart_state(enabled: bool, minimized: bool) -> AppResult<AutostartState> {
    platform_autostart::set_autostart_state(enabled, minimized)
}

pub fn repair_autostart_path_if_needed() -> AppResult<AutostartState> {
    let state = get_autostart_state()?;
    if !state.supported || !state.enabled {
        return Ok(state);
    }

    let current_exe = current_exe_path_string()?;
    if !state.executable_path.is_empty() && exe_paths_equal(&state.executable_path, &current_exe) {
        return Ok(state);
    }

    let mut updated = set_autostart_state(true, state.minimized)?;
    updated.repaired = true;
    Ok(updated)
}

#[cfg(target_os = "windows")]
mod platform_autostart {
    use std::io::ErrorKind;

    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE};
    use winreg::RegKey;

    use super::{
        current_exe_path_string, format_autostart_command, parse_autostart_command, AutostartState,
        AUTOSTART_VALUE_NAME, WINDOWS_RUN_KEY,
    };
    use crate::error::{AppError, AppResult};

    pub fn get_autostart_state() -> AppResult<AutostartState> {
        let current_exe = current_exe_path_string()?;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let run_key = match hkcu.open_subkey_with_flags(WINDOWS_RUN_KEY, KEY_READ) {
            Ok(key) => key,
            Err(err) if err.kind() == ErrorKind::NotFound => {
                return Ok(AutostartState {
                    supported: true,
                    enabled: false,
                    minimized: false,
                    executable_path: current_exe,
                    repaired: false,
                });
            }
            Err(err) => {
                return Err(AppError::Io(format!(
                    "Failed to open Windows Run registry key: {err}"
                )));
            }
        };

        let raw: String = match run_key.get_value(AUTOSTART_VALUE_NAME) {
            Ok(val) => val,
            Err(err) if err.kind() == ErrorKind::NotFound => {
                return Ok(AutostartState {
                    supported: true,
                    enabled: false,
                    minimized: false,
                    executable_path: current_exe,
                    repaired: false,
                });
            }
            Err(err) => {
                return Err(AppError::Io(format!(
                    "Failed to read Windows autostart registry value: {err}"
                )));
            }
        };

        let (exe, minimized) = parse_autostart_command(&raw);
        if exe.is_empty() {
            return Ok(AutostartState {
                supported: true,
                enabled: false,
                minimized: false,
                executable_path: current_exe,
                repaired: false,
            });
        }

        Ok(AutostartState {
            supported: true,
            enabled: true,
            minimized,
            executable_path: exe,
            repaired: false,
        })
    }

    pub fn set_autostart_state(enabled: bool, minimized: bool) -> AppResult<AutostartState> {
        let current_exe = current_exe_path_string()?;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);

        if enabled {
            let (run_key, _) = hkcu.create_subkey(WINDOWS_RUN_KEY).map_err(|e| {
                AppError::Io(format!("Failed to open/create Windows Run registry key: {e}"))
            })?;
            let command = format_autostart_command(&current_exe, minimized);
            run_key
                .set_value(AUTOSTART_VALUE_NAME, &command)
                .map_err(|e| {
                    AppError::Io(format!("Failed to write Windows autostart registry value: {e}"))
                })?;

            Ok(AutostartState {
                supported: true,
                enabled: true,
                minimized,
                executable_path: current_exe,
                repaired: false,
            })
        } else {
            match hkcu.open_subkey_with_flags(WINDOWS_RUN_KEY, KEY_SET_VALUE) {
                Ok(run_key) => match run_key.delete_value(AUTOSTART_VALUE_NAME) {
                    Ok(()) => {}
                    Err(err) if err.kind() == ErrorKind::NotFound => {}
                    Err(err) => {
                        return Err(AppError::Io(format!(
                            "Failed to delete Windows autostart registry value: {err}"
                        )));
                    }
                },
                Err(err) if err.kind() == ErrorKind::NotFound => {}
                Err(err) => {
                    return Err(AppError::Io(format!(
                        "Failed to open Windows Run registry key for deletion: {err}"
                    )));
                }
            }

            Ok(AutostartState {
                supported: true,
                enabled: false,
                minimized: false,
                executable_path: current_exe,
                repaired: false,
            })
        }
    }
}

#[cfg(target_os = "macos")]
mod platform_autostart {
    use std::fs;
    use std::path::PathBuf;

    use super::{current_exe_path_string, AutostartState, MACOS_PLIST_LABEL};
    use crate::error::{AppError, AppResult};

    fn plist_path() -> AppResult<PathBuf> {
        let home = dirs::home_dir()
            .ok_or_else(|| AppError::Io("Failed to resolve user home directory".into()))?;
        Ok(home
            .join("Library")
            .join("LaunchAgents")
            .join(format!("{MACOS_PLIST_LABEL}.plist")))
    }

    fn xml_escape(input: &str) -> String {
        input
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
            .replace('\'', "&apos;")
    }

    fn xml_unescape(input: &str) -> String {
        input
            .replace("&apos;", "'")
            .replace("&quot;", "\"")
            .replace("&gt;", ">")
            .replace("&lt;", "<")
            .replace("&amp;", "&")
    }

    fn parse_program_arguments(plist_xml: &str) -> Vec<String> {
        let Some(key_pos) = plist_xml.find("<key>ProgramArguments</key>") else {
            return Vec::new();
        };
        let after_key = &plist_xml[key_pos..];
        let Some(arr_start) = after_key.find("<array>") else {
            return Vec::new();
        };
        let after_arr = &after_key[arr_start + "<array>".len()..];
        let Some(arr_end) = after_arr.find("</array>") else {
            return Vec::new();
        };
        let body = &after_arr[..arr_end];

        let mut args = Vec::new();
        let mut cursor = body;
        while let Some(start) = cursor.find("<string>") {
            let after_start = &cursor[start + "<string>".len()..];
            let Some(end) = after_start.find("</string>") else {
                break;
            };
            args.push(xml_unescape(after_start[..end].trim()));
            cursor = &after_start[end + "</string>".len()..];
        }
        args
    }

    fn build_plist(exe_path: &str, minimized: bool) -> String {
        let mut args_xml = format!("        <string>{}</string>\n", xml_escape(exe_path));
        if minimized {
            args_xml.push_str("        <string>--minimized</string>\n");
        }
        format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
<plist version=\"1.0\">\n\
<dict>\n\
    <key>Label</key>\n\
    <string>{MACOS_PLIST_LABEL}</string>\n\
    <key>ProgramArguments</key>\n\
    <array>\n\
{args_xml}\
    </array>\n\
    <key>RunAtLoad</key>\n\
    <true/>\n\
</dict>\n\
</plist>\n"
        )
    }

    pub fn get_autostart_state() -> AppResult<AutostartState> {
        let current_exe = current_exe_path_string()?;
        let path = plist_path()?;
        if !path.exists() {
            return Ok(AutostartState {
                supported: true,
                enabled: false,
                minimized: false,
                executable_path: current_exe,
                repaired: false,
            });
        }

        let content = fs::read_to_string(&path)?;
        let args = parse_program_arguments(&content);
        let exe = args.first().cloned().unwrap_or_default();
        if exe.is_empty() {
            return Ok(AutostartState {
                supported: true,
                enabled: false,
                minimized: false,
                executable_path: current_exe,
                repaired: false,
            });
        }
        let minimized = args.iter().skip(1).any(|a| a == "--minimized");
        Ok(AutostartState {
            supported: true,
            enabled: true,
            minimized,
            executable_path: exe,
            repaired: false,
        })
    }

    pub fn set_autostart_state(enabled: bool, minimized: bool) -> AppResult<AutostartState> {
        let current_exe = current_exe_path_string()?;
        let path = plist_path()?;

        if enabled {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)?;
            }
            let xml = build_plist(&current_exe, minimized);
            fs::write(&path, xml)?;
            Ok(AutostartState {
                supported: true,
                enabled: true,
                minimized,
                executable_path: current_exe,
                repaired: false,
            })
        } else {
            if path.exists() {
                fs::remove_file(&path)?;
            }
            Ok(AutostartState {
                supported: true,
                enabled: false,
                minimized: false,
                executable_path: current_exe,
                repaired: false,
            })
        }
    }
}

#[cfg(all(unix, not(target_os = "macos"), not(target_os = "android")))]
mod platform_autostart {
    use std::fs;
    use std::path::PathBuf;

    use super::{
        current_exe_path_string, format_autostart_command, parse_autostart_command, AutostartState,
    };
    use crate::error::{AppError, AppResult};

    fn desktop_entry_path() -> AppResult<PathBuf> {
        let config_dir = dirs::config_dir()
            .or_else(|| dirs::home_dir().map(|h| h.join(".config")))
            .ok_or_else(|| AppError::Io("Failed to resolve XDG config directory".into()))?;
        Ok(config_dir.join("autostart").join("universal-office.desktop"))
    }

    pub fn get_autostart_state() -> AppResult<AutostartState> {
        let current_exe = current_exe_path_string()?;
        let path = desktop_entry_path()?;
        if !path.exists() {
            return Ok(AutostartState {
                supported: true,
                enabled: false,
                minimized: false,
                executable_path: current_exe,
                repaired: false,
            });
        }

        let content = fs::read_to_string(&path)?;
        let exec_line = content
            .lines()
            .find_map(|line| line.trim().strip_prefix("Exec="))
            .unwrap_or("");
        let (exe, minimized) = parse_autostart_command(exec_line);
        if exe.is_empty() {
            return Ok(AutostartState {
                supported: true,
                enabled: false,
                minimized: false,
                executable_path: current_exe,
                repaired: false,
            });
        }

        Ok(AutostartState {
            supported: true,
            enabled: true,
            minimized,
            executable_path: exe,
            repaired: false,
        })
    }

    pub fn set_autostart_state(enabled: bool, minimized: bool) -> AppResult<AutostartState> {
        let current_exe = current_exe_path_string()?;
        let path = desktop_entry_path()?;

        if enabled {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)?;
            }
            let exec_cmd = format_autostart_command(&current_exe, minimized);
            let desktop_content = format!(
                "[Desktop Entry]\n\
Type=Application\n\
Version=1.0\n\
Name=Universal Office\n\
Exec={exec_cmd}\n\
X-GNOME-Autostart-enabled=true\n"
            );
            fs::write(&path, desktop_content)?;
            Ok(AutostartState {
                supported: true,
                enabled: true,
                minimized,
                executable_path: current_exe,
                repaired: false,
            })
        } else {
            if path.exists() {
                fs::remove_file(&path)?;
            }
            Ok(AutostartState {
                supported: true,
                enabled: false,
                minimized: false,
                executable_path: current_exe,
                repaired: false,
            })
        }
    }
}

#[cfg(target_os = "android")]
mod platform_autostart {
    use super::AutostartState;
    use crate::error::AppResult;

    pub fn get_autostart_state() -> AppResult<AutostartState> {
        Ok(AutostartState {
            supported: false,
            enabled: false,
            minimized: false,
            executable_path: String::new(),
            repaired: false,
        })
    }

    pub fn set_autostart_state(_enabled: bool, _minimized: bool) -> AppResult<AutostartState> {
        get_autostart_state()
    }
}

// -----------------------------------------------------------------------------
// System Font Enumeration & Classification
// -----------------------------------------------------------------------------

const WINDOWS_FONT_FORMAT_TAGS: &[&str] = &[
    "(truetype)",
    "(opentype)",
    "(all res)",
    "(vga res)",
    "(8514a res)",
    "(ega res)",
    "(cga res)",
];

const MULTI_WORD_STYLE_SUFFIXES: &[&str] = &[
    "extra light",
    "ultra light",
    "extra bold",
    "ultra bold",
    "semi bold",
    "demi bold",
    "semi light",
    "extra condensed",
    "semi condensed",
    "ultra condensed",
    "bold italic",
    "bold oblique",
];

const SINGLE_WORD_STYLE_SUFFIXES: &[&str] = &[
    "regular",
    "bold",
    "italic",
    "light",
    "medium",
    "semibold",
    "demibold",
    "semilight",
    "extralight",
    "ultralight",
    "extrabold",
    "ultrabold",
    "black",
    "thin",
    "narrow",
    "condensed",
    "oblique",
];

const MONO_KEYWORDS: &[&str] = &[
    "mono",
    "consolas",
    "courier",
    "menlo",
    "fira code",
    "firacode",
    "jetbrains",
    "cascadia",
    "hack",
    "source code",
    "sarasa",
    "iosevka",
    "meslo",
    "inconsolata",
    "dejavu sans mono",
    "ubuntu mono",
    "sf mono",
    "fixed",
    "code",
    "terminal",
];

const CJK_KEYWORDS: &[&str] = &[
    "yahei",
    "simsun",
    "simhei",
    "kaiti",
    "fangsong",
    "dengxian",
    "pingfang",
    "hiragino",
    "heiti",
    "songti",
    "noto sans sc",
    "noto serif sc",
    "noto sans cjk",
    "noto serif cjk",
    "source han",
    "lxgw",
    "wenkai",
    "sarasa",
    "harmonyos",
    "alibaba",
    "mi sans",
    "misans",
    "yu gothic",
    "meiryo",
    "malgun",
    "microsoft jhenghei",
    "nsimsun",
    "youyuan",
    "lishu",
    "stsong",
    "stkaiti",
    "stfangsong",
    "stheiti",
];

fn is_cjk_char(ch: char) -> bool {
    matches!(
        ch,
        '\u{3400}'..='\u{4DBF}'
            | '\u{4E00}'..='\u{9FFF}'
            | '\u{F900}'..='\u{FAFF}'
            | '\u{3040}'..='\u{30FF}'
            | '\u{AC00}'..='\u{D7AF}'
    )
}

pub fn classify_font_family(family: &str) -> (bool, bool) {
    let lower = family.to_ascii_lowercase();
    let is_mono = MONO_KEYWORDS.iter().any(|kw| lower.contains(kw));
    let is_cjk = family.chars().any(is_cjk_char)
        || CJK_KEYWORDS.iter().any(|kw| lower.contains(kw));
    (is_mono, is_cjk)
}

fn strip_format_tags(raw: &str) -> &str {
    let mut current = raw.trim();
    loop {
        let lower = current.to_ascii_lowercase();
        let mut stripped_any = false;
        for tag in WINDOWS_FONT_FORMAT_TAGS {
            if lower.ends_with(tag) {
                let new_len = current.len().saturating_sub(tag.len());
                current = current[..new_len].trim_end();
                stripped_any = true;
                break;
            }
        }
        if !stripped_any {
            break;
        }
    }
    current
}

fn strip_style_suffixes(name: &str) -> String {
    let mut current = name.trim().to_string();

    loop {
        let lower = current.to_ascii_lowercase();
        let mut changed = false;

        for suffix in MULTI_WORD_STYLE_SUFFIXES {
            if let Some(prefix_len) = match_trailing_word_suffix(&lower, suffix) {
                let candidate = current[..prefix_len].trim_end_matches(|c: char| c.is_whitespace() || c == '-' || c == '_');
                if has_valid_family_core(candidate) {
                    current = candidate.to_string();
                    changed = true;
                    break;
                }
            }
        }
        if changed {
            continue;
        }

        for suffix in SINGLE_WORD_STYLE_SUFFIXES {
            if let Some(prefix_len) = match_trailing_word_suffix(&lower, suffix) {
                let candidate = current[..prefix_len].trim_end_matches(|c: char| c.is_whitespace() || c == '-' || c == '_');
                if has_valid_family_core(candidate) {
                    current = candidate.to_string();
                    changed = true;
                    break;
                }
            }
        }

        if !changed {
            break;
        }
    }

    current.trim().to_string()
}

fn match_trailing_word_suffix(lower: &str, suffix: &str) -> Option<usize> {
    if !lower.ends_with(suffix) || lower.len() <= suffix.len() {
        return None;
    }
    let boundary_idx = lower.len() - suffix.len();
    let prev_char = lower[..boundary_idx].chars().next_back()?;
    if prev_char.is_whitespace() || prev_char == '-' || prev_char == '_' {
        Some(boundary_idx)
    } else {
        None
    }
}

fn has_valid_family_core(candidate: &str) -> bool {
    let trimmed = candidate.trim();
    if trimmed.is_empty() {
        return false;
    }
    trimmed.chars().any(is_cjk_char) || trimmed.chars().count() >= 2
}

pub fn normalize_windows_font_value_name(raw: &str) -> Vec<String> {
    let without_tags = strip_format_tags(raw);
    if without_tags.is_empty() {
        return Vec::new();
    }

    let mut families = Vec::new();
    for segment in without_tags.split(" & ") {
        let trimmed = segment.trim();
        if trimmed.is_empty() || trimmed.starts_with('@') {
            continue;
        }
        let cleaned = strip_style_suffixes(trimmed);
        if cleaned.is_empty() || cleaned.starts_with('@') {
            continue;
        }
        families.push(cleaned);
    }

    families
}

fn deduplicate_and_sort_fonts(raw_families: Vec<String>) -> Vec<SystemFontInfo> {
    let mut seen: HashMap<String, String> = HashMap::new();
    for family in raw_families {
        let trimmed = family.trim();
        if trimmed.is_empty() || trimmed.starts_with('@') {
            continue;
        }
        let key = trimmed.to_ascii_lowercase();
        seen.entry(key).or_insert_with(|| trimmed.to_string());
    }

    let mut items: Vec<SystemFontInfo> = seen
        .into_values()
        .map(|family| {
            let (is_mono, is_cjk) = classify_font_family(&family);
            SystemFontInfo {
                family,
                is_mono,
                is_cjk,
            }
        })
        .collect();

    items.sort_by(|a, b| {
        a.family
            .to_ascii_lowercase()
            .cmp(&b.family.to_ascii_lowercase())
            .then_with(|| a.family.cmp(&b.family))
    });

    items
}

pub fn list_system_fonts() -> AppResult<Vec<SystemFontInfo>> {
    platform_fonts::list_system_fonts()
}

#[cfg(target_os = "windows")]
mod platform_fonts {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ};
    use winreg::RegKey;

    use super::{
        deduplicate_and_sort_fonts, normalize_windows_font_value_name, SystemFontInfo,
        WINDOWS_FONTS_KEY,
    };
    use crate::error::AppResult;

    fn collect_from_hive(hive: winreg::HKEY, out: &mut Vec<String>) {
        let root = RegKey::predef(hive);
        let Ok(fonts_key) = root.open_subkey_with_flags(WINDOWS_FONTS_KEY, KEY_READ) else {
            return;
        };

        for entry in fonts_key.enum_values().flatten() {
            let (name, value) = entry;
            let file_ref = value.to_string().to_ascii_lowercase();
            if file_ref.ends_with(".fon") {
                continue;
            }
            for family in normalize_windows_font_value_name(&name) {
                out.push(family);
            }
        }
    }

    pub fn list_system_fonts() -> AppResult<Vec<SystemFontInfo>> {
        let mut families = Vec::new();
        collect_from_hive(HKEY_LOCAL_MACHINE, &mut families);
        collect_from_hive(HKEY_CURRENT_USER, &mut families);
        Ok(deduplicate_and_sort_fonts(families))
    }
}

#[cfg(all(unix, not(target_os = "android")))]
mod platform_fonts {
    use std::fs;
    use std::path::{Path, PathBuf};

    use super::{deduplicate_and_sort_fonts, strip_style_suffixes, SystemFontInfo};
    use crate::error::AppResult;

    fn collect_dir(dir: &Path, depth: usize, out: &mut Vec<String>) {
        if depth > 4 {
            return;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if ft.is_dir() {
                collect_dir(&path, depth + 1, out);
            } else if ft.is_file() {
                let ext = path
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_ascii_lowercase())
                    .unwrap_or_default();
                if matches!(ext.as_str(), "ttf" | "otf" | "ttc" | "otc") {
                    if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                        let normalized = strip_style_suffixes(&stem.replace('_', " "));
                        if !normalized.is_empty() {
                            out.push(normalized);
                        }
                    }
                }
            }
        }
    }

    pub fn list_system_fonts() -> AppResult<Vec<SystemFontInfo>> {
        let mut dirs_to_scan: Vec<PathBuf> = Vec::new();

        #[cfg(target_os = "macos")]
        {
            dirs_to_scan.push(PathBuf::from("/System/Library/Fonts"));
            dirs_to_scan.push(PathBuf::from("/Library/Fonts"));
            if let Some(home) = dirs::home_dir() {
                dirs_to_scan.push(home.join("Library/Fonts"));
            }
        }

        #[cfg(not(target_os = "macos"))]
        {
            dirs_to_scan.push(PathBuf::from("/usr/share/fonts"));
            dirs_to_scan.push(PathBuf::from("/usr/local/share/fonts"));
            if let Some(home) = dirs::home_dir() {
                dirs_to_scan.push(home.join(".local/share/fonts"));
                dirs_to_scan.push(home.join(".fonts"));
            }
        }

        let mut families = Vec::new();
        for dir in dirs_to_scan {
            if dir.exists() {
                collect_dir(&dir, 0, &mut families);
            }
        }

        Ok(deduplicate_and_sort_fonts(families))
    }
}

#[cfg(target_os = "android")]
mod platform_fonts {
    use super::{deduplicate_and_sort_fonts, SystemFontInfo};
    use crate::error::AppResult;

    pub fn list_system_fonts() -> AppResult<Vec<SystemFontInfo>> {
        let defaults = vec![
            "Roboto".to_string(),
            "Noto Sans SC".to_string(),
            "Noto Serif SC".to_string(),
            "Droid Sans Mono".to_string(),
        ];
        Ok(deduplicate_and_sort_fonts(defaults))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_and_parse_autostart_command_roundtrip() {
        let path = r"C:\Program Files\Universal Office\universal-office.exe";
        let cmd_normal = format_autostart_command(path, false);
        assert_eq!(cmd_normal, format!("\"{path}\""));
        assert_eq!(parse_autostart_command(&cmd_normal), (path.to_string(), false));

        let cmd_min = format_autostart_command(path, true);
        assert_eq!(cmd_min, format!("\"{path}\" --minimized"));
        assert_eq!(parse_autostart_command(&cmd_min), (path.to_string(), true));
    }

    #[test]
    fn parse_autostart_command_handles_unquoted_and_edge_cases() {
        assert_eq!(parse_autostart_command(""), (String::new(), false));
        assert_eq!(parse_autostart_command("   "), (String::new(), false));

        let unquoted = r"C:\Program Files\Universal Office\universal-office.exe --minimized";
        assert_eq!(
            parse_autostart_command(unquoted),
            (
                r"C:\Program Files\Universal Office\universal-office.exe".to_string(),
                true
            )
        );

        let unquoted_plain = "/usr/bin/universal-office";
        assert_eq!(
            parse_autostart_command(unquoted_plain),
            ("/usr/bin/universal-office".to_string(), false)
        );

        let already_quoted = format_autostart_command("\"C:\\Apps\\uoffice.exe\"", true);
        assert_eq!(already_quoted, "\"C:\\Apps\\uoffice.exe\" --minimized");
    }

    #[test]
    fn normalize_windows_font_value_names_cleanly() {
        assert_eq!(
            normalize_windows_font_value_name("Microsoft YaHei Bold & Microsoft YaHei UI Bold (TrueType)"),
            vec!["Microsoft YaHei", "Microsoft YaHei UI"]
        );
        assert_eq!(
            normalize_windows_font_value_name("Times New Roman Bold Italic (TrueType)"),
            vec!["Times New Roman"]
        );
        assert_eq!(
            normalize_windows_font_value_name("Segoe UI Semibold (TrueType)"),
            vec!["Segoe UI"]
        );
        assert_eq!(
            normalize_windows_font_value_name("JetBrains Mono ExtraLight Italic (TrueType)"),
            vec!["JetBrains Mono"]
        );
        assert_eq!(
            normalize_windows_font_value_name("Source Han Sans CN Regular (OpenType)"),
            vec!["Source Han Sans CN"]
        );
        assert_eq!(
            normalize_windows_font_value_name("Arial Narrow Bold (TrueType)"),
            vec!["Arial"]
        );
        assert_eq!(
            normalize_windows_font_value_name("SimSun & NSimSun (TrueType)"),
            vec!["SimSun", "NSimSun"]
        );
        assert!(normalize_windows_font_value_name("@SimSun (TrueType)").is_empty());
        assert!(normalize_windows_font_value_name("   ").is_empty());
    }

    #[test]
    fn classify_font_family_heuristics() {
        assert_eq!(classify_font_family("JetBrains Mono"), (true, false));
        assert_eq!(classify_font_family("Cascadia Code"), (true, false));
        assert_eq!(classify_font_family("Consolas"), (true, false));
        assert_eq!(classify_font_family("Sarasa Mono SC"), (true, true));
        assert_eq!(classify_font_family("Microsoft YaHei"), (false, true));
        assert_eq!(classify_font_family("微软雅黑"), (false, true));
        assert_eq!(classify_font_family("LXGW WenKai"), (false, true));
        assert_eq!(classify_font_family("Inter"), (false, false));
        assert_eq!(classify_font_family("Segoe UI"), (false, false));
    }

    #[test]
    fn deduplicate_and_sort_fonts_merges_case_variants() {
        let fonts = deduplicate_and_sort_fonts(vec![
            "Segoe UI".to_string(),
            "segoe ui".to_string(),
            "@SimSun".to_string(),
            "Cascadia Code".to_string(),
            "Microsoft YaHei".to_string(),
        ]);
        assert_eq!(fonts.len(), 3);
        assert_eq!(fonts[0].family, "Cascadia Code");
        assert!(fonts[0].is_mono);
        assert_eq!(fonts[1].family, "Microsoft YaHei");
        assert!(fonts[1].is_cjk);
        assert_eq!(fonts[2].family, "Segoe UI");
    }
}
