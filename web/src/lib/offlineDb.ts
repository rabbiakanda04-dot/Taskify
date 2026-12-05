import type {
  AppSettings,
  RescheduleLog,
  RingtoneMeta,
  StoredRingtone,
  SupabaseTaskRow,
  SyncQueueItem,
  Task,
  TaskInput,
} from '../types';
import {
  AUTO_DELETE_MS,
  addDaysToLocalIso,
  computeNextOccurrenceUtc,
  generateUuidV7,
  getLocalTimezoneIana,
  isCompletedTaskExpired,
  localDateTimeToUtcIso,
  normalizeRepeatRule,
  normalizeThemeMode,
  nowUtcIso,
  todayLocalIso,
} from './utils';

const DB_NAME = 'taskify_offline_v1';
const DB_VERSION = 1;

const STORE_TASKS = 'tasks';
const STORE_LOGS = 'reschedule_logs';
const STORE_SYNC = 'sync_queue';
const STORE_META = 'meta';
const STORE_RINGTONES = 'ringtones';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'dark',
  defaultRingtoneId: null,
  ringtoneVolume: 80,
  ringtoneLoop: true,
  notificationsEnabled: true,
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;

      if (!db.objectStoreNames.contains(STORE_TASKS)) {
        const taskStore = db.createObjectStore(STORE_TASKS, { keyPath: 'id' });
        taskStore.createIndex('by_user', 'user_id', { unique: false });
        taskStore.createIndex('by_status', 'status', { unique: false });
        taskStore.createIndex('by_scheduled', 'scheduled_at', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_LOGS)) {
        const logStore = db.createObjectStore(STORE_LOGS, { keyPath: 'id' });
        logStore.createIndex('by_task', 'task_id', { unique: false });
        logStore.createIndex('by_user', 'user_id', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_SYNC)) {
        const syncStore = db.createObjectStore(STORE_SYNC, { keyPath: 'id' });
        syncStore.createIndex('by_user', 'user_id', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }

      if (!db.objectStoreNames.contains(STORE_RINGTONES)) {
        db.createObjectStore(STORE_RINGTONES, { keyPath: 'id' });
      }
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open Taskify IndexedDB database'));
    };
  });

  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

interface MetaRecord<T = unknown> {
  key: string;
  value: T;
}

// ---------------------------------------------------------------------------
// Meta & Settings
// ---------------------------------------------------------------------------

export async function getMeta<T>(key: string): Promise<T | null> {
  const db = await openDb();
  const tx = db.transaction(STORE_META, 'readonly');
  const rec = (await reqToPromise(tx.objectStore(STORE_META).get(key))) as
    | MetaRecord<T>
    | undefined;
  return rec ? rec.value : null;
}

export async function setMeta<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_META, 'readwrite');
  tx.objectStore(STORE_META).put({ key, value } satisfies MetaRecord<T>);
  await txDone(tx);
}

export async function deleteMeta(key: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_META, 'readwrite');
  tx.objectStore(STORE_META).delete(key);
  await txDone(tx);
}

export async function getAppSettings(): Promise<AppSettings> {
  const saved = await getMeta<Partial<AppSettings>>('app_settings');
  const merged: AppSettings = {
    ...DEFAULT_APP_SETTINGS,
    ...(saved ?? {}),
  };
  return {
    ...merged,
    theme: normalizeThemeMode(merged.theme),
  };
}

export async function saveAppSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const current = await getAppSettings();
  const next: AppSettings = {
    ...current,
    ...patch,
    theme: normalizeThemeMode(patch.theme ?? current.theme),
  };
  await setMeta('app_settings', next);
  return next;
}

// ---------------------------------------------------------------------------
// Tasks CRUD
// ---------------------------------------------------------------------------

function normalizeTaskRecord(task: Task): Task {
  return {
    ...task,
    repeat_rule: normalizeRepeatRule(task.repeat_rule),
  };
}

