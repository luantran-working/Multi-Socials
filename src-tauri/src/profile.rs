//! What the app stores on disk, and validation of what the user types.

use crate::{proxy::Proxy, snippets::Snippet, workspaces::Workspace};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, fs, io, path::Path};
use tauri::Url;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub url: String,
    /// Index into the UI's account colours.
    #[serde(default)]
    pub color: u8,
    #[serde(default)]
    pub group: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub muted: bool,
    /// Release memory after being off screen for a while.
    #[serde(default)]
    pub sleep: bool,
    /// Listed first, whatever its group.
    #[serde(default)]
    pub pinned: bool,
    /// Last opened, ms since 1970; 0 if never.
    #[serde(default)]
    pub used: u64,
    #[serde(default, deserialize_with = "crate::proxy::from_stored")]
    pub proxy: Option<Proxy>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    /// `system`, `light` or `dark`.
    pub theme: String,
    pub sleep_minutes: u32,
    /// 0 turns automatic locking off.
    pub lock_minutes: u32,
    pub close_to_tray: bool,
    pub notifications: bool,
    /// Zoom pages out when their pane is narrow.
    pub fit_pages: bool,
    /// Let pages offer to remember passwords.
    pub save_passwords: bool,
    /// Send links from pages to the browser the user already has open; with
    /// no browser running they still open in the app's own window.
    pub open_links_in_browser: bool,
    /// Silence notifications every day between two times, minutes past midnight.
    pub quiet_daily: bool,
    pub quiet_from: u32,
    pub quiet_to: u32,
    /// Only this group; all accounts if empty.
    pub quiet_group: String,
}

impl Settings {
    fn in_quiet_hours(&self, group: &str, minute: u32) -> bool {
        let (from, to) = (self.quiet_from, self.quiet_to);
        let now = match from.cmp(&to) {
            std::cmp::Ordering::Less => (from..to).contains(&minute),
            std::cmp::Ordering::Greater => minute >= from || minute < to, // past midnight
            std::cmp::Ordering::Equal => true,
        };
        self.quiet_daily && now && (self.quiet_group.is_empty() || self.quiet_group == group)
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            sleep_minutes: 30,
            lock_minutes: 0,
            close_to_tray: false,
            notifications: true,
            fit_pages: true,
            save_passwords: true,
            open_links_in_browser: true,
            quiet_daily: false,
            quiet_from: 22 * 60,
            quiet_to: 7 * 60,
            quiet_group: String::new(),
        }
    }
}

pub const GRIDS: [usize; 5] = [1, 2, 4, 6, 9];

/// profiles.json
#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct Store {
    pub profiles: Vec<Profile>,
    pub open: Vec<String>,
    /// Accounts on screen, in reading order.
    pub panes: Vec<String>,
    /// How many panes fit on screen, one of `GRIDS`.
    pub grid: usize,
    /// The sidebar only shows icons.
    pub collapsed: bool,
    pub ratio_x: f64,
    pub ratio_y: f64,
    /// Ids name session folders, so one must never be handed out twice.
    pub next_id: u32,
    /// Session folders still waiting to be deleted.
    pub trash: Vec<String>,
    pub settings: Settings,
    pub snippets: Vec<Snippet>,
    pub workspaces: Vec<Workspace>,
    /// Notifications are paused until then, ms since 1970.
    pub quiet_until: u64,
    pub password: Option<crate::vault::PasswordHash>,
}

impl Default for Store {
    fn default() -> Self {
        Self {
            profiles: vec![],
            open: vec![],
            panes: vec![],
            grid: 1,
            collapsed: false,
            ratio_x: 0.5,
            ratio_y: 0.5,
            next_id: 1,
            trash: vec![],
            settings: Settings::default(),
            snippets: vec![],
            workspaces: vec![],
            quiet_until: 0,
            password: None,
        }
    }
}

