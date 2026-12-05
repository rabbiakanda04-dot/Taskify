export type Priority = 'low' | 'medium' | 'high';

export type TaskStatus = 'pending' | 'rescheduled' | 'completed';

export type ThemeMode = 'dark' | 'light' | 'forest' | 'sunset';

export type RepeatRule = 'once' | 'everyday' | 'weekdays' | 'weekly';

export type ActiveView = 'dashboard' | 'calendar';

export type DashboardSection = 'all' | 'today' | 'overdue' | 'upcoming' | 'completed';

export type CalendarMode = 'month' | 'week' | 'day';

export type SyncEntityType = 'task' | 'reschedule_log';

export type SyncOperation = 'upsert' | 'delete';

export type SyncStateStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

/**
 * Canonical Task entity matching Supabase `public.tasks` and Desktop Qt SQLite.
 * Local-only fields (`ringtone_id`) are stripped before pushing to Supabase.
 */
export interface Task {
  id: string;
  user_id: string;
  title: string;
  description: string;
  /** UTC ISO-8601 timestamp (e.g. 2026-12-02T14:30:00.000Z) */
  scheduled_at: string;
  timezone_iana: string;
  priority: Priority;
  category: string;
  status: TaskStatus;
  reminder_enabled: boolean;
  reminder_offset_minutes: number;
  repeat_rule: RepeatRule;
  snoozed_until: string | null;
  reschedule_count: number;
  completed_at: string | null;
  deleted_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  /** Local-only reference to an IndexedDB ringtone record (not synced to Supabase) */
  ringtone_id?: string | null;
}

/**
 * Exact Supabase `public.tasks` wire format (no local-only fields).
 */
export interface SupabaseTaskRow {
  id: string;
  user_id: string;
  title: string;
  description: string;
  scheduled_at: string;
  timezone_iana: string;
  priority: Priority;
  category: string;
  status: TaskStatus;
  reminder_enabled: boolean;
  reminder_offset_minutes: number;
  repeat_rule: RepeatRule;
  snoozed_until: string | null;
  reschedule_count: number;
  completed_at: string | null;
  deleted_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

/**
 * Immutable append-only reschedule log matching Supabase `public.reschedule_logs`.
 */
export interface RescheduleLog {
  id: string;
  task_id: string;
  user_id: string;
  previous_scheduled_at: string;
  new_scheduled_at: string;
  reason: string;
  created_at: string;
}

/**
 * Offline outbox item stored in IndexedDB `sync_queue`.
 */
export interface SyncQueueItem {
  id: string;
  user_id: string;
  entity_type: SyncEntityType;
  entity_id: string;
  operation: SyncOperation;
  created_at: string;
}

/**
 * Custom uploaded ringtone audio stored offline in IndexedDB `ringtones`.
 */
export interface StoredRingtone {
  id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  blob: Blob;
  created_at: string;
}

/**
 * Metadata summary of a stored ringtone (without holding the Blob in React state if unneeded).
 */
export interface RingtoneMeta {
  id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
}

export interface AppSettings {
  theme: ThemeMode;
  defaultRingtoneId: string | null;
  ringtoneVolume: number; // 0..100
  ringtoneLoop: boolean;
  notificationsEnabled: boolean;
}

export interface UserSession {
  mode: 'cloud' | 'local';
  userId: string;
  email: string;
  displayName: string;
  rememberMe: boolean;
}

export interface TaskInput {
  title: string;
  description: string;
  dateIso: string; // YYYY-MM-DD local
  timeHHmm: string; // HH:mm 24h local
  priority: Priority;
  category: string;
  reminder_enabled: boolean;
  reminder_offset_minutes: number;
  repeat_rule: RepeatRule;
  ringtone_id: string | null;
}

export interface CalendarCell {
  isoDate: string; // YYYY-MM-DD local
  dayNumber: number;
  inCurrentMonth: boolean;
  isToday: boolean;
}

export interface SyncResult {
  pushedTasks: number;
  pushedLogs: number;
  pulledTasks: number;
  pulledLogs: number;
  purgedLocal: number;
  syncedAt: string;
  skippedReason?: string;
}
