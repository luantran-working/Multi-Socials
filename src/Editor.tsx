import { type CSSProperties, useState } from "react";
import { call, COLORS, PLATFORMS, type Profile, type ProxyInput, type State } from "./api";
import {
  Combobox, Field, type Message, PasswordField, Segmented, Select, Sheet, Status, SwitchRow, TextField,
} from "./ui";

const OTHER = "other";
const TABS = [
  { id: "info", label: "Thông tin", icon: "user" },
  { id: "run", label: "Khi chạy", icon: "bell" },
  { id: "proxy", label: "Proxy", icon: "shield" },
] as const;
type Tab = (typeof TABS)[number]["id"];

type Props = {
  state: State;
  /** null adds a new account. */
  profile: Profile | null;
  /** Opens with the question whether to delete it. */
  deleting?: boolean;
  onSaved: (id: string, isNew: boolean) => void;
  onDeleted: () => void;
  onCancel: () => void;
};

export function Editor({ state, profile, deleting = false, onSaved, onDeleted, onCancel }: Props) {
  const [tab, setTab] = useState<Tab>("info");
  const [form, setForm] = useState(() => {
    // New accounts get the first colour nobody uses yet.
    const free = COLORS.findIndex((_, i) => !state.profiles.some((p) => p.color === i));
    return {
      name: profile?.name ?? "",
      url: profile?.url ?? PLATFORMS[0].url,
      color: profile?.color ?? (free >= 0 ? free : state.profiles.length % COLORS.length),
      group: profile?.group ?? "",
      note: profile?.note ?? "",
      muted: profile?.muted ?? false,
      sleep: profile?.sleep ?? false,
      scheme: profile?.proxy?.scheme ?? ("none" as "none" | "http" | "socks5"),
      host: profile?.proxy?.host ?? "",
      port: profile?.proxy ? String(profile.proxy.port) : "",
      user: profile?.proxy?.user ?? "",
      password: null as string | null,
    };
  });
  const [platform, setPlatform] = useState(
    PLATFORMS.some((p) => p.url === form.url) ? form.url : OTHER,
  );
  const [error, setError] = useState<Message>(null);
  const [check, setCheck] = useState<Message>(null);
  const [busy, setBusy] = useState<"" | "save" | "check" | "delete">("");
  const [confirming, setConfirming] = useState(deleting);

  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }));
  const setProxy = (change: Partial<typeof form>) => {
    setCheck(null);
    set(change);
  };

  /** Sellers hand out proxies as host:port:user:password. */
  const setHost = (text: string) => {
    const [host, port, user, ...rest] = text.trim().replace(/^\w+:\/\//, "").split(":");
    if (port === undefined) return setProxy({ host: text });
    setProxy({
      host,
      port,
      ...(user !== undefined && { user }),
      ...(rest.length > 0 && { password: rest.join(":") }),
    });
  };

  const proxyInput = (): ProxyInput | null => {
    if (form.scheme === "none") return null;
    const port = Number(form.port);
    const problem = !form.host.trim()
      ? "Hãy nhập địa chỉ proxy"
      : !Number.isInteger(port) || port < 1 || port > 65535
        ? "Cổng proxy phải từ 1 đến 65535"
        : "";
    if (problem) {
      setTab("proxy");
      throw problem;
    }
    return { scheme: form.scheme, host: form.host, port, user: form.user, password: form.password };
  };

  const submit = async () => {
    setError(null);
    if (!form.name.trim()) {
      setTab("info");
      return setError({ ok: false, text: "Hãy nhập tên tài khoản" });
    }
    setBusy("save");
    try {
      const { name, url, color, group, note, muted, sleep } = form;
      const input = { id: profile?.id ?? "", name, url, color, group, note, muted, sleep, proxy: proxyInput() };
      onSaved(await call<string>("save_profile", { input }), !profile);
    } catch (e) {
      setError({ ok: false, text: String(e) });
      setBusy("");
    }
  };

  const testProxy = async () => {
    setCheck(null);
    setBusy("check");
    try {
      const ip = await call<string>("check_proxy", { id: profile?.id ?? "", proxy: proxyInput() });
      setCheck({ ok: true, text: `Proxy chạy tốt. Các trang sẽ thấy địa chỉ IP ${ip}` });
    } catch (e) {
      setCheck({ ok: false, text: String(e) });
    }
    setBusy("");
  };

  const remove = async () => {
    setBusy("delete");
    try {
      await call("delete_profile", { id: profile?.id });
      onDeleted();
    } catch (e) {
      setError({ ok: false, text: String(e) });
      setBusy("");
      setConfirming(false);
    }
  };

  const groups = [...new Set(state.profiles.map((p) => p.group).filter(Boolean))];

  const footer = confirming ? (
    <div className="confirm" role="alertdialog" aria-label="Xác nhận xóa">
      <p>Xóa khỏi app và xóa phiên đăng nhập trên máy này? Tài khoản trên trang gốc không bị ảnh hưởng.</p>
      <button type="button" autoFocus onClick={() => setConfirming(false)}>Giữ lại</button>
      <button type="button" className="danger" disabled={busy !== ""} onClick={remove}>
        {busy === "delete" ? "Đang xóa…" : "Xóa tài khoản"}
      </button>
    </div>
  ) : (
    <>
      {profile && (
        <button type="button" className="danger" onClick={() => setConfirming(true)}>Xóa tài khoản</button>
      )}
      <Status message={error} />
      <span className="push" />
      <button type="button" onClick={onCancel}>Hủy</button>
      <button type="submit" className="primary" disabled={busy !== ""}>
        {busy === "save" ? "Đang lưu…" : profile ? "Lưu thay đổi" : "Thêm và mở"}
      </button>
    </>
  );

  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Sheet
        title={profile ? `Sửa ${profile.name}` : "Thêm tài khoản"}
        tabs={[...TABS]}
        tab={tab}
        onTab={setTab}
        onClose={onCancel}
        footer={footer}
      >
        {tab === "info" && (
          <>
            <div className="fields">
              <TextField
                label="Tên tài khoản"
                autoFocus
                value={form.name}
                placeholder="Ví dụ: Lan bán hàng"
                onChange={(name) => set({ name })}
              />
              <Field label="Nền tảng">
                <Select
                  label="Nền tảng"
                  value={platform}
                  options={[
                    ...PLATFORMS.map((p) => ({ value: p.url, label: p.name })),
                    { value: OTHER, label: "Trang khác" },
                  ]}
                  onChange={(value) => {
                    setPlatform(value);
                    set({ url: value === OTHER ? "https://" : value });
                  }}
                />
              </Field>
              {platform === OTHER && (
                <TextField
                  wide
                  label="Địa chỉ trang"
                  value={form.url}
                  placeholder="https://example.com/"
                  onChange={(url) => set({ url })}
                />
              )}
              <Field label="Nhóm">
                <Combobox
                  label="Nhóm"
                  value={form.group}
                  suggestions={groups}
                  placeholder="Không bắt buộc"
                  onChange={(group) => set({ group })}
                />
              </Field>
              <TextField
                label="Ghi chú"
                value={form.note}
                placeholder="Không bắt buộc"
                onChange={(note) => set({ note })}
              />
            </div>
            <Field label="Màu nhận biết">
              <div className="swatches" role="radiogroup" aria-label="Màu nhận biết">
                {COLORS.map((c, i) => (
                  <input
                    key={c.hex}
                    type="radio"
                    name="color"
                    title={c.name}
                    aria-label={c.name}
                    style={{ "--account": c.hex } as CSSProperties}
                    checked={form.color === i}
                    onChange={() => set({ color: i })}
                  />
                ))}
              </div>
            </Field>
          </>
        )}
        {tab === "run" && (
          <>
            <SwitchRow
              title="Tắt âm thanh và thông báo"
              hint="Số chưa đọc vẫn hiện trong danh sách."
              checked={form.muted}
              onChange={(muted) => set({ muted })}
            />
            <SwitchRow
              title={`Cho ngủ sau ${state.settings.sleepMinutes} phút không xem`}
              hint="Giải phóng RAM, nhưng không báo tin mới và mất nội dung đang gõ dở."
              checked={form.sleep}
              onChange={(sleep) => set({ sleep })}
            />
          </>
        )}
        {tab === "proxy" && (
          <>
            <Segmented
              label="Loại proxy"
              value={form.scheme}
              options={[
                { value: "none", label: "Không dùng" },
                { value: "http", label: "HTTP" },
                { value: "socks5", label: "SOCKS5" },
              ]}
              onChange={(scheme) => setProxy({ scheme })}
            />
            {form.scheme === "none" ? (
              <p className="hint">Tài khoản này dùng mạng của máy.</p>
            ) : (
              <>
                <div className="fields proxy">
                  <TextField
                    label="Địa chỉ"
                    value={form.host}
                    placeholder="Ví dụ: 203.0.113.10"
                    onChange={setHost}
                  />
                  <TextField
                    label="Cổng"
                    inputMode="numeric"
                    value={form.port}
                    placeholder="8080"
                    onChange={(port) => setProxy({ port })}
                  />
                  <TextField
                    label="Tên đăng nhập"
                    autoComplete="off"
                    value={form.user}
                    placeholder="Để trống nếu không có"
                    onChange={(user) => setProxy({ user })}
                  />
                  <PasswordField
                    label="Mật khẩu"
                    value={form.password ?? ""}
                    placeholder={profile?.proxy?.hasPassword && form.password === null ? "Đã lưu" : "Để trống nếu không có"}
                    onChange={(password) => setProxy({ password })}
                  />
                </div>
                <p className="hint">Có thể dán cả chuỗi máy:cổng:tên:mật khẩu vào ô Địa chỉ.</p>
                <div className="line">
                  <button type="button" disabled={busy !== ""} onClick={testProxy}>
                    {busy === "check" ? "Đang kiểm tra…" : "Kiểm tra proxy"}
                  </button>
                  <Status message={check} />
                </div>
              </>
            )}
          </>
        )}
      </Sheet>
    </form>
  );
}
