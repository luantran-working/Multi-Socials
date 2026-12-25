//! Everything the UI can ask for.
//!
//! Commands that touch webviews are async so they run off the main thread;
//! creating a webview from it would deadlock on Windows.

use crate::{
    book::{self, Book},
    browser, memory,
    profile::{parse_url, Profile, Settings, GRIDS},
    proxy::{Proxy, ProxyInput},
    state::{label, lock, main_window, publish, report, show_pages, text, App, Result, Snapshot},
    snippets::Snippet,
    vault::{self, PasswordHash},
    workspaces::Workspace,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State, Theme, Url};
use tauri_plugin_dialog::DialogExt;
use windows::Win32::{
    System::SystemInformation::GetTickCount,
    UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO},
};

#[tauri::command]
pub fn get_state(state: State<'_, App>) -> Snapshot {
    Snapshot::from(&*state.session())
}

#[tauri::command]
pub async fn memory_usage() -> Result<memory::MemoryUsage> {
    memory::process_tree_usage(std::process::id()).map_err(text)
}

// ---------- accounts ----------

#[derive(Deserialize)]
pub struct ProfileInput {
    /// Empty for a new account.
    id: String,
    name: String,
    url: String,
    color: u8,
    group: String,
    note: String,
    muted: bool,
    sleep: bool,
    proxy: Option<ProxyInput>,
}

#[tauri::command]
pub async fn save_profile(app: AppHandle, input: ProfileInput) -> Result<String> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err("Hãy nhập tên tài khoản".into());
    }
    let url = parse_url(&input.url)?.to_string();

    let _ops = state.webview_ops();
    let old = state.session().profile(&input.id).ok().cloned();
    if old.is_none() && !input.id.is_empty() {
        return Err("Không tìm thấy tài khoản".into());
    }
    let saved_proxy = old.as_ref().and_then(|p| p.proxy.as_ref());
    let proxy = input.proxy.map(|p| Proxy::from_input(p, saved_proxy)).transpose()?;
    let (id, reopen) = {
        let mut s = state.session();
        let id = if old.is_none() { s.store.new_id() } else { input.id };
        let profile = Profile {
            id: id.clone(),
            name,
            url,
            color: input.color,
            group: input.group.trim().into(),
            note: input.note.trim().into(),
            muted: input.muted,
            sleep: input.sleep,
            pinned: old.as_ref().is_some_and(|o| o.pinned),
            used: old.as_ref().map_or(0, |o| o.used),
            proxy,
        };
        // Proxy and address only apply when the webview is created.
        let reopen = old.as_ref().is_some_and(|o| o.url != profile.url || o.proxy != profile.proxy);
        match s.store.profiles.iter_mut().find(|p| p.id == id) {
            Some(slot) => *slot = profile,
            None => s.store.profiles.push(profile),
        }
        s.store.group_profiles();
        (id, reopen)
    };
    if reopen && app.get_webview(&label(&id)).is_some() {
        browser::discard(&app, &id)?;
        browser::ensure(&app, &id)?;
    }
    publish(&app);
    state.save()?;
    Ok(id)
}

#[tauri::command]
pub async fn delete_profile(app: AppHandle, id: String) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let _ops = state.webview_ops();
    state.session().profile(&id)?;
    browser::discard(&app, &id)?;
    {
        let mut s = state.session();
        s.close(&id);
        s.store.profiles.retain(|p| p.id != id);
        s.store.tidy_workspaces();
        // Recorded first: if deleting fails now, the next start retries.
        s.store.trash.push(id.clone());
    }
    lock(&state.book).forget_account(&id);
    wake_visible(&app);
    publish(&app);
    state.save()?;
    book::save(&app)?;
    empty_trash(&state)
}

/// Deletes the session folders of removed accounts.
pub fn empty_trash(state: &App) -> Result<()> {
    let trash = state.session().store.trash.clone();
    for id in &trash {
        let dir = state.session_dir(id);
        remove_dir(&dir);
    }
    state.session().store.trash.retain(|id| state_dir_exists(&state.data_dir, id));
    state.save()
}

