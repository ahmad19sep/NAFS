'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  BarChart3, CalendarDays, Check, CheckCheck, ChevronRight, Circle, Info, ListChecks, Moon,
  NotebookPen, Repeat, Sparkles, TrendingDown, TrendingUp, TriangleAlert, Minus, X,
  type LucideIcon,
} from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import ProgressRing from '@/components/ui/ProgressRing'
import DayDetailPanel from '@/components/DayDetailPanel'
import { cn, shiftDate } from '@/lib/utils'
import { deltaVsPrev } from '@/lib/history'
import Heatmap, { HeatmapLegend } from './Heatmap'
import {
  analyse, buildTakeaways, habitExtremes, habitStats, scoreDays,
  PRAYER_NAMES, STREAK_PCT, WEEKDAY_LONG, WEEKDAY_SHORT, WEEKS,
  type Analysis, type HabitStat, type InsightDay, type InsightHabit, type Metric, type Takeaway,
} from './compute'

interface Props {
  today: string
  deenEnabled: boolean
  days: InsightDay[]
  habits: InsightHabit[]
  /** Some of the data could not be loaded. */
  partial: boolean
}

const STORE_KEY = 'nafs:insights'

const LENSES: { key: Exclude<Metric, `habit:${string}`>; label: string; Icon: LucideIcon; noun: string }[] = [
  { key: 'overall', label: 'Overall', Icon: Sparkles,   noun: 'Everything you track' },
  { key: 'habits',  label: 'Habits',  Icon: Repeat,     noun: 'Habits' },
  { key: 'tasks',   label: 'Tasks',   Icon: ListChecks, noun: 'Daily tasks' },
  { key: 'deen',    label: 'Prayers', Icon: Moon,       noun: 'The five prayers' },
]