export async function getTasks(userId: string, includeDeleted = false): Promise<Task[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_TASKS, 'readonly');
  const idx = tx.objectStore(STORE_TASKS).index('by_user');
  const rows = ((await reqToPromise(idx.getAll(userId))) as Task[]).map(normalizeTaskRecord);

  const filtered = includeDeleted ? rows : rows.filter((t) => !t.deleted_at);
  filtered.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
  return filtered;
}

export async function getTaskById(taskId: string): Promise<Task | null> {
  const db = await openDb();
  const tx = db.transaction(STORE_TASKS, 'readonly');
  const row = (await reqToPromise(tx.objectStore(STORE_TASKS).get(taskId))) as Task | undefined;
  return row ? normalizeTaskRecord(row) : null;
}

export async function putTask(task: Task, enqueueSync = true): Promise<Task> {
  const db = await openDb();
  const stores = enqueueSync ? [STORE_TASKS, STORE_SYNC] : [STORE_TASKS];
  const tx = db.transaction(stores, 'readwrite');
  tx.objectStore(STORE_TASKS).put(task);

  if (enqueueSync) {
    const syncItem: SyncQueueItem = {
      id: generateUuidV7(),
      user_id: task.user_id,
      entity_type: 'task',
      entity_id: task.id,
      operation: task.deleted_at ? 'delete' : 'upsert',
      created_at: nowUtcIso(),
    };
    tx.objectStore(STORE_SYNC).put(syncItem);
  }

  await txDone(tx);
  return task;
}

export async function createTask(userId: string, input: TaskInput): Promise<Task> {
  const cleanTitle = input.title.trim();
  if (!cleanTitle) {
    throw new Error('Task title is required.');
  }
  const scheduledUtc = localDateTimeToUtcIso(input.dateIso, input.timeHHmm);
  if (!scheduledUtc) {
    throw new Error('Please choose a valid date and 24-hour time (HH:mm).');
  }

  const now = nowUtcIso();
  const task: Task = {
    id: generateUuidV7(),
    user_id: userId,
    title: cleanTitle,
    description: input.description.trim(),
    scheduled_at: scheduledUtc,
    timezone_iana: getLocalTimezoneIana(),
    priority: input.priority,
    category: input.category.trim() || 'General',
    status: 'pending',
    reminder_enabled: input.reminder_enabled,
    reminder_offset_minutes: Math.max(0, Math.floor(input.reminder_offset_minutes || 0)),
    repeat_rule: normalizeRepeatRule(input.repeat_rule),
    snoozed_until: null,
    reschedule_count: 0,
    completed_at: null,
    deleted_at: null,
    version: 1,
    created_at: now,
    updated_at: now,
    ringtone_id: input.ringtone_id ?? null,
  };

  return putTask(task, true);
}

export async function updateTask(userId: string, taskId: string, input: TaskInput): Promise<Task> {
  const existing = await getTaskById(taskId);
  if (!existing || existing.user_id !== userId) {
    throw new Error('Task not found.');
  }
  const cleanTitle = input.title.trim();
  if (!cleanTitle) {
    throw new Error('Task title is required.');
  }
  const scheduledUtc = localDateTimeToUtcIso(input.dateIso, input.timeHHmm);
  if (!scheduledUtc) {
    throw new Error('Please choose a valid date and 24-hour time (HH:mm).');
  }

  const updated: Task = {
    ...existing,
    title: cleanTitle,
    description: input.description.trim(),
    scheduled_at: scheduledUtc,
    timezone_iana: getLocalTimezoneIana(),
    priority: input.priority,
    category: input.category.trim() || 'General',
    reminder_enabled: input.reminder_enabled,
    reminder_offset_minutes: Math.max(0, Math.floor(input.reminder_offset_minutes || 0)),
    repeat_rule: normalizeRepeatRule(input.repeat_rule),
    ringtone_id: input.ringtone_id ?? null,
    snoozed_until: scheduledUtc !== existing.scheduled_at ? null : existing.snoozed_until,
    version: existing.version + 1,
    updated_at: nowUtcIso(),
  };

  return putTask(updated, true);
}

