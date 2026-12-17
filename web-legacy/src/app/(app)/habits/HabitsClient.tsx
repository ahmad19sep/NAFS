'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import {
  Plus, MoreHorizontal, Bell, X, Pencil, Pause, Play, Trash2, BarChart3, Check, Minus, Sparkles, RefreshCw,
  Flame, Clock, CheckCircle2, Hash, Timer, BookOpen, Repeat, Trophy, ArrowUpDown, RotateCcw, Quote,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Habit, HabitLog, HabitType, ScheduleKind, Weekday } from '@/types'
import HistoryTeaserCard from '@/components/HistoryTeaserCard'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import Sheet from '@/components/ui/Sheet'
import SwipeRow, { type SwipeAction } from '@/components/ui/SwipeRow'
import ProgressRing from '@/components/ui/ProgressRing'
import { celebrate } from '@/components/ui/Celebration'
import { useToast } from '@/components/ui/Toast'
import { haptic } from '@/components/ui/haptic'
import { computeHabitsHistory } from '@/lib/history'
import { currentStreak, isComplete, isScheduledOn } from '@/lib/streak'
import { usePersistentState } from './_lib/usePersistentState'
import { useUndoableDelete } from './_lib/useUndoableDelete'
import { daysBetween, formatDay, mondayOf, shiftDate, weekdayIndex, WEEKDAY_INITIALS } from './_lib/dates'

