// Pure maths behind /insights. No React, no Supabase, no clock: everything is
// derived from the rows and the `today` string handed in, so the server and
// the browser always agree.
//
// Two rules shape every number here:
//  - Unrecorded is not missed. A day with no prayer row, no tasks, or no habit
//    scheduled has nothing to score and is left out of averages and streaks.
//  - Today is still in progress. It is drawn on the calendar and counted in
//    "this week", but it never breaks a streak and is left out of the 30-day
//    averages, weekday comparisons and takeaways.

import { shiftDate } from '@/lib/utils'
import { isScheduledOn, isComplete, type StreakHabit, type StreakLog } from '@/lib/streak'
import type { DayScore } from '@/lib/history'

export const WEEKS = 26
/** A day counts toward a streak when at least this much of it was done. */
export const STREAK_PCT = 50

export const PRAYER_NAMES = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'] as const
const PRAYER_KEYS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const

export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
export const WEEKDAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const
const WEEKDAY_PLURAL = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'] as const

export interface InsightHabit {
  id: string
  name: string
  emoji: string
}

export interface InsightTask {
  id: string
  title: string
  done: boolean
}

export interface InsightDay {
  date: string
  /** Ids of habits scheduled that day and completed. */
  habitsDone: string[]
  /** Ids of habits scheduled that day and not completed. */
  habitsMissed: string[]
  tasks: InsightTask[]
  /** Fajr..Isha as 0 missed, 1 prayed, 2 in congregation. null = nothing recorded. */
  prayers: number[] | null
  /** An evening review was written. */
  review: boolean
}

export type Metric = 'overall' | 'habits' | 'tasks' | 'deen' | `habit:${string}`

// ── Dates (pure calendar arithmetic, no timezone) ──────────────────────────

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number)
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7
}

export function mondayOf(dateStr: string): string {
  return shiftDate(dateStr, -weekdayIndex(dateStr))
}

/** First day shown on the calendar: the Monday `WEEKS - 1` weeks before this week. */
export function windowStart(today: string): string {
  return shiftDate(mondayOf(today), -7 * (WEEKS - 1))
}

function pctOf(earned: number, max: number): number {
  return max > 0 ? Math.round((earned / max) * 100) : 0
}

// ── Building the day list (runs on the server) ─────────────────────────────

type HabitRow = StreakHabit & { id: string; name?: string | null; emoji?: string | null; created_at?: string | null; sort_order?: number | null }
type HabitLogRow = StreakLog & { habit_id: string }
type TaskRow = { id: string; title?: string | null; status?: string | null; period_date: string; type?: string | null }
type PrayerRow = { date: string } & Partial<Record<(typeof PRAYER_KEYS)[number], number | boolean | null>>
type CheckinRow = { date: string; evening_text?: string | null }

export interface BuildInput {
  today: string
  habits: HabitRow[]
  habitLogs: HabitLogRow[]
  tasks: TaskRow[]
  prayerLogs: PrayerRow[]
  checkins: CheckinRow[]
  deenEnabled: boolean
}

