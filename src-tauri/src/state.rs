//! Live state and the geometry shared with the UI.

use crate::{
    book::Book,
    profile::{Profile, Settings, Store},
    proxy::{Proxy, Scheme},
    snippets::Snippet,
    workspaces::Workspace,
};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{Mutex, MutexGuard},
    time::Instant,
};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Rect, Webview, Window};

pub const UI: &str = "ui";
// These must match src/layout.ts, which draws the frames around the pages.
const SIDEBAR: f64 = 264.0;
const RAIL: f64 = 64.0;
const BANNER: f64 = 48.0;
const HEADER: f64 = 34.0;
const FRAME: f64 = 2.0;
const GAP: f64 = 6.0;
/// Narrower pages are zoomed out as if they had this width.
const PAGE_WIDTH: f64 = 800.0;
const MIN_ZOOM: f64 = 0.5;

pub type Result<T> = std::result::Result<T, String>;

#[derive(Default)]
pub struct Session {
    pub store: Store,
    pub active: Option<String>,
    /// Counts read from page titles.
    pub unread: HashMap<String, u32>,
    /// Notifications since the user last looked, for sites such as Zalo that
    /// do not put a count in their title.
    pub missed: HashMap<String, u32>,
    /// Open accounts whose webview was released to save memory.
    pub asleep: HashSet<String>,
    /// When each open account went off screen.
    pub hidden_since: HashMap<String, Instant>,
    /// Webviews currently shown, as last applied by `layout`.
    on_screen: HashSet<String>,
    /// The window is minimised or in the tray.
    away: bool,
    /// Whether each webview's sound is off, as last applied.
    pub silenced: HashMap<String, bool>,
    /// Zoom last applied to each webview by `layout`.
    zoom: HashMap<String, f64>,
    /// The UI shows a message strip below the pages.
    pub banner: bool,
    pub locked: bool,
    /// The UI needs the page area for a form.
    pub overlay: bool,
}

impl Session {
    pub fn profile(&self, id: &str) -> Result<&Profile> {
        self.store
            .profiles
            .iter()
            .find(|p| p.id == id)
            .ok_or_else(|| "Không tìm thấy tài khoản".into())
    }

    /// Brings an account on screen: into a free pane, else in place of the one
    /// the user is working in.
    pub fn show(&mut self, id: &str) {
        let grid = self.store.grid;
        let panes = &mut self.store.panes;
        if !panes.iter().any(|p| p == id) {
            if panes.len() < grid {
                panes.push(id.into());
            } else {
                let slot = panes.iter().position(|p| Some(p) == self.active.as_ref());
                panes[slot.unwrap_or(0)] = id.into();
            }
        }
        self.active = Some(id.into());
        self.missed.remove(id);
    }

    /// Fills or trims panes after the grid changed or an account closed.
    pub fn fit_panes(&mut self) {
        let grid = self.store.grid;
        while self.store.panes.len() > grid {
            let last_idle = self
                .store
                .panes
                .iter()
                .rposition(|p| Some(p) != self.active.as_ref());
            self.store.panes.remove(last_idle.unwrap_or(0));
        }
        for id in &self.store.open {
            // A sleeping account stays asleep until the user picks it.
            if self.store.panes.len() < grid
                && !self.store.panes.contains(id)
                && !self.asleep.contains(id)
            {
                self.store.panes.push(id.clone());
            }
        }
        let active_visible = self.active.as_ref().is_some_and(|a| self.store.panes.contains(a));
        if !active_visible {
            self.active = self.store.panes.first().cloned();
        }
    }

    /// Puts the next or previous batch of open accounts on screen.
    pub fn turn_page(&mut self, step: isize) {
        let open: Vec<String> = self
            .store
            .profiles
            .iter()
            .map(|p| p.id.clone())
            .filter(|id| self.store.open.contains(id))
            .collect();
        let pages: Vec<_> = open.chunks(self.store.grid).collect();
        if pages.is_empty() {
            return;
        }
        let at = self.active.as_ref().and_then(|a| pages.iter().position(|p| p.contains(a)));
        let next = (at.unwrap_or(0) as isize + step).rem_euclid(pages.len() as isize) as usize;
        self.store.panes = pages[next].to_vec();
        self.active = self.store.panes.first().cloned();
    }