export default function InsightsClient({ today, deenEnabled, days, habits, partial }: Props) {
  const [metric, setMetric] = useState<Metric>('overall')
  const [selected, setSelected] = useState(today)
  const calendarRef = useRef<HTMLElement>(null)

  const lenses = useMemo(() => LENSES.filter((l) => deenEnabled || l.key !== 'deen'), [deenEnabled])
  const focusHabit = metric.startsWith('habit:') ? habits.find((h) => h.id === metric.slice(6)) ?? null : null

  // Remember the last lens on this device. Read after mount so the server
  // and first client render match.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORE_KEY)
      if (!saved) return
      const ok = saved.startsWith('habit:')
        ? habits.some((h) => h.id === saved.slice(6))
        : lenses.some((l) => l.key === saved)
      if (ok) setMetric(saved as Metric)
    } catch { /* storage unavailable */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const chooseMetric = useCallback((m: Metric) => {
    setMetric(m)
    try { window.localStorage.setItem(STORE_KEY, m) } catch { /* storage unavailable */ }
  }, [])

  const focusOnHabit = useCallback((id: string) => {
    chooseMetric(`habit:${id}`)
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    calendarRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
  }, [chooseMetric])

  const overallScores = useMemo(() => scoreDays(days, 'overall', deenEnabled), [days, deenEnabled])
  const overall = useMemo(() => analyse(overallScores, today), [overallScores, today])
  const scores = useMemo(
    () => (metric === 'overall' ? overallScores : scoreDays(days, metric, deenEnabled)),
    [metric, overallScores, days, deenEnabled],
  )
  const stats = useMemo(() => (metric === 'overall' ? overall : analyse(scores, today)), [metric, overall, scores, today])

  const perHabit = useMemo(() => habitStats(days, habits, today), [days, habits, today])
  const extremes = useMemo(() => habitExtremes(perHabit), [perHabit])
  const rankedHabits = useMemo(
    () => [...perHabit].sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.currentStreak - a.currentStreak),
    [perHabit],
  )
  const takeaways = useMemo(
    () => buildTakeaways({ days, overall, habits: perHabit, deenEnabled, today }),
    [days, overall, perHabit, deenEnabled, today],
  )

  const selectedDay = useMemo(() => days.find((d) => d.date === selected) ?? null, [days, selected])
  const selectedScore = useMemo(() => scores.find((s) => s.date === selected) ?? null, [scores, selected])
  const prev = useMemo(() => deltaVsPrev(scores, selected), [scores, selected])
  const firstDate = days[0]?.date ?? today

  const step = useCallback((dir: -1 | 1) => {
    setSelected((cur) => {
      const next = shiftDate(cur, dir)
      return next < firstDate || next > today ? cur : next
    })
  }, [firstDate, today])

  const lensNoun = focusHabit ? focusHabit.name : LENSES.find((l) => l.key === metric)?.noun ?? 'Everything you track'
  const isBinary = !!focusHabit

  const header = (
    <PageHeader
      title="Insights"
      subtitle={`Last ${WEEKS} weeks`}
      backHref="/dashboard"
      actions={
        <Link href="/history" prefetch className="btn btn-secondary px-3 text-[13px]">
          <BarChart3 size={15} aria-hidden /> History
        </Link>
      }
    />
  )

  if (!overall.hasData && !partial) {
    return (
      <div className="page-shell page-stack">
        {header}
        <EmptyState
          icon={<CalendarDays size={24} />}
          title="Nothing to read yet"
          description="Insights are worked out from your habits, daily tasks, prayers and evening reviews. Log a few days and the calendar starts to fill in."
          action={<Link href="/habits" prefetch className="btn btn-gold">Go to habits</Link>}
        />
      </div>
    )
  }

  return (
    <div className="page-shell page-stack">
      {header}

      {partial && (
        <div className="notice notice-error" role="alert">
          <TriangleAlert size={16} className="mt-0.5 flex-shrink-0" aria-hidden />
          <span>Some of your data could not be loaded, so these numbers may be incomplete. Pull down to try again.</span>
        </div>
      )}

      {/* Lens */}
      <div className="scroll-x -mx-4 px-4 md:mx-0 md:flex-wrap md:px-0" role="group" aria-label="Show insights for">
        {lenses.map((l) => (
          <button key={l.key} type="button" aria-pressed={metric === l.key}
            onClick={() => chooseMetric(l.key)} className="chip min-h-[44px] px-4 text-sm">
            <l.Icon size={15} aria-hidden />{l.label}
          </button>
        ))}
        {focusHabit && (
          <button type="button" aria-pressed="true" onClick={() => chooseMetric('habits')}
            aria-label={`Showing ${focusHabit.name}. Tap to go back to all habits`}
            className="chip min-h-[44px] max-w-[70vw] px-4 text-sm">
            <span className="truncate">{focusHabit.name}</span>
            <X size={14} className="flex-shrink-0" aria-hidden />
          </button>
        )}
      </div>

      {/* This week + headline numbers */}
      <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-5">
        <WeekCard stats={stats} className="lg:col-span-3" />
        <div className="flex min-w-0 flex-col gap-3 lg:col-span-2">
          <div className="grid flex-1 grid-cols-2 gap-3">
            <Tile label="30-day avg" value={stats.month.avg !== null ? `${stats.month.avg}%` : '–'} />
            <Tile label="Perfect days" value={`${stats.month.perfectDays}`} hint="last 30" />
            <Tile label="Current streak" value={`${stats.streak.current}`} hint={stats.streak.current === 1 ? 'day' : 'days'} />
            <Tile label="Longest streak" value={`${stats.streak.longest}`} hint={stats.streak.longest === 1 ? 'day' : 'days'} />
          </div>
          <p className="px-1 text-xs leading-relaxed text-muted-foreground">
            {isBinary
              ? 'A streak counts scheduled days in a row that you did it. Rest days are skipped, and today only counts once it is done.'
              : `A streak counts days in a row at ${STREAK_PCT}% or better. Days with nothing planned are skipped, and an unfinished today never breaks it.`}
          </p>
        </div>
      </div>

      {/* Calendar */}
      <section ref={calendarRef} className="nafs-card min-w-0 scroll-mt-24 p-4 md:p-5" aria-labelledby="insights-calendar">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 id="insights-calendar" className="section-title min-w-0 truncate">{lensNoun}</h2>
          <p className="text-xs text-muted-foreground">{WEEKS} weeks, day by day</p>
        </div>

        <Heatmap
          scores={scores}
          today={today}
          selected={selected}
          onSelect={setSelected}
          label={`${lensNoun}, last ${WEEKS} weeks`}
        />

        <div className="mt-3">
          <HeatmapLegend binary={isBinary} />
        </div>

        {!stats.hasData && (
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            Nothing recorded for this in the last {WEEKS} weeks.
          </p>
        )}

        {selectedScore && selectedDay && (
          <DayDetailPanel
            embedded
            className="mt-4 border-t border-white/[0.08] pt-4"
            selected={selectedScore}
            prevPct={isBinary ? undefined : prev?.prevPct}
            today={today}
            onStep={step}
            canPrev={selected > firstDate}
            canNext={selected < today}
          >
            <DayBreakdown day={selectedDay} habits={habits} deenEnabled={deenEnabled}
              isToday={selected === today} focusId={focusHabit?.id} />
          </DayDetailPanel>
        )}
      </section>

      <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-2 lg:items-start">
        <div className="flex min-w-0 flex-col gap-4 md:gap-5">
          <WeekdayCard stats={stats} />
          <TakeawaysCard items={takeaways} />
        </div>

        <section className="min-w-0" aria-labelledby="insights-habits">
          <div className="section-row">
            <h2 id="insights-habits" className="section-header">Habit consistency</h2>
            <span className="text-xs text-muted-foreground">Last 30 days</span>
          </div>
          {rankedHabits.length === 0 ? (
            <EmptyState
              icon={<Repeat size={24} />}
              title="No active habits"
              description="Add a habit and its consistency and streak appear here."
              action={<Link href="/habits" prefetch className="btn btn-secondary">Go to habits</Link>}
            />
          ) : (
            <>
              <div className="nafs-card list-group">
                {rankedHabits.map((h) => (
                  <HabitRow key={h.id} habit={h}
                    tag={extremes.best?.id === h.id ? 'best' : extremes.worst?.id === h.id ? 'worst' : null}
                    active={focusHabit?.id === h.id}
                    onSelect={focusOnHabit} />
                ))}
              </div>
              <p className="mt-2 px-1 text-xs leading-relaxed text-muted-foreground">
                Tap a habit to see its own calendar and streaks. Paused and archived habits are left out.
              </p>
            </>
          )}
        </section>
      </div>

      <Link href="/history" prefetch className="nafs-card nafs-card-interactive list-row rounded-2xl">
        <span className="icon-tile"><BarChart3 size={18} aria-hidden /></span>
        <span className="min-w-0 flex-1">
          <span className="list-row-title block">History</span>
          <span className="list-row-sub block">30-day charts for every area, including challenges and health</span>
        </span>
        <ChevronRight size={16} className="flex-shrink-0 text-muted-foreground" aria-hidden />
      </Link>
    </div>
  )
}

