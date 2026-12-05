import type { Task } from '../types';
import { formatScheduledDisplay } from './utils';

type CapacitorPermissionState = 'prompt' | 'prompt-with-rationale' | 'granted' | 'denied';

export type NativeAlarmAction = 'open' | 'complete' | 'snooze15';

interface CapacitorLocalNotificationSchedule {
  at: Date;
  allowWhileIdle?: boolean;
}

interface CapacitorNotificationChannel {
  id: string;
  name: string;
  description?: string;
  importance?: 1 | 2 | 3 | 4 | 5;
  visibility?: -1 | 0 | 1;
  sound?: string;
  vibration?: boolean;
  lights?: boolean;
  lightColor?: string;
}

interface CapacitorNotificationAction {
  id: string;
  title: string;
  requiresAuthentication?: boolean;
  foreground?: boolean;
  destructive?: boolean;
  input?: boolean;
}

interface CapacitorNotificationActionType {
  id: string;
  actions: CapacitorNotificationAction[];
}

interface CapacitorLocalNotificationSchema {
  id: number;
  title: string;
  body: string;
  schedule?: CapacitorLocalNotificationSchedule;
  channelId?: string;
  actionTypeId?: string;
  sound?: string;
  ongoing?: boolean;
  autoCancel?: boolean;
  iconColor?: string;
  extra?: Record<string, unknown>;
}

interface CapacitorPluginListenerHandle {
  remove(): Promise<void>;
}

interface CapacitorLocalNotificationActionPerformed {
  actionId?: string;
  notification?: {
    id?: number;
    extra?: Record<string, unknown>;
  };
}

interface CapacitorLocalNotificationsPlugin {
  checkPermissions(): Promise<{ display: CapacitorPermissionState }>;
  requestPermissions(): Promise<{ display: CapacitorPermissionState }>;
  getPending(): Promise<{ notifications: Array<{ id: number }> }>;
  cancel(options: { notifications: Array<{ id: number }> }): Promise<void>;
  schedule(options: {
    notifications: CapacitorLocalNotificationSchema[];
  }): Promise<{ notifications: Array<{ id: number }> }>;
  createChannel?: (channel: CapacitorNotificationChannel) => Promise<void>;
  registerActionTypes?: (options: {
    types: CapacitorNotificationActionType[];
  }) => Promise<void>;
  addListener?: (
    eventName: 'localNotificationActionPerformed',
    listenerFunc: (event: CapacitorLocalNotificationActionPerformed) => void
  ) => Promise<CapacitorPluginListenerHandle>;
}

interface ExtendedNotificationAction {
  action: string;
  title: string;
}

interface ExtendedNotificationOptions extends NotificationOptions {
  renotify?: boolean;
  vibrate?: number[];
  actions?: ExtendedNotificationAction[];
}

interface CapacitorRuntime {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    LocalNotifications?: CapacitorLocalNotificationsPlugin;
  };
}

const MAX_SCHEDULED_NATIVE_ALARMS = 60;
const TASKIFY_NOTIFICATION_COLOR = '#4F46E5';
const ANDROID_ALARM_CHANNEL_ID = 'taskify_alarms_v2';
const ANDROID_ALARM_SOUND = 'taskify_alarm.wav';
const ANDROID_ALARM_ACTION_TYPE_ID = 'TASKIFY_ALARM_ACTIONS';

let androidAlarmChannelReady = false;
let androidAlarmChannelInitPromise: Promise<void> | null = null;

/**
 * Idempotently configures the high-priority Android Lock-Screen Alarm channel
 * and interactive notification action buttons once per session.
 */