    pub fn close(&mut self, id: &str) {
        self.store.open.retain(|p| p != id);
        self.store.panes.retain(|p| p != id);
        self.unread.remove(id);
        self.missed.remove(id);
        self.asleep.remove(id);
        self.fit_panes();
    }

    /// Switches to a workspace; returns the accounts that are no longer open.
    pub fn enter(&mut self, w: Workspace) -> Vec<String> {
        let before = std::mem::replace(&mut self.store.open, w.open);
        self.store.panes = w.panes;
        self.store.grid = w.grid;
        self.store.set_ratio(w.ratio_x, w.ratio_y);
        self.fit_panes();
        let closing: Vec<_> = before.into_iter().filter(|id| !self.store.open.contains(id)).collect();
        for id in &closing {
            self.unread.remove(id);
            self.missed.remove(id);
            self.asleep.remove(id);
        }
        closing
    }

    pub fn pages_visible(&self) -> bool {
        !self.locked && !self.overlay
    }

    pub fn quiet_accounts(&self) -> Vec<String> {
        let (now, minute) = (crate::notify::now_ms(), crate::notify::local_minute());
        let quiet = |p: &&Profile| self.store.is_quiet(&p.group, now, minute);
        self.store.profiles.iter().filter(quiet).map(|p| p.id.clone()).collect()
    }

    pub fn unread_count(&self, id: &str) -> u32 {
        let of = |counts: &HashMap<String, u32>| counts.get(id).copied().unwrap_or(0);
        of(&self.unread).max(of(&self.missed))
    }

    pub fn total_unread(&self) -> u32 {
        let counts = |p: &&Profile| !p.muted;
        self.store
            .profiles
            .iter()
            .filter(counts)
            .map(|p| self.unread_count(&p.id))
            .sum()
    }
}

pub struct App {
    session: Mutex<Session>,
    /// Serialises webview creation and removal. Only worker threads (never the
    /// main thread) may take it: creating a webview waits for the main thread.
    webview_ops: Mutex<()>,
    /// Browser process of each live webview.
    pub browser_pids: Mutex<HashMap<String, u32>>,
    pub relays: Mutex<HashMap<Proxy, u16>>,
    pub notices: Mutex<crate::notify::Notices>,
    /// Never locked together with the session.
    pub book: Mutex<Book>,
    pub data_dir: PathBuf,
}

pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

impl App {
    pub fn new(store: Store, book: Book, data_dir: PathBuf) -> Self {
        let session = Session {
            active: store.panes.first().cloned(),
            locked: store.password.is_some(),
            store,
            ..Default::default()
        };
        Self {
            session: Mutex::new(session),
            webview_ops: Default::default(),
            browser_pids: Default::default(),
            relays: Default::default(),
            notices: Default::default(),
            book: Mutex::new(book),
            data_dir,
        }
    }

