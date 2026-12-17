'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import {
  Plus, MoreVertical, Bell, X, Pencil, Pause, Play, Trash2, BarChart3, Check, Minus, Sparkles, RefreshCw,
  Flame, Clock, CheckCircle2, Hash, Timer, BookOpen, Repeat, Trophy,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Habit, HabitLog, HabitType, ScheduleKind, Weekday } from '@/types'
import HistoryTeaserCard from '@/components/HistoryTeaserCard'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import Sheet from '@/components/ui/Sheet'
import { computeHabitsHistory } from '@/lib/history'
import { currentStreak } from '@/lib/streak'

// ---------- helpers ----------
const WEEKDAY_CODES: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const WEEKDAY_LABEL: Record<Weekday, string> = {
  mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun',
}

function todayWeekday(): Weekday {
  const codes: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
  return codes[new Date().getDay()]
}

function isScheduledToday(habit: Habit): boolean {
  if (habit.is_paused) return false
  if (habit.schedule_kind === 'weekdays') {
    return (habit.schedule_days ?? []).includes(todayWeekday())
  }
  return true  // daily + per_week always show today
}

function isCompletedToday(habit: Habit, log?: HabitLog): boolean {
  if (!log) return false
  if (!log.completed) return false
  if (habit.type === 'counter') return log.value >= habit.target_value
  if (habit.type === 'duration') return log.duration_mins >= habit.time_target_mins
  return true
}

function formatSchedule(habit: Habit): string {
  const parts: string[] = []
  if (habit.schedule_kind === 'daily') parts.push('Daily')
  else if (habit.schedule_kind === 'weekdays')
    parts.push((habit.schedule_days ?? []).map((d) => WEEKDAY_LABEL[d]).join(' · ') || 'Pick days')
  else if (habit.schedule_kind === 'per_week') parts.push(`${habit.weekly_target ?? 1}× / week`)

  if (habit.type === 'duration' && habit.time_target_mins) parts.push(`${habit.time_target_mins} min`)
  if (habit.type === 'counter' && habit.target_value) parts.push(`${habit.target_value} ${habit.unit || ''}`.trim())
  if (habit.reminder_time) {
    const [h, m] = habit.reminder_time.split(':').map(Number)
    const ampm = h >= 12 ? 'PM' : 'AM'
    const h12 = ((h + 11) % 12) + 1
    parts.push(`${h12}:${String(m).padStart(2, '0')} ${ampm}`)
  }
  return parts.join(' · ')
}

const TYPE_META: Record<HabitType, { icon: typeof Check; label: string; hint: string }> = {
  simple:   { icon: CheckCircle2, label: 'Yes / No',  hint: 'Did I do it today?' },
  counter:  { icon: Hash,         label: 'Counter',   hint: 'Reach a daily count (e.g. 8 glasses)' },
  duration: { icon: Timer,        label: 'Duration',  hint: 'Spend time on it (e.g. 30 min)' },
  subject:  { icon: BookOpen,     label: 'Subject',   hint: 'Track progress through a book / course' },
}

type LogPayload = Partial<{
  completed: boolean; value: number; duration_mins: number; notes: string | null; subject_delta: number
}>

// ---------- props ----------
interface Props {
  userId: string
  habits: Habit[]
  logs: HabitLog[]
  today: string
}

interface FormState {
  id?: string
  name: string
  emoji: string
  type: HabitType
  target_value: number
  unit: string
  time_target_mins: number
  subject_name: string
  subject_total: number
  subject_position: number
  subject_unit: string
  schedule_kind: ScheduleKind
  schedule_days: Weekday[]
  weekly_target: number
  reminder_time: string  // 'HH:MM' or ''
  why: string
  score_weight: number
}

const blankForm: FormState = {
  name: '', emoji: '⭐', type: 'simple',
  target_value: 1, unit: '', time_target_mins: 0,
  subject_name: '', subject_total: 0, subject_position: 0, subject_unit: 'pages',
  schedule_kind: 'daily', schedule_days: [], weekly_target: 3,
  reminder_time: '', why: '', score_weight: 2,
}

function habitToForm(h: Habit): FormState {
  return {
    id: h.id,
    name: h.name, emoji: h.emoji, type: h.type,
    target_value: h.target_value, unit: h.unit, time_target_mins: h.time_target_mins,
    subject_name: h.subject_name ?? '',
    subject_total: h.subject_total ?? 0,
    subject_position: h.subject_position ?? 0,
    subject_unit: h.subject_unit ?? 'pages',
    schedule_kind: h.schedule_kind,
    schedule_days: h.schedule_days ?? [],
    weekly_target: h.weekly_target ?? 3,
    reminder_time: h.reminder_time?.slice(0, 5) ?? '',
    why: h.why ?? '',
    score_weight: h.score_weight,
  }
}

const EMPTY_LOGS: HabitLog[] = []

/** How long an optimistic value may outlive its request while the server data catches up. */
const SETTLE_MS = 4000

