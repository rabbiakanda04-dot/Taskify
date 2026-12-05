import { useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Clock,
  Edit3,
  History,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { RescheduleLog, Task } from '../types';
import { getRescheduleLogs } from '../lib/offlineDb';
import {
  daysUntilAutoDelete,
  formatRepeatRuleLabel,
  formatScheduledDisplay,
  formatTimestampDisplay,
} from '../lib/utils';

export interface TaskDetailDrawerProps {
  task: Task | null;
  onClose: () => void;
  onToggleComplete: (task: Task) => void;
  onReschedule: (task: Task) => void;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
  onTestAlarm: (task: Task) => void;
}

export function TaskDetailDrawer({
  task,
  onClose,
  onToggleComplete,
  onReschedule,
  onEdit,
  onDelete,
  onTestAlarm,
}: TaskDetailDrawerProps) {
  const [logs, setLogs] = useState<RescheduleLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  useEffect(() => {
    if (!task) {
      setLogs([]);
      return;
    }
    let active = true;
    setLoadingLogs(true);
    void getRescheduleLogs(task.id)
      .then((rows) => {
        if (active) setLogs(rows);
      })
      .finally(() => {
        if (active) setLoadingLogs(false);
      });
    return () => {
      active = false;
    };
  }, [task]);

  if (!task) return null;

  const isCompleted = task.status === 'completed';
  const remainingDays = isCompleted ? daysUntilAutoDelete(task.completed_at) : null;

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Task Details"
      onClick={onClose}
    >
      <div className="drawer-panel" onClick={(ev) => ev.stopPropagation()}>
        <div className="modal-header">
          <div>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Task Inspector
            </div>
            <h2 style={{ margin: '2px 0 0', fontSize: 17, fontWeight: 800 }}>{task.title}</h2>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ flex: 1 }}>
          {/* Status & Meta Pills */}
          <div className="row-wrap">
            <span className={`pill pill-${task.priority}`}>
              {task.priority.charAt(0).toUpperCase() + task.priority.slice(1)} Priority
            </span>
            <span className="pill">{task.category}</span>
            <span className="pill">Status: {task.status}</span>
            {task.repeat_rule !== 'once' && (
              <span className="pill pill-repeat">
                ↻ {formatRepeatRuleLabel(task.repeat_rule)}
              </span>
            )}
            {remainingDays !== null && (
              <span className="pill pill-teal">Auto-deletes in {remainingDays} days</span>
            )}
          </div>

          {/* Description */}
          <div className="sidebar-card">
            <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)' }}>
              Notes &amp; Description
            </div>
            <div style={{ fontSize: 13.5, color: 'var(--text-primary)', whiteSpace: 'pre-wrap' }}>
              {task.description || 'No description added.'}
            </div>
          </div>

          {/* Schedule Details */}
          <div className="sidebar-card" style={{ gap: 8 }}>
            <div className="row-between" style={{ fontSize: 12.5 }}>
              <span style={{ color: 'var(--text-secondary)' }}>Scheduled For</span>
              <strong>{formatScheduledDisplay(task.scheduled_at)}</strong>
            </div>
            <div className="row-between" style={{ fontSize: 12.5 }}>
              <span style={{ color: 'var(--text-secondary)' }}>Timezone</span>
              <span>{task.timezone_iana}</span>
            </div>
            <div className="row-between" style={{ fontSize: 12.5 }}>
              <span style={{ color: 'var(--text-secondary)' }}>Repeat</span>
              <strong>
                {task.repeat_rule !== 'once'
                  ? `↻ ${formatRepeatRuleLabel(task.repeat_rule)}`
                  : 'Once'}
              </strong>
            </div>
            <div className="row-between" style={{ fontSize: 12.5 }}>
              <span style={{ color: 'var(--text-secondary)' }}>Offline Alarm</span>
              <span>
                {task.reminder_enabled
                  ? task.reminder_offset_minutes > 0
                    ? `${task.reminder_offset_minutes} min before`
                    : 'At scheduled time'
                  : 'Disabled'}
              </span>
            </div>
            {task.snoozed_until && (
              <div className="row-between" style={{ fontSize: 12.5 }}>
                <span style={{ color: 'var(--text-secondary)' }}>Snoozed Until</span>
                <span>{formatTimestampDisplay(task.snoozed_until)}</span>
              </div>
            )}
            <div className="row-between" style={{ fontSize: 12.5 }}>
              <span style={{ color: 'var(--text-secondary)' }}>Last Updated</span>
              <span>{formatTimestampDisplay(task.updated_at)}</span>
            </div>
          </div>

          {/* Quick Action Buttons */}
          <div className="row-wrap">
            <button
              type="button"
              className={`btn btn-sm ${isCompleted ? 'btn-secondary' : 'btn-success'}`}
              onClick={() => onToggleComplete(task)}
            >
              <CheckCircle2 size={14} />
              {isCompleted ? 'Reopen Task' : 'Mark Completed'}
            </button>

            {!isCompleted && (
              <>
                <button
                  type="button"
                  className="btn btn-warning btn-sm"
                  onClick={() => onReschedule(task)}
                >
                  <RotateCcw size={14} />
                  Reschedule
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onTestAlarm(task)}
                >
                  <Bell size={14} />
                  Test Alarm
                </button>
              </>
            )}

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onEdit(task)}
            >
              <Edit3 size={14} />
              Edit
            </button>

            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => onDelete(task)}
            >
              <Trash2 size={14} />
              Delete
            </button>
          </div>

          {/* Chronological Reschedule History Timeline */}
          <div style={{ marginTop: 6 }}>
            <div className="row" style={{ marginBottom: 10 }}>
              <History size={15} style={{ color: 'var(--amber)' }} />
              <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>
                Reschedule History ({logs.length})
              </h3>
            </div>

            {loadingLogs ? (
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>Loading history...</div>
            ) : logs.length === 0 ? (
              <div className="sidebar-card" style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                No reschedules logged yet. Whenever this task is postponed, the reflection reason
                and timestamp trail appear here permanently (until 30 days after completion).
              </div>
            ) : (
              <div className="timeline">
                {logs.map((log) => (
                  <div key={log.id} className="timeline-item">
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: 'var(--text-primary)',
                        marginBottom: 6,
                      }}
                    >
                      “{log.reason}”
                    </div>
                    <div
                      className="row"
                      style={{
                        fontSize: 11.5,
                        color: 'var(--text-secondary)',
                        gap: 6,
                        flexWrap: 'wrap',
                      }}
                    >
                      <Clock size={12} />
                      <span>{formatTimestampDisplay(log.previous_scheduled_at)}</span>
                      <span>→</span>
                      <strong style={{ color: 'var(--amber)' }}>
                        {formatTimestampDisplay(log.new_scheduled_at)}
                      </strong>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                      Logged {formatTimestampDisplay(log.created_at)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
