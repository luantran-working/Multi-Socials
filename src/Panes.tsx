import { type CSSProperties, type PointerEvent, useEffect, useRef, useState } from "react";
import { call, colorOf, type Icons, type Run, type State } from "./api";
import { IconButton } from "./Icon";
import type { OpenMenu } from "./Sidebar";
import { BANNER, cells, GAP, RAIL, SIDEBAR } from "./layout";

function useWindowSize() {
  const read = () => ({ width: window.innerWidth, height: window.innerHeight });
  const [size, setSize] = useState(read);
  useEffect(() => {
    const update = () => setSize(read());
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return size;
}

/** Frames, headers and dividers. The pages are native views on top. */
export function Panes(props: {
  state: State;
  icons: Icons;
  run: Run;
  banner: boolean;
  onCustomer: (id: string) => void;
  onMenu: OpenMenu;
}) {
  const { state, icons, run } = props;
  const { width, height } = useWindowSize();
  const sidebar = state.collapsed ? RAIL : SIDEBAR;
  const w = width - sidebar;
  const h = height - (props.banner ? BANNER : 0);
  const count = state.panes.length;
  const rects = cells(count, w, h, state.ratioX, state.ratioY);

  // At most one update per frame reaches the native side.
  const pending = useRef<{ x: number; y: number } | null>(null);
  const send = (x: number, y: number) => {
    const scheduled = pending.current !== null;
    pending.current = { x, y };
    if (scheduled) return;
    requestAnimationFrame(() => {
      const next = pending.current;
      pending.current = null;
      if (next) call("set_ratio", { ...next, done: false }).catch(() => {});
    });
  };

  const divider = (axis: "x" | "y") => ({
    onPointerDown: (e: PointerEvent) => e.currentTarget.setPointerCapture(e.pointerId),
    onPointerMove: (e: PointerEvent) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      if (axis === "x") send((e.clientX - sidebar - GAP / 2) / (w - GAP), state.ratioY);
      else send(state.ratioX, (e.clientY - GAP / 2) / (h - GAP));
    },
    onPointerUp: () => run("set_ratio", { x: state.ratioX, y: state.ratioY, done: true }),
    onDoubleClick: () =>
      run("set_ratio", {
        x: axis === "x" ? 0.5 : state.ratioX,
        y: axis === "y" ? 0.5 : state.ratioY,
        done: true,
      }),
  });

  return (
    <main className="panes">
      {state.panes.map((id, i) => {
        const p = state.profiles.find((q) => q.id === id);
        const r = rects[i];
        if (!p || !r) return null;
        const go = (to: string) => run("navigate", { id, to });
        return (
          <section
            key={id}
            className={state.active === id ? "pane active" : "pane"}
            aria-label={p.name}
            style={
              { left: r.x, top: r.y, width: r.w, height: r.h, "--account": colorOf(p) } as CSSProperties
            }
          >
            <header
              onClick={() => run("open_profile", { id })}
              onContextMenu={(e) => props.onMenu("account_menu", { id }, e)}
            >
              <IconButton icon="back" label="Quay lại" onClick={() => go("back")} />
              <IconButton icon="forward" label="Tới" className="extra" onClick={() => go("forward")} />
              <IconButton icon="reload" label="Tải lại" onClick={() => go("reload")} />
              {icons[id] && <img src={icons[id]} alt="" />}
              <h2>{p.name}</h2>
              <IconButton
                icon="people"
                label="Sổ khách hàng: lưu hoặc xem khách đang chat"
                className="extra"
                onClick={() => props.onCustomer(id)}
              />
              <IconButton icon="home" label="Về trang đầu" className="extra" onClick={() => go("home")} />
              <IconButton
                icon={p.muted ? "muted" : "sound"}
                label={p.muted ? "Bật lại âm thanh và thông báo" : "Tắt âm thanh và thông báo"}
                pressed={p.muted}
                className="extra"
                onClick={() => run("set_muted", { id, muted: !p.muted })}
              />
              <IconButton
                icon="more"
                label={`Thao tác với ${p.name}`}
                className="extra"
                onClick={(e) => props.onMenu("account_menu", { id }, e)}
              />
              <IconButton icon="close" label="Đóng tài khoản" onClick={() => run("close_profile", { id })} />
            </header>
            <p className="loading">Đang mở…</p>
          </section>
        );
      })}
      {count > 1 && count <= 4 && (
        <div
          className="divider x"
          title="Kéo để đổi cỡ, bấm đúp để chia đều"
          style={{ left: rects[0].w, width: GAP, height: count > 2 ? rects[0].h : h }}
          {...divider("x")}
        />
      )}
      {count === 4 && (
        <div
          className="divider x"
          style={{ left: rects[0].w, width: GAP, top: rects[2].y, height: rects[2].h }}
          {...divider("x")}
        />
      )}
      {(count === 3 || count === 4) && (
        <div
          className="divider y"
          title="Kéo để đổi cỡ, bấm đúp để chia đều"
          style={{ top: rects[0].h, height: GAP, width: w }}
          {...divider("y")}
        />
      )}
    </main>
  );
}
