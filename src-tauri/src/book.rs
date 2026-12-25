//! The customer book and reminders, kept in their own file, encrypted for this
//! Windows user. Nothing is ever collected from pages: the user types it in.

use crate::{
    commands,
    notify::{self, now_ms, show_window},
    profile::parse_url,
    state::{label, lock, report, text, App, Result, UI},
    vault,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
    sync::mpsc,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Customer {
    pub id: String,
    pub name: String,
    pub phone: String,
    pub tags: Vec<String>,
    pub note: String,
    /// The account that talks to them, or empty.
    pub account: String,
    /// Address of the conversation, or empty.
    pub link: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Reminder {
    pub id: String,
    pub text: String,
    /// ms since 1970
    pub at: u64,
    pub account: String,
    pub customer: String,
    /// Its time has come and the user was told.
    pub told: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Book {
    pub customers: Vec<Customer>,
    pub reminders: Vec<Reminder>,
}

fn next_id<'a>(used: impl Iterator<Item = &'a String>) -> String {
    (used.filter_map(|id| id.parse::<u64>().ok()).max().unwrap_or(0) + 1).to_string()
}

pub fn file(data_dir: &Path) -> PathBuf {
    data_dir.join("book.dat")
}

impl Book {
    pub fn load(path: &Path) -> io::Result<Self> {
        let sealed = match fs::read(path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(e) => return Err(e),
        };
        let plain = vault::dpapi(&sealed, false).map_err(io::Error::other)?;
        Ok(serde_json::from_slice(&plain)?)
    }

    pub fn save(&self, path: &Path) -> io::Result<()> {
        let sealed = vault::dpapi(&serde_json::to_vec(self)?, true).map_err(io::Error::other)?;
        let tmp = path.with_extension("dat.tmp");
        fs::write(&tmp, sealed)?;
        fs::rename(tmp, path)
    }

    pub fn forget_account(&mut self, id: &str) {
        let customers = self.customers.iter_mut().map(|c| &mut c.account);
        let reminders = self.reminders.iter_mut().map(|r| &mut r.account);
        customers.chain(reminders).filter(|a| *a == id).for_each(String::clear);
    }

    /// Marks what is due now and returns it, oldest first.
    fn take_due(&mut self, now: u64) -> Vec<Reminder> {
        let mut due: Vec<_> = self
            .reminders
            .iter_mut()
            .filter(|r| !r.told && r.at <= now)
            .map(|r| {
                r.told = true;
                r.clone()
            })
            .collect();
        due.sort_by_key(|r| r.at);
        due
    }

    /// Adds what is not here yet. `account` translates account ids from the
    /// other book. Returns how many customers and reminders were added.
    pub fn merge(&mut self, other: Book, account: impl Fn(&str) -> String) -> (usize, usize) {
        let mut ids = HashMap::new();
        let mut added = (0, 0);
        for mut c in other.customers {
            let same = |x: &&Customer| x.name == c.name && x.phone == c.phone && x.link == c.link;
            if let Some(known) = self.customers.iter().find(same) {
                ids.insert(c.id, known.id.clone());
                continue;
            }
            let id = next_id(self.customers.iter().map(|c| &c.id));
            ids.insert(std::mem::replace(&mut c.id, id.clone()), id);
            c.account = account(&c.account);
            self.customers.push(c);
            added.0 += 1;
        }
        for mut r in other.reminders {
            if self.reminders.iter().any(|x| x.text == r.text && x.at == r.at) {
                continue;
            }
            r.id = next_id(self.reminders.iter().map(|r| &r.id));
            r.account = account(&r.account);
            r.customer = ids.get(&r.customer).cloned().unwrap_or_default();
            self.reminders.push(r);
            added.1 += 1;
        }
        added
    }
}

/// Writes the book and tells the UI it changed.
pub fn save(app: &AppHandle) -> Result<()> {
    let state = app.state::<App>();
    let _ = app.emit_to(UI, "book", ());
    // Held across the write so two saves cannot land out of order.
    let book = lock(&state.book);
    book.save(&file(&state.data_dir)).map_err(|e| format!("Không lưu được sổ khách hàng: {e}"))
}

#[tauri::command]
pub async fn get_book(app: AppHandle) -> Result<Book> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let book = lock(&state.book).clone();
    Ok(book)
}

// ---------- customers ----------

pub fn clean(customer: Customer) -> Result<Customer> {
    let link = customer.link.trim();
    let mut tags: Vec<String> = Vec::new();
    for tag in customer.tags.iter().map(|t| t.trim()).filter(|t| !t.is_empty()) {
        if !tags.iter().any(|t| t == tag) {
            tags.push(tag.into());
        }
    }
    let customer = Customer {
        name: customer.name.trim().into(),
        phone: customer.phone.trim().into(),
        note: customer.note.trim().into(),
        link: if link.is_empty() { String::new() } else { parse_url(link)?.to_string() },
        tags,
        ..customer
    };
    if customer.name.is_empty() {
        return Err("Hãy nhập tên khách".into());
    }
    Ok(customer)
}

/// An empty id adds a new one.
#[tauri::command]
pub async fn save_customer(app: AppHandle, customer: Customer) -> Result<String> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let mut customer = clean(customer)?;
    let id = {
        let mut book = lock(&state.book);
        if customer.id.is_empty() {
            customer.id = next_id(book.customers.iter().map(|c| &c.id));
        }
        let id = customer.id.clone();
        match book.customers.iter_mut().find(|c| c.id == id) {
            Some(slot) => *slot = customer,
            None => book.customers.push(customer),
        }
        id
    };
    save(&app)?;
    Ok(id)
}

