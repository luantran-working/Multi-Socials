//! Unread counts, Windows notifications, taskbar and tray badges.

use crate::state::{lock, main_window, publish, App, Result, UI};
use serde::Serialize;
use std::{
    collections::{HashMap, VecDeque},
    sync::Arc,
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{image::Image, AppHandle, Emitter, Manager};
use tauri_winrt_notification::Toast;
use windows::Win32::{
    System::SystemInformation::GetLocalTime,
    UI::WindowsAndMessaging::{GetForegroundWindow, IsIconic},
};

pub const TRAY: &str = "tray";

#[derive(Default)]
pub struct Notices {
    /// Bumped on every title change, so a delayed check can tell it is stale.
    title_changes: HashMap<String, u64>,
    /// Last notification a page sent by itself.
    page_sent: HashMap<String, Instant>,
    badge: Option<u32>,
    pub hidden_popups: Vec<isize>,
    /// Newest first. Kept in memory only: these are private messages.
    history: VecDeque<Entry>,
}

const HISTORY: usize = 100;

#[derive(Serialize, Clone)]
pub struct Entry {
    account: String,
    title: String,
    body: String,
    /// ms since 1970
    at: u64,
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

pub fn local_minute() -> u32 {
    let t = unsafe { GetLocalTime() };
    t.wHour as u32 * 60 + t.wMinute as u32
}

#[tauri::command]
pub async fn get_history(app: AppHandle) -> Result<Vec<Entry>> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let history = lock(&state.notices).history.iter().cloned().collect();
    Ok(history)
}

#[tauri::command]
pub async fn clear_history(app: AppHandle) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    lock(&state.notices).history.clear();
    let _ = app.emit_to(UI, "history", ());
    Ok(())
}

/// Pauses notifications until a moment in ms since 1970; 0 ends the pause.
#[tauri::command]
pub async fn set_quiet(app: AppHandle, until: u64) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    state.session().store.quiet_until = until;
    publish(&app);
    state.save()
}

/// `settled` is false while a page is still loading, when its count reflects
/// old messages rather than new ones.
pub fn title_changed(app: &AppHandle, id: &str, count: u32, settled: bool) {
    let state = app.state::<App>();
    let change = {
        let mut notices = lock(&state.notices);
        let n = notices.title_changes.entry(id.into()).or_default();
        *n += 1;
        *n
    };
    let before = state.session().unread.get(id).copied().unwrap_or(0);
    if count == before {
        return;
    }
    let (app, id) = (app.clone(), id.to_string());
    if count > before {
        state.session().unread.insert(id.clone(), count);
        publish(&app);
        if settled {
            thread::spawn(move || {
                // Give the page a moment to send its own, more detailed one.
                thread::sleep(Duration::from_millis(1500));
                let state = app.state::<App>();
                let page_did = lock(&state.notices)
                    .page_sent
                    .get(&id)
                    .is_some_and(|t| t.elapsed() < Duration::from_secs(10));
                if !page_did {
                    toast(&app, &id, None, None, format!("{count} thông báo chưa đọc"));
                }
            });
        }
        return;
    }
    // Sites blink their title ("(2) Facebook" / "Lan đã nhắn tin"), so a lower
    // count only counts once it has stayed.
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(3));
        let state = app.state::<App>();
        if lock(&state.notices).title_changes.get(&id) == Some(&change) {
            let mut s = state.session();
            if count == 0 {
                s.missed.remove(&id); // read, maybe on a phone
            }
            s.unread.insert(id, count);
            drop(s);
            publish(&app);
        }
    });
}

pub fn page_notification(app: &AppHandle, id: &str, title: String, body: String, note: u64) {
    let state = app.state::<App>();
    lock(&state.notices).page_sent.insert(id.into(), Instant::now());
    let (app, id) = (app.clone(), id.to_string());
    thread::spawn(move || {
        toast(&app, &id, Some(note), Some(title), body);
        publish(&app); // the badge
    });
}