/// Returns whether the folder is gone.
pub fn remove_dir(dir: &Path) -> bool {
    // Child processes may hold files for a moment after the browser exits.
    for _ in 0..20 {
        if !dir.exists() || std::fs::remove_dir_all(dir).is_ok() {
            return true;
        }
        thread::sleep(Duration::from_millis(250));
    }
    false
}

fn state_dir_exists(data_dir: &Path, id: &str) -> bool {
    data_dir.join("sessions").join(id).exists()
}

#[tauri::command]
pub async fn move_profile(app: AppHandle, id: String, before: Option<String>, group: String, pinned: bool) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    state.session().store.move_profile(&id, before.as_deref(), &group, pinned);
    publish(&app);
    state.save()
}

/// Puts an account in another group; a pinned one stays pinned.
pub fn regroup(app: &AppHandle, id: &str, group: &str) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    {
        let mut s = state.session();
        if let Some(p) = s.store.profiles.iter_mut().find(|p| p.id == id) {
            p.group = group.into();
        }
        s.store.group_profiles();
    }
    publish(app);
    state.save()
}

/// Shows an account and gives it the keyboard. Not for the main thread.
pub fn open(app: &AppHandle, id: &str) -> Result<()> {
    open_at(app, id, None)
}

/// The same, going to an address unless the account is already there.
pub fn open_at(app: &AppHandle, id: &str, url: Option<Url>) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let _ops = state.webview_ops();
    let webview = browser::ensure(app, id)?;
    if let Some(url) = url {
        if !webview.url().is_ok_and(|now| now == url) {
            webview.navigate(url).map_err(text)?;
        }
    }
    {
        let mut s = state.session();
        if !s.store.open.iter().any(|p| p == id) {
            s.store.open.push(id.into());
        }
        if let Some(p) = s.store.profiles.iter_mut().find(|p| p.id == id) {
            p.used = crate::notify::now_ms();
        }
        s.show(id);
    }
    show_pages(app);
    publish(app);
    webview.set_focus().map_err(text)?;
    state.save()
}

#[tauri::command]
pub async fn open_profile(app: AppHandle, id: String) -> Result<()> {
    open(&app, &id)
}

/// Panes can be refilled with accounts that have no webview yet.
pub fn wake_visible(app: &AppHandle) {
    let panes = app.state::<App>().session().store.panes.clone();
    for id in panes {
        if let Err(e) = browser::ensure(app, &id) {
            report(app, e);
        }
    }
}

#[tauri::command]
pub async fn close_profile(app: AppHandle, id: String) -> Result<()> {
    close(&app, &[id])
}

/// Not for the main thread.
pub fn close(app: &AppHandle, ids: &[String]) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let _ops = state.webview_ops();
    {
        let mut s = state.session();
        // All leave first, so none is brought on screen just to be closed.
        s.store.open.retain(|p| !ids.contains(p));
        ids.iter().for_each(|id| s.close(id));
    }
    for webview in ids.iter().filter_map(|id| app.get_webview(&label(id))) {
        let _ = webview.hide();
    }
    wake_visible(app);
    publish(app);
    for id in ids {
        browser::discard(app, id)?;
    }
    state.save()
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Navigation {
    Back,
    Forward,
    Reload,
    Home,
}

#[tauri::command]
pub async fn navigate(app: AppHandle, id: String, to: Navigation) -> Result<()> {
    go(&app, &id, to)
}

pub fn go(app: &AppHandle, id: &str, to: Navigation) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let webview = app.get_webview(&label(id)).ok_or("Tài khoản này chưa mở")?;
    match to {
        Navigation::Back => webview.eval("history.back()"),
        Navigation::Forward => webview.eval("history.forward()"),
        Navigation::Reload => webview.reload(),
        Navigation::Home => {
            let url = parse_url(&state.session().profile(id)?.url)?;
            webview.navigate(url)
        }
    }
    .map_err(text)
}

#[tauri::command]
pub async fn set_muted(app: AppHandle, id: String, muted: bool) -> Result<()> {
    mute(&app, &[id], muted)
}