#[tauri::command]
pub async fn delete_customer(app: AppHandle, id: String) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    {
        let mut book = lock(&state.book);
        book.customers.retain(|c| c.id != id);
        book.reminders.iter_mut().filter(|r| r.customer == id).for_each(|r| r.customer.clear());
    }
    save(&app)
}

#[tauri::command]
pub async fn open_customer(app: AppHandle, id: String) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let customer = lock(&state.book).customers.iter().find(|c| c.id == id).cloned();
    open_chat(&app, &customer.ok_or("Không tìm thấy khách này")?)
}

/// Not for the main thread.
fn open_chat(app: &AppHandle, customer: &Customer) -> Result<()> {
    if customer.account.is_empty() {
        return Err("Khách này chưa chọn tài khoản để chat".into());
    }
    let link = if customer.link.is_empty() { None } else { Some(parse_url(&customer.link)?) };
    commands::open_at(app, &customer.account, link)
}

#[derive(Serialize)]
pub struct PageInfo {
    url: String,
    title: String,
}

/// Where an account is right now, to fill in the form for a new customer.
#[tauri::command]
pub async fn page_info(app: AppHandle, id: String) -> Result<PageInfo> {
    app.state::<App>().require_unlocked()?;
    read_page(&app, &id)
}

pub fn read_page(app: &AppHandle, id: &str) -> Result<PageInfo> {
    let webview = app.get_webview(&label(id)).ok_or("Tài khoản này chưa mở")?;
    let url = webview.url().map_err(text)?.to_string();
    let (tx, rx) = mpsc::channel();
    let _ = webview.eval_with_callback("document.title", move |json| {
        let _ = tx.send(json);
    });
    let title = rx.recv_timeout(Duration::from_secs(2)).unwrap_or_default();
    Ok(PageInfo { url, title: serde_json::from_str(&title).unwrap_or_default() })
}

// ---------- reminders ----------

/// An empty id adds a new one.
#[tauri::command]
pub async fn save_reminder(app: AppHandle, reminder: Reminder) -> Result<String> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    let mut reminder = Reminder { text: reminder.text.trim().into(), ..reminder };
    if reminder.text.is_empty() {
        return Err("Hãy nhập việc cần nhắc".into());
    }
    let id = {
        let mut book = lock(&state.book);
        let old = book.reminders.iter().find(|r| r.id == reminder.id);
        reminder.told = match old {
            // Rewording something already due must not ring again.
            Some(old) if old.at == reminder.at => old.told,
            _ if reminder.at <= now_ms() => return Err("Hãy chọn giờ trong tương lai".into()),
            _ => false,
        };
        if reminder.id.is_empty() {
            reminder.id = next_id(book.reminders.iter().map(|r| &r.id));
        }
        let id = reminder.id.clone();
        match book.reminders.iter_mut().find(|r| r.id == id) {
            Some(slot) => *slot = reminder,
            None => book.reminders.push(reminder),
        }
        id
    };
    save(&app)?;
    Ok(id)
}

