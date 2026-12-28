import { listen } from "@tauri-apps/api/event";
import { type FormEvent, useEffect, useState } from "react";
import { type Book, call, type Customer, type Entry, type Icons, type Profile, type Reminder, type Run, type State } from "./api";
import { AccountPage } from "./AccountPage";
import { CustomersPage, fromPage, NEW_CUSTOMER } from "./CustomersPage";
import { Editor } from "./Editor";
import { Icon } from "./Icon";
import { RAIL, SIDEBAR } from "./layout";
import { Panes } from "./Panes";
import { NoticesPage } from "./NoticesPage";
import { NEW_REMINDER, RemindersPage } from "./RemindersPage";
import { type Go, Search } from "./Search";
import { SettingsPage, type SettingsTab } from "./SettingsPage";
import { type OpenMenu, Sidebar } from "./Sidebar";
import { SnippetsPage } from "./SnippetsPage";
import { PasswordField, Status } from "./ui";
import { autoCheck } from "./updater";

type View =
  | { name: "panes" }
  | { name: "settings"; tab?: SettingsTab }
  | { name: "snippets" }
  | { name: "notices" }
  | { name: "customers"; first?: Customer }
  | { name: "reminders"; first?: Reminder }
  | { name: "account"; id: string }
  | { name: "edit"; profile: Profile | null; deleting?: boolean };

const EMPTY_BOOK: Book = { customers: [], reminders: [] };