impl Store {
    pub fn load(path: &Path) -> io::Result<Self> {
        let mut store: Self = match fs::read(path) {
            Ok(bytes) => serde_json::from_slice(&bytes)?,
            Err(e) if e.kind() == io::ErrorKind::NotFound => Self::default(),
            Err(e) => return Err(e),
        };
        let known: HashSet<_> = store.profiles.iter().map(|p| p.id.clone()).collect();
        store.open.retain(|id| known.contains(id));
        let open = store.open.clone();
        store.panes.retain(|id| open.contains(id));
        if !GRIDS.contains(&store.grid) {
            store.grid = 1;
        }
        store.panes.truncate(store.grid);
        store.set_ratio(store.ratio_x, store.ratio_y);
        store.reserve_ids(known.iter().map(String::as_str));
        let others = store.snippets.iter().map(|s| &s.id).chain(store.workspaces.iter().map(|w| &w.id));
        let others: Vec<String> = others.cloned().collect();
        store.reserve_ids(others.iter().map(String::as_str));
        store.tidy_workspaces();
        store.group_profiles();
        Ok(store)
    }

    /// Writes a sibling file first so a crash cannot leave a half-written store.
    pub fn save(&self, path: &Path) -> io::Result<()> {
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(self)?)?;
        fs::rename(tmp, path)
    }

    pub fn reserve_ids<'a>(&mut self, used: impl Iterator<Item = &'a str>) {
        let last = used.filter_map(|id| id.parse::<u32>().ok()).max();
        self.next_id = self.next_id.max(last.unwrap_or(0) + 1);
    }

    /// Drops deleted accounts from the workspaces, and workspaces left empty.
    pub fn tidy_workspaces(&mut self) {
        let known: HashSet<_> = self.profiles.iter().map(|p| p.id.as_str()).collect();
        for w in &mut self.workspaces {
            w.open.retain(|id| known.contains(id.as_str()));
            w.panes.retain(|id| known.contains(id.as_str()));
        }
        self.workspaces.retain(|w| !w.open.is_empty() && GRIDS.contains(&w.grid));
    }

    /// `now` is ms since 1970, `minute` the local time as minutes past midnight.
    pub fn is_quiet(&self, group: &str, now: u64, minute: u32) -> bool {
        now < self.quiet_until || self.settings.in_quiet_hours(group, minute)
    }

    pub fn new_id(&mut self) -> String {
        let id = self.next_id;
        self.next_id += 1;
        id.to_string()
    }

    pub fn set_ratio(&mut self, x: f64, y: f64) {
        let fit = |r: f64| if r.is_finite() { r.clamp(0.2, 0.8) } else { 0.5 };
        self.ratio_x = fit(x);
        self.ratio_y = fit(y);
    }

    /// Keeps each group's accounts together, so the list order here is exactly
    /// the order on screen and Ctrl+1..9 match what the user sees.
    pub fn group_profiles(&mut self) {
        let mut groups: Vec<String> = Vec::new();
        for p in self.profiles.iter().filter(|p| !p.pinned) {
            if !groups.contains(&p.group) {
                groups.push(p.group.clone());
            }
        }
        // Pinned accounts come first, then those without a group.
        self.profiles.sort_by_key(|p| {
            if p.pinned {
                0
            } else if p.group.is_empty() {
                1
            } else {
                groups.iter().position(|g| *g == p.group).unwrap_or(0) + 2
            }
        });
    }

    pub fn toggle_pin(&mut self, id: &str) {
        if let Some(p) = self.profiles.iter_mut().find(|p| p.id == id) {
            p.pinned = !p.pinned;
        }
        self.group_profiles();
    }

    /// Adds a copy with a session of its own; returns its id.
    pub fn duplicate(&mut self, id: &str) -> Option<String> {
        let mut copy = self.profiles.iter().find(|p| p.id == id)?.clone();
        let taken = |name: &String| self.profiles.iter().any(|p| p.name == *name);
        copy.name = (2..).map(|n| format!("{} ({n})", copy.name)).find(|name| !taken(name))?;
        copy.id = self.new_id();
        copy.pinned = false;
        copy.used = 0;
        let id = copy.id.clone();
        self.profiles.push(copy);
        self.group_profiles();
        Some(id)
    }

    /// Moves an account in front of `before`, or to the end of its new section:
    /// the pinned accounts, where it keeps its group, or `group`.
    pub fn move_profile(&mut self, id: &str, before: Option<&str>, group: &str, pinned: bool) {
        let Some(from) = self.profiles.iter().position(|p| p.id == id) else {
            return;
        };
        if before == Some(id) {
            return;
        }
        let mut profile = self.profiles.remove(from);
        profile.pinned = pinned;
        if !pinned {
            profile.group = group.to_string();
        }
        let to = before
            .and_then(|b| self.profiles.iter().position(|p| p.id == b))
            .unwrap_or(self.profiles.len());
        self.profiles.insert(to, profile);
        self.group_profiles();
    }
}

