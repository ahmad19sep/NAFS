'use client'

import { useMemo, useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import {
  Printer, Sparkles, Repeat, Moon, Target, HeartPulse, ListChecks, ChevronRight, Check, Circle, TrendingUp,
  type LucideIcon,
} from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import Segmented from '@/components/ui/Segmented'
import { cn } from '@/lib/utils'
import HistoryGraph from '@/components/HistoryGraph'
import DayDetailPanel from '@/components/DayDetailPanel'
import {
  computeHabitsHistory, computeDeenHistory, computeChallengesHistory,
  computeHealthHistory,
  computeDailyTasksHistory, computeWeeklyTasksHistory, computeMonthlyTasksHistory,
  combineDayScores, deltaVsPrev, formatPrettyDate,
  type DayScore,
} from '@/lib/history'
import type { Habit, HabitLog } from '@/types'
import type { Task, TaskType } from '@/lib/tasks'

interface Props {
  today: string
  deenEnabled: boolean
  habits: any[]
  habitLogs30: any[]
  prayerLogs30: any[]
  challenges: any[]
  challengeCheckins30: any[]
  tasks: Task[]
  healthLogs30: any[]
}

type FeatureKey = 'overall' | 'habits' | 'deen' | 'challenges' | 'health' | 'tasks'

const FEATURES: { key: FeatureKey; label: string; Icon: LucideIcon; accent: 'gold' | 'teal' | 'emerald' | 'pink' | 'red' | undefined }[] = [
  { key: 'overall',    label: 'Overall',    Icon: Sparkles,   accent: undefined },
  { key: 'habits',     label: 'Habits',     Icon: Repeat,     accent: 'teal' },
  { key: 'deen',       label: 'Deen',       Icon: Moon,       accent: 'gold' },
  { key: 'challenges', label: 'Challenges', Icon: Target,     accent: 'pink' },
  { key: 'health',     label: 'Health',     Icon: HeartPulse, accent: 'red' },
  { key: 'tasks',      label: 'Tasks',      Icon: ListChecks, accent: 'emerald' },
]

const VALID_TABS: FeatureKey[] = ['overall', 'habits', 'deen', 'challenges', 'health', 'tasks']
const VALID_PERIODS: TaskType[] = ['daily', 'weekly', 'monthly']
const PERIOD_OPTIONS: { value: TaskType; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
]
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** Heading for one bar: a day, the week starting on it, or its month. */
function entryLabel(date: string, unit: 'day' | 'week' | 'month'): string {
  if (unit === 'week') return `Week of ${formatPrettyDate(date)}`
  if (unit === 'month') return `${MONTH_NAMES[Number(date.slice(5, 7)) - 1] ?? ''} ${date.slice(0, 4)}`
  return formatPrettyDate(date)
}

export default function HistoryPageClient({
  today, deenEnabled, habits, habitLogs30, prayerLogs30,
  challenges, challengeCheckins30, tasks, healthLogs30,
}: Props) {
  const features = FEATURES.filter((f) => deenEnabled || f.key !== 'deen')
  const searchParams = useSearchParams()
  const initialTab = (searchParams.get('tab') as FeatureKey) ?? 'overall'
  const initialPeriod = (searchParams.get('period') as TaskType) ?? 'daily'

  const [tab, setTab] = useState<FeatureKey>(
    VALID_TABS.includes(initialTab) && (deenEnabled || initialTab !== 'deen') ? initialTab : 'overall'
  )
  const [taskPeriod, setTaskPeriod] = useState<TaskType>(
    VALID_PERIODS.includes(initialPeriod) ? initialPeriod : 'daily'
  )
  const [selectedDate, setSelectedDate] = useState<string | null>(null)

  // Tabs in URL → re-sync if user navigates back/forward
  useEffect(() => {
    const t = (searchParams.get('tab') as FeatureKey) ?? 'overall'
    if (VALID_TABS.includes(t) && (deenEnabled || t !== 'deen')) setTab(t)
    const p = (searchParams.get('period') as TaskType) ?? 'daily'
    if (VALID_PERIODS.includes(p)) setTaskPeriod(p)
    setSelectedDate(null)
  }, [searchParams, deenEnabled])

  // Per-feature 30-day arrays
  const habitsHistory     = useMemo(() => computeHabitsHistory(habits as Habit[], habitLogs30 as HabitLog[], today), [habits, habitLogs30, today])
  const deenHistory       = useMemo(() => deenEnabled ? computeDeenHistory(prayerLogs30, today) : [], [deenEnabled, prayerLogs30, today])
  const challengesHistory = useMemo(() => computeChallengesHistory(challenges, challengeCheckins30, today), [challenges, challengeCheckins30, today])
  const healthHistory     = useMemo(() => computeHealthHistory(healthLogs30, today), [healthLogs30, today])

  const dailyTasks   = useMemo(() => tasks.filter((t) => t.type === 'daily'),   [tasks])
  const weeklyTasks  = useMemo(() => tasks.filter((t) => t.type === 'weekly'),  [tasks])
  const monthlyTasks = useMemo(() => tasks.filter((t) => t.type === 'monthly'), [tasks])

  const dailyTasksHist   = useMemo(() => computeDailyTasksHistory(dailyTasks, today),       [dailyTasks, today])
  const weeklyTasksHist  = useMemo(() => computeWeeklyTasksHistory(weeklyTasks, today, 12), [weeklyTasks, today])
  const monthlyTasksHist = useMemo(() => computeMonthlyTasksHistory(monthlyTasks, today, 6), [monthlyTasks, today])

  const overallHistory = useMemo(
    () => combineDayScores([habitsHistory, deenHistory, challengesHistory, healthHistory, dailyTasksHist]),
    [habitsHistory, deenHistory, challengesHistory, healthHistory, dailyTasksHist]
  )

  // What chart to show?
  const days: DayScore[] = (() => {
    if (tab === 'tasks') {
      if (taskPeriod === 'weekly')  return weeklyTasksHist
      if (taskPeriod === 'monthly') return monthlyTasksHist
      return dailyTasksHist
    }
    return ({
      overall: overallHistory, habits: habitsHistory, deen: deenHistory,
      challenges: challengesHistory, health: healthHistory,
    } as Record<FeatureKey, DayScore[]>)[tab]
  })()

  const selected = selectedDate ? days.find((d) => d.date === selectedDate) : null
  const delta = selectedDate ? deltaVsPrev(days, selectedDate) : null

  function selectTab(t: FeatureKey) { setTab(t); setSelectedDate(null) }
  function selectPeriod(p: TaskType) { setTaskPeriod(p); setSelectedDate(null) }
  const closeDetail = useCallback(() => setSelectedDate(null), [])

  const unit: 'day' | 'week' | 'month' =
    tab === 'tasks' && taskPeriod === 'weekly' ? 'week'
    : tab === 'tasks' && taskPeriod === 'monthly' ? 'month'
    : 'day'
  const selectedIndex = selectedDate ? days.findIndex((d) => d.date === selectedDate) : -1
  const stepDetail = (dir: -1 | 1) => {
    const next = days[selectedIndex + dir]
    if (selectedIndex !== -1 && next) setSelectedDate(next.date)
  }
  const describeBar = useCallback((d: DayScore) => entryLabel(d.date, unit), [unit])

  // Stats
  const { valid, avg, best, perfectDays, goodStreak } = useMemo(() => {
    const valid = days.filter((d) => d.max > 0)
    let cur = 0
    for (let i = days.length - 1; i >= 0; i--) {
      const d = days[i]; if (d.max === 0) continue
      if (d.pct >= 50) cur++; else break
    }
    return {
      valid,
      avg: valid.length > 0 ? Math.round(valid.reduce((s, d) => s + d.pct, 0) / valid.length) : 0,
      best: valid.length > 0 ? Math.max(...valid.map((d) => d.pct)) : 0,
      perfectDays: valid.filter((d) => d.pct === 100).length,
      goodStreak: cur,
    }
  }, [days])

  // Per-feature 30-day summaries for the overall tab
  const featureSummaries = useMemo(() => {
    const map: Record<string, DayScore[]> = {
      habits: habitsHistory, deen: deenHistory, challenges: challengesHistory,
      health: healthHistory, tasks: dailyTasksHist,
    }
    return FEATURES.filter((f) => f.key !== 'overall' && (deenEnabled || f.key !== 'deen')).map((f) => {
      const d = map[f.key]
      const v = d.filter((x) => x.max > 0)
      return {
        ...f, days: d, tracked: v.length,
        avg: v.length > 0 ? Math.round(v.reduce((s, x) => s + x.pct, 0) / v.length) : 0,
      }
    })
  }, [habitsHistory, deenHistory, challengesHistory, healthHistory, dailyTasksHist, deenEnabled])

  const headTitle = (() => {
    const f = FEATURES.find((x) => x.key === tab)!.label
    if (tab === 'tasks') {
      const span = taskPeriod === 'daily' ? 'last 30 days'
                 : taskPeriod === 'weekly' ? 'last 12 weeks' : 'last 6 months'
      return `${f} · ${taskPeriod} · ${span}`
    }
    return `${f} · last 30 days`
  })()

  const todayAnchor = tab === 'tasks'
    ? (taskPeriod === 'daily' ? today : days[days.length - 1]?.date ?? today)
    : today

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="History"
        subtitle="Last 30 days"
        backHref="/dashboard"
        actions={
          <>
            <Link href="/insights" prefetch aria-label="Insights" className="icon-btn">
              <TrendingUp size={20} aria-hidden />
            </Link>
            <Link href="/reports" className="btn btn-secondary px-3 text-[13px]">
              <Printer size={15} aria-hidden /> Report
            </Link>
          </>
        }
      />

      {/* Feature tabs */}
      <div className="scroll-x -mx-4 flex gap-2 px-4 md:mx-0 md:flex-wrap md:px-0" role="tablist" aria-label="Feature">
        {features.map((f) => (
          <button key={f.key} type="button" role="tab" aria-selected={tab === f.key}
            onClick={() => selectTab(f.key)}
            className="chip min-h-[44px] px-4 text-sm">
            <f.Icon size={15} aria-hidden />{f.label}
          </button>
        ))}
      </div>

      {/* Task period sub-toggle */}
      {tab === 'tasks' && (
        <Segmented label="Task period" value={taskPeriod} onChange={selectPeriod} options={PERIOD_OPTIONS}
          className="md:max-w-sm" />
      )}

      {/* Stat tiles */}
      <div className="grid grid-cols-2 gap-3 min-[420px]:grid-cols-4">
        <StatTile label="Average" value={valid.length > 0 ? `${avg}%` : '–'} />
        <StatTile label="Best" value={valid.length > 0 ? `${best}%` : '–'} />
        <StatTile label={`Perfect ${unit}s`} value={`${perfectDays}`} />
        <StatTile label="Streak" value={`${goodStreak}`} hint={`${unit}${goodStreak === 1 ? '' : 's'} at 50%+`} />
      </div>

      <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-5">
        <div className={cn('flex min-w-0 flex-col gap-4 md:gap-5', tab === 'overall' ? 'lg:col-span-3' : 'lg:col-span-5')}>
          {/* Graph */}
          <HistoryGraph
            days={days}
            selectedDate={selectedDate}
            onSelect={setSelectedDate}
            today={todayAnchor}
            title={headTitle}
            accent={tab === 'tasks' ? 'emerald' : FEATURES.find((f) => f.key === tab)!.accent}
            startLabel={days[0] ? entryLabel(days[0].date, unit) : undefined}
            endLabel={unit === 'week' ? 'This week' : unit === 'month' ? 'This month' : 'Today'}
            describe={describeBar}
          />

          {valid.length === 0 && (
            <div className="notice">
              <Circle size={16} className="mt-0.5 flex-shrink-0 text-muted-foreground" aria-hidden />
              <span className="text-muted-foreground">Nothing recorded here yet. Log something and it shows up in this chart.</span>
            </div>
          )}

          {selected ? (
            <DayDetailPanel
              selected={selected}
              prevPct={delta?.prevPct}
              today={todayAnchor}
              onClose={closeDetail}
              onStep={stepDetail}
              canPrev={selectedIndex > 0}
              canNext={selectedIndex !== -1 && selectedIndex < days.length - 1}
              unit={unit}
              heading={unit === 'day' ? undefined : entryLabel(selected.date, unit)}
            >
              {tab === 'overall' ? (
                <div className="space-y-2.5">
                  {deenEnabled && <BreakdownRow Icon={Moon} label="Deen" data={deenHistory.find((d) => d.date === selected.date)} />}
                  <BreakdownRow Icon={ListChecks} label="Tasks"      data={dailyTasksHist.find((d) => d.date === selected.date)} />
                  <BreakdownRow Icon={Repeat}     label="Habits"     data={habitsHistory.find((d) => d.date === selected.date)} />
                  <BreakdownRow Icon={Target}     label="Challenges" data={challengesHistory.find((d) => d.date === selected.date)} />
                  <BreakdownRow Icon={HeartPulse} label="Health"     data={healthHistory.find((d) => d.date === selected.date)} />
                </div>
              ) : tab === 'tasks' ? (
                <TasksDayDetail date={selected.date} tasks={
                  taskPeriod === 'daily' ? dailyTasks
                  : taskPeriod === 'weekly' ? weeklyTasks
                  : monthlyTasks
                } />
              ) : null}
            </DayDetailPanel>
          ) : valid.length > 0 ? (
            <p className="px-1 text-xs text-muted-foreground">Tap a bar to see that {unit} in detail, then step through with the arrows.</p>
          ) : null}
        </div>

        {/* Per-feature mini summary (only on overall tab) */}
        {tab === 'overall' && (
          <section className="min-w-0 lg:col-span-2">
            <div className="section-row"><h2 className="section-header">By feature</h2></div>
            <div className="nafs-card list-group">
              {featureSummaries.map((f) => (
                <button key={f.key} type="button" onClick={() => selectTab(f.key)} className="list-row">
                  <span className="icon-tile"><f.Icon size={18} aria-hidden /></span>
                  <div className="min-w-0 flex-1">
                    <p className="list-row-title">{f.label}</p>
                    <p className="list-row-sub tabular-nums">
                      {f.tracked > 0 ? `avg ${f.avg}% · ${f.tracked} day${f.tracked === 1 ? '' : 's'} tracked` : 'Nothing tracked yet'}
                    </p>
                  </div>
                  <div className="flex h-7 w-20 flex-shrink-0 items-end gap-[2px]" aria-hidden>
                    {f.days.map((day, i) => (
                      <div key={i}
                        className={cn('flex-1 rounded-sm',
                          day.pct === 0 ? 'bg-white/10'
                          : day.pct < 50 ? 'bg-orange-500/60'
                          : day.pct < 75 ? 'bg-gold/70'
                          : 'bg-emerald-400'
                        )}
                        style={{ height: `${day.pct === 0 ? 2 : Math.max(4, (day.pct / 100) * 26)}px` }} />
                    ))}
                  </div>
                  <ChevronRight size={16} className="flex-shrink-0 text-muted-foreground" aria-hidden />
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      <Link href="/insights" prefetch className="nafs-card nafs-card-interactive list-row rounded-2xl">
        <span className="icon-tile icon-tile-gold"><TrendingUp size={18} aria-hidden /></span>
        <span className="min-w-0 flex-1">
          <span className="list-row-title block">Insights</span>
          <span className="list-row-sub block">Six-month streak calendar, weekday patterns and takeaways</span>
        </span>
        <ChevronRight size={16} className="flex-shrink-0 text-muted-foreground" aria-hidden />
      </Link>
    </div>
  )
}

function StatTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="stat-tile">
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className="stat-value">{value}</span>
        {hint && <span className="truncate text-[11px] text-muted-foreground">{hint}</span>}
      </span>
      <span className="stat-label">{label}</span>
    </div>
  )
}

function BreakdownRow({ Icon, label, data }: {
  Icon: LucideIcon; label: string; data?: { pct: number; earned: number; max: number }
}) {
  return (
    <div className="flex items-center gap-2.5 text-sm">
      <Icon size={15} className="flex-shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-foreground">{label}</span>
      {data && data.max > 0 ? (
        <>
          <span className="text-xs tabular-nums text-muted-foreground">{data.earned}/{data.max}</span>
          <span className={cn('w-11 text-right font-semibold tabular-nums',
            data.pct >= 75 ? 'text-emerald-400' : data.pct >= 50 ? 'text-gold' : data.pct > 0 ? 'text-orange-400' : 'text-muted-foreground'
          )}>{data.pct}%</span>
        </>
      ) : (
        <span className="text-xs text-muted-foreground">no data</span>
      )}
    </div>
  )
}

function TasksDayDetail({ date, tasks }: { date: string; tasks: Task[] }) {
  const inPeriod = tasks.filter((t) => t.period_date === date)
  if (inPeriod.length === 0)
    return <p className="text-sm text-muted-foreground">No tasks for this period.</p>
  return (
    <div className="space-y-2.5 text-sm">
      {inPeriod.map((t) => (
        <div key={t.id} className="flex items-center gap-2.5">
          <span className={cn('h-2 w-2 flex-shrink-0 rounded-full',
            t.priority === 'high' ? 'bg-red-500' : t.priority === 'medium' ? 'bg-gold' : 'bg-white/30'
          )} />
          <span className={cn('min-w-0 flex-1 truncate',
            t.status === 'completed' ? 'text-muted-foreground line-through' : 'text-foreground'
          )}>{t.title}</span>
          <span className={cn('inline-flex flex-shrink-0 items-center gap-1 text-xs',
            t.status === 'completed' ? 'text-emerald-400' : 'text-muted-foreground'
          )}>
            {t.status === 'completed' ? <Check size={12} aria-hidden /> : <Circle size={12} aria-hidden />}
            {t.status === 'completed' ? 'Done' : 'Not done'}
          </span>
        </div>
      ))}
    </div>
  )
}