async function ensureAndroidAlarmChannel(
  nativePlugin: CapacitorLocalNotificationsPlugin
): Promise<void> {
  if (androidAlarmChannelReady) return;
  if (androidAlarmChannelInitPromise) {
    await androidAlarmChannelInitPromise;
    return;
  }

  androidAlarmChannelInitPromise = (async () => {
    if (typeof nativePlugin.createChannel === 'function') {
      try {
        await nativePlugin.createChannel({
          id: ANDROID_ALARM_CHANNEL_ID,
          name: 'Taskify Task Alarms',
          description:
            'Loud offline task alarms that ring out loud even when your phone is locked.',
          importance: 5,
          visibility: 1,
          sound: ANDROID_ALARM_SOUND,
          vibration: true,
          lights: true,
          lightColor: TASKIFY_NOTIFICATION_COLOR,
        });
      } catch {
        // Ignore on platforms where Android notification channels are unsupported
      }
    }

    if (typeof nativePlugin.registerActionTypes === 'function') {
      try {
        await nativePlugin.registerActionTypes({
          types: [
            {
              id: ANDROID_ALARM_ACTION_TYPE_ID,
              actions: [
                { id: 'complete', title: 'Mark Done' },
                { id: 'snooze15', title: 'Snooze 15m' },
                { id: 'open', title: 'Snooze / Reschedule', foreground: true },
              ],
            },
          ],
        });
      } catch {
        // Ignore if native action type registration is unsupported on this runtime
      }
    }

    androidAlarmChannelReady = true;
  })();

  try {
    await androidAlarmChannelInitPromise;
  } finally {
    androidAlarmChannelInitPromise = null;
  }
}

function resolveNativeAlarmAction(actionId: string | undefined): NativeAlarmAction {
  if (actionId === 'complete') return 'complete';
  if (actionId === 'snooze15') return 'snooze15';
  return 'open';
}

function getCapacitorRuntime(): CapacitorRuntime | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { Capacitor?: CapacitorRuntime }).Capacitor;
}

/**
 * Returns true when running inside a native Capacitor Android/iOS shell.
 */
export function isCapacitorNative(): boolean {
  return Boolean(getCapacitorRuntime()?.isNativePlatform?.());
}

/**
 * Safely retrieves the Capacitor LocalNotifications plugin at runtime without
 * breaking browser-only Vite builds where native plugins are inactive.
 */
async function getNativeLocalNotificationsPlugin(): Promise<CapacitorLocalNotificationsPlugin | null> {
  if (!isCapacitorNative()) return null;

  const bridgePlugin = getCapacitorRuntime()?.Plugins?.LocalNotifications;
  if (bridgePlugin && typeof bridgePlugin.schedule === 'function') {
    return bridgePlugin;
  }

  try {
    const moduleName: string = '@capacitor/local-notifications';
    const mod = (await import(/* @vite-ignore */ moduleName)) as {
      LocalNotifications?: CapacitorLocalNotificationsPlugin;
    };
    if (mod.LocalNotifications && typeof mod.LocalNotifications.schedule === 'function') {
      return mod.LocalNotifications;
    }
  } catch {
    // Plugin unavailable in current runtime; caller falls back cleanly
  }

  return null;
}

/**
 * Converts a Task UUID into a deterministic positive 31-bit integer ID
 * required by Android NotificationManager and iOS UNUserNotificationCenter.
 */
export function taskIdToNotificationId(taskId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < taskId.length; i += 1) {
    hash ^= taskId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const positive = hash & 0x7fffffff;
  return positive === 0 ? 1 : positive;
}

function computeTaskTriggerMs(task: Task): number | null {
  if (task.snoozed_until) {
    const snoozeMs = new Date(task.snoozed_until).getTime();
    return Number.isNaN(snoozeMs) ? null : snoozeMs;
  }
  const scheduledMs = new Date(task.scheduled_at).getTime();
  if (Number.isNaN(scheduledMs)) return null;
  return scheduledMs - task.reminder_offset_minutes * 60 * 1000;
}

function buildNotificationBody(task: Task): string {
  return `Scheduled for ${formatScheduledDisplay(task.scheduled_at)} • Priority: ${task.priority.toUpperCase()}`;
}

/**
 * Requests notification permission via Capacitor LocalNotifications on native
 * mobile devices, falling back cleanly to the Web Notification API in browsers.
 */
