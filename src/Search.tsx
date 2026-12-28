import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { type Book, clock, GRIDS, type Icons, plain, platformName, type Run, type State } from "./api";
import { Icon, type IconName } from "./Icon";

export type Go =
  | "add" | "settings" | "quiet" | "spaces" | "update" | "snippets" | "notices" | "customers" | "reminders" | "customer-here";
type Item = { key: string; icon: IconName; image?: string; label: string; detail: string; pick: () => void;
  /** Only listed when looked for. */
  quietly?: boolean;
};

type Props = {
  state: State;
  book: Book;
  icons: Icons;
  run: Run;
  /** Opened with Ctrl+Shift+K. */
  onlySnippets: boolean;
  onClose: () => void;
  onOpen: (id: string) => void;
  onInsert: (id: string) => void;
  onGo: (page: Go) => void;
  onCustomer: (id: string) => void;
  onReminder: (id: string) => void;
  onDetail: (id: string) => void;
};

const MOST = 60;

/** 0 is best; null does not match. Every word has to appear somewhere. */
function rank(item: Item, wanted: string) {
  const label = plain(item.label);
  const all = `${label} ${plain(item.detail)}`;
  if (!wanted.split(" ").every((w) => all.includes(w))) return null;
  return label.startsWith(wanted) ? 0 : label.includes(` ${wanted}`) ? 1 : label.includes(wanted) ? 2 : 3;
}

export function Search(props: Props) {
  const { state, book, icons, run, onlySnippets, onClose, onGo } = props;
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const list = useRef<HTMLUListElement>(null);

  const items = useMemo(() => {
    const snippets: Item[] = state.snippets.map((s) => ({
      key: `s${s.id}`, icon: "reply", label: s.title, detail: s.text, pick: () => props.onInsert(s.id),
    }));
    if (onlySnippets) return snippets;
    const accounts: Item[] = state.profiles.map((p) => ({
      key: `p${p.id}`, icon: "user", image: icons[p.id], label: p.name,
      detail: [platformName(p.url), p.group, p.note].filter(Boolean).join(", "),
      pick: () => props.onOpen(p.id),
    }));
    const details: Item[] = state.profiles.map((p) => ({
      key: `d${p.id}`, icon: "user", image: icons[p.id], label: `Chi tiết ${p.name}`, detail: "Thông tin và thao tác",
      pick: () => props.onDetail(p.id), quietly: true,
    }));
    const command = (icon: IconName, label: string, detail: string, action: () => void): Item => ({
      key: label, icon, label, detail,
      pick: () => {
        onClose();
        action();
      },
    });
    const page = (icon: IconName, label: string, detail: string, to: Go): Item => ({
      key: label, icon, label, detail, pick: () => onGo(to),
    });
    const customers: Item[] = book.customers.map((c) => ({
      key: `c${c.id}`, icon: "people", label: c.name, detail: [c.phone, ...c.tags, c.note].filter(Boolean).join(", "),
      pick: () => props.onCustomer(c.id), quietly: true,
    }));
    const reminders: Item[] = book.reminders.map((r) => ({
      key: `r${r.id}`, icon: "clock", label: r.text, detail: `Nhắc ${clock(r.at)}`,
      pick: () => props.onReminder(r.id), quietly: true,
    }));
    const paused = state.quietUntil > 0;
    return [
      ...accounts,
      ...customers,
      ...reminders,
      ...details,
      ...state.workspaces.map((w) =>
        command("layers", w.name, "Chuyển không gian làm việc", () => run("open_workspace", { id: w.id })),
      ),
      ...snippets,
      ...(state.active ? [page("people", "Lưu khách từ trang đang mở", "Sổ khách hàng", "customer-here")] : []),
      page("people", "Sổ khách hàng", "Tìm, thêm, sửa khách", "customers"),
      page("clock", "Nhắc việc", "Xem và thêm việc cần nhắc", "reminders"),
      page("layers", "Quản lý không gian làm việc", "Lưu bộ tài khoản đang mở", "spaces"),
      page("reply", "Quản lý câu mẫu", "Thêm, sửa, xóa", "snippets"),
      page("bell", "Lịch sử thông báo", "Tin mới của mọi tài khoản", "notices"),
      command(
        paused ? "bell" : "quiet",
        paused ? "Bật lại thông báo" : "Tạm tắt thông báo 1 giờ",
        "Không làm phiền",
        () => run("set_quiet", { until: paused ? 0 : Date.now() + 3600_000 }),
      ),
      page("quiet", "Hẹn giờ không làm phiền", "Tắt thông báo hằng ngày", "quiet"),
      ...GRIDS.map((g) => command(g.icon, g.label, "Chia màn hình", () => run("set_grid", { grid: g.count }))),
      page("plus", "Thêm tài khoản", "", "add"),
      page("settings", "Cài đặt", "Màu nền, chạy nền, bảo mật, sao lưu", "settings"),
      page("download", "Cập nhật ứng dụng", "Kiểm tra bản mới trên GitHub", "update"),
      ...(state.hasPassword ? [command("lock", "Khóa app", "Ctrl+Shift+L", () => run("lock_app"))] : []),
    ];
  }, [state, book, icons, onlySnippets]);

  const found = useMemo(() => {
    const wanted = plain(query).trim().replace(/\s+/g, " ");
    if (!wanted) return items.filter((item) => !item.quietly);
    return items
      .map((item) => ({ item, rank: rank(item, wanted) }))
      .filter((r) => r.rank !== null)
      .sort((a, b) => a.rank! - b.rank!)
      .slice(0, MOST)
      .map((r) => r.item);
  }, [items, query]);

  const at = Math.min(cursor, found.length - 1);
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const onKeyDown = (e: KeyboardEvent) => {
    // Enter and arrows belong to the input method while it is composing.
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (found.length) setCursor((at + (e.key === "ArrowDown" ? 1 : -1) + found.length) % found.length);
    } else if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      found[at]?.pick();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div className="search" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={onlySnippets ? "Chọn câu mẫu" : "Tìm nhanh"}
        onKeyDown={onKeyDown}
      >
        <div className="search-bar">
          <Icon name="search" />
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="search-list"
            aria-activedescendant={found.length ? `search-${at}` : undefined}
            aria-label="Tìm nhanh"
            placeholder={onlySnippets ? "Tìm câu mẫu để điền vào ô chat" : "Tìm tài khoản, khách hàng, câu mẫu, cài đặt"}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
          />
        </div>
        <ul id="search-list" role="listbox" ref={list}>
          {found.map((item, i) => (
            <li
              key={item.key}
              id={`search-${i}`}
              role="option"
              aria-selected={i === at}
              onPointerDown={(e) => e.preventDefault()}
              onPointerMove={() => setCursor(i)}
              onClick={item.pick}
            >
              {item.image ? <img src={item.image} alt="" /> : <Icon name={item.icon} />}
              <span className="name">{item.label}</span>
              <span className="meta">{item.detail}</span>
            </li>
          ))}
        </ul>
        {found.length === 0 && (
          <div className="nothing">
            <p>{onlySnippets && !query ? "Chưa có câu mẫu nào." : `Không tìm thấy “${query}”.`}</p>
            {onlySnippets && (
              <button type="button" onClick={() => onGo("snippets")}>Tạo câu mẫu</button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