// ============================================================
// MAIN
// ============================================================
export default function HabitsClient({ userId, habits, logs, today }: Props) {
  const router = useRouter()
  const [, startTransition] = useTransition()
  const [formOpen, setFormOpen] = useState<FormState | null>(null)
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const refresh = useCallback(() => {
    startTransition(() => router.refresh())
  }, [router])

  const history = useMemo(() => computeHabitsHistory(habits, logs, today), [habits, logs, today])

  useEffect(() => {
    function close() { setMenuOpenId(null) }
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [])

  // ---- optimistic layer ----
  // The server stays the source of truth: these only cover the gap between a
  // tap and the refreshed props arriving, and are dropped if the request fails.
  const [logPatch, setLogPatch] = useState<Record<string, Partial<HabitLog>>>({})
  const [pausePatch, setPausePatch] = useState<Record<string, boolean>>({})
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const logInFlight = useRef<Map<string, number>>(new Map())
  const busy = useRef<Set<string>>(new Set())

  const settledAt = useRef<Map<string, number>>(new Map())
  const latest = useRef({ habits, logs, today })

  // Drops patches the server has caught up with. Refreshes are queued, so one
  // that started before a request finished can land after it with the old
  // value; a patch that still disagrees is kept for a short window rather than
  // letting the card flick back, then dropped so the server always wins.
  const prune = useCallback(() => {
    const cur = latest.current
    const now = Date.now()
    const recent = (key: string) => now - (settledAt.current.get(key) ?? 0) < SETTLE_MS
    setLogPatch((prev) => {
      const keys = Object.keys(prev)
      if (keys.length === 0) return prev
      const next: Record<string, Partial<HabitLog>> = {}
      for (const id of keys) {
        const p = prev[id]
        if ((logInFlight.current.get(id) ?? 0) > 0) { next[id] = p; continue }
        const s = cur.logs.find((l) => l.habit_id === id && l.date === cur.today)
        const agrees =
          (p.completed === undefined || p.completed === (s?.completed ?? false)) &&
          (p.value === undefined || p.value === (s?.value ?? 0)) &&
          (p.duration_mins === undefined || p.duration_mins === (s?.duration_mins ?? 0))
        if (!agrees && recent(`log:${id}`)) next[id] = p
      }
      return Object.keys(next).length === keys.length ? prev : next
    })
    setPausePatch((prev) => {
      const keys = Object.keys(prev)
      if (keys.length === 0) return prev
      const next: Record<string, boolean> = {}
      for (const id of keys) {
        const s = cur.habits.find((h) => h.id === id)
        if (busy.current.has(id) || (s !== undefined && s.is_paused !== prev[id] && recent(id))) next[id] = prev[id]
      }
      return Object.keys(next).length === keys.length ? prev : next
    })
    setHidden((prev) => {
      if (prev.size === 0) return prev
      const next = new Set<string>()
      prev.forEach((id) => {
        const present = cur.habits.some((h) => h.id === id && h.is_active)
        if (busy.current.has(id) || (present && recent(id))) next.add(id)
      })
      return next.size === prev.size ? prev : next
    })
  }, [])

  useEffect(() => {
    latest.current = { habits, logs, today }
    prune()
  }, [habits, logs, today, prune])

  // Records when a request finished and guarantees its patch is re-checked
  // even if no further refresh arrives.
  const settle = useCallback((key: string) => {
    settledAt.current.set(key, Date.now())
    window.setTimeout(prune, SETTLE_MS + 100)
  }, [prune])

  // ---- aggregate ----
  const todayLogById = useMemo(() => {
    const m = new Map<string, HabitLog>()
    for (const l of logs) if (l.date === today) m.set(l.habit_id, l)
    for (const id of Object.keys(logPatch)) {
      const base = m.get(id)
      m.set(id, {
        ...(base ?? { habit_id: id, date: today, completed: false, value: 0, duration_mins: 0 }),
        ...logPatch[id],
      } as HabitLog)
    }
    return m
  }, [logs, today, logPatch])

  const logsByHabit = useMemo(() => {
    const m = new Map<string, HabitLog[]>()
    for (const l of logs) {
      const arr = m.get(l.habit_id)
      if (arr) arr.push(l)
      else m.set(l.habit_id, [l])
    }
    return m
  }, [logs])

  const visible = useMemo(() => habits
    .filter((h) => h.is_active && !hidden.has(h.id))
    .map((h) => {
      const p = pausePatch[h.id]
      return p !== undefined && p !== h.is_paused ? { ...h, is_paused: p } : h
    }), [habits, hidden, pausePatch])

  const scheduled = visible.filter((h) => isScheduledToday(h))
  const doneToday = scheduled.filter((h) => isCompletedToday(h, todayLogById.get(h.id))).length
  const pct = scheduled.length > 0 ? Math.round((doneToday / scheduled.length) * 100) : 0
  const allDone = pct >= 100 && scheduled.length > 0
  const longestStreak = visible.reduce((m, h) => Math.max(m, h.longest_streak ?? 0), 0)

  const logHabit = useCallback(async (habitId: string, payload: LogPayload) => {
    setActionError(null)
    // Subject progress also moves the habit's position on the server, so it
    // waits for the real data rather than guessing.
    const optimistic = payload.subject_delta === undefined
    const flights = logInFlight.current
    flights.set(habitId, (flights.get(habitId) ?? 0) + 1)
    if (optimistic) {
      const patch: Partial<HabitLog> = {}
      if (payload.completed !== undefined) patch.completed = payload.completed
      if (payload.value !== undefined) patch.value = payload.value
      if (payload.duration_mins !== undefined) patch.duration_mins = payload.duration_mins
      setLogPatch((p) => ({ ...p, [habitId]: { ...p[habitId], ...patch } }))
    }
    const rollback = () => setLogPatch((p) => {
      if (!(habitId in p)) return p
      const next = { ...p }
      delete next[habitId]
      return next
    })
    try {
      const res = await fetch('/api/habits/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ habitId, date: today, ...payload }),
      })
      if (!res.ok) {
        rollback()
        setActionError('That was not saved. Try again.')
      }
    } catch {
      rollback()
      setActionError('That was not saved — check your connection and try again.')
    } finally {
      flights.set(habitId, Math.max(0, (flights.get(habitId) ?? 1) - 1))
      settle(`log:${habitId}`)
    }
    refresh()
  }, [today, refresh, settle])

  const deleteHabit = useCallback(async (h: Habit) => {
    setMenuOpenId(null)
    if (busy.current.has(h.id)) return
    if (!confirm('Delete this habit? History will be removed too.')) return
    busy.current.add(h.id)
    setActionError(null)
    setHidden((p) => new Set(p).add(h.id))
    const unhide = () => setHidden((p) => {
      const next = new Set(p)
      next.delete(h.id)
      return next
    })
    try {
      const res = await fetch(`/api/habits/${h.id}`, { method: 'DELETE' })
      if (!res.ok) {
        unhide()
        setActionError('That habit could not be deleted. Try again.')
      }
    } catch {
      unhide()
      setActionError('That habit could not be deleted — check your connection and try again.')
    } finally {
      busy.current.delete(h.id)
      settle(h.id)
    }
    refresh()
  }, [refresh, settle])

  const dismissAiStarter = useCallback(async (id: string) => {
    await fetch(`/api/habits/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ai_starter_pack: null }),
    })
    refresh()
  }, [refresh])

  const [generatingAiFor, setGeneratingAiFor] = useState<string | null>(null)
  const generateAiStarter = useCallback(async (id: string) => {
    setGeneratingAiFor(id)
    setActionError(null)
    try {
      const res = await fetch('/api/ai/habit-starter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ habitId: id }),
      })
      if (!res.ok) {
        const b = await res.json().catch(() => ({}))
        setActionError(b?.error || 'AI tips failed — try again')
      } else {
        refresh()
      }
    } catch (e: any) {
      setActionError(e?.message || 'Network error')
    }
    setGeneratingAiFor(null)
  }, [refresh])

  const addRelatedHabit = useCallback(async (h: any) => {
    // One request per suggestion, however many times it is tapped.
    const key = `related:${h.name}`
    if (busy.current.has(key)) return
    busy.current.add(key)
    try {
      await fetch('/api/habits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          name: h.name,
          emoji: h.emoji || '⭐',
          type: h.type,
          target_value: h.target_value ?? 1,
          unit: h.unit ?? '',
          time_target_mins: h.time_target_mins ?? 0,
          category: 'custom',
          score_weight: 2,
          schedule_kind: 'daily',
        }),
      })
      refresh()
    } finally {
      busy.current.delete(key)
    }
  }, [userId, refresh])

  const togglePause = useCallback(async (h: Habit) => {
    setMenuOpenId(null)
    if (busy.current.has(h.id)) return
    busy.current.add(h.id)
    setActionError(null)
    const paused = !h.is_paused
    setPausePatch((p) => ({ ...p, [h.id]: paused }))
    const rollback = () => setPausePatch((p) => {
      const next = { ...p }
      delete next[h.id]
      return next
    })
    try {
      const res = await fetch(`/api/habits/${h.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_paused: paused }),
      })
      if (!res.ok) {
        rollback()
        setActionError('That change was not saved. Try again.')
      }
    } catch {
      rollback()
      setActionError('That change was not saved — check your connection and try again.')
    } finally {
      busy.current.delete(h.id)
      settle(h.id)
    }
    refresh()
  }, [refresh, settle])

  const toggleMenu = useCallback((id: string) => {
    setMenuOpenId((cur) => (cur === id ? null : id))
  }, [])
  const editHabit = useCallback((h: Habit) => {
    setMenuOpenId(null)
    setFormOpen(habitToForm(h))
  }, [])
  const closeForm = useCallback(() => setFormOpen(null), [])
  const onSaved = useCallback(() => { setFormOpen(null); refresh() }, [refresh])

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="Habits"
        subtitle={new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
        actions={
          <button type="button" onClick={() => setFormOpen({ ...blankForm })} className="btn btn-gold">
            <Plus size={18} aria-hidden /> New
          </button>
        }
      />

      {actionError && (
        <div className="notice notice-error items-center py-1.5 pr-1.5" role="alert">
          <p className="min-w-0 flex-1">{actionError}</p>
          <button type="button" onClick={() => setActionError(null)} aria-label="Dismiss" className="icon-btn">
            <X size={18} aria-hidden />
          </button>
        </div>
      )}

      <div className={cn(visible.length > 0 ? 'page-grid-2 items-start' : undefined)}>
        {/* Aggregate progress card */}
        <section aria-label="Today's habit progress" className="nafs-card p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="section-title min-w-0 truncate">Today&apos;s habit progress</p>
            <span className={cn('text-2xl font-bold tabular-nums leading-none',
              allDone ? 'text-emerald-400' : pct >= 50 ? 'text-gold' : 'text-muted-foreground'
            )}>{pct}%</span>
          </div>
          <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div className="progress-fill" style={{ width: `${pct}%`, ...(allDone ? { background: '#34d399' } : null) }} />
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
            <span className="tabular-nums text-muted-foreground">
              {scheduled.length} active · {doneToday} done today
            </span>
            {longestStreak > 0 && (
              <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-orange-400">
                <Flame size={13} aria-hidden /> longest streak: {longestStreak}d
              </span>
            )}
          </div>
        </section>

        {/* History teaser */}
        {visible.length > 0 && (
          <HistoryTeaserCard
            days={history}
            title="Habits history"
            href="/history?tab=habits"
            emoji="🔄"
            accent="teal"
          />
        )}
      </div>

      {/* Empty state */}
      {visible.length === 0 && (
        <EmptyState
          icon={<Repeat size={24} />}
          title="No habits yet"
          description="Tap New to create your first habit."
          action={
            <button type="button" onClick={() => setFormOpen({ ...blankForm })} className="btn btn-gold">
              <Plus size={18} aria-hidden /> New habit
            </button>
          }
        />
      )}

      {/* Habit cards */}
      {visible.length > 0 && (
        <section>
          <div className="section-row">
            <h2 className="section-header">Your habits</h2>
          </div>
          <div className="page-grid-2 items-start">
            {visible.map((h) => (
              <HabitCard key={h.id} habit={h} log={todayLogById.get(h.id)}
                habitLogs={logsByHabit.get(h.id) ?? EMPTY_LOGS} today={today}
                menuOpen={menuOpenId === h.id}
                onMenuToggle={toggleMenu}
                onEdit={editHabit}
                onDelete={deleteHabit}
                onPause={togglePause}
                onLog={logHabit}
                onDismissAi={dismissAiStarter}
                onGenerateAi={generateAiStarter}
                generatingAi={generatingAiFor === h.id}
                onAddRelated={addRelatedHabit}
              />
            ))}
          </div>
        </section>
      )}

      {/* Create / Edit sheet */}
      {formOpen && (
        <HabitForm
          form={formOpen}
          onClose={closeForm}
          onSaved={onSaved}
          userId={userId}
        />
      )}
    </div>
  )
}

