import { type FormEvent, useMemo, useState } from "react";
import { type Book, call, type Customer, plain, type State } from "./api";
import { Icon, IconButton } from "./Icon";
import {
  AccountSelect, Chip, DangerButton, Field, type Message, SearchInput, Status, TextAreaField, TextField,
} from "./ui";

export const NEW_CUSTOMER: Customer = { id: "", name: "", phone: "", tags: [], note: "", account: "", link: "" };

/** Titles that only name the site or its inbox, not a person. */
const SITE = /^(facebook|messenger|zalo( web)?|instagram|tiktok|x|chats?|đoạn chat|direct|inbox|hộp thư.*)$/i;
/** Guesses a customer from the page an account is on. */
export function fromPage(page: { url: string; title: string }, account: { id: string; url: string }): Customer {
  // A site's front page is no conversation, and its title names the user.
  const link = new URL(page.url).pathname === "/" || page.url === account.url ? "" : page.url;
  const parts = page.title.replace(/^\(\d+\+?\)\s*/, "").split(/\s+[|•·]\s+/).map((p) => p.trim());
  const name = link ? (parts.find((p) => p && !SITE.test(p)) ?? "") : "";
  return { ...NEW_CUSTOMER, account: account.id, link, name };
}

type Props = {
  state: State;
  book: Book;
  /** What to show first; one without an id is a draft. */
  first?: Customer;
  onOpen: (id: string) => void;
  onRemind: (customer: Customer) => void;
  onFromPage: () => void;
  onClose: () => void;
};

export function CustomersPage({ state, book, first, onOpen, onRemind, onFromPage, onClose }: Props) {
  const [selected, setSelected] = useState(first ? first.id : (book.customers[0]?.id ?? ""));
  const [draft, setDraft] = useState(first && !first.id ? first : NEW_CUSTOMER);
  const [added, setAdded] = useState(0);
  const [query, setQuery] = useState("");
  const customer = book.customers.find((c) => c.id === selected) ?? draft;
  const found = useMemo(() => {
    const words = plain(query).trim().split(/\s+/);
    return book.customers
      .filter((c) => {
        const all = plain([c.name, c.phone, ...c.tags, c.note].join(" "));
        return words.every((w) => all.includes(w));
      })
      .sort((a, b) => a.name.localeCompare(b.name, "vi"));
  }, [book.customers, query]);
  const blank = () => {
    setDraft(NEW_CUSTOMER);
    setSelected("");
    setAdded(added + 1);
  };

  return (
    <main className="sheet" onKeyDown={(e) => e.key === "Escape" && !e.defaultPrevented && onClose()}>
      <div className="frame split">
        <header>
          <h1>Sổ khách hàng</h1>
          <IconButton icon="close" label="Đóng" onClick={onClose} />
        </header>
        <div className="pick">
          <SearchInput
            label="Tìm khách"
            placeholder="Tìm tên, số, nhãn"
            value={query}
            onChange={setQuery}
          />
          <button type="button" aria-pressed={customer.id === ""} onClick={blank}>
            <Icon name="plus" />
            Khách mới
          </button>
          <ul>
            {found.map((c) => (
              <li key={c.id}>
                <button type="button" aria-pressed={c.id === customer.id} onClick={() => setSelected(c.id)}>
                  <span className="who">
                    <span className="name">{c.name}</span>
                    <span className="meta">{[c.phone, ...c.tags].filter(Boolean).join(", ")}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {query && found.length === 0 && <p className="hint">Không có khách nào khớp.</p>}
        </div>
        <Form
          key={customer.id || `new${added}`}
          state={state}
          customer={customer}
          suggestions={[...new Set(book.customers.flatMap((c) => c.tags))]}
          onSaved={setSelected}
          onDeleted={blank}
          onOpen={onOpen}
          onRemind={onRemind}
          onFromPage={state.active ? onFromPage : undefined}
        />
      </div>
    </main>
  );
}

function Form(props: {
  state: State;
  customer: Customer;
  suggestions: string[];
  onSaved: (id: string) => void;
  onDeleted: () => void;
  onOpen: (id: string) => void;
  onRemind: (customer: Customer) => void;
  onFromPage?: () => void;
}) {
  const { customer, state } = props;
  const [form, setForm] = useState(customer);
  const [tags, setTags] = useState(customer.tags.join(", "));
  const [message, setMessage] = useState<Message>(null);
  const set = (part: Partial<Customer>) => setForm({ ...form, ...part });
  const used = tags.split(",").map((t) => t.trim());
  const unused = props.suggestions.filter((t) => !used.includes(t)).slice(0, 4);

  const attempt = async <T,>(work: () => Promise<T>, done: (result: T) => void) => {
    setMessage(null);
    try {
      done(await work());
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    attempt(
      () => call<string>("save_customer", { customer: { ...form, tags: tags.split(",") } }),
      (id) => {
        setMessage({ ok: true, text: "Đã lưu" });
        props.onSaved(id);
      },
    );
  };

  return (
    <form className="body" onSubmit={submit}>
      <div className="fields">
        <TextField
          label="Tên khách"
          autoFocus
          value={form.name}
          placeholder="Ví dụ: Trần Thị Lan"
          onChange={(name) => set({ name })}
        />
        <TextField
          label="Số điện thoại"
          type="tel"
          value={form.phone}
          placeholder="Ví dụ: 0903 111 222"
          onChange={(phone) => set({ phone })}
        />
        <Field label="Chat bằng tài khoản">
          <AccountSelect state={state} value={form.account} onChange={(account) => set({ account })} />
        </Field>
        <TextField
          label="Nhãn"
          value={tags}
          placeholder="Khách sỉ, Đã cọc"
          onChange={setTags}
        />
        {unused.length > 0 && (
          <div className="chips wide">
            {unused.map((t) => (
              <Chip key={t} onClick={() => setTags([...used.filter(Boolean), t].join(", "))}>
                + {t}
              </Chip>
            ))}
          </div>
        )}
        <TextField
          label="Link cuộc chat"
          wide
          value={form.link}
          placeholder="Để trống nếu trang không có link riêng, như Zalo"
          onChange={(link) => set({ link })}
        />
        <TextAreaField
          label="Ghi chú"
          wide
          rows={3}
          value={form.note}
          placeholder="Ghi chú thêm về khách hàng, sở thích, địa chỉ giao…"
          onChange={(note) => set({ note })}
        />
      </div>
      <div className="line">
        <button type="submit" className="primary">{customer.id ? "Lưu" : "Thêm khách"}</button>
        {customer.id ? (
          <>
            {customer.account && (
              <button type="button" onClick={() => props.onOpen(customer.id)}>Mở chat</button>
            )}
            <button type="button" onClick={() => props.onRemind(customer)}>Nhắc việc</button>
            <DangerButton
              label="Xóa"
              onConfirm={() => attempt(() => call("delete_customer", { id: customer.id }), props.onDeleted)}
            />
          </>
        ) : (
          props.onFromPage && (
            <button type="button" onClick={props.onFromPage}>Lấy từ trang đang mở</button>
          )
        )}
        <Status message={message} />
      </div>
    </form>
  );
}