export function buildInsightDays(input: BuildInput): { days: InsightDay[]; habits: InsightHabit[] } {
  const { today } = input
  const start = windowStart(today)

  // Paused habits are not being asked of the user right now, so they are left out.
  const habits = input.habits
    .filter((h) => !h.is_paused)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))

  const logsByHabit = new Map<string, Map<string, HabitLogRow>>()
  for (const l of input.habitLogs) {
    let m = logsByHabit.get(l.habit_id)
    if (!m) { m = new Map(); logsByHabit.set(l.habit_id, m) }
    m.set(l.date, l)
  }

  const tasksByDate = new Map<string, InsightTask[]>()
  for (const t of input.tasks) {
    if (t.type && t.type !== 'daily') continue
    const list = tasksByDate.get(t.period_date) ?? []
    list.push({ id: t.id, title: (t.title ?? '').trim() || 'Untitled task', done: t.status === 'completed' })
    tasksByDate.set(t.period_date, list)
  }

  const prayersByDate = new Map<string, number[]>()
  if (input.deenEnabled) {
    for (const p of input.prayerLogs) {
      prayersByDate.set(p.date, PRAYER_KEYS.map((k) => {
        const v = p[k]
        return v === true ? 1 : Math.max(0, Math.min(2, Number(v) || 0))
      }))
    }
  }

  const reviewDates = new Set<string>()
  for (const c of input.checkins) {
    if ((c.evening_text ?? '').trim().length > 0) reviewDates.add(c.date)
  }

  const days: InsightDay[] = []
  for (let date = start; date <= today; date = shiftDate(date, 1)) {
    const habitsDone: string[] = []
    const habitsMissed: string[] = []
    for (const h of habits) {
      const log = logsByHabit.get(h.id)?.get(date)
      const done = isComplete(h, log)
      // A habit cannot be missed on a day before it existed.
      const existed = !h.created_at || h.created_at.slice(0, 10) <= date
      if (done) habitsDone.push(h.id)
      else if (existed && isScheduledOn(h, date)) habitsMissed.push(h.id)
    }
    days.push({
      date,
      habitsDone,
      habitsMissed,
      tasks: tasksByDate.get(date) ?? [],
      prayers: prayersByDate.get(date) ?? null,
      review: reviewDates.has(date),
    })
  }

  return {
    days,
    habits: habits.map((h) => ({ id: h.id, name: (h.name ?? '').trim() || 'Habit', emoji: h.emoji ?? '' })),
  }
}

// ── Scoring ────────────────────────────────────────────────────────────────

function habitsScore(d: InsightDay): DayScore {
  const earned = d.habitsDone.length
  const max = earned + d.habitsMissed.length
  return { date: d.date, earned, max, pct: pctOf(earned, max) }
}
function tasksScore(d: InsightDay): DayScore {
  const earned = d.tasks.filter((t) => t.done).length
  const max = d.tasks.length
  return { date: d.date, earned, max, pct: pctOf(earned, max) }
}
function deenScore(d: InsightDay): DayScore {
  if (!d.prayers) return { date: d.date, earned: 0, max: 0, pct: 0 }
  const earned = d.prayers.filter((v) => v > 0).length
  return { date: d.date, earned, max: 5, pct: pctOf(earned, 5) }
}

/** One score per day for the chosen lens. `max === 0` means nothing to score. */
export function scoreDays(days: InsightDay[], metric: Metric, deenEnabled: boolean): DayScore[] {
  if (metric === 'habits') return days.map(habitsScore)
  if (metric === 'tasks') return days.map(tasksScore)
  if (metric === 'deen') return days.map(deenScore)
  if (metric.startsWith('habit:')) {
    const id = metric.slice(6)
    return days.map((d) => {
      const done = d.habitsDone.includes(id)
      const max = done || d.habitsMissed.includes(id) ? 1 : 0
      return { date: d.date, earned: done ? 1 : 0, max, pct: done ? 100 : 0 }
    })
  }
  // Overall: the average of whichever areas had something to score that day.
  return days.map((d) => {
    const parts = [habitsScore(d), tasksScore(d)]
    if (deenEnabled) parts.push(deenScore(d))
    const live = parts.filter((p) => p.max > 0)
    if (live.length === 0) return { date: d.date, earned: 0, max: 0, pct: 0 }
    return {
      date: d.date,
      earned: live.reduce((s, p) => s + p.earned, 0),
      max: live.reduce((s, p) => s + p.max, 0),
      pct: Math.round(live.reduce((s, p) => s + p.pct, 0) / live.length),
    }
  })
}

// ── Analysis of one score series ───────────────────────────────────────────

export interface WeekdayStat {
  /** Average percent, or null when that weekday has no scored days. */
  avg: number | null
  n: number
}