// ============================================================
// HABIT CARD
// ============================================================
const HabitCard = memo(function HabitCard({
  habit, log, habitLogs, today, onLog, onEdit, onDelete, onPause, menuOpen, onMenuToggle,
  onDismissAi, onGenerateAi, generatingAi, onAddRelated,
}: {
  habit: Habit
  log: HabitLog | undefined
  habitLogs: HabitLog[]
  today: string
  onLog: (habitId: string, p: LogPayload) => void
  onEdit: (h: Habit) => void
  onDelete: (h: Habit) => void
  onPause: (h: Habit) => void
  menuOpen: boolean
  onMenuToggle: (id: string) => void
  onDismissAi: (id: string) => void
  onGenerateAi: (id: string) => void
  generatingAi: boolean
  onAddRelated: (h: any) => void
}) {
  const scheduled = isScheduledToday(habit)
  const done = isCompletedToday(habit, log)
  const habitId = habit.id
  const log_ = useCallback((p: LogPayload) => onLog(habitId, p), [onLog, habitId])

  // Computed from the logs rather than read from habits.current_streak. That
  // column is only recalculated when something is logged, so after a missed day
  // it keeps showing the old streak until the next log silently corrects it.
  const liveStreak = useMemo(
    () => currentStreak(habit as any, habitLogs as any, today),
    [habit, habitLogs, today],
  )

  return (
    <article className={cn(
      'min-w-0 rounded-2xl border p-4 transition-colors',
      done ? 'border-emerald-500/30 bg-emerald-500/[0.08]'
        : habit.is_paused ? 'border-white/[0.06] bg-white/[0.03]'
        : 'border-white/10 bg-white/5'
    )}>
      {/* Header row */}
      <div className="flex items-start gap-3">
        <div aria-hidden className={cn(
          'flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl text-xl',
          done ? 'bg-emerald-500/20' : 'border border-white/10 bg-white/[0.08]',
          habit.is_paused && 'opacity-60'
        )}>
          {habit.emoji}
        </div>
        <div className={cn('min-w-0 flex-1 pt-0.5', habit.is_paused && 'opacity-70')}>
          <h3 className={cn('break-words text-[15px] font-semibold leading-tight', done ? 'text-emerald-300' : 'text-foreground')}>
            {habit.name}
          </h3>
          <p className="mt-1 truncate text-xs text-muted-foreground">{formatSchedule(habit)}</p>
        </div>
        {/* Streak / done indicator */}
        <div className="-mr-2 -mt-1 flex flex-shrink-0 items-center gap-1">
          {done ? (
            <span className="badge badge-green">
              <Check size={12} aria-hidden /> done
            </span>
          ) : liveStreak > 0 ? (
            <span className="inline-flex items-center gap-1 text-xs font-bold tabular-nums text-orange-400">
              <Flame size={13} aria-hidden /> {liveStreak}d
            </span>
          ) : null}
          {/* Kebab */}
          <div className="relative">
            <button type="button"
              onClick={(e) => { e.stopPropagation(); onMenuToggle(habitId) }}
              aria-label={`Options for ${habit.name}`} aria-haspopup="menu" aria-expanded={menuOpen}
              className="icon-btn">
              <MoreVertical size={18} aria-hidden />
            </button>
            {menuOpen && (
              <div role="menu"
                className="anim-fade absolute right-0 top-12 z-20 w-44 overflow-hidden rounded-xl border border-white/10 bg-popover shadow-xl">
                <MenuItem icon={<Pencil size={16} aria-hidden />} label="Edit" onClick={() => onEdit(habit)} />
                <MenuItem icon={habit.is_paused ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />}
                  label={habit.is_paused ? 'Resume' : 'Pause'} onClick={() => onPause(habit)} />
                <MenuItem icon={<Trash2 size={16} aria-hidden />} label="Delete" onClick={() => onDelete(habit)} danger />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* If not scheduled today, show small note + return */}
      {!scheduled && !habit.is_paused && (
        <p className="mt-3 text-xs italic text-muted-foreground">Not scheduled today</p>
      )}
      {habit.is_paused && (
        <p className="mt-3 text-xs italic text-muted-foreground">Paused</p>
      )}

      {/* Type-specific widget */}
      {scheduled && !habit.is_paused && (
        <div className="mt-3">
          {habit.type === 'simple' && <SimpleWidget done={done} onLog={log_} />}
          {habit.type === 'counter' && <CounterWidget habit={habit} log={log} onLog={log_} />}
          {habit.type === 'duration' && <DurationWidget habit={habit} log={log} done={done} onLog={log_} />}
          {habit.type === 'subject' && <SubjectWidget habit={habit} log={log} onLog={log_} />}
        </div>
      )}

      {/* Why */}
      {habit.why && (
        <p className="mt-3 break-words text-xs italic text-muted-foreground">&quot;{habit.why}&quot;</p>
      )}

      {/* Manual AI tips trigger when none yet */}
      {!habit.ai_starter_pack && (
        <button type="button" onClick={(e) => { e.stopPropagation(); onGenerateAi(habitId) }} disabled={generatingAi}
          className="pressable mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-cyan-400/30
                     bg-cyan-500/[0.08] text-[13px] font-semibold text-cyan-300 transition-colors
                     active:bg-cyan-500/20 disabled:opacity-50">
          {generatingAi ? <RefreshCw size={14} className="animate-spin" aria-hidden /> : <Sparkles size={14} aria-hidden />}
          {generatingAi ? 'Asking AI…' : 'Get AI tips'}
        </button>
      )}

      {/* AI starter pack */}
      {habit.ai_starter_pack && (
        <div className="mt-3 space-y-2 rounded-xl border border-cyan-400/30 bg-gradient-to-br from-cyan-500/10 via-blue-700/5 to-transparent p-3">
          <div className="flex items-start gap-2">
            <Sparkles size={14} className="mt-0.5 flex-shrink-0 text-cyan-400" aria-hidden />
            <div className="min-w-0 flex-1 space-y-2">
              {habit.ai_starter_pack.pattern_insight && (
                <p className="flex gap-1.5 break-words text-[13px] leading-snug text-foreground">
                  <BarChart3 size={13} className="mt-0.5 flex-shrink-0 text-cyan-300" aria-hidden />
                  <span className="min-w-0">{habit.ai_starter_pack.pattern_insight}</span>
                </p>
              )}
              {habit.ai_starter_pack.how_to_succeed && (
                <p className="flex gap-1.5 break-words text-[13px] leading-snug text-foreground">
                  <Check size={13} className="mt-0.5 flex-shrink-0 text-emerald-300" aria-hidden />
                  <span className="min-w-0">{habit.ai_starter_pack.how_to_succeed}</span>
                </p>
              )}
              {habit.ai_starter_pack.best_time && (
                <p className="flex gap-1.5 break-words text-[13px] leading-snug text-foreground">
                  <Clock size={13} className="mt-0.5 flex-shrink-0 text-gold" aria-hidden />
                  <span className="min-w-0">Best time: {habit.ai_starter_pack.best_time}</span>
                </p>
              )}
            </div>
            <button type="button" onClick={(e) => { e.stopPropagation(); onDismissAi(habitId) }}
              className="icon-btn -mr-1.5 -mt-1.5"
              aria-label="Close AI tips">
              <X size={18} aria-hidden />
            </button>
          </div>

          {(habit.ai_starter_pack.related_habits?.length ?? 0) > 0 && (
            <div className="space-y-2 border-t border-white/[0.08] pt-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">Stack with these</p>
              {habit.ai_starter_pack.related_habits!.map((r, i) => (
                <div key={i} className="surface-inset flex items-center gap-2.5 p-2 pl-3">
                  <span className="text-lg" aria-hidden>{r.emoji || '⭐'}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-foreground">{r.name}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {r.type === 'simple' ? 'Yes/No · daily'
                        : r.type === 'counter' ? `${r.target_value ?? '?'} ${r.unit ?? ''} · daily`
                        : `${r.time_target_mins ?? '?'} min · daily`}
                    </p>
                  </div>
                  <button type="button" onClick={(e) => { e.stopPropagation(); onAddRelated(r) }}
                    aria-label={`Add ${r.name}`}
                    className="btn btn-teal btn-sm min-h-[44px] flex-shrink-0">
                    <Plus size={14} aria-hidden /> Add
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  )
})

function MenuItem({ icon, label, onClick, danger }: {
  icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean
}) {
  return (
    <button type="button" role="menuitem" onClick={onClick}
      className={cn(
        'flex min-h-[44px] w-full items-center gap-3 px-3.5 text-left text-sm transition-colors',
        danger ? 'text-red-400 active:bg-red-500/15' : 'text-foreground active:bg-white/10'
      )}>
      {icon}{label}
    </button>
  )
}

// ============================================================
// WIDGETS
// ============================================================

const DONE_BTN = 'pressable flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border text-sm font-semibold text-emerald-400 transition-colors active:bg-emerald-500/25'
const STEP_BTN = 'pressable flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg text-foreground active:bg-white/10 disabled:opacity-30'

// --- Simple ---
function SimpleWidget({ done, onLog }: {
  done: boolean
  onLog: (p: LogPayload) => void
}) {
  return (
    <button type="button"
      onClick={() => onLog({ completed: !done, value: !done ? 1 : 0 })}
      aria-pressed={done}
      className={cn(DONE_BTN, 'w-full px-3',
        done ? 'border-emerald-500/30 bg-emerald-500/15' : 'border-emerald-500/20 bg-emerald-500/10'
      )}>
      {done && <Check size={16} aria-hidden />}
      {done ? 'Done today — tap to undo' : 'Mark done'}
    </button>
  )
}

// --- Counter (cells) ---
function CounterWidget({ habit, log, onLog }: {
  habit: Habit; log: HabitLog | undefined
  onLog: (p: LogPayload) => void
}) {
  const value = log?.value ?? 0
  const target = Math.max(1, habit.target_value)
  const cellsToShow = Math.min(target, 12)
  // Two rows past six cells, so each cell stays a comfortable tap target.
  const columns = cellsToShow > 6 ? Math.ceil(cellsToShow / 2) : cellsToShow
  const reached = value >= target

  function setValue(v: number) {
    const n = Math.max(0, Math.min(target * 2, v))  // allow over-fill up to 2x
    onLog({ value: n, completed: n >= target })
  }

  return (
    <div>
      <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0,1fr))` }}>
        {Array.from({ length: cellsToShow }).map((_, i) => {
          const filled = i < value
          return (
            <button key={i} type="button"
              onClick={() => setValue(value === i + 1 ? i : i + 1)}
              aria-label={`Set to ${i + 1}`} aria-pressed={filled}
              className={cn(
                'pressable flex h-11 items-center justify-center rounded-lg border transition-colors',
                filled
                  ? 'border-emerald-400/50 bg-emerald-500/25'
                  : 'border-white/10 bg-white/5 active:bg-white/10'
              )}>
              {filled && <Check size={15} className="text-emerald-300" aria-hidden />}
            </button>
          )
        })}
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className={cn('inline-flex min-w-0 items-center gap-1 text-sm font-semibold tabular-nums',
          reached ? 'text-emerald-400' : 'text-foreground'
        )}>
          <span className="truncate">{value} / {target} {habit.unit || ''}</span>
          {reached && <Check size={14} className="flex-shrink-0" aria-hidden />}
        </span>
        <div className="flex flex-shrink-0 items-center gap-1.5">
          <button type="button" onClick={() => setValue(value - 1)} disabled={value === 0}
            aria-label="Decrease" className={cn(STEP_BTN, 'border border-white/10 bg-white/5')}>
            <Minus size={16} aria-hidden />
          </button>
          <button type="button" onClick={() => setValue(value + 1)}
            aria-label="Increase" className={cn(STEP_BTN, 'border border-white/10 bg-white/5')}>
            <Plus size={16} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  )
}

// --- Duration ---
function DurationWidget({ habit, log, done, onLog }: {
  habit: Habit; log: HabitLog | undefined; done: boolean
  onLog: (p: LogPayload) => void
}) {
  const target = habit.time_target_mins || 30
  const [mins, setMins] = useState<number>(log?.duration_mins ?? target)

  useEffect(() => { setMins(log?.duration_mins ?? target) }, [log?.duration_mins, target])

  function save() {
    onLog({
      completed: mins >= target,
      value: mins,
      duration_mins: mins,
    })
  }

  return (
    <div className="flex items-stretch gap-2">
      <div className="surface-inset flex min-w-0 flex-1 items-center gap-1 px-0.5">
        <button type="button" onClick={() => setMins(Math.max(0, mins - 5))}
          aria-label="Subtract 5 minutes" className={STEP_BTN}>
          <Minus size={16} aria-hidden />
        </button>
        <input type="number" inputMode="numeric" value={mins} min={0} max={600}
          aria-label="Minutes"
          onChange={(e) => setMins(Math.max(0, Number(e.target.value) || 0))}
          className="w-10 min-w-0 flex-1 bg-transparent text-center text-base font-bold tabular-nums outline-none" />
        <span className="text-xs text-muted-foreground">min</span>
        <button type="button" onClick={() => setMins(mins + 5)}
          aria-label="Add 5 minutes" className={STEP_BTN}>
          <Plus size={16} aria-hidden />
        </button>
      </div>
      <button type="button" onClick={save}
        className={cn(DONE_BTN, 'flex-shrink-0 px-4',
          done ? 'border-emerald-500/30 bg-emerald-500/15' : 'border-emerald-500/20 bg-emerald-500/10'
        )}>
        {done && <Check size={16} aria-hidden />}
        {done ? 'Saved' : 'Done'}
      </button>
    </div>
  )
}

// --- Subject ---
function SubjectWidget({ habit, log, onLog }: {
  habit: Habit; log: HabitLog | undefined
  onLog: (p: LogPayload) => void
}) {
  const todayDelta = log?.value ?? 0
  const [delta, setDelta] = useState<number>(todayDelta)
  useEffect(() => { setDelta(todayDelta) }, [todayDelta])

  const position = habit.subject_position ?? 0
  const total = habit.subject_total ?? 0
  const finished = total > 0 && position >= total
  const pct = total > 0 ? Math.min(100, (position / total) * 100) : 0
  const unit = habit.subject_unit || 'pages'
  const remaining = Math.max(0, total - position + todayDelta)

  function save() {
    onLog({ subject_delta: delta, value: delta, completed: delta > 0 })
  }

  return (
    <div className="surface-inset space-y-3 p-3">
      {/* Subject header */}
      <div>
        <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {finished ? 'Finished' : 'Currently'}
          {finished && <Trophy size={12} className="text-gold" aria-hidden />}
        </p>
        <p className="break-words text-sm font-bold leading-snug text-foreground">{habit.subject_name || '—'}</p>
      </div>

      {/* Progress bar */}
      {total > 0 && (
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
            <span className="truncate tabular-nums text-muted-foreground">
              {position} / {total} {unit}
            </span>
            <span className={cn('font-semibold tabular-nums',
              finished ? 'text-emerald-400' : 'text-gold'
            )}>{Math.round(pct)}%</span>
          </div>
          <div className="progress-track h-2">
            <div className="progress-fill" style={{ width: `${pct}%`, ...(finished ? { background: '#34d399' } : null) }} />
          </div>
        </div>
      )}

      {/* Today's delta entry */}
      {!finished && (
        <div>
          <p className="mb-1.5 text-xs text-muted-foreground">{unit}/today</p>
          <div className="flex items-stretch gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-0.5">
              <button type="button" onClick={() => setDelta(Math.max(0, delta - 1))}
                aria-label="Decrease" className={STEP_BTN}>
                <Minus size={16} aria-hidden />
              </button>
              <input type="number" inputMode="numeric" value={delta} min={0} max={remaining || 9999}
                aria-label={`${unit} today`}
                onChange={(e) => setDelta(Math.max(0, Number(e.target.value) || 0))}
                className="w-10 min-w-0 flex-1 bg-transparent text-center text-base font-bold tabular-nums outline-none" />
              <button type="button" onClick={() => setDelta(delta + 1)}
                aria-label="Increase" className={STEP_BTN}>
                <Plus size={16} aria-hidden />
              </button>
            </div>
            <button type="button" onClick={save}
              className={cn(DONE_BTN, 'flex-shrink-0 px-4 tabular-nums',
                todayDelta > 0 ? 'border-emerald-500/30 bg-emerald-500/15' : 'border-emerald-500/20 bg-emerald-500/10'
              )}>
              {todayDelta > 0 && <Check size={16} aria-hidden />}
              {todayDelta > 0 ? `+${todayDelta}` : 'Done'}
            </button>
          </div>
        </div>
      )}

      {todayDelta > 0 && !finished && (
        <p className="text-xs tabular-nums text-emerald-400">+{todayDelta} {unit} logged today</p>
      )}
    </div>
  )
}

// ============================================================
// CREATE / EDIT FORM
// ============================================================
const OPTION_BTN = 'pressable flex min-h-[44px] items-center justify-center rounded-xl border text-sm font-semibold transition-colors'
const OPTION_OFF = 'border-white/10 bg-white/5 text-muted-foreground'
const OPTION_GOLD = 'border-gold/60 bg-gold/15 text-gold'

function HabitForm({ form, onClose, onSaved, userId }: {
  form: FormState
  onClose: () => void
  onSaved: () => void
  userId: string
}) {
  const [f, setF] = useState<FormState>(form)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isEdit = !!f.id

  async function save() {
    if (!f.name.trim() || saving) return
    setSaving(true)
    setError(null)
    const payload: any = {
      userId,
      name: f.name,
      emoji: f.emoji || '⭐',
      type: f.type,
      target_value: f.type === 'counter' ? f.target_value : 1,
      unit: f.type === 'counter' ? f.unit : '',
      time_target_mins: f.type === 'duration' ? f.time_target_mins : 0,
      subject_name: f.type === 'subject' ? f.subject_name : null,
      subject_total: f.type === 'subject' ? f.subject_total : null,
      subject_position: f.type === 'subject' ? f.subject_position : 0,
      subject_unit: f.type === 'subject' ? (f.subject_unit || 'pages') : null,
      schedule_kind: f.schedule_kind,
      schedule_days: f.schedule_kind === 'weekdays' ? f.schedule_days : null,
      weekly_target: f.schedule_kind === 'per_week' ? f.weekly_target : null,
      reminder_time: f.reminder_time || null,
      why: f.why.trim() || null,
      score_weight: f.score_weight,
    }

    const url = isEdit ? `/api/habits/${f.id}` : '/api/habits'
    const method = isEdit ? 'PATCH' : 'POST'
    let res: Response
    try {
      res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    } catch (e: any) {
      setSaving(false)
      setError(`Network error: ${e?.message ?? e}`)
      return
    }

    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      setSaving(false)
      setError(body?.error || `Save failed (${res.status})`)
      return
    }

    // For new habits (not edits), fire AI starter pack in background
    if (!isEdit) {
      try {
        const body = await res.json().catch(() => ({}))
        const newId = body?.habit?.id
        if (newId) {
          fetch('/api/ai/habit-starter', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ habitId: newId }),
          }).catch(() => {})
        }
      } catch {}
    }

    setSaving(false)
    onSaved()
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={isEdit ? 'Edit habit' : 'New habit'}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn btn-secondary flex-1">
            Cancel
          </button>
          <button type="button" onClick={save} disabled={!f.name.trim() || saving}
            className="btn btn-gold flex-[2]">
            {saving ? 'Saving…' : isEdit ? 'Save changes' : 'Create habit'}
          </button>
        </>
      }
    >
      <div className="space-y-5">
        {/* Emoji + Name */}
        <div>
          <label htmlFor="habit-name" className="field-label">Name</label>
          <div className="flex gap-2">
            <input value={f.emoji} onChange={(e) => setF({ ...f, emoji: e.target.value })}
              maxLength={2} aria-label="Emoji"
              className="log-input w-14 flex-shrink-0 px-0 text-center text-2xl" />
            <input id="habit-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })}
              placeholder="Habit name (e.g. Read fiction)" autoComplete="off"
              className="log-input min-w-0 flex-1" />
          </div>
        </div>

        {/* Type selector */}
        <div>
          <p className="field-label" id="habit-type-label">Type</p>
          <div className="grid grid-cols-2 gap-2" role="group" aria-labelledby="habit-type-label">
            {(Object.keys(TYPE_META) as HabitType[]).map((t) => {
              const Icon = TYPE_META[t].icon
              const sel = f.type === t
              return (
                <button key={t} type="button" onClick={() => setF({ ...f, type: t })} aria-pressed={sel}
                  className={cn('pressable min-w-0 rounded-xl border p-3 text-left transition-colors',
                    sel ? 'border-gold/60 bg-gold/10' : 'border-white/10 bg-white/5'
                  )}>
                  <span className="flex items-center gap-2">
                    <Icon size={16} className={sel ? 'text-gold' : 'text-muted-foreground'} aria-hidden />
                    <span className="text-sm font-semibold text-foreground">{TYPE_META[t].label}</span>
                  </span>
                  <span className="mt-1 block text-xs leading-snug text-muted-foreground">{TYPE_META[t].hint}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Type-specific config */}
        {f.type === 'counter' && (
          <div className="grid grid-cols-2 gap-2">
            <div className="min-w-0">
              <label htmlFor="habit-target" className="field-label">Daily target</label>
              <input id="habit-target" type="number" inputMode="numeric" min={1} value={f.target_value}
                onChange={(e) => setF({ ...f, target_value: Math.max(1, Number(e.target.value) || 1) })}
                className="log-input" />
            </div>
            <div className="min-w-0">
              <label htmlFor="habit-unit" className="field-label">Unit</label>
              <input id="habit-unit" value={f.unit} placeholder="glasses, pages…"
                onChange={(e) => setF({ ...f, unit: e.target.value })} className="log-input" />
            </div>
          </div>
        )}

        {f.type === 'duration' && (
          <div>
            <label htmlFor="habit-time" className="field-label tabular-nums">Time target — {f.time_target_mins} min</label>
            <input id="habit-time" type="range" min={5} max={240} step={5} value={f.time_target_mins || 30}
              onChange={(e) => setF({ ...f, time_target_mins: Number(e.target.value) })}
              className="h-11 w-full" style={{ accentColor: '#C9A227' }} />
          </div>
        )}

        {f.type === 'subject' && (
          <div className="space-y-3">
            <div>
              <label htmlFor="habit-subject" className="field-label">Subject</label>
              <input id="habit-subject" value={f.subject_name} onChange={(e) => setF({ ...f, subject_name: e.target.value })}
                placeholder="Subject (e.g. Atomic Habits — James Clear)" className="log-input" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="min-w-0">
                <label htmlFor="habit-pos" className="field-label">Now at</label>
                <input id="habit-pos" type="number" inputMode="numeric" min={0} value={f.subject_position}
                  onChange={(e) => setF({ ...f, subject_position: Math.max(0, Number(e.target.value) || 0) })}
                  className="log-input px-3" />
              </div>
              <div className="min-w-0">
                <label htmlFor="habit-total" className="field-label">Total</label>
                <input id="habit-total" type="number" inputMode="numeric" min={1} value={f.subject_total}
                  onChange={(e) => setF({ ...f, subject_total: Math.max(0, Number(e.target.value) || 0) })}
                  className="log-input px-3" />
              </div>
              <div className="min-w-0">
                <label htmlFor="habit-sunit" className="field-label">Unit</label>
                <input id="habit-sunit" value={f.subject_unit} placeholder="pages"
                  onChange={(e) => setF({ ...f, subject_unit: e.target.value })} className="log-input px-3" />
              </div>
            </div>
          </div>
        )}

        {/* Schedule */}
        <div>
          <p className="field-label" id="habit-schedule-label">Schedule</p>
          <div className="grid grid-cols-3 gap-2" role="group" aria-labelledby="habit-schedule-label">
            {(['daily', 'weekdays', 'per_week'] as ScheduleKind[]).map((k) => (
              <button key={k} type="button" onClick={() => setF({ ...f, schedule_kind: k })}
                aria-pressed={f.schedule_kind === k}
                className={cn(OPTION_BTN, 'px-1 text-[13px]', f.schedule_kind === k ? OPTION_GOLD : OPTION_OFF)}>
                {k === 'daily' ? 'Daily' : k === 'weekdays' ? 'Specific days' : 'X / week'}
              </button>
            ))}
          </div>

          {f.schedule_kind === 'weekdays' && (
            <div className="mt-2 grid grid-cols-7 gap-1">
              {WEEKDAY_CODES.map((d) => {
                const sel = f.schedule_days.includes(d)
                return (
                  <button key={d} type="button" aria-pressed={sel}
                    onClick={() => setF({
                      ...f,
                      schedule_days: sel
                        ? f.schedule_days.filter((x) => x !== d)
                        : [...f.schedule_days, d],
                    })}
                    className={cn(OPTION_BTN, 'rounded-lg text-xs', sel ? OPTION_GOLD : OPTION_OFF)}>
                    {WEEKDAY_LABEL[d]}
                  </button>
                )
              })}
            </div>
          )}

          {f.schedule_kind === 'per_week' && (
            <div className="mt-3">
              <label htmlFor="habit-weekly" className="field-label tabular-nums">
                {f.weekly_target}× per week
              </label>
              <input id="habit-weekly" type="range" min={1} max={7} step={1} value={f.weekly_target}
                onChange={(e) => setF({ ...f, weekly_target: Number(e.target.value) })}
                className="h-11 w-full" style={{ accentColor: '#C9A227' }} />
            </div>
          )}
        </div>

        {/* Reminder */}
        <div>
          <label htmlFor="habit-reminder" className="field-label flex items-center gap-1.5">
            <Bell size={13} aria-hidden /> Reminder (optional)
          </label>
          <input id="habit-reminder" type="time" value={f.reminder_time}
            onChange={(e) => setF({ ...f, reminder_time: e.target.value })}
            className="log-input" />
        </div>

        {/* Score weight */}
        <div>
          <p className="field-label" id="habit-weight-label">Score weight</p>
          <div className="grid grid-cols-5 gap-2" role="group" aria-labelledby="habit-weight-label">
            {[1, 2, 3, 4, 5].map((w) => (
              <button key={w} type="button" onClick={() => setF({ ...f, score_weight: w })}
                aria-pressed={f.score_weight === w}
                className={cn(OPTION_BTN, 'tabular-nums', f.score_weight === w ? OPTION_GOLD : OPTION_OFF)}>
                {w}
              </button>
            ))}
          </div>
        </div>

        {/* Why (motivation) */}
        <div>
          <label htmlFor="habit-why" className="field-label">Why this habit (optional)</label>
          <input id="habit-why" value={f.why} onChange={(e) => setF({ ...f, why: e.target.value })}
            placeholder="e.g. Become a faster reader" className="log-input" />
        </div>

        {error && (
          <div className="notice notice-error flex-col gap-1" role="alert">
            <p className="font-semibold">Couldn&apos;t save</p>
            <p className="break-words">{error}</p>
          </div>
        )}
      </div>
    </Sheet>
  )
}
