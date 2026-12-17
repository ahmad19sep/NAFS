'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Plus, Trash2, Clock, AlertTriangle, Check, Flame, Sun, CalendarDays, CalendarRange,
  Timer, ChevronDown, CircleCheck, ArrowUp, Undo2,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import HistoryTeaserCard from '@/components/HistoryTeaserCard'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import Sheet from '@/components/ui/Sheet'
import Segmented from '@/components/ui/Segmented'
import SwipeRow, { type SwipeAction } from '@/components/ui/SwipeRow'
import ProgressRing from '@/components/ui/ProgressRing'
import Celebration from '@/components/ui/Celebration'
import { haptic } from '@/components/ui/haptic'
import { useToast } from '@/components/ui/Toast'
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

const TAB_OPTIONS = TABS.map((t) => {
  const Icon = t.icon
  return { value: t.key, label: t.label, icon: <Icon size={15} aria-hidden /> }
})

const PRIORITY_META: Record<TaskPriority, { label: string; name: string; dot: string; ring: string }> = {
  high:   { label: 'High', name: 'High priority',   dot: 'bg-red-500',  ring: 'border-red-400/80' },
  medium: { label: 'Med',  name: 'Medium priority', dot: 'bg-gold',     ring: 'border-gold/70' },
  low:    { label: 'Low',  name: 'Low priority',    dot: 'bg-white/30', ring: 'border-white/30' },
}

const PRIORITIES: TaskPriority[] = ['low', 'medium', 'high']

const PERIOD_WORD: Record<TaskType, string> = { daily: 'today', weekly: 'this week', monthly: 'this month' }
const OVERDUE_FROM: Record<TaskType, string> = { daily: 'from yesterday', weekly: 'from last week', monthly: 'from last month' }

/** How long an optimistic value may outlive its request while the server data catches up. */
const SETTLE_MS = 4000

const OFFLINE = 'Check your connection and try again.'

/** Active first by priority, then earliest due time, then newest. */
function byUrgency(a: Task, b: Task): number {
  const p = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
  if (p !== 0) return p
  if (a.due_time !== b.due_time) {
    if (!a.due_time) return 1
    if (!b.due_time) return -1
    return a.due_time < b.due_time ? -1 : 1
  }
  return a.created_at < b.created_at ? 1 : -1
}

