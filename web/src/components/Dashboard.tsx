import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  Clock,
  Edit3,
  Info,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import type { DashboardSection, Priority, Task } from '../types';
import {
  daysUntilAutoDelete,
  defaultNextTimeHHmm,
  formatRepeatRuleLabel,
  formatScheduledDisplay,
  isTaskOverdue,
  isTaskToday,
  isTaskUpcoming,
  todayLocalIso,
} from '../lib/utils';

export interface DashboardProps {
  tasks: Task[];
  activeSection: DashboardSection;
  onChangeSection: (section: DashboardSection) => void;
  onQuickAdd: (title: string, dateIso: string, timeHHmm: string, priority: Priority) => Promise<void>;
  onOpenCreateModal: () => void;
  onEditTask: (task: Task) => void;
  onSelectTask: (task: Task) => void;
  onToggleComplete: (task: Task) => void;
  onOpenReschedule: (task: Task) => void;
  onDeleteTask: (task: Task) => void;
  onTestAlarm: (task: Task) => void;
}

export function Dashboard({
  tasks,
  activeSection,
  onChangeSection,
  onQuickAdd,
  onOpenCreateModal,
  onEditTask,
  onSelectTask,
  onToggleComplete,
  onOpenReschedule,
  onDeleteTask,
  onTestAlarm,
}: DashboardProps) {
  const [quickTitle, setQuickTitle] = useState('');
  const [quickTime, setQuickTime] = useState(defaultNextTimeHHmm());
  const [quickPriority, setQuickPriority] = useState<Priority>('medium');
  const [quickBusy, setQuickBusy] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<'all' | Priority>('all');

  const stats = useMemo(() => {
    const nowMs = Date.now();
    let todayTotal = 0;
    let todayCompleted = 0;
    let overdue = 0;
    let upcoming = 0;
    let completed = 0;

    for (const task of tasks) {
      if (task.deleted_at) continue;
      const isToday = isTaskToday(task);
      if (isToday) {
        todayTotal += 1;
        if (task.status === 'completed') todayCompleted += 1;
      }
      if (task.status === 'completed') {
        completed += 1;
      } else if (isTaskOverdue(task, nowMs)) {
        overdue += 1;
      } else if (isTaskUpcoming(task, nowMs)) {
        upcoming += 1;
      }
    }

    const progressPct = todayTotal > 0 ? Math.round((todayCompleted / todayTotal) * 100) : 0;
    return { todayTotal, todayCompleted, overdue, upcoming, completed, progressPct };
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    const nowMs = Date.now();
    const q = searchQuery.trim().toLowerCase();

    return tasks.filter((task) => {
      if (task.deleted_at) return false;

      if (activeSection === 'today' && !isTaskToday(task)) return false;
      if (activeSection === 'overdue' && !isTaskOverdue(task, nowMs)) return false;
      if (activeSection === 'upcoming' && !isTaskUpcoming(task, nowMs)) return false;
      if (activeSection === 'completed' && task.status !== 'completed') return false;

      if (priorityFilter !== 'all' && task.priority !== priorityFilter) return false;

      if (q) {
        const hay = `${task.title} ${task.description} ${task.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [tasks, activeSection, priorityFilter, searchQuery]);

  const handleQuickSubmit = async (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    if (!quickTitle.trim()) return;
    setQuickBusy(true);
    try {
      await onQuickAdd(quickTitle.trim(), todayLocalIso(), quickTime, quickPriority);
      setQuickTitle('');
    } finally {
      setQuickBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Header Row */}
      <div className="row-between" style={{ flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em' }}>
            Dashboard
          </h1>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 2 }}>
            Plan mindfully, honor your schedule, and reflect when plans shift.
          </div>
        </div>

        <button type="button" className="btn btn-primary" onClick={onOpenCreateModal}>
          <Plus size={16} />
          New Task
        </button>
      </div>

      {/* Stats Grid */}
      <div className="stats-grid">
        <button
          type="button"
          className={`stat-card ${activeSection === 'today' ? 'active' : ''}`}
          onClick={() => onChangeSection(activeSection === 'today' ? 'all' : 'today')}
        >
          <span className="stat-label">Today’s Tasks</span>
          <span className="stat-value" style={{ color: 'var(--accent-teal)' }}>
            {stats.todayTotal}
          </span>
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            {stats.todayCompleted} completed today
          </span>
        </button>

        <button
          type="button"
          className={`stat-card ${activeSection === 'overdue' ? 'active' : ''}`}
          onClick={() => onChangeSection(activeSection === 'overdue' ? 'all' : 'overdue')}
        >
          <span className="stat-label">Overdue</span>
          <span className="stat-value" style={{ color: stats.overdue > 0 ? 'var(--coral)' : 'var(--text-primary)' }}>
            {stats.overdue}
          </span>
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            {stats.overdue > 0 ? 'Needs action or mindful reschedule' : 'All caught up'}
          </span>
        </button>

        <button
          type="button"
          className={`stat-card ${activeSection === 'upcoming' ? 'active' : ''}`}
          onClick={() => onChangeSection(activeSection === 'upcoming' ? 'all' : 'upcoming')}
        >
          <span className="stat-label">Upcoming</span>
          <span className="stat-value" style={{ color: 'var(--amber)' }}>
            {stats.upcoming}
          </span>
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Scheduled ahead</span>
        </button>

        <button
          type="button"
          className={`stat-card ${activeSection === 'completed' ? 'active' : ''}`}
          onClick={() => onChangeSection(activeSection === 'completed' ? 'all' : 'completed')}
        >
          <span className="stat-label">Completed</span>
          <span className="stat-value" style={{ color: 'var(--emerald)' }}>
            {stats.completed}
          </span>
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Kept for 30 days</span>
        </button>
      </div>

      {/* Daily Progress Card */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="row-between">
          <span style={{ fontSize: 13.5, fontWeight: 700 }}>Today’s Progress</span>
          <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent-teal)' }}>
            {stats.progressPct}% ({stats.todayCompleted}/{stats.todayTotal})
          </span>
        </div>
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${stats.progressPct}%` }} />
        </div>
      </div>

      {/* Quick Add Bar */}
      <form
        onSubmit={handleQuickSubmit}
        className="card"
        style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}
      >
        <input
          type="text"
          className="input"
          style={{ flex: '1 1 240px' }}
          placeholder="Quick-add a task for today (press Enter)..."
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
        />
        <input
          type="time"
          className="input"
          style={{ width: 126 }}
          aria-label="Quick add time"
          value={quickTime}
          onChange={(e) => setQuickTime(e.target.value)}
        />
        <select
          className="select"
          style={{ width: 124 }}
          aria-label="Quick add priority"
          value={quickPriority}
          onChange={(e) => setQuickPriority(e.target.value as Priority)}
        >
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </select>
        <button type="submit" className="btn btn-primary" disabled={quickBusy || !quickTitle.trim()}>
          <Plus size={15} />
          Add Today
        </button>
      </form>

      {/* Search + Section + Priority Filter Bar */}
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 400 }}>
          <Search
            size={15}
            style={{
              position: 'absolute',
              left: 12,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--text-muted)',
            }}
          />
          <input
            type="search"
            className="input"
            style={{ paddingLeft: 36 }}
            placeholder="Search tasks, notes, or categories..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="row-wrap">
          {(['all', 'today', 'overdue', 'upcoming', 'completed'] as DashboardSection[]).map(
            (sec) => (
              <button
                key={sec}
                type="button"
                className={`chip ${activeSection === sec ? 'active' : ''}`}
                onClick={() => onChangeSection(sec)}
              >
                {sec.charAt(0).toUpperCase() + sec.slice(1)}
              </button>
            )
          )}

          <select
            className="select"
            style={{ width: 132, height: 32, fontSize: 12 }}
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as 'all' | Priority)}
          >
            <option value="all">All Priorities</option>
            <option value="high">High Priority</option>
            <option value="medium">Medium Priority</option>
            <option value="low">Low Priority</option>
          </select>
        </div>
      </div>

      {/* 30-Day Post-Completion Retention Notice Banner */}
      <div className="notice-banner">
        <div className="row" style={{ gap: 9 }}>
          <Info size={16} style={{ color: 'var(--accent-teal)', flexShrink: 0 }} />
          <span>
            <strong>30-Day Auto-Delete Policy:</strong> Completed tasks and their reschedule
            histories are automatically and permanently purged 30 days after completion both offline
            and in Supabase.
          </span>
        </div>
      </div>

      {/* Task List */}
      {filteredTasks.length === 0 ? (
        <div
          className="card"
          style={{
            textAlign: 'center',
            padding: '40px 20px',
            color: 'var(--text-secondary)',
          }}
        >
          <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 6 }}>
            No tasks match this view
          </div>
          <div style={{ fontSize: 13, marginBottom: 16 }}>
            Use Quick-Add above or create a detailed scheduled task with an offline alarm.
          </div>
          <button type="button" className="btn btn-primary" onClick={onOpenCreateModal}>
            <Plus size={15} />
            Create Your Next Task
          </button>
        </div>
      ) : (
        <div className="task-list">
          {filteredTasks.map((task) => {
            const overdue = isTaskOverdue(task);
            const isCompleted = task.status === 'completed';
            const remainingDays = isCompleted ? daysUntilAutoDelete(task.completed_at) : null;

            const cardClass = [
              'task-card',
              overdue ? 'overdue' : '',
              !isCompleted && task.status === 'rescheduled' && !overdue ? 'rescheduled' : '',
              isCompleted ? 'completed' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <div key={task.id} className={cardClass}>
                <button
                  type="button"
                  className={`task-check ${isCompleted ? 'checked' : ''}`}
                  title={isCompleted ? 'Reopen task' : 'Mark completed'}
                  aria-label={isCompleted ? 'Reopen task' : 'Mark completed'}
                  onClick={() => onToggleComplete(task)}
                >
                  {isCompleted && <Check size={14} strokeWidth={3} />}
                </button>

                <div className="task-body" onClick={() => onSelectTask(task)}>
                  <h3 className="task-title">{task.title}</h3>
                  {task.description && <p className="task-desc">{task.description}</p>}

                  <div className="task-meta">
                    <span className={`pill ${overdue ? 'pill-overdue' : ''}`}>
                      <Clock size={11} />
                      {formatScheduledDisplay(task.scheduled_at)}
                    </span>

                    <span className={`pill pill-${task.priority}`}>
                      {task.priority.charAt(0).toUpperCase() + task.priority.slice(1)}
                    </span>

                    <span className="pill">{task.category}</span>

                    {task.repeat_rule !== 'once' && (
                      <span className="pill pill-repeat">
                        ↻ {formatRepeatRuleLabel(task.repeat_rule)}
                      </span>
                    )}

                    {overdue && (
                      <span className="pill pill-overdue">
                        <AlertTriangle size={11} />
                        Overdue
                      </span>
                    )}

                    {task.reschedule_count > 0 && (
                      <span className="pill pill-rescheduled">
                        <RotateCcw size={11} />
                        Rescheduled ×{task.reschedule_count}
                      </span>
                    )}

                    {task.reminder_enabled ? (
                      <span className="pill pill-teal">
                        <Bell size={11} />
                        {task.reminder_offset_minutes > 0
                          ? `-${task.reminder_offset_minutes}m`
                          : 'On time'}
                      </span>
                    ) : (
                      <span className="pill">
                        <BellOff size={11} />
                        Silent
                      </span>
                    )}

                    {remainingDays !== null && (
                      <span className="pill">
                        Auto-deletes in {remainingDays}d
                      </span>
                    )}
                  </div>
                </div>

                <div className="task-actions">
                  {!isCompleted && (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        title="Mindful Reschedule (requires reason)"
                        onClick={() => onOpenReschedule(task)}
                      >
                        <RotateCcw size={13} />
                        Reschedule
                      </button>

                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        title="Test Reminder Alarm"
                        onClick={() => onTestAlarm(task)}
                      >
                        <Bell size={15} />
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    title="Edit task"
                    onClick={() => onEditTask(task)}
                  >
                    <Edit3 size={15} />
                  </button>

                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    title="Delete task"
                    style={{ color: 'var(--coral)' }}
                    onClick={() => onDeleteTask(task)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
