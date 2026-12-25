//! What can be done to an account from its right-click menu or detail page.
//! The menu is a native one: the pages would cover a menu drawn by the UI.

use crate::{
    book::{read_page, PageInfo},
    browser, commands, memory,
    profile::{Profile, GRIDS},
    snippets,
    state::{label, lock, main_window, publish, report, show_pages, text, App, Result, UI},
};
use serde::Serialize;
use std::{fs, path::Path};
use tauri::{
    menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder},
    AppHandle, Emitter, LogicalPosition, Manager, Wry,
};

/// A single & would underline the next letter.
fn plain(name: &str) -> String {
    name.replace('&', "&&")
}

fn popup(app: &AppHandle, menu: Menu<Wry>, x: f64, y: f64) -> Result<()> {
    main_window(app)?.popup_menu_at(&menu, LogicalPosition::new(x, y)).map_err(text)
}

#[tauri::command]
pub async fn account_menu(app: AppHandle, id: String, x: f64, y: f64) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let (p, open, live, shown, groups) = {
        let s = state.session();
        let mut groups: Vec<String> = Vec::new();
        for q in s.store.profiles.iter().filter(|q| !q.group.is_empty()) {
            if !groups.contains(&q.group) {
                groups.push(q.group.clone());
            }
        }
        let open = s.store.open.contains(&id);
        let live = open && !s.asleep.contains(&id);
        (s.profile(&id)?.clone(), open, live, s.store.panes.contains(&id), groups)
    };
    let build = || -> tauri::Result<Menu<Wry>> {
        let item = |action: &str, title: &str, enabled: bool| {
            MenuItemBuilder::with_id(format!("account|{id}|{action}"), title).enabled(enabled).build(&app)
        };
        let mut group = SubmenuBuilder::new(&app, "Chuyển vào nhóm");
        for name in &groups {
            let entry = MenuItemBuilder::with_id(format!("account|{id}|group|{name}"), plain(name));
            group = group.item(&entry.enabled(*name != p.group).build(&app)?);
        }
        if !groups.is_empty() {
            group = group.separator();
        }
        let none = MenuItemBuilder::with_id(format!("account|{id}|group|"), "Không nhóm");
        let group = group.item(&none.enabled(!p.group.is_empty()).build(&app)?).build()?;
        MenuBuilder::new(&app)
            .item(&item("open", "Mở", true)?)
            .item(&item("beside", "Mở cạnh tài khoản đang xem", !shown)?)
            .item(&item("detail", "Chi tiết", true)?)
            .separator()
            .item(&item("pin", if p.pinned { "Bỏ ghim" } else { "Ghim lên đầu" }, true)?)
            .item(&group)
            .item(&item("mute", if p.muted { "Bật âm thanh và thông báo" } else { "Tắt âm thanh và thông báo" }, true)?)
            .separator()
            .item(&item("reload", "Tải lại trang", live)?)
            .item(&item("home", "Về trang đầu", live)?)
            .item(&item("copy", "Chép link trang đang xem", live)?)
            .separator()
            .item(&item("edit", "Sửa…", true)?)
            .item(&item("duplicate", "Nhân bản", true)?)
            .item(&item("sleep", "Cho ngủ ngay", live)?)
            .item(&item("close", "Đóng", open)?)
            .item(&item("delete", "Xóa…", true)?)
            .build()
    };
    popup(&app, build().map_err(text)?, x, y)
}

/// The menu of a group heading; `pinned` is the section of pinned accounts.
#[tauri::command]
pub async fn group_menu(app: AppHandle, group: String, pinned: bool, x: f64, y: f64) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let members = members(&state, &group, pinned);
    let (any_open, all_muted) = {
        let s = state.session();
        (members.iter().any(|p| s.store.open.contains(&p.id)), members.iter().all(|p| p.muted))
    };
    let build = || -> tauri::Result<Menu<Wry>> {
        let item = |action: &str, title: &str, enabled: bool| {
            let id = format!("group|{action}|{pinned}|{group}");
            MenuItemBuilder::with_id(id, title).enabled(enabled).build(&app)
        };
        MenuBuilder::new(&app)
            .item(&item("view", &format!("Xem cả {} tài khoản", members.len()), true)?)
            .item(&item(if all_muted { "unmute" } else { "mute" }, if all_muted { "Bật tiếng cả nhóm" } else { "Tắt tiếng cả nhóm" }, true)?)
            .item(&item("close", "Đóng cả nhóm", any_open)?)
            .build()
    };
    popup(&app, build().map_err(text)?, x, y)
}

