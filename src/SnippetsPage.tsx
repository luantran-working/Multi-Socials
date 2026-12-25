import { type FormEvent, useState } from "react";
import { call, type Snippet, type State } from "./api";
import { Icon, IconButton } from "./Icon";
import { Field, type Message, Status, TextField } from "./ui";

const BLANK: Snippet = { id: "", title: "", text: "" };

export function SnippetsPage({ state, onClose }: { state: State; onClose: () => void }) {
  const [selected, setSelected] = useState(state.snippets[0]?.id ?? "");
  const [added, setAdded] = useState(0);
  const snippet = state.snippets.find((s) => s.id === selected) ?? BLANK;
  return (
    <main className="sheet" onKeyDown={(e) => e.key === "Escape" && !e.defaultPrevented && onClose()}>
      <div className="frame split">
        <header>
          <h1>Câu mẫu</h1>
          <IconButton icon="close" label="Đóng" onClick={onClose} />
        </header>
        <div className="pick">
          <button type="button" aria-pressed={snippet.id === ""} onClick={() => setSelected("")}>
            <Icon name="plus" />
            Câu mẫu mới
          </button>
          <ul>
            {state.snippets.map((s) => (
              <li key={s.id}>
                <button type="button" aria-pressed={s.id === snippet.id} onClick={() => setSelected(s.id)}>
                  <span>{s.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <Form
          key={snippet.id || `new${added}`}
          snippet={snippet}
          onAdded={() => setAdded(added + 1)}
          onDeleted={() => setSelected("")}
        />
      </div>
    </main>
  );
}

function Form(props: { snippet: Snippet; onAdded: () => void; onDeleted: () => void }) {
  const { snippet } = props;
  const [title, setTitle] = useState(snippet.title);
  const [text, setText] = useState(snippet.text);
  const [message, setMessage] = useState<Message>(null);
  const attempt = async (work: () => Promise<unknown>, done: () => void) => {
    setMessage(null);
    try {
      await work();
      done();
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    attempt(
      () => call("save_snippet", { snippet: { id: snippet.id, title, text } }),
      // A new one leaves an empty form, ready for the next.
      () => (snippet.id ? setMessage({ ok: true, text: "Đã lưu" }) : props.onAdded()),
    );
  };
  return (
    <form className="body" onSubmit={submit}>
      <TextField label="Tên" autoFocus value={title} placeholder="Ví dụ: Phí ship" onChange={setTitle} />
      <Field label="Nội dung">
        <textarea
          aria-label="Nội dung"
          rows={7}
          value={text}
          placeholder="Ví dụ: Dạ phí ship nội thành 20k, ngoại tỉnh 30k ạ."
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
      <p className="hint">
        Đang ở ô chat, nhấn Ctrl+Shift+K rồi chọn câu mẫu. App chỉ điền chữ, bạn tự bấm gửi.
      </p>
      <div className="line">
        <button type="submit" className="primary">{snippet.id ? "Lưu thay đổi" : "Thêm câu mẫu"}</button>
        {snippet.id && (
          <button
            type="button"
            className="danger"
            onClick={() => attempt(() => call("delete_snippet", { id: snippet.id }), props.onDeleted)}
          >
            Xóa
          </button>
        )}
        <Status message={message} />
      </div>
    </form>
  );
}
