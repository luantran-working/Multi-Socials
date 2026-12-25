import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import {
  type Book, call, clock, colorOf, type Customer, type Entry, platformName, type Profile, type Reminder, type Run, type State,
} from "./api";
import { Avatar, Icon, IconButton, type IconName } from "./Icon";
import { DangerButton, type Message, Status } from "./ui";

type Info = { page: { url: string; title: string } | null; memory: number | null; disk: number };

const size = (bytes: number) => {
  const mb = bytes / 2 ** 20;
  return mb >= 1024 ? `${(mb / 1024).toFixed(1).replace(".", ",")} GB` : `${Math.round(mb)} MB`;
};

type Props = {
  state: State;
  profile: Profile;
  icon?: string;
  book: Book;
  history: Entry[];
  run: Run;
  onEdit: () => void;
  onCustomer: (c: Customer) => void;
  onReminder: (r: Partial<Reminder>) => void;
  onOpenCustomer: (id: string) => void;
  onClose: () => void;
};

/** Everything about one account, and what can be done with it. */
export function AccountPage(props: Props) {
  const { state, profile: p, book, run } = props;
  const [info, setInfo] = useState<Info | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);
  const open = state.open.includes(p.id);
  const asleep = state.asleep.includes(p.id);
  const live = open && !asleep;
  const unread = state.unread[p.id] ?? 0;

  useEffect(() => {
    let stopped = false;
    const load = () => call<Info>("account_info", { id: p.id }).then((i) => !stopped && setInfo(i), () => {});
    load();
    const timer = setInterval(load, 4000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [p.id, live, busy]);

  const act = (action: string) => run("account_action", { id: p.id, action });
  const attempt = async (work: () => Promise<string>) => {
    setMessage(null);
    setBusy(true);
    try {
      setMessage({ ok: true, text: await work() });
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    }
    setBusy(false);
  };
  const clear = (everything: boolean, done: string) =>
    attempt(async () => {
      await call("clear_account", { id: p.id, everything });
      return done;
    });
  const checkIp = () =>
    attempt(async () => {
      const { hasPassword: _, ...proxy } = p.proxy!;
      return `Proxy chạy tốt, địa chỉ IP ${await call<string>("check_proxy", { id: p.id, proxy: { ...proxy, password: null } })}`;
    });

  const button = (icon: IconName, label: string, action: string, disabled = false) => (
    <button type="button" disabled={disabled} onClick={() => act(action)}>
      <Icon name={icon} />
      {label}
    </button>
  );
  const status = asleep ? "Đang ngủ" : live ? "Đang chạy" : "Chưa mở";
  const facts: [string, ReactNode][] = [
    ["Trang đang xem", live && info?.page ? <span title={info.page.url}>{info.page.title || info.page.url}</span> : "Không có"],
    ["Chưa đọc", unread || "Không có"],
    ["Nhóm", p.group || "Không có"],
    ["Ghi chú", p.note || "Không có"],
    ["Proxy", p.proxy ? `${p.proxy.scheme.toUpperCase()} ${p.proxy.host}:${p.proxy.port}` : "Dùng mạng của máy"],
    ["Mở lần cuối", live ? "Đang mở" : p.used ? clock(p.used) : "Chưa có"],
    ["RAM đang dùng", live && info?.memory ? size(info.memory) : "0 MB"],
    ["Dữ liệu trên ổ đĩa", info ? size(info.disk) : "…"],
  ];
  const customers = book.customers.filter((c) => c.account === p.id);
  const mine = new Set(customers.map((c) => c.id));
  const reminders = book.reminders
    .filter((r) => r.account === p.id || mine.has(r.customer))
    .sort((a, b) => a.at - b.at);
  const news = props.history.filter((h) => h.account === p.id);

  return (
    <main className="sheet" onKeyDown={(e) => e.key === "Escape" && !e.defaultPrevented && props.onClose()}>
      <div className="frame account" style={{ "--account": colorOf(p) } as CSSProperties}>
        <header>
          <Avatar name={p.name} icon={props.icon} />
          <div className="who">
            <h1>{p.name}</h1>
            <span className="meta">{[platformName(p.url), status, p.muted && "đang tắt tiếng"].filter(Boolean).join(", ")}</span>
          </div>
          <IconButton icon="close" label="Đóng" onClick={props.onClose} />
        </header>
        <div className="line actions-bar">
          <button type="button" className="primary" onClick={() => act("open")}>Mở</button>
          {button("grid2", "Mở cạnh", "beside", state.panes.includes(p.id))}
          {button("pin", p.pinned ? "Bỏ ghim" : "Ghim", "pin")}
          {button(p.muted ? "sound" : "muted", p.muted ? "Bật tiếng" : "Tắt tiếng", "mute")}
          <button type="button" onClick={props.onEdit}>
            <Icon name="edit" />
            Sửa
          </button>
          {button("copy", "Nhân bản", "duplicate")}
          {button("quiet", "Cho ngủ", "sleep", !live)}
          {button("power", "Đóng", "close", !open)}
        </div>
        <section>
          <dl>
            {facts.map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="activity">
          <h2>Khách hàng</h2>
          <List
            items={customers}
            none="Chưa có khách nào chat bằng tài khoản này."
            row={(c) => (
              <li key={c.id}>
                <button type="button" title="Xem thông tin khách" onClick={() => props.onCustomer(c)}>
                  <span className="name">{c.name}</span>
                  <span className="meta">{[c.phone, ...c.tags].filter(Boolean).join(", ")}</span>
                </button>
                <IconButton icon="reply" label={`Mở chat với ${c.name}`} onClick={() => props.onOpenCustomer(c.id)} />
              </li>
            )}
          />
          <h2>
            Việc cần nhắc
            <IconButton icon="plus" label="Thêm việc cho tài khoản này" onClick={() => props.onReminder({ account: p.id })} />
          </h2>
          <List
            items={reminders}
            none="Chưa có việc nào."
            row={(r) => (
              <li key={r.id}>
                <button type="button" onClick={() => props.onReminder(r)}>
                  <span className="name">{r.text}</span>
                  <span className={r.told ? "meta due" : "meta"}>{clock(r.at)}</span>
                </button>
              </li>
            )}
          />
          <h2>Thông báo gần đây</h2>
          <List
            items={news}
            none="Chưa có thông báo nào từ lúc mở app."
            row={(n, i) => (
              <li key={i}>
                <p>
                  <span className="name">{[n.title, n.body].filter(Boolean).join(": ")}</span>
                  <span className="meta">{clock(n.at)}</span>
                </p>
              </li>
            )}
          />
        </section>
        <footer>
          {p.proxy && <button type="button" disabled={busy} onClick={checkIp}>Kiểm tra proxy</button>}
          <button
            type="button"
            disabled={busy}
            title="Giải phóng ổ đĩa. Vẫn giữ đăng nhập, trang sẽ tải lại."
            onClick={() => clear(false, "Đã xóa bộ nhớ đệm")}
          >
            Xóa bộ nhớ đệm
          </button>
          <DangerButton
            label="Xóa phiên đăng nhập"
            confirm="Đăng xuất và xóa mật khẩu đã lưu?"
            onConfirm={() => clear(true, "Đã xóa phiên đăng nhập")}
          />
          {busy ? <span className="hint">Đang xử lý…</span> : <Status message={message} />}
        </footer>
      </div>
    </main>
  );
}

function List<T>(props: { items: T[]; none: string; row: (item: T, index: number) => ReactNode }) {
  if (props.items.length === 0) return <p className="hint">{props.none}</p>;
  return <ul>{props.items.map(props.row)}</ul>;
}