export function App() {
  const [state, setState] = useState<State | null>(null);
  const [view, setView] = useState<View>({ name: "panes" });
  /** `info` is for messages that are not problems. */
  const [notice, setNotice] = useState<{
    text: string;
    info?: boolean;
    action?: { label: string; run: () => void };
  } | null>(null);
  const [hasUpdate, setHasUpdate] = useState(false);
  const [search, setSearch] = useState<{ onlySnippets: boolean } | null>(null);
  const [history, setHistory] = useState<Entry[]>([]);
  const [seenAt, setSeenAt] = useState(() => Date.now());
  const [book, setBook] = useState<Book>(EMPTY_BOOK);
  const [icons, setIcons] = useState<Icons>({});

  const run: Run = async <T,>(command: string, args?: Record<string, unknown>) => {
    setNotice(null);
    try {
      return await call<T>(command, args);
    } catch (e) {
      setNotice({ text: String(e) });
    }
  };

  // Pages are native views above this one, so forms need them out of the way.
  const overlay = view.name !== "panes" || search !== null;
  useEffect(() => {
    call("set_overlay", { overlay }).catch(() => {});
  }, [overlay]);
  // Counts what was shown, so the same page can start afresh with other contents.
  const [pageKey, setPageKey] = useState(0);
  const show = (next: View) => {
    setSearch(null);
    setPageKey((k) => k + 1);
    setView(next);
  };
  const close = () => show({ name: "panes" });
  // Rust uncovers the pages itself and answers with the `pages` event.
  const open = (id: string) => run("open_profile", { id });
  /** Shows whom an account is talking to, or a form filled in from its page. */
  const showCustomer = async (id: string) => {
    const profile = state?.profiles.find((p) => p.id === id);
    const page = profile && (await run<{ url: string; title: string }>("page_info", { id }));
    if (!page) return;
    const draft = fromPage(page, profile);
    const known = draft.link && book.customers.find((c) => c.account === id && c.link === draft.link);
    show({ name: "customers", first: known || draft });
  };
  const go = (page: Go) => {
    if (page === "add") show({ name: "edit", profile: null });
    else if (page === "quiet") show({ name: "settings", tab: "notices" });
    else if (page === "spaces") show({ name: "settings", tab: "spaces" });
    else if (page === "update") show({ name: "settings", tab: "update" });
    else if (page === "customer-here") state?.active && showCustomer(state.active);
    else show({ name: page });
  };
  const openMenu: OpenMenu = (command, args, e) => {
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    const [x, y] = e.type === "contextmenu" ? [e.clientX, e.clientY] : [box.left, box.bottom];
    run(command, { ...args, x, y });
  };
  const closeSearch = () => {
    setSearch(null);
    // Gives the keyboard back to the page it was taken from.
    if (view.name === "panes" && state?.active) open(state.active);
  };
  const insert = async (id: string) => {
    if ((await run<boolean>("insert_snippet", { id })) === false) {
      setNotice({
        text: "Chưa thấy ô chat đang chọn. Đã chép câu mẫu, bấm vào ô chat rồi nhấn Ctrl+V.",
        info: true,
      });
    }
    close();
  };

  useEffect(() => {
    const listeners = [
      listen<State>("state", (e) => setState(e.payload)),
      listen<string>("notice", (e) => setNotice({ text: e.payload })),
      listen("pages", close),
      listen<string>("info", (e) => setNotice({ text: e.payload, info: true })),
      listen<{ id: string; page: "detail" | "edit" | "delete" }>("account", async ({ payload: { id, page } }) => {
        if (page === "detail") return show({ name: "account", id });
        // Asked for afresh: a copy made just now may not have arrived here yet.
        const profile = (await call<State>("get_state")).profiles.find((p) => p.id === id);
        if (profile) show({ name: "edit", profile, deleting: page === "delete" });
      }),
      listen("reminders", () => show({ name: "reminders" })),
      listen<boolean>("search", (e) => setSearch({ onlySnippets: e.payload })),
    ];
    Promise.all(listeners).then(async () => {
      setState(await call<State>("get_state"));
      await run("restore_session");
    });
    return () => listeners.forEach((l) => l.then((stop) => stop()));
  }, []);

  // The browser's own menu only makes sense in text boxes here.
  useEffect(() => {
    const block = (e: Event) => {
      if (!(e.target as Element).closest("input, textarea")) e.preventDefault();
    };
    window.addEventListener("contextmenu", block);
    return () => window.removeEventListener("contextmenu", block);
  }, []);

  // Whenever a site's icon arrives, or an account appears or changes site.
  const sites = state?.profiles.map((p) => p.id + p.url).join();
  useEffect(() => {
    if (!sites) return;
    const load = () => void call<Icons>("get_icons").then(setIcons, () => {});
    load();
    const listener = listen("icons", load);
    return () => void listener.then((stop) => stop());
  }, [sites]);

  // Pages are native views, so they have to make room for the message.
  const banner = notice !== null;
  useEffect(() => {
    call("set_banner", { banner }).catch(() => {});
  }, [banner]);

  const theme = state?.settings.theme;
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Rust closes any form when it locks.
  const locked = state?.locked ?? false;
  useEffect(() => {
    if (locked) {
      close();
      setHistory([]);
      setBook(EMPTY_BOOK);
    }
  }, [locked]);

  const ready = state !== null && !locked;
  useEffect(() => {
    if (!ready) return;
    const load = () => void call<Entry[]>("get_history").then(setHistory, () => {});
    const loadBook = () => void call<Book>("get_book").then(setBook, () => {});
    load();
    loadBook();
    const listeners = [listen("history", load), listen("book", loadBook)];
    return () => listeners.forEach((l) => l.then((stop) => stop()));
  }, [ready]);
  const newest = history[0]?.at ?? 0;
  useEffect(() => {
    if (view.name === "notices") setSeenAt(Date.now());
  }, [view.name, newest]);

  // GitHub Releases are checked quietly at most once a day. Offline is not an error.
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    void autoCheck().then((result) => {
      if (!alive || result.kind !== "found") return;
      setHasUpdate(true);
      const version = result.update.version;
      setNotice({
        text: `Đã có bản ${version}. Cài trong Cài đặt › Cập nhật.`,
        info: true,
        action: { label: "Xem bản mới", run: () => show({ name: "settings", tab: "update" }) },
      });
    });
    return () => {
      alive = false;
    };
  }, [ready]);

  // src-tauri/src/browser.rs handles the same keys while a page has focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!state || state.locked || !e.ctrlKey || e.altKey) return;
      if (e.code === "KeyK") {
        e.preventDefault();
        if (search) closeSearch();
        else setSearch({ onlySnippets: e.shiftKey });
      } else if (e.shiftKey && e.code === "KeyL") {
        e.preventDefault();
        run("lock_app");
      } else if (e.shiftKey && e.code === "KeyB") {
        e.preventDefault();
        run("set_collapsed", { collapsed: !state.collapsed });
      } else if (!e.shiftKey && (e.key === "PageUp" || e.key === "PageDown")) {
        e.preventDefault();
        run("turn_page", { step: e.key === "PageUp" ? -1 : 1 });
      } else if (!e.shiftKey && /^Digit[1-9]$/.test(e.code)) {
        e.preventDefault();
        const p = state.profiles[Number(e.code.slice(5)) - 1];
        if (p) open(p.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const detail = view.name === "account" && state?.profiles.find((p) => p.id === view.id);

  if (!state) return null;
  if (state.locked) return <LockScreen />;

  return (
    <div className={banner ? "shell has-notice" : "shell"}>
      <Sidebar
        state={state}
        icons={icons}
        run={run}
        onOpen={open}
        onAdd={() => show({ name: "edit", profile: null })}
        onMenu={openMenu}
        onGo={(page) => (view.name === page ? close() : go(page))}
        page={view.name}
        hasNews={newest > seenAt}
        hasUpdate={hasUpdate}
        due={book.reminders.filter((r) => r.told).length}
      />
      {view.name === "edit" ? (
        <Editor
          key={`${view.profile?.id ?? "new"}-${pageKey}`}
          deleting={view.deleting}
          state={state}
          profile={view.profile}
          onSaved={(id, isNew) => (isNew ? open(id) : close())}
          onDeleted={close}
          onCancel={close}
        />
      ) : detail ? (
        <AccountPage
          key={detail.id}
          state={state}
          profile={detail}
          icon={icons[detail.id]}
          book={book}
          history={history}
          run={run}
          onEdit={() => show({ name: "edit", profile: detail })}
          onCustomer={(first) => show({ name: "customers", first })}
          onReminder={(r) => show({ name: "reminders", first: { ...NEW_REMINDER, ...r } })}
          onOpenCustomer={(id) => run("open_customer", { id })}
          onClose={close}
        />
      ) : view.name === "snippets" ? (
        <SnippetsPage state={state} onClose={close} />
      ) : view.name === "notices" ? (
        <NoticesPage
          state={state}
          icons={icons}
          history={history}
          run={run}
          onOpen={open}
          onSchedule={() => go("quiet")}
          onClose={close}
        />
      ) : view.name === "customers" ? (
        <CustomersPage
          key={pageKey}
          state={state}
          book={book}
          first={view.first}
          onOpen={(id) => run("open_customer", { id })}
          onRemind={(c) => show({ name: "reminders", first: { ...NEW_REMINDER, customer: c.id, account: c.account } })}
          onFromPage={() => state.active && showCustomer(state.active)}
          onClose={close}
        />
      ) : view.name === "reminders" ? (
        <RemindersPage
          key={pageKey}
          state={state}
          book={book}
          first={view.first}
          onOpen={(id) => run("open_reminder", { id })}
          onClose={close}
        />
      ) : state.panes.length > 0 ? (
        <Panes state={state} icons={icons} run={run} banner={banner} onCustomer={showCustomer} onMenu={openMenu} />
      ) : (
        <Empty hasAccounts={state.profiles.length > 0} onAdd={() => show({ name: "edit", profile: null })} />
      )}
      {view.name === "settings" && (
        <SettingsPage key={view.tab} state={state} run={run} first={view.tab} onClose={close} />
      )}
      {notice && (
        <div
          className={notice.info ? "notice info" : "notice"}
          role="alert"
          style={{ left: state.collapsed ? RAIL : SIDEBAR }}
        >
          <p title={notice.text}>{notice.text}</p>
          {notice.action && (
            <button
              type="button"
              onClick={() => {
                const action = notice.action;
                setNotice(null);
                action?.run();
              }}
            >
              {notice.action.label}
            </button>
          )}
          <button type="button" onClick={() => setNotice(null)}>Đóng</button>
        </div>
      )}
      {search && (
        <Search
          key={String(search.onlySnippets)}
          state={state}
          book={book}
          icons={icons}
          run={run}
          onlySnippets={search.onlySnippets}
          onClose={closeSearch}
          onOpen={open}
          onInsert={insert}
          onGo={go}
          onDetail={(id) => show({ name: "account", id })}
          onCustomer={(id) => {
            const customer = book.customers.find((c) => c.id === id);
            if (customer?.account) run("open_customer", { id });
            else show({ name: "customers", first: customer ?? NEW_CUSTOMER });
          }}
          onReminder={(id) => show({ name: "reminders", first: book.reminders.find((r) => r.id === id) })}
        />
      )}
    </div>
  );
}

function Empty({ hasAccounts, onAdd }: { hasAccounts: boolean; onAdd: () => void }) {
  return (
    <main className="empty">
      <h1>{hasAccounts ? "Chọn một tài khoản để mở" : "Thêm tài khoản đầu tiên"}</h1>
      <p>
        {hasAccounts
          ? "Bấm vào tên ở bên trái, hoặc nhấn Ctrl cùng số thứ tự."
          : "Mỗi tài khoản có phiên đăng nhập riêng, nên nhiều Facebook hay Zalo mở được cùng lúc."}
      </p>
      {!hasAccounts && (
        <button type="button" className="primary" onClick={onAdd}>Thêm tài khoản</button>
      )}
    </main>
  );
}

function LockScreen() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await call("unlock", { password });
    } catch (e) {
      setError(String(e));
      setPassword("");
      setBusy(false);
    }
  };
  return (
    <main className="lock">
      <form onSubmit={submit}>
        <Icon name="lock" />
        <h1>Multi-Socials đang khóa</h1>
        <PasswordField
          label="Mật khẩu"
          autoFocus
          value={password}
          placeholder="Nhập mật khẩu mở khóa"
          onChange={setPassword}
        />
        <Status message={error ? { ok: false, text: error } : null} />
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "Đang mở…" : "Mở khóa"}
        </button>
      </form>
    </main>
  );
}