/// `note` is the page's own notification, if that is what this is about.
fn toast(app: &AppHandle, id: &str, note: Option<u64>, title: Option<String>, body: String) {
    let state = app.state::<App>();
    let focused = in_foreground(app);
    let (heading, body) = {
        let mut s = state.session();
        let Ok(profile) = s.profile(id).cloned() else { return };
        let watching = focused && s.pages_visible() && s.store.panes.iter().any(|p| p == id);
        if watching {
            return;
        }
        if note.is_some() {
            *s.missed.entry(id.into()).or_default() += 1;
        }
        let mut notices = lock(&state.notices);
        notices.history.push_front(Entry {
            account: id.into(),
            title: title.clone().unwrap_or_default(),
            body: body.clone(),
            at: now_ms(),
        });
        notices.history.truncate(HISTORY);
        drop(notices);
        let _ = app.emit_to(UI, "history", ());
        let quiet = s.store.is_quiet(&profile.group, now_ms(), local_minute());
        if quiet || profile.muted || !s.store.settings.notifications {
            return;
        }
        if s.locked {
            ("Multi-Socials".to_string(), "Có thông báo mới".to_string())
        } else {
            let body = match title {
                Some(title) => format!("{title}\n{body}"),
                None => body,
            };
            (profile.name.clone(), body)
        }
    };
    let (click_app, click_id) = (app.clone(), id.to_string());
    pop(app, &heading, &body, move || {
        show_window(&click_app);
        // Fails while locked, which is intended.
        if crate::commands::open(&click_app, &click_id).is_ok() {
            if let Some(note) = note {
                crate::browser::click_note(&click_app, note);
            }
        }
    });
}

/// Shows one right away, so the user can tell whether Windows lets them through.
#[tauri::command]
pub async fn test_notification(app: AppHandle) -> Result<()> {
    app.state::<App>().require_unlocked()?;
    let click_app = app.clone();
    pop(&app, "Multi-Socials", "Thông báo đang hoạt động. Tin mới sẽ hiện như thế này.", move || {
        show_window(&click_app)
    });
    Ok(())
}

/// Shows a Windows notification. `click` runs on its own thread.
pub fn pop(app: &AppHandle, heading: &str, body: &str, click: impl Fn() + Send + Sync + 'static) {
    if cfg!(feature = "harness") && std::env::var_os("MS_CLICK_TOASTS").is_some() {
        click();
    }
    let click = Arc::new(click);
    let result = Toast::new(&app.config().identifier)
        .title(heading)
        .text1(body)
        .on_activated(move |_| {
            let click = click.clone();
            thread::spawn(move || click());
            Ok(())
        })
        .show();
    if let Err(e) = result {
        eprintln!("notification failed: {e}");
    }
}

/// Asks Windows rather than tao: the keyboard focus usually sits in a page,
/// which belongs to another process.
pub fn in_foreground(app: &AppHandle) -> bool {
    main_window(app)
        .and_then(|w| w.hwnd().map_err(|e| e.to_string()))
        .is_ok_and(|h| unsafe { GetForegroundWindow() == h && !IsIconic(h).as_bool() })
}

pub fn show_window(app: &AppHandle) {
    if let Ok(window) = main_window(app) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        // Coming back from the tray does not resize the window.
        let _ = app.run_on_main_thread(move || {
            let _ = crate::state::layout(&window);
        });
    }
}

/// Windows only shows notifications from apps it has a name for. The installer
/// creates that too; this also covers running the .exe directly.
pub fn register(app: &AppHandle) -> windows_registry::Result<()> {
    let icon = app.state::<App>().data_dir.join("icon.png");
    let _ = std::fs::write(&icon, include_bytes!("../icons/icon.png"));
    let key = windows_registry::CURRENT_USER.create(format!(
        "Software\\Classes\\AppUserModelId\\{}",
        app.config().identifier
    ))?;
    key.set_string("DisplayName", "Multi-Socials")?;
    key.set_string("IconUri", icon.to_string_lossy())
}