pub fn mute(app: &AppHandle, ids: &[String], muted: bool) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    for p in state.session().store.profiles.iter_mut().filter(|p| ids.contains(&p.id)) {
        p.muted = muted;
    }
    publish(app);
    state.save()
}

// ---------- layout ----------

#[tauri::command]
pub async fn set_grid(app: AppHandle, grid: usize) -> Result<()> {
    if !GRIDS.contains(&grid) {
        return Err("Chỉ chia được 1, 2, 4, 6 hoặc 9 ô".into());
    }
    let state = app.state::<App>();
    state.require_unlocked()?;
    let _ops = state.webview_ops();
    {
        let mut s = state.session();
        s.store.grid = grid;
        s.fit_panes();
    }
    wake_visible(&app);
    publish(&app);
    state.save()
}

/// Shows the next or previous batch of open accounts. Not for the main thread.
pub fn turn(app: &AppHandle, step: isize) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let _ops = state.webview_ops();
    state.session().turn_page(step);
    show_pages(app);
    wake_visible(app);
    publish(app);
    state.save()
}

#[tauri::command]
pub async fn turn_page(app: AppHandle, step: isize) -> Result<()> {
    turn(&app, step)
}

pub fn collapse(app: &AppHandle, collapsed: bool) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    state.session().store.collapsed = collapsed;
    publish(app);
    state.save()
}

#[tauri::command]
pub async fn set_collapsed(app: AppHandle, collapsed: bool) -> Result<()> {
    collapse(&app, collapsed)
}

/// Makes room below the pages for a message.
#[tauri::command]
pub async fn set_banner(app: AppHandle, banner: bool) {
    app.state::<App>().session().banner = banner;
    publish(&app);
}

#[tauri::command]
pub async fn get_icons(app: AppHandle) -> Result<HashMap<String, String>> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    Ok(crate::icons::all(&state))
}

/// `done` marks the end of a drag; only then is it written to disk.
#[tauri::command]
pub async fn set_ratio(app: AppHandle, x: f64, y: f64, done: bool) -> Result<()> {
    let state = app.state::<App>();
    state.session().store.set_ratio(x, y);
    publish(&app);
    if done {
        state.save()?;
    }
    Ok(())
}

/// Hides the pages while the UI shows a form in their place.
#[tauri::command]
pub async fn set_overlay(app: AppHandle, overlay: bool) -> Result<()> {
    app.state::<App>().session().overlay = overlay;
    publish(&app);
    Ok(())
}

/// Reopens the accounts from last time, also while locked so that messages
/// arrive. Safe to call again after the UI reloads.
#[tauri::command]
pub async fn restore_session(app: AppHandle) -> Result<()> {
    let state = app.state::<App>();
    let _ops = state.webview_ops();
    state.session().overlay = false;
    let failures = wake_open(&app);
    if failures.is_empty() {
        Ok(())
    } else {
        Err(failures.join("; "))
    }
}

/// Starts every open account except those that may sleep off screen. Returns
/// what went wrong. Caller holds `webview_ops`.
pub fn wake_open(app: &AppHandle) -> Vec<String> {
    let state = app.state::<App>();
    let wake = {
        let mut s = state.session();
        let mut wake = s.store.panes.clone();
        for id in s.store.open.clone() {
            if wake.contains(&id) {
                continue;
            }
            if s.profile(&id).is_ok_and(|p| p.sleep) {
                if app.get_webview(&label(&id)).is_none() {
                    s.asleep.insert(id);
                }
            } else {
                wake.push(id);
            }
        }
        wake
    };
    let mut failures = Vec::new();
    for id in wake {
        if let Err(e) = browser::ensure(app, &id) {
            failures.push(e);
        }
        publish(app);
    }
    publish(app);
    failures
}

// ---------- proxy ----------

#[tauri::command]
pub async fn check_proxy(app: AppHandle, id: String, proxy: ProxyInput) -> Result<String> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let saved = state.session().profile(&id).ok().and_then(|p| p.proxy.clone());
    crate::proxy::check(&Proxy::from_input(proxy, saved.as_ref())?)
}

