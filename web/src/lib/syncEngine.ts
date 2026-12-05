import type { RescheduleLog, SupabaseTaskRow, SyncResult, Task } from '../types';
import {
  getPendingSyncQueue,
  getRescheduleLogById,
  getTaskById,
  mergeRemoteRescheduleLogs,
  mergeRemoteTasks,
  purgeExpiredCompletedTasks,
  removeSyncQueueItems,
  setMeta,
} from './offlineDb';
import { getSupabaseClient, isSupabaseConfigured } from './supabase';
import { normalizeRepeatRule, nowUtcIso } from './utils';

/**
 * Strips local-only properties (e.g. `ringtone_id`) and enforces Supabase schema invariants
 * so PostgREST upserts never fail CHECK constraints or unknown-column validation.
 */
export function toSupabaseTaskRow(task: Task, cloudUserId: string): SupabaseTaskRow {
  const isCompleted = task.status === 'completed';
  const completedAt = isCompleted ? (task.completed_at ?? task.updated_at) : null;

  return {
    id: task.id,
    user_id: cloudUserId,
    title: task.title.trim() || 'Untitled Task',
    description: task.description ?? '',
    scheduled_at: task.scheduled_at,
    timezone_iana: task.timezone_iana || 'UTC',
    priority: task.priority,
    category: task.category || 'General',
    status: task.status,
    reminder_enabled: Boolean(task.reminder_enabled),
    reminder_offset_minutes: Math.max(0, Math.floor(task.reminder_offset_minutes || 0)),
    repeat_rule: normalizeRepeatRule(task.repeat_rule),
    snoozed_until: task.snoozed_until ?? null,
    reschedule_count: Math.max(0, Math.floor(task.reschedule_count || 0)),
    completed_at: completedAt,
    deleted_at: task.deleted_at ?? null,
    version: Math.max(1, Math.floor(task.version || 1)),
    created_at: task.created_at,
    updated_at: task.updated_at,
  };
}

let inFlightSync: Promise<SyncResult> | null = null;

/**
 * Offline-First Bidirectional Supabase Sync:
 * 1. Runs local 30-day post-completion purge.
 * 2. Pushes pending `sync_queue` upserts/soft-deletes for `tasks` & `reschedule_logs`.
 * 3. Invokes `purge_my_expired_completed_tasks` RPC server-side (best-effort).
 * 4. Pulls remote `tasks` & `reschedule_logs`, merging tasks via LWW (`updated_at`)
 *    with anti-resurrection for completed tasks > 30 days old, and logs append-only.
 */
export async function syncWithSupabase(userId: string): Promise<SyncResult> {
  if (inFlightSync) {
    return inFlightSync;
  }

  inFlightSync = runSyncInternal(userId).finally(() => {
    inFlightSync = null;
  });

  return inFlightSync;
}