export async function softDeleteTask(userId: string, taskId: string): Promise<void> {
  const existing = await getTaskById(taskId);
  if (!existing || existing.user_id !== userId) return;

  const now = nowUtcIso();
  const tombstone: Task = {
    ...existing,
    deleted_at: now,
    updated_at: now,
    version: existing.version + 1,
  };

  await putTask(tombstone, true);
}

export async function completeTask(userId: string, taskId: string): Promise<Task> {
  const existing = await getTaskById(taskId);
  if (!existing || existing.user_id !== userId) {
    throw new Error('Task not found.');
  }
  const now = nowUtcIso();
  const repeatRule = normalizeRepeatRule(existing.repeat_rule);

  // Recurring tasks auto-advance to their next local occurrence instead of entering the 30-day archive
  if (repeatRule !== 'once') {
    const nextScheduledUtc = computeNextOccurrenceUtc(existing.scheduled_at, repeatRule);
    const advanced: Task = {
      ...existing,
      scheduled_at: nextScheduledUtc,
      timezone_iana: getLocalTimezoneIana(),
      repeat_rule: repeatRule,
      status: 'pending',
      completed_at: null,
      snoozed_until: null,
      version: existing.version + 1,
      updated_at: now,
    };
    return putTask(advanced, true);
  }

  const updated: Task = {
    ...existing,
    repeat_rule: 'once',
    status: 'completed',
    completed_at: now,
    snoozed_until: null,
    version: existing.version + 1,
    updated_at: now,
  };
  return putTask(updated, true);
}

export async function reopenTask(userId: string, taskId: string): Promise<Task> {
  const existing = await getTaskById(taskId);
  if (!existing || existing.user_id !== userId) {
    throw new Error('Task not found.');
  }
  const now = nowUtcIso();
  const updated: Task = {
    ...existing,
    status: existing.reschedule_count > 0 ? 'rescheduled' : 'pending',
    completed_at: null,
    version: existing.version + 1,
    updated_at: now,
  };
  return putTask(updated, true);
}

export async function snoozeTaskUntil(
  userId: string,
  taskId: string,
  snoozeUntilUtc: string
): Promise<Task> {
  const existing = await getTaskById(taskId);
  if (!existing || existing.user_id !== userId) {
    throw new Error('Task not found.');
  }
  const parsed = new Date(snoozeUntilUtc);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Invalid snooze date/time.');
  }
  if (parsed.getTime() <= Date.now()) {
    throw new Error('Snooze time must be in the future.');
  }
  const now = nowUtcIso();
  const updated: Task = {
    ...existing,
    snoozed_until: parsed.toISOString(),
    version: existing.version + 1,
    updated_at: now,
  };
  return putTask(updated, true);
}

export async function snoozeTask(userId: string, taskId: string, minutes: number): Promise<Task> {
  const snoozedUntil = new Date(Date.now() + Math.max(1, minutes) * 60 * 1000).toISOString();
  return snoozeTaskUntil(userId, taskId, snoozedUntil);
}

/**
 * Core Taskify Mindful Reschedule:
 * Atomically writes an immutable `reschedule_logs` record, updates `tasks`,
 * and enqueues both into `sync_queue` in a single IndexedDB transaction.
 */