// ---------- settings and lock ----------

pub fn apply_theme(app: &AppHandle) {
    let theme = match app.state::<App>().session().store.settings.theme.as_str() {
        "light" => Some(Theme::Light),
        "dark" => Some(Theme::Dark),
        _ => None,
    };
    if let Ok(window) = main_window(app) {
        let _ = window.set_theme(theme);
    }
}

#[tauri::command]
pub async fn save_settings(app: AppHandle, settings: Settings) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    state.session().store.settings = Settings {
        sleep_minutes: settings.sleep_minutes.clamp(1, 24 * 60),
        lock_minutes: settings.lock_minutes.min(24 * 60),
        quiet_from: settings.quiet_from.min(24 * 60 - 1),
        quiet_to: settings.quiet_to.min(24 * 60 - 1),
        ..settings
    };
    let (open, save) = {
        let s = state.session();
        (s.store.open.clone(), s.store.settings.save_passwords)
    };
    for webview in open.iter().filter_map(|id| app.get_webview(&label(id))) {
        browser::set_save_passwords(&webview, save);
    }
    apply_theme(&app);
    publish(&app);
    state.save()
}

const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";

#[tauri::command]
pub async fn get_autostart(app: AppHandle) -> bool {
    windows_registry::CURRENT_USER
        .open(RUN_KEY)
        .and_then(|k| k.get_string(&app.config().identifier))
        .is_ok()
}

#[tauri::command]
pub async fn set_autostart(app: AppHandle, enabled: bool) -> Result<()> {
    app.state::<App>().require_unlocked()?;
    let name = &app.config().identifier;
    let change = || -> std::result::Result<(), String> {
        let key = windows_registry::CURRENT_USER.create(RUN_KEY).map_err(text)?;
        if enabled {
            let exe = std::env::current_exe().map_err(text)?;
            key.set_string(name, format!("\"{}\" --hidden", exe.display())).map_err(text)
        } else if key.get_string(name).is_ok() {
            key.remove_value(name).map_err(text)
        } else {
            Ok(())
        }
    };
    change().map_err(|e| format!("Không đổi được chế độ khởi động cùng Windows: {e}"))
}

/// An empty `new` removes the password.
#[tauri::command]
pub async fn set_password(app: AppHandle, current: String, new: String) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let saved = state.session().store.password.clone();
    if let Some(hash) = saved {
        if !hash.matches(&current) {
            thread::sleep(Duration::from_secs(1));
            return Err("Mật khẩu hiện tại không đúng".into());
        }
    }
    let hash = if new.is_empty() { None } else { Some(PasswordHash::new(&new)?) };
    state.session().store.password = hash;
    publish(&app);
    state.save()
}

pub fn lock_now(app: &AppHandle) {
    let state = app.state::<App>();
    {
        let mut s = state.session();
        if s.locked || s.store.password.is_none() {
            return;
        }
        s.locked = true;
        s.overlay = false;
    }
    let hidden = browser::hide_popups(app);
    lock(&state.notices).hidden_popups = hidden;
    publish(app);
    // Keystrokes must not keep going to the page that was just hidden.
    if let Some(ui) = app.get_webview(crate::state::UI) {
        let _ = ui.set_focus();
    }
}

#[tauri::command]
pub async fn lock_app(app: AppHandle) {
    lock_now(&app);
}

#[tauri::command]
pub async fn unlock(app: AppHandle, password: String) -> Result<()> {
    let state = app.state::<App>();
    let saved = state.session().store.password.clone();
    if saved.is_some_and(|hash| !hash.matches(&password)) {
        thread::sleep(Duration::from_secs(1)); // slows down guessing
        return Err("Mật khẩu không đúng".into());
    }
    state.session().locked = false;
    browser::show_popups(std::mem::take(&mut lock(&state.notices).hidden_popups));
    publish(&app);
    Ok(())
}

// ---------- backup ----------

