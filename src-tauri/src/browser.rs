//! Creating, hooking up and removing the account webviews.

use crate::{
    notify,
    profile::{parse_url, same_site, unread_from_title},
    proxy::{self, Proxy, Scheme},
    state::{label, lock, main_window, publish, report, text, App, Result},
};
use std::{
    cell::RefCell,
    collections::VecDeque,
    sync::atomic::{AtomicU32, Ordering},
    time::{Duration, Instant},
};
use tauri::{
    webview::{NewWindowResponse, ScrollBarStyle, WebviewBuilder},
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Webview, WebviewUrl,
};
use webview2_com::{
    take_pwstr, AcceleratorKeyPressedEventHandler, BasicAuthenticationRequestedEventHandler,
    ContextMenuRequestedEventHandler, CustomItemSelectedEventHandler,
    FocusChangedEventHandler, Microsoft::Web::WebView2::Win32::*,
    NotificationReceivedEventHandler, SetPermissionStateCompletedHandler, SourceChangedEventHandler,
};
use windows::{
    core::{Interface, BOOL, HSTRING, PWSTR},
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM, WAIT_OBJECT_0, WPARAM},
        System::Threading::{
            OpenProcess, TerminateProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
            PROCESS_TERMINATE,
        },
        UI::{
            Input::KeyboardAndMouse::{GetKeyState, VK_CONTROL, VK_MENU, VK_SHIFT},
            WindowsAndMessaging::{
                EnumWindows, GetWindowThreadProcessId, IsWindowVisible, PostMessageW, ShowWindow,
                SW_HIDE, SW_SHOWNA, WM_CLOSE,
            },
        },
    },
};

/// `server` is what Chromium connects to, already validated by `Proxy::new`.
/// `slot` only selects the DevTools port in harness builds.
pub fn browser_args(server: Option<&str>, slot: usize) -> String {
    // Wry's own defaults minus the SmartScreen opt-out: these pages are the
    // open web. Passing any custom arguments makes wry ignore `proxy_url`, so
    // the proxy has to be set here.
    let mut args = String::from("--disable-features=msWebOOUI,msPdfOOUI");
    if let Some(server) = server {
        // The `--force-` variant of the WebRTC switch has no effect in
        // WebView2 and leaks the real address.
        args.push_str(&format!(
            " --proxy-server={server} --proxy-bypass-list=<-loopback> \
             --webrtc-ip-handling-policy=disable_non_proxied_udp"
        ));
    }
    if cfg!(feature = "harness") {
        if let Some(base) = std::env::var("MS_DEBUG_PORT")
            .ok()
            .and_then(|p| p.parse::<usize>().ok())
        {
            args.push_str(&format!(" --remote-debugging-port={}", base + slot));
        }
    }
    args
}

fn proxy_server(app: &App, proxy: &Proxy) -> Result<String> {
    if !proxy.needs_relay() {
        return Ok(proxy.server());
    }
    let mut relays = lock(&app.relays);
    let port = match relays.get(proxy) {
        Some(port) => *port,
        None => {
            let port = proxy::start_relay(proxy)?;
            relays.insert(proxy.clone(), port);
            port
        }
    };
    Ok(format!("socks5://127.0.0.1:{port}"))
}

