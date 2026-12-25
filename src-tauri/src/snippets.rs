//! Saved replies: storing them and typing one into the page's chat box.
//! Nothing here ever sends a message; that stays with the user.

use crate::{
    state::{label, publish, show_pages, text, App, Result},
};
use serde::{Deserialize, Serialize};
use std::{sync::mpsc, thread, time::Duration};
use tauri::{AppHandle, Manager, Webview};
use windows::Win32::{
    Foundation::HANDLE,
    System::{
        DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData},
        Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE},
    },
};

const CF_UNICODETEXT: u32 = 13;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Snippet {
    pub id: String,
    pub title: String,
    pub text: String,
}

/// An empty id adds a new one.
#[tauri::command]
pub async fn save_snippet(app: AppHandle, snippet: Snippet) -> Result<String> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let mut snippet = Snippet {
        title: snippet.title.trim().into(),
        text: snippet.text.trim().replace("\r\n", "\n"),
        ..snippet
    };
    if snippet.title.is_empty() || snippet.text.is_empty() {
        return Err("Hãy nhập tên và nội dung câu mẫu".into());
    }
    let id = {
        let mut s = state.session();
        if snippet.id.is_empty() {
            snippet.id = s.store.new_id();
        }
        let id = snippet.id.clone();
        match s.store.snippets.iter_mut().find(|x| x.id == id) {
            Some(slot) => *slot = snippet,
            None => s.store.snippets.push(snippet),
        }
        id
    };
    publish(&app);
    state.save()?;
    Ok(id)
}

#[tauri::command]
pub async fn delete_snippet(app: AppHandle, id: String) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    state.session().store.snippets.retain(|s| s.id != id);
    publish(&app);
    state.save()
}

/// Types the text where the cursor was in the active page. If the page has no
/// chat box selected, or ignores the text, it goes to the clipboard instead.
/// Returns whether it was typed.
#[tauri::command]
pub async fn insert_snippet(app: AppHandle, id: String) -> Result<bool> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let (snippet, active) = {
        let s = state.session();
        let snippet = s.store.snippets.iter().find(|x| x.id == id).cloned();
        (snippet.ok_or("Không tìm thấy câu mẫu")?, s.active.clone())
    };
    let webview = active.and_then(|id| app.get_webview(&label(&id)));
    if let Some(webview) = webview {
        show_pages(&app);
        publish(&app);
        webview.set_focus().map_err(text)?;
        thread::sleep(Duration::from_millis(150));
        if type_into(&webview, &snippet.text) {
            return Ok(true);
        }
    }
    copy(&snippet.text)?;
    Ok(false)
}

/// Finds the focused field, also inside shadow roots and same-origin frames.
/// Password boxes do not count.
const FIELD: &str = r#"
const field = () => {
  let e = document.activeElement;
  for (;;) {
    if (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement;
    else if (e?.tagName === "IFRAME" && e.contentDocument?.activeElement) e = e.contentDocument.activeElement;
    else break;
  }
  if (!e) return null;
  if (e.tagName === "TEXTAREA") return e.readOnly || e.disabled ? null : e;
  if (e.tagName === "INPUT")
    return ["text", "search"].includes(e.type) && !e.readOnly && !e.disabled ? e : null;
  return e.isContentEditable ? e : null;
};
const f = field();
const content = () => (f ? f.value ?? f.innerText : null);
"#;

fn type_into(webview: &Webview, message: &str) -> bool {
    let run = |body: &str| -> Option<String> {
        let (tx, rx) = mpsc::channel();
        let sent = webview.eval_with_callback(format!("(() => {{ {FIELD} {body} }})()"), move |json| {
            let _ = tx.send(json);
        });
        sent.ok()?;
        let json = rx.recv_timeout(Duration::from_secs(3)).ok()?;
        serde_json::from_str::<Option<String>>(&json).ok()?
    };
    let Ok(quoted) = serde_json::to_string(message) else { return false };
    let Some(before) = run("return content();") else { return false };
    let changed = || {
        thread::sleep(Duration::from_millis(300));
        run("return content();").is_some_and(|now| now != before)
    };
    // Rich editors keep their own copy of the text and expect a paste; it also
    // keeps line breaks from being taken for the Enter key.
    run(&format!(
        r#"const text = {quoted}, w = f.ownerDocument.defaultView;
        const data = new w.DataTransfer();
        data.setData("text/plain", text);
        const paste = new w.ClipboardEvent("paste", {{ clipboardData: data, bubbles: true, cancelable: true, composed: true }});
        if (f.dispatchEvent(paste)) f.ownerDocument.execCommand("insertText", false, text);
        return "";"#
    ));
    if changed() {
        return true;
    }
    run(&format!(r#"f.ownerDocument.execCommand("insertText", false, {quoted}); return "";"#));
    changed()
}

pub fn copy(message: &str) -> Result<()> {
    let wide: Vec<u16> = message.replace('\n', "\r\n").encode_utf16().chain([0]).collect();
    let set = || -> windows::core::Result<()> {
        unsafe {
            OpenClipboard(None)?;
            let done = (|| {
                EmptyClipboard()?;
                let memory = GlobalAlloc(GMEM_MOVEABLE, wide.len() * 2)?;
                let to = GlobalLock(memory) as *mut u16;
                if to.is_null() {
                    return Err(windows::core::Error::from_thread());
                }
                std::ptr::copy_nonoverlapping(wide.as_ptr(), to, wide.len());
                let _ = GlobalUnlock(memory);
                // Windows owns the memory from here on.
                SetClipboardData(CF_UNICODETEXT, Some(HANDLE(memory.0)))?;
                Ok(())
            })();
            let _ = CloseClipboard();
            done
        }
    };
    // Another program may be holding the clipboard for a moment.
    for _ in 0..5 {
        if set().is_ok() {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(50));
    }
    set().map_err(|e| format!("Không chép được: {e}"))
}

/// Asks the UI for its search box while a page has the keyboard.
pub fn open_search(app: &AppHandle, only_snippets: bool) {
    use tauri::Emitter;
    if app.state::<App>().session().locked {
        return;
    }
    if let Some(ui) = app.get_webview(crate::state::UI) {
        let _ = ui.set_focus();
    }
    let _ = app.emit_to(crate::state::UI, "search", only_snippets);
}
