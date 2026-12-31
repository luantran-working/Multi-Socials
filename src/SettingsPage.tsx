import { type CSSProperties, type FormEvent, useEffect, useState } from "react";
import { call, colorOf, type Run, type Settings, type State } from "./api";
import { Button, Chip, DangerButton, Input, type Message, PasswordField, Row, Segmented, Select, Sheet, Status, SwitchRow } from "./ui";
import { UpdateTab } from "./updater";

const TABS = [
  { id: "look", label: "Hiển thị", icon: "look" },
  { id: "notices", label: "Thông báo", icon: "bell" },
  { id: "spaces", label: "Không gian", icon: "layers" },
  { id: "background", label: "Chạy nền", icon: "power" },
  { id: "lock", label: "Bảo mật", icon: "lock" },
  { id: "backup", label: "Sao lưu", icon: "archive" },
  { id: "update", label: "Cập nhật", icon: "download" },
] as const;
export type SettingsTab = (typeof TABS)[number]["id"];

const duration = (m: number) => (m >= 60 && m % 60 === 0 ? `${m / 60} giờ` : `${m} phút`);
/** Keeps a value set elsewhere selectable. */
const choices = (preset: number[], current: number) =>
  [...new Set([...preset, current])].sort((a, b) => a - b);

/** Every half hour of the day. */
const times = (current: number) =>
  choices(Array.from({ length: 48 }, (_, i) => i * 30), current).map((m) => ({
    value: m,
    label: `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`,
  }));

type Props = { state: State; run: Run; first?: SettingsTab; onClose: () => void };

export function SettingsPage({ state, run, first, onClose }: Props) {
  const { settings } = state;
  const [tab, setTab] = useState<SettingsTab>(first ?? "look");
  const [autostart, setAutostart] = useState(false);
  useEffect(() => {
    call<boolean>("get_autostart").then(setAutostart, () => {});
  }, []);
  const change = (part: Partial<Settings>) => run("save_settings", { settings: { ...settings, ...part } });

  return (
    <Sheet title="Cài đặt" variant="dialog" tabs={[...TABS]} tab={tab} onTab={setTab} onClose={onClose}>
      {tab === "look" && (
        <>
          <Row title="Màu nền">
            <Segmented
              label="Màu nền"
              value={settings.theme}
              options={[
                { value: "system", label: "Theo Windows" },
                { value: "light", label: "Sáng" },
                { value: "dark", label: "Tối" },
              ]}
              onChange={(theme) => change({ theme })}
            />
          </Row>
          <SwitchRow
            title="Thu nhỏ trang cho vừa khung"
            hint="Giúp trang không bị cắt ngang khi chia nhiều ô. Chỉnh riêng từng trang bằng Ctrl và con lăn chuột."
            checked={settings.fitPages}
            onChange={(fitPages) => change({ fitPages })}
          />
          <SwitchRow
            title="Thu gọn thanh bên"
            hint="Chỉ hiện biểu tượng tài khoản. Phím tắt Ctrl+Shift+B."
            checked={state.collapsed}
            onChange={(collapsed) => run("set_collapsed", { collapsed })}
          />
          <SwitchRow
            title="Mở link ra trình duyệt đang mở"
            hint="Link bấm từ trang mạng xã hội mở thành tab trong trình duyệt bạn đang mở sẵn. Tắt để luôn mở cửa sổ riêng; khi không có trình duyệt nào đang mở thì link vẫn mở cửa sổ riêng."
            checked={settings.openLinksInBrowser}
            onChange={(openLinksInBrowser) => change({ openLinksInBrowser })}
          />
        </>
      )}
      {tab === "notices" && (
        <>
          <SwitchRow
            title="Báo tin mới bằng thông báo Windows"
            hint="Bấm vào thông báo để mở đúng tài khoản."
            checked={settings.notifications}
            onChange={(notifications) => change({ notifications })}
          />
          <Row title="Thử thông báo" hint="Nếu không thấy gì, mở Cài đặt Windows, Hệ thống, Thông báo và bật Multi-Socials.">
            <Button icon="bell" onClick={() => run("test_notification", {})}>Gửi thử</Button>
          </Row>
          <SwitchRow
            title="Không làm phiền hằng ngày"
            hint="Tắt thông báo và tiếng của tài khoản bạn không đang xem. Số chưa đọc vẫn hiện."
            checked={settings.quietDaily}
            onChange={(quietDaily) => change({ quietDaily })}
          />
          {settings.quietDaily && (
            <>
              <Row title="Từ mấy giờ đến mấy giờ">
                <div className="times">
                  <Select
                    label="Từ"
                    value={settings.quietFrom}
                    options={times(settings.quietFrom)}
                    onChange={(quietFrom) => change({ quietFrom })}
                  />
                  <Select
                    label="Đến"
                    value={settings.quietTo}
                    options={times(settings.quietTo)}
                    onChange={(quietTo) => change({ quietTo })}
                  />
                </div>
              </Row>
              <Row title="Áp dụng cho">
                <Select
                  label="Áp dụng cho"
                  value={settings.quietGroup}
                  options={[
                    { value: "", label: "Mọi tài khoản" },
                    ...[...new Set([...state.profiles.map((p) => p.group), settings.quietGroup])]
                      .filter(Boolean)
                      .map((g) => ({ value: g, label: `Nhóm ${g}` })),
                  ]}
                  onChange={(quietGroup) => change({ quietGroup })}
                />
              </Row>
            </>
          )}
        </>
      )}
      {tab === "spaces" && <SpacesTab state={state} />}
      {tab === "background" && (
        <>
          <SwitchRow
            title="Chạy nền khi đóng cửa sổ"
            hint="Vẫn nhận thông báo. Thoát hẳn bằng biểu tượng ở khay hệ thống."
            checked={settings.closeToTray}
            onChange={(closeToTray) => change({ closeToTray })}
          />
          <SwitchRow
            title="Khởi động cùng Windows"
            hint="Mở ẩn ở khay hệ thống."
            checked={autostart}
            onChange={async (enabled) => {
              await run("set_autostart", { enabled });
              setAutostart(await call<boolean>("get_autostart"));
            }}
          />
          <Row title="Cho tài khoản ngủ sau" hint="Chỉ áp dụng cho tài khoản có bật “Cho ngủ”.">
            <Select
              label="Cho tài khoản ngủ sau"
              value={settings.sleepMinutes}
              options={choices([10, 30, 60, 120], settings.sleepMinutes).map((m) => ({ value: m, label: duration(m) }))}
              onChange={(sleepMinutes) => change({ sleepMinutes })}
            />
          </Row>
        </>
      )}
      {tab === "lock" && <LockTab state={state} change={change} />}
      {tab === "backup" && <BackupTab />}
      {tab === "update" && <UpdateTab />}
    </Sheet>
  );
}