/// Creates the webview if needed. Caller holds `webview_ops`.
pub fn ensure(app: &AppHandle, id: &str) -> Result<Webview> {
    let window = main_window(app)?;
    if let Some(existing) = window.get_webview(&label(id)) {
        return Ok(existing);
    }
    let state = app.state::<App>();
    let profile = state.session().profile(id)?.clone();
    let url = parse_url(&profile.url)?;
    let server = match &profile.proxy {
        Some(p) => Some(proxy_server(&state, p)?),
        None => None,
    };
    let slot = id.parse().unwrap_or(0);

    let (title_app, title_id) = (app.clone(), id.to_string());
    let popup_app = app.clone();
    let created = Instant::now();
    let builder = WebviewBuilder::new(label(id), WebviewUrl::External(url))
        .data_directory(state.session_dir(id))
        .additional_browser_args(&browser_args(server.as_deref(), slot))
        // Tauri's own drop handling would stop files being dropped on a page.
        .disable_drag_drop_handler()
        .zoom_hotkeys_enabled(true)
        // Thin and drawn over the page, so it takes no width from it.
        .scroll_bar_style(ScrollBarStyle::FluentOverlay)
        .focused(false)
        .initialization_script(include_str!("page.js"))
        // Login popups (which request a sized window) open in the same session
        // as the page that asked. Plain links go to the browser the user
        // already has open; with none running they fall back to a popup window.
        .on_new_window(move |url, features| {
            let (locked, open_links) = {
                let state = popup_app.state::<App>();
                let session = state.session();
                (session.locked, session.store.settings.open_links_in_browser)
            };
            if locked {
                return NewWindowResponse::Deny;
            }
            match url.scheme() {
                "http" | "https" => {
                    let external = open_links
                        && features.size().is_none()
                        && crate::external::open_in_running_browser(url.as_str());
                    if external {
                        NewWindowResponse::Deny
                    } else {
                        NewWindowResponse::Allow
                    }
                }
                "about" | "blob" => NewWindowResponse::Allow,
                _ => NewWindowResponse::Deny,
            }
        })
        .on_document_title_changed(move |_, title| {
            let settled = created.elapsed() > Duration::from_secs(20);
            notify::title_changed(&title_app, &title_id, unread_from_title(&title), settled);
        });

    // Parked just outside the window at roughly its final size, so nothing
    // flashes over the lock screen or a form before `layout` places it.
    let size = window.inner_size().map_err(text)?;
    let webview = window
        .add_child(
            builder,
            PhysicalPosition::new(size.width.max(4000) as i32, 0),
            PhysicalSize::new(size.width.max(400), size.height.max(300)),
        )
        .map_err(|e| format!("Không mở được trình duyệt: {e}"))?;
    state.session().webview_created(id);
    attach(app, &webview, id, profile.muted, profile.proxy)?;
    Ok(webview)
}

fn read(get: impl FnOnce(*mut PWSTR) -> windows::core::Result<()>) -> windows::core::Result<String> {
    let mut value = PWSTR::null();
    get(&mut value)?;
    Ok(take_pwstr(value))
}

/// Hooks tauri does not expose. Everything here runs on the main thread, so
/// handlers hand real work to another thread.
fn attach(app: &AppHandle, webview: &Webview, id: &str, muted: bool, proxy: Option<Proxy>) -> Result<()> {
    let (app, id) = (app.clone(), id.to_string());
    webview
        .with_webview(move |platform| {
            let hook = || -> windows::core::Result<()> {
                let controller = platform.controller();
                let mut token = 0;
                unsafe {
                    let core = controller.CoreWebView2()?;
                    let mut pid = 0;
                    core.BrowserProcessId(&mut pid)?;
                    lock(&app.state::<App>().browser_pids).insert(id.clone(), pid);
                    core.cast::<ICoreWebView2_8>()?.SetIsMuted(muted)?;
                    let save = app.state::<App>().session().store.settings.save_passwords;
                    core.Settings()?.cast::<ICoreWebView2Settings4>()?.SetIsPasswordAutosaveEnabled(save)?;

                    crate::icons::watch(&app, &core, &id)?;

                    let keys = app.clone();
                    controller.add_AcceleratorKeyPressed(
                        &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                            let Some(args) = args else { return Ok(()) };
                            let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
                            args.KeyEventKind(&mut kind)?;
                            let mut key = 0;
                            args.VirtualKey(&mut key)?;
                            if kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN && shortcut(&keys, key) {
                                args.SetHandled(true)?;
                            }
                            Ok(())
                        })),
                        &mut token,
                    )?;

                    let (focus_app, focus_id) = (app.clone(), id.clone());
                    controller.add_GotFocus(
                        &FocusChangedEventHandler::create(Box::new(move |_, _| {
                            let state = focus_app.state::<App>();
                            let changed = {
                                let mut s = state.session();
                                let news = s.missed.remove(&focus_id).is_some();
                                let visible = s.store.panes.contains(&focus_id);
                                let moved = visible && s.active.replace(focus_id.clone()).as_ref() != Some(&focus_id);
                                news || moved
                            };
                            if changed {
                                publish(&focus_app);
                            }
                            Ok(())
                        })),
                        &mut token,
                    )?;

                    if let Some(proxy) = proxy.filter(|p| p.scheme == Scheme::Http && !p.user.is_empty()) {
                        answer_proxy_login(&app, &core, &id, proxy)?;
                    }

                    offer_accounts(&app, &core, &id)?;
                    allow_notifications(&app, &core, &id)?;

                    // Missing on old WebView2 runtimes; titles still work then.
                    if let Ok(core) = core.cast::<ICoreWebView2_24>() {
                        let (app, id) = (app.clone(), id.clone());
                        core.add_NotificationReceived(
                            &NotificationReceivedEventHandler::create(Box::new(move |_, args| {
                                let Some(args) = args else { return Ok(()) };
                                let note = args.Notification()?;
                                let title = read(|v| note.Title(v))?;
                                let body = read(|v| note.Body(v))?;
                                args.SetHandled(true)?;
                                note.ReportShown()?;
                                notify::page_notification(&app, &id, title, body, keep_note(note));
                                Ok(())
                            })),
                            &mut token,
                        )?;
                    }
                }
                Ok(())
            };
            if let Err(e) = hook() {
                report(&app, format!("Một số tính năng của trình duyệt không bật được: {e}"));
            }
        })
        .map_err(text)
}

