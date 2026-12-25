//! Site icons, taken from the pages themselves and kept for the next start.
//! Stored per host, so an account shows its icon before it is first opened.

use crate::{
    profile::{parse_url, same_site},
    state::{App, UI},
};
use std::{collections::HashMap, path::PathBuf};
use tauri::{AppHandle, Emitter, Manager, Url};
use webview2_com::{
    take_pwstr, FaviconChangedEventHandler, GetFaviconCompletedHandler,
    Microsoft::Web::WebView2::Win32::{
        ICoreWebView2, ICoreWebView2_15, COREWEBVIEW2_FAVICON_IMAGE_FORMAT_PNG,
    },
};
use windows::{
    core::{Interface, PWSTR},
    Win32::System::Com::IStream,
};

const MAX_BYTES: usize = 512 * 1024;
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";

fn host(url: &str) -> Option<String> {
    let host = parse_url(url).ok()?.host_str()?.to_string();
    Some(host.trim_start_matches("www.").replace(':', "_"))
}

fn file(app: &App, host: &str) -> PathBuf {
    app.data_dir.join("icons").join(format!("{host}.png"))
}

/// Data URLs by account id.
pub fn all(app: &App) -> HashMap<String, String> {
    let accounts: Vec<_> = {
        let s = app.session();
        s.store.profiles.iter().filter_map(|p| Some((p.id.clone(), host(&p.url)?))).collect()
    };
    let mut by_host = HashMap::new();
    accounts
        .into_iter()
        .filter_map(|(id, host)| {
            let icon: &Option<String> = by_host.entry(host.clone()).or_insert_with(|| {
                let bytes = std::fs::read(file(app, &host)).ok()?;
                Some(format!("data:image/png;base64,{}", base64(&bytes)))
            });
            Some((id, icon.clone()?))
        })
        .collect()
}

/// Main thread only, from `browser::attach`.
pub unsafe fn watch(app: &AppHandle, core: &ICoreWebView2, id: &str) -> windows::core::Result<()> {
    let (app, id) = (app.clone(), id.to_string());
    let mut token = 0;
    core.cast::<ICoreWebView2_15>()?.add_FaviconChanged(
        &FaviconChangedEventHandler::create(Box::new(move |core, _| {
            let Some(core) = core else { return Ok(()) };
            let mut source = PWSTR::null();
            core.Source(&mut source)?;
            let source = take_pwstr(source);
            let (app, id) = (app.clone(), id.clone());
            core.cast::<ICoreWebView2_15>()?.GetFavicon(
                COREWEBVIEW2_FAVICON_IMAGE_FORMAT_PNG,
                &GetFaviconCompletedHandler::create(Box::new(move |result, stream| {
                    result?;
                    if let Some(bytes) = stream.and_then(|s| read(&s)) {
                        save(&app, &id, &source, bytes);
                    }
                    Ok(())
                })),
            )
        })),
        &mut token,
    )
}

unsafe fn read(stream: &IStream) -> Option<Vec<u8>> {
    let mut bytes = Vec::new();
    let mut chunk = [0u8; 8192];
    loop {
        let mut got = 0;
        stream
            .Read(chunk.as_mut_ptr() as _, chunk.len() as u32, Some(&mut got))
            .ok()
            .ok()?;
        if got == 0 {
            return bytes.starts_with(PNG).then_some(bytes);
        }
        bytes.extend_from_slice(&chunk[..got as usize]);
        if bytes.len() > MAX_BYTES {
            return None;
        }
    }
}

fn save(app: &AppHandle, id: &str, source: &str, bytes: Vec<u8>) {
    let state = app.state::<App>();
    let (site, unread) = {
        let s = state.session();
        let Ok(profile) = s.profile(id) else { return };
        let Some(site) = host(&profile.url) else { return };
        (site, s.unread_count(id))
    };
    let from = Url::parse(source).ok().and_then(|u| u.host_str().map(String::from));
    if !from.is_some_and(|f| same_site(f.trim_start_matches("www."), &site)) {
        return;
    }
    let path = file(&state, &site);
    // Sites draw a dot on their icon while something is unread.
    if unread > 0 && path.exists() {
        return;
    }
    if std::fs::read(&path).is_ok_and(|old| old == bytes) {
        return;
    }
    let _ = std::fs::create_dir_all(state.data_dir.join("icons"));
    if std::fs::write(&path, bytes).is_ok() {
        let _ = app.emit_to(UI, "icons", ());
    }
}

fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = chunk.iter().fold(0u32, |n, b| n << 8 | *b as u32) << (8 * (3 - chunk.len()));
        for i in 0..4 {
            out.push(if i <= chunk.len() {
                ABC[(n >> (18 - 6 * i) & 63) as usize] as char
            } else {
                '='
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_base64() {
        for (raw, text) in [("", ""), ("M", "TQ=="), ("Ma", "TWE="), ("Man", "TWFu"), ("Many", "TWFueQ==")] {
            assert_eq!(base64(raw.as_bytes()), text);
        }
    }
}