export interface Analysis {
  hasData: boolean
  week: {
    /** Mon..Sun. null = in the future or nothing to score. */
    thisWeek: (number | null)[]
    lastWeek: (number | null)[]
    /** This week so far, today's progress included. */
    thisPct: number | null
    /** Finished days only (Monday to yesterday), this week and the same days last week. */
    throughPct: number | null
    lastThroughPct: number | null
    lastFullPct: number | null
    /** throughPct - lastThroughPct: today is unfinished, so it is left out of the comparison. */
    delta: number | null
    todayIndex: number
  }
  /** The 30 days before today. */
  month: { avg: number | null; scoredDays: number; perfectDays: number; prevAvg: number | null }
  streak: { current: number; longest: number; longestEnd: string | null }
  /** Mon..Sun over the 12 weeks before today. */
  weekdays: WeekdayStat[]
  bestWeekday: number | null
  worstWeekday: number | null
}

function mean(values: number[]): number | null {
  return values.length > 0 ? Math.round(values.reduce((s, v) => s + v, 0) / values.length) : null
}

export function analyse(scores: DayScore[], today: string): Analysis {
  const byDate = new Map(scores.map((s) => [s.date, s]))
  const scored = (date: string): number | null => {
    const s = byDate.get(date)
    return s && s.max > 0 ? s.pct : null
  }

  // Week over week
  const todayIndex = weekdayIndex(today)
  const thisMonday = shiftDate(today, -todayIndex)
  const lastMonday = shiftDate(thisMonday, -7)
  const thisWeek = WEEKDAY_SHORT.map((_, i) => (i <= todayIndex ? scored(shiftDate(thisMonday, i)) : null))
  const lastWeek = WEEKDAY_SHORT.map((_, i) => scored(shiftDate(lastMonday, i)))
  const notNull = (v: number | null): v is number => v !== null
  const thisPct = mean(thisWeek.filter(notNull))
  const throughPct = mean(thisWeek.slice(0, todayIndex).filter(notNull))
  const lastThroughPct = mean(lastWeek.slice(0, todayIndex).filter(notNull))
  const lastFullPct = mean(lastWeek.filter(notNull))

  // 30 days before today, and the 30 before those
  const span = (from: number, to: number) => {
    const out: number[] = []
    for (let i = from; i <= to; i++) {
      const v = scored(shiftDate(today, -i))
      if (v !== null) out.push(v)
    }
    return out
  }
  const last30 = span(1, 30)
  const prev30 = span(31, 60)

  // Streaks. Days with nothing to score are skipped, not counted as a break.
  let current = 0
  for (let i = scores.length - 1; i >= 0; i--) {
    const s = scores[i]
    if (s.max === 0) continue
    if (s.pct >= STREAK_PCT) { current++; continue }
    if (s.date === today) continue // not over yet
    break
  }
  let longest = 0
  let longestEnd: string | null = null
  let run = 0
  for (const s of scores) {
    if (s.max === 0) continue
    if (s.pct >= STREAK_PCT) {
      run++
      if (run > longest) { longest = run; longestEnd = s.date }
    } else if (s.date !== today) {
      run = 0
    }
  }

  // Weekday pattern over the 12 weeks before today
  const buckets: number[][] = WEEKDAY_SHORT.map(() => [])
  for (let i = 1; i <= 84; i++) {
    const date = shiftDate(today, -i)
    const v = scored(date)
    if (v !== null) buckets[weekdayIndex(date)].push(v)
  }
  const weekdays: WeekdayStat[] = buckets.map((b) => ({ avg: mean(b), n: b.length }))
  const eligible = weekdays
    .map((w, i) => ({ ...w, i }))
    .filter((w): w is { avg: number; n: number; i: number } => w.avg !== null && w.n >= 3)
  let bestWeekday: number | null = null
  let worstWeekday: number | null = null
  if (eligible.length >= 3) {
    const best = eligible.reduce((a, b) => (b.avg > a.avg ? b : a))
    const worst = eligible.reduce((a, b) => (b.avg < a.avg ? b : a))
    if (best.avg - worst.avg >= 10) { bestWeekday = best.i; worstWeekday = worst.i }
  }

  return {
    hasData: scores.some((s) => s.max > 0),
    week: {
      thisWeek, lastWeek, thisPct, throughPct, lastThroughPct, lastFullPct, todayIndex,
      delta: throughPct !== null && lastThroughPct !== null ? throughPct - lastThroughPct : null,
    },
    month: {
      avg: mean(last30),
      scoredDays: last30.length,
      perfectDays: last30.filter((v) => v === 100).length,
      prevAvg: prev30.length >= 7 ? mean(prev30) : null,
    },
    streak: { current, longest, longestEnd },
    weekdays,
    bestWeekday,
    worstWeekday,
  }
}