/// Lets the account's own site notify. Sites check this permission first and
/// stay silent without it, and the app has its own switches per account.
unsafe fn allow_notifications(app: &AppHandle, core: &ICoreWebView2, id: &str) -> windows::core::Result<()> {
    // Missing on old WebView2 runtimes; the page's own prompt still works then.
    let Ok(browser) = core.cast::<ICoreWebView2_13>().and_then(|c| c.Profile()?.cast::<ICoreWebView2Profile4>())
    else {
        return Ok(());
    };
    let (app, id) = (app.clone(), id.to_string());
    let allowed = RefCell::new(String::new());
    let allow = move |address: &str| -> windows::core::Result<()> {
        let home = app.state::<App>().session().profile(&id).map(|p| p.url.clone());
        let (Ok(url), Ok(Ok(home))) = (parse_url(address), home.map(|h| parse_url(&h))) else { return Ok(()) };
        let origin = url.origin().ascii_serialization();
        let host = |u: &tauri::Url| u.host_str().unwrap_or_default().to_string();
        if !same_site(&host(&url), &host(&home)) || *allowed.borrow() == origin {
            return Ok(());
        }
        browser.SetPermissionState(
            COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS,
            &HSTRING::from(&origin),
            COREWEBVIEW2_PERMISSION_STATE_ALLOW,
            &SetPermissionStateCompletedHandler::create(Box::new(|result| result)),
        )?;
        allowed.replace(origin);
        Ok(())
    };
    let address = read(|v| core.Source(v))?;
    allow(&address)?;
    // Many sites live on another host than the address typed: zalo.me ends up
    // on chat.zalo.me.
    let mut token = 0;
    core.add_SourceChanged(
        &SourceChangedEventHandler::create(Box::new(move |core, _| {
            let Some(core) = core else { return Ok(()) };
            allow(&read(|v| core.Source(v))?)
        })),
        &mut token,
    )
}

thread_local! {
    /// Recent notifications of the pages, to tell a page when one is clicked.
    /// Main thread only.
    static NOTES: RefCell<(u64, VecDeque<(u64, ICoreWebView2Notification)>)> = Default::default();
}

fn keep_note(note: ICoreWebView2Notification) -> u64 {
    NOTES.with_borrow_mut(|(last, notes)| {
        *last += 1;
        notes.push_back((*last, note));
        if notes.len() > 50 {
            notes.pop_front();
        }
        *last
    })
}