export async function rescheduleTaskWithReason(
  userId: string,
  taskId: string,
  newScheduledAtUtc: string,
  reason: string
): Promise<{ task: Task; log: RescheduleLog }> {
  const trimmedReason = reason.trim();
  if (trimmedReason.length < 3) {
    throw new Error('Please enter a clear reason for delay (at least 3 characters).');
  }
  const parsedNew = new Date(newScheduledAtUtc);
  if (Number.isNaN(parsedNew.getTime())) {
    throw new Error('Invalid new scheduled date/time.');
  }

  const db = await openDb();
  const tx = db.transaction([STORE_TASKS, STORE_LOGS, STORE_SYNC], 'readwrite');
  const taskStore = tx.objectStore(STORE_TASKS);
  const logStore = tx.objectStore(STORE_LOGS);
  const syncStore = tx.objectStore(STORE_SYNC);

  const existing = (await reqToPromise(taskStore.get(taskId))) as Task | undefined;
  if (!existing || existing.user_id !== userId || existing.deleted_at) {
    tx.abort();
    throw new Error('Task not found.');
  }

  const now = nowUtcIso();
  const normalizedNewUtc = parsedNew.toISOString();

  const log: RescheduleLog = {
    id: generateUuidV7(),
    task_id: existing.id,
    user_id: userId,
    previous_scheduled_at: existing.scheduled_at,
    new_scheduled_at: normalizedNewUtc,
    reason: trimmedReason,
    created_at: now,
  };

  const updatedTask: Task = {
    ...existing,
    scheduled_at: normalizedNewUtc,
    timezone_iana: getLocalTimezoneIana(),
    status: 'rescheduled',
    completed_at: null,
    snoozed_until: null,
    reschedule_count: existing.reschedule_count + 1,
    version: existing.version + 1,
    updated_at: now,
  };

  taskStore.put(updatedTask);
  logStore.put(log);

  syncStore.put({
    id: generateUuidV7(),
    user_id: userId,
    entity_type: 'task',
    entity_id: updatedTask.id,
    operation: 'upsert',
    created_at: now,
  } satisfies SyncQueueItem);

  syncStore.put({
    id: generateUuidV7(),
    user_id: userId,
    entity_type: 'reschedule_log',
    entity_id: log.id,
    operation: 'upsert',
    created_at: now,
  } satisfies SyncQueueItem);

  await txDone(tx);
  return { task: updatedTask, log };
}

// ---------------------------------------------------------------------------
// Reschedule Logs
// ---------------------------------------------------------------------------

export async function getRescheduleLogs(taskId: string): Promise<RescheduleLog[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_LOGS, 'readonly');
  const idx = tx.objectStore(STORE_LOGS).index('by_task');
  const logs = (await reqToPromise(idx.getAll(taskId))) as RescheduleLog[];
  logs.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return logs;
}

export async function getRescheduleLogById(logId: string): Promise<RescheduleLog | null> {
  const db = await openDb();
  const tx = db.transaction(STORE_LOGS, 'readonly');
  const row = (await reqToPromise(tx.objectStore(STORE_LOGS).get(logId))) as
    | RescheduleLog
    | undefined;
  return row ?? null;
}

export async function getAllRescheduleLogsForUser(userId: string): Promise<RescheduleLog[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_LOGS, 'readonly');
  const idx = tx.objectStore(STORE_LOGS).index('by_user');
  return (await reqToPromise(idx.getAll(userId))) as RescheduleLog[];
}

// ---------------------------------------------------------------------------
// 30-Day Post-Completion Auto-Delete Policy
// ---------------------------------------------------------------------------

/**
 * Permanently deletes completed tasks where `completed_at <= now - 30 days`
 * (plus expired tombstones older than 30 days), cascades their `reschedule_logs`,
 * and cleans stale `sync_queue` items referencing those purged entities.
 */
