//! Opens links in the browser the user already has running.
//!
//! Social pages send links to a new window. A separate WebView2 window takes
//! space and belongs to the account's session, while the user already has a
//! browser open. When no known browser is running, callers keep their own
//! window so the link still opens.

use std::{
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use windows::{
    core::PWSTR,
    Win32::{
        Foundation::CloseHandle,
        System::{
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
                TH32CS_SNAPPROCESS,
            },
            Threading::{
                OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
    },
};

/// Common browser executable names, in lower case. `browser.exe` is Cốc Cốc's
/// name and only counts inside a Cốc Cốc folder. WebView2
/// (`msedgewebview2.exe`) is this app itself and is never listed here.
const BROWSERS: &[&str] = &[
    "chrome.exe",
    "msedge.exe",
    "firefox.exe",
    "brave.exe",
    "opera.exe",
    "vivaldi.exe",
    "coccoc.exe",
    "arc.exe",
    "zen.exe",
    "floorp.exe",
    "librewolf.exe",
    "waterfox.exe",
    "yandex.exe",
    "thorium.exe",
];

fn is_browser(path: &Path) -> bool {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_ascii_lowercase();
    if BROWSERS.contains(&name.as_str()) {
        return true;
    }
    name == "browser.exe"
        && path.iter().any(|part| part.to_string_lossy().to_ascii_lowercase().contains("coccoc"))
}

fn same_path(a: &Path, b: &Path) -> bool {
    a.as_os_str().to_string_lossy().eq_ignore_ascii_case(&b.as_os_str().to_string_lossy())
}

fn process_path(pid: u32) -> Option<PathBuf> {
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buffer = [0u16; 32768];
        let mut length = buffer.len() as u32;
        let ok = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            PWSTR(buffer.as_mut_ptr()),
            &mut length,
        )
        .is_ok();
        let _ = CloseHandle(process);
        if !ok {
            return None;
        }
        Some(PathBuf::from(String::from_utf16_lossy(&buffer[..length as usize])))
    }
}

/// Full paths of the browser processes currently running, one per executable.
fn running_browsers() -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = Vec::new();
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return found;
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut more = Process32FirstW(snapshot, &mut entry).is_ok();
        while more {
            let name: String = entry.szExeFile.iter().take_while(|c| **c != 0).map(|c| char::from_u32(*c as u32).unwrap_or('\0')).collect();
            let candidate = BROWSERS.contains(&name.to_ascii_lowercase().as_str()) || name.eq_ignore_ascii_case("browser.exe");
            if candidate {
                if let Some(path) = process_path(entry.th32ProcessID) {
                    if is_browser(&path) && !found.iter().any(|p| same_path(p, &path)) {
                        found.push(path);
                    }
                }
            }
            more = Process32NextW(snapshot, &mut entry).is_ok();
        }
        let _ = CloseHandle(snapshot);
    }
    found
}

/// The executable Windows uses for web links, from the user's choice in
/// Settings › Default apps.
fn default_browser() -> Option<PathBuf> {
    let prog_id = windows_registry::CURRENT_USER
        .open(r"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice")
        .ok()?
        .get_string("ProgId")
        .ok()?;
    if prog_id.is_empty() {
        return None;
    }
    let command = windows_registry::CLASSES_ROOT
        .open(format!(r"{prog_id}\shell\open\command"))
        .ok()?
        .get_string("")
        .ok()?;
    parse_command_exe(&command)
}

/// Pulls the executable out of a shell command such as
/// `"C:\...\chrome.exe" --single-argument %1`.
fn parse_command_exe(command: &str) -> Option<PathBuf> {
    let command = command.trim();
    if command.is_empty() {
        return None;
    }
    let raw = if let Some(rest) = command.strip_prefix('"') {
        rest.split('"').next().filter(|s| !s.is_empty())?
    } else {
        let lower = command.to_ascii_lowercase();
        match lower.find(".exe") {
            Some(at) => &command[..at + 4],
            None => command.split_whitespace().next()?,
        }
    };
    Some(PathBuf::from(expand_env(raw)))
}