    pub fn session(&self) -> MutexGuard<'_, Session> {
        lock(&self.session)
    }

    pub fn webview_ops(&self) -> MutexGuard<'_, ()> {
        lock(&self.webview_ops)
    }

    pub fn session_dir(&self, id: &str) -> PathBuf {
        self.data_dir.join("sessions").join(id)
    }

    pub fn save(&self) -> Result<()> {
        // Held across the write so two saves cannot land out of order.
        let session = self.session();
        session
            .store
            .save(&self.data_dir.join("profiles.json"))
            .map_err(|e| format!("Không lưu được cấu hình: {e}"))
    }

    pub fn require_unlocked(&self) -> Result<()> {
        if self.session().locked {
            return Err("App đang khóa".into());
        }
        Ok(())
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ProxyView {
    scheme: Scheme,
    host: String,
    port: u16,
    user: String,
    has_password: bool,
}

#[derive(Serialize, Clone)]
struct ProfileView {
    id: String,
    name: String,
    url: String,
    color: u8,
    group: String,
    note: String,
    muted: bool,
    sleep: bool,
    pinned: bool,
    used: u64,
    proxy: Option<ProxyView>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    profiles: Vec<ProfileView>,
    open: Vec<String>,
    asleep: Vec<String>,
    panes: Vec<String>,
    active: Option<String>,
    grid: usize,
    collapsed: bool,
    ratio_x: f64,
    ratio_y: f64,
    unread: HashMap<String, u32>,
    settings: Settings,
    snippets: Vec<Snippet>,
    workspaces: Vec<Workspace>,
    /// When a pause ends, ms since 1970; 0 if there is none.
    quiet_until: u64,
    /// Accounts whose notifications are silenced right now.
    quiet: Vec<String>,
    has_password: bool,
    locked: bool,
}

impl From<&Session> for Snapshot {
    fn from(s: &Session) -> Self {
        let mut view = Self {
            profiles: vec![],
            open: vec![],
            asleep: vec![],
            panes: vec![],
            active: None,
            grid: s.store.grid,
            collapsed: s.store.collapsed,
            ratio_x: s.store.ratio_x,
            ratio_y: s.store.ratio_y,
            unread: HashMap::new(),
            settings: s.store.settings.clone(),
            snippets: vec![],
            workspaces: vec![],
            quiet_until: 0,
            quiet: vec![],
            has_password: s.store.password.is_some(),
            locked: s.locked,
        };
        // While locked the UI does not even learn which accounts exist.
        if !s.locked {
            view.profiles = s.store.profiles.iter().map(profile_view).collect();
            view.open = s.store.open.clone();
            view.asleep = s.asleep.iter().cloned().collect();
            view.panes = s.store.panes.clone();
            view.active = s.active.clone();
            view.unread = s.store.open.iter().map(|id| (id.clone(), s.unread_count(id))).collect();
            view.snippets = s.store.snippets.clone();
            view.workspaces = s.store.workspaces.clone();
            if s.store.quiet_until > crate::notify::now_ms() {
                view.quiet_until = s.store.quiet_until;
            }
            view.quiet = s.quiet_accounts();
        }
        view
    }
}

fn profile_view(p: &Profile) -> ProfileView {
    ProfileView {
        id: p.id.clone(),
        name: p.name.clone(),
        url: p.url.clone(),
        color: p.color,
        group: p.group.clone(),
        note: p.note.clone(),
        muted: p.muted,
        sleep: p.sleep,
        pinned: p.pinned,
        used: p.used,
        proxy: p.proxy.as_ref().map(|x| ProxyView {
            scheme: x.scheme,
            host: x.host.clone(),
            port: x.port,
            user: x.user.clone(),
            has_password: !x.secret.is_empty(),
        }),
    }
}

pub fn label(id: &str) -> String {
    format!("profile-{id}")
}

pub fn text(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub fn main_window(app: &AppHandle) -> Result<Window> {
    app.get_window("main").ok_or_else(|| "Cửa sổ chính đã đóng".into())
}

/// Sends the new state to the UI and applies it to the webviews.
pub fn publish(app: &AppHandle) {
    let snapshot = Snapshot::from(&*app.state::<App>().session());
    let _ = app.emit_to(UI, "state", snapshot);
    let handle = app.clone();
    // Always laid out on the main thread, so two layouts cannot interleave.
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = handle.get_window("main") {
            let _ = layout(&window);
        }
        crate::browser::apply_mutes(&handle);
        crate::notify::refresh_badges(&handle);
    });
}

/// Brings the pages back if a form or the search box is in their place.
pub fn show_pages(app: &AppHandle) {
    let was_covered = std::mem::take(&mut app.state::<App>().session().overlay);
    if was_covered {
        let _ = app.emit_to(UI, "pages", ());
    }
}

/// A message for the user that no command is waiting for.
pub fn report(app: &AppHandle, message: String) {
    let _ = app.emit_to(UI, "notice", message);
}

/// How many panes each row holds.
fn rows(count: usize) -> &'static [usize] {
    match count {
        0 => &[],
        1 => &[1],
        2 => &[2],
        3 => &[2, 1],
        4 => &[2, 2],
        5 => &[3, 2],
        6 => &[3, 3],
        7 => &[3, 2, 2],
        8 => &[3, 3, 2],
        _ => &[3, 3, 3],
    }
}

/// Splits `length` into `n` parts as (start, size). Only a split in two
/// follows the user's ratio.
fn split(length: f64, n: usize, ratio: f64) -> Vec<(f64, f64)> {
    let room = length - GAP * (n - 1) as f64;
    let edge = |i: usize| match i {
        0 => 0.0,
        i if i == n => room,
        i => (room * if n == 2 { ratio } else { i as f64 / n as f64 }).round(),
    };
    (0..n)
        .map(|i| (edge(i) + GAP * i as f64, edge(i + 1) - edge(i)))
        .collect()
}