export async function purgeExpiredCompletedTasks(userId?: string): Promise<number> {
  const db = await openDb();
  const tx = db.transaction([STORE_TASKS, STORE_LOGS, STORE_SYNC], 'readwrite');
  const taskStore = tx.objectStore(STORE_TASKS);
  const logStore = tx.objectStore(STORE_LOGS);
  const syncStore = tx.objectStore(STORE_SYNC);

  const tasks = (
    userId
      ? await reqToPromise(taskStore.index('by_user').getAll(userId))
      : await reqToPromise(taskStore.getAll())
  ) as Task[];

  const nowMs = Date.now();
  const purgedTaskIds = new Set<string>();
  let purgedCompletedCount = 0;

  for (const task of tasks) {
    const expiredCompleted = isCompletedTaskExpired(task);
    const expiredTombstone =
      Boolean(task.deleted_at) &&
      !Number.isNaN(new Date(task.deleted_at as string).getTime()) &&
      nowMs - new Date(task.deleted_at as string).getTime() >= AUTO_DELETE_MS;

    if (expiredCompleted || expiredTombstone) {
      taskStore.delete(task.id);
      purgedTaskIds.add(task.id);
      if (expiredCompleted) {
        purgedCompletedCount += 1;
      }
    }
  }

  if (purgedTaskIds.size > 0) {
    const allLogs = (await reqToPromise(logStore.getAll())) as RescheduleLog[];
    const purgedLogIds = new Set<string>();
    for (const log of allLogs) {
      if (purgedTaskIds.has(log.task_id)) {
        logStore.delete(log.id);
        purgedLogIds.add(log.id);
      }
    }

    const allQueue = (await reqToPromise(syncStore.getAll())) as SyncQueueItem[];
    for (const item of allQueue) {
      if (
        (item.entity_type === 'task' && purgedTaskIds.has(item.entity_id)) ||
        (item.entity_type === 'reschedule_log' && purgedLogIds.has(item.entity_id))
      ) {
        syncStore.delete(item.id);
      }
    }
  }

  await txDone(tx);
  return purgedCompletedCount;
}

// ---------------------------------------------------------------------------
// Sync Queue & Remote Merge Helpers
// ---------------------------------------------------------------------------

export async function getPendingSyncQueue(userId: string): Promise<SyncQueueItem[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_SYNC, 'readonly');
  const items = (await reqToPromise(
    tx.objectStore(STORE_SYNC).index('by_user').getAll(userId)
  )) as SyncQueueItem[];
  items.sort((a, b) => a.created_at.localeCompare(b.created_at));
  return items;
}

export async function removeSyncQueueItems(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openDb();
  const tx = db.transaction(STORE_SYNC, 'readwrite');
  const store = tx.objectStore(STORE_SYNC);
  for (const id of ids) {
    store.delete(id);
  }
  await txDone(tx);
}

/**
 * Merges remote Supabase `tasks` into IndexedDB using Last-Write-Wins (`updated_at`),
 * enforces anti-resurrection for completed tasks > 30 days old, and preserves local `ringtone_id`.
 */
export async function mergeRemoteTasks(
  userId: string,
  remoteRows: SupabaseTaskRow[]
): Promise<number> {
  if (remoteRows.length === 0) return 0;

  const db = await openDb();
  const tx = db.transaction(STORE_TASKS, 'readwrite');
  const store = tx.objectStore(STORE_TASKS);

  let applied = 0;

  for (const remote of remoteRows) {
    // Anti-resurrection guard: ignore completed tasks older than 30 days
    if (isCompletedTaskExpired(remote)) {
      store.delete(remote.id);
      continue;
    }

    const existing = (await reqToPromise(store.get(remote.id))) as Task | undefined;
    const remoteUpdatedMs = new Date(remote.updated_at).getTime();
    const localUpdatedMs = existing ? new Date(existing.updated_at).getTime() : -1;

    if (!existing || remoteUpdatedMs >= localUpdatedMs) {
      const merged: Task = {
        ...remote,
        user_id: userId,
        repeat_rule: normalizeRepeatRule(remote.repeat_rule),
        ringtone_id: existing?.ringtone_id ?? null,
      };
      store.put(merged);
      applied += 1;
    }
  }

  await txDone(tx);
  return applied;
}

/**
 * Merges remote Supabase `reschedule_logs` into IndexedDB (strictly append-only).
 */