#[derive(Serialize, Deserialize)]
struct Backup {
    accounts: Vec<BackupAccount>,
    /// Missing in files from version 1.0.
    #[serde(default)]
    snippets: Vec<Snippet>,
    #[serde(default)]
    workspaces: Vec<Workspace>,
    #[serde(default)]
    book: Book,
}

#[derive(Serialize, Default)]
pub struct Restored {
    accounts: usize,
    snippets: usize,
    workspaces: usize,
    customers: usize,
    reminders: usize,
}

/// Proxy passwords travel in clear inside the encrypted file, because
/// `Proxy::secret` can only be read on the PC that wrote it.
#[derive(Serialize, Deserialize)]
struct BackupAccount {
    #[serde(flatten)]
    profile: Profile,
    proxy_password: String,
}

/// The harness cannot operate native dialogs.
fn harness_path() -> Option<PathBuf> {
    if cfg!(feature = "harness") {
        std::env::var_os("MS_BACKUP_FILE").map(PathBuf::from)
    } else {
        None
    }
}

/// Returns false if the user cancelled the dialog.
#[tauri::command]
pub async fn export_backup(app: AppHandle, password: String) -> Result<bool> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    vault::check_length(&password)?;
    let (profiles, snippets, workspaces) = {
        let s = state.session();
        (s.store.profiles.clone(), s.store.snippets.clone(), s.store.workspaces.clone())
    };
    let book = lock(&state.book).clone();
    let accounts = profiles
        .into_iter()
        .map(|mut profile| {
            let proxy_password = match &mut profile.proxy {
                Some(p) => {
                    let password = p.password().map_err(|e| format!("{}: {e}", profile.name))?;
                    p.secret.clear();
                    password
                }
                None => String::new(),
            };
            Ok(BackupAccount { profile, proxy_password })
        })
        .collect::<Result<Vec<_>>>()?;
    let plain = serde_json::to_vec(&Backup { accounts, snippets, workspaces, book }).map_err(text)?;
    let file = vault::seal(&plain, &password)?;

    let path = match harness_path() {
        Some(path) => path,
        None => {
            let chosen = app
                .dialog()
                .file()
                .set_parent(&main_window(&app)?)
                .set_title("Lưu bản sao lưu")
                .set_file_name("Multi-Socials.msbackup")
                .add_filter("Bản sao lưu Multi-Socials", &["msbackup"])
                .blocking_save_file();
            match chosen {
                Some(path) => path.into_path().map_err(text)?,
                None => return Ok(false),
            }
        }
    };
    std::fs::write(path, file).map_err(|e| format!("Không ghi được file: {e}"))?;
    Ok(true)
}