// ── Per-habit consistency ──────────────────────────────────────────────────

export interface HabitStat extends InsightHabit {
  /** Scheduled days in the 30 days before today. */
  scheduled: number
  done: number
  rate: number | null
  currentStreak: number
  longestStreak: number
}

export function habitStats(days: InsightDay[], habits: InsightHabit[], today: string): HabitStat[] {
  const from = shiftDate(today, -30)
  return habits.map((h) => {
    let scheduled = 0
    let done = 0
    let run = 0
    let longest = 0
    for (const d of days) {
      const isDone = d.habitsDone.includes(h.id)
      const isMissed = !isDone && d.habitsMissed.includes(h.id)
      if (!isDone && !isMissed) continue // rest day
      if (d.date >= from && d.date < today) { scheduled++; if (isDone) done++ }
      if (isDone) { run++; longest = Math.max(longest, run) }
      else if (d.date !== today) run = 0
    }
    return {
      ...h, scheduled, done,
      rate: scheduled > 0 ? pctOf(done, scheduled) : null,
      currentStreak: run,
      longestStreak: longest,
    }
  })
}

/** Strongest and weakest habit, only when there is enough history to say so. */
export function habitExtremes(stats: HabitStat[]): { best: HabitStat | null; worst: HabitStat | null } {
  const ranked = stats
    .filter((s): s is HabitStat & { rate: number } => s.rate !== null && s.scheduled >= 5)
    .sort((a, b) => b.rate - a.rate || b.currentStreak - a.currentStreak)
  if (ranked.length === 0) return { best: null, worst: null }
  const top = ranked[0]
  const bottom = ranked[ranked.length - 1]
  return {
    best: top.rate >= 60 ? top : null,
    worst: bottom.id !== top.id && bottom.rate < 60 ? bottom : ranked.length === 1 && top.rate < 60 ? top : null,
  }
}

// ── Takeaways ──────────────────────────────────────────────────────────────