export async function requestNativeOrBrowserNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  const nativePlugin = await getNativeLocalNotificationsPlugin();
  if (nativePlugin) {
    try {
      const current = await nativePlugin.checkPermissions();
      if (current.display === 'granted') return 'granted';
      const requested = await nativePlugin.requestPermissions();
      if (requested.display === 'granted') return 'granted';
      if (requested.display === 'denied') return 'denied';
      return 'default';
    } catch {
      return 'denied';
    }
  }

  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/**
 * Synchronizes all upcoming offline task alarms with the native OS alarm
 * scheduler on Capacitor Android/iOS. Safely no-ops in web browsers.
 */
export async function scheduleNativeReminders(
  tasks: Task[],
  notificationsEnabled: boolean = true
): Promise<void> {
  const nativePlugin = await getNativeLocalNotificationsPlugin();
  if (!nativePlugin) return;

  try {
    const pending = await nativePlugin.getPending();
    if (pending.notifications.length > 0) {
      await nativePlugin.cancel({
        notifications: pending.notifications.map((item) => ({ id: item.id })),
      });
    }

    if (!notificationsEnabled) {
      return;
    }

    const perm = await nativePlugin.checkPermissions();
    if (perm.display !== 'granted') {
      const req = await nativePlugin.requestPermissions();
      if (req.display !== 'granted') {
        return;
      }
    }

    await ensureAndroidAlarmChannel(nativePlugin);

    const nowMs = Date.now();
    const upcoming: Array<{ task: Task; triggerAtMs: number }> = [];

    for (const task of tasks) {
      if (task.deleted_at || task.status === 'completed' || !task.reminder_enabled) {
        continue;
      }
      const triggerAtMs = computeTaskTriggerMs(task);
      if (triggerAtMs !== null && triggerAtMs > nowMs + 1000) {
        upcoming.push({ task, triggerAtMs });
      }
    }

    if (upcoming.length === 0) {
      return;
    }

    upcoming.sort((a, b) => a.triggerAtMs - b.triggerAtMs);
    const batch = upcoming.slice(0, MAX_SCHEDULED_NATIVE_ALARMS);

    const notifications: CapacitorLocalNotificationSchema[] = batch.map(
      ({ task, triggerAtMs }) => ({
        id: taskIdToNotificationId(task.id),
        title: `Taskify Reminder: ${task.title}`,
        body: buildNotificationBody(task),
        channelId: ANDROID_ALARM_CHANNEL_ID,
        actionTypeId: ANDROID_ALARM_ACTION_TYPE_ID,
        sound: ANDROID_ALARM_SOUND,
        autoCancel: true,
        schedule: {
          at: new Date(triggerAtMs),
          allowWhileIdle: true,
        },
        iconColor: TASKIFY_NOTIFICATION_COLOR,
        extra: {
          taskId: task.id,
        },
      })
    );

    await nativePlugin.schedule({ notifications });
  } catch {
    // Never interrupt foreground task execution if native alarm scheduling fails
  }
}

/**
 * Cancels a single task's scheduled native notification on Capacitor Android/iOS.
 */
export async function cancelNativeReminder(taskId: string): Promise<void> {
  const nativePlugin = await getNativeLocalNotificationsPlugin();
  if (!nativePlugin) return;

  try {
    await nativePlugin.cancel({
      notifications: [{ id: taskIdToNotificationId(taskId) }],
    });
  } catch {
    // Ignore native cancel errors for notifications that are not currently scheduled
  }
}

function showFallbackBrowserNotification(task: Task): void {
  try {
    const notification = new Notification(`Taskify Reminder: ${task.title}`, {
      body: buildNotificationBody(task),
      tag: `taskify-reminder-${task.id}`,
      icon: '/icon-192.png',
      requireInteraction: true,
      data: { taskId: task.id },
    });
    notification.onclick = () => {
      window.focus();
      notification.close();
      window.dispatchEvent(
        new CustomEvent('taskify-alarm-action', {
          detail: { taskId: task.id, action: 'open' },
        })
      );
    };
  } catch {
    // Ignore notification display errors on restricted browsers
  }
}