// ── Pieces ─────────────────────────────────────────────────────────────────

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="stat-tile justify-center">
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className="stat-value">{value}</span>
        {hint && <span className="truncate text-xs text-muted-foreground">{hint}</span>}
      </span>
      <span className="stat-label">{label}</span>
    </div>
  )
}

function DeltaBadge({ delta }: { delta: number }) {
  const Icon = delta > 0 ? TrendingUp : delta < 0 ? TrendingDown : Minus
  return (
    <span className={cn('badge px-2.5 py-1 tabular-nums', delta > 0 ? 'badge-green' : delta < 0 ? 'badge-red' : '')}>
      <Icon size={12} aria-hidden />
      {delta > 0 ? '+' : ''}{delta} pts
    </span>
  )
}

function WeekCard({ stats, className }: { stats: Analysis; className?: string }) {
  const { thisWeek, lastWeek, thisPct, throughPct, lastThroughPct, lastFullPct, delta, todayIndex } = stats.week
  // Today is unfinished, so the comparison only covers days that are over.
  const summary =
    throughPct !== null && lastThroughPct !== null
      ? `${todayIndex === 1 ? 'Monday' : `Monday to ${WEEKDAY_LONG[todayIndex - 1]}`}: ${throughPct}% against ${lastThroughPct}% over the same days last week.`
    : lastFullPct !== null ? `Last week finished at ${lastFullPct}%.`
    : thisPct === null ? 'Nothing scored yet this week.'
    : 'No data from last week to compare with.'

  return (
    <section className={cn('nafs-card flex min-w-0 flex-col gap-5 p-4 md:p-5', className)} aria-labelledby="insights-week">
      <div className="flex items-center gap-4">
        <ProgressRing value={thisPct ?? 0} size={84} strokeWidth={8}
          label={thisPct !== null ? `This week ${thisPct} percent` : 'This week, nothing scored yet'}>
          <span className="stat-value text-[22px]">{thisPct !== null ? `${thisPct}%` : '–'}</span>
        </ProgressRing>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="insights-week" className="section-title">This week so far</h2>
            {delta !== null && <DeltaBadge delta={delta} />}
          </div>
          <p className="mt-1 text-sm leading-snug text-muted-foreground">{summary}</p>
        </div>
      </div>

      <div>
        <div className="flex h-20 items-stretch gap-1.5" role="img"
          aria-label={`Day by day. This week: ${describeWeek(thisWeek)}. Last week: ${describeWeek(lastWeek)}.`}>
          {WEEKDAY_SHORT.map((d, i) => (
            <div key={d} className="flex min-w-0 flex-1 items-end justify-center gap-[3px]">
              <Bar pct={lastWeek[i]} className="bg-white/25" />
              <Bar pct={thisWeek[i]} className="bg-gold" pending={i > todayIndex} />
            </div>
          ))}
        </div>
        <div className="mt-1.5 flex gap-1.5" aria-hidden>
          {WEEKDAY_SHORT.map((d, i) => (
            <span key={d} className={cn('min-w-0 flex-1 text-center text-[11px] leading-none',
              i === todayIndex ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
              {d.slice(0, 1)}
            </span>
          ))}
        </div>
        <div className="mt-3 flex items-center gap-4 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-2 w-2 rounded-sm bg-gold" />This week</span>
          <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-2 w-2 rounded-sm bg-white/25" />Last week</span>
        </div>
      </div>
    </section>
  )
}

function describeWeek(week: (number | null)[]): string {
  const parts = week.map((v, i) => (v === null ? null : `${WEEKDAY_SHORT[i]} ${v}%`)).filter(Boolean)
  return parts.length > 0 ? parts.join(', ') : 'no data'
}

function Bar({ pct, className, pending }: { pct: number | null; className: string; pending?: boolean }) {
  if (pct === null) {
    // A stub keeps the slot readable; fainter for days still to come.
    return <span className={cn('h-[3px] w-full max-w-[10px] rounded-full', pending ? 'bg-white/[0.06]' : 'bg-white/10')} />
  }
  return (
    <span className={cn('w-full max-w-[10px] rounded-t-[4px] rounded-b-[1px]', className)}
      style={{ height: `max(3px, ${pct}%)`, transition: 'height 0.25s var(--ease-out)' }} />
  )
}

function WeekdayCard({ stats }: { stats: Analysis }) {
  const { weekdays, bestWeekday, worstWeekday } = stats
  const any = weekdays.some((w) => w.avg !== null)
  return (
    <section className="nafs-card min-w-0 p-4 md:p-5" aria-labelledby="insights-weekday">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="insights-weekday" className="section-title">By weekday</h2>
        <p className="text-xs text-muted-foreground">Average, last 12 weeks</p>
      </div>

      {!any ? (
        <p className="text-sm leading-relaxed text-muted-foreground">Not enough history yet to compare weekdays.</p>
      ) : (
        <>
          <ul className="flex gap-1.5">
            {weekdays.map((w, i) => {
              const isBest = i === bestWeekday
              const isWorst = i === worstWeekday
              return (
                <li key={i} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
                  <span className={cn('text-[11px] leading-none tabular-nums',
                    isBest || isWorst ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
                    {w.avg !== null ? w.avg : '–'}
                  </span>
                  <span className="flex h-24 w-full items-end justify-center rounded-lg bg-white/[0.04]">
                    {w.avg !== null && (
                      <span
                        className={cn('w-full rounded-lg', isBest ? 'bg-gold' : isWorst ? 'bg-white/25' : 'bg-gold/45')}
                        style={{ height: `max(4px, ${w.avg}%)`, transition: 'height 0.25s var(--ease-out)' }}
                      />
                    )}
                  </span>
                  <span className={cn('text-[11px] leading-none',
                    isBest || isWorst ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
                    <span aria-hidden>{WEEKDAY_SHORT[i]}</span>
                    <span className="sr-only">
                      {WEEKDAY_LONG[i]}{w.avg !== null ? ` ${w.avg} percent` : ' no data'}
                      {isBest ? ', strongest' : isWorst ? ', weakest' : ''}
                    </span>
                  </span>
                </li>
              )
            })}
          </ul>
          <p className="mt-4 text-sm leading-snug text-muted-foreground">
            {bestWeekday !== null && worstWeekday !== null ? (
              <>
                Strongest on <span className="font-medium text-foreground">{WEEKDAY_LONG[bestWeekday]}</span>,
                weakest on <span className="font-medium text-foreground">{WEEKDAY_LONG[worstWeekday]}</span>.
              </>
            ) : 'No weekday stands out yet: they are within 10 points of each other, or there is too little history.'}
          </p>
        </>
      )}
    </section>
  )
}

const TONE: Record<Takeaway['tone'], { Icon: LucideIcon; tile: string; label: string }> = {
  good:    { Icon: TrendingUp,    tile: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300', label: 'Going well' },
  watch:   { Icon: TriangleAlert, tile: 'border-orange-400/25 bg-orange-400/10 text-orange-300',    label: 'Worth a look' },
  neutral: { Icon: Info,          tile: '',                                                          label: 'Note' },
}

function TakeawaysCard({ items }: { items: Takeaway[] }) {
  return (
    <section className="min-w-0" aria-labelledby="insights-takeaways">
      <div className="section-row">
        <h2 id="insights-takeaways" className="section-header">Takeaways</h2>
        <span className="text-xs text-muted-foreground">From your own records</span>
      </div>
      {items.length === 0 ? (
        <div className="nafs-card p-4 text-sm leading-relaxed text-muted-foreground">
          There is not enough history yet to say anything honest. A week or two of logging is usually enough.
        </div>
      ) : (
        <ul className="nafs-card list-group">
          {items.map((t) => {
            const tone = TONE[t.tone]
            return (
              <li key={t.id} className="flex items-start gap-3 px-4 py-3.5">
                <span className={cn('icon-tile h-9 w-9 rounded-lg', tone.tile)}>
                  <tone.Icon size={16} aria-hidden />
                  <span className="sr-only">{tone.label}:</span>
                </span>
                <div className="selectable min-w-0 flex-1">
                  <p className="text-[15px] font-medium leading-snug text-foreground">{t.title}</p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">{t.body}</p>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function HabitRow({ habit, tag, active, onSelect }: {
  habit: HabitStat
  tag: 'best' | 'worst' | null
  active: boolean
  onSelect: (id: string) => void
}) {
  const sub = habit.rate === null
    ? 'No scheduled days yet'
    : `${habit.done} of ${habit.scheduled} days${habit.currentStreak > 0 ? ` · ${habit.currentStreak}-day streak` : ''}`
  return (
    <button type="button" onClick={() => onSelect(habit.id)} aria-pressed={active}
      className={cn('list-row', active && 'bg-gold/[0.07]')}>
      <span className={cn('icon-tile text-lg', active && 'icon-tile-gold')} aria-hidden>
        {habit.emoji || <Repeat size={18} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="list-row-title block">{habit.name}</span>
        <span className="list-row-sub block tabular-nums">{sub}</span>
        {tag && (
          <span className={cn('badge mt-1.5', tag === 'best' ? 'badge-green' : 'badge-gold')}>
            {tag === 'best' ? 'Most consistent' : 'Most neglected'}
          </span>
        )}
      </span>
      <span className="flex w-14 flex-shrink-0 flex-col items-end gap-1.5">
        <span className="text-sm font-semibold tabular-nums text-foreground">
          {habit.rate !== null ? `${habit.rate}%` : '–'}
        </span>
        <span className="progress-track" aria-hidden>
          <span className="progress-fill block" style={{ width: `${habit.rate ?? 0}%` }} />
        </span>
      </span>
    </button>
  )
}

function DayBreakdown({ day, habits, deenEnabled, isToday, focusId }: {
  day: InsightDay
  habits: InsightHabit[]
  deenEnabled: boolean
  isToday: boolean
  focusId?: string
}) {
  const byId = useMemo(() => new Map(habits.map((h) => [h.id, h])), [habits])
  const habitRows = [
    ...day.habitsDone.map((id) => ({ id, done: true })),
    ...day.habitsMissed.map((id) => ({ id, done: false })),
  ].filter((r) => byId.has(r.id))
  const tasksDone = day.tasks.filter((t) => t.done).length
  const empty = habitRows.length === 0 && day.tasks.length === 0 && !day.prayers && !day.review
  const openWord = isToday ? 'Still open' : 'Not done'

  if (empty) {
    return (
      <p className="text-sm leading-relaxed text-muted-foreground">
        {isToday ? 'Nothing planned or recorded yet today.' : 'Nothing was planned or recorded on this day.'}
      </p>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-x-8 gap-y-5 md:grid-cols-2">
      {habitRows.length > 0 && (
        <DetailGroup Icon={Repeat} title="Habits" count={`${day.habitsDone.length} of ${habitRows.length}`}>
          {habitRows.map((r) => (
            <DetailItem key={r.id} done={r.done} openWord={openWord} strong={r.id === focusId}>
              {byId.get(r.id)!.name}
            </DetailItem>
          ))}
        </DetailGroup>
      )}

      {day.tasks.length > 0 && (
        <DetailGroup Icon={ListChecks} title="Daily tasks" count={`${tasksDone} of ${day.tasks.length}`}>
          {day.tasks.map((t) => (
            <DetailItem key={t.id} done={t.done} openWord={openWord}>{t.title}</DetailItem>
          ))}
        </DetailGroup>
      )}

      {deenEnabled && (
        <DetailGroup Icon={Moon} title="Prayers"
          count={day.prayers ? `${day.prayers.filter((v) => v > 0).length} of 5` : 'Not recorded'}>
          {day.prayers && (
            <li>
              <ul className="grid grid-cols-5 gap-1.5">
                {PRAYER_NAMES.map((name, i) => {
                  const v = day.prayers![i]
                  return (
                    <li key={name} className="flex min-w-0 flex-col items-center gap-1.5 rounded-xl border border-white/[0.06] bg-white/[0.04] px-0.5 py-2">
                      {v === 2 ? <CheckCheck size={16} className="text-emerald-300" aria-hidden />
                        : v === 1 ? <Check size={16} className="text-emerald-300" aria-hidden />
                        : <Minus size={16} className="text-muted-foreground/60" aria-hidden />}
                      <span className={cn('max-w-full truncate text-[11px] leading-none', v > 0 ? 'text-foreground' : 'text-muted-foreground')}>
                        {name}
                      </span>
                      <span className="sr-only">{v === 2 ? 'in congregation' : v === 1 ? 'prayed' : isToday ? 'not yet' : 'missed'}</span>
                    </li>
                  )
                })}
              </ul>
              {day.prayers.some((v) => v === 2) && (
                <p className="mt-2 text-[11px] text-muted-foreground">A double tick means in congregation.</p>
              )}
            </li>
          )}
        </DetailGroup>
      )}

      <DetailGroup Icon={NotebookPen} title="Evening review" count={day.review ? 'Written' : isToday ? 'Not yet' : 'Not written'} />
    </div>
  )
}

function DetailGroup({ Icon, title, count, children }: {
  Icon: LucideIcon; title: string; count: string; children?: React.ReactNode
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        <Icon size={14} className="flex-shrink-0 text-muted-foreground" aria-hidden />
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground" style={{ letterSpacing: 0 }}>{title}</h3>
        <span className="flex-shrink-0 text-xs tabular-nums text-muted-foreground">{count}</span>
      </div>
      {children && <ul className="mt-2.5 space-y-2">{children}</ul>}
    </div>
  )
}

function DetailItem({ done, openWord, strong, children }: {
  done: boolean; openWord: string; strong?: boolean; children: React.ReactNode
}) {
  return (
    <li className="flex items-start gap-2.5 text-sm leading-snug">
      {done
        ? <Check size={15} className="mt-0.5 flex-shrink-0 text-emerald-300" aria-hidden />
        : <Circle size={15} className="mt-0.5 flex-shrink-0 text-muted-foreground/50" aria-hidden />}
      <span className={cn('min-w-0 flex-1 break-words', done ? 'text-foreground' : 'text-muted-foreground', strong && 'font-semibold')}>
        {children}
      </span>
      <span className="sr-only">{done ? 'Done' : openWord}</span>
    </li>
  )
}
