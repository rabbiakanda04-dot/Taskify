import type { CalendarCell, RepeatRule, Task, ThemeMode } from '../types';

export const AUTO_DELETE_DAYS = 30;
export const AUTO_DELETE_MS = AUTO_DELETE_DAYS * 24 * 60 * 60 * 1000;

export interface ThemeOption {
  id: ThemeMode;
  label: string;
  bgColor: string;
  cardColor: string;
  accentColor: string;
  secondaryColor: string;
  metaThemeColor: string;
}

export const THEME_OPTIONS: readonly ThemeOption[] = [
  {
    id: 'dark',
    label: 'Obsidian',
    bgColor: '#0F131A',
    cardColor: '#171C26',
    accentColor: '#4F46E5',
    secondaryColor: '#2DD4BF',
    metaThemeColor: '#0F131A',
  },
  {
    id: 'light',
    label: 'Soft Light',
    bgColor: '#F6F7F9',
    cardColor: '#FFFFFF',
    accentColor: '#4F46E5',
    secondaryColor: '#0D9488',
    metaThemeColor: '#F6F7F9',
  },
  {
    id: 'forest',
    label: 'Forest',
    bgColor: '#0B1412',
    cardColor: '#12201D',
    accentColor: '#10B981',
    secondaryColor: '#2DD4BF',
    metaThemeColor: '#0B1412',
  },
  {
    id: 'sunset',
    label: 'Warm Sand',
    bgColor: '#F7F3EC',
    cardColor: '#FFFDF9',
    accentColor: '#C2410C',
    secondaryColor: '#0F766E',
    metaThemeColor: '#F7F3EC',
  },
] as const;

export function normalizeThemeMode(value: unknown): ThemeMode {
  if (value === 'dark' || value === 'light' || value === 'forest' || value === 'sunset') {
    return value;
  }
  return 'dark';
}

export function normalizeRepeatRule(value: unknown): RepeatRule {
  if (value === 'once' || value === 'everyday' || value === 'weekdays' || value === 'weekly') {
    return value;
  }
  return 'once';
}

export function formatRepeatRuleLabel(rule: RepeatRule): string {
  switch (rule) {
    case 'everyday':
      return 'Everyday';
    case 'weekdays':
      return 'Weekdays';
    case 'weekly':
      return 'Weekly';
    case 'once':
    default:
      return 'Once';
  }
}

/**
 * Advances a recurring task's scheduled UTC timestamp to the next local occurrence
 * while preserving the exact local wall-clock time (HH:mm) across DST boundaries.
 */
export function computeNextOccurrenceUtc(
  scheduledAtUtc: string,
  repeatRule: RepeatRule,
  nowMs: number = Date.now()
): string {
  if (repeatRule === 'once') return scheduledAtUtc;

  const base = new Date(scheduledAtUtc);
  const validBase = Number.isNaN(base.getTime()) ? new Date(nowMs) : base;
  const targetHours = validBase.getHours();
  const targetMinutes = validBase.getMinutes();

  const stepOneDayOrWeek = (cursorIso: string): string => {
    if (repeatRule === 'weekly') {
      return addDaysToLocalIso(cursorIso, 7);
    }
    if (repeatRule === 'weekdays') {
      let nextIso = addDaysToLocalIso(cursorIso, 1);
      let nextDate = parseLocalIsoDate(nextIso);
      while (nextDate && (nextDate.getDay() === 0 || nextDate.getDay() === 6)) {
        nextIso = addDaysToLocalIso(nextIso, 1);
        nextDate = parseLocalIsoDate(nextIso);
      }
      return nextIso;
    }
    // everyday
    return addDaysToLocalIso(cursorIso, 1);
  };

  let candidateIso = stepOneDayOrWeek(dateToLocalIso(validBase));
  const timeStr = `${pad2(targetHours)}:${pad2(targetMinutes)}`;
  let candidateUtc = localDateTimeToUtcIso(candidateIso, timeStr);

  // If the task was overdue from multiple periods ago, advance until strictly in the future
  let guard = 0;
  while (candidateUtc && new Date(candidateUtc).getTime() <= nowMs && guard < 1500) {
    candidateIso = stepOneDayOrWeek(candidateIso);
    candidateUtc = localDateTimeToUtcIso(candidateIso, timeStr);
    guard += 1;
  }

  if (!candidateUtc || new Date(candidateUtc).getTime() <= nowMs) {
    candidateIso = stepOneDayOrWeek(todayLocalIso());
    candidateUtc = localDateTimeToUtcIso(candidateIso, timeStr);
  }

  return candidateUtc ?? new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
}

