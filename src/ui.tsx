// Shared form controls. Popups use fixed positioning so nothing clips them.
import {
  type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type RefObject,
  useEffect, useId, useLayoutEffect, useRef, useState,
} from "react";
import type { State } from "./api";
import { Icon, IconButton, type IconName } from "./Icon";

export type Option<T> = { value: T; label: string; icon?: ReactNode };

/** Closes on outside press, resize, or when the window loses focus. */
function useDismiss(open: boolean, root: RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const press = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", press);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", press);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  });
}

function List<T>(props: {
  id: string;
  anchor: RefObject<HTMLElement | null>;
  options: Option<T>[];
  selected?: T;
  cursor: number;
  onPick: (option: Option<T>) => void;
  onHover: (index: number) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [style, setStyle] = useState<React.CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    const a = props.anchor.current!.getBoundingClientRect();
    const wanted = Math.min(list.current!.scrollHeight + 2, 280);
    const below = window.innerHeight - a.bottom - 12;
    const up = below < wanted && a.top > below;
    const maxHeight = Math.min(wanted, up ? a.top - 12 : below);
    setStyle({
      left: a.left,
      minWidth: a.width,
      maxHeight,
      ...(up ? { bottom: window.innerHeight - a.top + 4 } : { top: a.bottom + 4 }),
    });
  }, [props.options.length]);
  useEffect(() => {
    list.current?.children[props.cursor]?.scrollIntoView({ block: "nearest" });
  }, [props.cursor]);

  return (
    <ul ref={list} id={props.id} role="listbox" className="popup" style={style}>
      {props.options.map((o, i) => (
        <li
          key={i}
          id={`${props.id}-${i}`}
          role="option"
          aria-selected={o.value === props.selected}
          className={i === props.cursor ? "cursor" : ""}
          // Keeps focus on the control, so closing never loses it.
          onPointerDown={(e) => e.preventDefault()}
          onPointerMove={() => props.onHover(i)}
          onClick={() => props.onPick(o)}
        >
          {o.icon}
          <span>{o.label}</span>
          {o.value === props.selected && <Icon name="check" />}
        </li>
      ))}
    </ul>
  );
}