fn members(state: &App, group: &str, pinned: bool) -> Vec<Profile> {
    let s = state.session();
    let belongs = |p: &&Profile| if pinned { p.pinned } else { !p.pinned && p.group == group };
    s.store.profiles.iter().filter(belongs).cloned().collect()
}

/// Every native menu ends up here, on the main thread; ids of others (the
/// tray's) are ignored.
pub fn menu_event(app: &AppHandle, id: &str) {
    let parts: Vec<String> = id.splitn(4, '|').map(String::from).collect();
    let app = app.clone();
    std::thread::spawn(move || {
        let parts: Vec<&str> = parts.iter().map(String::as_str).collect();
        let done = match parts[..] {
            ["account", id, "group", group] => commands::regroup(&app, id, group),
            ["account", id, action] => act(&app, id, action),
            ["group", action, pinned, group] => act_on_group(&app, action, group, pinned == "true"),
            _ => Ok(()),
        };
        if let Err(e) = done {
            report(&app, e);
        }
    });
}

#[tauri::command]
pub async fn account_action(app: AppHandle, id: String, action: String) -> Result<()> {
    act(&app, &id, &action)
}

#[derive(Serialize, Clone)]
struct ShowAccount<'a> {
    id: &'a str,
    page: &'a str,
}

/// Not for the main thread.
fn act(app: &AppHandle, id: &str, action: &str) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    match action {
        "open" => commands::open(app, id),
        "beside" => {
            state.session().make_room();
            commands::open(app, id)
        }
        "detail" | "edit" | "delete" => {
            app.emit_to(UI, "account", ShowAccount { id, page: action }).map_err(text)
        }
        "pin" => {
            state.session().store.toggle_pin(id);
            publish(app);
            state.save()
        }
        "mute" => {
            let muted = state.session().profile(id)?.muted;
            commands::mute(app, &[id.into()], !muted)
        }
        "reload" => commands::go(app, id, commands::Navigation::Reload),
        "home" => commands::go(app, id, commands::Navigation::Home),
        "copy" => {
            let url = app.get_webview(&label(id)).ok_or("Tài khoản này chưa mở")?.url().map_err(text)?;
            snippets::copy(url.as_str())?;
            let _ = app.emit_to(UI, "info", "Đã chép link");
            Ok(())
        }
        "duplicate" => {
            let id = state.session().store.duplicate(id).ok_or("Không tìm thấy tài khoản")?;
            publish(app);
            state.save()?;
            app.emit_to(UI, "account", ShowAccount { id: &id, page: "edit" }).map_err(text)
        }
        "sleep" => sleep(app, id),
        "close" => commands::close(app, &[id.into()]),
        _ => Err("Không có thao tác này".into()),
    }
}

fn act_on_group(app: &AppHandle, action: &str, group: &str, pinned: bool) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let ids: Vec<String> = members(&state, group, pinned).into_iter().map(|p| p.id).collect();
    match action {
        "mute" | "unmute" => commands::mute(app, &ids, action == "mute"),
        "close" => commands::close(app, &ids),
        "view" => {
            let _ops = state.webview_ops();
            state.session().view(&ids);
            show_pages(app);
            for e in commands::wake_open(app) {
                report(app, e);
            }
            state.save()
        }
        _ => Ok(()),
    }
}

/// Releases an account's memory without waiting for it to be unused.
fn sleep(app: &AppHandle, id: &str) -> Result<()> {
    let state = app.state::<App>();
    let _ops = state.webview_ops();
    {
        let mut s = state.session();
        if !s.store.open.iter().any(|p| p == id) {
            return Err("Tài khoản này chưa mở".into());
        }
        s.asleep.insert(id.into());
        s.store.panes.retain(|p| p != id);
        s.fit_panes();
    }
    if let Some(webview) = app.get_webview(&label(id)) {
        let _ = webview.hide();
    }
    commands::wake_visible(app);
    publish(app);
    browser::discard(app, id)?;
    state.save()
}