pub fn parse_url(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw.trim()).map_err(|_| "Địa chỉ trang không hợp lệ".to_string())?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("Địa chỉ trang phải bắt đầu bằng https://".into());
    }
    Ok(url)
}

/// Whether two hosts belong to one site. `chat.zalo.me` sends people to
/// `id.zalo.me` to sign in; that is still Zalo, while a Google sign-in page is
/// not.
pub fn same_site(a: &str, b: &str) -> bool {
    fn site(host: &str) -> Vec<&str> {
        let labels: Vec<_> = host.rsplit('.').collect();
        // com.vn, co.uk: the name in front of these is the site.
        let shared = labels.len() > 2
            && labels[0].len() == 2
            && matches!(labels[1], "com" | "net" | "org" | "edu" | "gov" | "co" | "ac");
        labels.into_iter().take(if shared { 3 } else { 2 }).collect()
    }
    a == b || (a.contains('.') && a.parse::<std::net::IpAddr>().is_err() && site(a) == site(b))
}

/// Unread count from titles such as `(3) Facebook`, `(20+) Facebook` or
/// `Zalo (3)`. Four digits are more likely a year than a count.
pub fn unread_from_title(title: &str) -> u32 {
    let title = title.trim();
    let leading = title.strip_prefix('(').and_then(|t| t.split_once(')')).map(|t| t.0);
    let trailing = title.strip_suffix(')').and_then(|t| t.rsplit_once('(')).map(|t| t.1);
    [leading, trailing]
        .into_iter()
        .flatten()
        .map(|t| t.trim_end_matches('+'))
        .filter(|t| t.len() <= 3)
        .find_map(|t| t.parse().ok())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store(items: &[(&str, &str)]) -> Store {
        Store {
            profiles: items
                .iter()
                .map(|(id, group)| Profile {
                    id: id.to_string(),
                    name: id.to_string(),
                    url: "https://x.com/".into(),
                    color: 0,
                    group: group.to_string(),
                    note: String::new(),
                    muted: false,
                    sleep: false,
                    pinned: false,
                    used: 0,
                    proxy: None,
                })
                .collect(),
            ..Default::default()
        }
    }
    fn order(s: &Store) -> String {
        s.profiles.iter().map(|p| p.id.as_str()).collect::<Vec<_>>().join(",")
    }

    #[test]
    fn knows_hosts_of_one_site() {
        assert!(same_site("zalo.me", "chat.zalo.me"));
        assert!(same_site("id.zalo.me", "chat.zalo.me"));
        assert!(same_site("127.0.0.1", "127.0.0.1"));
        assert!(!same_site("zalo.me", "zalo.me.evil.com"));
        assert!(!same_site("a.com.vn", "b.com.vn"));
        assert!(!same_site("accounts.google.com", "facebook.com"));
        assert!(!same_site("10.0.0.1", "192.168.0.1"));
    }

    #[test]
    fn reads_unread_count() {
        for (title, n) in [
            ("(3) Facebook", 3),
            ("(20+) Facebook", 20),
            ("Zalo (5)", 5),
            ("Facebook", 0),
            ("(Mới) Tin", 0),
            ("Phim hay (2024)", 0),
        ] {
            assert_eq!(unread_from_title(title), n, "{title}");
        }
    }

    #[test]
    fn rejects_non_web_urls() {
        assert!(parse_url("https://www.facebook.com").is_ok());
        assert!(parse_url("file:///C:/").is_err());
        assert!(parse_url("javascript:alert(1)").is_err());
    }

    #[test]
    fn groups_stay_together() {
        let mut s = store(&[("1", "A"), ("2", "B"), ("3", "A"), ("4", "")]);
        s.group_profiles();
        assert_eq!(order(&s), "4,1,3,2");
        s.move_profile("2", Some("3"), "A", false);
        assert_eq!(order(&s), "4,1,2,3");
        s.move_profile("1", None, "A", false);
        assert_eq!(order(&s), "4,2,3,1");
        s.move_profile("1", Some("1"), "A", false);
        assert_eq!(order(&s), "4,2,3,1");
    }

    #[test]
    fn pinned_accounts_come_first_and_keep_their_group() {
        let mut s = store(&[("1", ""), ("2", "A"), ("3", "B"), ("4", "B")]);
        s.toggle_pin("4");
        s.toggle_pin("2");
        assert_eq!(order(&s), "4,2,1,3");
        s.move_profile("3", Some("2"), "", true);
        assert_eq!(order(&s), "4,3,2,1");
        assert_eq!(s.profiles[1].group, "B");
        s.toggle_pin("3");
        assert_eq!(order(&s), "4,2,1,3");
        s.reserve_ids(["4"].into_iter());
        assert_eq!(s.duplicate("4").as_deref(), Some("5"));
        let copy = s.profiles.last().unwrap();
        assert_eq!((copy.name.as_str(), copy.group.as_str(), copy.pinned), ("4 (2)", "B", false));
    }

    #[test]
    fn quiet_hours_cross_midnight() {
        let mut s = store(&[]);
        s.settings.quiet_daily = true; // 22:00 to 7:00
        let quiet = |s: &Store, group, hour: u32| s.is_quiet(group, 1000, hour * 60);
        assert!(quiet(&s, "A", 23) && quiet(&s, "A", 3) && !quiet(&s, "A", 7) && !quiet(&s, "A", 12));
        s.settings.quiet_group = "A".into();
        assert!(quiet(&s, "A", 23) && !quiet(&s, "B", 23));
        s.quiet_until = 2000;
        assert!(quiet(&s, "B", 12));
        s.quiet_until = 1000;
        assert!(!quiet(&s, "B", 12));
    }

    #[test]
    fn ids_are_never_reused() {
        let mut s = store(&[("7", "")]);
        s.reserve_ids(["7"].into_iter());
        assert_eq!(s.new_id(), "8");
        s.profiles.clear();
        s.reserve_ids([].into_iter());
        assert_eq!(s.new_id(), "9");
    }

    #[test]
    fn reads_the_prototype_file() {
        let old = r#"{"profiles":[{"id":"1","name":"a","url":"https://x.com/","proxy":"socks5://h:1"},
            {"id":"2","name":"b","url":"https://x.com/","proxy":""}],"open":["1"],"split":true}"#;
        let s: Store = serde_json::from_str(old).unwrap();
        assert_eq!(s.profiles[0].proxy.as_ref().unwrap().server(), "socks5://h:1");
        assert!(s.profiles[1].proxy.is_none());
        // Settings added later keep their default when reading an old file.
        assert!(s.settings.open_links_in_browser);
    }
}
