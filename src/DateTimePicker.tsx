// Custom date & time picker matching the app theme; replaces native datetime-local / date inputs.
import {
  type CSSProperties, type KeyboardEvent, type RefObject,
  useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
} from "react";
import { Icon, IconButton } from "./Icon";

const WEEKDAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const MONTHS = Array.from({ length: 12 }, (_, i) => `Tháng ${i + 1}`);
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);
const pad = (n: number) => String(n).padStart(2, "0");

const isSameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

const startOfDay = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** Formats a timestamp in Vietnamese 24h style (`28/12/2026 10:00` or `28/12/2026`). */
export function formatDateValue(ms: number, dateOnly = false) {
  const d = new Date(ms);
  const date = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  return dateOnly ? date : `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Next rounded hour for choosing a date before picking an explicit time. */
function defaultTime() {
  const d = new Date();
  d.setHours(d.getHours() + 1, 0, 0, 0);
  return { hours: d.getHours(), minutes: d.getMinutes() };
}

/** Fixed 6x7 Monday-first calendar grid so popup height stays stable across months. */
function buildCalendarDays(year: number, month: number) {
  const first = new Date(year, month, 1);
  // Sunday (0) becomes 6, Monday (1) becomes 0.
  const lead = (first.getDay() + 6) % 7;
  const start = new Date(year, month, 1 - lead);
  return Array.from({ length: 42 }, (_, i) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    return { date, outside: date.getMonth() !== month };
  });
}

function usePickerDismiss(open: boolean, root: RefObject<HTMLElement | null>, close: () => void) {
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
  }, [open, root, close]);
}

function usePickerPosition(
  open: boolean,
  anchor: RefObject<HTMLElement | null>,
  popup: RefObject<HTMLElement | null>,
) {
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    if (!open || !anchor.current || !popup.current) return;
    const a = anchor.current.getBoundingClientRect();
    const p = popup.current.getBoundingClientRect();
    const margin = 12;
    const below = window.innerHeight - a.bottom - margin;
    const above = a.top - margin;
    const up = below < p.height && above > below;
    const maxLeft = Math.max(margin, window.innerWidth - p.width - margin);
    const left = Math.min(Math.max(a.left, margin), maxLeft);
    setStyle({
      left,
      ...(up ? { bottom: window.innerHeight - a.top + 6 } : { top: a.bottom + 6 }),
    });
  }, [open, anchor, popup]);
  return style;
}

export type DateTimePickerProps = {
  label: string;
  /** Timestamp in ms since 1970, or 0 when empty. */
  value: number;
  placeholder: string;
  onChange: (value: number) => void;
  /** Hide time columns for pure date selection. */
  dateOnly?: boolean;
  /** Show a clear button when a value is set. Defaults to true. */
  clearable?: boolean;
  /** Optional minimum selectable timestamp. */
  min?: number;
  disabled?: boolean;
};

export function DateTimePicker({
  label,
  value,
  placeholder,
  onChange,
  dateOnly = false,
  clearable = true,
  min,
  disabled = false,
}: DateTimePickerProps) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const hourList = useRef<HTMLDivElement>(null);
  const minuteList = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"days" | "months">("days");

  const initialDate = value ? new Date(value) : new Date();
  const [view, setView] = useState({ year: initialDate.getFullYear(), month: initialDate.getMonth() });

  const close = (returnFocus = false) => {
    setOpen(false);
    setMode("days");
    if (returnFocus) trigger.current?.focus();
  };

  usePickerDismiss(open, root, () => close(false));
  const popupStyle = usePickerPosition(open, root, popup);

  const openPicker = () => {
    if (disabled) return;
    const base = value ? new Date(value) : new Date();
    setView({ year: base.getFullYear(), month: base.getMonth() });
    setMode("days");
    setOpen(true);
  };

  // Scroll the selected hour and minute into view whenever the popup opens.
  useEffect(() => {
    if (!open || dateOnly) return;
    const scrollActive = (container: HTMLDivElement | null) => {
      const active = container?.querySelector<HTMLElement>('[aria-selected="true"]');
      if (active && container) {
        container.scrollTop = active.offsetTop - container.clientHeight / 2 + active.clientHeight / 2;
      }
    };
    const frame = requestAnimationFrame(() => {
      scrollActive(hourList.current);
      scrollActive(minuteList.current);
    });
    return () => cancelAnimationFrame(frame);
  }, [open, dateOnly]);

  const today = new Date();
  const selected = value ? new Date(value) : null;
  const minDay = min !== undefined ? startOfDay(min) : null;
  const fallbackTime = useMemo(() => defaultTime(), [open]);
  const currentHour = selected ? selected.getHours() : fallbackTime.hours;
  const currentMinute = selected ? selected.getMinutes() : fallbackTime.minutes;

  const days = useMemo(() => buildCalendarDays(view.year, view.month), [view.year, view.month]);

  const shiftMonth = (delta: number) => {
    const next = new Date(view.year, view.month + delta, 1);
    setView({ year: next.getFullYear(), month: next.getMonth() });
  };

  const pickDay = (date: Date) => {
    const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    if (dateOnly) {
      next.setHours(0, 0, 0, 0);
      onChange(next.getTime());
      close(true);
      return;
    }
    next.setHours(currentHour, currentMinute, 0, 0);
    setView({ year: next.getFullYear(), month: next.getMonth() });
    onChange(next.getTime());
  };

  const pickTime = (hours: number, minutes: number) => {
    const base = value ? new Date(value) : new Date();
    base.setHours(hours, minutes, 0, 0);
    setView({ year: base.getFullYear(), month: base.getMonth() });
    onChange(base.getTime());
  };

  const pickNow = () => {
    const now = new Date();
    if (dateOnly) now.setHours(0, 0, 0, 0);
    else now.setSeconds(0, 0);
    setView({ year: now.getFullYear(), month: now.getMonth() });
    onChange(now.getTime());
    if (dateOnly) close(true);
  };

  const onTriggerKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (open) close(false);
      else openPicker();
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      close(true);
    }
  };

  const onPopupKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    }
  };

  return (
    <div className={disabled ? "picker disabled" : "picker"} ref={root}>
      <div className="picker-control">
        <button
          ref={trigger}
          type="button"
          className={value ? "picker-trigger" : "picker-trigger empty"}
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          disabled={disabled}
          onClick={() => (open ? close(false) : openPicker())}
          onKeyDown={onTriggerKeyDown}
        >
          <span>{value ? formatDateValue(value, dateOnly) : placeholder}</span>
          <Icon name="calendar" />
        </button>
        {clearable && value > 0 && !disabled && (
          <IconButton
            icon="close"
            label={`Xóa ${label.toLowerCase()}`}
            className="picker-clear"
            onClick={() => onChange(0)}
          />
        )}
      </div>

      {open && (
        <div
          ref={popup}
          id={id}
          role="dialog"
          aria-label={label}
          className={dateOnly ? "popup datepicker date-only" : "popup datepicker"}
          style={popupStyle}
          onKeyDown={onPopupKeyDown}
        >
          <div className="dp-main">
            <div className="dp-calendar">
              <div className="dp-head">
                <button
                  type="button"
                  className="dp-month-btn"
                  aria-label={mode === "days" ? "Chọn tháng khác" : "Quay lại lịch ngày"}
                  onClick={() => setMode(mode === "days" ? "months" : "days")}
                >
                  <span>{mode === "days" ? `${MONTHS[view.month]}, ${view.year}` : `Năm ${view.year}`}</span>
                  <Icon name="down" />
                </button>
                <div className="dp-nav">
                  <IconButton
                    icon="back"
                    label={mode === "days" ? "Tháng trước" : "Năm trước"}
                    onClick={() =>
                      mode === "days" ? shiftMonth(-1) : setView((v) => ({ ...v, year: v.year - 1 }))
                    }
                  />
                  <IconButton
                    icon="forward"
                    label={mode === "days" ? "Tháng sau" : "Năm sau"}
                    onClick={() =>
                      mode === "days" ? shiftMonth(1) : setView((v) => ({ ...v, year: v.year + 1 }))
                    }
                  />
                </div>
              </div>

              {mode === "days" ? (
                <>
                  <div className="dp-weekdays" aria-hidden="true">
                    {WEEKDAYS.map((day) => (
                      <span key={day}>{day}</span>
                    ))}
                  </div>
                  <div className="dp-days" role="grid" aria-label={`${MONTHS[view.month]} ${view.year}`}>
                    {days.map(({ date, outside }) => {
                      const isSelected = selected ? isSameDay(date, selected) : false;
                      const isToday = isSameDay(date, today);
                      const isDisabled = minDay !== null && startOfDay(date.getTime()) < minDay;
                      const classes = [
                        "dp-day",
                        outside && "outside",
                        isToday && "today",
                        isSelected && "selected",
                      ].filter(Boolean).join(" ");
                      return (
                        <button
                          key={date.toISOString()}
                          type="button"
                          className={classes}
                          aria-label={`${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`}
                          aria-pressed={isSelected}
                          aria-current={isToday ? "date" : undefined}
                          disabled={isDisabled}
                          onClick={() => pickDay(date)}
                        >
                          {date.getDate()}
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <div className="dp-months">
                  {MONTHS.map((name, month) => {
                    const isCurrent = view.month === month;
                    return (
                      <button
                        key={name}
                        type="button"
                        className={isCurrent ? "dp-month selected" : "dp-month"}
                        aria-pressed={isCurrent}
                        onClick={() => {
                          setView((v) => ({ ...v, month }));
                          setMode("days");
                        }}
                      >
                        {name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {!dateOnly && (
              <div className="dp-time" aria-label="Chọn giờ và phút">
                <div className="dp-time-head" aria-hidden="true">
                  <span>Giờ</span>
                  <span>Phút</span>
                </div>
                <div className="dp-time-cols">
                  <div className="dp-col" role="listbox" aria-label="Giờ" ref={hourList}>
                    {HOURS.map((h) => {
                      const active = h === currentHour;
                      return (
                        <button
                          key={h}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={active ? "dp-slot selected" : "dp-slot"}
                          onClick={() => pickTime(h, currentMinute)}
                        >
                          {pad(h)}
                        </button>
                      );
                    })}
                  </div>
                  <div className="dp-col" role="listbox" aria-label="Phút" ref={minuteList}>
                    {MINUTES.map((m) => {
                      const active = m === currentMinute;
                      return (
                        <button
                          key={m}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={active ? "dp-slot selected" : "dp-slot"}
                          onClick={() => pickTime(currentHour, m)}
                        >
                          {pad(m)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="dp-footer">
            {clearable && value > 0 ? (
              <button
                type="button"
                className="dp-ghost"
                onClick={() => {
                  onChange(0);
                  close(true);
                }}
              >
                Xóa
              </button>
            ) : (
              <span />
            )}
            <div className="dp-footer-actions">
              <button type="button" className="dp-ghost" onClick={pickNow}>
                {dateOnly ? "Hôm nay" : "Bây giờ"}
              </button>
              <button type="button" className="dp-done primary" onClick={() => close(true)}>
                Xong
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Date-only variant of DateTimePicker. */
export const DatePicker = (props: Omit<DateTimePickerProps, "dateOnly">) => (
  <DateTimePicker {...props} dateOnly />
);
