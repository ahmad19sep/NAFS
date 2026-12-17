'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import {
  Plus, X, Trash2, Clock, AlertTriangle, Check, Flame, Sun, CalendarDays, CalendarRange,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import HistoryTeaserCard from '@/components/HistoryTeaserCard'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import Sheet from '@/components/ui/Sheet'
import {
  computeDailyTasksHistory, computeWeeklyTasksHistory, computeMonthlyTasksHistory,
} from '@/lib/history'
import {
  periodAnchorFor, previousPeriodAnchor, periodLabel, isMissed, isCurrentOrGrace, PRIORITY_RANK,
  minutesUntilDue, formatDueTime,
  type Task, type TaskType, type TaskPriority,
} from '@/lib/tasks'

/** Opaque, unique per creation intent. randomUUID needs a secure context. */
function newRequestId(): string {
  return globalThis.crypto?.randomUUID?.()
    ?? `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

interface Props {
  tasks: Task[]
  today: string
}

const TABS: { key: TaskType; label: string; emoji: string; icon: typeof Sun }[] = [
  { key: 'daily',   label: 'Daily',   emoji: '☀️', icon: Sun },
  { key: 'weekly',  label: 'Weekly',  emoji: '📅', icon: CalendarDays },
  { key: 'monthly', label: 'Monthly', emoji: '🗓️', icon: CalendarRange },
]

const PRIORITY_META: Record<TaskPriority, { label: string; color: string; dot: string }> = {
  high:   { label: 'High',   color: 'text-red-300',    dot: 'bg-red-500' },
  medium: { label: 'Med',    color: 'text-gold',       dot: 'bg-gold' },
  low:    { label: 'Low',    color: 'text-muted-foreground', dot: 'bg-white/30' },
}

const PRIORITIES: TaskPriority[] = ['low', 'medium', 'high']

/** How long an optimistic value may outlive its request while the server data catches up. */
const SETTLE_MS = 4000

export default function TasksClient({ tasks, today }: Props) {
  const router = useRouter()
  const [, startTransition] = useTransition()
  const [tab, setTab] = useState<TaskType>('daily')
  const [showCreate, setShowCreate] = useState(false)

  // Create / edit form state — the same form serves both; editingId decides which.
  const [editingId, setEditingId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [priority, setPriority] = useState<TaskPriority>('medium')
  const [dueTime, setDueTime] = useState('')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  // Errors from actions taken on the list itself (toggle / delete / restore).
  const [listError, setListError] = useState<string | null>(null)

  // ---- optimistic layer ----
  // The server stays the source of truth: these only cover the gap between a
  // tap and the refreshed props arriving, and are dropped on failure.
  const [statusOverride, setStatusOverride] = useState<Record<string, Task['status']>>({})
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const inFlight = useRef<Set<string>>(new Set())

  const settledAt = useRef<Map<string, number>>(new Map())
  const latestTasks = useRef(tasks)

  // Drops overrides the server has caught up with. Refreshes are queued, so
  // one that started before a request finished can land after it with the old
  // value; an override that still disagrees is kept for a short window rather
  // than letting the row flick back, then dropped so the server always wins.
  const prune = useCallback(() => {
    const server = new Map(latestTasks.current.map((t) => [t.id, t.status]))
    const now = Date.now()
    const recent = (id: string) => now - (settledAt.current.get(id) ?? 0) < SETTLE_MS
    setStatusOverride((prev) => {
      const ids = Object.keys(prev)
      if (ids.length === 0) return prev
      const next: Record<string, Task['status']> = {}
      for (const id of ids) {
        const s = server.get(id)
        if (inFlight.current.has(id) || (s !== undefined && s !== prev[id] && recent(id))) next[id] = prev[id]
      }
      return Object.keys(next).length === ids.length ? prev : next
    })
    setHidden((prev) => {
      if (prev.size === 0) return prev
      const next = new Set<string>()
      prev.forEach((id) => {
        if (inFlight.current.has(id) || (server.has(id) && recent(id))) next.add(id)
      })
      return next.size === prev.size ? prev : next
    })
  }, [])

  useEffect(() => {
    latestTasks.current = tasks
    prune()
  }, [tasks, prune])

  // Marks a request finished and guarantees its override is re-checked even
  // if no further refresh arrives.
  const settle = useCallback((id: string) => {
    inFlight.current.delete(id)
    settledAt.current.set(id, Date.now())
    window.setTimeout(prune, SETTLE_MS + 100)
  }, [prune])

  const refresh = useCallback(() => {
    startTransition(() => router.refresh())
  }, [router])

  // Filter tasks for the current tab
  const tabTasks = useMemo(() => tasks.filter((t) => t.type === tab), [tasks, tab])

  const currentAnchor = periodAnchorFor(tab, today)
  const prevAnchor = previousPeriodAnchor(tab, currentAnchor)

  // Visible: current period + grace (previous period)
  const visible = useMemo(() => tabTasks
    .filter((t) => !hidden.has(t.id) && isCurrentOrGrace(t, today))
    .map((t) => {
      const s = statusOverride[t.id]
      return s && s !== t.status ? { ...t, status: s } : t
    })
    .sort((a, b) => {
      // Current before grace
      const aCurr = a.period_date === currentAnchor ? 0 : 1
      const bCurr = b.period_date === currentAnchor ? 0 : 1
      if (aCurr !== bCurr) return aCurr - bCurr
      // Then by priority
      const pa = PRIORITY_RANK[a.priority]
      const pb = PRIORITY_RANK[b.priority]
      if (pa !== pb) return pa - pb
      // Then by status (active before completed)
      const sa = a.status === 'active' ? 0 : 1
      const sb = b.status === 'active' ? 0 : 1
      if (sa !== sb) return sa - sb
      return a.created_at < b.created_at ? 1 : -1
    }), [tabTasks, hidden, statusOverride, today, currentAnchor])

  const currentTasks = visible.filter((t) => t.period_date === currentAnchor)
  const graceTasks = visible.filter((t) => t.period_date === prevAnchor)
  const currentDone = currentTasks.filter((t) => t.status === 'completed').length
  const currentTotal = currentTasks.length
  const currentPct = currentTotal > 0 ? Math.round((currentDone / currentTotal) * 100) : 0
  const allDone = currentPct >= 100 && currentTotal > 0

  // History
  const history = useMemo(() => {
    if (tab === 'daily')   return computeDailyTasksHistory(tabTasks, today)
    if (tab === 'weekly')  return computeWeeklyTasksHistory(tabTasks, today, 12)
    return computeMonthlyTasksHistory(tabTasks, today, 6)
  }, [tab, tabTasks, today])

  function selectTab(t: TaskType) {
    // Non-urgent: the pressed state paints first, the list follows.
    startTransition(() => setTab(t))
  }

  // ---- form helpers ----
  const resetForm = useCallback(() => {
    setEditingId(null)
    setTitle(''); setNote(''); setPriority('medium'); setDueTime('')
    setFormError(null)
  }, [])
  const closeForm = useCallback(() => {
    setShowCreate(false)
    resetForm()
  }, [resetForm])
  function openCreate() {
    resetForm()
    setShowCreate(true)
  }
  const openEdit = useCallback((t: Task) => {
    setEditingId(t.id)
    setTitle(t.title)
    setNote(t.note ?? '')
    setPriority(t.priority)
    setDueTime(t.due_time ? t.due_time.slice(0, 5) : '')
    setFormError(null)
    setShowCreate(true)
  }, [])

  // ---- API actions ----
  // One id per creation intent. It survives a failed attempt, so pressing Save
  // again after a dropped connection is recognised as the same task rather than
  // creating a second one. Cleared only once the task actually exists.
  const requestId = useRef<string>('')

  // A task's type sets its period anchor, so editing changes content only.
  async function saveTask() {
    if (!title.trim() || saving) return
    setSaving(true); setFormError(null)

    const isEdit = !!editingId
    if (!isEdit && !requestId.current) requestId.current = newRequestId()

    try {
      const res = await fetch(isEdit ? `/api/tasks/${editingId}` : '/api/tasks', {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          note: note.trim() || null,
          priority,
          ...(isEdit ? {} : { type: tab, request_id: requestId.current }),
          due_time: tab === 'daily' && dueTime ? dueTime : null,
        }),
      })
      if (!res.ok) {
        const b = await res.json().catch(() => ({}))
        setFormError(b?.error || `Save failed (${res.status})`)
        return
      }
      requestId.current = ''   // saved — the next task is a new intent
      closeForm()
      refresh()
    } catch {
      // Network failure: keep the id so retrying is the same intent.
      setFormError('Not saved — check your connection and try again.')
    } finally {
      setSaving(false)
    }
  }

  // Sends the state we want rather than asking the server to flip, so a retry
  // after a lost response cannot undo the task the user just completed.
  // In-flight ids are held so a double-tap is one request, not two.
  const toggleTask = useCallback(async (t: Task) => {
    if (inFlight.current.has(t.id)) return
    inFlight.current.add(t.id)
    const completed = t.status !== 'completed'
    setListError(null)
    // Show the result immediately; rolled back below if the request fails.
    setStatusOverride((p) => ({ ...p, [t.id]: completed ? 'completed' : 'active' }))
    const rollback = () => setStatusOverride((p) => {
      const next = { ...p }
      delete next[t.id]
      return next
    })
    try {
      const res = await fetch(`/api/tasks/${t.id}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed }),
      })
      if (!res.ok) {
        rollback()
        setListError('That change was not saved. Try again.')
      }
      refresh()
    } catch {
      rollback()
      setListError('That change was not saved — check your connection and try again.')
    } finally {
      settle(t.id)
    }
  }, [refresh, settle])

  // Deleting is reversible, so it does not need a confirm() blocking the way.
  // The undo offer replaces it: quicker for the common case, and recoverable
  // for the mis-tap that the dialog was there to prevent.
  const [undo, setUndo] = useState<{ id: string; title: string } | null>(null)

  const deleteTask = useCallback(async (t: Task) => {
    if (inFlight.current.has(t.id)) return
    inFlight.current.add(t.id)
    setUndo(null)
    setListError(null)
    // Remove the row straight away; it returns if the server refuses.
    setHidden((p) => new Set(p).add(t.id))
    const unhide = () => setHidden((p) => {
      const next = new Set(p)
      next.delete(t.id)
      return next
    })
    try {
      const res = await fetch(`/api/tasks/${t.id}`, { method: 'DELETE' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        unhide()
        setListError('That task could not be deleted. Try again.')
      }
      refresh()

      // Only offer undo when the task can actually come back. Before the
      // migration the delete is permanent, and promising otherwise would be worse
      // than saying nothing.
      if (res.ok && body?.undoable) setUndo({ id: t.id, title: t.title })
    } catch {
      unhide()
      setListError('That task could not be deleted — check your connection and try again.')
    } finally {
      settle(t.id)
    }
  }, [refresh, settle])

  async function undoDelete() {
    if (!undo) return
    const id = undo.id
    setUndo(null)
    try {
      const res = await fetch(`/api/tasks/${id}/restore`, { method: 'POST' })
      if (!res.ok) setListError('That task could not be restored.')
    } catch {
      setListError('That task could not be restored.')
    }
    setHidden((p) => {
      if (!p.has(id)) return p
      const next = new Set(p)
      next.delete(id)
      return next
    })
    refresh()
  }

  // Period title (for the aggregate)
  const periodNoun = tab === 'daily' ? "Today's" : tab === 'weekly' ? "This week's" : "This month's"
  const longestLabel = tab === 'daily' ? 'days' : tab === 'weekly' ? 'weeks' : 'months'

  // Longest streak of perfect periods (100%) going back
  const longestStreak = useMemo(() => {
    let cur = 0, longest = 0
    for (const d of history) {
      if (d.max === 0) continue
      if (d.pct === 100) { cur++; longest = Math.max(longest, cur) }
      else cur = 0
    }
    return longest
  }, [history])

  const tabMeta = TABS.find((t) => t.key === tab)!
  const TabIcon = tabMeta.icon

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="Tasks"
        subtitle={new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
        actions={
          <button type="button" onClick={openCreate} className="btn btn-gold">
            <Plus size={18} aria-hidden /> New
          </button>
        }
      />

      {/* Tabs */}
      <div className="segmented" role="tablist" aria-label="Task period">
        {TABS.map((t) => {
          const Icon = t.icon
          return (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key}
              onClick={() => selectTab(t.key)}
              className="segmented-item min-h-[44px] pressable-dim">
              <Icon size={15} aria-hidden />{t.label}
            </button>
          )
        })}
      </div>

      {/* Undo stays until dismissed rather than timing out — a banner that
          disappears on its own is no use if you looked away. */}
      {undo && (
        <div className="notice items-center py-1.5 pr-1.5" role="status">
          <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
            Deleted <span className="font-medium text-foreground">{undo.title}</span>
          </p>
          <button type="button" onClick={undoDelete} className="btn btn-secondary btn-sm min-h-[44px] flex-shrink-0 text-gold">
            Undo
          </button>
          <button type="button" onClick={() => setUndo(null)} aria-label="Dismiss" className="icon-btn">
            <X size={18} aria-hidden />
          </button>
        </div>
      )}

      {listError && (
        <div className="notice notice-error items-center py-1.5 pr-1.5" role="alert">
          <p className="min-w-0 flex-1">{listError}</p>
          <button type="button" onClick={() => setListError(null)} aria-label="Dismiss" className="icon-btn">
            <X size={18} aria-hidden />
          </button>
        </div>
      )}

      <div className="flex flex-col gap-4 md:gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-x-6">
        {/* Aggregate progress card */}
        <section aria-label={`${periodNoun} progress`} className="nafs-card p-4 lg:col-start-2 lg:row-start-1">
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="section-title min-w-0 truncate">{periodNoun} progress</p>
            <span className={cn('text-2xl font-bold tabular-nums leading-none',
              allDone ? 'text-emerald-400' : currentPct >= 50 ? 'text-gold' : 'text-muted-foreground'
            )}>{currentPct}%</span>
          </div>
          <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={currentPct}>
            <div className="progress-fill" style={{ width: `${currentPct}%`, ...(allDone ? { background: '#34d399' } : null) }} />
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
            <span className="tabular-nums text-muted-foreground">{currentDone} / {currentTotal} done</span>
            {longestStreak > 0 && (
              <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-orange-400">
                <Flame size={13} aria-hidden /> longest perfect: {longestStreak} {longestLabel}
              </span>
            )}
          </div>
        </section>

        {/* Lists */}
        <div className="flex min-w-0 flex-col gap-4 md:gap-5 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          {/* Empty state */}
          {visible.length === 0 && (
            <EmptyState
              icon={<TabIcon size={24} />}
              title={`No ${tab} tasks yet`}
              description="Tap New to add one."
              action={
                <button type="button" onClick={openCreate} className="btn btn-gold">
                  <Plus size={18} aria-hidden /> New task
                </button>
              }
            />
          )}

          {/* Current period tasks */}
          {currentTasks.length > 0 && (
            <section>
              <div className="section-row">
                <h2 className="section-header">{periodLabel(tab, currentAnchor, today)}</h2>
              </div>
              <ul className="space-y-2">
                {currentTasks.map((t) => (
                  <TaskRow key={t.id} task={t} today={today}
                    onToggle={toggleTask} onEdit={openEdit} onDelete={deleteTask} />
                ))}
              </ul>
            </section>
          )}

          {/* Grace tasks (previous period) */}
          {graceTasks.length > 0 && (
            <section>
              <div className="section-row">
                <h2 className="section-header">
                  {periodLabel(tab, prevAnchor, today)} · grace window
                </h2>
              </div>
              <ul className="space-y-2">
                {graceTasks.map((t) => (
                  <TaskRow key={t.id} task={t} today={today}
                    onToggle={toggleTask} onEdit={openEdit} onDelete={deleteTask} />
                ))}
              </ul>
            </section>
          )}
        </div>

        {/* History teaser (period-aware) */}
        <div className="min-w-0 lg:col-start-2 lg:row-start-2">
          <HistoryTeaserCard
            days={history}
            title={tab === 'daily' ? 'Daily tasks history'
                  : tab === 'weekly' ? 'Weekly tasks history'
                  : 'Monthly tasks history'}
            subtitle={tab === 'daily' ? 'last 30 days · tap for breakdown'
                  : tab === 'weekly' ? 'last 12 weeks · tap for breakdown'
                  : 'last 6 months · tap for breakdown'}
            href={`/history?tab=tasks&period=${tab}`}
            emoji={tabMeta.emoji}
            accent="emerald"
          />
        </div>
      </div>

      {/* Create / edit sheet */}
      <Sheet
        open={showCreate}
        onClose={closeForm}
        title={editingId ? 'Edit task' : `New ${tabMeta.label.toLowerCase()} task`}
        footer={
          <>
            <button type="button" onClick={closeForm} className="btn btn-secondary flex-1">
              Cancel
            </button>
            <button type="button" onClick={saveTask} disabled={!title.trim() || saving}
              className="btn btn-gold flex-[2]">
              {saving ? 'Saving…' : editingId ? 'Save changes' : 'Create task'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label htmlFor="task-title" className="field-label">Task</label>
            <input id="task-title" value={title} onChange={(e) => setTitle(e.target.value)}
              placeholder="What needs doing?" className="log-input" autoFocus
              enterKeyHint="done" autoComplete="off"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && title.trim()) saveTask() }}
            />
          </div>
          <div>
            <label htmlFor="task-note" className="field-label">Note (optional)</label>
            <input id="task-note" value={note} onChange={(e) => setNote(e.target.value)}
              placeholder="Note (optional)" className="log-input" autoComplete="off" />
          </div>
          <div>
            <p className="field-label" id="task-priority-label">Priority</p>
            <div className="grid grid-cols-3 gap-2" role="group" aria-labelledby="task-priority-label">
              {PRIORITIES.map((p) => (
                <button key={p} type="button" onClick={() => setPriority(p)} aria-pressed={priority === p}
                  className={cn('pressable flex min-h-[44px] items-center justify-center gap-2 rounded-xl border text-sm font-semibold transition-colors',
                    priority === p
                      ? p === 'high' ? 'border-red-500/50 bg-red-500/15 text-red-300'
                      : p === 'medium' ? 'border-gold/50 bg-gold/15 text-gold'
                      : 'border-white/25 bg-white/10 text-foreground'
                      : 'border-white/10 bg-white/5 text-muted-foreground'
                  )}>
                  <span className={cn('h-2 w-2 rounded-full', PRIORITY_META[p].dot)} aria-hidden />
                  {PRIORITY_META[p].label}
                </button>
              ))}
            </div>
          </div>

          {/* Due time — daily only */}
          {tab === 'daily' && (
            <div>
              <label htmlFor="task-due" className="field-label flex items-center gap-1.5">
                <Clock size={13} aria-hidden /> Due time (optional)
              </label>
              <input id="task-due" type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)}
                className="log-input" />
              <p className="field-hint">
                You&apos;ll get a push alert 1 hour before and a high-priority alert 30 min before.
              </p>
            </div>
          )}
          {formError && (
            <div className="notice notice-error" role="alert">{formError}</div>
          )}
        </div>
      </Sheet>
    </div>
  )
}