#[tauri::command]
pub async fn delete_reminder(app: AppHandle, id: String) -> Result<()> {
    let state = app.state::<App>();
    state.require_unlocked()?;
    lock(&state.book).reminders.retain(|r| r.id != id);
    save(&app)
}

#[tauri::command]
pub async fn open_reminder(app: AppHandle, id: String) -> Result<()> {
    app.state::<App>().require_unlocked()?;
    open(&app, &id)
}

/// Opens what a reminder is about: the conversation, else the account, else
/// the list of reminders. Not for the main thread.
fn open(app: &AppHandle, id: &str) -> Result<()> {
    let state = app.state::<App>();
    let (reminder, customer) = {
        let book = lock(&state.book);
        let reminder = book.reminders.iter().find(|r| r.id == id).cloned().unwrap_or_default();
        let customer = book.customers.iter().find(|c| c.id == reminder.customer).cloned();
        (reminder, customer.filter(|c| !c.account.is_empty()))
    };
    // While locked the list waits behind the lock screen.
    if !state.session().locked {
        if let Some(customer) = customer {
            return open_chat(app, &customer);
        }
        if !reminder.account.is_empty() {
            return commands::open(app, &reminder.account);
        }
    }
    let _ = app.emit_to(UI, "reminders", ());
    Ok(())
}

/// Rings for everything that came due, also while the app was closed. The user
/// asked for these at this very time, so do-not-disturb does not hold them.
pub fn remind(app: &AppHandle) {
    let state = app.state::<App>();
    let due = lock(&state.book).take_due(now_ms());
    if due.is_empty() {
        return;
    }
    if let Err(e) = save(app) {
        report(app, e);
    }
    let show = |heading: &str, body: &str, id: String| {
        let click = app.clone();
        notify::pop(app, heading, body, move || {
            show_window(&click);
            if let Err(e) = open(&click, &id) {
                report(&click, e);
            }
        });
    };
    let locked = state.session().locked;
    if locked {
        show("Multi-Socials", "Có việc cần nhắc", String::new());
    } else if due.len() > 3 {
        show("Nhắc việc", &format!("{} việc đã đến giờ", due.len()), String::new());
    } else {
        for r in due {
            let name = lock(&state.book).customers.iter().find(|c| c.id == r.customer).map(|c| c.name.clone());
            let heading = name.map_or("Nhắc việc".to_string(), |name| format!("Nhắc việc: {name}"));
            show(&heading, &r.text, r.id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn customer(id: &str, name: &str, account: &str) -> Customer {
        Customer { id: id.into(), name: name.into(), account: account.into(), ..Default::default() }
    }
    fn book() -> Book {
        Book {
            customers: vec![customer("1", "Lan", "5")],
            reminders: vec![Reminder {
                id: "1".into(),
                text: "Gọi Lan".into(),
                at: 100,
                account: "5".into(),
                customer: "1".into(),
                told: false,
            }],
        }
    }

    #[test]
    fn the_file_is_encrypted() {
        let path = std::env::temp_dir().join(format!("ms-book-{}.dat", std::process::id()));
        book().save(&path).unwrap();
        let raw = fs::read(&path).unwrap();
        assert!(!raw.windows(3).any(|w| w == b"Lan"));
        assert_eq!(Book::load(&path).unwrap(), book());
        fs::write(&path, b"hong").unwrap();
        assert!(Book::load(&path).is_err());
        fs::remove_file(&path).unwrap();
        assert_eq!(Book::load(&path).unwrap(), Book::default());
    }

    #[test]
    fn a_reminder_rings_once() {
        let mut b = book();
        assert!(b.take_due(99).is_empty());
        assert_eq!(b.take_due(100).len(), 1);
        assert!(b.take_due(101).is_empty());
    }

    #[test]
    fn merging_keeps_links_and_skips_duplicates() {
        let mut b = Book { customers: vec![customer("1", "Minh", "")], ..Default::default() };
        let translate = |id: &str| if id == "5" { "9".into() } else { String::new() };
        assert_eq!(b.merge(book(), translate), (1, 1));
        assert_eq!((b.customers[1].id.as_str(), b.customers[1].account.as_str()), ("2", "9"));
        assert_eq!((b.reminders[0].customer.as_str(), b.reminders[0].account.as_str()), ("2", "9"));
        assert_eq!(b.merge(book(), translate), (0, 0));
        b.forget_account("9");
        assert!(b.customers[1].account.is_empty() && b.reminders[0].account.is_empty());
    }
}