export type TakeawayTone = 'good' | 'watch' | 'neutral'
export interface Takeaway {
  id: string
  tone: TakeawayTone
  title: string
  body: string
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function buildTakeaways(input: {
  days: InsightDay[]
  overall: Analysis
  habits: HabitStat[]
  deenEnabled: boolean
  today: string
}): Takeaway[] {
  const { days, overall, habits, deenEnabled, today } = input
  const out: Takeaway[] = []
  const from = shiftDate(today, -30)
  const recent = days.filter((d) => d.date >= from && d.date < today)

  // 1. Finished days this week against the same days last week
  const { throughPct, lastThroughPct, delta, todayIndex } = overall.week
  if (throughPct !== null && lastThroughPct !== null && delta !== null) {
    const through = todayIndex === 1 ? 'On Monday' : `From Monday to ${WEEKDAY_LONG[todayIndex - 1]}`
    const body = `${through} you averaged ${throughPct}%. Over the same days last week it was ${lastThroughPct}%.`
    if (delta >= 5) out.push({ id: 'week', tone: 'good', title: `Up ${delta} points on last week`, body })
    else if (delta <= -5) out.push({ id: 'week', tone: 'watch', title: `Down ${Math.abs(delta)} points on last week`, body })
    else out.push({ id: 'week', tone: 'neutral', title: 'Level with last week', body })
  }

  // 2. Month trend
  const { avg, prevAvg } = overall.month
  if (avg !== null && prevAvg !== null && Math.abs(avg - prevAvg) >= 5) {
    const up = avg > prevAvg
    out.push({ id: 'month', tone: up ? 'good' : 'watch',
      title: up ? 'The last 30 days beat the 30 before' : 'The last 30 days slipped',
      body: `Your average day went from ${prevAvg}% to ${avg}%.` })
  }

  // 3. Weekday pattern
  if (overall.bestWeekday !== null && overall.worstWeekday !== null) {
    const b = overall.weekdays[overall.bestWeekday]
    const w = overall.weekdays[overall.worstWeekday]
    out.push({ id: 'weekday', tone: 'neutral',
      title: `${WEEKDAY_PLURAL[overall.worstWeekday]} are your weakest day`,
      body: `They average ${w.avg}% over the last 12 weeks. ${WEEKDAY_PLURAL[overall.bestWeekday]} are your strongest at ${b.avg}%.` })
  }

  // 4. Habits at each end
  const { best, worst } = habitExtremes(habits)
  if (worst) {
    out.push({ id: 'neglected', tone: 'watch', title: `${worst.name} is slipping`,
      body: `Done on ${worst.done} of the last ${plural(worst.scheduled, 'scheduled day')}.${
        worst.longestStreak >= 3 ? ` Your best run in six months was ${plural(worst.longestStreak, 'day')}.` : ''}` })
  }
  if (best) {
    out.push({ id: 'consistent', tone: 'good', title: `${best.name} is your most consistent habit`,
      body: `Done on ${best.done} of the last ${plural(best.scheduled, 'scheduled day')}${
        best.currentStreak >= 2 ? `, with ${plural(best.currentStreak, 'day')} in a row right now` : ''}.` })
  }

  // 5. Streak
  const { current, longest } = overall.streak
  if (longest >= 3) {
    if (current >= longest) {
      out.push({ id: 'streak', tone: 'good', title: `${plural(current, 'day')} in a row`,
        body: `This is your longest run of days at ${STREAK_PCT}% or better in the last six months.` })
    } else if (current === 0) {
      out.push({ id: 'streak', tone: 'neutral', title: 'No streak running',
        body: `Your longest run in the last six months was ${plural(longest, 'day')} at ${STREAK_PCT}% or better. One good day starts the next one.` })
    }
  }

  // 6. Tasks
  const taskTotal = recent.reduce((s, d) => s + d.tasks.length, 0)
  const taskDone = recent.reduce((s, d) => s + d.tasks.filter((t) => t.done).length, 0)
  if (taskTotal >= 5) {
    const rate = pctOf(taskDone, taskTotal)
    out.push({ id: 'tasks', tone: rate >= 75 ? 'good' : rate < 50 ? 'watch' : 'neutral',
      title: `${rate}% of daily tasks finished`,
      body: `${taskDone} of ${taskTotal} daily tasks from the last 30 days were completed${
        rate < 50 ? '. Planning fewer per day may help more than trying harder' : ''}.` })
  }

  // 7. Prayers — only what was recorded
  if (deenEnabled) {
    const logged = recent.filter((d) => d.prayers)
    if (logged.length >= 5) {
      const missed = PRAYER_NAMES.map((name, i) => ({
        name, count: logged.filter((d) => d.prayers![i] === 0).length,
      })).sort((a, b) => b.count - a.count)[0]
      const complete = logged.filter((d) => d.prayers!.every((v) => v > 0)).length
      if (missed.count >= 3) {
        out.push({ id: 'prayer', tone: 'watch', title: `${missed.name} is the prayer you miss most`,
          body: `Recorded as missed on ${missed.count} of ${plural(logged.length, 'logged day')} in the last 30. All five were prayed on ${complete}.` })
      } else {
        out.push({ id: 'prayer', tone: 'good', title: `All five prayers on ${plural(complete, 'day')}`,
          body: `Out of ${plural(logged.length, 'logged day')} in the last 30.` })
      }
    }
  }

  // 8. Evening reviews
  const reviews = recent.filter((d) => d.review).length
  const activeDays = recent.filter((d) => d.habitsDone.length > 0 || d.tasks.length > 0 || d.prayers || d.review).length
  if (activeDays >= 7) {
    out.push({ id: 'review', tone: reviews * 2 >= activeDays ? 'good' : 'neutral',
      title: reviews === 0 ? 'No evening reviews yet' : `${plural(reviews, 'evening review')} written`,
      body: reviews === 0
        ? `You used NAFS on ${activeDays} of the last 30 days without closing any of them with a review.`
        : `Out of ${plural(activeDays, 'day')} you used NAFS in the last 30.` })
  }

  return out
}