fn expand_env(raw: &str) -> String {
    let mut out = String::new();
    let mut rest = raw;
    while let Some(start) = rest.find('%') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        let Some(end) = after.find('%') else {
            out.push_str(&rest[start..]);
            return out;
        };
        let name = &after[..end];
        match std::env::var(name) {
            Ok(value) => out.push_str(&value),
            Err(_) => {
                out.push('%');
                out.push_str(name);
                out.push('%');
            }
        }
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    out
}

/// The browser to hand the link to: the default browser if it is running,
/// otherwise any other browser that is already open.
fn target_browser() -> Option<PathBuf> {
    let running = running_browsers();
    if running.is_empty() {
        return None;
    }
    if let Some(default) = default_browser() {
        if let Some(open) = running.iter().find(|path| same_path(path, &default)) {
            return Some(open.clone());
        }
    }
    running.into_iter().next()
}

/// Opens `url` in a browser the user already has running. Returns false for
/// non-web addresses, when no browser is running, or when launching fails, so
/// the caller can fall back to its own window.
pub fn open_in_running_browser(url: &str) -> bool {
    let Ok(url) = tauri::Url::parse(url) else {
        return false;
    };
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    let Some(browser) = target_browser() else {
        return false;
    };
    Command::new(browser)
        .arg(url.as_str())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_executable_from_shell_command() {
        let chrome = r#""C:\Program Files\Google\Chrome\Application\chrome.exe" --single-argument %1"#;
        assert_eq!(parse_command_exe(chrome), Some(PathBuf::from(r"C:\Program Files\Google\Chrome\Application\chrome.exe")));
        let edge = r#""C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --single-argument %1"#;
        assert_eq!(parse_command_exe(edge), Some(PathBuf::from(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")));
        let firefox = r#""C:\Program Files\Mozilla Firefox\firefox.exe" -osint -url "%1""#;
        assert_eq!(parse_command_exe(firefox), Some(PathBuf::from(r"C:\Program Files\Mozilla Firefox\firefox.exe")));
        let plain = r"C:\Program Files\Google\Chrome\Application\chrome.exe --single-argument %1";
        assert_eq!(parse_command_exe(plain), Some(PathBuf::from(r"C:\Program Files\Google\Chrome\Application\chrome.exe")));
        assert_eq!(parse_command_exe(""), None);
        assert_eq!(parse_command_exe("   "), None);
    }

    #[test]
    fn recognises_browser_executables() {
        assert!(is_browser(Path::new(r"C:\Program Files\Google\Chrome\Application\chrome.exe")));
        assert!(is_browser(Path::new(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")));
        assert!(is_browser(Path::new(r"C:\Users\A\AppData\Local\CocCoc\Browser\Application\browser.exe")));
        // The app's own WebView2 processes must not count as an open browser.
        assert!(!is_browser(Path::new(r"C:\Program Files (x86)\Microsoft\EdgeWebView\Application\msedgewebview2.exe")));
        assert!(!is_browser(Path::new(r"C:\Program Files\Something\browser.exe")));
        assert!(!is_browser(Path::new(r"C:\Program Files\App\multi-socials.exe")));
    }

    #[test]
    fn expands_environment_variables_in_paths() {
        assert_eq!(expand_env(r"C:\Tools\no-vars\app.exe"), r"C:\Tools\no-vars\app.exe");
        let rendered = expand_env(r"%SystemRoot%\browser.exe");
        assert!(!rendered.contains('%'), "{rendered}");
        // Unknown names are left as typed instead of being dropped.
        assert_eq!(expand_env(r"%MS_NOT_A_REAL_VAR%\browser.exe"), r"%MS_NOT_A_REAL_VAR%\browser.exe");
    }
}