/// Lets the page react to a click on its notification, which is how chats open
/// the right conversation.
pub fn click_note(app: &AppHandle, key: u64) {
    let _ = app.run_on_main_thread(move || {
        let note = NOTES.with_borrow(|(_, notes)| notes.iter().find(|n| n.0 == key).map(|n| n.1.clone()));
        if let Some(note) = note {
            let _ = unsafe { note.ReportClicked() };
        }
    });
}

/// Adds "open with another account" to the page's right-click menu.
unsafe fn offer_accounts(app: &AppHandle, core: &ICoreWebView2, id: &str) -> windows::core::Result<()> {
    let (app, id) = (app.clone(), id.to_string());
    let environment = core.cast::<ICoreWebView2_2>()?.Environment()?.cast::<ICoreWebView2Environment9>()?;
    let mut token = 0;
    core.cast::<ICoreWebView2_11>()?.add_ContextMenuRequested(
        &ContextMenuRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let target = args.ContextMenuTarget()?;
            let (mut link, mut typing) = (BOOL::default(), BOOL::default());
            target.HasLinkUri(&mut link)?;
            target.IsEditable(&mut typing)?;
            if typing.as_bool() && !link.as_bool() {
                return Ok(());
            }
            let uri = read(|v| if link.as_bool() { target.LinkUri(v) } else { target.PageUri(v) })?;
            let Ok(url) = parse_url(&uri) else { return Ok(()) };
            let others: Vec<(String, String)> = {
                let state = app.state::<App>();
                let s = state.session();
                s.store.profiles.iter().filter(|p| p.id != id).map(|p| (p.id.clone(), p.name.clone())).collect()
            };
            if others.is_empty() {
                return Ok(());
            }
            let label = if link.as_bool() { "Mở link bằng tài khoản khác" } else { "Mở trang này bằng tài khoản khác" };
            let menu = environment.CreateContextMenuItem(
                &HSTRING::from(label),
                None,
                COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SUBMENU,
            )?;
            let children = menu.Children()?;
            for (at, (other, name)) in others.into_iter().enumerate() {
                // A single & would underline the next letter.
                let item = environment.CreateContextMenuItem(
                    &HSTRING::from(name.replace('&', "&&")),
                    None,
                    COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_COMMAND,
                )?;
                let (app, url) = (app.clone(), url.clone());
                let mut token = 0;
                item.add_CustomItemSelected(
                    &CustomItemSelectedEventHandler::create(Box::new(move |_, _| {
                        let (app, other, url) = (app.clone(), other.clone(), url.clone());
                        std::thread::spawn(move || {
                            if let Err(e) = crate::commands::open_at(&app, &other, Some(url)) {
                                report(&app, e);
                            }
                        });
                        Ok(())
                    })),
                    &mut token,
                )?;
                children.InsertValueAtIndex(at as u32, &item)?;
            }
            let items = args.MenuItems()?;
            let mut count = 0;
            items.Count(&mut count)?;
            items.InsertValueAtIndex(if link.as_bool() { 0 } else { count }, &menu)
        })),
        &mut token,
    )
}

unsafe fn answer_proxy_login(
    app: &AppHandle,
    core: &ICoreWebView2,
    id: &str,
    proxy: Proxy,
) -> windows::core::Result<()> {
    let (app, id) = (app.clone(), id.to_string());
    let endpoint = format!("{}:{}", proxy.host, proxy.port);
    let attempts = AtomicU32::new(0);
    let mut token = 0;
    core.cast::<ICoreWebView2_10>()?.add_BasicAuthenticationRequested(
        &BasicAuthenticationRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            // Websites can ask for a login too; they must never get these.
            let uri = read(|v| args.Uri(v))?;
            let from_proxy = tauri::Url::parse(&uri).is_ok_and(|u| {
                format!("{}:{}", u.host_str().unwrap_or(""), u.port_or_known_default().unwrap_or(0)) == endpoint
            });
            if !from_proxy {
                return Ok(());
            }
            // Chromium remembers accepted logins, so repeats mean a refusal.
            if attempts.fetch_add(1, Ordering::Relaxed) >= 3 {
                attempts.store(0, Ordering::Relaxed);
                args.SetCancel(true)?;
                let name = app.state::<App>().session().profile(&id).map(|p| p.name.clone());
                report(&app, format!("Proxy của {} từ chối đăng nhập. Kiểm tra lại tên và mật khẩu proxy", name.unwrap_or_default()));
                return Ok(());
            }
            match proxy.password() {
                Ok(password) => {
                    let response = args.Response()?;
                    response.SetUserName(&HSTRING::from(&proxy.user))?;
                    response.SetPassword(&HSTRING::from(password))?;
                }
                Err(e) => {
                    args.SetCancel(true)?;
                    report(&app, e);
                }
            }
            Ok(())
        })),
        &mut token,
    )
}