/// Returns what was added, or nothing if cancelled.
#[tauri::command]
pub async fn import_backup(app: AppHandle, password: String) -> Result<Option<Restored>> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let path = match harness_path() {
        Some(path) => path,
        None => {
            let chosen = app
                .dialog()
                .file()
                .set_parent(&main_window(&app)?)
                .set_title("Chọn bản sao lưu")
                .add_filter("Bản sao lưu Multi-Socials", &["msbackup"])
                .blocking_pick_file();
            match chosen {
                Some(path) => path.into_path().map_err(text)?,
                None => return Ok(None),
            }
        }
    };
    let file = std::fs::read(path).map_err(|e| format!("Không đọc được file: {e}"))?;
    let plain = vault::unseal(&file, &password)?;
    let backup: Backup = serde_json::from_slice(&plain)
        .map_err(|_| "Nội dung bản sao lưu không đúng định dạng".to_string())?;

    // Everything is checked before anything is added.
    let mut incoming = Vec::new();
    for account in backup.accounts {
        let mut p = account.profile;
        p.url = parse_url(&p.url)?.to_string();
        if let Some(x) = &p.proxy {
            let secret = vault::protect(&account.proxy_password)?;
            p.proxy = Some(Proxy::new(x.scheme, &x.host, x.port, &x.user, secret)?);
        }
        incoming.push(p);
    }
    let customers = backup.book.customers.into_iter().map(book::clean).collect::<Result<Vec<_>>>()?;
    let incoming_book = Book { customers, ..backup.book };

    // Account ids in the file, and what each is called here.
    let mut ids = HashMap::new();
    let mut added = Restored::default();
    {
        let mut s = state.session();
        for mut p in incoming {
            if let Some(known) = s.store.profiles.iter().find(|q| q.name == p.name && q.url == p.url) {
                ids.insert(p.id, known.id.clone());
                continue;
            }
            // A fresh id: the old one may name another account's session here.
            let id = s.store.new_id();
            ids.insert(std::mem::replace(&mut p.id, id.clone()), id);
            s.store.profiles.push(p);
            added.accounts += 1;
        }
        s.store.group_profiles();
        for mut snippet in backup.snippets {
            let known = |x: &Snippet| x.title == snippet.title && x.text == snippet.text;
            if s.store.snippets.iter().any(known) {
                continue;
            }
            snippet.id = s.store.new_id();
            s.store.snippets.push(snippet);
            added.snippets += 1;
        }
        for mut w in backup.workspaces {
            if s.store.workspaces.iter().any(|x| x.name == w.name) {
                continue;
            }
            w.id = s.store.new_id();
            w.open = w.open.iter().filter_map(|id| ids.get(id).cloned()).collect();
            w.panes = w.panes.iter().filter_map(|id| ids.get(id).cloned()).collect();
            s.store.workspaces.push(w);
            added.workspaces += 1;
        }
        s.store.tidy_workspaces();
    }
    (added.customers, added.reminders) =
        lock(&state.book).merge(incoming_book, |id| ids.get(id).cloned().unwrap_or_default());
    publish(&app);
    state.save()?;
    book::save(&app)?;
    Ok(Some(added))
}

// ---------- background work ----------

/// Length of a "minute" for sleep and lock; the harness shortens it.
fn minutes(n: u32) -> Duration {
    let ms = if cfg!(feature = "harness") {
        std::env::var("MS_MINUTE_MS").ok().and_then(|v| v.parse().ok())
    } else {
        None
    };
    Duration::from_millis(ms.unwrap_or(60_000)) * n
}

fn time_since_input() -> Duration {
    let mut info = LASTINPUTINFO {
        cbSize: size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    unsafe {
        if !GetLastInputInfo(&mut info).as_bool() {
            return Duration::ZERO;
        }
        Duration::from_millis(GetTickCount().wrapping_sub(info.dwTime) as u64)
    }
}

/// Puts unused accounts to sleep and locks the app when the PC is idle.
pub fn start_housekeeping(app: AppHandle) {
    let mut quiet = Vec::new();
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(2000));
        let state = app.state::<App>();
        book::remind(&app);
        // Quiet hours begin and end by themselves.
        let now_quiet = state.session().quiet_accounts();
        if now_quiet != quiet {
            quiet = now_quiet;
            publish(&app);
        } else if !quiet.is_empty() {
            // The user may have come back to the window or left it.
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || browser::apply_mutes(&handle));
        }
        let (sleepy, lock_after) = {
            let s = state.session();
            let limit = minutes(s.store.settings.sleep_minutes);
            let now = Instant::now();
            let sleepy: Vec<String> = s
                .store
                .profiles
                .iter()
                .filter(|p| p.sleep && !s.asleep.contains(&p.id))
                .filter(|p| s.hidden_since.get(&p.id).is_some_and(|t| now - *t >= limit))
                .map(|p| p.id.clone())
                .collect();
            let after = s.store.settings.lock_minutes;
            (sleepy, (after > 0 && !s.locked).then(|| minutes(after)))
        };
        if lock_after.is_some_and(|limit| time_since_input() >= limit) {
            lock_now(&app);
        }
        for id in sleepy {
            let _ops = state.webview_ops();
            {
                let mut s = state.session();
                // It may have been opened while waiting for the lock.
                if s.store.panes.contains(&id) || !s.store.open.contains(&id) {
                    continue;
                }
                s.asleep.insert(id.clone());
            }
            if let Err(e) = browser::discard(&app, &id) {
                report(&app, e);
            }
            publish(&app);
        }
    });
}
