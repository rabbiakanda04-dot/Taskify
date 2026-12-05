import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from 'lucide-react';
import {
  addDaysToLocalIso,
  buildLocalMonthGrid,
  formatFriendlyDate,
  formatMonthYear,
  parseLocalIsoDate,
  todayLocalIso,
} from '../lib/utils';

export interface DatePickerDropdownProps {
  value: string; // Canonical YYYY-MM-DD local date
  onChange: (isoDate: string) => void;
  id?: string;
  ariaLabel?: string;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

export function DatePickerDropdown({
  value,
  onChange,
  id,
  ariaLabel = 'Select date',
}: DatePickerDropdownProps) {
  const initialDate = parseLocalIsoDate(value) ?? new Date();
  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(initialDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialDate.getMonth());
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Sync displayed calendar month/year whenever external value changes
  useEffect(() => {
    const parsed = parseLocalIsoDate(value);
    if (parsed) {
      setViewYear(parsed.getFullYear());
      setViewMonth(parsed.getMonth());
    }
  }, [value]);

  // Close popover on outside click or Escape
  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (ev: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const cells = useMemo(() => buildLocalMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const stepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1, 12, 0, 0, 0);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const stepYear = (delta: number) => {
    setViewYear((y) => y + delta);
  };

  const pickDate = (isoDate: string) => {
    onChange(isoDate);
    setOpen(false);
  };

  const today = todayLocalIso();
  const tomorrow = addDaysToLocalIso(today, 1);

  return (
    <div className="datepicker-wrap" ref={containerRef}>
      <button
        id={id}
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        className={`datepicker-trigger ${open ? 'open' : ''}`}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {formatFriendlyDate(value)}
        </span>
        <span className="row" style={{ gap: 6, color: 'var(--text-secondary)', flexShrink: 0 }}>
          <Calendar size={15} />
          <ChevronDown
            size={14}
            style={{
              transform: open ? 'rotate(180deg)' : 'none',
              transition: 'transform 0.15s ease',
            }}
          />
        </span>
      </button>

      {open && (
        <div className="datepicker-popover" role="dialog" aria-label="Calendar date picker">
          <div className="datepicker-header">
            <div className="row" style={{ gap: 2 }}>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                style={{ width: 28, height: 28 }}
                title="Previous year"
                onClick={() => stepYear(-1)}
              >
                <ChevronsLeft size={14} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                style={{ width: 28, height: 28 }}
                title="Previous month"
                onClick={() => stepMonth(-1)}
              >
                <ChevronLeft size={15} />
              </button>
            </div>

            <span className="datepicker-month-label">{formatMonthYear(viewYear, viewMonth)}</span>

            <div className="row" style={{ gap: 2 }}>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                style={{ width: 28, height: 28 }}
                title="Next month"
                onClick={() => stepMonth(1)}
              >
                <ChevronRight size={15} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                style={{ width: 28, height: 28 }}
                title="Next year"
                onClick={() => stepYear(1)}
              >
                <ChevronsRight size={14} />
              </button>
            </div>
          </div>

          <div className="datepicker-weekdays">
            {WEEKDAYS.map((day) => (
              <div key={day}>{day}</div>
            ))}
          </div>

          <div className="datepicker-grid">
            {cells.map((cell) => {
              const isSelected = cell.isoDate === value;
              const classes = [
                'datepicker-day',
                !cell.inCurrentMonth ? 'outside' : '',
                cell.isToday && !isSelected ? 'today' : '',
                isSelected ? 'selected' : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <button
                  key={cell.isoDate}
                  type="button"
                  className={classes}
                  onClick={() => pickDate(cell.isoDate)}
                >
                  {cell.dayNumber}
                </button>
              );
            })}
          </div>

          <div className="datepicker-footer">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ flex: 1 }}
              onClick={() => pickDate(today)}
            >
              Today
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ flex: 1 }}
              onClick={() => pickDate(tomorrow)}
            >
              Tomorrow
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