export default function TasksClient({ tasks, today }: Props) {
  const router = useRouter()
  const toast = useToast()
  const [, startTransition] = useTransition()
  const [tab, setTab] = useState<TaskType>('daily')
  const [showCreate, setShowCreate] = useState(false)
  const [showDone, setShowDone] = useState(true)

  // Create / edit form state — the same form serves both; editingId decides which.
  const [editingId, setEditingId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [priority, setPriority] = useState<TaskPriority>('medium')
  const [dueTime, setDueTime] = useState('')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  // Fast add: one line, Enter, keep typing.
  const [quick, setQuick] = useState('')
  const [pendingAdds, setPendingAdds] = useState<{ key: string; title: string; type: TaskType }[]>([])
  const quickRetry = useRef<{ title: string; type: TaskType; id: string } | null>(null)

  // ---- optimistic layer ----
  // The server stays the source of truth: these only cover the gap between a
  // tap and the refreshed props arriving, and are dropped on failure.
  const [statusOverride, setStatusOverride] = useState<Record<string, Task['status']>>({})
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  // Tasks the API has confirmed that the server-rendered list does not include yet.
  const [extras, setExtras] = useState<Task[]>([])
  const inFlight = useRef<Set<string>>(new Set())
  // Deletes are tracked apart from toggles, so a swipe-to-delete made while a
  // tick is still saving is not silently ignored.
  const deleting = useRef<Set<string>>(new Set())
  const deleted = useRef<Set<string>>(new Set())
  // The state each task should end in; lets a tap (or Undo) made while a
  // request is still running be applied after it instead of being lost.
  const desired = useRef<Map<string, boolean>>(new Map())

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
        if (deleting.current.has(id) || (server.has(id) && recent(id))) next.add(id)
      })
      return next.size === prev.size ? prev : next
    })
    setExtras((prev) => {
      if (prev.length === 0) return prev
      const next = prev.filter((t) => !server.has(t.id))
      return next.length === prev.length ? prev : next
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

  // Server list plus anything just created that it has not delivered yet.
  const allTasks = useMemo(() => {
    if (extras.length === 0) return tasks
    const ids = new Set(tasks.map((t) => t.id))
    return [...extras.filter((t) => !ids.has(t.id)), ...tasks]
  }, [tasks, extras])

  // Filter tasks for the current tab
  const tabTasks = useMemo(() => allTasks.filter((t) => t.type === tab), [allTasks, tab])

  const currentAnchor = periodAnchorFor(tab, today)
  const prevAnchor = previousPeriodAnchor(tab, currentAnchor)

  // Visible: current period + grace (previous period), with optimistic status applied.
  const visible = useMemo(() => tabTasks
    .filter((t) => !hidden.has(t.id) && isCurrentOrGrace(t, today))
    .map((t) => {
      const s = statusOverride[t.id]
      return s && s !== t.status ? { ...t, status: s } : t
    }), [tabTasks, hidden, statusOverride, today])

  // Groups: what slipped (previous period, still open), what is left for this
  // period, and what is finished.
  const groups = useMemo(() => {
    const overdue: Task[] = []
    const todo: Task[] = []
    const done: Task[] = []
    for (const t of visible) {
      if (t.status === 'completed') done.push(t)
      else if (t.period_date === currentAnchor) todo.push(t)
      else overdue.push(t)
    }
    overdue.sort(byUrgency)
    todo.sort(byUrgency)
    done.sort((a, b) => {
      const aCur = a.period_date === currentAnchor ? 0 : 1
      const bCur = b.period_date === currentAnchor ? 0 : 1
      if (aCur !== bCur) return aCur - bCur
      return (b.completed_at ?? b.updated_at) < (a.completed_at ?? a.updated_at) ? -1 : 1
    })
    return { overdue, todo, done }
  }, [visible, currentAnchor])

  const currentTasks = visible.filter((t) => t.period_date === currentAnchor)
  const currentDone = currentTasks.filter((t) => t.status === 'completed').length
  const currentTotal = currentTasks.length
  const currentPct = currentTotal > 0 ? Math.round((currentDone / currentTotal) * 100) : 0
  const allDone = currentPct >= 100 && currentTotal > 0
  const tabPending = pendingAdds.filter((p) => p.type === tab)

  // History
  const history = useMemo(() => {
    if (tab === 'daily')   return computeDailyTasksHistory(tabTasks, today)
    if (tab === 'weekly')  return computeWeeklyTasksHistory(tabTasks, today, 12)
    return computeMonthlyTasksHistory(tabTasks, today, 6)
  }, [tab, tabTasks, today])

  const selectTab = useCallback((t: TaskType) => {
    // Non-urgent: the pressed state paints first, the list follows.
    startTransition(() => setTab(t))
  }, [])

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
    // Carry over whatever was typed in the fast-add field.
    if (quick.trim()) { setTitle(quick.trim()); setQuick('') }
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
      const b = await res.json().catch(() => ({}))
      if (!res.ok) {
        setFormError(b?.error || `Save failed (${res.status})`)
        return
      }
      requestId.current = ''   // saved — the next task is a new intent
      const saved = b?.task as Task | undefined
      if (saved?.id) {
        // Show the result now; the refresh replaces it with the server's copy.
        setExtras((x) => (isEdit
          ? x.map((e) => (e.id === saved.id ? saved : e))
          : [saved, ...x.filter((e) => e.id !== saved.id)]))
      }
      closeForm()
      refresh()
    } catch {
      // Network failure: keep the id so retrying is the same intent.
      setFormError('Not saved — check your connection and try again.')
    } finally {
      setSaving(false)
    }
  }

  // Fast add: medium priority, no note, into the open tab. The row appears
  // at once and the field is ready for the next one.
  async function submitQuick(e: FormEvent) {
    e.preventDefault()
    const text = quick.trim()
    if (!text) return
    const type = tab
    const prior = quickRetry.current
    // Re-sending the text that just failed is the same intent, not a second task.
    const rid = prior && prior.title === text && prior.type === type ? prior.id : newRequestId()
    setQuick('')
    setPendingAdds((p) => [{ key: rid, title: text, type }, ...p.filter((x) => x.key !== rid)])
    haptic('light')
    try {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: text, note: null, priority: 'medium', type, due_time: null, request_id: rid }),
      })
      const b = await res.json().catch(() => ({}))
      if (!res.ok) {
        quickRetry.current = { title: text, type, id: rid }
        setQuick((cur) => cur || text)
        toast.error('Task not added', { description: b?.error || 'Try again.' })
        return
      }
      quickRetry.current = null
      const saved = b?.task as Task | undefined
      if (saved?.id) setExtras((x) => [saved, ...x.filter((t) => t.id !== saved.id)])
      refresh()
    } catch {
      quickRetry.current = { title: text, type, id: rid }
      // Hand the text back unless something new has been typed meanwhile.
      setQuick((cur) => cur || text)
      toast.error('Task not added', { description: OFFLINE })
    } finally {
      setPendingAdds((p) => p.filter((x) => x.key !== rid))
    }
  }

  // Sends the state we want rather than asking the server to flip, so a retry
  // after a lost response cannot undo the task the user just completed.
  // One request per task at a time; a change made meanwhile is sent after it.
  const setCompleted = useCallback(async (t: Task, completed: boolean) => {
    desired.current.set(t.id, completed)
    // Show the result immediately; rolled back below if the request fails.
    setStatusOverride((p) => ({ ...p, [t.id]: completed ? 'completed' : 'active' }))
    if (inFlight.current.has(t.id)) return
    inFlight.current.add(t.id)
    try {
      for (;;) {
        const want = desired.current.get(t.id) ?? completed
        const res = await fetch(`/api/tasks/${t.id}/toggle`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ completed: want }),
        })
        const b = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error('rejected')
        const saved = b?.task as Task | undefined
        if (saved?.id) setExtras((x) => (x.some((e) => e.id === saved.id) ? x.map((e) => (e.id === saved.id ? saved : e)) : x))
        if ((desired.current.get(t.id) ?? want) === want) break
      }
    } catch {
      setStatusOverride((p) => {
        const next = { ...p }
        delete next[t.id]
        return next
      })
      // A task deleted meanwhile has nothing left to save.
      if (!deleting.current.has(t.id) && !deleted.current.has(t.id)) {
        toast.error('Change not saved', { description: OFFLINE })
      }
    } finally {
      desired.current.delete(t.id)
      settle(t.id)
      refresh()
    }
  }, [refresh, settle, toast])

  const toggleTask = useCallback((t: Task) => {
    const completed = t.status !== 'completed'
    haptic(completed ? 'success' : 'light')
    void setCompleted(t, completed)
  }, [setCompleted])

  // Swipe to complete moves the row out from under the finger, so it gets an Undo.
  const swipeComplete = useCallback((t: Task) => {
    haptic('success')
    void setCompleted(t, true)
    toast({
      id: 'task-completed',
      variant: 'success',
      title: 'Task completed',
      description: t.title,
      action: { label: 'Undo', onClick: () => { void setCompleted(t, false) } },
    })
  }, [setCompleted, toast])

  const swipeReopen = useCallback((t: Task) => {
    void setCompleted(t, false)
  }, [setCompleted])

  const undoDelete = useCallback(async (id: string) => {
    let ok = false
    try {
      const res = await fetch(`/api/tasks/${id}/restore`, { method: 'POST' })
      ok = res.ok
    } catch {
      ok = false
    }
    if (ok) deleted.current.delete(id)
    else toast.error('Task not restored', { description: OFFLINE })
    setHidden((p) => {
      if (!p.has(id)) return p
      const next = new Set(p)
      next.delete(id)
      return next
    })
    refresh()
  }, [refresh, toast])

  // Deleting is reversible, so it does not need a confirm() blocking the way.
  // The undo offer replaces it: quicker for the common case, and recoverable
  // for the mis-tap that the dialog was there to prevent.
  const deleteTask = useCallback(async (t: Task) => {
    if (deleting.current.has(t.id)) return
    deleting.current.add(t.id)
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
        toast.error('Task not deleted', { description: 'Try again.' })
      } else {
        deleted.current.add(t.id)
        setExtras((x) => (x.some((e) => e.id === t.id) ? x.filter((e) => e.id !== t.id) : x))
        // Only offer undo when the task can actually come back. Before the
        // migration the delete is permanent, and promising otherwise would be
        // worse than saying nothing.
        toast({
          id: `task-deleted-${t.id}`,
          title: 'Task deleted',
          description: t.title,
          action: body?.undoable ? { label: 'Undo', onClick: () => { void undoDelete(t.id) } } : undefined,
          duration: body?.undoable ? 8000 : undefined,
        })
      }
      refresh()
    } catch {
      unhide()
      toast.error('Task not deleted', { description: OFFLINE })
    } finally {
      deleting.current.delete(t.id)
      settledAt.current.set(t.id, Date.now())
      window.setTimeout(prune, SETTLE_MS + 100)
    }
  }, [prune, refresh, toast, undoDelete])

  const editingTask = editingId ? allTasks.find((t) => t.id === editingId) ?? null : null

  function deleteEditing() {
    if (!editingTask) return
    const t = editingTask
    closeForm()
    void deleteTask(t)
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
  // Built from the server's date string, so server and client render the same text.
  const dateLabel = new Date(`${today}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
  const nothingYet = visible.length === 0 && tabPending.length === 0
  const remainingCount = currentTotal - currentDone

  const rowProps = { today, onToggle: toggleTask, onEdit: openEdit, onDelete: deleteTask }

  return (
    <div className="page-shell page-stack">
      {/* Fires when the last task of the period is ticked, never on load or tab change. */}
      <Celebration key={tab} trigger={allDone} />

      <PageHeader
        title="Tasks"
        subtitle={dateLabel}
        actions={
          <button type="button" onClick={openCreate} className="btn btn-gold">
            <Plus size={18} aria-hidden /> New
          </button>
        }
      />

      <Segmented
        label="Task period"
        value={tab}
        onChange={selectTab}
        options={TAB_OPTIONS}
        className="[&>button]:min-h-[44px]"
      />

      <div className="flex flex-col gap-4 md:gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-x-6">
        {/* Aggregate progress card */}
        <section aria-label={`${periodNoun} progress`} className="nafs-card flex items-center gap-4 p-4 lg:col-start-2 lg:row-start-1">
          <ProgressRing
            value={currentDone}
            max={Math.max(1, currentTotal)}
            size={60}
            strokeWidth={6}
            color={allDone ? '#34d399' : '#C9A227'}
            label={`${currentPct}% done`}
          >
            {allDone
              ? <Check size={22} strokeWidth={3} className="anim-pop text-emerald-400" aria-hidden />
              : <span className="text-[15px] font-bold tabular-nums text-foreground">{currentPct}<span className="text-[10px] font-semibold text-muted-foreground">%</span></span>}
          </ProgressRing>
          <div className="min-w-0 flex-1">
            <p className="section-title truncate">{periodNoun} progress</p>
            <p className="mt-0.5 text-sm tabular-nums text-muted-foreground">
              {currentTotal === 0
                ? `Nothing planned for ${PERIOD_WORD[tab]}`
                : allDone
                  ? `All ${currentTotal} done`
                  : `${currentDone} of ${currentTotal} done · ${remainingCount} to go`}
            </p>
            {longestStreak > 0 && (
              <p className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold tabular-nums text-orange-400">
                <Flame size={13} aria-hidden /> Longest perfect run: {longestStreak} {longestLabel}
              </p>
            )}
          </div>
        </section>

        {/* Lists */}
        <div className="flex min-w-0 flex-col gap-4 md:gap-5 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          {/* Fast add */}
          <form onSubmit={submitQuick} className="relative">
            <label htmlFor="task-quick" className="sr-only">Add a {tab} task</label>
            <input
              id="task-quick"
              value={quick}
              onChange={(e) => setQuick(e.target.value)}
              placeholder={`Add a task for ${PERIOD_WORD[tab]}`}
              className="log-input pr-14"
              enterKeyHint="done"
              autoComplete="off"
              maxLength={200}
            />
            <button
              type="submit"
              disabled={!quick.trim()}
              aria-label="Add task"
              className={cn(
                'absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg transition-opacity duration-150',
                quick.trim() ? 'opacity-100' : 'pointer-events-none opacity-0',
              )}
            >
              <span className="btn-gold flex h-8 w-8 items-center justify-center">
                <ArrowUp size={18} strokeWidth={2.6} aria-hidden />
              </span>
            </button>
          </form>

          {/* Empty state */}
          {nothingYet && (
            <EmptyState
              icon={<TabIcon size={24} />}
              title={`No ${tab} tasks yet`}
              description={`Type one above and press return, or use New to set a priority${tab === 'daily' ? ' and a due time' : ''}.`}
            />
          )}

          {/* Overdue: previous period, still open */}
          {groups.overdue.length > 0 && (
            <section aria-labelledby="tasks-overdue">
              <div className="section-row">
                <h2 id="tasks-overdue" className="section-header text-red-300">Overdue · {OVERDUE_FROM[tab]}</h2>
                <span className="badge badge-red tabular-nums">{groups.overdue.length}</span>
              </div>
              <ul className="nafs-card list-group">
                {groups.overdue.map((t) => (
                  <TaskRow key={t.id} task={t} {...rowProps} onSwipeComplete={swipeComplete} onSwipeReopen={swipeReopen} />
                ))}
              </ul>
            </section>
          )}

          {/* This period, still to do */}
          {(groups.todo.length > 0 || tabPending.length > 0) && (
            <section aria-labelledby="tasks-todo">
              <div className="section-row">
                <h2 id="tasks-todo" className="section-header">{periodLabel(tab, currentAnchor, today)}</h2>
                <span className="badge tabular-nums">{groups.todo.length + tabPending.length}</span>
              </div>
              <ul className="nafs-card list-group">
                {tabPending.map((p) => (
                  <li key={p.key} className="flex min-h-[56px] items-center gap-1 px-1.5 py-1.5 opacity-60" aria-busy="true">
                    <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center" aria-hidden>
                      <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/15 border-t-gold" />
                    </span>
                    <span className="min-w-0 flex-1 break-words py-2 text-[15px] font-medium leading-snug text-foreground">{p.title}</span>
                    <span className="sr-only">Saving</span>
                  </li>
                ))}
                {groups.todo.map((t) => (
                  <TaskRow key={t.id} task={t} {...rowProps} onSwipeComplete={swipeComplete} onSwipeReopen={swipeReopen} />
                ))}
              </ul>
            </section>
          )}

          {/* Everything for this period is ticked */}
          {allDone && groups.todo.length === 0 && tabPending.length === 0 && (
            <div className="notice items-center anim-fade">
              <CircleCheck size={18} className="flex-shrink-0 text-emerald-400" aria-hidden />
              <p className="min-w-0 flex-1">Everything for {PERIOD_WORD[tab]} is done.</p>
            </div>
          )}

          {/* Done */}
          {groups.done.length > 0 && (
            <section aria-labelledby="tasks-done">
              <div className="section-row">
                <h2 id="tasks-done" className="section-header">Done</h2>
                <button
                  type="button"
                  onClick={() => setShowDone((v) => !v)}
                  aria-expanded={showDone}
                  aria-controls="tasks-done-list"
                  className="-my-2 -mr-2 inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-[13px] font-semibold tabular-nums text-muted-foreground"
                >
                  {groups.done.length} {showDone ? 'shown' : 'hidden'}
                  <ChevronDown size={16} aria-hidden className={cn('transition-transform duration-200', showDone && 'rotate-180')} />
                </button>
              </div>
              {showDone && (
                <ul id="tasks-done-list" className="nafs-card list-group">
                  {groups.done.map((t) => (
                    <TaskRow key={t.id} task={t} {...rowProps} onSwipeComplete={swipeComplete} onSwipeReopen={swipeReopen}
                      fromPrevious={t.period_date !== currentAnchor ? periodLabel(tab, prevAnchor, today) : undefined} />
                  ))}
                </ul>
              )}
            </section>
          )}

          {!nothingYet && (
            <p className="px-1 text-xs leading-relaxed text-muted-foreground [@media(hover:hover)]:hidden">
              Swipe right to complete, left to delete.
            </p>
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
        dismissible={!saving}
        title={editingId ? 'Edit task' : `New ${tabMeta.label.toLowerCase()} task`}
        footer={
          <>
            <button type="button" onClick={closeForm} disabled={saving} className="btn btn-secondary flex-1">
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
              placeholder="What needs doing?" className="log-input" autoFocus={!editingId}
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

          {/* Actions on the task being edited */}
          {editingTask && (
            <div className="flex gap-2 border-t border-white/[0.08] pt-4">
              {editingTask.status === 'active' && (
                <Link href={`/focus?task=${editingTask.id}`} prefetch={false} className="btn btn-secondary min-w-0 flex-1">
                  <Timer size={17} aria-hidden /> <span className="truncate">Focus on this</span>
                </Link>
              )}
              <button type="button" onClick={deleteEditing} disabled={saving} className="btn btn-danger min-w-0 flex-1">
                <Trash2 size={17} aria-hidden /> Delete
              </button>
            </div>
          )}
        </div>
      </Sheet>
    </div>
  )
}

// ============================================================
// Row
// ============================================================
const TaskRow = memo(function TaskRow({
  task, today, fromPrevious, onToggle, onEdit, onDelete, onSwipeComplete, onSwipeReopen,
}: {
  task: Task; today: string
  /** Set on finished rows that belong to the previous period, e.g. "Yesterday". */
  fromPrevious?: string
  onToggle: (t: Task) => void; onEdit: (t: Task) => void; onDelete: (t: Task) => void
  onSwipeComplete: (t: Task) => void; onSwipeReopen: (t: Task) => void
}) {
  const missed = isMissed(task, today)
  const done = task.status === 'completed'
  const dueLabel = formatDueTime(task.due_time)
  const meta = PRIORITY_META[task.priority]

  // The countdown depends on the device clock, so it is worked out after
  // mount (never during server render) and refreshed every minute.
  const [minsLeft, setMinsLeft] = useState<number | null>(null)
  useEffect(() => {
    if (!task.due_time || done || missed) { setMinsLeft(null); return }
    const calc = () => setMinsLeft(minutesUntilDue(task, today))
    calc()
    const id = setInterval(calc, 60_000)
    return () => clearInterval(id)
  }, [task, today, done, missed])

  const soon = minsLeft !== null && minsLeft > 0 && minsLeft <= 60
  const urgent = minsLeft !== null && minsLeft > 0 && minsLeft <= 30
  const late = minsLeft !== null && minsLeft <= 0

  const start = useMemo<SwipeAction>(() => (done
    ? { label: 'Not done', icon: <Undo2 size={16} aria-hidden />, tone: 'neutral', onAction: () => onSwipeReopen(task) }
    : { label: 'Complete', icon: <Check size={16} strokeWidth={3} aria-hidden />, tone: 'green', onAction: () => onSwipeComplete(task) }
  ), [done, task, onSwipeComplete, onSwipeReopen])
  const end = useMemo<SwipeAction>(() => (
    { label: 'Delete', icon: <Trash2 size={16} aria-hidden />, tone: 'red', onAction: () => onDelete(task) }
  ), [task, onDelete])

  return (
    <li>
      {/* The row has its own buttons for both actions, so the hover fallback is not needed. */}
      <SwipeRow start={start} end={end} hideFallback>
        <div className={cn(
          'flex min-h-[56px] items-start gap-0.5 px-1.5 py-1.5 transition-colors',
          urgent && 'bg-red-500/[0.07]',
        )}>
          {/* Check */}
          <button type="button" onClick={() => onToggle(task)}
            role="checkbox" aria-checked={done}
            aria-label={`${done ? 'Mark not done' : 'Mark done'}: ${task.title}`}
            className="pressable flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl">
            <span className={cn(
              'flex h-6 w-6 items-center justify-center rounded-full border-2 transition-colors duration-150',
              done ? 'border-emerald-400 bg-emerald-400' : meta.ring,
            )}>
              {done && <Check size={14} strokeWidth={3.2} className="anim-pop text-[#0B1A2B]" aria-hidden />}
            </span>
          </button>

          {/* Body — tap to edit */}
          <button type="button" onClick={() => onEdit(task)} aria-label={`Edit ${task.title}, ${meta.name}`}
            className="pressable-dim min-w-0 flex-1 self-stretch rounded-xl py-2.5 pr-1 text-left">
            <span className={cn('block break-words text-[15px] font-medium leading-snug',
              done ? 'text-muted-foreground line-through decoration-white/30' : 'text-foreground'
            )}>
              {task.title}
            </span>
            {task.note && (
              <span className={cn('mt-0.5 block break-words text-[13px] leading-snug text-muted-foreground', done && 'opacity-70')}>
                {task.note}
              </span>
            )}
            {((task.priority === 'high' && !done) || (dueLabel && !done) || fromPrevious) && (
              <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                {task.priority === 'high' && !done && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-red-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-red-500" aria-hidden />
                    High
                  </span>
                )}
                {dueLabel && !done && (
                  <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums',
                    missed || late ? 'bg-red-500/10 text-red-300'
                    : urgent ? 'border border-red-500/30 bg-red-500/20 text-red-200'
                    : soon ? 'border border-orange-500/30 bg-orange-500/15 text-orange-300'
                    : 'bg-white/[0.06] text-muted-foreground'
                  )}>
                    {soon ? <AlertTriangle size={11} aria-hidden /> : <Clock size={11} aria-hidden />}
                    {dueLabel}
                    {minsLeft !== null && minsLeft > 0 && minsLeft <= 90 && <span>· {minsLeft}m left</span>}
                    {late && <span>· overdue</span>}
                  </span>
                )}
                {fromPrevious && (
                  <span className="text-[11px] font-medium text-muted-foreground">{fromPrevious}</span>
                )}
              </span>
            )}
          </button>

          {/* Focus on this */}
          {!done && (
            <Link href={`/focus?task=${task.id}`} prefetch={false}
              aria-label={`Focus on ${task.title}`} title="Focus on this" className="icon-btn">
              <Timer size={18} aria-hidden />
            </Link>
          )}

          {/* Delete — swipe covers touch; this is the pointer and keyboard route */}
          <button type="button" onClick={() => onDelete(task)} aria-label={`Delete ${task.title}`}
            className="icon-btn hidden [@media(hover:hover)_and_(pointer:fine)]:inline-flex">
            <Trash2 size={17} aria-hidden />
          </button>
        </div>
      </SwipeRow>
    </li>
  )
})