/// The app's own shortcuts while a page has the keyboard. The UI handles
/// the same keys itself when it has focus.
fn shortcut(app: &AppHandle, key: u32) -> bool {
    let down = |k: u16| unsafe { GetKeyState(k as i32) } < 0;
    if !down(VK_CONTROL.0) || down(VK_MENU.0) {
        return false;
    }
    let shift = down(VK_SHIFT.0);
    let app = app.clone();
    match key {
        0x31..=0x39 if !shift => {
            let index = (key - 0x31) as usize;
            std::thread::spawn(move || {
                let id = app.state::<App>().session().store.profiles.get(index).map(|p| p.id.clone());
                if let Some(id) = id {
                    if let Err(e) = crate::commands::open(&app, &id) {
                        report(&app, e);
                    }
                }
            });
            true
        }
        // Ctrl+Page Up / Page Down
        0x21 | 0x22 if !shift => {
            let step = if key == 0x21 { -1 } else { 1 };
            std::thread::spawn(move || {
                if let Err(e) = crate::commands::turn(&app, step) {
                    report(&app, e);
                }
            });
            true
        }
        // Ctrl+Shift+B; plain Ctrl+B is bold in many pages
        0x42 if shift => {
            std::thread::spawn(move || {
                let collapsed = !app.state::<App>().session().store.collapsed;
                if let Err(e) = crate::commands::collapse(&app, collapsed) {
                    report(&app, e);
                }
            });
            true
        }
        // Ctrl+K searches everything, Ctrl+Shift+K only saved replies
        0x4B => {
            std::thread::spawn(move || crate::snippets::open_search(&app, shift));
            true
        }
        0x4C if shift => {
            std::thread::spawn(move || crate::commands::lock_now(&app));
            true
        }
        _ => false,
    }
}

pub fn set_low_memory(webview: &Webview, low: bool) {
    let _ = webview.with_webview(move |platform| unsafe {
        let level = if low {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
        } else {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
        };
        let _ = platform
            .controller()
            .CoreWebView2()
            .and_then(|c| c.cast::<ICoreWebView2_19>())
            .and_then(|c| c.SetMemoryUsageTargetLevel(level));
    });
}

pub fn set_save_passwords(webview: &Webview, on: bool) {
    let _ = webview.with_webview(move |platform| unsafe {
        let _ = platform
            .controller()
            .CoreWebView2()
            .and_then(|c| c.Settings())
            .and_then(|s| s.cast::<ICoreWebView2Settings4>())
            .and_then(|s| s.SetIsPasswordAutosaveEnabled(on));
    });
}

/// Silences muted accounts, and while notifications are paused also the ones
/// nobody is looking at: their message sounds are notifications too.
/// Main thread only.
pub fn apply_mutes(app: &AppHandle) {
    let watching = notify::in_foreground(app);
    let state = app.state::<App>();
    let changes: Vec<(String, bool)> = {
        let mut s = state.session();
        let quiet = s.quiet_accounts();
        let wanted: Vec<_> = s
            .store
            .profiles
            .iter()
            .filter(|p| s.store.open.contains(&p.id) && !s.asleep.contains(&p.id))
            .map(|p| {
                let seen = watching && s.store.panes.contains(&p.id);
                (p.id.clone(), p.muted || (quiet.contains(&p.id) && !seen))
            })
            .collect();
        wanted.into_iter().filter(|(id, off)| s.silenced.insert(id.clone(), *off) != Some(*off)).collect()
    };
    for (id, off) in changes {
        match app.get_webview(&label(&id)) {
            Some(webview) => set_muted(&webview, off),
            // Not created yet; try again next time.
            None => drop(state.session().silenced.remove(&id)),
        }
    }
}

