import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  Check,
  Cloud,
  CloudOff,
  LayoutDashboard,
  LogOut,
  Menu,
  Music,
  Palette,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import type {
  ActiveView,
  AppSettings,
  DashboardSection,
  Priority,
  RingtoneMeta,
  SyncStateStatus,
  Task,
  TaskInput,
  ThemeMode,
  UserSession,
} from './types';
import {
  DEFAULT_APP_SETTINGS,
  completeTask,
  createTask,
  deleteMeta,
  getAppSettings,
  getMeta,
  getPendingSyncQueue,
  getTasks,
  listRingtones,
  purgeExpiredCompletedTasks,
  reopenTask,
  rescheduleTaskWithReason,
  saveAppSettings,
  setMeta,
  snoozeTaskUntil,
  softDeleteTask,
  updateTask,
} from './lib/offlineDb';
import { getSupabaseClient } from './lib/supabase';
import { SyncManager } from './lib/syncEngine';
import { ReminderEngine, playRingtone, stopRingtone } from './lib/reminderEngine';
import { registerNativeNotificationTapListener } from './lib/nativeNotifications';
import {
  THEME_OPTIONS,
  formatRepeatRuleLabel,
  formatScheduledDisplay,
  formatTimestampDisplay,
  isTaskOverdue,
  isTaskToday,
  isTaskUpcoming,
} from './lib/utils';
import { AuthView } from './components/AuthView';
import { Dashboard } from './components/Dashboard';
import { CalendarView } from './components/CalendarView';
import { TaskEditorModal } from './components/TaskEditorModal';
import { RescheduleModal } from './components/RescheduleModal';
import { ReminderAlertModal } from './components/ReminderAlertModal';
import { TaskDetailDrawer } from './components/TaskDetailDrawer';
import { RingtoneModal } from './components/RingtoneModal';

const REMEMBERED_SESSION_KEY = 'remembered_session';
const LEGACY_GUEST_USER_ID = 'local-offline-user';
const LEGACY_GUEST_EMAIL = 'offline@local.device';

function isValidAuthenticatedSession(candidate: UserSession | null | undefined): candidate is UserSession {
  if (!candidate) return false;
  return (
    candidate.mode === 'cloud' &&
    candidate.userId.trim().length > 0 &&
    candidate.userId !== LEGACY_GUEST_USER_ID &&
    candidate.email.trim().length > 0 &&
    candidate.email !== LEGACY_GUEST_EMAIL
  );
}

function buildCloudSession(user: {
  id: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
}): UserSession {
  const displayName =
    typeof user.user_metadata?.display_name === 'string' &&
    user.user_metadata.display_name.trim().length > 0
      ? user.user_metadata.display_name.trim()
      : (user.email ?? 'Taskify User').split('@')[0];

  return {
    mode: 'cloud',
    userId: user.id,
    email: user.email ?? '',
    displayName,
    rememberMe: true,
  };
}

