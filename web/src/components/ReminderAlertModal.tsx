import { useEffect, useState } from 'react';
import {
  Bell,
  CalendarClock,
  CheckCircle2,
  Clock,
  RotateCcw,
  VolumeX,
  X,
} from 'lucide-react';
import type { Task } from '../types';
import {
  dateToLocalIso,
  formatRepeatRuleLabel,
  formatScheduledDisplay,
  localDateTimeToUtcIso,
  pad2,
} from '../lib/utils';
import { DatePickerDropdown } from './DatePickerDropdown';

export interface ReminderAlertModalProps {
  task: Task | null;
  onComplete: (task: Task) => void;
  onReschedule: (task: Task) => void;
  onSnoozeUntil: (task: Task, snoozeUntilUtc: string, displayLabel: string) => void;
  onMuteSound: () => void;
  onDismiss: () => void;
}

type SnoozePreset = '10m' | '30m' | '1h' | 'custom';

function computeFutureLocalDateTime(offsetMinutes: number): {
  dateIso: string;
  timeHHmm: string;
} {
  const target = new Date(Date.now() + offsetMinutes * 60 * 1000);
  // Round seconds up to the next minute if seconds > 0 so exact HH:mm is always in the future
  if (target.getSeconds() > 0 || target.getMilliseconds() > 0) {
    target.setMinutes(target.getMinutes() + 1, 0, 0);
  }
  return {
    dateIso: dateToLocalIso(target),
    timeHHmm: `${pad2(target.getHours())}:${pad2(target.getMinutes())}`,
  };
}