/// Main thread only.
pub fn refresh_badges(app: &AppHandle) {
    let state = app.state::<App>();
    let total = state.session().total_unread();
    if lock(&state.notices).badge.replace(total) == Some(total) {
        return;
    }
    if let Some(window) = app.get_window("main") {
        let icon = (total > 0).then(|| badge(total));
        let _ = window.set_overlay_icon(icon);
    }
    if let (Some(tray), Some(base)) = (app.tray_by_id(TRAY), app.default_window_icon()) {
        let _ = tray.set_icon(Some(if total > 0 { with_dot(base) } else { base.clone().to_owned() }));
        let _ = tray.set_tooltip(Some(match total {
            0 => "Multi-Socials".to_string(),
            n => format!("Multi-Socials: {n} chưa đọc"),
        }));
    }
}

const RED: [u8; 4] = [0xD6, 0x24, 0x4E, 255];
const WHITE: [u8; 4] = [255; 4];

fn in_circle(x: f64, y: f64, cx: f64, cy: f64, r: f64) -> bool {
    (x - cx).powi(2) + (y - cy).powi(2) <= r * r
}

/// 32x32 red disc with the count, "9+" above nine.
fn badge(count: u32) -> Image<'static> {
    // 3x5 pixel digits, one row per octal digit.
    const DIGITS: [u16; 10] = [
        0o75557, 0o26227, 0o71747, 0o71717, 0o55711, 0o74717, 0o74757, 0o71111, 0o75757, 0o75717,
    ];
    const PLUS: u16 = 0o02720;
    let glyphs = if count > 9 { vec![DIGITS[9], PLUS] } else { vec![DIGITS[count as usize]] };
    const SIZE: usize = 32;
    let zoom = if glyphs.len() == 1 { 4 } else { 3 };
    let width = (glyphs.len() * 4 - 1) * zoom;
    let (left, top) = ((SIZE - width) / 2, (SIZE - 5 * zoom) / 2);
    let mut rgba = vec![0; SIZE * SIZE * 4];
    for y in 0..SIZE {
        for x in 0..SIZE {
            if !in_circle(x as f64 + 0.5, y as f64 + 0.5, 16.0, 16.0, 16.0) {
                continue;
            }
            let ink = x >= left && y >= top && {
                let (gx, gy) = ((x - left) / zoom, (y - top) / zoom);
                gy < 5
                    && gx % 4 < 3
                    && glyphs.get(gx / 4).is_some_and(|g| g >> (14 - gy * 3 - gx % 4) & 1 == 1)
            };
            let at = (y * SIZE + x) * 4;
            rgba[at..at + 4].copy_from_slice(if ink { &WHITE } else { &RED });
        }
    }
    Image::new_owned(rgba, SIZE as u32, SIZE as u32)
}

fn with_dot(base: &Image<'_>) -> Image<'static> {
    let (w, h) = (base.width(), base.height());
    let mut rgba = base.rgba().to_vec();
    let r = w as f64 * 0.28;
    for y in 0..h {
        for x in 0..w {
            if in_circle(x as f64 + 0.5, y as f64 + 0.5, w as f64 - r, h as f64 - r, r) {
                let at = ((y * w + x) * 4) as usize;
                rgba[at..at + 4].copy_from_slice(&RED);
            }
        }
    }
    Image::new_owned(rgba, w, h)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn badge_draws_the_digit() {
        let picture = |n| {
            let img = badge(n);
            (0..32 * 32)
                .filter(|i| img.rgba()[i * 4..i * 4 + 4] == WHITE)
                .collect::<Vec<_>>()
        };
        assert_eq!(picture(8).len(), 13 * 16); // an 8 lights 13 of 15 cells
        assert_ne!(picture(3), picture(5));
        assert_eq!(picture(10), picture(99));
    }
}
