import type { CSSProperties } from "react";
import { clock, colorOf, type Entry, type Icons, type Run, type State } from "./api";
import { Avatar, IconButton } from "./Icon";

const MINUTE = 60_000;
/** The next 7:00, today or tomorrow. */
const morning = () => {
  const t = new Date();
  if (t.getHours() >= 7) t.setDate(t.getDate() + 1);
  return t.setHours(7, 0, 0, 0);
};

type Props = {
  state: State;
  icons: Icons;
  history: Entry[];
  run: Run;
  onOpen: (id: string) => void;
  onSchedule: () => void;
  onClose: () => void;
};

export function NoticesPage({ state, icons, history, run, onOpen, onSchedule, onClose }: Props) {
  const pause = (until: number) => run("set_quiet", { until });
  const entries = history.flatMap((entry) => {
    const profile = state.profiles.find((p) => p.id === entry.account);
    return profile ? [{ entry, profile }] : [];
  });
  return (
    <main className="sheet" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="frame notices">
        <header>
          <h1>Thông báo</h1>
          <IconButton icon="close" label="Đóng" onClick={onClose} />
        </header>
        <div className="line">
          {state.quietUntil > 0 ? (
            <>
              <span className="title">Đang tạm tắt tới {clock(state.quietUntil)}</span>
              <button type="button" onClick={() => pause(0)}>Bật lại</button>
            </>
          ) : (
            <>
              <span className="title">Tạm tắt</span>
              <button type="button" onClick={() => pause(Date.now() + 30 * MINUTE)}>30 phút</button>
              <button type="button" onClick={() => pause(Date.now() + 60 * MINUTE)}>1 giờ</button>
              <button type="button" onClick={() => pause(morning())}>Tới 7 giờ sáng</button>
            </>
          )}
          <button type="button" className="push" onClick={onSchedule}>Hẹn giờ hằng ngày</button>
        </div>
        {entries.length === 0 ? (
          <p className="hint">
            Chưa có thông báo nào từ lúc mở app. Tin đến khi bạn không xem tài khoản đó sẽ hiện ở đây.
          </p>
        ) : (
          <>
            <ul className="log">
              {entries.map(({ entry, profile }, i) => (
                <li key={`${entry.at}-${i}`} style={{ "--account": colorOf(profile) } as CSSProperties}>
                  <button type="button" onClick={() => onOpen(profile.id)}>
                    <Avatar name={profile.name} icon={icons[profile.id]} />
                    <span className="who">
                      <span className="name">{profile.name}</span>
                      <span className="meta">{[entry.title, entry.body].filter(Boolean).join(": ")}</span>
                    </span>
                    <time>{clock(entry.at)}</time>
                  </button>
                </li>
              ))}
            </ul>
            <div className="line">
              <button type="button" onClick={() => run("clear_history")}>Xóa lịch sử</button>
              <small>Chỉ giữ tới khi thoát app, không ghi ra ổ đĩa.</small>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