fn set_muted(webview: &Webview, muted: bool) {
    let _ = webview.with_webview(move |platform| unsafe {
        let _ = platform
            .controller()
            .CoreWebView2()
            .and_then(|c| c.cast::<ICoreWebView2_8>())
            .and_then(|c| c.SetIsMuted(muted));
    });
}

/// Removes the webview and waits for its browser process to exit: until then
/// the session folder is locked and cannot be reopened with another proxy.
/// Caller holds `webview_ops` and is not the main thread.
pub fn discard(app: &AppHandle, id: &str) -> Result<()> {
    let state = app.state::<App>();
    state.session().webview_removed(id);
    let Some(webview) = app.get_webview(&label(id)) else {
        return Ok(());
    };
    // Read after `attach` ran: both go through the main thread in order.
    let (tx, rx) = std::sync::mpsc::channel();
    let _ = app.run_on_main_thread(move || { let _ = tx.send(()); });
    let _ = rx.recv_timeout(Duration::from_secs(5));
    let pid = lock(&state.browser_pids).remove(id);
    webview.close().map_err(text)?;
    if let Some(pid) = pid {
        wait_for_exit(pid);
    }
    Ok(())
}

fn wait_for_exit(pid: u32) {
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_SYNCHRONIZE | PROCESS_TERMINATE, false, pid) else {
            return; // already gone
        };
        // Normally gone within a second. An open popup keeps the browser alive;
        // look repeatedly, since one just opened may not be on screen yet.
        let gone = (0..16).any(|_| {
            close_windows(popups(vec![pid]));
            WaitForSingleObject(process, 500) == WAIT_OBJECT_0
        });
        if !gone {
            let _ = TerminateProcess(process, 0);
            WaitForSingleObject(process, 3000);
        }
        let _ = CloseHandle(process);
    }
}

/// Visible top-level windows of these browser processes. Account pages live
/// inside our own window, so these are only popups.
fn popups(pids: Vec<u32>) -> Vec<isize> {
    struct Search {
        pids: Vec<u32>,
        found: Vec<isize>,
    }
    unsafe extern "system" fn visit(hwnd: HWND, search: LPARAM) -> windows::core::BOOL {
        let search = &mut *(search.0 as *mut Search);
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if search.pids.contains(&pid) && IsWindowVisible(hwnd).as_bool() {
            search.found.push(hwnd.0 as isize);
        }
        true.into()
    }
    let mut search = Search { pids, found: vec![] };
    unsafe {
        let _ = EnumWindows(Some(visit), LPARAM(&mut search as *mut _ as isize));
    }
    search.found
}

fn close_windows(windows: Vec<isize>) {
    for hwnd in windows {
        unsafe {
            let _ = PostMessageW(Some(HWND(hwnd as _)), WM_CLOSE, WPARAM(0), LPARAM(0));
        }
    }
}

/// Open popups would keep browser processes running after the app has gone.
pub fn close_all_popups(app: &AppHandle) {
    let state = app.state::<App>();
    let mut windows = std::mem::take(&mut lock(&state.notices).hidden_popups);
    windows.extend(popups(lock(&state.browser_pids).values().copied().collect()));
    close_windows(windows);
}

/// Popups are separate windows, so locking has to hide them explicitly.
/// Returns the windows it hid, for `show_popups`.
pub fn hide_popups(app: &AppHandle) -> Vec<isize> {
    let found = popups(lock(&app.state::<App>().browser_pids).values().copied().collect());
    for hwnd in &found {
        unsafe {
            let _ = ShowWindow(HWND(*hwnd as _), SW_HIDE);
        }
    }
    found
}

pub fn show_popups(windows: Vec<isize>) {
    for hwnd in windows {
        unsafe {
            let _ = ShowWindow(HWND(hwnd as _), SW_SHOWNA);
        }
    }
}