/**
 * Registers a listener for native Capacitor Android/iOS notification taps and
 * lock-screen action buttons ('complete', 'snooze15', or 'open').
 * Returns a cleanup function and safely no-ops in standard web browsers.
 */
export function registerNativeNotificationTapListener(
  onTaskAlarmAction: (taskId: string, action: NativeAlarmAction) => void
): () => void {
  if (!isCapacitorNative()) {
    return () => undefined;
  }

  let disposed = false;
  let listenerHandle: CapacitorPluginListenerHandle | null = null;

  void (async () => {
    const nativePlugin = await getNativeLocalNotificationsPlugin();
    if (disposed || !nativePlugin || typeof nativePlugin.addListener !== 'function') {
      return;
    }
    try {
      await ensureAndroidAlarmChannel(nativePlugin);
      if (disposed) return;

      const handle = await nativePlugin.addListener(
        'localNotificationActionPerformed',
        (event) => {
          if (disposed) return;
          const rawTaskId = event?.notification?.extra?.taskId;
          if (typeof rawTaskId === 'string' && rawTaskId.trim().length > 0) {
            const action = resolveNativeAlarmAction(event?.actionId);
            onTaskAlarmAction(rawTaskId, action);
          }
        }
      );
      if (disposed) {
        await handle.remove().catch(() => undefined);
      } else {
        listenerHandle = handle;
      }
    } catch {
      // Ignore native listener registration errors
    }
  })();

  return () => {
    disposed = true;
    if (listenerHandle) {
      const handleToRemove = listenerHandle;
      listenerHandle = null;
      void handleToRemove.remove().catch(() => undefined);
    }
  };
}

/**
 * Displays an immediate notification via Capacitor LocalNotifications when
 * running natively, or prefers ServiceWorkerRegistration.showNotification()
 * with interactive actions on web/PWA (falling back cleanly to Notification).
 */
export function sendTaskNotification(task: Task): void {
  if (isCapacitorNative()) {
    void (async () => {
      const nativePlugin = await getNativeLocalNotificationsPlugin();
      if (!nativePlugin) return;
      try {
        const perm = await nativePlugin.checkPermissions();
        if (perm.display !== 'granted') return;
        await ensureAndroidAlarmChannel(nativePlugin);
        await nativePlugin.schedule({
          notifications: [
            {
              id: taskIdToNotificationId(task.id),
              title: `Taskify Reminder: ${task.title}`,
              body: buildNotificationBody(task),
              channelId: ANDROID_ALARM_CHANNEL_ID,
              actionTypeId: ANDROID_ALARM_ACTION_TYPE_ID,
              sound: ANDROID_ALARM_SOUND,
              autoCancel: true,
              schedule: {
                at: new Date(Date.now() + 500),
                allowWhileIdle: true,
              },
              iconColor: TASKIFY_NOTIFICATION_COLOR,
              extra: {
                taskId: task.id,
              },
            },
          ],
        });
      } catch {
        // Ignore native immediate notification errors
      }
    })();
    return;
  }

  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const title = `Taskify Reminder: ${task.title}`;
  const swOptions: ExtendedNotificationOptions = {
    body: buildNotificationBody(task),
    tag: `taskify-reminder-${task.id}`,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    requireInteraction: true,
    renotify: true,
    vibrate: [300, 150, 300, 150, 300],
    data: { taskId: task.id },
    actions: [
      { action: 'open', title: 'Snooze / Reschedule' },
      { action: 'complete', title: 'Mark Done' },
    ],
  };

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    void (async () => {
      try {
        const existingReg = await navigator.serviceWorker.getRegistration();
        if (!existingReg) {
          showFallbackBrowserNotification(task);
          return;
        }
        const reg = await navigator.serviceWorker.ready;
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(title, swOptions);
          return;
        }
      } catch {
        // Fall back to standard Notification API if Service Worker is unavailable
      }
      showFallbackBrowserNotification(task);
    })();
    return;
  }

  showFallbackBrowserNotification(task);
}
