import type { AppSettings, Task } from '../types';
import { getRingtoneRecord } from './offlineDb';
import {
  cancelNativeReminder,
  requestNativeOrBrowserNotificationPermission,
  scheduleNativeReminders,
  sendTaskNotification,
} from './nativeNotifications';

let activeAudioEl: HTMLAudioElement | null = null;
let activeObjectUrl: string | null = null;
let activeAudioCtx: AudioContext | null = null;
let synthLoopTimer: number | null = null;

/**
 * Stops any currently playing custom ringtone or Web Audio synthesized chime.
 */
export function stopRingtone(): void {
  if (synthLoopTimer !== null) {
    window.clearInterval(synthLoopTimer);
    synthLoopTimer = null;
  }
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.currentTime = 0;
    } catch {
      // Ignore media pause errors
    }
    activeAudioEl = null;
  }
  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }
  if (activeAudioCtx) {
    void activeAudioCtx.close().catch(() => undefined);
    activeAudioCtx = null;
  }
}

function playSynthesizedChimeOnce(volumePct: number): void {
  const AudioCtxClass =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtxClass) return;

  if (!activeAudioCtx || activeAudioCtx.state === 'closed') {
    activeAudioCtx = new AudioCtxClass();
  }
  const ctx = activeAudioCtx;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined);
  }

  const masterGain = Math.max(0.02, Math.min(1, volumePct / 100)) * 0.25;
  const now = ctx.currentTime;
  const notes = [587.33, 783.99, 1046.5]; // D5 -> G5 -> C6 warm chord arpeggio

  notes.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + idx * 0.14);

    gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
    gain.gain.exponentialRampToValueAtTime(masterGain, now + idx * 0.14 + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.72);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now + idx * 0.14);
    osc.stop(now + idx * 0.14 + 0.75);
  });
}

/**
 * Plays a custom uploaded ringtone from IndexedDB (if provided and available),
 * falling back seamlessly to a pleasant Web Audio API synthesized chime.
 */
export async function playRingtone(
  ringtoneId: string | null | undefined,
  volumePct: number = 80,
  loop: boolean = true
): Promise<void> {
  stopRingtone();
  const clampedVol = Math.max(0, Math.min(100, volumePct));

  if (ringtoneId) {
    try {
      const record = await getRingtoneRecord(ringtoneId);
      if (record && record.blob) {
        const objectUrl = URL.createObjectURL(record.blob);
        const audio = new Audio(objectUrl);
        audio.volume = clampedVol / 100;
        audio.loop = loop;
        activeObjectUrl = objectUrl;
        activeAudioEl = audio;

        audio.onended = () => {
          if (!audio.loop && activeAudioEl === audio) {
            stopRingtone();
          }
        };

        await audio.play();
        return;
      }
    } catch {
      stopRingtone();
      // Fall through to synthesized chime if custom audio playback fails
    }
  }

  try {
    playSynthesizedChimeOnce(clampedVol);
    if (loop) {
      synthLoopTimer = window.setInterval(() => {
        playSynthesizedChimeOnce(clampedVol);
      }, 2400);
    }
  } catch {
    // Autoplay blocked by browser until user interaction; modal still displays visibly
  }
}

export { scheduleNativeReminders };

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  return requestNativeOrBrowserNotificationPermission();
}

function sendBrowserNotification(task: Task): void {
  sendTaskNotification(task);
}

function buildNativeScheduleFingerprint(tasks: Task[], notificationsEnabled: boolean): string {
  const parts = [notificationsEnabled ? '1' : '0'];
  for (const t of tasks) {
    if (t.deleted_at || t.status === 'completed' || !t.reminder_enabled) continue;
    parts.push(
      `${t.id}|${t.scheduled_at}|${t.snoozed_until ?? ''}|${t.reminder_offset_minutes}|${t.title}|${t.priority}`
    );
  }
  return parts.join(';');
}

export interface ReminderEngineOptions {
  getTasks: () => Task[];
  getSettings: () => AppSettings;
  onTaskDue: (task: Task) => void;
}