export async function mergeRemoteRescheduleLogs(
  userId: string,
  remoteLogs: RescheduleLog[]
): Promise<number> {
  if (remoteLogs.length === 0) return 0;

  const db = await openDb();
  const tx = db.transaction(STORE_LOGS, 'readwrite');
  const store = tx.objectStore(STORE_LOGS);

  let inserted = 0;
  for (const remote of remoteLogs) {
    const existing = (await reqToPromise(store.get(remote.id))) as RescheduleLog | undefined;
    if (!existing) {
      store.put({ ...remote, user_id: userId });
      inserted += 1;
    }
  }

  await txDone(tx);
  return inserted;
}

// ---------------------------------------------------------------------------
// Custom Offline Ringtones (IndexedDB Blob Store)
// ---------------------------------------------------------------------------

export async function saveRingtoneFile(file: File): Promise<RingtoneMeta> {
  const record: StoredRingtone = {
    id: generateUuidV7(),
    name: file.name,
    mime_type: file.type || 'audio/mpeg',
    size_bytes: file.size,
    blob: file,
    created_at: nowUtcIso(),
  };

  const db = await openDb();
  const tx = db.transaction(STORE_RINGTONES, 'readwrite');
  tx.objectStore(STORE_RINGTONES).put(record);
  await txDone(tx);

  return {
    id: record.id,
    name: record.name,
    mime_type: record.mime_type,
    size_bytes: record.size_bytes,
    created_at: record.created_at,
  };
}

export async function listRingtones(): Promise<RingtoneMeta[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_RINGTONES, 'readonly');
  const all = (await reqToPromise(tx.objectStore(STORE_RINGTONES).getAll())) as StoredRingtone[];
  return all
    .map((r) => ({
      id: r.id,
      name: r.name,
      mime_type: r.mime_type,
      size_bytes: r.size_bytes,
      created_at: r.created_at,
    }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function getRingtoneRecord(id: string): Promise<StoredRingtone | null> {
  const db = await openDb();
  const tx = db.transaction(STORE_RINGTONES, 'readonly');
  const rec = (await reqToPromise(tx.objectStore(STORE_RINGTONES).get(id))) as
    | StoredRingtone
    | undefined;
  return rec ?? null;
}

export async function deleteRingtoneRecord(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_RINGTONES, 'readwrite');
  tx.objectStore(STORE_RINGTONES).delete(id);
  await txDone(tx);
}

// ---------------------------------------------------------------------------
// Helpful Starter Seed for Local Offline Mode
// ---------------------------------------------------------------------------

export async function seedStarterTasksIfNewLocalUser(userId: string): Promise<void> {
  const seededKey = `seeded_${userId}`;
  const alreadySeeded = await getMeta<boolean>(seededKey);
  if (alreadySeeded) return;

  const existing = await getTasks(userId, true);
  if (existing.length > 0) {
    await setMeta(seededKey, true);
    return;
  }

  const today = todayLocalIso();
  const tomorrow = addDaysToLocalIso(today, 1);

  await createTask(userId, {
    title: 'Review today’s top 3 priorities',
    description:
      'Use Taskify’s Mindful Reschedule whenever plans shift so every delay builds awareness.',
    dateIso: today,
    timeHHmm: '18:00',
    priority: 'high',
    category: 'Focus',
    reminder_enabled: true,
    reminder_offset_minutes: 0,
    repeat_rule: 'once',
    ringtone_id: null,
  });

  await createTask(userId, {
    title: 'Prepare tomorrow’s deep-work block',
    description: 'Block 90 uninterrupted minutes on the Calendar View.',
    dateIso: tomorrow,
    timeHHmm: '09:30',
    priority: 'medium',
    category: 'Planning',
    reminder_enabled: true,
    reminder_offset_minutes: 10,
    repeat_rule: 'once',
    ringtone_id: null,
  });

  await setMeta(seededKey, true);
}