async function runSyncInternal(userId: string): Promise<SyncResult> {
  const purgedLocal = await purgeExpiredCompletedTasks(userId);
  const now = nowUtcIso();

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      pushedTasks: 0,
      pushedLogs: 0,
      pulledTasks: 0,
      pulledLogs: 0,
      purgedLocal,
      syncedAt: now,
      skippedReason: 'offline',
    };
  }

  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured()) {
    return {
      pushedTasks: 0,
      pushedLogs: 0,
      pulledTasks: 0,
      pulledLogs: 0,
      purgedLocal,
      syncedAt: now,
      skippedReason: 'not_configured',
    };
  }

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) {
    throw new Error(`Cloud session error: ${sessionError.message}`);
  }
  const cloudUserId = sessionData.session?.user?.id;
  if (!cloudUserId) {
    return {
      pushedTasks: 0,
      pushedLogs: 0,
      pulledTasks: 0,
      pulledLogs: 0,
      purgedLocal,
      syncedAt: now,
      skippedReason: 'local_mode',
    };
  }

  // 1. Push pending outbox items (deduplicated per entity)
  const queue = await getPendingSyncQueue(userId);
  const taskIdsToPush = new Set<string>();
  const logIdsToPush = new Set<string>();
  const processedQueueIds: string[] = [];

  for (const item of queue) {
    if (item.entity_type === 'task') {
      taskIdsToPush.add(item.entity_id);
    } else if (item.entity_type === 'reschedule_log') {
      logIdsToPush.add(item.entity_id);
    }
    processedQueueIds.push(item.id);
  }

  const taskRows: SupabaseTaskRow[] = [];
  for (const taskId of taskIdsToPush) {
    const task = await getTaskById(taskId);
    if (task) {
      taskRows.push(toSupabaseTaskRow(task, cloudUserId));
    }
  }

  let pushedTasks = 0;
  if (taskRows.length > 0) {
    const { error: taskPushError } = await supabase
      .from('tasks')
      .upsert(taskRows, { onConflict: 'id' });
    if (taskPushError) {
      throw new Error(`Failed to push tasks: ${taskPushError.message}`);
    }
    pushedTasks = taskRows.length;
  }

  const logRows: RescheduleLog[] = [];
  for (const logId of logIdsToPush) {
    const log = await getRescheduleLogById(logId);
    if (log) {
      logRows.push({
        id: log.id,
        task_id: log.task_id,
        user_id: cloudUserId,
        previous_scheduled_at: log.previous_scheduled_at,
        new_scheduled_at: log.new_scheduled_at,
        reason: log.reason,
        created_at: log.created_at,
      });
    }
  }

  let pushedLogs = 0;
  if (logRows.length > 0) {
    const { error: logPushError } = await supabase
      .from('reschedule_logs')
      .upsert(logRows, { onConflict: 'id' });
    if (logPushError) {
      throw new Error(`Failed to push reschedule logs: ${logPushError.message}`);
    }
    pushedLogs = logRows.length;
  }

  if (processedQueueIds.length > 0) {
    await removeSyncQueueItems(processedQueueIds);
  }

  // 2. Server-side 30-day retention purge RPC (best-effort)
  try {
    await supabase.rpc('purge_my_expired_completed_tasks');
  } catch {
    // Non-fatal if RPC is temporarily unreachable
  }

  // 3. Pull remote tasks & reschedule logs
  const { data: remoteTasksData, error: pullTasksError } = await supabase
    .from('tasks')
    .select('*')
    .eq('user_id', cloudUserId);

  if (pullTasksError) {
    throw new Error(`Failed to pull tasks: ${pullTasksError.message}`);
  }

  const { data: remoteLogsData, error: pullLogsError } = await supabase
    .from('reschedule_logs')
    .select('*')
    .eq('user_id', cloudUserId);

  if (pullLogsError) {
    throw new Error(`Failed to pull reschedule logs: ${pullLogsError.message}`);
  }

  const remoteTasks = ((remoteTasksData ?? []) as Partial<SupabaseTaskRow>[]).map((row) => ({
    ...(row as SupabaseTaskRow),
    repeat_rule: normalizeRepeatRule(row.repeat_rule),
  }));
  const remoteLogs = (remoteLogsData ?? []) as RescheduleLog[];

  const pulledTasks = await mergeRemoteTasks(userId, remoteTasks);
  const pulledLogs = await mergeRemoteRescheduleLogs(userId, remoteLogs);

  const syncedAt = nowUtcIso();
  await setMeta(`last_synced_${userId}`, syncedAt);

  return {
    pushedTasks,
    pushedLogs,
    pulledTasks,
    pulledLogs,
    purgedLocal,
    syncedAt,
  };
}

export interface AutoSyncCallbacks {
  onSyncStart?: () => void;
  onSyncSuccess?: (result: SyncResult) => void;
  onSyncError?: (message: string) => void;
}

/**
 * Manages automatic background sync:
 * - Syncs on browser `online` event
 * - Syncs every 60 seconds while active
 * - Exposes debounced `triggerAfterMutation()`
 */
export class SyncManager {
  private userId: string | null = null;
  private intervalId: number | null = null;
  private debounceId: number | null = null;
  private callbacks: AutoSyncCallbacks = {};

  start(userId: string, callbacks: AutoSyncCallbacks): void {
    this.stop();
    this.userId = userId;
    this.callbacks = callbacks;

    window.addEventListener('online', this.handleOnline);
    this.intervalId = window.setInterval(() => {
      void this.runNow();
    }, 60_000);
  }

  stop(): void {
    window.removeEventListener('online', this.handleOnline);
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.debounceId !== null) {
      window.clearTimeout(this.debounceId);
      this.debounceId = null;
    }
    this.userId = null;
  }

  triggerAfterMutation(): void {
    if (!this.userId) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (this.debounceId !== null) {
      window.clearTimeout(this.debounceId);
    }
    this.debounceId = window.setTimeout(() => {
      this.debounceId = null;
      void this.runNow();
    }, 1200);
  }

  async runNow(): Promise<SyncResult | null> {
    if (!this.userId) return null;
    this.callbacks.onSyncStart?.();
    try {
      const result = await syncWithSupabase(this.userId);
      this.callbacks.onSyncSuccess?.(result);
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      this.callbacks.onSyncError?.(msg);
      return null;
    }
  }

  private handleOnline = (): void => {
    void this.runNow();
  };
}