export function ReminderAlertModal({
  task,
  onComplete,
  onReschedule,
  onSnoozeUntil,
  onMuteSound,
  onDismiss,
}: ReminderAlertModalProps) {
  const [selectedPreset, setSelectedPreset] = useState<SnoozePreset | null>(null);
  const [snoozeDateIso, setSnoozeDateIso] = useState('');
  const [snoozeTimeHHmm, setSnoozeTimeHHmm] = useState('');
  const [snoozeError, setSnoozeError] = useState('');

  useEffect(() => {
    setSelectedPreset(null);
    setSnoozeDateIso('');
    setSnoozeTimeHHmm('');
    setSnoozeError('');
  }, [task?.id]);

  if (!task) return null;

  const selectOffsetPreset = (preset: '10m' | '30m' | '1h', minutes: number) => {
    const next = computeFutureLocalDateTime(minutes);
    setSelectedPreset(preset);
    setSnoozeDateIso(next.dateIso);
    setSnoozeTimeHHmm(next.timeHHmm);
    setSnoozeError('');
  };

  const selectCustomPreset = () => {
    setSelectedPreset('custom');
    if (!snoozeDateIso || !snoozeTimeHHmm) {
      const next = computeFutureLocalDateTime(15);
      setSnoozeDateIso(next.dateIso);
      setSnoozeTimeHHmm(next.timeHHmm);
    }
    setSnoozeError('');
  };

  const candidateUtcIso =
    selectedPreset !== null && snoozeDateIso && snoozeTimeHHmm
      ? localDateTimeToUtcIso(snoozeDateIso, snoozeTimeHHmm)
      : null;

  const formattedSnoozeTime = candidateUtcIso ? formatScheduledDisplay(candidateUtcIso) : null;

  const handleConfirmSnooze = () => {
    setSnoozeError('');
    if (!candidateUtcIso || !formattedSnoozeTime) {
      setSnoozeError('Please select a valid snooze date and 24-hour time (HH:mm).');
      return;
    }
    if (new Date(candidateUtcIso).getTime() <= Date.now()) {
      setSnoozeError('Please pick a snooze time in the future.');
      return;
    }
    onSnoozeUntil(task, candidateUtcIso, formattedSnoozeTime);
  };

  return (
    <div
      className="modal-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-label="Task Reminder Alert"
    >
      <div className="modal-panel accent-coral">
        <div className="modal-header coral-bg">
          <div className="row" style={{ gap: 12 }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 11,
                background: 'var(--coral)',
                color: '#FFFFFF',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Bell size={19} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 800 }}>Task Reminder Due!</h2>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Scheduled for {formatScheduledDisplay(task.scheduled_at)}
              </div>
            </div>
          </div>

          <button type="button" className="btn btn-ghost btn-icon" onClick={onDismiss}>
            <X size={17} />
          </button>
        </div>

        <div className="modal-body">
          <div className="sidebar-card">
            <div className="row-between" style={{ gap: 8 }}>
              <span style={{ fontSize: 16, fontWeight: 800 }}>{task.title}</span>
              <span className={`pill pill-${task.priority}`}>
                {task.priority.toUpperCase()}
              </span>
            </div>
            {task.description && (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{task.description}</div>
            )}
            <div className="row-wrap">
              <span className="pill">{task.category}</span>
              {task.repeat_rule !== 'once' && (
                <span className="pill pill-repeat">
                  ↻ {formatRepeatRuleLabel(task.repeat_rule)}
                </span>
              )}
              {task.reschedule_count > 0 && (
                <span className="pill pill-rescheduled">
                  Rescheduled ×{task.reschedule_count}
                </span>
              )}
            </div>
          </div>

          <div className="grid-2">
            <button
              type="button"
              className="btn btn-success btn-lg"
              onClick={() => onComplete(task)}
            >
              <CheckCircle2 size={17} />
              Mark Completed
            </button>

            <button
              type="button"
              className="btn btn-warning btn-lg"
              onClick={() => onReschedule(task)}
            >
              <RotateCcw size={17} />
              Reschedule w/ Reason
            </button>
          </div>

          {/* Snooze Reminder + Inline Confirmation Panel */}
          <div>
            <div className="field-label">Snooze Reminder (Confirm Exact Time)</div>
            <div className="snooze-preset-grid">
              <button
                type="button"
                className={`snooze-preset-btn ${selectedPreset === '10m' ? 'active' : ''}`}
                aria-pressed={selectedPreset === '10m'}
                onClick={() => selectOffsetPreset('10m', 10)}
              >
                <Clock size={13} />
                +10m
              </button>
              <button
                type="button"
                className={`snooze-preset-btn ${selectedPreset === '30m' ? 'active' : ''}`}
                aria-pressed={selectedPreset === '30m'}
                onClick={() => selectOffsetPreset('30m', 30)}
              >
                <Clock size={13} />
                +30m
              </button>
              <button
                type="button"
                className={`snooze-preset-btn ${selectedPreset === '1h' ? 'active' : ''}`}
                aria-pressed={selectedPreset === '1h'}
                onClick={() => selectOffsetPreset('1h', 60)}
              >
                <Clock size={13} />
                +1h
              </button>
              <button
                type="button"
                className={`snooze-preset-btn ${selectedPreset === 'custom' ? 'active' : ''}`}
                aria-pressed={selectedPreset === 'custom'}
                onClick={selectCustomPreset}
              >
                <CalendarClock size={13} />
                Custom Time
              </button>
            </div>

            {selectedPreset !== null && (
              <div className="snooze-confirm-panel">
                <div className="grid-2">
                  <div>
                    <label className="field-label" htmlFor="snooze-date-picker">
                      Snooze Date
                    </label>
                    <DatePickerDropdown
                      id="snooze-date-picker"
                      value={snoozeDateIso}
                      onChange={(iso) => {
                        setSnoozeDateIso(iso);
                        setSelectedPreset('custom');
                        setSnoozeError('');
                      }}
                      ariaLabel="Snooze Date"
                    />
                  </div>

                  <div>
                    <label className="field-label" htmlFor="snooze-time-input">
                      Exact Time (24h)
                    </label>
                    <input
                      id="snooze-time-input"
                      type="time"
                      className="input"
                      value={snoozeTimeHHmm}
                      onChange={(e) => {
                        setSnoozeTimeHHmm(e.target.value);
                        setSelectedPreset('custom');
                        setSnoozeError('');
                      }}
                    />
                  </div>
                </div>

                {formattedSnoozeTime && (
                  <div className="snooze-readout">
                    <Bell size={14} style={{ color: 'var(--accent-teal)', flexShrink: 0 }} />
                    <span>
                      Alarm will ring again at <strong>{formattedSnoozeTime}</strong>
                    </span>
                  </div>
                )}

                {snoozeError && <div className="error-box">{snoozeError}</div>}

                <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setSelectedPreset(null);
                      setSnoozeError('');
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleConfirmSnooze}
                  >
                    <Clock size={13} />
                    Confirm Snooze
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          <button type="button" className="btn btn-secondary" onClick={onMuteSound}>
            <VolumeX size={15} />
            Mute Sound
          </button>
          <button type="button" className="btn btn-ghost" onClick={onDismiss}>
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}