/**
 * Offline reminder polling engine (every 15 seconds).
 * Fires Browser/Capacitor Notification + triggers the in-app ReminderAlertModal + plays ringtone,
 * and keeps native Capacitor offline OS alarms synchronized when running on Android/iOS.
 */
export class ReminderEngine {
  private timerId: number | null = null;
  private triggeredKeys = new Set<string>();
  private options: ReminderEngineOptions | null = null;
  private lastNativeFingerprint = '';

  start(options: ReminderEngineOptions): void {
    this.stop();
    this.options = options;
    this.checkNow();
    this.timerId = window.setInterval(() => this.checkNow(), 15_000);
  }

  stop(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.options = null;
    this.lastNativeFingerprint = '';
  }

  syncNativeReminders(force: boolean = false): void {
    if (!this.options) return;
    const tasks = this.options.getTasks();
    const settings = this.options.getSettings();
    const fingerprint = buildNativeScheduleFingerprint(tasks, settings.notificationsEnabled);
    if (!force && fingerprint === this.lastNativeFingerprint) {
      return;
    }
    this.lastNativeFingerprint = fingerprint;
    void scheduleNativeReminders(tasks, settings.notificationsEnabled);
  }

  resetTaskTrigger(taskId: string): void {
    for (const key of Array.from(this.triggeredKeys)) {
      if (key.startsWith(`${taskId}|`)) {
        this.triggeredKeys.delete(key);
      }
    }
    this.lastNativeFingerprint = '';
    void cancelNativeReminder(taskId);
  }

  markTaskTriggered(task: Task): void {
    const key = `${task.id}|${task.scheduled_at}|${task.snoozed_until ?? ''}`;
    this.triggeredKeys.add(key);
  }

  triggerManually(task: Task): void {
    if (!this.options) return;
    const settings = this.options.getSettings();
    const ringtoneId = task.ringtone_id ?? settings.defaultRingtoneId;
    if (settings.notificationsEnabled) {
      sendBrowserNotification(task);
    }
    void playRingtone(ringtoneId, settings.ringtoneVolume, settings.ringtoneLoop);
    this.options.onTaskDue(task);
  }

  /**
   * Immediately evaluates all tasks for due reminders without waiting for the
   * 15-second polling interval (e.g. when waking the phone or focusing the tab).
   */
  checkNow(): void {
    if (!this.options) return;
    const tasks = this.options.getTasks();
    const settings = this.options.getSettings();
    this.syncNativeReminders();
    const nowMs = Date.now();
    const maxLookbackMs = 12 * 60 * 60 * 1000; // Don't auto-alarm ancient overdue items from days ago

    for (const task of tasks) {
      if (task.deleted_at || task.status === 'completed' || !task.reminder_enabled) {
        continue;
      }

      let triggerAtMs: number;
      if (task.snoozed_until) {
        const snoozeMs = new Date(task.snoozed_until).getTime();
        if (Number.isNaN(snoozeMs)) continue;
        triggerAtMs = snoozeMs;
      } else {
        const scheduledMs = new Date(task.scheduled_at).getTime();
        if (Number.isNaN(scheduledMs)) continue;
        triggerAtMs = scheduledMs - task.reminder_offset_minutes * 60 * 1000;
      }

      if (nowMs >= triggerAtMs && nowMs - triggerAtMs <= maxLookbackMs) {
        const key = `${task.id}|${task.scheduled_at}|${task.snoozed_until ?? ''}`;
        if (this.triggeredKeys.has(key)) continue;

        this.triggeredKeys.add(key);
        if (settings.notificationsEnabled) {
          sendBrowserNotification(task);
        }
        const ringtoneId = task.ringtone_id ?? settings.defaultRingtoneId;
        void playRingtone(ringtoneId, settings.ringtoneVolume, settings.ringtoneLoop);
        this.options.onTaskDue(task);
        break; // Fire one modal alert at a time cleanly
      }
    }
  }
}