// ---------- helpers ----------
const WEEKDAY_CODES: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const WEEKDAY_LABEL: Record<Weekday, string> = {
  mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun',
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

// ---------- day history ----------
type DayState = 'done' | 'missed' | 'pending' | 'off' | 'future'
interface DayCell { date: string; state: DayState }

/** What happened with this habit on one calendar day. */
function dayState(habit: Habit, log: HabitLog | undefined, date: string, today: string): DayState {
  if (date > today) return 'future'
  if (isComplete(habit, log)) return 'done'
  if (date < (habit.created_at ?? '').slice(0, 10)) return 'off'
  if (date === today) return isScheduledOn(habit, date) ? 'pending' : 'off'
  // Pausing is about now; it must not rewrite what earlier days looked like.
  if (!isScheduledOn(habit.is_paused ? { ...habit, is_paused: false } : habit, date)) return 'off'
  // An "X times a week" habit has no single day it was due on.
  return habit.schedule_kind === 'per_week' ? 'off' : 'missed'
}

function buildCells(
  habit: Habit, byDate: Map<string, HabitLog>, from: string, count: number, today: string,
): DayCell[] {
  return Array.from({ length: count }, (_, i) => {
    const date = shiftDate(from, i)
    return { date, state: dayState(habit, byDate.get(date), date, today) }
  })
}

function indexLogs(logs: HabitLog[], todayLog: HabitLog | undefined, today: string): Map<string, HabitLog> {
  const m = new Map<string, HabitLog>()
  for (const l of logs) m.set(l.date, l)
  if (todayLog) m.set(today, todayLog)
  return m
}

const DAY_BAR: Record<DayState, string> = {
  done: 'w-full bg-emerald-400',
  missed: 'w-full bg-white/20',
  pending: 'w-full bg-gold/15 ring-1 ring-inset ring-gold/60',
  off: 'w-1.5 bg-white/15',
  future: 'w-full opacity-0',
}
const HEAT_CELL: Record<DayState, string> = {
  done: 'bg-emerald-400',
  missed: 'bg-white/[0.14]',
  pending: 'bg-gold/15 ring-1 ring-inset ring-gold/60',
  off: 'bg-white/[0.04]',
  future: 'opacity-0',
}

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

const FILTERS = ['all', 'todo', 'done', 'off'] as const
type Filter = typeof FILTERS[number]
const FILTER_LABEL: Record<Filter, string> = { all: 'All', todo: 'To do', done: 'Done', off: 'Not today' }
const FILTER_EMPTY: Record<Filter, string> = {
  all: 'No habits yet',
  todo: 'Nothing left to do today',
  done: 'Nothing done yet today',
  off: 'Every habit is on today',
}

const SORTS = ['manual', 'streak', 'name'] as const
type Sort = typeof SORTS[number]
const SORT_LABEL: Record<Sort, string> = { manual: 'My order', streak: 'Streak', name: 'A to Z' }

interface Row {
  habit: Habit
  log: HabitLog | undefined
  logs: HabitLog[]
  scheduled: boolean
  done: boolean
  streak: number
}

function without<T>(rec: Record<string, T>, key: string): Record<string, T> {
  if (!(key in rec)) return rec
  const next = { ...rec }
  delete next[key]
  return next
}

// ============================================================
// MAIN
// ============================================================
export default function HabitsClient({ userId, habits, logs, today }: Props) {
  const router = useRouter()
  const toast = useToast()
  const [, startTransition] = useTransition()
  const [formOpen, setFormOpen] = useState<FormState | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [filter, setFilter] = usePersistentState<Filter>('nafs:habits:filter', 'all', FILTERS)
  const [sort, setSort] = usePersistentState<Sort>('nafs:habits:sort', 'manual', SORTS)

  const refresh = useCallback(() => {
    startTransition(() => router.refresh())
  }, [router])

  const { hidden: deleted, remove } = useUndoableDelete(refresh)

  const history = useMemo(() => computeHabitsHistory(habits, logs, today), [habits, logs, today])

  // ---- optimistic layer ----
  // The server stays the source of truth: these only cover the gap between a
  // tap and the refreshed props arriving, and are dropped if the request fails.
  const [logPatch, setLogPatch] = useState<Record<string, Partial<HabitLog>>>({})
  const [pausePatch, setPausePatch] = useState<Record<string, boolean>>({})
  const logInFlight = useRef<Map<string, number>>(new Map())
  const pauseInFlight = useRef<Map<string, number>>(new Map())
  const pauseChain = useRef<Map<string, Promise<void>>>(new Map())
  const busy = useRef<Set<string>>(new Set())

  const settledAt = useRef<Map<string, number>>(new Map())
  /** The day confetti last fired for, so re-ticking a habit does not repeat it. */
  const celebratedOn = useRef<string | null>(null)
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
        const flying = (pauseInFlight.current.get(id) ?? 0) > 0
        if (flying || (s !== undefined && s.is_paused !== prev[id] && recent(id))) next[id] = prev[id]
      }
      return Object.keys(next).length === keys.length ? prev : next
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
    .filter((h) => h.is_active && !deleted.has(h.id))
    .map((h) => {
      const p = pausePatch[h.id]
      return p !== undefined && p !== h.is_paused ? { ...h, is_paused: p } : h
    }), [habits, deleted, pausePatch])

  // One row per habit, with today's optimistic log folded into the streak so
  // the number moves the moment something is ticked. Streaks are computed from
  // the logs rather than read from habits.current_streak: that column is only
  // recalculated when something is logged, so after a missed day it keeps
  // showing the old streak until the next log silently corrects it.
  const rows: Row[] = useMemo(() => visible.map((h) => {
    const log = todayLogById.get(h.id)
    const base = logsByHabit.get(h.id) ?? EMPTY_LOGS
    const merged = log ? [...base.filter((l) => l.date !== today), log] : base
    return {
      habit: h,
      log,
      logs: base,
      scheduled: isScheduledOn(h, today),
      done: isComplete(h, log),
      streak: currentStreak(h, merged, today),
    }
  }), [visible, todayLogById, logsByHabit, today])

  const scheduledRows = rows.filter((r) => r.scheduled)
  const doneToday = scheduledRows.filter((r) => r.done).length
  const remaining = scheduledRows.length - doneToday
  const pct = scheduledRows.length > 0 ? Math.round((doneToday / scheduledRows.length) * 100) : 0
  const allDone = scheduledRows.length > 0 && remaining === 0
  const bestStreak = rows.reduce((m, r) => Math.max(m, r.streak), 0)
  const longestStreak = rows.reduce((m, r) => Math.max(m, r.habit.longest_streak ?? 0, r.streak), 0)

  const counts: Record<Filter, number> = {
    all: rows.length,
    todo: remaining,
    done: doneToday,
    off: rows.length - scheduledRows.length,
  }

  const shown = useMemo(() => {
    const list = rows.filter((r) =>
      filter === 'todo' ? r.scheduled && !r.done
        : filter === 'done' ? r.scheduled && r.done
        : filter === 'off' ? !r.scheduled
        : true)
    if (sort === 'streak') return [...list].sort((a, b) => b.streak - a.streak)
    if (sort === 'name') return [...list].sort((a, b) => a.habit.name.localeCompare(b.habit.name))
    return list
  }, [rows, filter, sort])

  // Handlers read the current view through a ref so they can stay stable
  // (the cards are memoised).
  const view = useRef({ rows })
  useEffect(() => { view.current = { rows } })

  const logHabit = useCallback(async (habitId: string, payload: LogPayload) => {
    // Subject progress also moves the habit's position on the server, so it
    // waits for the real data rather than guessing.
    const optimistic = payload.subject_delta === undefined
    const flights = logInFlight.current
    flights.set(habitId, (flights.get(habitId) ?? 0) + 1)

    const row = view.current.rows.find((r) => r.habit.id === habitId)
    if (row) {
      const willBeDone = optimistic
        ? isComplete(row.habit, {
            date: today,
            completed: payload.completed ?? row.log?.completed,
            value: payload.value ?? row.log?.value,
            duration_mins: payload.duration_mins ?? row.log?.duration_mins,
          })
        : !!payload.completed
      // Ticking off the last habit of the day is the one moment worth confetti.
      const othersLeft = view.current.rows.some((r) => r.scheduled && !r.done && r.habit.id !== habitId)
      if (!row.done && willBeDone && row.scheduled && !othersLeft && celebratedOn.current !== today) {
        celebratedOn.current = today
        celebrate()
      } else haptic(!row.done && willBeDone ? 'success' : 'light')
    }

    if (optimistic) {
      const patch: Partial<HabitLog> = {}
      if (payload.completed !== undefined) patch.completed = payload.completed
      if (payload.value !== undefined) patch.value = payload.value
      if (payload.duration_mins !== undefined) patch.duration_mins = payload.duration_mins
      setLogPatch((p) => ({ ...p, [habitId]: { ...p[habitId], ...patch } }))
    }
    const rollback = () => setLogPatch((p) => without(p, habitId))
    try {
      const res = await fetch('/api/habits/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ habitId, date: today, ...payload }),
      })
      if (!res.ok) {
        rollback()
        const body = await res.json().catch(() => ({}))
        toast.error('That was not saved', { description: body?.error || 'Try again.' })
      }
    } catch {
      rollback()
      toast.error('That was not saved', { description: 'Check your connection and try again.' })
    } finally {
      flights.set(habitId, Math.max(0, (flights.get(habitId) ?? 1) - 1))
      settle(`log:${habitId}`)
    }
    refresh()
  }, [today, refresh, settle, toast])

  /** Swipe right on a card: the one-gesture version of its widget, with Undo. */
  const quickLog = useCallback((h: Habit) => {
    const row = view.current.rows.find((r) => r.habit.id === h.id)
    const cur = row?.log
    const before: LogPayload = {
      completed: cur?.completed ?? false,
      value: cur?.value ?? 0,
      duration_mins: cur?.duration_mins ?? 0,
    }
    let next: LogPayload
    let title: string
    let success = true
    if (h.type === 'counter') {
      const target = Math.max(1, h.target_value)
      const v = Math.min(target * 2, (cur?.value ?? 0) + 1)
      if (v === (cur?.value ?? 0)) return
      next = { value: v, completed: v >= target }
      title = `${h.name}: ${v} of ${target}${h.unit ? ` ${h.unit}` : ''}`
    } else if (row?.done) {
      next = { completed: false, value: 0, duration_mins: 0 }
      title = `${h.name} marked not done`
      success = false
    } else if (h.type === 'duration') {
      const mins = h.time_target_mins || 30
      next = { completed: true, value: mins, duration_mins: mins }
      title = `${h.name}: ${mins} min logged`
    } else {
      next = { completed: true, value: 1 }
      title = `${h.name} done`
    }
    void logHabit(h.id, next)
    toast({
      id: `habit-${h.id}`,
      title,
      variant: success ? 'success' : 'default',
      action: { label: 'Undo', onClick: () => { void logHabit(h.id, before) } },
    })
  }, [logHabit, toast])

  /** Pause or resume. Requests for one habit run in order, so Undo is always safe. */
  const setPaused = useCallback((h: Habit, paused: boolean, announce: boolean) => {
    const flights = pauseInFlight.current
    flights.set(h.id, (flights.get(h.id) ?? 0) + 1)
    setPausePatch((p) => ({ ...p, [h.id]: paused }))

    const run = async () => {
      try {
        const res = await fetch(`/api/habits/${h.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ is_paused: paused }),
        })
        if (!res.ok) throw new Error(String(res.status))
      } catch {
        // Only undo our own value: a later tap may already have replaced it.
        setPausePatch((p) => (p[h.id] === paused ? without(p, h.id) : p))
        toast.error('That change was not saved', { description: 'Check your connection and try again.' })
      } finally {
        flights.set(h.id, Math.max(0, (flights.get(h.id) ?? 1) - 1))
        settle(h.id)
        refresh()
      }
    }
    const prev = pauseChain.current.get(h.id) ?? Promise.resolve()
    pauseChain.current.set(h.id, prev.then(run))

    if (announce) {
      haptic('light')
      toast({
        id: `pause-${h.id}`,
        title: paused ? `${h.name} paused` : `${h.name} resumed`,
        description: paused ? 'It will not count against today or your streak.' : undefined,
        action: { label: 'Undo', onClick: () => setPaused(h, !paused, false) },
      })
    }
  }, [refresh, settle, toast])

  const togglePause = useCallback((h: Habit) => setPaused(h, !h.is_paused, true), [setPaused])

  const deleteHabit = useCallback((h: Habit) => {
    setDetailOpen(false)
    // Let the sheet finish closing before the habit leaves the list.
    window.setTimeout(() => remove(h.id, `/api/habits/${h.id}`, `${h.name} deleted`), 260)
  }, [remove])

  const dismissAiStarter = useCallback(async (id: string) => {
    try {
      await fetch(`/api/habits/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ai_starter_pack: null }),
      })
    } catch {
      toast.error('Could not clear those tips')
    }
    refresh()
  }, [refresh, toast])

  const [generatingAiFor, setGeneratingAiFor] = useState<string | null>(null)
  const generateAiStarter = useCallback(async (id: string) => {
    setGeneratingAiFor(id)
    try {
      const res = await fetch('/api/ai/habit-starter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ habitId: id }),
      })
      if (!res.ok) {
        const b = await res.json().catch(() => ({}))
        toast.error('AI tips failed', { description: b?.error || 'Try again in a moment.' })
      } else {
        refresh()
      }
    } catch (e: any) {
      toast.error('AI tips failed', { description: e?.message || 'Network error' })
    }
    setGeneratingAiFor(null)
  }, [refresh, toast])

  const addRelatedHabit = useCallback(async (h: any) => {
    // One request per suggestion, however many times it is tapped.
    const key = `related:${h.name}`
    if (busy.current.has(key)) return
    busy.current.add(key)
    try {
      const res = await fetch('/api/habits', {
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
      if (res.ok) toast.success(`${h.name} added to your habits`)
      else toast.error('Could not add that habit')
      refresh()
    } catch {
      toast.error('Could not add that habit', { description: 'Check your connection and try again.' })
    } finally {
      busy.current.delete(key)
    }
  }, [userId, refresh, toast])

  const openDetail = useCallback((id: string) => {
    setDetailId(id)
    setDetailOpen(true)
  }, [])
  const closeDetail = useCallback(() => setDetailOpen(false), [])
  // The form opens on top of the detail sheet, which stays open underneath.
  // Closing one sheet while another opens would release the page scroll lock
  // in the wrong order and leave the page unable to scroll afterwards.
  const editHabit = useCallback((h: Habit) => {
    setFormOpen(habitToForm(h))
  }, [])
  const closeForm = useCallback(() => setFormOpen(null), [])
  const onSaved = useCallback(() => { setFormOpen(null); refresh() }, [refresh])
  const nextSort = useCallback(() => {
    const next = SORTS[(SORTS.indexOf(sort) + 1) % SORTS.length]
    haptic('light')
    setSort(next)
    // The label is hidden on narrow phones, so say what changed.
    toast({ id: 'habits-sort', title: `Sorted by ${SORT_LABEL[next].toLowerCase()}`, duration: 1600 })
  }, [sort, setSort, toast])

  const detail = detailId ? rows.find((r) => r.habit.id === detailId) : undefined

  const headline =
    scheduledRows.length === 0 ? 'Nothing scheduled today'
      : allDone ? 'All done today'
      : `${remaining} to go`

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="Habits"
        subtitle={formatDay(today, { weekday: 'long', month: 'long', day: 'numeric' })}
        actions={
          <button type="button" onClick={() => setFormOpen({ ...blankForm })} className="btn btn-gold">
            <Plus size={18} aria-hidden /> New
          </button>
        }
      />

      <div className={cn(rows.length > 0 ? 'page-grid-2 items-stretch' : undefined)}>
        {/* Today at a glance */}
        {rows.length > 0 && (
        <section aria-label="Today's habit progress" className="nafs-card flex items-center gap-4 p-4">
          <ProgressRing
            value={doneToday}
            max={Math.max(1, scheduledRows.length)}
            size={76}
            strokeWidth={7}
            color={allDone ? '#34d399' : '#C9A227'}
            label={`${doneToday} of ${scheduledRows.length} habits done today`}
          >
            <span className="text-xl font-bold tabular-nums text-foreground">
              {doneToday}
              <span className="text-sm font-semibold text-muted-foreground">/{scheduledRows.length}</span>
            </span>
          </ProgressRing>
          <div className="min-w-0 flex-1">
            <p className="section-header">Today</p>
            <p className={cn('mt-1 truncate text-lg font-bold leading-tight',
              allDone ? 'text-emerald-300' : 'text-foreground')}>
              {headline}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums text-muted-foreground">
              {scheduledRows.length > 0 && <span>{pct}% complete</span>}
              {bestStreak > 0 && (
                <span className="inline-flex items-center gap-1 font-semibold text-orange-400">
                  <Flame size={13} aria-hidden /> {bestStreak}d streak
                </span>
              )}
              {longestStreak > bestStreak && (
                <span className="inline-flex items-center gap-1">
                  <Trophy size={12} aria-hidden /> best {longestStreak}d
                </span>
              )}
            </div>
          </div>
        </section>
        )}

        {/* History teaser */}
        {rows.length > 0 && (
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
      {rows.length === 0 && (
        <EmptyState
          icon={<Repeat size={24} />}
          title="No habits yet"
          description="Small things, done daily. Add the first one and tick it off today."
          action={
            <button type="button" onClick={() => setFormOpen({ ...blankForm })} className="btn btn-gold">
              <Plus size={18} aria-hidden /> New habit
            </button>
          }
        />
      )}

      {/* Habit cards */}
      {rows.length > 0 && (
        <section aria-label="Your habits">
          <div className="mb-3 flex items-center gap-2">
            <div className="scroll-x -ml-4 min-w-0 flex-1 pl-4 md:ml-0 md:pl-0" role="group" aria-label="Filter habits">
              {FILTERS.filter((f) => f !== 'off' || counts.off > 0 || filter === 'off').map((f) => (
                <button key={f} type="button" aria-pressed={filter === f}
                  onClick={() => { if (filter !== f) { haptic('light'); setFilter(f) } }}
                  className="chip min-h-[44px] font-semibold">
                  {FILTER_LABEL[f]}
                  <span className={cn('rounded-full px-1.5 text-[11px] tabular-nums leading-4',
                    filter === f ? 'bg-gold/20' : 'bg-white/10')}>{counts[f]}</span>
                </button>
              ))}
            </div>
            <button type="button" onClick={nextSort}
              aria-label={`Sorted by ${SORT_LABEL[sort]}. Change sort order`}
              className="btn btn-secondary flex-shrink-0 px-3">
              <ArrowUpDown size={15} aria-hidden />
              <span className="hidden text-[13px] sm:inline">{SORT_LABEL[sort]}</span>
            </button>
          </div>

          {shown.length === 0 ? (
            <div className="nafs-card flex flex-col items-center gap-3 px-4 py-8 text-center">
              <p className="text-sm text-muted-foreground">{FILTER_EMPTY[filter]}</p>
              <button type="button" onClick={() => setFilter('all')} className="btn btn-secondary">
                Show all habits
              </button>
            </div>
          ) : (
            <div className="page-grid-2 items-start">
              {shown.map((r) => (
                <HabitCard key={r.habit.id} habit={r.habit} log={r.log}
                  habitLogs={r.logs} today={today}
                  scheduled={r.scheduled} done={r.done} streak={r.streak}
                  onOpen={openDetail}
                  onQuick={quickLog}
                  onPause={togglePause}
                  onLog={logHabit}
                />
              ))}
            </div>
          )}

          <p className="mt-3 px-1 text-xs text-muted-foreground md:hidden">
            Swipe a habit right to log it, left to pause it.
          </p>
        </section>
      )}

      {/* Detail sheet */}
      {detail && (
        <HabitDetailSheet
          open={detailOpen}
          row={detail}
          today={today}
          onClose={closeDetail}
          onEdit={editHabit}
          onPause={togglePause}
          onDelete={deleteHabit}
          onDismissAi={dismissAiStarter}
          onGenerateAi={generateAiStarter}
          generatingAi={generatingAiFor === detail.habit.id}
          onAddRelated={addRelatedHabit}
        />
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
  habit, log, habitLogs, today, scheduled, done, streak, onLog, onOpen, onQuick, onPause,
}: {
  habit: Habit
  log: HabitLog | undefined
  habitLogs: HabitLog[]
  today: string
  scheduled: boolean
  done: boolean
  streak: number
  onLog: (habitId: string, p: LogPayload) => void
  onOpen: (id: string) => void
  onQuick: (h: Habit) => void
  onPause: (h: Habit) => void
}) {
  const habitId = habit.id
  const log_ = useCallback((p: LogPayload) => onLog(habitId, p), [onLog, habitId])

  const { week, weekDone } = useMemo(() => {
    const byDate = indexLogs(habitLogs, log, today)
    const monday = mondayOf(today)
    let count = 0
    byDate.forEach((l, date) => { if (date >= monday && date <= today && isComplete(habit, l)) count++ })
    return { week: buildCells(habit, byDate, shiftDate(today, -6), 7, today), weekDone: count }
  }, [habit, habitLogs, log, today])
  const weekHits = week.filter((c) => c.state === 'done').length

  const start: SwipeAction | undefined =
    !scheduled || habit.type === 'subject' ? undefined
      : habit.type === 'counter'
        ? { label: 'Add one', icon: <Plus size={16} aria-hidden />, tone: 'green', onAction: () => onQuick(habit) }
        : done
          ? { label: 'Not done', icon: <RotateCcw size={16} aria-hidden />, tone: 'neutral', onAction: () => onQuick(habit) }
          : { label: 'Done', icon: <Check size={16} aria-hidden />, tone: 'green', onAction: () => onQuick(habit) }
  const end: SwipeAction = habit.is_paused
    ? { label: 'Resume', icon: <Play size={16} aria-hidden />, tone: 'gold', onAction: () => onPause(habit) }
    : { label: 'Pause', icon: <Pause size={16} aria-hidden />, tone: 'gold', onAction: () => onPause(habit) }

  return (
    // The card's own controls (and its detail sheet) cover both swipe actions
    // for mouse, keyboard and screen readers.
    <SwipeRow start={start} end={end} hideFallback className="min-w-0 rounded-2xl">
      <article className={cn(
        'rounded-2xl border p-4 transition-colors duration-200',
        done ? 'border-emerald-500/30 bg-emerald-500/[0.08]'
          : habit.is_paused ? 'border-white/[0.06] bg-white/[0.03]'
          : 'border-white/10 bg-white/5'
      )}>
        {/* Header row */}
        <div className="flex items-start gap-1">
          <button type="button" onClick={() => onOpen(habitId)}
            className="pressable-dim -m-1 flex min-w-0 flex-1 items-start gap-3 rounded-xl p-1 text-left">
            <span aria-hidden className={cn(
              'relative flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl text-xl',
              done ? 'bg-emerald-500/20' : 'border border-white/10 bg-white/[0.08]',
              habit.is_paused && 'opacity-60'
            )}>
              {habit.emoji}
              {done && (
                <span className="anim-pop absolute -bottom-1 -right-1 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-emerald-400 text-navy">
                  <Check size={11} strokeWidth={3.5} />
                </span>
              )}
            </span>
            <span className={cn('block min-w-0 flex-1 pt-0.5', habit.is_paused && 'opacity-70')}>
              <span className={cn('block break-words text-[15px] font-semibold leading-tight',
                done ? 'text-emerald-300' : 'text-foreground')}>
                {habit.name}
              </span>
              <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="truncate">{formatSchedule(habit)}</span>
                {habit.ai_starter_pack && <Sparkles size={12} className="flex-shrink-0 text-cyan-300" />}
              </span>
              <span className="sr-only">
                {done ? '. Done today' : ''}{habit.ai_starter_pack ? '. AI tips available' : ''}. Open details
              </span>
            </span>
          </button>
          <div className="-mr-2 -mt-1 flex flex-shrink-0 items-center">
            {streak > 0 && (
              <span className="inline-flex items-center gap-1 text-xs font-bold tabular-nums text-orange-400">
                <Flame size={13} aria-hidden /> {streak}
                <span className="sr-only"> day streak</span>
              </span>
            )}
            <button type="button" onClick={() => onOpen(habitId)}
              aria-label={`Options for ${habit.name}`} aria-haspopup="dialog"
              className="icon-btn">
              <MoreHorizontal size={18} aria-hidden />
            </button>
          </div>
        </div>

        {/* Last seven days */}
        <div className="mt-3 flex items-end gap-3">
          <div className="grid min-w-0 flex-1 grid-cols-7 gap-1.5" role="img"
            aria-label={`Last 7 days: done on ${weekHits}`}>
            {week.map((c) => (
              <span key={c.date} className="flex flex-col items-center gap-1.5">
                <span className={cn('text-[10px] font-medium leading-none',
                  c.date === today ? 'text-foreground' : 'text-muted-foreground/70')}>
                  {WEEKDAY_INITIALS[weekdayIndex(c.date)]}
                </span>
                <span className={cn('h-1.5 rounded-full transition-colors duration-200', DAY_BAR[c.state])} />
              </span>
            ))}
          </div>
          {habit.schedule_kind === 'per_week' && (
            <span className={cn('flex-shrink-0 text-[11px] font-semibold tabular-nums leading-none',
              weekDone >= (habit.weekly_target ?? 1) ? 'text-emerald-400' : 'text-muted-foreground')}>
              {weekDone}/{habit.weekly_target ?? 1} this week
            </span>
          )}
        </div>

        {/* Not actionable today */}
        {!scheduled && (
          <p className="mt-3 text-xs text-muted-foreground">
            {habit.is_paused ? 'Paused. Swipe left or open it to resume.' : 'Not scheduled today'}
          </p>
        )}

        {/* Type-specific widget */}
        {scheduled && (
          <div className="mt-3">
            {habit.type === 'simple' && <SimpleWidget done={done} onLog={log_} />}
            {habit.type === 'counter' && <CounterWidget habit={habit} log={log} onLog={log_} />}
            {habit.type === 'duration' && <DurationWidget habit={habit} log={log} done={done} onLog={log_} />}
            {habit.type === 'subject' && <SubjectWidget habit={habit} log={log} onLog={log_} />}
          </div>
        )}
      </article>
    </SwipeRow>
  )
})

// ============================================================
// DETAIL SHEET
// ============================================================
const HEAT_WEEKS = 12

function HabitDetailSheet({
  open, row, today, onClose, onEdit, onPause, onDelete,
  onDismissAi, onGenerateAi, generatingAi, onAddRelated,
}: {
  open: boolean
  row: Row
  today: string
  onClose: () => void
  onEdit: (h: Habit) => void
  onPause: (h: Habit) => void
  onDelete: (h: Habit) => void
  onDismissAi: (id: string) => void
  onGenerateAi: (id: string) => void
  generatingAi: boolean
  onAddRelated: (h: any) => void
}) {
  const { habit, log, logs, streak } = row
  const pack = habit.ai_starter_pack

  const { cells, doneDays, rate } = useMemo(() => {
    const byDate = indexLogs(logs, log, today)
    const from = shiftDate(mondayOf(today), -7 * (HEAT_WEEKS - 1))
    const grid = buildCells(habit, byDate, from, HEAT_WEEKS * 7, today)

    // Last 30 days: how often it was done when it was due.
    const month = buildCells(habit, byDate, shiftDate(today, -29), 30, today)
    const done = month.filter((c) => c.state === 'done').length
    let due = done + month.filter((c) => c.state === 'missed').length
    if (habit.schedule_kind === 'per_week') {
      const created = (habit.created_at ?? '').slice(0, 10)
      const activeDays = created ? Math.min(30, Math.max(1, daysBetween(created, today) + 1)) : 30
      due = Math.max(1, Math.round(((habit.weekly_target ?? 1) * activeDays) / 7))
    }
    return {
      cells: grid,
      doneDays: grid.filter((c) => c.state === 'done').length,
      rate: due > 0 ? Math.min(100, Math.round((done / due) * 100)) : null,
    }
  }, [habit, logs, log, today])

  const best = Math.max(habit.longest_streak ?? 0, streak)

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={<><span aria-hidden>{habit.emoji} </span>{habit.name}</>}
      footer={
        <>
          <button type="button" onClick={() => onDelete(habit)} aria-label={`Delete ${habit.name}`}
            className="icon-btn icon-btn-solid text-red-300">
            <Trash2 size={18} aria-hidden />
          </button>
          <button type="button" onClick={() => onPause(habit)} className="btn btn-secondary min-w-0 flex-1">
            {habit.is_paused ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />}
            {habit.is_paused ? 'Resume' : 'Pause'}
          </button>
          <button type="button" onClick={() => onEdit(habit)} className="btn btn-gold min-w-0 flex-1">
            <Pencil size={16} aria-hidden /> Edit
          </button>
        </>
      }
    >
      <div className="space-y-5">
        <p className="text-sm text-muted-foreground">
          {formatSchedule(habit)}{habit.is_paused ? ' · Paused' : ''}
        </p>

        {/* Numbers */}
        <div className="grid grid-cols-3 gap-2">
          <div className="stat-tile">
            <span className="stat-value flex items-center gap-1">
              {streak}
              {streak > 0 && <Flame size={15} className="flex-shrink-0 text-orange-400" aria-hidden />}
            </span>
            <span className="stat-label">Streak</span>
          </div>
          <div className="stat-tile">
            <span className="stat-value">{best}</span>
            <span className="stat-label">Best</span>
          </div>
          <div className="stat-tile">
            <span className="stat-value">{rate === null ? '–' : `${rate}%`}</span>
            <span className="stat-label">30 days</span>
          </div>
        </div>

        {/* Heatmap */}
        <div>
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <p className="section-header">Last {HEAT_WEEKS} weeks</p>
            <p className="text-xs tabular-nums text-muted-foreground">
              {doneDays} day{doneDays === 1 ? '' : 's'} done
            </p>
          </div>
          <div className="mx-auto w-full max-w-[19rem]">
            <div className="grid grid-flow-col grid-rows-7 gap-1" role="img"
              style={{ gridAutoColumns: 'minmax(0, 1fr)' }}
              aria-label={`Done on ${doneDays} days in the last ${HEAT_WEEKS} weeks`}>
              {cells.map((c) => (
                <span key={c.date} className={cn('aspect-square rounded-[4px]', HEAT_CELL[c.state])} />
              ))}
            </div>
            <div className="mt-2.5 flex items-center justify-between gap-3 text-[11px] text-muted-foreground">
              <span className="tabular-nums">{formatDay(cells[0].date, { month: 'short', day: 'numeric' })}</span>
              <span className="flex items-center gap-3">
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-[3px] bg-emerald-400" />Done</span>
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-[3px] bg-white/[0.14]" />Missed</span>
              </span>
              <span>Today</span>
            </div>
          </div>
        </div>

        {/* Why */}
        {habit.why && (
          <div className="flex gap-2.5 border-l-2 border-gold/40 py-0.5 pl-3">
            <Quote size={13} className="mt-0.5 flex-shrink-0 text-gold/70" aria-hidden />
            <p className="selectable min-w-0 break-words text-sm leading-snug text-muted-foreground">{habit.why}</p>
          </div>
        )}

        {/* AI tips */}
        {!pack ? (
          <button type="button" onClick={() => onGenerateAi(habit.id)} disabled={generatingAi}
            className="btn btn-block border border-cyan-400/30 bg-cyan-500/[0.08] text-cyan-300">
            {generatingAi ? <RefreshCw size={14} className="animate-spin" aria-hidden /> : <Sparkles size={14} aria-hidden />}
            {generatingAi ? 'Asking AI…' : 'Get AI tips'}
          </button>
        ) : (
          <div className="space-y-2 rounded-xl border border-cyan-400/30 bg-gradient-to-br from-cyan-500/10 via-blue-700/5 to-transparent p-3">
            <div className="flex items-start gap-2">
              <Sparkles size={14} className="mt-0.5 flex-shrink-0 text-cyan-400" aria-hidden />
              <div className="selectable min-w-0 flex-1 space-y-2">
                {pack.pattern_insight && (
                  <p className="flex gap-1.5 break-words text-[13px] leading-snug text-foreground">
                    <BarChart3 size={13} className="mt-0.5 flex-shrink-0 text-cyan-300" aria-hidden />
                    <span className="min-w-0">{pack.pattern_insight}</span>
                  </p>
                )}
                {pack.how_to_succeed && (
                  <p className="flex gap-1.5 break-words text-[13px] leading-snug text-foreground">
                    <Check size={13} className="mt-0.5 flex-shrink-0 text-emerald-300" aria-hidden />
                    <span className="min-w-0">{pack.how_to_succeed}</span>
                  </p>
                )}
                {pack.best_time && (
                  <p className="flex gap-1.5 break-words text-[13px] leading-snug text-foreground">
                    <Clock size={13} className="mt-0.5 flex-shrink-0 text-gold" aria-hidden />
                    <span className="min-w-0">Best time: {pack.best_time}</span>
                  </p>
                )}
              </div>
              <button type="button" onClick={() => onDismissAi(habit.id)}
                className="icon-btn -mr-1.5 -mt-1.5"
                aria-label="Clear AI tips">
                <X size={18} aria-hidden />
              </button>
            </div>

            {(pack.related_habits?.length ?? 0) > 0 && (
              <div className="space-y-2 border-t border-white/[0.08] pt-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">Stack with these</p>
                {pack.related_habits.map((r, i) => (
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
                    <button type="button" onClick={() => onAddRelated(r)}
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
      </div>
    </Sheet>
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