/**
 * RFC 9562 UUIDv7 generator (48-bit Unix epoch ms + 4-bit version 7 + 12-bit rand_a
 * + 2-bit variant 10 + 62-bit rand_b). Globally sortable & collision-free offline.
 */
export function generateUuidV7(): string {
  const bytes = new Uint8Array(16);
  const nowMs = Date.now();

  // 48-bit big-endian Unix timestamp in milliseconds
  bytes[0] = Math.floor(nowMs / 2 ** 40) & 0xff;
  bytes[1] = Math.floor(nowMs / 2 ** 32) & 0xff;
  bytes[2] = Math.floor(nowMs / 2 ** 24) & 0xff;
  bytes[3] = Math.floor(nowMs / 2 ** 16) & 0xff;
  bytes[4] = Math.floor(nowMs / 2 ** 8) & 0xff;
  bytes[5] = nowMs & 0xff;

  const rand = new Uint8Array(10);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(rand);
  } else {
    for (let i = 0; i < rand.length; i += 1) {
      rand[i] = Math.floor(Math.random() * 256);
    }
  }

  for (let i = 0; i < 10; i += 1) {
    bytes[6 + i] = rand[i];
  }

  // Version 7 (0111xxxx)
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  // Variant 10xxxxxx
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function nowUtcIso(): string {
  return new Date().toISOString();
}

export function getLocalTimezoneIana(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Formats a local Date into canonical YYYY-MM-DD WITHOUT UTC shift bugs.
 */
export function dateToLocalIso(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function todayLocalIso(): string {
  return dateToLocalIso(new Date());
}

/**
 * Safely parses a canonical YYYY-MM-DD string into a local noon Date (DST-safe).
 */
export function parseLocalIsoDate(isoDate: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // Use 12:00 local time to prevent DST midnight jump issues
  const dt = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) {
    return null;
  }
  return dt;
}

/**
 * DST-safe day addition on canonical YYYY-MM-DD local dates.
 */
export function addDaysToLocalIso(isoDate: string, deltaDays: number): string {
  const base = parseLocalIsoDate(isoDate) ?? new Date();
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + deltaDays, 12, 0, 0, 0);
  return dateToLocalIso(next);
}

/**
 * Combines a local YYYY-MM-DD date and HH:mm 24h time into a UTC ISO-8601 string.
 */
export function localDateTimeToUtcIso(isoDate: string, timeHHmm: string): string | null {
  const datePart = parseLocalIsoDate(isoDate);
  if (!datePart) return null;
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeHHmm.trim());
  if (!timeMatch) return null;
  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);
  const localDt = new Date(
    datePart.getFullYear(),
    datePart.getMonth(),
    datePart.getDate(),
    hours,
    minutes,
    0,
    0
  );
  if (Number.isNaN(localDt.getTime())) return null;
  return localDt.toISOString();
}

export function utcIsoToLocalDateIso(utcIso: string): string {
  const dt = new Date(utcIso);
  if (Number.isNaN(dt.getTime())) return todayLocalIso();
  return dateToLocalIso(dt);
}

export function utcIsoToLocalTimeHHmm(utcIso: string): string {
  const dt = new Date(utcIso);
  if (Number.isNaN(dt.getTime())) return '09:00';
  return `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
}

export function defaultNextTimeHHmm(): string {
  const dt = new Date(Date.now() + 60 * 60 * 1000);
  dt.setMinutes(0, 0, 0);
  return `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
}

