import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Bell,
  Check,
  Music,
  Play,
  Repeat,
  RotateCcw,
  Square,
  Upload,
  X,
} from 'lucide-react';
import type { Priority, RepeatRule, RingtoneMeta, Task, TaskInput } from '../types';
import { saveRingtoneFile } from '../lib/offlineDb';
import { playRingtone, stopRingtone } from '../lib/reminderEngine';
import {
  addDaysToLocalIso,
  defaultNextTimeHHmm,
  formatRepeatRuleLabel,
  normalizeRepeatRule,
  todayLocalIso,
  utcIsoToLocalDateIso,
  utcIsoToLocalTimeHHmm,
} from '../lib/utils';
import { DatePickerDropdown } from './DatePickerDropdown';

export interface TaskEditorModalProps {
  open: boolean;
  editingTask: Task | null;
  initialDateIso?: string;
  initialTimeHHmm?: string;
  ringtones: RingtoneMeta[];
  defaultRingtoneId: string | null;
  ringtoneVolume: number;
  onClose: () => void;
  onSave: (input: TaskInput, editingTaskId?: string) => Promise<void>;
  onOpenRingtoneManager: () => void;
  onRingtoneUploaded: () => Promise<void>;
}

const CATEGORIES = ['General', 'Focus', 'Work', 'Personal', 'Health', 'Study', 'Planning'] as const;
const REPEAT_OPTIONS: readonly RepeatRule[] = ['once', 'everyday', 'weekdays', 'weekly'] as const;

type SubmitStage = 'idle' | 'scheduling' | 'done';

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