// ---------- detail page ----------

#[derive(Serialize)]
pub struct AccountInfo {
    /// Nothing while its page is not running.
    page: Option<PageInfo>,
    memory: Option<u64>,
    /// Size of the session folder.
    disk: u64,
}

#[tauri::command]
pub async fn account_info(app: AppHandle, id: String) -> Result<AccountInfo> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    state.session().profile(&id)?;
    let pid = lock(&state.browser_pids).get(&id).copied();
    Ok(AccountInfo {
        page: read_page(&app, &id).ok(),
        memory: pid.and_then(|pid| memory::process_tree_usage(pid).ok()).map(|m| m.bytes),
        disk: size(&state.session_dir(&id)),
    })
}

fn size(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else { return 0 };
    entries
        .flatten()
        .filter_map(|e| Some((e.file_type().ok()?, e)))
        .map(|(kind, e)| if kind.is_dir() { size(&e.path()) } else { e.metadata().map_or(0, |m| m.len()) })
        .sum()
}

/// What Chromium rebuilds by itself; sign-ins are elsewhere.
const CACHES: [&str; 5] = ["Cache", "Code Cache", "GPUCache", "DawnGraphiteCache", "DawnWebGPUCache"];

/// Deletes the cache, or with `everything` the whole session including the
/// sign-in and saved passwords. An account that was running starts again.
#[tauri::command]
pub async fn clear_account(app: AppHandle, id: String, everything: bool) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let _ops = state.webview_ops();
    state.session().profile(&id)?;
    let running = app.get_webview(&label(&id)).is_some();
    browser::discard(&app, &id)?;
    let dir = state.session_dir(&id);
    let cleared = if everything {
        commands::remove_dir(&dir)
    } else {
        // Every one is tried, even if an earlier one is stuck.
        let left = CACHES.iter().filter(|c| !commands::remove_dir(&dir.join("EBWebView/Default").join(c)));
        left.count() == 0
    };
    if running {
        browser::ensure(&app, &id)?;
    }
    publish(&app);
    if cleared {
        Ok(())
    } else {
        Err("Windows đang giữ một số file nên chưa xóa hết. Hãy thử lại".into())
    }
}

impl crate::state::Session {
    /// Grows the grid if it is full, so the next account does not replace one.
    fn make_room(&mut self) {
        let used = self.store.panes.len();
        if used >= self.store.grid {
            self.store.grid = GRIDS.into_iter().find(|g| *g > used).unwrap_or(self.store.grid);
        }
    }

    /// Opens these accounts and puts as many as fit on screen, and only them.
    fn view(&mut self, ids: &[String]) {
        for id in ids {
            if !self.store.open.contains(id) {
                self.store.open.push(id.clone());
            }
        }
        let shown = ids.len().clamp(1, 9);
        self.store.grid = GRIDS.into_iter().find(|g| *g >= shown).unwrap_or(9);
        self.store.panes = ids.iter().take(shown).cloned().collect();
        self.active = self.store.panes.first().cloned();
    }
}

#[cfg(test)]
mod tests {
    use crate::state::Session;

    #[test]
    fn opening_beside_never_replaces() {
        let mut s = Session::default();
        for id in ["1", "2", "3"] {
            s.store.open.push(id.into());
            s.make_room();
            s.show(id);
        }
        assert_eq!((s.store.panes.join(""), s.store.grid), ("123".into(), 4));
    }

    #[test]
    fn viewing_a_group_picks_the_grid() {
        let mut s = Session::default();
        s.store.open = vec!["9".into()];
        s.view(&["1".into(), "2".into(), "3".into()]);
        assert_eq!((s.store.panes.join(""), s.store.grid), ("123".into(), 4));
        assert_eq!(s.store.open.join(""), "9123");
    }
}
