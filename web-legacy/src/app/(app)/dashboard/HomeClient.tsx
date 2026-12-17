'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Settings, ChevronRight, TrendingUp, TrendingDown, Minus, Check, Plus,
  ListChecks, Repeat, Flame, MoonStar, HeartPulse, Trophy, Sparkles,
  Timer, Search, ClipboardCheck, CircleDot, FileText, CalendarCheck,
  type LucideIcon,
} from 'lucide-react'
import { cn, scoreColor, todayString } from '@/lib/utils'
import { healthProgress } from '@/lib/health-progress'
import { selectNextUp, type NextUpItem } from '@/lib/next-up'
import { levelFor } from '@/lib/levels'
import { moodFor, pickQuote } from '@/lib/quotes'
import { findRepeatedMisses, describeMiss } from '@/lib/misses'
import { latestBySubject, subjectFor, type CoachNote } from '@/lib/coach-notes'
import CoachNoteInput from '@/components/CoachNoteInput'
import { openQuickAdd, QUICK_ADD_EVENT } from '@/lib/quick-add'
import { type CustomMetric } from '@/lib/health'
import { PRAYERS } from '@/lib/scoring'
import type { Habit, HabitLog, Weekday } from '@/types'
import {
  computeHabitsHistory, computeDeenHistory, computeChallengesHistory,
  computeHealthHistory, computeDailyTasksHistory,
  combineDayScores, deltaVsPrev,
} from '@/lib/history'
import type { Task } from '@/lib/tasks'
import HistoryTeaserCard from '@/components/HistoryTeaserCard'
import ProgressRing from '@/components/ui/ProgressRing'
import SwipeRow from '@/components/ui/SwipeRow'
import EmptyState from '@/components/ui/EmptyState'
import { toast } from '@/components/ui/Toast'
import { celebrate } from '@/components/ui/Celebration'
import { haptic } from '@/components/ui/haptic'

const WEEKDAY_CODES: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
/** Weekday of a YYYY-MM-DD date. Noon, so no timezone can move it a day. */
function weekdayOf(dateStr: string): Weekday {
  return WEEKDAY_CODES[new Date(`${dateStr}T12:00:00`).getDay()]
}
function isHabitScheduledOn(h: Habit, dateStr: string): boolean {
  if (h.is_paused) return false
  if (h.schedule_kind === 'weekdays') return (h.schedule_days ?? []).includes(weekdayOf(dateStr))
  return true
}
function isHabitDoneToday(h: Habit, log?: HabitLog): boolean {
  if (!log?.completed) return false
  if (h.type === 'counter') return log.value >= h.target_value
  if (h.type === 'duration') return log.duration_mins >= h.time_target_mins
  return true
}

interface Props {
  profile: any
  habits: any[]
  habitLogs: any[]
  habitLogs30: any[]
  prayerLog: any
  prayerLogs30: any[]
  challenges: any[]
  allChallenges: any[]
  challengeCheckins30: any[]
  todayTasks: Task[]
  tasks30: Task[]
  goals: any[]
  aiReports: any[]
  healthLog: any
  healthLogs30: any[]
  today: string
  /** Distinct days with anything recorded, all time. Drives the level chip. */
  lifetimeDays: number
  /** What the user told the coach, last 90 days, newest first. */
  coachNotes: CoachNote[]
}

/** `hour` is null until the client has mounted: the server does not know the
 *  user's clock, so the first paint uses a greeting that is true at any hour. */
function getGreeting(name: string, hour: number | null): string {
  if (hour == null) return `Hello, ${name}`
  if (hour < 5)  return `Up late, ${name}`
  if (hour < 12) return `Good morning, ${name}`
  if (hour < 17) return `Good afternoon, ${name}`
  if (hour < 21) return `Good evening, ${name}`
  return `Good night, ${name}`
}

function getVerdict(score: number, hour: number | null): { text: string; tone: 'great' | 'good' | 'okay' | 'low' } {
  const early = hour == null || hour < 18
  if (score >= 85) return { text: 'On fire today. Keep this rhythm.', tone: 'great' }
  if (score >= 70) return { text: 'Strong day. Finish what you started.', tone: 'great' }
  if (score >= 50) return { text: early ? 'Solid start. Push for more.' : 'Decent day. Close it well.', tone: 'good' }
  if (score >= 25) return { text: early ? 'Still time to climb. Start with one win.' : 'Quiet day. Take a small win before sleep.', tone: 'okay' }
  return { text: early ? 'The day is still yours. Begin somewhere.' : 'Reset. Tomorrow is a new shot.', tone: 'low' }
}

function formatLongDate(d: Date): string {
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
}

// ---- Quick completes ----
// A completion made on Home is painted at once and kept as a local override
// on top of the server props until the server agrees with it.
type DoneKind = 'task' | 'habit'
interface Override { done: boolean; pending: boolean; settledAt: number }
const keyOf = (kind: DoneKind, id: string) => `${kind}:${id}`

/** Remembered per day so the confetti is a moment, not a habit. */
const CELEBRATED_KEY = 'nafs:home-celebrated'
let celebratedFallback: string | null = null

/** Back from the background after this long: re-fetch Home. */
const STALE_MS = 5 * 60 * 1000