// ============================================================
// Row
// ============================================================
const TaskRow = memo(function TaskRow({ task, today, onToggle, onEdit, onDelete }: {
  task: Task; today: string
  onToggle: (t: Task) => void; onEdit: (t: Task) => void; onDelete: (t: Task) => void
}) {
  const missed = isMissed(task, today)
  const done = task.status === 'completed'
  const minsLeft = !done && !missed ? minutesUntilDue(task, today) : null
  const dueLabel = formatDueTime(task.due_time)

  // Live re-render every minute so countdown stays accurate
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!task.due_time || done || missed) return
    const id = setInterval(() => setTick((t) => t + 1), 60_000)
    return () => clearInterval(id)
  }, [task.due_time, done, missed])

  return (
    <li className={cn(
      'flex items-start gap-1 rounded-2xl border p-1.5 transition-colors',
      done ? 'border-emerald-500/30 bg-emerald-500/[0.08]'
        : missed ? 'border-red-500/25 bg-red-500/[0.08]'
        : minsLeft !== null && minsLeft <= 30 && minsLeft > 0 ? 'border-red-500/40 bg-red-500/10 animate-pulse-gold'
        : minsLeft !== null && minsLeft <= 60 && minsLeft > 30 ? 'border-orange-500/40 bg-orange-500/[0.08]'
        : 'border-white/10 bg-white/5'
    )}>
      {/* Check */}
      <button type="button" onClick={() => onToggle(task)}
        role="checkbox" aria-checked={done}
        aria-label={`${done ? 'Mark not done' : 'Mark done'}: ${task.title}`}
        className="pressable flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl">
        <span className={cn(
          'flex h-6 w-6 items-center justify-center rounded-md border-2 transition-colors',
          done ? 'border-emerald-400 bg-emerald-400'
            : missed ? 'border-red-400/50'
            : 'border-white/30'
        )}>
          {done && <Check size={15} strokeWidth={3} className="text-[#0B1A2B]" aria-hidden />}
        </span>
      </button>

      {/* Body — tap to edit */}
      <button type="button" onClick={() => onEdit(task)} aria-label={`Edit ${task.title}`}
        className="pressable-dim min-w-0 flex-1 rounded-xl py-2 text-left">
        <span className={cn('block break-words text-[15px] font-semibold leading-snug',
          done ? 'text-emerald-300 line-through'
            : missed ? 'text-red-300/90 line-through'
            : 'text-foreground'
        )}>
          {task.title}
        </span>
        {task.note && (
          <span className={cn('mt-0.5 block break-words text-[13px] leading-snug text-muted-foreground', (done || missed) && 'opacity-80')}>
            {task.note}
          </span>
        )}
        <span className="mt-1.5 flex flex-wrap items-center gap-2">
          <span className={cn('inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider',
            PRIORITY_META[task.priority].color
          )}>
            <span className={cn('h-1.5 w-1.5 rounded-full', PRIORITY_META[task.priority].dot)} aria-hidden />
            {PRIORITY_META[task.priority].label}
          </span>
          {dueLabel && !done && (
            <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums',
              missed ? 'text-red-400 bg-red-500/10'
              : minsLeft !== null && minsLeft <= 30 && minsLeft > 0 ? 'text-red-300 bg-red-500/20 border border-red-500/30'
              : minsLeft !== null && minsLeft <= 60 && minsLeft > 30 ? 'text-orange-300 bg-orange-500/15 border border-orange-500/30'
              : minsLeft !== null && minsLeft < 0 ? 'text-red-400 bg-red-500/10'
              : 'text-muted-foreground bg-white/5'
            )}>
              {minsLeft !== null && minsLeft <= 60 && minsLeft > 0 && <AlertTriangle size={11} aria-hidden />}
              <Clock size={11} aria-hidden /> {dueLabel}
              {minsLeft !== null && minsLeft > 0 && minsLeft <= 90 && (
                <span>· {minsLeft}m left</span>
              )}
              {minsLeft !== null && minsLeft <= 0 && !done && (
                <span>· overdue</span>
              )}
            </span>
          )}
          {missed && (
            <span className="text-[11px] font-bold uppercase tracking-wider text-red-400">· missed</span>
          )}
        </span>
      </button>

      {/* Delete */}
      <button type="button" onClick={() => onDelete(task)} aria-label={`Delete ${task.title}`}
        className="icon-btn">
        <Trash2 size={17} aria-hidden />
      </button>
    </li>
  )
})
