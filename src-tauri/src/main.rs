#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod actions;
mod book;
mod browser;
mod commands;
mod external;
mod icons;
mod memory;
mod notify;
mod profile;
mod proxy;
mod snippets;
mod state;
mod vault;
mod workspaces;

use book::Book;
use profile::Store;
use state::{App, UI};
use std::{
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::WebviewBuilder,
    window::WindowBuilder,
    LogicalSize, Manager, PhysicalPosition, WebviewUrl, WindowEvent,
};

type SetupResult<T> = Result<T, Box<dyn std::error::Error>>;

/// An unreadable file is set aside, not overwritten, so it can be repaired.
fn load_store(data_dir: &std::path::Path) -> SetupResult<(Store, Option<String>)> {
    let path = data_dir.join("profiles.json");
    let (mut store, warning) = match Store::load(&path) {
        Ok(store) => (store, None),
        Err(e) => {
            let stamp = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
            let aside = data_dir.join(format!("profiles.hong-{stamp}.json"));
            std::fs::rename(&path, &aside)?;
            let message = format!("Không đọc được danh sách tài khoản ({e}). File cũ được giữ tại {}", aside.display());
            (Store::default(), Some(message))
        }
    };
    // Never hand a leftover session folder to a new account.
    let folders: Vec<String> = std::fs::read_dir(data_dir.join("sessions"))
        .map(|d| d.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect())
        .unwrap_or_default();
    store.reserve_ids(folders.iter().map(String::as_str));
    Ok((store, warning))
}

fn load_book(data_dir: &std::path::Path) -> SetupResult<(Book, Option<String>)> {
    let path = book::file(data_dir);
    Ok(match Book::load(&path) {
        Ok(book) => (book, None),
        Err(e) => {
            let stamp = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
            let aside = data_dir.join(format!("book.hong-{stamp}.dat"));
            std::fs::rename(&path, &aside)?;
            let message = format!("Không đọc được sổ khách hàng ({e}). File cũ được giữ tại {}", aside.display());
            (Book::default(), Some(message))
        }
    })
}

fn setup(app: &mut tauri::App) -> SetupResult<()> {
    // Harness builds must never touch the real accounts.
    let data_dir = if cfg!(feature = "harness") {
        PathBuf::from(std::env::var_os("MS_DATA_DIR").ok_or("MS_DATA_DIR is not set")?)
    } else {
        app.path().app_local_data_dir()?
    };
    std::fs::create_dir_all(&data_dir)?;
    let (store, warning) = load_store(&data_dir)?;
    let (book, book_warning) = load_book(&data_dir)?;
    let warning = warning.or(book_warning);
    app.manage(App::new(store, book, data_dir.clone()));

    let window = WindowBuilder::new(app, "main")
        .title("Multi-Socials")
        .inner_size(1360.0, 840.0)
        .min_inner_size(900.0, 560.0)
        .center()
        .visible(false)
        .build()?;
    commands::apply_theme(app.handle());
    window.add_child(
        WebviewBuilder::new(UI, WebviewUrl::App("index.html".into()))
            .data_directory(data_dir.join("ui"))
            .disable_drag_drop_handler()
            // Dates in the forms read day first whatever language Windows is in.
            .additional_browser_args(&format!("{} --lang=vi", browser::browser_args(None, 0))),
        PhysicalPosition::new(0, 0),
        LogicalSize::new(1360.0, 840.0),
    )?;
    state::layout(&window)?;
    if !std::env::args().any(|a| a == "--hidden") {
        window.show()?;
    }

    let menu = MenuBuilder::new(app)
        .item(&MenuItemBuilder::with_id("show", "Mở Multi-Socials").build(app)?)
        .item(&MenuItemBuilder::with_id("lock", "Khóa app").build(app)?)
        .separator()
        .item(&MenuItemBuilder::with_id("quit", "Thoát").build(app)?)
        .build()?;
    let mut tray = TrayIconBuilder::with_id(notify::TRAY)
        .tooltip("Multi-Socials")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => notify::show_window(app),
            "lock" => commands::lock_now(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                notify::show_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;

    if let Err(e) = notify::register(app.handle()) {
        eprintln!("notifications unavailable: {e}");
    }
    commands::start_housekeeping(app.handle().clone());
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        let _ = commands::empty_trash(&handle.state::<App>());
        if let Some(message) = warning {
            // Once the UI is listening.
            std::thread::sleep(std::time::Duration::from_secs(2));
            state::report(&handle, message);
        }
    });
    Ok(())
}

fn main() {
    tauri::Builder::default()
        // Two copies would fight over the same session folders.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| notify::show_window(app)))
        .plugin(tauri_plugin_dialog::init())
        // Updates are signed with the key whose public half is in tauri.conf.json.
        // Only the UI webview is allowed to call the updater (capabilities/ui.json).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(setup)
        .on_menu_event(|app, event| actions::menu_event(app, event.id().as_ref()))
        .on_window_event(|window, event| match event {
            WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
                let _ = state::layout(window);
            }
            WindowEvent::CloseRequested { api, .. } => {
                let stay = window.state::<App>().session().store.settings.close_to_tray;
                if stay {
                    api.prevent_close();
                    let _ = window.hide();
                    let _ = state::layout(window);
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_state,
            commands::memory_usage,
            commands::save_profile,
            commands::delete_profile,
            commands::move_profile,
            commands::open_profile,
            commands::close_profile,
            commands::navigate,
            commands::set_muted,
            commands::set_grid,
            commands::set_ratio,
            commands::turn_page,
            commands::set_collapsed,
            commands::set_banner,
            commands::get_icons,
            commands::set_overlay,
            commands::restore_session,
            commands::check_proxy,
            commands::save_settings,
            commands::get_autostart,
            commands::set_autostart,
            commands::set_password,
            commands::lock_app,
            commands::unlock,
            commands::export_backup,
            commands::import_backup,
            snippets::save_snippet,
            snippets::delete_snippet,
            snippets::insert_snippet,
            notify::get_history,
            notify::clear_history,
            notify::set_quiet,
            notify::test_notification,
            actions::account_menu,
            actions::group_menu,
            actions::account_action,
            actions::account_info,
            actions::clear_account,
            book::get_book,
            book::save_customer,
            book::delete_customer,
            book::open_customer,
            book::page_info,
            book::save_reminder,
            book::delete_reminder,
            book::open_reminder,
            workspaces::save_workspace,
            workspaces::delete_workspace,
            workspaces::open_workspace,
        ])
        .build(tauri::generate_context!())
        .expect("error while starting Multi-Socials")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                browser::close_all_popups(app);
            }
        });
}
