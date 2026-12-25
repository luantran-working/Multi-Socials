//! Named sets of open accounts and how they are laid out.

use crate::{
    browser, commands,
    state::{label, publish, report, show_pages, App, Result},
};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU32, Ordering};
use tauri::{AppHandle, Manager};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub open: Vec<String>,
    pub panes: Vec<String>,
    pub grid: usize,
    pub ratio_x: f64,
    pub ratio_y: f64,
}

/// Saves what is open now, replacing the workspace of that name if any.
#[tauri::command]
pub async fn save_workspace(app: AppHandle, name: String) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("Hãy nhập tên không gian".into());
    }
    {
        let mut s = state.session();
        if s.store.open.is_empty() {
            return Err("Hãy mở ít nhất một tài khoản rồi lưu".into());
        }
        let at = s.store.workspaces.iter().position(|w| w.name == name);
        let id = match at {
            Some(at) => s.store.workspaces[at].id.clone(),
            None => s.store.new_id(),
        };
        let workspace = Workspace {
            id,
            name,
            open: s.store.open.clone(),
            panes: s.store.panes.clone(),
            grid: s.store.grid,
            ratio_x: s.store.ratio_x,
            ratio_y: s.store.ratio_y,
        };
        match at {
            Some(at) => s.store.workspaces[at] = workspace,
            None => s.store.workspaces.push(workspace),
        }
    }
    publish(&app);
    state.save()
}

#[tauri::command]
pub async fn delete_workspace(app: AppHandle, id: String) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    state.session().store.workspaces.retain(|w| w.id != id);
    publish(&app);
    state.save()
}

/// Counts requests to switch, so only the latest of several is carried out.
static LATEST: AtomicU32 = AtomicU32::new(0);

/// Opens exactly the accounts of a workspace and closes the others.
#[tauri::command]
pub async fn open_workspace(app: AppHandle, id: String) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let turn = LATEST.fetch_add(1, Ordering::SeqCst) + 1;
    let _ops = state.webview_ops();
    if LATEST.load(Ordering::SeqCst) != turn {
        return Ok(());
    }
    let closing = {
        let mut s = state.session();
        let found = s.store.workspaces.iter().find(|w| w.id == id).cloned();
        s.enter(found.ok_or("Không tìm thấy không gian này")?)
    };
    // Out of sight at once; closing their browsers takes a moment.
    for webview in closing.iter().filter_map(|id| app.get_webview(&label(id))) {
        let _ = webview.hide();
    }
    show_pages(&app);
    publish(&app);
    for e in commands::wake_open(&app) {
        report(&app, e);
    }
    for id in &closing {
        if let Err(e) = browser::discard(&app, id) {
            report(&app, e);
        }
    }
    state.save()
}
