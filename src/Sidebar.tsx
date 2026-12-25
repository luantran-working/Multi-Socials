import { type CSSProperties, type DragEvent, type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { call, colorOf, GRIDS, type Icons, plain, platformName, type Profile, type Run, type State, type Workspace } from "./api";
import { Avatar, Icon, IconButton } from "./Icon";

/** Whether this workspace is what is open now. */
export const isIn = (state: State, w: Workspace) =>
  w.grid === state.grid && w.open.length === state.open.length && w.open.every((id) => state.open.includes(id));

/** Shows a native menu at the mouse, or below the button that was used. */
export type OpenMenu = (command: string, args: Record<string, unknown>, e: MouseEvent<HTMLElement>) => void;

/** Same order as `group_profiles` in profile.rs. */
function sections(profiles: Profile[]) {
  const pinned = profiles.filter((p) => p.pinned);
  const groups = Map.groupBy(profiles.filter((p) => !p.pinned), (p) => p.group);
  return [
    ...(pinned.length ? [{ key: "pinned", title: "Đã ghim", group: "", pinned: true, profiles: pinned }] : []),
    ...[...groups].map(([group, profiles]) => ({
      key: `group-${group}`,
      title: group || (pinned.length ? "Chưa phân nhóm" : ""),
      group,
      pinned: false,
      profiles,
    })),
  ];
}

type Props = {
  state: State;
  icons: Icons;
  run: Run;
  onAdd: () => void;
  onMenu: OpenMenu;
  onOpen: (id: string) => void;
  onGo: (page: "settings" | "snippets" | "notices" | "customers" | "reminders") => void;
  /** The page shown instead of the accounts. */
  page: string;
  hasNews: boolean;
  /** A newer release was found when the app started. */
  hasUpdate: boolean;
  /** Reminders whose time has come. */
  due: number;
};

export function Sidebar({ state, icons, run, onAdd, onMenu, onOpen, onGo, page, hasNews, hasUpdate, due }: Props) {
  const { collapsed } = state;
  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  // A filter nobody can see would make accounts seem to vanish.
  const filter = collapsed ? "" : query;

  useEffect(() => {
    const focusSearch = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        search.current?.select();
      }
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  const groups = useMemo(() => {
    const wanted = plain(filter);
    const found = state.profiles.filter((p) =>
      plain(`${p.name} ${p.group} ${p.note} ${platformName(p.url)}`).includes(wanted),
    );
    return sections(found);
  }, [state.profiles, filter]);

  const move = (id: string, before: string | null, to: { group: string; pinned: boolean }) =>
    run("move_profile", { id, before, group: to.group, pinned: to.pinned });

  /** Alt+arrow moves an account without a mouse. */
  const nudge = (p: Profile, step: 1 | -1) => {
    const peers = sections(state.profiles).find((s) => s.profiles.includes(p))!.profiles;
    const at = peers.findIndex((q) => q.id === p.id);
    if (step < 0 && at > 0) move(p.id, peers[at - 1].id, p);
    if (step > 0 && at < peers.length - 1) move(p.id, peers[at + 2]?.id ?? null, p);
  };

  const dropZone = (key: string, before: string | null, to: { group: string; pinned: boolean }) => ({
    onDragOver: (e: DragEvent) => {
      if (!dragging) return;
      e.preventDefault();
      setTarget(key);
    },
    onDragLeave: () => setTarget((t) => (t === key ? null : t)),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      if (dragging) move(dragging, before, to);
      setDragging(null);
      setTarget(null);
    },
  });

  const toggle = (
    <IconButton
      icon="sidebar"
      label={`${collapsed ? "Mở rộng" : "Thu gọn"} thanh bên (Ctrl+Shift+B)`}
      onClick={() => run("set_collapsed", { collapsed: !collapsed })}
    />
  );
  const lock = state.hasPassword && (
    <IconButton icon="lock" label="Khóa app (Ctrl+Shift+L)" onClick={() => run("lock_app")} />
  );
  const pages = (
    <>
      <IconButton
        icon={state.quietUntil > 0 || state.quiet.length > 0 ? "quiet" : "bell"}
        label={hasNews ? "Thông báo, có tin mới" : "Thông báo"}
        className={hasNews ? "news" : undefined}
        pressed={page === "notices"}
        onClick={() => onGo("notices")}
      />
      <IconButton
        icon="reply"
        label="Câu mẫu (điền vào ô chat: Ctrl+Shift+K)"
        pressed={page === "snippets"}
        onClick={() => onGo("snippets")}
      />
      <IconButton
        icon="people"
        label="Sổ khách hàng"
        pressed={page === "customers"}
        onClick={() => onGo("customers")}
      />
      <IconButton
        icon="clock"
        label={due ? `Nhắc việc, ${due} việc đến giờ` : "Nhắc việc"}
        className={due ? "news" : undefined}
        pressed={page === "reminders"}
        onClick={() => onGo("reminders")}
      />
      {lock}
      <IconButton
        icon="settings"
        label={hasUpdate ? "Cài đặt, có bản cập nhật mới" : "Cài đặt"}
        className={hasUpdate ? "news" : undefined}
        pressed={page === "settings"}
        onClick={() => onGo("settings")}
      />
    </>
  );
  const grid = GRIDS.findIndex((g) => g.count === state.grid);
  const nextGrid = GRIDS[(grid + 1) % GRIDS.length];

  return (
    <aside className={collapsed ? "rail" : ""}>
      <div className="top">
        {toggle}
        {!collapsed && (
          <input
            ref={search}
            type="search"
            placeholder="Tìm tài khoản"
            aria-label="Tìm tài khoản"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
      </div>
      {!collapsed && (
        <div className="views">
          <div className="grids" role="group" aria-label="Chia màn hình">
            {GRIDS.map((g) => (
              <IconButton
                key={g.count}
                icon={g.icon}
                label={g.label}
                pressed={state.grid === g.count}
                onClick={() => run("set_grid", { grid: g.count })}
              />
            ))}
          </div>
          <Pager state={state} run={run} />
        </div>
      )}

      {!collapsed && state.workspaces.length > 0 && (
        <div className="chips spaces" role="group" aria-label="Không gian làm việc">
          {state.workspaces.map((w) => (
            <button
              key={w.id}
              type="button"
              title={`Chuyển sang ${w.name}: chỉ mở ${w.open.length} tài khoản của không gian này`}
              aria-pressed={isIn(state, w)}
              onClick={() => run("open_workspace", { id: w.id })}
            >
              {w.name}
            </button>
          ))}
        </div>
      )}

      <nav aria-label="Tài khoản">
        {groups.map((section) => (
          <section key={section.key}>
            {section.title && (
              <h2
                title={`${section.title}. Bấm chuột phải để thao tác với cả nhóm`}
                className={target === section.key ? "drop" : ""}
                onContextMenu={(e) => onMenu("group_menu", { group: section.group, pinned: section.pinned }, e)}
                {...dropZone(section.key, null, section)}
              >
                {!collapsed && section.pinned && <Icon name="pin" />}
                {!collapsed && section.title}
              </h2>
            )}
            <ul>
              {section.profiles.map((p) => (
                <AccountRow
                  key={p.id}
                  profile={p}
                  state={state}
                  icon={icons[p.id]}
                  shortcut={state.profiles.indexOf(p) + 1}
                  dropHere={target === p.id && dragging !== p.id}
                  onOpen={() => onOpen(p.id)}
                  onMenu={(e) => onMenu("account_menu", { id: p.id }, e)}
                  onClose={() => run("close_profile", { id: p.id })}
                  onNudge={(step) => nudge(p, step)}
                  drag={{
                    draggable: !filter,
                    onDragStart: (e) => {
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", p.name);
                      setDragging(p.id);
                    },
                    onDragEnd: () => {
                      setDragging(null);
                      setTarget(null);
                    },
                    ...dropZone(p.id, p.id, section),
                  }}
                />
              ))}
            </ul>
          </section>
        ))}
        {filter && groups.length === 0 && (
          <p className="none">Không có tài khoản nào khớp “{filter}”.</p>
        )}
      </nav>

      {collapsed ? (
        <div className="bottom">
          <Pager state={state} run={run} />
          <IconButton
            icon={GRIDS[grid].icon}
            label={`${GRIDS[grid].label}. Bấm để đổi sang ${nextGrid.count} ô`}
            onClick={() => run("set_grid", { grid: nextGrid.count })}
          />
          <IconButton icon="plus" label="Thêm tài khoản" onClick={onAdd} />
          {pages}
        </div>
      ) : (
        <div className="bottom">
          <div className="line">
            <button type="button" className="add" onClick={onAdd}>
              <Icon name="plus" />
              Thêm tài khoản
            </button>
            <Memory />
          </div>
          <div className="tools">{pages}</div>
        </div>
      )}
    </aside>
  );
}

/** Only there when more accounts are open than fit on screen. */
function Pager({ state, run }: { state: State; run: Run }) {
  const open = state.profiles.filter((p) => state.open.includes(p.id));
  const pages = Math.ceil(open.length / state.grid);
  if (pages < 2) return null;
  const page = Math.floor(Math.max(open.findIndex((p) => p.id === state.active), 0) / state.grid) + 1;
  return (
    <div className="pager" role="group" aria-label="Lật trang tài khoản">
      <IconButton icon="back" label="Nhóm trước (Ctrl+Page Up)" onClick={() => run("turn_page", { step: -1 })} />
      <span aria-label={`Trang ${page} trên ${pages}`}>{page}/{pages}</span>
      <IconButton icon="forward" label="Nhóm sau (Ctrl+Page Down)" onClick={() => run("turn_page", { step: 1 })} />
    </div>
  );
}

function AccountRow(props: {
  profile: Profile;
  state: State;
  icon?: string;
  shortcut: number;
  dropHere: boolean;
  onOpen: () => void;
  onMenu: (e: MouseEvent<HTMLElement>) => void;
  onClose: () => void;
  onNudge: (step: 1 | -1) => void;
  drag: React.HTMLAttributes<HTMLLIElement>;
}) {
  const { profile: p, state, icon } = props;
  const { collapsed } = state;
  const open = state.open.includes(p.id);
  const asleep = state.asleep.includes(p.id);
  const unread = state.unread[p.id] ?? 0;
  const status = asleep ? "đang ngủ" : open ? "" : "chưa mở";
  const classes = [
    "row",
    open && !asleep && "live",
    state.panes.includes(p.id) && "shown",
    state.active === p.id && "active",
    props.dropHere && "drop",
  ];
  const hint = [
    collapsed && p.name,
    collapsed && [platformName(p.url), status].filter(Boolean).join(", "),
    p.note,
    props.shortcut <= 9 && `Ctrl+${props.shortcut}`,
  ];
  return (
    <li
      className={classes.filter(Boolean).join(" ")}
      style={{ "--account": colorOf(p) } as CSSProperties}
      onContextMenu={props.onMenu}
      {...props.drag}
    >
      <button
        type="button"
        className="open"
        title={hint.filter(Boolean).join("\n")}
        aria-label={collapsed ? p.name : undefined}
        aria-current={state.active === p.id}
        onClick={props.onOpen}
        onKeyDown={(e) => {
          if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
          e.preventDefault();
          props.onNudge(e.key === "ArrowUp" ? -1 : 1);
        }}
      >
        <Avatar name={p.name} icon={icon} />
        {!collapsed && (
          <span className="who">
            <span className="name">{p.name}</span>
            <span className="meta">{[platformName(p.url), status].filter(Boolean).join(", ")}</span>
          </span>
        )}
        {unread > 0 && (
          <span className={p.muted ? "unread quiet" : "unread"} aria-label={`${unread} chưa đọc`}>
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {!collapsed && (
        <span className="actions">
          <IconButton icon="more" label={`Thao tác với ${p.name}`} onClick={props.onMenu} />
          {open && <IconButton icon="close" label={`Đóng ${p.name}`} onClick={props.onClose} />}
        </span>
      )}
    </li>
  );
}

function Memory() {
  const [bytes, setBytes] = useState<number | null>(null);
  useEffect(() => {
    let stopped = false;
    const poll = () =>
      call<{ bytes: number }>("memory_usage").then((m) => !stopped && setBytes(m.bytes), () => {});
    poll();
    const timer = setInterval(poll, 5000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);
  if (bytes === null) return <span className="memory" />;
  const gb = bytes / 2 ** 30;
  const size = gb >= 1 ? `${gb.toFixed(1).replace(".", ",")} GB` : `${Math.round(gb * 1024)} MB`;
  return (
    <span className="memory" title="RAM của app và mọi tài khoản đang chạy">
      RAM {size}
    </span>
  );
}
