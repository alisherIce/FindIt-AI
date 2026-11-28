import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";

export type DateRangeValue = { from?: Date; to?: Date };

type Props = {
  value: DateRangeValue;
  onChange: (range: DateRangeValue) => void;
};

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

const formatDate = (date: Date) =>
  new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(date);

export default function DateRangePicker({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => value.from ? new Date(value.from.getFullYear(), value.from.getMonth(), 1) : new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const days = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const gridStart = new Date(first);
    gridStart.setDate(1 - first.getDay());
    return Array.from({ length: 42 }, (_, index) => {
      const day = new Date(gridStart);
      day.setDate(gridStart.getDate() + index);
      return day;
    });
  }, [month]);

  const label = value.from && value.to
    ? `${formatDate(value.from)} – ${formatDate(value.to)}`
    : value.from
      ? `${formatDate(value.from)} – Select end date`
      : "Pick a date range";

  function selectDate(day: Date) {
    const selected = startOfDay(day);
    if (!value.from || value.to || selected < startOfDay(value.from)) {
      onChange({ from: selected, to: undefined });
      return;
    }
    onChange({ from: startOfDay(value.from), to: selected });
    setOpen(false);
  }

  return (
    <div className="findit-date-picker" ref={rootRef}>
      <div className={`findit-date-control ${value.from ? "has-value" : ""}`}>
        <button
          type="button"
          className="findit-date-trigger"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
        >
          <CalendarDays size={16} aria-hidden="true" />
          <span>{label}</span>
          <ChevronDown size={15} className="findit-date-chevron" aria-hidden="true" />
        </button>
        {value.from && (
          <button
            type="button"
            className="findit-date-clear"
            aria-label="Clear date range"
            onClick={() => onChange({})}
          ><X size={14} /></button>
        )}
      </div>

      {open && (
        <div className="findit-calendar-popover" role="dialog" aria-label="Choose date range">
          <div className="findit-calendar-header">
            <button type="button" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft size={17} /></button>
            <strong>{new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(month)}</strong>
            <button type="button" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight size={17} /></button>
          </div>
          <div className="findit-calendar-grid findit-calendar-weekdays">
            {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((day) => <span key={day}>{day}</span>)}
          </div>
          <div className="findit-calendar-grid">
            {days.map((day) => {
              const inMonth = day.getMonth() === month.getMonth();
              const isStart = !!value.from && sameDay(day, value.from);
              const isEnd = !!value.to && sameDay(day, value.to);
              const inRange = !!value.from && !!value.to && day > startOfDay(value.from) && day < startOfDay(value.to);
              const isToday = sameDay(day, new Date());
              return (
                <button
                  type="button"
                  key={day.toISOString()}
                  className={[
                    "findit-calendar-day",
                    !inMonth && "outside",
                    isToday && "today",
                    inRange && "in-range",
                    isStart && "range-start",
                    isEnd && "range-end"
                  ].filter(Boolean).join(" ")}
                  aria-pressed={isStart || isEnd}
                  aria-label={`${new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(day)}${!inMonth ? ", outside current month" : ""}`}
                  aria-current={isToday ? "date" : undefined}
                  onClick={() => selectDate(day)}
                >{day.getDate()}</button>
              );
            })}
          </div>
          <div className="findit-calendar-footer">
            <span>{value.from && !value.to ? "Choose an end date" : "Select a date range"}</span>
            <button type="button" onClick={() => { onChange({}); setOpen(false); }}>Clear</button>
          </div>
        </div>
      )}
    </div>
  );
}