export function formatFriendlyDate(isoDate: string): string {
  const dt = parseLocalIsoDate(isoDate);
  if (!dt) return isoDate;
  return dt.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatMonthYear(year: number, monthIndex: number): string {
  const dt = new Date(year, monthIndex, 1, 12, 0, 0, 0);
  return dt.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

export function formatScheduledDisplay(utcIso: string): string {
  const dt = new Date(utcIso);
  if (Number.isNaN(dt.getTime())) return utcIso;
  const localIso = dateToLocalIso(dt);
  const today = todayLocalIso();
  const tomorrow = addDaysToLocalIso(today, 1);
  const yesterday = addDaysToLocalIso(today, -1);

  const timeStr = dt.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  if (localIso === today) return `Today, ${timeStr}`;
  if (localIso === tomorrow) return `Tomorrow, ${timeStr}`;
  if (localIso === yesterday) return `Yesterday, ${timeStr}`;

  const dateStr = dt.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  return `${dateStr}, ${timeStr}`;
}

export function formatTimestampDisplay(utcIso: string | null): string {
  if (!utcIso) return 'Never';
  const dt = new Date(utcIso);
  if (Number.isNaN(dt.getTime())) return utcIso;
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/**
 * Returns remaining whole days before a completed task is permanently auto-deleted
 * under Taskify's 30-day post-completion retention policy. Returns null if not completed.
 */
export function daysUntilAutoDelete(completedAt: string | null): number | null {
  if (!completedAt) return null;
  const completedMs = new Date(completedAt).getTime();
  if (Number.isNaN(completedMs)) return null;
  const expiresMs = completedMs + AUTO_DELETE_MS;
  const remainingMs = expiresMs - Date.now();
  return Math.max(0, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
}

/**
 * Returns true if a completed task has passed the 30-day retention window and must be purged
 * (and never resurrected from stale remote sync data).
 */
export function isCompletedTaskExpired(task: Pick<Task, 'status' | 'completed_at'>): boolean {
  if (task.status !== 'completed' || !task.completed_at) return false;
  const completedMs = new Date(task.completed_at).getTime();
  if (Number.isNaN(completedMs)) return false;
  return Date.now() - completedMs >= AUTO_DELETE_MS;
}

export function isTaskOverdue(task: Task, nowMs: number = Date.now()): boolean {
  if (task.status === 'completed' || task.deleted_at) return false;
  const scheduledMs = new Date(task.scheduled_at).getTime();
  return !Number.isNaN(scheduledMs) && scheduledMs < nowMs;
}

export function isTaskToday(task: Task): boolean {
  if (task.deleted_at) return false;
  return utcIsoToLocalDateIso(task.scheduled_at) === todayLocalIso();
}

export function isTaskUpcoming(task: Task, nowMs: number = Date.now()): boolean {
  if (task.status === 'completed' || task.deleted_at) return false;
  const scheduledMs = new Date(task.scheduled_at).getTime();
  if (Number.isNaN(scheduledMs)) return false;
  return scheduledMs >= nowMs && utcIsoToLocalDateIso(task.scheduled_at) > todayLocalIso();
}

/**
 * Generates a DST-safe 42-cell (6x7) local calendar grid starting on Sunday.
 */
export function buildLocalMonthGrid(year: number, monthIndex: number): CalendarCell[] {
  const today = todayLocalIso();
  const firstOfMonth = new Date(year, monthIndex, 1, 12, 0, 0, 0);
  const startWeekday = firstOfMonth.getDay(); // 0 (Sun) .. 6 (Sat)
  const cells: CalendarCell[] = [];

  for (let i = 0; i < 42; i += 1) {
    const dayOffset = i - startWeekday;
    const cellDate = new Date(year, monthIndex, 1 + dayOffset, 12, 0, 0, 0);
    const isoDate = dateToLocalIso(cellDate);
    cells.push({
      isoDate,
      dayNumber: cellDate.getDate(),
      inCurrentMonth: cellDate.getMonth() === monthIndex && cellDate.getFullYear() === year,
      isToday: isoDate === today,
    });
  }

  return cells;
}

/**
 * Generates a 7-day local week (Sun..Sat) containing `anchorIsoDate`.
 */
export function buildLocalWeekDays(anchorIsoDate: string): CalendarCell[] {
  const today = todayLocalIso();
  const anchor = parseLocalIsoDate(anchorIsoDate) ?? new Date();
  const weekday = anchor.getDay();
  const cells: CalendarCell[] = [];

  for (let i = 0; i < 7; i += 1) {
    const cellDate = new Date(
      anchor.getFullYear(),
      anchor.getMonth(),
      anchor.getDate() - weekday + i,
      12,
      0,
      0,
      0
    );
    const isoDate = dateToLocalIso(cellDate);
    cells.push({
      isoDate,
      dayNumber: cellDate.getDate(),
      inCurrentMonth: cellDate.getMonth() === anchor.getMonth(),
      isToday: isoDate === today,
    });
  }

  return cells;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