export function App() {
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<UserSession | null>(null);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [ringtones, setRingtones] = useState<RingtoneMeta[]>([]);

  // Navigation & Responsive UI
  const [activeView, setActiveView] = useState<ActiveView>('dashboard');
  const [activeSection, setActiveSection] = useState<DashboardSection>('all');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Online & Sync State
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncStatus, setSyncStatus] = useState<SyncStateStatus>('idle');
  const [syncError, setSyncError] = useState<string>('');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);

  // Modals & Inspector
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [editorInitialDate, setEditorInitialDate] = useState<string | undefined>(undefined);
  const [editorInitialTime, setEditorInitialTime] = useState<string | undefined>(undefined);

  const [rescheduleTarget, setRescheduleTarget] = useState<Task | null>(null);
  const [inspectedTaskId, setInspectedTaskId] = useState<string | null>(null);
  const [alertTask, setAlertTask] = useState<Task | null>(null);
  const [ringtoneModalOpen, setRingtoneModalOpen] = useState(false);

  // Toast feedback
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Stable engines & refs
  const syncManagerRef = useRef<SyncManager>(new SyncManager());
  const reminderEngineRef = useRef<ReminderEngine>(new ReminderEngine());
  const otpResetInProgressRef = useRef<boolean>(false);
  const tasksRef = useRef<Task[]>(tasks);
  const settingsRef = useRef<AppSettings>(settings);

  useEffect(() => {
    tasksRef.current = tasks;
    reminderEngineRef.current.syncNativeReminders();
  }, [tasks]);

  useEffect(() => {
    settingsRef.current = settings;
    reminderEngineRef.current.syncNativeReminders();
  }, [settings]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3400);
  }, []);

  // Apply theme to DOM
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      const themeOpt = THEME_OPTIONS.find((opt) => opt.id === settings.theme);
      metaTheme.setAttribute('content', themeOpt?.metaThemeColor ?? '#0F131A');
    }
  }, [settings.theme]);

  // Listen to browser online/offline changes
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => {
      setIsOnline(false);
      setSyncStatus('offline');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const refreshRingtones = useCallback(async () => {
    const list = await listRingtones();
    setRingtones(list);
  }, []);

  const refreshUserData = useCallback(async (userId: string) => {
    const [loadedTasks, queue, syncedAt] = await Promise.all([
      getTasks(userId, false),
      getPendingSyncQueue(userId),
      getMeta<string>(`last_synced_${userId}`),
    ]);
    setTasks(loadedTasks);
    setPendingSyncCount(queue.length);
    setLastSyncedAt(syncedAt);
  }, []);

  // Listen for Supabase PASSWORD_RECOVERY auth events (when returning via direct Gmail reset link)
  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const { data } = supabase.auth.onAuthStateChange((event, authSession) => {
      if (event === 'PASSWORD_RECOVERY') {
        if (otpResetInProgressRef.current) {
          // 2-step in-app OTP reset flow handles password update & sign-out directly in AuthView
          return;
        }
        setPasswordRecoveryMode(true);
        if (authSession?.user) {
          const cloudSession = buildCloudSession(authSession.user);
          void setMeta(REMEMBERED_SESSION_KEY, cloudSession);
          setSession(cloudSession);
        }
      }
    });

    return () => {
      data.subscription.unsubscribe();
    };
  }, []);

  // Bootstrap settings, ringtones, and remembered/cloud session
  useEffect(() => {
    let active = true;

    async function init() {
      try {
        const [loadedSettings, loadedRingtones] = await Promise.all([
          getAppSettings(),
          listRingtones(),
        ]);
        if (!active) return;
        setSettings(loadedSettings);
        setRingtones(loadedRingtones);

        // 1. Try restoring active Supabase cloud session
        const supabase = getSupabaseClient();
        if (supabase) {
          try {
            const { data } = await supabase.auth.getSession();
            const user = data.session?.user;
            if (user && active) {
              const cloudSession = buildCloudSession(user);
              await setMeta(REMEMBERED_SESSION_KEY, cloudSession);
              setSession(cloudSession);
              return;
            }
          } catch {
            // Offline or unreachable — fall back to remembered session below
          }
        }

        // 2. Fallback: remembered offline cloud session (purge any stale guest/local-offline-user session)
        const remembered = await getMeta<UserSession>(REMEMBERED_SESSION_KEY);
        if (remembered) {
          if (!isValidAuthenticatedSession(remembered)) {
            await deleteMeta(REMEMBERED_SESSION_KEY);
          } else if (remembered.rememberMe && active) {
            setSession(remembered);
          }
        }
      } finally {
        if (active) setBooting(false);
      }
    }

    void init();
    return () => {
      active = false;
    };
  }, []);

  // Initialize user data, 30-day purge, SyncManager, and ReminderEngine whenever session changes
  useEffect(() => {
    if (!session || passwordRecoveryMode) {
      syncManagerRef.current.stop();
      reminderEngineRef.current.stop();
      stopRingtone();
      if (!session) {
        setTasks([]);
      }
      return;
    }

    const userId = session.userId;
    let active = true;

    async function hydrate() {
      const purged = await purgeExpiredCompletedTasks(userId);
      if (!active) return;
      await refreshUserData(userId);
      if (purged > 0) {
        showToast(`Auto-deleted ${purged} completed task${purged > 1 ? 's' : ''} past 30 days.`);
      }

      syncManagerRef.current.start(userId, {
        onSyncStart: () => {
          setSyncStatus('syncing');
          setSyncError('');
        },
        onSyncSuccess: (result) => {
          if (!active) return;
          if (result.skippedReason === 'offline') {
            setSyncStatus('offline');
          } else if (result.skippedReason) {
            setSyncStatus('idle');
          } else {
            setSyncStatus('synced');
            setLastSyncedAt(result.syncedAt);
          }
          void refreshUserData(userId);
        },
        onSyncError: (msg) => {
          if (!active) return;
          setSyncStatus('error');
          setSyncError(msg);
        },
      });
      void syncManagerRef.current.runNow();

      reminderEngineRef.current.start({
        getTasks: () => tasksRef.current,
        getSettings: () => settingsRef.current,
        onTaskDue: (dueTask) => {
          setAlertTask(dueTask);
        },
      });
    }

    void hydrate();

    return () => {
      active = false;
      syncManagerRef.current.stop();
      reminderEngineRef.current.stop();
    };
  }, [session, passwordRecoveryMode, refreshUserData, showToast]);

  const handleAuthenticated = async (newSession: UserSession) => {
    if (!isValidAuthenticatedSession(newSession)) {
      return;
    }
    if (newSession.rememberMe) {
      await setMeta(REMEMBERED_SESSION_KEY, newSession);
    } else {
      await deleteMeta(REMEMBERED_SESSION_KEY);
    }
    setSession(newSession);
    showToast(`Signed in as ${newSession.email}`);
  };

  const handlePasswordUpdated = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const { data } = await supabase.auth.getSession();
        const user = data.session?.user;
        if (user) {
          const cloudSession = buildCloudSession(user);
          await setMeta(REMEMBERED_SESSION_KEY, cloudSession);
          setSession(cloudSession);
        }
      } catch {
        // Keep existing session if already populated
      }
    }
    setPasswordRecoveryMode(false);
    showToast('Password updated successfully! Welcome back.');
  }, [showToast]);

  const handleSignOut = async () => {
    stopRingtone();
    syncManagerRef.current.stop();
    reminderEngineRef.current.stop();
    await deleteMeta(REMEMBERED_SESSION_KEY);

    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        await supabase.auth.signOut();
      } catch {
        // Allow clean sign-out even while offline
      }
    }

    setPasswordRecoveryMode(false);
    setSession(null);
    setInspectedTaskId(null);
    setAlertTask(null);
    setMobileMenuOpen(false);
  };

  const handleUpdateSettings = async (patch: Partial<AppSettings>) => {
    const next = await saveAppSettings(patch);
    setSettings(next);
  };

  const handleSelectTheme = (theme: ThemeMode) => {
    void handleUpdateSettings({ theme });
  };

  const triggerAfterMutation = useCallback(
    async (userId: string) => {
      await refreshUserData(userId);
      syncManagerRef.current.triggerAfterMutation();
    },
    [refreshUserData]
  );

  const handleManualSync = async () => {
    if (!session) return;

    const res = await syncManagerRef.current.runNow();
    if (res && !res.skippedReason) {
      showToast(
        `Synced with Supabase (↑${res.pushedTasks} tasks, ↓${res.pulledTasks} updates).`
      );
    } else if (res?.skippedReason === 'offline') {
      showToast('You are offline — queued changes will sync automatically when back online.');
    }
  };

  // Task CRUD Handlers
  const handleQuickAdd = async (
    title: string,
    dateIso: string,
    timeHHmm: string,
    priority: Priority
  ) => {
    if (!session) return;
    await createTask(session.userId, {
      title,
      description: '',
      dateIso,
      timeHHmm,
      priority,
      category: 'General',
      reminder_enabled: true,
      reminder_offset_minutes: 0,
      repeat_rule: 'once',
      ringtone_id: null,
    });
    await triggerAfterMutation(session.userId);
    showToast('Task scheduled for today.');
  };

  const handleSaveTask = async (input: TaskInput, editingTaskId?: string) => {
    if (!session) return;
    if (editingTaskId) {
      await updateTask(session.userId, editingTaskId, input);
      reminderEngineRef.current.resetTaskTrigger(editingTaskId);
      showToast('Task updated.');
    } else {
      await createTask(session.userId, input);
      showToast('Task created.');
    }
    await triggerAfterMutation(session.userId);
  };

  const handleToggleComplete = async (task: Task) => {
    if (!session) return;
    stopRingtone();
    if (alertTask?.id === task.id) setAlertTask(null);

    if (task.status === 'completed') {
      await reopenTask(session.userId, task.id);
      reminderEngineRef.current.resetTaskTrigger(task.id);
      showToast('Task reopened.');
    } else {
      const updated = await completeTask(session.userId, task.id);
      if (updated.status !== 'completed') {
        reminderEngineRef.current.resetTaskTrigger(task.id);
        showToast(
          `Completed! Next ${formatRepeatRuleLabel(updated.repeat_rule)} alarm set for ${formatScheduledDisplay(updated.scheduled_at)}.`
        );
      } else {
        showToast('Task completed! Retained for 30 days before auto-delete.');
      }
    }
    await triggerAfterMutation(session.userId);
  };

  const handleConfirmReschedule = async (
    taskId: string,
    newScheduledAtUtc: string,
    reason: string
  ) => {
    if (!session) return;
    stopRingtone();
    if (alertTask?.id === taskId) setAlertTask(null);

    await rescheduleTaskWithReason(session.userId, taskId, newScheduledAtUtc, reason);
    reminderEngineRef.current.resetTaskTrigger(taskId);
    await triggerAfterMutation(session.userId);
    showToast('Delay reason logged & task rescheduled.');
  };

  const handleDeleteTask = async (task: Task) => {
    if (!session) return;
    const confirmed = window.confirm(`Delete "${task.title}"? This will sync across devices.`);
    if (!confirmed) return;
    stopRingtone();
    if (alertTask?.id === task.id) setAlertTask(null);
    if (inspectedTaskId === task.id) setInspectedTaskId(null);

    await softDeleteTask(session.userId, task.id);
    await triggerAfterMutation(session.userId);
    showToast('Task deleted.');
  };

  const handleSnoozeTaskUntil = async (
    task: Task,
    snoozeUntilUtc: string,
    displayLabel: string
  ) => {
    if (!session) return;
    try {
      await snoozeTaskUntil(session.userId, task.id, snoozeUntilUtc);
      stopRingtone();
      setAlertTask(null);
      reminderEngineRef.current.resetTaskTrigger(task.id);
      await triggerAfterMutation(session.userId);
      showToast(`Reminder snoozed until ${displayLabel}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to snooze reminder.');
    }
  };

  const handleTestAlarm = (task: Task) => {
    reminderEngineRef.current.triggerManually(task);
  };

  // Wakeup / Notification Tap Alarm Action Handling
  const pendingAlarmActionRef = useRef<{ taskId: string; action: string } | null>(null);
  const executeAlarmActionRef = useRef<(task: Task, action: string) => void>(() => undefined);
  const handleIncomingAlarmRef = useRef<(taskId: string, action: string) => void>(() => undefined);

  const executeAlarmAction = (task: Task, action: string) => {
    reminderEngineRef.current.markTaskTriggered(task);
    if (action === 'complete') {
      if (task.status === 'completed') {
        stopRingtone();
        setAlertTask((prev) => (prev?.id === task.id ? null : prev));
        showToast('Task is already completed.');
      } else {
        void handleToggleComplete(task);
      }
      return;
    }

    if (action === 'snooze15') {
      const snoozeUntilUtc = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      const displayLabel = formatScheduledDisplay(snoozeUntilUtc);
      void handleSnoozeTaskUntil(task, snoozeUntilUtc, displayLabel);
      return;
    }

    setAlertTask(task);
    const currentSettings = settingsRef.current;
    const ringtoneId = task.ringtone_id ?? currentSettings.defaultRingtoneId;
    void playRingtone(ringtoneId, currentSettings.ringtoneVolume, currentSettings.ringtoneLoop);
  };

  executeAlarmActionRef.current = executeAlarmAction;
  handleIncomingAlarmRef.current = (taskId: string, action: string) => {
    if (!session || passwordRecoveryMode) {
      pendingAlarmActionRef.current = { taskId, action };
      return;
    }
    const matchedTask = tasksRef.current.find((t) => t.id === taskId && !t.deleted_at);
    if (matchedTask) {
      pendingAlarmActionRef.current = null;
      executeAlarmAction(matchedTask, action);
    } else {
      pendingAlarmActionRef.current = { taskId, action };
    }
  };

  // Handle deep-linked alarm notifications (?alarmTaskId=...&alarmAction=...) & queued tap actions once tasks load
  useEffect(() => {
    if (!session || passwordRecoveryMode || tasks.length === 0) return;

    const params = new URLSearchParams(window.location.search);
    const urlTaskId = params.get('alarmTaskId');
    if (urlTaskId) {
      const matchedTask = tasks.find((t) => t.id === urlTaskId && !t.deleted_at);
      if (matchedTask) {
        const urlAction = params.get('alarmAction') || 'open';
        window.history.replaceState({}, '', window.location.pathname);
        pendingAlarmActionRef.current = null;
        executeAlarmActionRef.current(matchedTask, urlAction);
        return;
      }
    }

    const pending = pendingAlarmActionRef.current;
    if (pending) {
      const matchedTask = tasks.find((t) => t.id === pending.taskId && !t.deleted_at);
      if (matchedTask) {
        pendingAlarmActionRef.current = null;
        executeAlarmActionRef.current(matchedTask, pending.action);
      }
    }
  }, [session, passwordRecoveryMode, tasks]);

  // Subscribe to Service Worker notification actions, fallback browser notification clicks, and Capacitor native taps
  useEffect(() => {
    const handleSwMessage = (event: MessageEvent) => {
      const payload = event.data as
        | { type?: unknown; taskId?: unknown; action?: unknown }
        | null
        | undefined;
      if (!payload || payload.type !== 'TASKIFY_ALARM_ACTION') return;
      if (typeof payload.taskId !== 'string' || payload.taskId.trim().length === 0) return;
      const action = typeof payload.action === 'string' && payload.action ? payload.action : 'open';
      handleIncomingAlarmRef.current(payload.taskId, action);
    };

    const handleCustomAlarmEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ taskId?: unknown; action?: unknown }>).detail;
      if (!detail || typeof detail.taskId !== 'string' || detail.taskId.trim().length === 0) {
        return;
      }
      const action = typeof detail.action === 'string' && detail.action ? detail.action : 'open';
      handleIncomingAlarmRef.current(detail.taskId, action);
    };

    const swContainer =
      typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        ? navigator.serviceWorker
        : null;

    swContainer?.addEventListener('message', handleSwMessage);
    window.addEventListener('taskify-alarm-action', handleCustomAlarmEvent);

    const unregisterNativeTap = registerNativeNotificationTapListener((taskId, action) => {
      handleIncomingAlarmRef.current(taskId, action);
    });

    return () => {
      swContainer?.removeEventListener('message', handleSwMessage);
      window.removeEventListener('taskify-alarm-action', handleCustomAlarmEvent);
      unregisterNativeTap();
    };
  }, []);

  // Immediately check due reminders whenever the user unlocks their phone or switches back to Taskify
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        reminderEngineRef.current.checkNow();
      }
    };

    const handleWindowFocus = () => {
      reminderEngineRef.current.checkNow();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWindowFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, []);

  const openCreateModal = (isoDate?: string, timeHHmm?: string) => {
    setEditingTask(null);
    setEditorInitialDate(isoDate);
    setEditorInitialTime(timeHHmm);
    setEditorOpen(true);
  };

  const openEditModal = (task: Task) => {
    setEditingTask(task);
    setEditorInitialDate(undefined);
    setEditorInitialTime(undefined);
    setEditorOpen(true);
  };

  const inspectedTask = useMemo(
    () => (inspectedTaskId ? tasks.find((t) => t.id === inspectedTaskId) ?? null : null),
    [inspectedTaskId, tasks]
  );

  const sidebarCounts = useMemo(() => {
    const nowMs = Date.now();
    let today = 0;
    let overdue = 0;
    let upcoming = 0;
    let completed = 0;

    for (const t of tasks) {
      if (t.deleted_at) continue;
      if (isTaskToday(t)) today += 1;
      if (t.status === 'completed') completed += 1;
      else if (isTaskOverdue(t, nowMs)) overdue += 1;
      else if (isTaskUpcoming(t, nowMs)) upcoming += 1;
    }
    return { today, overdue, upcoming, completed };
  }, [tasks]);

  if (booting) {
    return (
      <div className="auth-page">
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-secondary)' }}>
          Loading Taskify offline database...
        </div>
      </div>
    );
  }

  if (!session || passwordRecoveryMode) {
    return (
      <>
        <AuthView
          onAuthenticated={(s) => void handleAuthenticated(s)}
          recoveryMode={passwordRecoveryMode}
          onPasswordUpdated={() => void handlePasswordUpdated()}
          onOtpFlowActive={(active) => {
            otpResetInProgressRef.current = active;
          }}
        />
        {toast && (
          <div className="toast" role="status" aria-live="polite">
            {toast}
          </div>
        )}
      </>
    );
  }

  const syncDotClass = !isOnline
    ? 'offline'
    : syncStatus === 'syncing'
      ? 'syncing'
      : syncStatus === 'error'
        ? 'error'
        : 'synced';

  const syncStatusLabel = !isOnline
    ? 'Offline (Queued)'
    : syncStatus === 'syncing'
      ? 'Syncing...'
      : syncStatus === 'error'
        ? 'Sync Attention'
        : 'Cloud Synced';

  return (
    <div className="app-shell">
      {/* Mobile Sidebar Backdrop */}
      <div
        className={`sidebar-backdrop ${mobileMenuOpen ? 'mobile-open' : ''}`}
        onClick={() => setMobileMenuOpen(false)}
      />

      {/* Sidebar */}
      <aside className={`sidebar ${mobileMenuOpen ? 'mobile-open' : ''}`}>
        <div className="row-between">
          <div className="brand-row">
            <div className="brand-mark">
              <Check size={19} strokeWidth={3} />
            </div>
            <div>
              <div className="brand-title">Taskify</div>
              <div className="brand-sub">by Rabbi Akanda</div>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-ghost btn-icon"
            style={{ display: mobileMenuOpen ? 'inline-flex' : 'none' }}
            aria-label="Close navigation menu"
            onClick={() => setMobileMenuOpen(false)}
          >
            <X size={17} />
          </button>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            openCreateModal();
            setMobileMenuOpen(false);
          }}
        >
          <Plus size={16} />
          New Scheduled Task
        </button>

        {/* Primary Views */}
        <nav className="nav-section" aria-label="Main views">
          <div className="nav-heading">Workspace</div>
          <button
            type="button"
            className={`nav-item ${activeView === 'dashboard' && activeSection === 'all' ? 'active' : ''}`}
            onClick={() => {
              setActiveView('dashboard');
              setActiveSection('all');
              setMobileMenuOpen(false);
            }}
          >
            <span className="nav-item-left">
              <LayoutDashboard size={16} />
              Dashboard
            </span>
            <span className="nav-badge">{tasks.length}</span>
          </button>

          <button
            type="button"
            className={`nav-item ${activeView === 'calendar' ? 'active' : ''}`}
            onClick={() => {
              setActiveView('calendar');
              setMobileMenuOpen(false);
            }}
          >
            <span className="nav-item-left">
              <CalendarDays size={16} />
              Calendar
            </span>
          </button>
        </nav>

        {/* Quick Focus Filters */}
        <nav className="nav-section" aria-label="Task filters">
          <div className="nav-heading">Smart Views</div>
          {(
            [
              { key: 'today', label: 'Today', count: sidebarCounts.today, danger: false },
              { key: 'overdue', label: 'Overdue', count: sidebarCounts.overdue, danger: true },
              { key: 'upcoming', label: 'Upcoming', count: sidebarCounts.upcoming, danger: false },
              { key: 'completed', label: 'Completed', count: sidebarCounts.completed, danger: false },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              className={`nav-item ${
                activeView === 'dashboard' && activeSection === item.key ? 'active' : ''
              }`}
              onClick={() => {
                setActiveView('dashboard');
                setActiveSection(item.key);
                setMobileMenuOpen(false);
              }}
            >
              <span>{item.label}</span>
              <span className={`nav-badge ${item.danger && item.count > 0 ? 'danger' : ''}`}>
                {item.count}
              </span>
            </button>
          ))}
        </nav>

        {/* Cloud Sync Status Card */}
        <div className="sidebar-card">
          <div className="row-between">
            <span className="row" style={{ gap: 7, fontSize: 12.5, fontWeight: 700 }}>
              <span className={`sync-dot ${syncDotClass}`} />
              {syncStatusLabel}
            </span>
            {isOnline ? (
              <Cloud size={15} style={{ color: 'var(--accent-teal)' }} />
            ) : (
              <CloudOff size={15} style={{ color: 'var(--amber)' }} />
            )}
          </div>

          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            {isOnline
              ? `Last sync: ${formatTimestampDisplay(lastSyncedAt)}`
              : `Offline persistence active · Last sync: ${formatTimestampDisplay(lastSyncedAt)}`}
          </div>

          {pendingSyncCount > 0 && (
            <div style={{ fontSize: 11.5, color: 'var(--amber)', fontWeight: 600 }}>
              {pendingSyncCount} pending change{pendingSyncCount > 1 ? 's' : ''} queued
            </div>
          )}

          {syncError && (
            <div style={{ fontSize: 11, color: 'var(--coral)', wordBreak: 'break-word' }}>
              {syncError}
            </div>
          )}

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={syncStatus === 'syncing'}
            onClick={() => void handleManualSync()}
          >
            <RefreshCw size={13} />
            {syncStatus === 'syncing' ? 'Syncing...' : 'Sync Now'}
          </button>
        </div>

        {/* Footer Controls */}
        <div className="sidebar-footer">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ width: '100%' }}
            onClick={() => {
              setRingtoneModalOpen(true);
              setMobileMenuOpen(false);
            }}
          >
            <Music size={14} />
            Alarms &amp; Ringtones
          </button>

          <div className="sidebar-card" style={{ gap: 8 }}>
            <div className="theme-picker" role="group" aria-label="Theme selector">
              <div className="theme-picker-header">
                <span className="row" style={{ gap: 5 }}>
                  <Palette size={12} />
                  Theme
                </span>
              </div>
              <div className="theme-picker-grid">
                {THEME_OPTIONS.map((opt) => {
                  const active = settings.theme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`theme-swatch-btn ${active ? 'active' : ''}`}
                      aria-pressed={active}
                      title={`Switch to ${opt.label} theme`}
                      onClick={() => handleSelectTheme(opt.id)}
                    >
                      <span
                        className="theme-swatch-dot"
                        style={{
                          background: `linear-gradient(135deg, ${opt.bgColor} 45%, ${opt.accentColor} 45%)`,
                        }}
                      />
                      <span className="theme-swatch-label">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="sidebar-card" style={{ gap: 6 }}>
            <div style={{ fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {session.displayName}
            </div>
            <div
              style={{
                fontSize: 11.5,
                color: 'var(--text-muted)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {session.email}
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ justifyContent: 'flex-start', paddingLeft: 0, color: 'var(--coral)' }}
              onClick={() => void handleSignOut()}
            >
              <LogOut size={13} />
              Sign Out
            </button>
          </div>

          <div
            style={{
              textAlign: 'center',
              fontSize: 11,
              color: 'var(--text-muted)',
              paddingTop: 2,
            }}
          >
            Developed by Rabbi Akanda
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="main-area">
        {/* Mobile Top Bar */}
        <header className="mobile-topbar">
          <button
            type="button"
            className="btn btn-secondary btn-icon"
            aria-label="Open navigation menu"
            onClick={() => setMobileMenuOpen(true)}
          >
            <Menu size={18} />
          </button>

          <div className="row" style={{ gap: 8 }}>
            <div className="brand-mark" style={{ width: 28, height: 28, borderRadius: 8 }}>
              <Check size={15} strokeWidth={3} />
            </div>
            <strong style={{ fontSize: 15 }}>Taskify</strong>
          </div>

          <button
            type="button"
            className="btn btn-primary btn-icon"
            aria-label="New task"
            onClick={() => openCreateModal()}
          >
            <Plus size={17} />
          </button>
        </header>

        <main className="main-content">
          {activeView === 'dashboard' ? (
            <Dashboard
              tasks={tasks}
              activeSection={activeSection}
              onChangeSection={setActiveSection}
              onQuickAdd={handleQuickAdd}
              onOpenCreateModal={() => openCreateModal()}
              onEditTask={openEditModal}
              onSelectTask={(t) => setInspectedTaskId(t.id)}
              onToggleComplete={(t) => void handleToggleComplete(t)}
              onOpenReschedule={(t) => setRescheduleTarget(t)}
              onDeleteTask={(t) => void handleDeleteTask(t)}
              onTestAlarm={handleTestAlarm}
            />
          ) : (
            <CalendarView
              tasks={tasks}
              onInspectTask={(t) => setInspectedTaskId(t.id)}
              onScheduleAt={(isoDate, timeHHmm) => openCreateModal(isoDate, timeHHmm)}
            />
          )}
        </main>
      </div>

      {/* Modals & Inspector Drawer */}
      <TaskEditorModal
        open={editorOpen}
        editingTask={editingTask}
        initialDateIso={editorInitialDate}
        initialTimeHHmm={editorInitialTime}
        ringtones={ringtones}
        defaultRingtoneId={settings.defaultRingtoneId}
        ringtoneVolume={settings.ringtoneVolume}
        onClose={() => setEditorOpen(false)}
        onSave={handleSaveTask}
        onOpenRingtoneManager={() => setRingtoneModalOpen(true)}
        onRingtoneUploaded={refreshRingtones}
      />

      <RescheduleModal
        task={rescheduleTarget}
        onClose={() => setRescheduleTarget(null)}
        onConfirmReschedule={handleConfirmReschedule}
      />

      <ReminderAlertModal
        task={alertTask}
        onComplete={(t) => void handleToggleComplete(t)}
        onReschedule={(t) => {
          stopRingtone();
          setAlertTask(null);
          setRescheduleTarget(t);
        }}
        onSnoozeUntil={(t, snoozeUntilUtc, displayLabel) =>
          void handleSnoozeTaskUntil(t, snoozeUntilUtc, displayLabel)
        }
        onMuteSound={stopRingtone}
        onDismiss={() => {
          stopRingtone();
          setAlertTask(null);
        }}
      />

      <TaskDetailDrawer
        task={inspectedTask}
        onClose={() => setInspectedTaskId(null)}
        onToggleComplete={(t) => void handleToggleComplete(t)}
        onReschedule={(t) => setRescheduleTarget(t)}
        onEdit={(t) => openEditModal(t)}
        onDelete={(t) => void handleDeleteTask(t)}
        onTestAlarm={handleTestAlarm}
      />

      <RingtoneModal
        open={ringtoneModalOpen}
        settings={settings}
        ringtones={ringtones}
        onClose={() => setRingtoneModalOpen(false)}
        onUpdateSettings={handleUpdateSettings}
        onRingtonesChanged={refreshRingtones}
      />

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
