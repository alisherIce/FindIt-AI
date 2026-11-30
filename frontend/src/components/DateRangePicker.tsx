import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { localeFor, translate, type LanguageCode, type TranslationKey } from "../lib/i18n";

export type DateRangeValue = { from?: Date; to?: Date };

type Props = {
  value: DateRangeValue;
  onChange: (range: DateRangeValue) => void;
  language: LanguageCode;
};

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

const formatDate = (date: Date, locale: string) =>
  new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric" }).format(date);

export default function DateRangePicker({ value, onChange, language }: Props) {
  const locale = localeFor(language);
  const t = (key: TranslationKey) => translate(language, key);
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
    const weekStartsOn = language === "en" ? 0 : 1;
    const leadingDays = (first.getDay() - weekStartsOn + 7) % 7;
    gridStart.setDate(1 - leadingDays);
    return Array.from({ length: 42 }, (_, index) => {
      const day = new Date(gridStart);
      day.setDate(gridStart.getDate() + index);
      return day;
    });
  }, [month, language]);

  const label = value.from && value.to
    ? `${formatDate(value.from, locale)} – ${formatDate(value.to, locale)}`
    : value.from
      ? `${formatDate(value.from, locale)} – ${t("selectEndDate")}`
      : t("pickDateRange");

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
            aria-label={t("clearDateRange")}
            onClick={() => onChange({})}
          ><X size={14} /></button>
        )}
      </div>

      {open && (
        <div className="findit-calendar-popover" role="dialog" aria-label={t("chooseDateRange")}>
          <div className="findit-calendar-header">
            <button type="button" aria-label={t("previousMonth")} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft size={17} /></button>
            <strong>{new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(month)}</strong>
            <button type="button" aria-label={t("nextMonth")} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight size={17} /></button>
          </div>
          <div className="findit-calendar-grid findit-calendar-weekdays">
            {Array.from({ length: 7 }, (_, index) => {
              const weekStartsOn = language === "en" ? 0 : 1;
              const day = new Intl.DateTimeFormat(locale, { weekday: "short" }).format(new Date(2023, 0, weekStartsOn + index));
              return <span key={day}>{day}</span>;
            })}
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
                  aria-label={new Intl.DateTimeFormat(locale, { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(day)}
                  aria-current={isToday ? "date" : undefined}
                  onClick={() => selectDate(day)}
                >{day.getDate()}</button>
              );
            })}
          </div>
          <div className="findit-calendar-footer">
            <span>{value.from && !value.to ? t("chooseEndDate") : t("selectDateRange")}</span>
            <button type="button" onClick={() => { onChange({}); setOpen(false); }}>{t("clear")}</button>
          </div>
        </div>
      )}
    </div>
  );
}
