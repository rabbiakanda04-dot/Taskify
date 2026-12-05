import { useEffect, useState, type FormEvent } from 'react';
import { RotateCcw, X } from 'lucide-react';
import type { Task } from '../types';
import {
  addDaysToLocalIso,
  defaultNextTimeHHmm,
  formatScheduledDisplay,
  localDateTimeToUtcIso,
  todayLocalIso,
} from '../lib/utils';
import { DatePickerDropdown } from './DatePickerDropdown';

export interface RescheduleModalProps {
  task: Task | null;
  onClose: () => void;
  onConfirmReschedule: (taskId: string, newScheduledAtUtc: string, reason: string) => Promise<void>;
}

const REFLECTION_CHIPS = [
  'Unexpected urgent work',
  'Waiting on someone else',
  'Need higher focus / energy',
  'Previous task ran over time',
] as const;

export function RescheduleModal({ task, onClose, onConfirmReschedule }: RescheduleModalProps) {
  const [reason, setReason] = useState('');
  const [newDateIso, setNewDateIso] = useState(todayLocalIso());
  const [newTimeHHmm, setNewTimeHHmm] = useState(defaultNextTimeHHmm());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!task) return;
    setReason('');
    setNewDateIso(todayLocalIso());
    setNewTimeHHmm(defaultNextTimeHHmm());
    setError('');
  }, [task]);

  if (!task) return null;

  const trimmedLen = reason.trim().length;
  const today = todayLocalIso();

  const appendChip = (chip: string) => {
    setReason((prev) => {
      const clean = prev.trim();
      return clean.length === 0 ? `${chip} — ` : `${clean}. ${chip}`;
    });
  };

  const handleSubmit = async (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    setError('');
    if (reason.trim().length < 3) {
      setError('Please write a clear reason (at least 3 characters) before rescheduling.');
      return;
    }
    const utcIso = localDateTimeToUtcIso(newDateIso, newTimeHHmm);
    if (!utcIso) {
      setError('Please check that New Date and Exact Time (HH:mm) are valid.');
      return;
    }

    setSaving(true);
    try {
      await onConfirmReschedule(task.id, utcIso, reason.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reschedule task.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Mindful Reschedule"
      onClick={onClose}
    >
      <div className="modal-panel accent-amber" onClick={(ev) => ev.stopPropagation()}>
        <div className="modal-header amber-bg">
          <div className="row" style={{ gap: 12 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                background: 'var(--amber)',
                color: '#0F131A',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <RotateCcw size={18} strokeWidth={2.5} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>
                Mindful Reschedule (Reason Required)
              </h2>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Log why you can’t do this now and commit to a realistic new time.
              </div>
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            {/* Task Reference */}
            <div className="sidebar-card" style={{ gap: 4 }}>
              <div style={{ fontSize: 14, fontWeight: 700 }}>{task.title}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Previously scheduled: {formatScheduledDisplay(task.scheduled_at)}
              </div>
            </div>

            {/* 1. Mandatory Reason */}
            <div>
              <div className="row-between" style={{ marginBottom: 6 }}>
                <label className="field-label" htmlFor="reschedule-reason" style={{ margin: 0 }}>
                  1. Reason for Delay *
                </label>
                <span
                  style={{
                    fontSize: 11.5,
                    fontWeight: 600,
                    color: trimmedLen >= 3 ? 'var(--emerald)' : 'var(--amber)',
                  }}
                >
                  {trimmedLen} chars (min 3)
                </span>
              </div>

              <textarea
                id="reschedule-reason"
                className="textarea"
                placeholder="Explain honestly why this couldn't be completed now (saved permanently in your reschedule history)..."
                autoFocus
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />

              <div className="row-wrap" style={{ marginTop: 8 }}>
                {REFLECTION_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    className="chip"
                    onClick={() => appendChip(chip)}
                  >
                    + {chip}
                  </button>
                ))}
              </div>
            </div>

            {/* 2. New Target Date & Time */}
            <div>
              <div className="field-label" style={{ marginBottom: 8 }}>
                2. New Target Date &amp; Exact Time *
              </div>

              <div className="grid-2">
                <div>
                  <label className="field-label" htmlFor="reschedule-date">
                    New Date *
                  </label>
                  <DatePickerDropdown
                    id="reschedule-date"
                    value={newDateIso}
                    onChange={setNewDateIso}
                    ariaLabel="New target date"
                  />
                </div>

                <div>
                  <label className="field-label" htmlFor="reschedule-time">
                    Exact Time (24h) *
                  </label>
                  <input
                    id="reschedule-time"
                    type="time"
                    className="input"
                    value={newTimeHHmm}
                    onChange={(e) => setNewTimeHHmm(e.target.value)}
                  />
                </div>
              </div>

              <div className="row-wrap" style={{ marginTop: 10 }}>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Quick commit:</span>
                <button
                  type="button"
                  className="chip"
                  onClick={() => {
                    setNewDateIso(today);
                    setNewTimeHHmm('20:00');
                  }}
                >
                  Today 20:00
                </button>
                <button
                  type="button"
                  className="chip"
                  onClick={() => {
                    setNewDateIso(addDaysToLocalIso(today, 1));
                    setNewTimeHHmm('09:00');
                  }}
                >
                  Tomorrow 09:00
                </button>
                <button
                  type="button"
                  className="chip"
                  onClick={() => {
                    setNewDateIso(addDaysToLocalIso(today, 2));
                    setNewTimeHHmm('10:00');
                  }}
                >
                  In 2 Days 10:00
                </button>
              </div>
            </div>

            {error && <div className="error-box">{error}</div>}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-warning" disabled={saving}>
              <RotateCcw size={15} />
              {saving ? 'Logging...' : 'Log Reason & Reschedule'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
