import { type FormEvent, useState } from "react";
import { type Book, call, clock, type Reminder, type State } from "./api";
import { Icon, IconButton } from "./Icon";
import { AccountSelect, DangerButton, Field, type Message, Select, Status, TextField } from "./ui";

const MINUTE = 60_000;
export const NEW_REMINDER: Reminder = { id: "", text: "", at: 0, account: "", customer: "", told: false };

const at = (hour: number, days: number) => {
  const t = new Date();
  t.setDate(t.getDate() + days);
  return t.setHours(hour, 0, 0, 0);
};
/** The value of a datetime-local input, in local time. */
const toInput = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * MINUTE).toISOString().slice(0, 16);

type Props = {
  state: State;
  book: Book;
  /** What to show first; one without an id is a draft. */
  first?: Reminder;
  onOpen: (id: string) => void;
  onClose: () => void;
};

export function RemindersPage({ state, book, first, onOpen, onClose }: Props) {
  const list = [...book.reminders].sort((a, b) => a.at - b.at);
  const [selected, setSelected] = useState(first ? first.id : (list[0]?.id ?? ""));
  const [draft, setDraft] = useState(first && !first.id ? first : NEW_REMINDER);
  const [added, setAdded] = useState(0);
  const reminder = list.find((r) => r.id === selected) ?? draft;
  const blank = () => {
    setDraft(NEW_REMINDER);
    setSelected("");
    setAdded(added + 1);
  };
  return (
    <main className="sheet" onKeyDown={(e) => e.key === "Escape" && !e.defaultPrevented && onClose()}>
      <div className="frame split">
        <header>
          <h1>Nhắc việc</h1>
          <IconButton icon="close" label="Đóng" onClick={onClose} />
        </header>
        <div className="pick">
          <button type="button" aria-pressed={reminder.id === ""} onClick={blank}>
            <Icon name="plus" />
            Việc mới
          </button>
          <ul>
            {list.map((r) => (
              <li key={r.id}>
                <button type="button" aria-pressed={r.id === reminder.id} onClick={() => setSelected(r.id)}>
                  <span className="who">
                    <span className="name">{r.text}</span>
                    <span className={r.told ? "meta due" : "meta"}>
                      {r.told ? "Đến giờ" : "Nhắc"} {clock(r.at)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <Form
          // A snooze changes the time from outside the form.
          key={reminder.id ? `${reminder.id}-${reminder.at}` : `new${added}`}
          state={state}
          book={book}
          reminder={reminder}
          onAdded={blank}
          onOpen={onOpen}
        />
      </div>
    </main>
  );
}

function Form(props: {
  state: State;
  book: Book;
  reminder: Reminder;
  onAdded: () => void;
  onOpen: (id: string) => void;
}) {
  const { reminder, state, book } = props;
  const [form, setForm] = useState(reminder);
  const [message, setMessage] = useState<Message>(null);
  const set = (part: Partial<Reminder>) => setForm({ ...form, ...part });
  const attempt = async (work: () => Promise<unknown>, done?: () => void) => {
    setMessage(null);
    try {
      await work();
      done?.();
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    }
  };
  const save = (r: Reminder, done?: () => void) => attempt(() => call("save_reminder", { reminder: r }), done);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    // A new one leaves an empty form, ready for the next.
    save(form, reminder.id ? () => setMessage({ ok: true, text: "Đã lưu" }) : props.onAdded);
  };
  const presets: [string, () => number][] = [
    ["1 giờ nữa", () => Date.now() + 60 * MINUTE],
    ...(new Date().getHours() < 20 ? [["20:00 tối nay", () => at(20, 0)] as [string, () => number]] : []),
    ["9:00 sáng mai", () => at(9, 1)],
    ["Tuần sau", () => at(9, 7)],
  ];
  const customers = [...book.customers].sort((a, b) => a.name.localeCompare(b.name, "vi"));
  const opens = book.customers.some((c) => c.id === reminder.customer && c.account) || reminder.account;

  return (
    <form className="body" onSubmit={submit}>
      <TextField
        label="Việc cần làm"
        autoFocus
        value={form.text}
        placeholder="Ví dụ: Gọi lại chốt đơn"
        onChange={(text) => set({ text })}
      />
      <Field label="Nhắc lúc">
        <div className="line">
          <input
            type="datetime-local"
            aria-label="Nhắc lúc"
            value={form.at ? toInput(form.at) : ""}
            onChange={(e) => set({ at: e.target.value ? new Date(e.target.value).getTime() : 0 })}
          />
          <div className="chips">
            {presets.map(([label, time]) => (
              <button key={label} type="button" onClick={() => set({ at: time() })}>{label}</button>
            ))}
          </div>
        </div>
      </Field>
      <div className="fields">
        <Field label="Khách hàng">
          <Select
            label="Khách hàng"
            value={form.customer}
            options={[{ value: "", label: "Không chọn" }, ...customers.map((c) => ({ value: c.id, label: c.name }))]}
            onChange={(customer) => set({ customer })}
          />
        </Field>
        <Field label="Tài khoản">
          <AccountSelect state={state} value={form.account} onChange={(account) => set({ account })} />
        </Field>
      </div>
      <p className="hint">
        Đến giờ sẽ có thông báo Windows, bấm vào để mở chat với khách hoặc tài khoản đã chọn. App cần đang chạy,
        kể cả chạy nền. Việc quá giờ lúc app tắt sẽ báo khi mở lại.
      </p>
      <div className="line">
        <button type="submit" className="primary">{reminder.id ? "Lưu" : "Thêm việc"}</button>
        {reminder.told && (
          <>
            <button type="button" onClick={() => attempt(() => call("delete_reminder", { id: reminder.id }))}>
              Đã xong
            </button>
            <button type="button" onClick={() => save({ ...form, at: Date.now() + 10 * MINUTE })}>
              Nhắc lại sau 10 phút
            </button>
          </>
        )}
        {reminder.id && opens && (
          <button type="button" onClick={() => props.onOpen(reminder.id)}>Mở</button>
        )}
        {reminder.id && !reminder.told && (
          <DangerButton label="Xóa" onConfirm={() => attempt(() => call("delete_reminder", { id: reminder.id }))} />
        )}
        <Status message={message} />
      </div>
    </form>
  );
}