/** How long a row shows its filled check before it leaves the list. */
const CHECK_MS = 260

export default function HomeClient({
  profile, habits, habitLogs, habitLogs30, prayerLog, prayerLogs30,
  challenges, allChallenges, challengeCheckins30,
  todayTasks: serverTasks, tasks30, goals, aiReports,
  healthLog, healthLogs30, today, lifetimeDays, coachNotes,
}: Props) {
  const router = useRouter()

  // ---- The user's clock, read after mount (never during server render) ----
  const [clock, setClock] = useState<{ hour: number; date: string } | null>(null)
  useEffect(() => {
    let seenDay = todayString()
    let hiddenAt = 0
    const read = () => {
      const now = new Date()
      setClock({ hour: now.getHours(), date: formatLongDate(now) })
    }
    read()
    // A home-screen app is resumed far more often than it is launched. Coming
    // back after midnight must not keep showing yesterday as "today", and
    // coming back after a while should show what changed elsewhere.
    const onVisible = () => {
      if (document.visibilityState !== 'visible') { hiddenAt = Date.now(); return }
      read()
      const day = todayString()
      const away = hiddenAt ? Date.now() - hiddenAt : 0
      if (day !== seenDay || away > STALE_MS) router.refresh()
      seenDay = day
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [router])
  const hour = clock?.hour ?? null

  // ---- Optimistic overrides for quick completes ----
  const [overrides, setOverrides] = useState<Record<string, Override>>({})
  /** Rows showing their filled check for a beat before leaving. */
  const [checking, setChecking] = useState<Set<string>>(() => new Set())
  const desired = useRef(new Map<string, boolean>())
  const inFlight = useRef(new Set<string>())
  const checkTimers = useRef(new Map<string, { timer: number; run: () => void }>())

  // New server data: drop every override the server now agrees with. One that
  // still disagrees a few seconds after its save settled is stale (changed on
  // another device), so the server wins.
  useEffect(() => {
    setOverrides((prev) => {
      const keys = Object.keys(prev)
      if (keys.length === 0) return prev
      const now = Date.now()
      const next = { ...prev }
      let changed = false
      for (const key of keys) {
        const o = prev[key]
        if (o.pending) continue
        const id = key.slice(key.indexOf(':') + 1)
        const serverDone = key.startsWith('task:')
          ? serverTasks.find((t) => t.id === id)?.status === 'completed'
          : !!(habitLogs as HabitLog[]).find((l) => l.habit_id === id)?.completed
        if (serverDone === o.done || now - o.settledAt > 4000) {
          delete next[key]
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [serverTasks, habitLogs])

  /**
   * Set a task or a one-tap habit to done / not done. Absolute states, so a
   * retry or a fast Undo cannot flip the wrong way. If Undo lands while the
   * first save is still in flight, the loop sends the newer state afterwards
   * instead of dropping it.
   */
  const commit = useCallback(async (kind: DoneKind, id: string, done: boolean) => {
    const key = keyOf(kind, id)
    desired.current.set(key, done)
    setOverrides((p) => ({ ...p, [key]: { done, pending: true, settledAt: 0 } }))
    if (inFlight.current.has(key)) return
    inFlight.current.add(key)

    let confirmed: boolean | null = null
    let failed = false
    for (;;) {
      const want = desired.current.get(key) ?? done
      let ok = false
      try {
        const res = kind === 'task'
          ? await fetch(`/api/tasks/${id}/toggle`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ completed: want }),
            })
          : await fetch('/api/habits/log', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ habitId: id, date: today, completed: want, value: want ? 1 : 0 }),
            })
        ok = res.ok
      } catch {
        ok = false
      }
      if (!ok) { failed = true; break }
      confirmed = want
      if (desired.current.get(key) === want) break
    }
    inFlight.current.delete(key)
    desired.current.delete(key)

    const settled = confirmed
    setOverrides((p) => {
      const next = { ...p }
      // Roll back to the last state the server accepted, or to the server
      // props when nothing was accepted at all.
      if (settled == null) delete next[key]
      else next[key] = { done: settled, pending: false, settledAt: Date.now() }
      return next
    })
    if (failed) {
      toast.dismiss(key)
      toast.error('That was not saved', { description: 'Check your connection and try again.' })
    }
    if (settled != null) router.refresh()
  }, [router, today])

  /** Tap or swipe on a Next up row: show the check, then let the row go. */
  const complete = useCallback((kind: DoneKind, id: string, label: string) => {
    const key = keyOf(kind, id)
    if (checkTimers.current.has(key)) return
    haptic('light')
    setChecking((p) => new Set(p).add(key))
    const run = () => {
      checkTimers.current.delete(key)
      setChecking((p) => {
        const next = new Set(p)
        next.delete(key)
        return next
      })
      void commit(kind, id, true)
      toast({
        id: key,
        title: kind === 'task' ? 'Task completed' : 'Habit logged',
        description: label,
        action: { label: 'Undo', onClick: () => { void commit(kind, id, false) } },
      })
    }
    checkTimers.current.set(key, { timer: window.setTimeout(run, CHECK_MS), run })
  }, [commit])

  // Leaving Home inside that beat must not lose the completion.
  useEffect(() => {
    const timers = checkTimers.current
    return () => {
      const pending = Array.from(timers.values())
      timers.clear()
      for (const { timer, run } of pending) {
        window.clearTimeout(timer)
        run()
      }
    }
  }, [])

  // ---- Server props with the overrides applied ----
  const todayTasks = useMemo(
    () => serverTasks.map((t) => {
      const o = overrides[keyOf('task', t.id)]
      return o ? { ...t, status: (o.done ? 'completed' : 'active') as Task['status'] } : t
    }),
    [serverTasks, overrides],
  )
  const liveHabitLogs = useMemo(() => {
    const logs = habitLogs as HabitLog[]
    const ids = Object.keys(overrides).filter((k) => k.startsWith('habit:')).map((k) => k.slice(6))
    if (ids.length === 0) return logs
    const next = logs.filter((l) => !ids.includes(l.habit_id))
    for (const id of ids) {
      const o = overrides[keyOf('habit', id)]
      const existing = logs.find((l) => l.habit_id === id)
      next.push({
        ...(existing ?? {}),
        habit_id: id, date: today, completed: o.done, value: o.done ? 1 : 0,
        duration_mins: existing?.duration_mins ?? 0,
      } as HabitLog)
    }
    return next
  }, [habitLogs, overrides, today])

  // ---- Today's per-feature stats ----
  // Memoised so the Next Up selector below is not recomputed on every render.
  const prayerValues = useMemo(
    () => PRAYERS.map((p) => (prayerLog?.[p.toLowerCase()] ?? 0) as number),
    [prayerLog],
  )
  const extras = (prayerLog?.extra_prayers ?? []) as { name: string; status: number }[]
  const prayerDone = prayerValues.reduce((s, v) => s + v, 0) + extras.reduce((s, e) => s + (e.status ?? 0), 0)
  const prayerTotal = 5 * 2 + extras.length * 2
  const prayersRecorded = prayerValues.filter((v) => v > 0).length

  const tasksDone = todayTasks.filter((t) => t.status === 'completed').length
  const tasksTotal = todayTasks.length

  const habitById = useMemo(() => new Map((habits as Habit[]).map((h) => [h.id, h])), [habits])
  const doneHabitIds = useMemo(
    () => new Set(
      (habits as Habit[])
        .filter((h) => isHabitDoneToday(h, liveHabitLogs.find((l) => l.habit_id === h.id)))
        .map((h) => h.id),
    ),
    [habits, liveHabitLogs],
  )
  const scheduledHabits = (habits as Habit[]).filter((h) => isHabitScheduledOn(h, today))
  const habitsDone = scheduledHabits.filter((h) => doneHabitIds.has(h.id)).length
  const habitsTotal = scheduledHabits.length

  const challengesDone = challenges.filter((c: any) =>
    c.challenge_checkins?.some((ci: any) => ci.date === today && ci.completed)
  ).length
  const challengesTotal = challenges.length

  const allMilestones = goals.flatMap((g: any) => g.goal_milestones ?? [])
  const milestonesDone = allMilestones.filter((m: any) => m.done).length
  const milestonesTotal = allMilestones.length

  // UI-01: the same selector the Health page uses. Home used to hardcode a
  // denominator of 4 while Health derived its own from the enabled categories,
  // so one day read 0/4 here and 0/5 there. Both were self-consistent, which is
  // what made it confusing rather than obviously broken.
  const health = healthProgress(
    healthLog as any,
    (profile?.health_defaults_hidden ?? []) as string[],
    (profile?.health_extras_config ?? []) as CustomMetric[],
  )
  const healthDone = health.done
  const healthTotal = health.total

  // ---- Faith mode: Deen module is opt-in (signup question / Profile toggle).
  // Default true when the column is missing so pre-migration DBs keep working.
  const deenOn = (profile?.deen_enabled ?? true) as boolean

  // ---- Engagement signals: only count a feature in scoring after user
  // has interacted with it at least once. New users start at 0/0, not 0/N.
  const deenEngaged       = deenOn && ((prayerLogs30 ?? []).length > 0 || !!prayerLog)
  const healthEngaged     = !!profile?.height_cm || (healthLogs30 ?? []).length > 0
  const tasksEngaged      = tasksTotal > 0
  const habitsEngaged     = habitsTotal > 0
  const challengesEngaged = challengesTotal > 0

  const sections = [
    { earned: prayerDone,     max: prayerTotal,                  weight: deenEngaged       ? 1 : 0 },
    { earned: tasksDone,      max: Math.max(tasksTotal, 1),      weight: tasksEngaged      ? 1 : 0 },
    { earned: habitsDone,     max: Math.max(habitsTotal, 1),     weight: habitsEngaged     ? 1 : 0 },
    { earned: challengesDone, max: Math.max(challengesTotal, 1), weight: challengesEngaged ? 1 : 0 },
    { earned: healthDone,     max: healthTotal,                  weight: healthEngaged     ? 1 : 0 },
  ]
  const totalWeight = sections.reduce((s, x) => s + x.weight, 0)
  const overallScore = totalWeight > 0
    ? Math.round(sections.reduce((s, x) => s + (x.weight * x.earned / x.max), 0) / totalWeight * 100)
    : 0
  const noEngagement = totalWeight === 0

  // ---- What's actually left today ----
  const nextUp = useMemo(() => selectNextUp({
    today,
    tasks: todayTasks as any,
    habits: habits as any,
    doneHabitIds,
    deenEnabled: deenOn,
    // Recorded, not "prayed": a deliberately logged miss is still a decision
    // made, and Next Up is about what still needs attention.
    prayersRecorded,
  }, 4), [today, todayTasks, habits, doneHabitIds, deenOn, prayersRecorded])

  // Counted in things you tick off: tasks, scheduled habits, the five prayers.
  const plannedTotal = tasksTotal + habitsTotal + (deenOn ? 5 : 0)
  const plannedRemaining =
    (tasksTotal - tasksDone) + (habitsTotal - habitsDone)
    + (deenOn ? Math.max(0, 5 - prayersRecorded) : 0)
  const plannedDone = plannedTotal - plannedRemaining
  const allDone = plannedTotal > 0 && plannedRemaining === 0

  // ---- Everything scheduled is done: mark the moment, once a day ----
  useEffect(() => {
    if (!allDone) return
    let seen = celebratedFallback
    try { seen = window.localStorage.getItem(CELEBRATED_KEY) ?? seen } catch { /* storage blocked */ }
    if (seen === today) return
    // Remembered when it fires, not before, so an Undo inside the delay (or
    // a double-invoked effect in development) does not spend the day's one.
    const t = window.setTimeout(() => {
      celebratedFallback = today
      try { window.localStorage.setItem(CELEBRATED_KEY, today) } catch { /* storage blocked */ }
      celebrate({ y: 0.3 })
    }, 450)
    return () => window.clearTimeout(t)
  }, [allDone, today])

  // ---- A line for the day, chosen by how the day is going ----
  // Curated, never generated: a misquoted ayah is worse than no quote. A day
  // with nothing logged yet gets a steady line, not a verdict.
  const mood = moodFor({ score: noEngagement ? null : overallScore, nothingLoggedYet: noEngagement })
  const quote = pickQuote(mood, deenOn, today)

  // ---- Patterns worth a look: what keeps not happening ----
  // Deterministic, from the records. Unrecorded is never counted as missed.
  const misses = useMemo(() => findRepeatedMisses({
    today,
    habits: habits as any,
    habitLogs: habitLogs30 as any,
    prayerLogs: prayerLogs30 as any,
    deenEnabled: deenOn,
  }), [today, habits, habitLogs30, prayerLogs30, deenOn])

  // What they said last time about each of these, so they — and the coach —
  // can see when the reason is the same one again.
  const lastReasons = useMemo(() => latestBySubject(coachNotes, 'miss_reason'), [coachNotes])
  const todayBadDayNote = coachNotes.find((n) => n.kind === 'low_score' && n.date === today) ?? null

  // ---- 30-day history (for sparkline + delta vs yesterday) ----
  const habitsHistory     = useMemo(() => computeHabitsHistory(habits as Habit[], habitLogs30 as HabitLog[], today), [habits, habitLogs30, today])
  const deenHistory       = useMemo(() => deenOn ? computeDeenHistory(prayerLogs30, today) : [], [deenOn, prayerLogs30, today])
  const challengesHistory = useMemo(() => computeChallengesHistory(allChallenges, challengeCheckins30, today), [allChallenges, challengeCheckins30, today])
  const healthHistory     = useMemo(() => computeHealthHistory(healthLogs30, today), [healthLogs30, today])
  const tasksHistory      = useMemo(() => computeDailyTasksHistory(tasks30, today), [tasks30, today])
  const totalHistory      = useMemo(
    () => combineDayScores([habitsHistory, deenHistory, challengesHistory, healthHistory, tasksHistory]),
    [habitsHistory, deenHistory, challengesHistory, healthHistory, tasksHistory]
  )
  // Overwrite today's history pct with the live "overallScore" we just computed
  const liveTotalHistory = useMemo(
    () => totalHistory.map((d) => (d.date === today ? { ...d, pct: overallScore } : d)),
    [totalHistory, today, overallScore],
  )
  const yesterdayDelta = deltaVsPrev(liveTotalHistory, today)

  const avg30 = (() => {
    const valid = liveTotalHistory.filter((d) => d.max > 0)
    if (valid.length === 0) return 0
    return Math.round(valid.reduce((s, d) => s + d.pct, 0) / valid.length)
  })()

  // ---- Verdict ----
  const PLACEHOLDERS = new Set(['', 'friend', 'Friend', 'No name'])
  const rawName: string = (profile?.name as string | undefined) ?? ''
  const trimmed = rawName.trim()
  const emailPrefix = (profile?.email as string | undefined)?.split('@')[0] ?? ''
  const firstName = PLACEHOLDERS.has(trimmed)
    ? (emailPrefix || 'friend')
    : trimmed.split(' ')[0]
  const greeting = getGreeting(firstName, hour)
  const verdict = getVerdict(overallScore, hour)
  const insights = aiReports.length
  const reminders = todayTasks.filter((t) => t.status !== 'completed').length

  const verdictTone = {
    great: 'text-emerald-300',
    good: 'text-gold',
    okay: 'text-orange-300',
    low: 'text-red-300/90',
  }[verdict.tone]

  const level = levelFor(lifetimeDays)
  // Until the client clock is known, the date the server rendered for. Built
  // from the date string at noon, so server and browser format the same day.
  const dateLabel = clock?.date ?? formatLongDate(new Date(`${today}T12:00:00`))

  const quickActions: { href: string; label: string; icon: LucideIcon }[] = [
    { href: '/focus',    label: 'Focus',    icon: Timer },
    { href: '/checkin',  label: 'Check-in', icon: ClipboardCheck },
    { href: '/coach',    label: 'Coach',    icon: Sparkles },
    { href: '/search',   label: 'Search',   icon: Search },
    { href: '/insights', label: 'Insights', icon: TrendingUp },
    deenOn
      ? { href: '/tasbih',  label: 'Tasbih',  icon: CircleDot }
      : { href: '/reports', label: 'Reports', icon: FileText },
  ]

  const areaStats: { href: string; label: string; icon: LucideIcon; v: number; m: number }[] = [
    ...(deenEngaged       ? [{ href: '/deen',       label: 'Deen',       icon: MoonStar,   v: prayerDone,     m: prayerTotal }] : []),
    ...(tasksEngaged      ? [{ href: '/tasks',      label: 'Tasks',      icon: ListChecks, v: tasksDone,      m: tasksTotal }] : []),
    ...(habitsEngaged     ? [{ href: '/habits',     label: 'Habits',     icon: Repeat,     v: habitsDone,     m: habitsTotal }] : []),
    ...(challengesEngaged ? [{ href: '/challenges', label: 'Challenges', icon: Flame,      v: challengesDone, m: challengesTotal }] : []),
    ...(healthEngaged     ? [{ href: '/health',     label: 'Health',     icon: HeartPulse, v: healthDone,     m: healthTotal }] : []),
  ]

  return (
    <div className="page-shell page-stack">

      {/* ───────────── Header ───────────── */}
      <header className="anim-up flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="section-header">{dateLabel}</p>
          <h1 className="page-title mt-1 truncate">{greeting}</h1>
          {/* Level chip — where you are right now. Counts days recorded, so it
              only ever goes up. Hidden until the first day, rather than showing
              a "Level 0". Taps through to the full card on Profile. */}
          {level.current && (
            <Link href="/profile" prefetch
              className="pressable-dim -mb-2 inline-flex min-h-[44px] max-w-full items-center gap-2 text-xs text-muted-foreground">
              <span className="badge badge-gold flex-shrink-0 border border-gold/30">
                Level {level.current.number}
              </span>
              <span className="min-w-0 truncate">
                {level.current.name}
                {level.next && <span className="tabular-nums"> · {level.daysToNext}d to next</span>}
              </span>
            </Link>
          )}
        </div>
        <Link href="/profile" prefetch aria-label="Profile and settings"
          className="icon-btn icon-btn-solid rounded-full">
          <Settings size={18} aria-hidden />
        </Link>
      </header>

      <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-2 lg:items-start">
        {/* ═════════════ Column 1: today ═════════════ */}
        <div className="page-stack anim-up anim-d1 min-w-0">

          {/* ───────────── Today hero ─────────────
              One ring for the day (the same score History records), the
              verdict in words, and what is ticked off of what was planned. */}
          <section aria-label="Today" className="nafs-card-gold p-4 min-[380px]:p-5">
            <div className="flex items-center gap-4 min-[380px]:gap-5">
              <ProgressRing
                value={overallScore}
                size={112}
                strokeWidth={10}
                color={allDone ? '#34d399' : '#C9A227'}
                label={`Today's score: ${overallScore} out of 100`}
              >
                <span className={cn('font-display text-[34px] font-semibold tabular-nums leading-none tracking-tight', scoreColor(overallScore))}>
                  {overallScore}
                </span>
                <span className="mt-1 text-[10px] uppercase tracking-[0.18em] text-muted-foreground">today</span>
              </ProgressRing>

              <div className="min-w-0 flex-1">
                {noEngagement ? (
                  <>
                    <p className="section-title">Welcome to NAFS</p>
                    <p className="mt-1.5 text-[13px] leading-snug text-muted-foreground">
                      Add a task or a habit to start. Your score grows as you record your day.
                    </p>
                  </>
                ) : (
                  <>
                    {yesterdayDelta && <DeltaChip delta={yesterdayDelta.delta} />}
                    <p className={cn('mt-2 text-[15px] font-semibold leading-snug', allDone ? 'text-emerald-300' : verdictTone)}>
                      {allDone ? 'Everything planned is done.' : verdict.text}
                    </p>
                    {plannedTotal > 0 && (
                      <p className="mt-1.5 text-[13px] tabular-nums leading-snug text-muted-foreground">
                        <span className="font-semibold text-foreground">{plannedDone}</span> of {plannedTotal} planned
                        {plannedRemaining > 0 && <> · {plannedRemaining} left</>}
                      </p>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Per-area tallies — engaged features only; each goes to its page. */}
            {areaStats.length > 0 && (
              <nav aria-label="Today by area"
                className="-mx-1.5 -mb-2 mt-3 flex border-t border-white/[0.08] pt-1.5">
                {areaStats.map((a) => <AreaStat key={a.href} {...a} />)}
              </nav>
            )}
          </section>

          {/* ───────────── Next up ─────────────
              What is actually left today. A task or a one-tap habit is finished
              right here (tap the circle or swipe right) with Undo; anything that
              needs a number or a choice goes straight to the control that can
              record it. */}
          {nextUp.length > 0 ? (
            <section aria-labelledby="next-up-title">
              <div className="section-row">
                <h2 id="next-up-title" className="section-header">Next up</h2>
                <span className="text-xs tabular-nums text-muted-foreground">{plannedRemaining} left today</span>
              </div>
              <div className="nafs-card list-group">
                {nextUp.map((item) => (
                  <NextUpRow
                    key={`${item.kind}-${item.id}`}
                    item={item}
                    habit={item.kind === 'habit' ? habitById.get(item.id) : undefined}
                    checking={item.kind !== 'prayer' && checking.has(keyOf(item.kind, item.id))}
                    onComplete={complete}
                  />
                ))}
              </div>
            </section>
          ) : plannedTotal > 0 ? (
            // Everything scheduled is done. Say so and stop — offering more work
            // here would punish finishing. (Nothing left in Next up with
            // something planned means all of it is done.) A day with nothing
            // planned at all is not "complete": it gets the empty state below.
            <div className="anim-fade flex items-center gap-3 rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.07] p-4" role="status">
              <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border border-emerald-400/25 bg-emerald-400/10 text-emerald-300" aria-hidden>
                <Check size={18} strokeWidth={2.5} />
              </span>
              <div className="min-w-0">
                <p className="text-[15px] font-semibold text-emerald-300">Today&apos;s plan is complete</p>
                <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
                  Nothing left scheduled. Anything else today is a bonus.
                </p>
              </div>
            </div>
          ) : (
            <EmptyState
              icon={<CalendarCheck size={24} />}
              title="Nothing planned yet"
              description="Add the first thing you want done today. It shows up here, one tap from finished."
              action={
                <button type="button" className="btn btn-gold"
                  onClick={() => window.dispatchEvent(
                    // Always the Add tab, whichever tab was used last.
                    new CustomEvent(QUICK_ADD_EVENT, { detail: { mode: 'add' } }),
                  )}>
                  <Plus size={16} aria-hidden /> Add a task
                </button>
              }
            />
          )}

          {/* ───────────── Quick actions ───────────── */}
          <nav aria-label="Quick actions" className="nafs-card grid grid-cols-3 gap-1 p-2 sm:grid-cols-6 lg:grid-cols-3 xl:grid-cols-6">
            {quickActions.map((a) => (
              <Link key={a.href} href={a.href} prefetch className="nav-tile justify-center">
                <span className="icon-tile icon-tile-gold" aria-hidden>
                  <a.icon size={18} strokeWidth={2} />
                </span>
                <span className="max-w-full truncate">{a.label}</span>
              </Link>
            ))}
          </nav>

          {/* ───────────── Patterns worth a look ─────────────
              Things that keep not happening, with the counts. This names the
              pattern and points at the coach, who is prompted to ask what got in
              the way and turn the answer into tasks. It does not punish: the only
              consequence in this app is one the user sets on themselves (a sadqa
              pledge on a challenge). */}
          {misses.length > 0 && (
            <section aria-labelledby="patterns-title"
              className="rounded-2xl border border-orange-400/25 bg-orange-500/[0.06] p-4">
              <div className="mb-3 flex items-baseline justify-between gap-3">
                <h2 id="patterns-title" className="text-[15px] font-semibold text-orange-300">Patterns worth a look</h2>
                <span className="flex-shrink-0 text-xs text-muted-foreground">last 7 days</span>
              </div>
              <div className="space-y-3">
                {misses.slice(0, 3).map((m) => {
                  const subject = subjectFor(m)
                  return (
                    <div key={subject} className="text-sm">
                      <div className="flex items-start gap-2">
                        <span className="w-5 flex-shrink-0 text-center" aria-hidden>{m.emoji}</span>
                        <span className="min-w-0 flex-1 leading-snug text-foreground">{describeMiss(m)}</span>
                      </div>
                      {/* Why? — saved in their words; shown back next time it repeats. */}
                      <div className="pl-7">
                        <CoachNoteInput kind="miss_reason" subject={subject} tone="orange"
                          previous={lastReasons.get(subject) ?? null}
                          prompt="Why? Tell the coach" placeholder="What got in the way?" />
                      </div>
                    </div>
                  )
                })}
              </div>
              <p className="mt-3 text-xs leading-snug text-muted-foreground">
                Only what you recorded. Days with nothing logged aren&apos;t counted against you.
              </p>
              <div className="-mx-2 -mb-2 mt-1 flex flex-wrap items-center gap-x-1">
                <Link href="/coach" prefetch
                  className="btn btn-ghost px-2 text-[13px] text-orange-300">
                  Ask the coach why <ChevronRight size={14} aria-hidden />
                </Link>
                {/* Opens the AI planner in "get out of something" mode with these
                    misses as the starting text; the user edits, then confirms. */}
                <button type="button"
                  onClick={() => openQuickAdd({
                    mode: 'plan', planMode: 'overcome',
                    intent: `I keep missing: ${misses.slice(0, 3).map(describeMiss).join('; ')}`,
                  })}
                  className="btn btn-ghost px-2 text-[13px] text-gold">
                  Plan a way out <ChevronRight size={14} aria-hidden />
                </button>
              </div>
            </section>
          )}
        </div>

        {/* ═════════════ Column 2: navigate and review ═════════════ */}
        <div className="page-stack anim-up anim-d2 min-w-0">

          {/* ───────────── Areas ───────────── */}
          <section aria-labelledby="areas-title">
            <div className="section-row">
              <h2 id="areas-title" className="section-header">Your areas</h2>
              <span className="text-xs text-muted-foreground">{hour != null && hour >= 21 ? 'review today' : 'tap to log'}</span>
            </div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
              <FeatureCard href="/tasks" icon={ListChecks} title="Tasks"
                sub={`${tasksDone} of ${tasksTotal} done`}
                pct={tasksTotal ? (tasksDone / tasksTotal) * 100 : 0} notStarted={!tasksEngaged} />

              <FeatureCard href="/habits" icon={Repeat} title="Habits"
                sub={`${habitsDone} of ${habitsTotal} done`}
                pct={habitsTotal ? (habitsDone / habitsTotal) * 100 : 0} notStarted={!habitsEngaged} />

              <FeatureCard href="/challenges" icon={Flame} title="Challenges"
                sub={`${challengesDone} of ${challengesTotal} today`}
                pct={challengesTotal ? (challengesDone / challengesTotal) * 100 : 0} notStarted={!challengesEngaged} />

              {deenOn && (
                <FeatureCard href="/deen" icon={MoonStar} title="Deen"
                  sub={deenEngaged ? `${prayerDone} of ${prayerTotal} pts` : 'Track prayers'}
                  pct={deenEngaged && prayerTotal ? (prayerDone / prayerTotal) * 100 : 0} notStarted={!deenEngaged} />
              )}

              <FeatureCard href="/health" icon={HeartPulse} title="Health"
                sub={healthEngaged ? `${healthDone} of ${healthTotal} logged` : 'Set up profile'}
                pct={healthEngaged && healthTotal ? (healthDone / healthTotal) * 100 : 0} notStarted={!healthEngaged} />

              <FeatureCard href="/goals" icon={Trophy} title="Goals"
                sub={`${milestonesDone} of ${milestonesTotal} milestones`}
                pct={milestonesTotal ? (milestonesDone / milestonesTotal) * 100 : 0} notStarted={milestonesTotal === 0} />
            </div>
          </section>

          {/* ───────────── A line for the day ─────────────
              Quiet, one line, holds still for the day. Faith mode picks Quran and
              hadith from a curated list; otherwise stoic. */}
          {quote && (
            <figure className="nafs-card px-4 py-3.5">
              <blockquote className="selectable text-[15px] italic leading-relaxed text-foreground">“{quote.text}”</blockquote>
              <figcaption className="mt-1.5 text-[11px] uppercase tracking-wider text-muted-foreground">— {quote.source}</figcaption>
              {/* On a rough day, ask what is going on — once — and keep the answer
                  for the coach. Never asked on a day with nothing logged yet. */}
              {mood === 'struggling' && (
                <div className="mt-3 border-t border-white/10 pt-3">
                  {todayBadDayNote ? (
                    <p className="text-xs leading-snug text-muted-foreground">
                      You told the coach: <span className="italic text-foreground/90">“{todayBadDayNote.content}”</span>
                    </p>
                  ) : (
                    <CoachNoteInput kind="low_score" subject={null}
                      prompt="Rough day? Tell the coach what's going on"
                      placeholder="What's getting in the way today? What are you thinking?" />
                  )}
                </div>
              )}
            </figure>
          )}

          {/* ───────────── History teaser ───────────── */}
          <HistoryTeaserCard
            days={liveTotalHistory}
            title="Your last 30 days"
            href="/history?tab=overall"
            subtitle={`avg ${avg30}% · tap for breakdown`}
            emoji="📊"
            accent="gold"
          />

          {/* ───────────── AI coach ───────────── */}
          <Link href="/coach" prefetch
            className="nafs-card nafs-card-interactive flex min-h-[64px] items-center gap-3 p-4">
            <span className="icon-tile icon-tile-gold" aria-hidden>
              <Sparkles size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="list-row-title block font-semibold">Your coach</span>
              <span className="list-row-sub block tabular-nums">
                {insights} new insight{insights !== 1 ? 's' : ''} · {reminders} reminder{reminders !== 1 ? 's' : ''}
              </span>
            </span>
            <ChevronRight size={16} className="flex-shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        </div>
      </div>
    </div>
  )
}

// ============================================================
// Sub-components
// ============================================================

function DeltaChip({ delta }: { delta: number }) {
  const icon = delta > 0 ? <TrendingUp size={12} aria-hidden /> : delta < 0 ? <TrendingDown size={12} aria-hidden /> : <Minus size={12} aria-hidden />
  return (
    <div className={cn(
      'inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums',
      delta > 2  ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' :
      delta < -2 ? 'border-red-400/30 bg-red-500/10 text-red-300' :
                   'border-white/10 bg-white/5 text-muted-foreground'
    )}>
      {icon}
      {delta > 0 ? '+' : ''}{delta}%
      <span className="ml-0.5 truncate font-medium">vs yesterday</span>
    </div>
  )
}

function AreaStat({ href, icon: Icon, label, v, m }: { href: string; icon: LucideIcon; label: string; v: number; m: number }) {
  const pct = m > 0 ? v / m : 0
  return (
    <Link href={href} prefetch
      aria-label={`${label}: ${v} of ${m}`}
      className={cn(
        'pressable-dim flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-lg text-xs tabular-nums',
        pct >= 1 ? 'text-emerald-300' : pct >= 0.5 ? 'text-foreground' : 'text-muted-foreground',
      )}>
      <Icon size={14} strokeWidth={2.2} aria-hidden />
      <span className="font-semibold leading-none" aria-hidden>{v}/{m}</span>
    </Link>
  )
}

const NextUpRow = memo(function NextUpRow({ item, habit, checking, onComplete }: {
  item: NextUpItem
  habit?: Habit
  checking: boolean
  onComplete: (kind: DoneKind, id: string, label: string) => void
}) {
  // One tap can only honestly finish a task or a simple habit. A counter,
  // duration or reading habit needs a number, so its row opens the page.
  const kind: DoneKind | null =
    item.kind === 'task' ? 'task'
    : item.kind === 'habit' && habit?.type === 'simple' ? 'habit'
    : null

  let detail = item.detail
  if (item.kind === 'habit' && habit) {
    if (habit.type === 'counter') detail = `Target ${habit.target_value}${habit.unit ? ` ${habit.unit}` : ''}`
    else if (habit.type === 'duration') detail = `${habit.time_target_mins} min`
    else if (habit.type === 'simple' && habit.current_streak > 0) {
      detail = `${habit.current_streak}-day streak`
    }
  }

  const row = (
    <div className="flex items-stretch">
      {kind ? (
        <button type="button" disabled={checking}
          onClick={() => onComplete(kind, item.id, item.label)}
          aria-label={`Mark ${item.label} done`}
          className="group flex w-14 flex-shrink-0 items-center justify-center">
          <span aria-hidden className={cn(
            'flex h-6 w-6 items-center justify-center rounded-full border-2 transition-colors duration-150',
            checking
              ? 'border-emerald-400 bg-emerald-400 text-[#0b1a2b]'
              : 'border-white/30 group-active:border-emerald-400/70 group-active:bg-emerald-400/15',
          )}>
            {checking && <Check size={14} strokeWidth={3.2} className="anim-pop" />}
          </span>
        </button>
      ) : (
        <span className="flex w-14 flex-shrink-0 items-center justify-center" aria-hidden>
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] text-base text-gold">
            {item.kind === 'prayer' ? <MoonStar size={16} /> : item.emoji}
          </span>
        </span>
      )}
      <Link href={item.href} prefetch className="list-row min-w-0 flex-1 pl-0">
        <span className="min-w-0 flex-1">
          <span className={cn('list-row-title block transition-colors duration-150',
            checking && 'text-muted-foreground line-through')}>
            {kind === 'habit' && item.emoji && <span className="mr-1.5" aria-hidden>{item.emoji}</span>}
            {item.label}
          </span>
          {detail && <span className="list-row-sub block">{detail}</span>}
        </span>
        <ChevronRight size={16} className="flex-shrink-0 text-muted-foreground" aria-hidden />
      </Link>
    </div>
  )

  if (!kind) return row
  return (
    <SwipeRow hideFallback disabled={checking}
      start={{
        label: 'Done',
        icon: <Check size={16} strokeWidth={2.6} aria-hidden />,
        tone: 'green',
        onAction: () => onComplete(kind, item.id, item.label),
      }}>
      {row}
    </SwipeRow>
  )
})

const FeatureCard = memo(function FeatureCard({
  href, icon: Icon, title, sub, pct, notStarted,
}: {
  href: string
  icon: LucideIcon
  title: string
  sub: string
  pct: number
  notStarted?: boolean
}) {
  const done = !notStarted && pct >= 100
  const value = notStarted ? 0 : Math.min(100, Math.max(0, pct))
  return (
    <Link href={href} prefetch className="nafs-card nafs-card-interactive block min-w-0 p-4">
      <div className="flex items-start justify-between gap-2">
        <ProgressRing value={value} size={44} strokeWidth={4}
          color={done ? '#34d399' : '#C9A227'}
          label={notStarted ? `${title}: not started` : `${title}: ${Math.round(value)}%`}>
          <Icon size={18} strokeWidth={2} aria-hidden
            className={done ? 'text-emerald-300' : notStarted ? 'text-muted-foreground' : 'text-gold'} />
        </ProgressRing>
        {done ? (
          <span className="badge badge-green mt-1"><Check size={11} strokeWidth={3} aria-hidden />Done</span>
        ) : notStarted ? (
          <span className="badge badge-gold mt-1">Start<ChevronRight size={11} aria-hidden /></span>
        ) : (
          <ChevronRight size={16} className="mt-1.5 text-muted-foreground" aria-hidden />
        )}
      </div>
      <p className="mt-3 truncate text-[15px] font-semibold leading-tight text-foreground">{title}</p>
      <p className="mt-0.5 truncate text-xs tabular-nums text-muted-foreground">{sub}</p>
    </Link>
  )
})