export function Select<T extends string | number>(props: {
  label: string;
  value: T;
  options: Option<T>[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const typed = useRef({ text: "", at: 0 });
  const current = props.options.findIndex((o) => o.value === props.value);
  useDismiss(open, root, () => setOpen(false));

  const show = () => {
    setCursor(Math.max(current, 0));
    setOpen(true);
  };
  const pick = (o: Option<T>) => {
    setOpen(false);
    if (o.value !== props.value) props.onChange(o.value);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const last = props.options.length - 1;
    const moves: Record<string, number> = {
      ArrowDown: Math.min(cursor + 1, last),
      ArrowUp: Math.max(cursor - 1, 0),
      Home: 0,
      End: last,
    };
    if (e.key in moves) {
      e.preventDefault();
      if (open) setCursor(moves[e.key]);
      else show();
    } else if (open && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      pick(props.options[cursor]);
    } else if (open && e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "Tab") {
      setOpen(false);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.altKey && e.key !== " ") {
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : "") + e.key.toLowerCase(), at: now };
      const hit = props.options.findIndex((o) => o.label.toLowerCase().startsWith(typed.current.text));
      if (hit >= 0) {
        if (!open) setOpen(true);
        setCursor(hit);
      }
    }
  };

  const shown = props.options[current];
  return (
    <div className="select" ref={root}>
      <button
        type="button"
        role="combobox"
        aria-label={props.label}
        aria-expanded={open}
        aria-controls={id}
        aria-activedescendant={open ? `${id}-${cursor}` : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
      >
        {shown?.icon}
        <span>{shown?.label ?? String(props.value)}</span>
        <Icon name="down" />
      </button>
      {open && (
        <List
          id={id}
          anchor={root}
          options={props.options}
          selected={props.value}
          cursor={cursor}
          onPick={pick}
          onHover={setCursor}
        />
      )}
    </div>
  );
}

export const AccountSelect = (props: { state: State; value: string; onChange: (id: string) => void }) => (
  <Select
    label="Tài khoản"
    value={props.value}
    options={[
      { value: "", label: "Không chọn" },
      ...props.state.profiles.map((p) => ({ value: p.id, label: p.name })),
    ]}
    onChange={props.onChange}
  />
);

/** Acts on the second press, for things that cannot be undone. */
export function DangerButton(props: { label: string; confirm?: string; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <button
      type="button"
      className="danger"
      onBlur={() => setAsking(false)}
      onClick={() => {
        if (asking) props.onConfirm();
        setAsking(!asking);
      }}
    >
      {asking ? (props.confirm ?? "Bấm lần nữa để xóa") : props.label}
    </button>
  );
}

/** Free text with suggestions. */
export function Combobox(props: {
  label: string;
  value: string;
  suggestions: string[];
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(-1);
  useDismiss(open, root, () => setOpen(false));

  const wanted = props.value.trim().toLowerCase();
  const exact = props.suggestions.some((s) => s.toLowerCase() === wanted);
  const options = props.suggestions
    .filter((s) => !wanted || exact || s.toLowerCase().includes(wanted))
    .map((s) => ({ value: s, label: s }));
  const visible = open && options.length > 0;
  const pick = (text: string) => {
    props.onChange(text);
    setOpen(false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!visible) {
        setOpen(true);
        setCursor(0);
      } else {
        const step = e.key === "ArrowDown" ? 1 : -1;
        setCursor((c) => (c + step + options.length) % options.length);
      }
    } else if (e.key === "Enter" && visible && options[cursor]) {
      e.preventDefault();
      pick(options[cursor].value);
    } else if (e.key === "Escape" || e.key === "Tab") {
      setOpen(false);
    }
  };
  return (
    <div className="combo" ref={root}>
      <input
        role="combobox"
        aria-label={props.label}
        aria-expanded={visible}
        aria-controls={id}
        aria-activedescendant={visible && cursor >= 0 ? `${id}-${cursor}` : undefined}
        value={props.value}
        placeholder={props.placeholder}
        onChange={(e) => {
          props.onChange(e.target.value);
          setCursor(-1);
          setOpen(true);
        }}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {visible && (
        <List
          id={id}
          anchor={root}
          options={options}
          selected={props.value}
          cursor={cursor}
          onPick={(o) => pick(o.value)}
          onHover={setCursor}
        />
      )}
    </div>
  );
}

export function Segmented<T extends string>(props: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <div className="segments" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <label key={o.value}>
          <input
            type="radio"
            name={name}
            checked={o.value === props.value}
            onChange={() => props.onChange(o.value)}
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}

/** One setting: what it does on the left, its control on the right. */
export const Row = (props: { title: string; hint?: string; children: ReactNode }) => (
  <div className="setting">
    <div>
      <span className="title">{props.title}</span>
      {props.hint && <small>{props.hint}</small>}
    </div>
    {props.children}
  </div>
);

export const SwitchRow = (props: {
  title: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) => (
  <label className="setting">
    <div>
      <span className="title">{props.title}</span>
      {props.hint && <small>{props.hint}</small>}
    </div>
    <input
      type="checkbox"
      role="switch"
      checked={props.checked}
      onChange={(e) => props.onChange(e.target.checked)}
    />
  </label>
);

export const Field = (props: { label: string; wide?: boolean; children: ReactNode }) => (
  <div className={props.wide ? "field wide" : "field"}>
    <span aria-hidden="true">{props.label}</span>
    {props.children}
  </div>
);

export const TextField = ({
  label, wide, onChange, ...input
}: {
  label: string;
  wide?: boolean;
  onChange: (value: string) => void;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "onChange">) => (
  <Field label={label} wide={wide}>
    <input {...input} aria-label={label} onChange={(e) => onChange(e.target.value)} />
  </Field>
);

export function PasswordField(props: {
  label: string;
  value: string;
  placeholder?: string;
  autoFocus?: boolean;
  onChange: (value: string) => void;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <Field label={props.label}>
      <div className="password">
        <input
          type={visible ? "text" : "password"}
          autoComplete="off"
          spellCheck={false}
          aria-label={props.label}
          autoFocus={props.autoFocus}
          value={props.value}
          placeholder={props.placeholder}
          onChange={(e) => props.onChange(e.target.value)}
        />
        {props.value && (
          <IconButton
            icon={visible ? "hide" : "eye"}
            label={visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
            onClick={() => setVisible(!visible)}
          />
        )}
      </div>
    </Field>
  );
}

export type Message = { ok: boolean; text: string } | null;
export const Status = ({ message }: { message: Message }) =>
  message && (
    <span className={message.ok ? "good" : "bad"} role={message.ok ? "status" : "alert"}>
      {message.text}
    </span>
  );

/** A page of tabs that fits the window without scrolling. */
export function Sheet<T extends string>(props: {
  title: string;
  tabs: { id: T; label: string; icon: IconName }[];
  tab: T;
  onTab: (tab: T) => void;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = props.tabs.findIndex((t) => t.id === props.tab);
    const next = (at + step + props.tabs.length) % props.tabs.length;
    props.onTab(props.tabs[next].id);
    (e.currentTarget.children[next] as HTMLElement).focus();
  };
  return (
    <main className="sheet" onKeyDown={(e) => e.key === "Escape" && !e.defaultPrevented && props.onClose()}>
      <div className="frame">
        <header>
          <h1>{props.title}</h1>
          <IconButton icon="close" label="Đóng" onClick={props.onClose} />
        </header>
        <div className="tabs" role="tablist" aria-orientation="vertical" onKeyDown={onKeyDown}>
          {props.tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`${id}-${t.id}`}
              aria-selected={t.id === props.tab}
              tabIndex={t.id === props.tab ? 0 : -1}
              onClick={() => props.onTab(t.id)}
            >
              <Icon name={t.icon} />
              {t.label}
            </button>
          ))}
        </div>
        <div className="body" role="tabpanel" aria-labelledby={`${id}-${props.tab}`}>
          {props.children}
        </div>
        {props.footer && <footer>{props.footer}</footer>}
      </div>
    </main>
  );
}