export function TaskEditorModal({
  open,
  editingTask,
  initialDateIso,
  initialTimeHHmm,
  ringtones,
  defaultRingtoneId,
  ringtoneVolume,
  onClose,
  onSave,
  onOpenRingtoneManager,
  onRingtoneUploaded,
}: TaskEditorModalProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dateIso, setDateIso] = useState(todayLocalIso());
  const [timeHHmm, setTimeHHmm] = useState(defaultNextTimeHHmm());
  const [priority, setPriority] = useState<Priority>('medium');
  const [category, setCategory] = useState('General');
  const [repeatRule, setRepeatRule] = useState<RepeatRule>('once');
  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [reminderOffset, setReminderOffset] = useState(0);
  const [ringtoneId, setRingtoneId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [ringtoneError, setRingtoneError] = useState('');
  const [uploadingRingtone, setUploadingRingtone] = useState(false);
  const [previewingAudio, setPreviewingAudio] = useState(false);
  const [submitStage, setSubmitStage] = useState<SubmitStage>('idle');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopRingtone();
    };
  }, []);

  useEffect(() => {
    if (!open) {
      stopRingtone();
      setPreviewingAudio(false);
      setSubmitStage('idle');
      return;
    }
    setError('');
    setRingtoneError('');
    setSubmitStage('idle');
    setPreviewingAudio(false);
    if (editingTask) {
      setTitle(editingTask.title);
      setDescription(editingTask.description);
      setDateIso(utcIsoToLocalDateIso(editingTask.scheduled_at));
      setTimeHHmm(utcIsoToLocalTimeHHmm(editingTask.scheduled_at));
      setPriority(editingTask.priority);
      setCategory(editingTask.category || 'General');
      setRepeatRule(normalizeRepeatRule(editingTask.repeat_rule));
      setReminderEnabled(editingTask.reminder_enabled);
      setReminderOffset(editingTask.reminder_offset_minutes);
      setRingtoneId(editingTask.ringtone_id ?? null);
    } else {
      setTitle('');
      setDescription('');
      setDateIso(initialDateIso || todayLocalIso());
      setTimeHHmm(initialTimeHHmm || defaultNextTimeHHmm());
      setPriority('medium');
      setCategory('General');
      setRepeatRule('once');
      setReminderEnabled(true);
      setReminderOffset(0);
      setRingtoneId(null);
    }
  }, [open, editingTask, initialDateIso, initialTimeHHmm]);

  if (!open) return null;

  const isBusy = submitStage !== 'idle';

  const handleSafeClose = () => {
    if (isBusy) return;
    stopRingtone();
    setPreviewingAudio(false);
    onClose();
  };

  const globalDefaultRingtone = defaultRingtoneId
    ? ringtones.find((rt) => rt.id === defaultRingtoneId) ?? null
    : null;
  const defaultRingtoneLabel = globalDefaultRingtone
    ? globalDefaultRingtone.name
    : 'Built-in Chime';
  const selectedCustomRingtone = ringtoneId
    ? ringtones.find((rt) => rt.id === ringtoneId) ?? null
    : null;

  const handleTogglePreview = async () => {
    if (previewingAudio) {
      stopRingtone();
      setPreviewingAudio(false);
      return;
    }
    const targetId = ringtoneId ?? defaultRingtoneId;
    setPreviewingAudio(true);
    await playRingtone(targetId, ringtoneVolume, false);
  };

  const handleDirectUpload = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;

    setRingtoneError('');
    if (!file.type.startsWith('audio/') && !/\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(file.name)) {
      setRingtoneError('Please choose an audio file (MP3, WAV, OGG, M4A, or AAC).');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setRingtoneError('Please pick an audio file under 15 MB for offline IndexedDB storage.');
      return;
    }

    setUploadingRingtone(true);
    try {
      const savedMeta = await saveRingtoneFile(file);
      await onRingtoneUploaded();
      if (mountedRef.current) {
        stopRingtone();
        setPreviewingAudio(false);
        setRingtoneId(savedMeta.id);
      }
    } catch (err) {
      if (mountedRef.current) {
        setRingtoneError(err instanceof Error ? err.message : 'Unable to save custom audio.');
      }
    } finally {
      if (mountedRef.current) {
        setUploadingRingtone(false);
      }
    }
  };

  const handleSubmit = async (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    if (isBusy) return;

    setError('');
    if (!title.trim()) {
      setError('Please enter a task title.');
      return;
    }
    if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(timeHHmm.trim())) {
      setError('Please enter a valid 24-hour time (HH:mm).');
      return;
    }

    stopRingtone();
    setPreviewingAudio(false);
    setSubmitStage('scheduling');

    try {
      await Promise.all([
        onSave(
          {
            title: title.trim(),
            description: description.trim(),
            dateIso,
            timeHHmm: timeHHmm.trim(),
            priority,
            category: category.trim() || 'General',
            repeat_rule: repeatRule,
            reminder_enabled: reminderEnabled,
            reminder_offset_minutes: reminderOffset,
            ringtone_id: ringtoneId,
          },
          editingTask?.id
        ),
        waitMs(450),
      ]);

      if (!mountedRef.current) return;
      setSubmitStage('done');
      await waitMs(250);

      if (!mountedRef.current) return;
      setSubmitStage('idle');
      onClose();
    } catch (err) {
      if (mountedRef.current) {
        setSubmitStage('idle');
        setError(err instanceof Error ? err.message : 'Unable to save task.');
      }
    }
  };

  const today = todayLocalIso();

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={editingTask ? 'Edit Task' : 'Create Task'}
      onClick={handleSafeClose}
    >
      <div className="modal-panel" onClick={(ev) => ev.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>
              {editingTask ? 'Edit Task' : 'Create Scheduled Task'}
            </h2>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              Saved locally offline immediately and synced when online.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            disabled={isBusy}
            onClick={handleSafeClose}
          >
            <X size={17} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            <div>
              <label className="field-label" htmlFor="task-title-input">
                Task Title *
              </label>
              <input
                id="task-title-input"
                type="text"
                className="input"
                placeholder="e.g., Finalize Q4 architecture review"
                autoFocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div>
              <label className="field-label" htmlFor="task-desc-input">
                Notes / Context
              </label>
              <textarea
                id="task-desc-input"
                className="textarea"
                placeholder="Optional checklist, links, or definition of done..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="grid-2">
              <div>
                <label className="field-label" htmlFor="task-date-picker">
                  Scheduled Date *
                </label>
                <DatePickerDropdown
                  id="task-date-picker"
                  value={dateIso}
                  onChange={setDateIso}
                  ariaLabel="Scheduled Date"
                />
              </div>

              <div>
                <label className="field-label" htmlFor="task-time-input">
                  Exact Time (24h) *
                </label>
                <input
                  id="task-time-input"
                  type="time"
                  className="input"
                  value={timeHHmm}
                  onChange={(e) => setTimeHHmm(e.target.value)}
                />
              </div>
            </div>

            <div className="row-wrap">
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Quick set:</span>
              <button
                type="button"
                className="chip"
                onClick={() => setDateIso(today)}
              >
                Today
              </button>
              <button
                type="button"
                className="chip"
                onClick={() => setDateIso(addDaysToLocalIso(today, 1))}
              >
                Tomorrow
              </button>
              <button
                type="button"
                className="chip"
                onClick={() => {
                  setDateIso(addDaysToLocalIso(today, 1));
                  setTimeHHmm('09:00');
                }}
              >
                Tomorrow 09:00
              </button>
            </div>

            {/* Repeat / Recurrence Selector */}
            <div>
              <span className="field-label">
                <span className="row" style={{ gap: 6 }}>
                  <Repeat size={13} style={{ color: 'var(--accent-teal)' }} />
                  Repeat / Recurrence
                </span>
              </span>
              <div className="repeat-group" role="group" aria-label="Repeat schedule">
                {REPEAT_OPTIONS.map((rule) => {
                  const active = repeatRule === rule;
                  return (
                    <button
                      key={rule}
                      type="button"
                      className={`repeat-pill ${active ? 'active' : ''}`}
                      aria-pressed={active}
                      onClick={() => setRepeatRule(rule)}
                    >
                      {rule !== 'once' && <span aria-hidden="true">↻</span>}
                      {formatRepeatRuleLabel(rule)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="field-label">Priority</span>
              <div className="priority-group">
                {(['low', 'medium', 'high'] as Priority[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`priority-pill ${priority === p ? `selected-${p}` : ''}`}
                    onClick={() => setPriority(p)}
                  >
                    {p.charAt(0).toUpperCase() + p.slice(1)}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid-2">
              <div>
                <label className="field-label" htmlFor="task-category-input">
                  Category
                </label>
                <input
                  id="task-category-input"
                  list="taskify-categories"
                  className="input"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                />
                <datalist id="taskify-categories">
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="field-label" htmlFor="task-offset-select">
                  Offline Alarm Offset
                </label>
                <select
                  id="task-offset-select"
                  className="select"
                  disabled={!reminderEnabled}
                  value={reminderOffset}
                  onChange={(e) => setReminderOffset(Number(e.target.value))}
                >
                  <option value={0}>At exact scheduled time</option>
                  <option value={5}>5 minutes before</option>
                  <option value={10}>10 minutes before</option>
                  <option value={15}>15 minutes before</option>
                  <option value={30}>30 minutes before</option>
                  <option value={60}>1 hour before</option>
                </select>
              </div>
            </div>

            {/* Offline Alarm & Per-Task Ringtone Picker */}
            <div className="sidebar-card">
              <div className="row-between">
                <label
                  className="row"
                  style={{ fontSize: 13, fontWeight: 600, cursor: 'pointer', gap: 8 }}
                >
                  <input
                    type="checkbox"
                    checked={reminderEnabled}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      setReminderEnabled(enabled);
                      if (!enabled && previewingAudio) {
                        stopRingtone();
                        setPreviewingAudio(false);
                      }
                    }}
                    style={{ accentColor: 'var(--accent)', width: 16, height: 16 }}
                  />
                  <Bell size={14} style={{ color: 'var(--accent-teal)' }} />
                  Enable Offline Reminder Alarm
                </label>

                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    stopRingtone();
                    setPreviewingAudio(false);
                    onOpenRingtoneManager();
                  }}
                >
                  <Music size={13} />
                  Manage Ringtones
                </button>
              </div>

              {reminderEnabled && (
                <div>
                  <label className="field-label" htmlFor="task-ringtone-select">
                    Task Alarm Ringtone
                  </label>

                  <div className="ringtone-status-row" style={{ marginBottom: 8 }}>
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {ringtoneId === null ? (
                        <>
                          <strong>Default:</strong> {defaultRingtoneLabel}
                        </>
                      ) : (
                        <>
                          <strong>Custom:</strong>{' '}
                          {selectedCustomRingtone?.name ?? 'Custom Audio'}
                        </>
                      )}
                    </span>
                    <span className="pill" style={{ flexShrink: 0 }}>
                      {ringtoneId === null ? 'Global Default' : 'Per-Task'}
                    </span>
                  </div>

                  <select
                    id="task-ringtone-select"
                    className="select"
                    value={ringtoneId ?? ''}
                    onChange={(e) => {
                      if (previewingAudio) {
                        stopRingtone();
                        setPreviewingAudio(false);
                      }
                      setRingtoneId(e.target.value || null);
                    }}
                  >
                    <option value="">Default: {defaultRingtoneLabel}</option>
                    {ringtones.map((rt) => (
                      <option key={rt.id} value={rt.id}>
                        {rt.name}
                      </option>
                    ))}
                  </select>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac"
                    style={{ display: 'none' }}
                    onChange={(e) => void handleDirectUpload(e)}
                  />

                  <div className="ringtone-inline-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={uploadingRingtone}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload size={13} />
                      {uploadingRingtone ? 'Uploading...' : 'Upload Audio'}
                    </button>

                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void handleTogglePreview()}
                    >
                      {previewingAudio ? <Square size={12} /> : <Play size={12} />}
                      {previewingAudio ? 'Stop' : 'Preview'}
                    </button>

                    {ringtoneId !== null && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          if (previewingAudio) {
                            stopRingtone();
                            setPreviewingAudio(false);
                          }
                          setRingtoneId(null);
                        }}
                      >
                        <RotateCcw size={12} />
                        Use Default
                      </button>
                    )}
                  </div>

                  {ringtoneError && (
                    <div className="error-box" style={{ marginTop: 8 }}>
                      {ringtoneError}
                    </div>
                  )}
                </div>
              )}
            </div>

            {error && <div className="error-box">{error}</div>}
          </div>

          <div className="modal-footer">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={isBusy}
              onClick={handleSafeClose}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={isBusy}>
              {isBusy ? 'Scheduling...' : editingTask ? 'Save Changes' : 'Create Task'}
            </button>
          </div>
        </form>

        {/* Animated Task Creation / Scheduling Overlay */}
        {submitStage !== 'idle' && (
          <div className="modal-loading-overlay" role="status" aria-live="polite">
            {submitStage === 'scheduling' ? (
              <>
                <div className="dual-ring-spinner" aria-hidden="true">
                  <div className="dual-ring-outer" />
                  <div className="dual-ring-inner" />
                </div>
                <div>
                  <div className="loading-title">Scheduling task &amp; alarm...</div>
                  <div className="loading-sub">
                    Saving offline &amp; arming your reminder schedule
                  </div>
                </div>
                <div className="loading-progress-track">
                  <div className="loading-progress-bar" />
                </div>
              </>
            ) : (
              <>
                <div className="loading-check-circle" aria-hidden="true">
                  <Check size={30} strokeWidth={3} />
                </div>
                <div>
                  <div className="loading-title">Task Scheduled!</div>
                  <div className="loading-sub">Your task &amp; alarm are ready.</div>
                </div>
                <div className="loading-progress-track">
                  <div className="loading-progress-bar complete" />
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