/// Cells for `count` panes as (x, y, width, height), logical pixels.
fn cells(count: usize, w: f64, h: f64, rx: f64, ry: f64) -> Vec<(f64, f64, f64, f64)> {
    let rows = rows(count);
    if rows.is_empty() {
        return vec![];
    }
    // The divider only spans grids of up to two columns.
    let rx = if count > 4 { 0.5 } else { rx };
    let ry = if count > 4 { 0.5 } else { ry };
    split(h, rows.len(), ry)
        .into_iter()
        .zip(rows)
        .flat_map(|((y, ch), n)| split(w, *n, rx).into_iter().map(move |(x, cw)| (x, y, cw, ch)))
        .collect()
}

fn page_zoom(width: f64) -> f64 {
    // Rounded, so dragging a divider does not rezoom on every pixel.
    ((width / PAGE_WIDTH).clamp(MIN_ZOOM, 1.0) * 20.0).round() / 20.0
}

/// Main thread only. The UI webview fills the window; pages sit on top of it
/// inside the frames it draws, and are hidden when it needs the space.
pub fn layout(window: &Window) -> tauri::Result<()> {
    let size = window.inner_size()?;
    if window.is_minimized()? || !window.is_visible()? || size.width == 0 || size.height == 0 {
        return leave(window);
    }
    let scale = window.scale_factor()?;
    if let Some(ui) = window.get_webview(UI) {
        place(&ui, 0, 0, size.width, size.height)?;
    }

    let app = window.state::<App>();
    let (panes, open, rx, ry, before, sidebar, banner, fit) = {
        let s = app.session();
        let panes = if s.pages_visible() { s.store.panes.clone() } else { vec![] };
        (
            panes,
            s.store.open.clone(),
            s.store.ratio_x,
            s.store.ratio_y,
            s.on_screen.clone(),
            if s.store.collapsed { RAIL } else { SIDEBAR },
            if s.banner { BANNER } else { 0.0 },
            s.store.settings.fit_pages,
        )
    };
    let (w, h) = (size.width as f64 / scale, size.height as f64 / scale);
    let px = |v: f64| (v * scale).round().max(1.0) as u32;

    let mut shown = HashSet::new();
    for (id, (x, y, cw, ch)) in panes.iter().zip(cells(panes.len(), w - sidebar, h - banner, rx, ry)) {
        let Some(webview) = window.get_webview(&label(id)) else {
            continue;
        };
        place(
            &webview,
            px(sidebar + x + FRAME),
            px(y + HEADER),
            px(cw - 2.0 * FRAME),
            px(ch - HEADER - FRAME),
        )?;
        let zoom = if fit { page_zoom(cw - 2.0 * FRAME) } else { 1.0 };
        // Only on change: otherwise it would undo the user's own Ctrl+scroll.
        if app.session().zoom.insert(id.clone(), zoom).unwrap_or(1.0) != zoom {
            webview.set_zoom(zoom)?;
        }
        if !before.contains(id) {
            webview.show()?;
            crate::browser::set_low_memory(&webview, false);
        }
        shown.insert(id.clone());
    }
    for id in open.iter().filter(|id| before.contains(*id) && !shown.contains(*id)) {
        if let Some(webview) = window.get_webview(&label(id)) {
            webview.hide()?;
            crate::browser::set_low_memory(&webview, true);
        }
    }

    let mut s = app.session();
    for id in &open {
        if panes.contains(id) {
            s.hidden_since.remove(id);
        } else {
            s.hidden_since.entry(id.clone()).or_insert_with(Instant::now);
        }
    }
    s.on_screen = shown;
    let back = std::mem::take(&mut s.away);
    let active = s.active.clone().filter(|id| s.on_screen.contains(id));
    drop(s);
    // Hiding a page takes the keyboard from it.
    if let Some(webview) = active.filter(|_| back).and_then(|id| window.get_webview(&label(&id))) {
        if crate::notify::in_foreground(window.app_handle()) {
            webview.set_focus()?;
        }
    }
    Ok(())
}

/// Minimised or in the tray. Pages do not notice that by themselves: they would
/// go on marking messages as read instead of notifying.
fn leave(window: &Window) -> tauri::Result<()> {
    let app = window.state::<App>();
    let shown = {
        let mut s = app.session();
        s.away = true;
        std::mem::take(&mut s.on_screen)
    };
    for id in shown {
        if let Some(webview) = window.get_webview(&label(&id)) {
            webview.hide()?;
        }
    }
    Ok(())
}