function LockTab({ state, change }: { state: State; change: (s: Partial<Settings>) => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [message, setMessage] = useState<Message>(null);

  const save = async (password: string, done: string) => {
    setMessage(null);
    try {
      await call("set_password", { current, new: password });
      setCurrent("");
      setNext("");
      setAgain("");
      setMessage({ ok: true, text: done });
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!next) return setMessage({ ok: false, text: "Hãy nhập mật khẩu mới" });
    if (next !== again) return setMessage({ ok: false, text: "Hai lần nhập mật khẩu không giống nhau" });
    save(next, state.hasPassword ? "Đã đổi mật khẩu" : "Đã bật khóa app");
  };

  return (
    <form onSubmit={submit}>
      <SwitchRow
        title="Nhớ mật khẩu các trang"
        hint="Trình duyệt hỏi lưu khi bạn đăng nhập, rồi tự điền lần sau."
        checked={state.settings.savePasswords}
        onChange={(savePasswords) => change({ savePasswords })}
      />
      {state.hasPassword && (
        <Row title="Tự khóa khi không dùng máy">
          <Select
            label="Tự khóa khi không dùng máy"
            value={state.settings.lockMinutes}
            options={choices([0, 5, 15, 30, 60], state.settings.lockMinutes).map((m) => ({
              value: m,
              label: m ? `Sau ${duration(m)}` : "Không tự khóa",
            }))}
            onChange={(lockMinutes) => change({ lockMinutes })}
          />
        </Row>
      )}
      <p className="hint">
        Che các tài khoản khi rời máy. Mật khẩu không lấy lại được nếu quên, và không mã hóa dữ liệu
        đăng nhập trên ổ đĩa.
      </p>
      <div className="fields">
        {state.hasPassword && (
          <PasswordField
            label="Mật khẩu hiện tại"
            value={current}
            placeholder="Nhập mật khẩu hiện tại"
            onChange={setCurrent}
          />
        )}
        {state.hasPassword && <span />}
        <PasswordField
          label="Mật khẩu mới"
          value={next}
          placeholder="Nhập mật khẩu mới"
          onChange={setNext}
        />
        <PasswordField
          label="Nhập lại mật khẩu mới"
          value={again}
          placeholder="Nhập lại mật khẩu mới"
          onChange={setAgain}
        />
      </div>
      <div className="line">
        <button type="submit" className="primary">{state.hasPassword ? "Đổi mật khẩu" : "Bật khóa app"}</button>
        {state.hasPassword && (
          <button type="button" onClick={() => save("", "Đã tắt khóa app")}>Tắt khóa app</button>
        )}
        <Status message={message} />
      </div>
    </form>
  );
}

const KINDS = {
  accounts: "tài khoản",
  snippets: "câu mẫu",
  workspaces: "không gian",
  customers: "khách hàng",
  reminders: "việc cần nhắc",
};

function SpacesTab({ state }: { state: State }) {
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string[]>(() =>
    state.open.filter((id) => state.profiles.some((p) => p.id === id)),
  );
  const [message, setMessage] = useState<Message>(null);
  const attempt = async (command: string, args: Record<string, unknown>, done: string, reset = false) => {
    setMessage(null);
    try {
      await call(command, args);
      if (reset) {
        setName("");
        setSelected(state.open.filter((id) => state.profiles.some((p) => p.id === id)));
      }
      setMessage({ ok: true, text: done });
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    }
  };
  const validIds = new Set(state.profiles.map((p) => p.id));
  const picked = selected.filter((id) => validIds.has(id));
  const isPicked = (id: string) => picked.includes(id);
  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const matching = state.workspaces.find((w) => w.name === name.trim());
  const save = (targetName: string, accounts: string[]) =>
    attempt("save_workspace", { name: targetName, accounts }, `Đã lưu ${targetName.trim()}`, true);
  const nameOf = (id: string) => state.profiles.find((p) => p.id === id)?.name;
  const openIds = state.open.filter((id) => validIds.has(id));

  return (
    <>
      <p className="hint">
        Mỗi không gian nhớ bộ tài khoản và cách chia ô. Chuyển bằng nút ở đầu thanh bên hoặc Ctrl+K. Khi
        chuyển, tài khoản ngoài không gian đó sẽ đóng lại, vẫn giữ đăng nhập nhưng không báo tin mới.
      </p>
      <form
        className="spaces-form"
        onSubmit={(e) => {
          e.preventDefault();
          save(name, picked);
        }}
      >
        <div className="line">
          <Input
            label="Tên không gian"
            value={name}
            maxLength={30}
            placeholder="Tên, ví dụ: Bán hàng"
            onChange={setName}
          />
          <button type="submit" className="primary">
            {matching ? "Cập nhật" : "Lưu"} {picked.length} tài khoản
          </button>
        </div>
        {state.profiles.length === 0 ? (
          <small>Chưa có tài khoản nào. Hãy thêm tài khoản trước.</small>
        ) : (
          <div className="space-picker">
            <div className="space-picker-head">
              <span className="title">
                Chọn tài khoản ({picked.length}/{state.profiles.length})
              </span>
              <div className="chips">
                {openIds.length > 0 && (
                  <Chip onClick={() => setSelected(openIds)}>Đang mở ({openIds.length})</Chip>
                )}
                <Chip onClick={() => setSelected(state.profiles.map((p) => p.id))}>Tất cả</Chip>
                {picked.length > 0 && <Chip onClick={() => setSelected([])}>Bỏ chọn</Chip>}
              </div>
            </div>
            <div className="space-accounts" role="group" aria-label="Tài khoản trong không gian">
              {state.profiles.map((p) => {
                const active = isPicked(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={active ? "space-account active" : "space-account"}
                    style={{ "--account": colorOf(p) } as CSSProperties}
                    aria-pressed={active}
                    onClick={() => toggle(p.id)}
                  >
                    <i className="dot" aria-hidden="true" />
                    <span>{p.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </form>
      <ul className="log">
        {state.workspaces.map((w) => (
          <li key={w.id} className="line">
            <span className="who">
              <span className="name">{w.name}</span>
              <span className="meta">{w.open.map(nameOf).filter(Boolean).join(", ")}</span>
            </span>
            <button
              type="button"
              title="Chỉnh sửa tên và tài khoản trong không gian này"
              onClick={() => {
                setMessage(null);
                setName(w.name);
                setSelected(w.open.filter((id) => validIds.has(id)));
              }}
            >
              Sửa
            </button>
            <DangerButton label="Xóa" onConfirm={() => attempt("delete_workspace", { id: w.id }, `Đã xóa ${w.name}`)} />
          </li>
        ))}
      </ul>
      <Status message={message} />
    </>
  );
}

function BackupTab() {
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<Message>(null);
  const attempt = async (work: () => Promise<string>) => {
    setMessage(null);
    try {
      const text = await work();
      if (text) {
        setPassword("");
        setMessage({ ok: true, text });
      }
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    }
  };
  const save = async () => ((await call<boolean>("export_backup", { password })) ? "Đã lưu bản sao lưu" : "");
  const restore = async () => {
    const added = await call<Record<keyof typeof KINDS, number> | null>("import_backup", { password });
    if (!added) return "";
    const parts = Object.entries(KINDS)
      .map(([kind, name]) => [added[kind as keyof typeof KINDS], name] as const)
      .filter(([count]) => count > 0)
      .map(([count, name]) => `${count} ${name}`);
    return parts.length ? `Đã thêm ${parts.join(", ")}` : "Mọi thứ trong bản sao lưu đã có sẵn";
  };

  return (
    <>
      <p className="hint">
        Gồm tài khoản, proxy, câu mẫu, không gian làm việc, sổ khách hàng và nhắc việc. Không gồm phiên đăng nhập,
        nên sang máy mới cần đăng nhập lại.
      </p>
      <div className="fields">
        <PasswordField
          label="Mật khẩu của bản sao lưu"
          value={password}
          placeholder="Nhập mật khẩu bảo vệ file sao lưu"
          onChange={setPassword}
        />
      </div>
      <div className="line">
        <button type="button" className="primary" onClick={() => attempt(save)}>Lưu bản sao lưu</button>
        <button type="button" onClick={() => attempt(restore)}>Khôi phục từ file</button>
      </div>
      <Status message={message} />
    </>
  );
}
