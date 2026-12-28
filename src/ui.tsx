// Shared form controls. Popups use fixed positioning so nothing clips them.
import {
  type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type KeyboardEvent,
  type ReactNode, type Ref, type RefObject, type TextareaHTMLAttributes,
  useEffect, useId, useLayoutEffect, useRef, useState,
} from "react";
import type { State } from "./api";
import { Icon, IconButton, type IconName } from "./Icon";

export { DatePicker, DateTimePicker, formatDateValue, type DateTimePickerProps } from "./DateTimePicker";

export type Option<T> = { value: T; label: string; icon?: ReactNode };

/** Closes on outside press, resize, or when the window loses focus. */
export function useDismiss(open: boolean, root: RefObject<HTMLElement | null>, close: () => void) {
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
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    const a = props.anchor.current!.getBoundingClientRect();
    const wanted = Math.min(list.current!.scrollHeight + 2, 280);
    const below = window.innerHeight - a.bottom - 12;
    const up = below < wanted && a.top > below;
    const maxHeight = Math.min(wanted, up ? a.top - 12 : below);
    const width = Math.max(a.width, list.current!.offsetWidth);
    const left = Math.min(Math.max(a.left, 12), Math.max(12, window.innerWidth - width - 12));
    setStyle({
      left,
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

/** Standardized text input; `placeholder` is required so no box looks blank or ambiguous. */
export function Input({
  label,
  placeholder,
  value,
  onChange,
  icon,
  clearable = false,
  invalid = false,
  ref,
  className,
  ...rest
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  icon?: IconName;
  clearable?: boolean;
  invalid?: boolean;
  ref?: Ref<HTMLInputElement>;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "placeholder" | "value" | "ref">) {
  const showClear = clearable && value.length > 0 && !rest.disabled && !rest.readOnly;
  const classes = [
    "input-wrap",
    icon && "has-icon",
    showClear && "has-clear",
    invalid && "invalid",
    className,
  ].filter(Boolean).join(" ");

  if (!icon && !clearable && !invalid) {
    return (
      <input
        {...rest}
        ref={ref}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        className={className}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  return (
    <div className={classes}>
      {icon && (
        <span className="input-icon" aria-hidden="true">
          <Icon name={icon} />
        </span>
      )}
      <input
        {...rest}
        ref={ref}
        aria-label={label}
        aria-invalid={invalid || undefined}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {showClear && (
        <IconButton
          icon="close"
          label={`Xóa ${label.toLowerCase()}`}
          className="input-clear"
          onClick={() => onChange("")}
        />
      )}
    </div>
  );
}

/** Search box with leading search icon and custom clear button (hides native OS clear glyph). */
export function SearchInput({
  label,
  placeholder,
  value,
  onChange,
  ref,
  ...rest
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  ref?: Ref<HTMLInputElement>;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "onChange" | "placeholder" | "value" | "ref">) {
  return (
    <Input
      {...rest}
      ref={ref}
      type="search"
      label={label}
      placeholder={placeholder}
      value={value}
      onChange={onChange}
      icon="search"
      clearable
      className="search-input"
    />
  );
}

/** Standardized textarea; `placeholder` is required for clarity. */
export function TextArea({
  label,
  placeholder,
  value,
  onChange,
  invalid = false,
  showCount = false,
  ...rest
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  showCount?: boolean;
} & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "placeholder" | "value">) {
  const field = (
    <textarea
      {...rest}
      aria-label={label}
      aria-invalid={invalid || undefined}
      placeholder={placeholder}
      value={value}
      className={invalid ? "invalid" : rest.className}
      onChange={(e) => onChange(e.target.value)}
    />
  );
  if (!showCount || !rest.maxLength) return field;
  return (
    <div className="textarea-wrap">
      {field}
      <small className="char-count">{value.length}/{rest.maxLength}</small>
    </div>
  );
}

export function Select<T extends string | number>(props: {
  label: string;
  value: T;
  options: Option<T>[];
  placeholder?: string;
  disabled?: boolean;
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
    if (props.disabled) return;
    setCursor(Math.max(current, 0));
    setOpen(true);
  };
  const pick = (o: Option<T>) => {
    setOpen(false);
    if (o.value !== props.value) props.onChange(o.value);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (props.disabled) return;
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
  const isEmpty = !shown && props.placeholder;
  return (
    <div className="select" ref={root}>
      <button
        type="button"
        role="combobox"
        aria-label={props.label}
        aria-expanded={open}
        aria-controls={id}
        aria-activedescendant={open ? `${id}-${cursor}` : undefined}
        disabled={props.disabled}
        className={isEmpty ? "empty" : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
      >
        {shown?.icon}
        <span>{shown?.label ?? props.placeholder ?? String(props.value)}</span>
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

/** Reusable button with consistent variants and optional icon. */
export function Button({
  variant = "default",
  size = "md",
  icon,
  children,
  className,
  type = "button",
  ...rest
}: {
  variant?: "default" | "primary" | "danger" | "ghost";
  size?: "sm" | "md";
  icon?: IconName;
  children: ReactNode;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const classes = [
    variant !== "default" && variant,
    size === "sm" && "btn-sm",
    icon && "btn-icon",
    className,
  ].filter(Boolean).join(" ");
  return (
    <button {...rest} type={type} className={classes || undefined}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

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

/** Small rounded pill button used for presets, quick tags, and workspaces. */
export function Chip({
  active,
  title,
  onClick,
  children,
}: {
  active?: boolean;
  title?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="chip"
      title={title}
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** Compact status pill. */
export const Badge = ({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "accent" | "alert" | "good";
  children: ReactNode;
}) => <span className={`badge badge-${tone}`}>{children}</span>;

/** Free text with suggestions. */
export function Combobox(props: {
  label: string;
  value: string;
  suggestions: string[];
  placeholder: string;
  clearable?: boolean;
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
      <Input
        role="combobox"
        label={props.label}
        aria-expanded={visible}
        aria-controls={id}
        aria-activedescendant={visible && cursor >= 0 ? `${id}-${cursor}` : undefined}
        value={props.value}
        placeholder={props.placeholder}
        clearable={props.clearable}
        onChange={(next) => {
          props.onChange(next);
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

export const Field = (props: {
  label: string;
  wide?: boolean;
  required?: boolean;
  hint?: string;
  error?: string;
  children: ReactNode;
}) => (
  <div className={props.wide ? "field wide" : "field"}>
    <span aria-hidden="true">
      {props.label}
      {props.required && <i className="req" title="Bắt buộc">*</i>}
    </span>
    {props.children}
    {props.error ? (
      <small className="field-error" role="alert">{props.error}</small>
    ) : props.hint ? (
      <small className="field-hint">{props.hint}</small>
    ) : null}
  </div>
);

export const TextField = ({
  label, wide, required, hint, error, placeholder, value, onChange, icon, clearable, ref, ...input
}: {
  label: string;
  wide?: boolean;
  required?: boolean;
  hint?: string;
  error?: string;
  placeholder: string;
  value: string;
  icon?: IconName;
  clearable?: boolean;
  ref?: Ref<HTMLInputElement>;
  onChange: (value: string) => void;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "placeholder" | "value" | "ref">) => (
  <Field label={label} wide={wide} required={required} hint={hint} error={error}>
    <Input
      {...input}
      ref={ref}
      label={label}
      placeholder={placeholder}
      value={value}
      icon={icon}
      clearable={clearable}
      invalid={Boolean(error)}
      onChange={onChange}
    />
  </Field>
);

export const TextAreaField = ({
  label, wide, required, hint, error, placeholder, value, onChange, showCount, ...textarea
}: {
  label: string;
  wide?: boolean;
  required?: boolean;
  hint?: string;
  error?: string;
  placeholder: string;
  value: string;
  showCount?: boolean;
  onChange: (value: string) => void;
} & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "placeholder" | "value">) => (
  <Field label={label} wide={wide} required={required} hint={hint} error={error}>
    <TextArea
      {...textarea}
      label={label}
      placeholder={placeholder}
      value={value}
      invalid={Boolean(error)}
      showCount={showCount}
      onChange={onChange}
    />
  </Field>
);

export function PasswordField(props: {
  label: string;
  value: string;
  placeholder: string;
  autoFocus?: boolean;
  required?: boolean;
  hint?: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <Field label={props.label} required={props.required} hint={props.hint} error={props.error}>
      <div className={props.error ? "password invalid" : "password"}>
        <input
          type={visible ? "text" : "password"}
          autoComplete="off"
          spellCheck={false}
          aria-label={props.label}
          aria-invalid={Boolean(props.error) || undefined}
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
    <span className={message.ok ? "status good" : "status bad"} role={message.ok ? "status" : "alert"}>
      <Icon name={message.ok ? "check" : "alert"} />
      <span>{message.text}</span>
    </span>
  );

/** Reusable empty placeholder for lists or blank pages. */
export const EmptyState = (props: {
  icon?: IconName;
  title: string;
  description?: string;
  action?: ReactNode;
}) => (
  <div className="empty-state">
    {props.icon && <Icon name={props.icon} />}
    <p className="empty-title">{props.title}</p>
    {props.description && <small>{props.description}</small>}
    {props.action}
  </div>
);

/** A page of tabs that fits the window without scrolling, or a modal dialog when `variant="dialog"`. */
export function Sheet<T extends string>(props: {
  title: string;
  tabs: { id: T; label: string; icon: IconName }[];
  tab: T;
  onTab: (tab: T) => void;
  onClose: () => void;
  footer?: ReactNode;
  variant?: "page" | "dialog";
  children: ReactNode;
}) {
  const id = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const isDialog = props.variant === "dialog";

  useEffect(() => {
    if (!isDialog) return;
    if (!dialogRef.current?.contains(document.activeElement)) {
      dialogRef.current?.focus({ preventScroll: true });
    }
  }, [isDialog]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = props.tabs.findIndex((t) => t.id === props.tab);
    const next = (at + step + props.tabs.length) % props.tabs.length;
    props.onTab(props.tabs[next].id);
    (e.currentTarget.children[next] as HTMLElement).focus();
  };

  const frame = (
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
  );

  if (isDialog) {
    return (
      <div
        className="dialog-backdrop"
        onPointerDown={(e) => e.target === e.currentTarget && props.onClose()}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={props.title}
          tabIndex={-1}
          className="sheet dialog"
          onKeyDown={(e) => e.key === "Escape" && !e.defaultPrevented && props.onClose()}
        >
          {frame}
        </div>
      </div>
    );
  }

  return (
    <main className="sheet" onKeyDown={(e) => e.key === "Escape" && !e.defaultPrevented && props.onClose()}>
      {frame}
    </main>
  );
}