import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import type { CalendarMode, Task } from '../types';
import {
  addDaysToLocalIso,
  buildLocalMonthGrid,
  buildLocalWeekDays,
  formatFriendlyDate,
  formatMonthYear,
  pad2,
  parseLocalIsoDate,
  todayLocalIso,
  utcIsoToLocalDateIso,
  utcIsoToLocalTimeHHmm,
} from '../lib/utils';

export interface CalendarViewProps {
  tasks: Task[];
  onInspectTask: (task: Task) => void;
  onScheduleAt: (isoDate: string, timeHHmm?: string) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const HOURS = Array.from({ length: 24 }, (_, h) => h);

export function CalendarView({ tasks, onInspectTask, onScheduleAt }: CalendarViewProps) {
  const [mode, setMode] = useState<CalendarMode>('month');
  const [selectedIso, setSelectedIso] = useState<string>(todayLocalIso());

  const anchorDate = useMemo(() => parseLocalIsoDate(selectedIso) ?? new Date(), [selectedIso]);
  const viewYear = anchorDate.getFullYear();
  const viewMonth = anchorDate.getMonth();

  const tasksByDate = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const task of tasks) {
      if (task.deleted_at) continue;
      const iso = utcIsoToLocalDateIso(task.scheduled_at);
      const list = map.get(iso) ?? [];
      list.push(task);
      map.set(iso, list);
    }
    for (const [, list] of map) {
      list.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
    }
    return map;
  }, [tasks]);

  const monthCells = useMemo(() => buildLocalMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const weekCells = useMemo(() => buildLocalWeekDays(selectedIso), [selectedIso]);

  const dayTasksByHour = useMemo(() => {
    const map = new Map<number, Task[]>();
    const list = tasksByDate.get(selectedIso) ?? [];
    for (const task of list) {
      const dt = new Date(task.scheduled_at);
      const hour = Number.isNaN(dt.getTime()) ? 9 : dt.getHours();
      const existing = map.get(hour) ?? [];
      existing.push(task);
      map.set(hour, existing);
    }
    return map;
  }, [tasksByDate, selectedIso]);

  const stepPeriod = (delta: number) => {
    if (mode === 'month') {
      const next = new Date(viewYear, viewMonth + delta, 1, 12, 0, 0, 0);
      setSelectedIso(
        `${next.getFullYear()}-${pad2(next.getMonth() + 1)}-${pad2(next.getDate())}`
      );
    } else if (mode === 'week') {
      setSelectedIso(addDaysToLocalIso(selectedIso, delta * 7));
    } else {
      setSelectedIso(addDaysToLocalIso(selectedIso, delta));
    }
  };

  const headingLabel =
    mode === 'month'
      ? formatMonthYear(viewYear, viewMonth)
      : mode === 'week'
        ? `Week of ${formatFriendlyDate(weekCells[0].isoDate)}`
        : formatFriendlyDate(selectedIso);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Calendar Header */}
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em' }}>
            Calendar
          </h1>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 2 }}>
            Click any date or hour slot to schedule, or click a task chip to inspect.
          </div>
        </div>

        <div className="row-wrap">
          <div className="row" style={{ gap: 4 }}>
            <button
              type="button"
              className="btn btn-secondary btn-icon"
              title="Previous"
              onClick={() => stepPeriod(-1)}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setSelectedIso(todayLocalIso())}
            >
              Today
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-icon"
              title="Next"
              onClick={() => stepPeriod(1)}
            >
              <ChevronRight size={16} />
            </button>
          </div>

          <div
            className="row"
            style={{
              gap: 4,
              padding: 3,
              background: 'var(--bg-card)',
              border: '1px solid var(--border)',
              borderRadius: 10,
            }}
          >
            {(['month', 'week', 'day'] as CalendarMode[]).map((m) => (
              <button
                key={m}
                type="button"
                className={`btn btn-sm ${mode === m ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setMode(m)}
              >
                {m.charAt(0).toUpperCase() + m.slice(1)}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => onScheduleAt(selectedIso)}
          >
            <Plus size={14} />
            Schedule
          </button>
        </div>
      </div>

      {/* Period Title */}
      <div className="row-between">
        <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>{headingLabel}</h2>
        <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
          Selected: {formatFriendlyDate(selectedIso)}
        </span>
      </div>

      {/* MONTH VIEW */}
      {mode === 'month' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="cal-month-grid">
            {WEEKDAYS.map((wd) => (
              <div
                key={wd}
                style={{
                  textAlign: 'center',
                  fontSize: 11.5,
                  fontWeight: 700,
                  color: 'var(--text-muted)',
                  paddingBottom: 4,
                }}
              >
                {wd}
              </div>
            ))}
          </div>

          <div className="cal-month-grid">
            {monthCells.map((cell) => {
              const dayTasks = tasksByDate.get(cell.isoDate) ?? [];
              const isSelected = cell.isoDate === selectedIso;
              const cls = [
                'cal-month-cell',
                !cell.inCurrentMonth ? 'outside' : '',
                cell.isToday ? 'today' : '',
                isSelected ? 'selected' : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <div
                  key={cell.isoDate}
                  className={cls}
                  onClick={() => setSelectedIso(cell.isoDate)}
                >
                  <div className="row-between">
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        color: cell.isToday ? 'var(--accent-teal)' : 'var(--text-primary)',
                      }}
                    >
                      {cell.dayNumber}
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      style={{ width: 22, height: 22 }}
                      title={`Schedule on ${cell.isoDate}`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setSelectedIso(cell.isoDate);
                        onScheduleAt(cell.isoDate);
                      }}
                    >
                      <Plus size={12} />
                    </button>
                  </div>

                  {dayTasks.slice(0, 3).map((task) => (
                    <button
                      key={task.id}
                      type="button"
                      className={`cal-task-chip ${task.priority} ${
                        task.status === 'completed' ? 'completed' : ''
                      }`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onInspectTask(task);
                      }}
                    >
                      {utcIsoToLocalTimeHHmm(task.scheduled_at)} {task.title}
                    </button>
                  ))}

                  {dayTasks.length > 3 && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ height: 22, fontSize: 11, justifyContent: 'flex-start', padding: '0 4px' }}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setSelectedIso(cell.isoDate);
                        setMode('day');
                      }}
                    >
                      +{dayTasks.length - 3} more
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* WEEK VIEW */}
      {mode === 'week' && (
        <div className="cal-week-grid">
          {weekCells.map((cell, idx) => {
            const dayTasks = tasksByDate.get(cell.isoDate) ?? [];
            return (
              <div key={cell.isoDate} className={`cal-week-col ${cell.isToday ? 'today' : ''}`}>
                <div className="row-between" style={{ paddingBottom: 6, borderBottom: '1px solid var(--border)' }}>
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>
                      {WEEKDAYS[idx]}
                    </div>
                    <div
                      style={{
                        fontSize: 16,
                        fontWeight: 800,
                        color: cell.isToday ? 'var(--accent-teal)' : 'var(--text-primary)',
                      }}
                    >
                      {cell.dayNumber}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    style={{ width: 26, height: 26 }}
                    title={`Schedule on ${cell.isoDate}`}
                    onClick={() => onScheduleAt(cell.isoDate)}
                  >
                    <Plus size={14} />
                  </button>
                </div>

                {dayTasks.length === 0 ? (
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', paddingTop: 6 }}>
                    No tasks
                  </div>
                ) : (
                  dayTasks.map((task) => (
                    <button
                      key={task.id}
                      type="button"
                      className={`cal-task-chip ${task.priority} ${
                        task.status === 'completed' ? 'completed' : ''
                      }`}
                      style={{ whiteSpace: 'normal', padding: '7px 8px' }}
                      onClick={() => onInspectTask(task)}
                    >
                      <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginBottom: 2 }}>
                        {utcIsoToLocalTimeHHmm(task.scheduled_at)}
                      </div>
                      <div>{task.title}</div>
                    </button>
                  ))
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 24-HOUR DAY TIME-BLOCK VIEW */}
      {mode === 'day' && (
        <div className="day-timeline">
          {HOURS.map((hour) => {
            const hourLabel = `${pad2(hour)}:00`;
            const slotTasks = dayTasksByHour.get(hour) ?? [];

            return (
              <div key={hour} className="day-hour-row">
                <div className="day-hour-label">{hourLabel}</div>
                <div
                  className="day-hour-slot"
                  title={`Click to schedule at ${hourLabel}`}
                  onClick={() => onScheduleAt(selectedIso, hourLabel)}
                >
                  {slotTasks.length === 0 ? (
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)', opacity: 0.55 }}>
                      Click to block {hourLabel}
                    </span>
                  ) : (
                    slotTasks.map((task) => (
                      <button
                        key={task.id}
                        type="button"
                        className={`cal-task-chip ${task.priority} ${
                          task.status === 'completed' ? 'completed' : ''
                        }`}
                        style={{ width: 'auto', maxWidth: '100%', padding: '6px 11px' }}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onInspectTask(task);
                        }}
                      >
                        <strong>{utcIsoToLocalTimeHHmm(task.scheduled_at)}</strong> — {task.title}
                      </button>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