impl Session {
    /// A new webview starts out shown, though parked outside the window.
    pub fn webview_created(&mut self, id: &str) {
        self.on_screen.insert(id.into());
        self.asleep.remove(id);
    }

    pub fn webview_removed(&mut self, id: &str) {
        self.on_screen.remove(id);
        self.hidden_since.remove(id);
        self.zoom.remove(id);
        self.silenced.remove(id);
    }
}

fn place(webview: &Webview, x: u32, y: u32, width: u32, height: u32) -> tauri::Result<()> {
    webview.set_bounds(Rect {
        position: PhysicalPosition::new(x as i32, y as i32).into(),
        size: PhysicalSize::new(width, height).into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(grid: usize, open: &[&str]) -> Session {
        let mut s = Session::default();
        s.store.grid = grid;
        s.store.open = open.iter().map(|s| s.to_string()).collect();
        s.fit_panes();
        s
    }

    #[test]
    fn a_new_account_replaces_the_active_pane() {
        let mut s = session(2, &["1", "2"]);
        s.active = Some("2".into());
        s.show("3");
        assert_eq!(s.store.panes, ["1", "3"]);
        s.show("1");
        assert_eq!(s.store.panes, ["1", "3"]);
        assert_eq!(s.active.as_deref(), Some("1"));
    }

    #[test]
    fn shrinking_the_grid_keeps_the_active_pane() {
        let mut s = session(4, &["1", "2", "3", "4"]);
        s.active = Some("3".into());
        s.store.grid = 2;
        s.fit_panes();
        assert_eq!(s.store.panes, ["1", "3"]);
        s.store.grid = 1;
        s.fit_panes();
        assert_eq!(s.store.panes, ["3"]);
    }

    #[test]
    fn cells_tile_the_area() {
        for count in 1..=9 {
            let cells = cells(count, 1000.0, 800.0, 0.3, 0.6);
            assert_eq!(cells.len(), count);
            for (i, a) in cells.iter().enumerate() {
                assert!(a.0 >= 0.0 && a.1 >= 0.0 && a.0 + a.2 <= 1000.0 && a.1 + a.3 <= 800.0);
                for b in &cells[..i] {
                    let apart = a.0 >= b.0 + b.2 + GAP || a.1 >= b.1 + b.3 + GAP;
                    assert!(apart, "{count}: {a:?} {b:?}");
                }
            }
            let last = cells[count - 1];
            assert_eq!((last.0 + last.2, last.1 + last.3), (1000.0, 800.0));
        }
    }

    #[test]
    fn pages_turn_through_all_open_accounts() {
        let mut s = session(2, &["1", "2", "3", "4", "5"]);
        s.store.profiles = ["1", "2", "3", "4", "5"]
            .iter()
            .map(|id| {
                serde_json::from_value(serde_json::json!({"id": id, "name": id, "url": "https://x.com/"})).unwrap()
            })
            .collect();
        let mut seen = vec![s.store.panes.join("")];
        for _ in 0..3 {
            s.turn_page(1);
            seen.push(s.store.panes.join(""));
        }
        assert_eq!(seen, ["12", "34", "5", "12"]);
        s.turn_page(-1);
        assert_eq!(s.store.panes, ["5"]);
    }

    #[test]
    fn a_workspace_replaces_what_is_open() {
        let mut s = session(2, &["1", "2", "3"]);
        let closing = s.enter(Workspace {
            id: "9".into(),
            name: "Bán hàng".into(),
            open: vec!["3".into(), "4".into()],
            panes: vec!["4".into()],
            grid: 1,
            ratio_x: 0.5,
            ratio_y: 0.5,
        });
        assert_eq!(closing, ["1", "2"]);
        assert_eq!((s.store.open.join(""), s.store.panes.join("")), ("34".into(), "4".into()));
        assert_eq!(s.active.as_deref(), Some("4"));
    }

    #[test]
    fn narrow_pages_zoom_out() {
        assert_eq!(page_zoom(1200.0), 1.0);
        assert_eq!(page_zoom(560.0), 0.7);
        assert_eq!(page_zoom(300.0), 0.5);
    }
}
