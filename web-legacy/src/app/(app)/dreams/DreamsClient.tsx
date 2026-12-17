'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Area, AreaChart, CartesianGrid, Line, LineChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis, ReferenceLine
} from 'recharts'
import {
  Pencil, Target, Loader2, Minus, Plus, Sparkles, TrendingUp, TrendingDown, CheckCircle2, AlertTriangle,
  Flame, CalendarDays,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { computeTrajectory, computeRequiredPerDay } from '@/lib/mapping-engine'
import { cn, formatDateShort, daysUntil, todayString } from '@/lib/utils'
import PageHeader from '@/components/ui/PageHeader'
import Sheet from '@/components/ui/Sheet'
import ProgressRing from '@/components/ui/ProgressRing'
import { celebrate } from '@/components/ui/Celebration'
import { useToast } from '@/components/ui/Toast'
import { haptic } from '@/components/ui/haptic'
import { formatDay, shiftDate, weekdayIndex, WEEKDAY_INITIALS } from '../habits/_lib/dates'

interface DayLog { date: string; weighted_hours_today: number; todays_pull_days: number }

interface Props {
  dream: any
  logs: DayLog[]
}

const TOOLTIP_STYLE = { background: '#0B1A2B', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8 }
const QUICK_ADD = [1, 2] as const

/** 1.5 -> "1.5", 2 -> "2" */
function hours(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

export default function DreamsClient({ dream, logs }: Props) {
  const router = useRouter()
  const supabase = createClient()
  const toast = useToast()
  const today = todayString()

  const [editing, setEditing] = useState(false)
  const [statement, setStatement] = useState<string>(dream?.statement ?? '')
  const [dreamDate, setDreamDate] = useState<string>(dream?.dream_date ?? '')
  const [totalHours, setTotalHours] = useState<number>(dream?.total_hours_required ?? 1000)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const todayLog = logs.find((l) => l.date === today)
  const [hoursToday, setHoursToday] = useState<number>(todayLog?.weighted_hours_today ?? 0)
  const [loggingHours, setLoggingHours] = useState(false)

  // Hours logging is optimistic: the number moves instantly, writes are
  // coalesced (latest value wins) and rolled back if the save fails.
  const latestHours = useRef(hoursToday)
  const savedHours = useRef(hoursToday)
  const writing = useRef(false)
  /** Confetti fires once per visit, not every time the stepper re-crosses the line. */
  const celebrated = useRef(false)

  const openEdit = useCallback(() => {
    // Start from what is stored, not from a half-typed earlier attempt.
    setStatement(dream?.statement ?? '')
    setDreamDate(dream?.dream_date ?? '')
    setTotalHours(dream?.total_hours_required ?? 1000)
    setError(null)
    setEditing(true)
  }, [dream])
  const closeEdit = useCallback(() => { setEditing(false); setError(null) }, [])

  async function saveDream() {
    if (saving) return
    if (!statement.trim()) { setError('Describe your dream first'); return }
    if (!dreamDate || daysUntil(dreamDate) < 1) { setError('Pick a future deadline'); return }
    if (!totalHours || totalHours < 1) { setError('Estimate the hours it needs'); return }
    setSaving(true); setError(null)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { setError('You are signed out. Sign in and try again.'); return }
      const { error: err } = await supabase.from('dreams').upsert({
        user_id: user.id,
        statement: statement.trim(),
        dream_date: dreamDate,
        total_hours_required: totalHours,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' })
      if (err) { setError(err.message); return }
      if (dream) toast.success('Dream updated')
      setEditing(false)
      router.refresh()
    } catch {
      setError('Could not save. Check your connection and try again.')
    } finally {
      setSaving(false)
    }
  }

  async function logHours(value: number) {
    const v = Math.max(0, Math.min(24, Math.round(value * 2) / 2))
    if (v === hoursToday) return
    const required = dream ? computeRequiredPerDay(dream.total_hours_required * 1.8, dream.dream_date) : 0
    // Crossing today's break-even line is the moment worth marking.
    if (required > 0 && v >= required && hoursToday < required && !celebrated.current) {
      celebrated.current = true
      celebrate({ y: 0.42 })
    } else haptic('light')

    setHoursToday(v)
    latestHours.current = v
    if (writing.current || !dream) return
    writing.current = true
    setLoggingHours(true)
    const failed = () => {
      latestHours.current = savedHours.current
      setHoursToday(savedHours.current)
      toast.error('Could not save your hours', { description: 'Check your connection and try again.' })
    }
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        latestHours.current = savedHours.current
        setHoursToday(savedHours.current)
        return
      }
      // Keep writing until the stored value matches the latest tap.
      while (savedHours.current !== latestHours.current) {
        const next = latestHours.current
        const pull = required > 0 ? (next - required) / required : 0
        const { error: err } = await supabase.from('daily_logs').upsert({
          user_id: user.id, date: today,
          weighted_hours_today: next,
          todays_pull_days: parseFloat(pull.toFixed(2)),
        }, { onConflict: 'user_id,date' })
        if (err) { failed(); break }
        savedHours.current = next
      }
    } catch {
      failed()
    } finally {
      writing.current = false
      setLoggingHours(false)
      router.refresh()
    }
  }

  // ---------- Derived numbers (memoised: charts are the expensive part) ----------
  const stats = useMemo(() => {
    if (!dream) return null
    const totalRequired = dream.total_hours_required * 1.8
    const requiredPerDay = computeRequiredPerDay(totalRequired, dream.dream_date)

    // Today's row follows the stepper, so every number below moves with a tap.
    const livePull = requiredPerDay > 0 ? (hoursToday - requiredPerDay) / requiredPerDay : 0
    const hasToday = logs.some((l) => l.date === today)
    const live: DayLog[] = hasToday
      ? logs.map((l) => (l.date === today
        ? { ...l, weighted_hours_today: hoursToday, todays_pull_days: parseFloat(livePull.toFixed(2)) }
        : l))
      : hoursToday > 0
        ? [...logs, { date: today, weighted_hours_today: hoursToday, todays_pull_days: parseFloat(livePull.toFixed(2)) }]
        : logs

    const recent = live.slice(-30)
    const last30 = recent.map((l) => l.weighted_hours_today)
    const totalDone = live.reduce((s, l) => s + l.weighted_hours_today, 0)
    const trajectory = computeTrajectory(last30, totalRequired, totalDone, dream.dream_date)
    const daysLeft = daysUntil(dream.dream_date)
    const progressPct = Math.min(100, Math.round((totalDone / totalRequired) * 100))

    const chartData = recent.map((l) => ({
      date: formatDateShort(l.date),
      actual: parseFloat(l.weighted_hours_today.toFixed(1)),
      required: parseFloat(requiredPerDay.toFixed(1)),
    }))

    let running = 0
    const pullChart = live.map((l) => {
      running += l.todays_pull_days
      return { date: formatDateShort(l.date), pull: parseFloat(running.toFixed(1)) }
    })

    // Last seven days, oldest first.
    const byDate = new Map(live.map((l) => [l.date, l.weighted_hours_today]))
    const week = Array.from({ length: 7 }, (_, i) => {
      const date = shiftDate(today, i - 6)
      const value = byDate.get(date) ?? 0
      return { date, value, met: requiredPerDay > 0 && value >= requiredPerDay }
    })
    const weekMax = Math.max(requiredPerDay, ...week.map((d) => d.value), 0.5)
    const weekMet = week.filter((d) => d.met).length

    // Days in a row at or above the daily requirement. Today only counts once
    // it is met; until then yesterday's run still stands.
    let streak = 0
    for (let i = 0; i < 400; i++) {
      const value = byDate.get(shiftDate(today, -i)) ?? 0
      if (requiredPerDay > 0 && value >= requiredPerDay) streak++
      else if (i > 0) break
    }

    return {
      totalRequired, totalDone, trajectory, requiredPerDay, daysLeft, progressPct,
      chartData, pullChart, week, weekMax, weekMet, streak,
    }
  }, [dream, logs, hoursToday, today])

  const fields = (
    <div className="space-y-4">
      <div>
        <label htmlFor="dream-statement" className="field-label">Your dream, in one sentence</label>
        <textarea id="dream-statement" value={statement} onChange={(e) => setStatement(e.target.value)}
          rows={2} placeholder="e.g. Become an independent software engineer"
          className="log-input resize-none" />
      </div>
      <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
        <div className="min-w-0">
          <label htmlFor="dream-date" className="field-label">Deadline</label>
          <input id="dream-date" type="date" value={dreamDate} min={today}
            onChange={(e) => setDreamDate(e.target.value)} className="log-input min-w-0" />
        </div>
        <div className="min-w-0">
          <label htmlFor="dream-hours" className="field-label">Hours needed</label>
          <input id="dream-hours" type="number" inputMode="numeric" value={totalHours || ''} min={1}
            onChange={(e) => setTotalHours(Number(e.target.value))}
            placeholder="1000" className="log-input tabular-nums" />
        </div>
      </div>
      <p className="field-hint">
        Mastery-level skills take 1,000 to 5,000 focused hours. NAFS adds an
        automatic ×1.8 reality buffer because everything takes longer than planned.
      </p>

      {error && <div className="notice notice-error" role="alert">{error}</div>}
    </div>
  )

  // ---------- No dream yet → definition form ----------
  if (!dream || !stats) {
    return (
      <div className="page-shell-narrow page-stack">
        <PageHeader
          title="Dreams & Mapping"
          subtitle="Define the one thing you’re building toward."
        />

        <div className="nafs-card-gold flex items-start gap-3 p-5 anim-up">
          <span className="icon-tile icon-tile-gold" aria-hidden><Sparkles size={18} /></span>
          <p className="min-w-0 text-sm leading-relaxed text-muted-foreground">
            Set a dream, estimate the focused hours it needs, and NAFS will tell you
            every single day whether you moved <span className="font-semibold text-emerald-400">closer</span> or
            <span className="font-semibold text-red-400"> further</span> from it. The math does the rest.
          </p>
        </div>

        <form
          className="nafs-card space-y-4 p-5 anim-up anim-d1"
          onSubmit={(e) => { e.preventDefault(); void saveDream() }}
          noValidate
        >
          {fields}
          <button type="submit" disabled={saving} className="btn btn-gold btn-block">
            {saving && <Loader2 size={16} className="animate-spin" aria-hidden />}
            Lock in my dream
          </button>
        </form>
      </div>
    )
  }

  // ---------- Dream exists → trajectory dashboard ----------
  const {
    totalRequired, totalDone, trajectory, requiredPerDay, daysLeft, progressPct,
    chartData, pullChart, week, weekMax, weekMet, streak,
  } = stats
  const metToday = requiredPerDay > 0 && hoursToday >= requiredPerDay
  const hasCharts = chartData.length > 2 || pullChart.length > 2

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="Dreams & Mapping"
        subtitle="The math doesn't lie."
        actions={
          <button type="button" onClick={openEdit} aria-label="Edit dream" className="icon-btn icon-btn-solid">
            <Pencil size={18} aria-hidden />
          </button>
        }
      />

      {/* Dream board */}
      <div className="relative overflow-hidden rounded-3xl border border-gold/30 anim-up">
        {dream.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={dream.image_url} alt="" className="h-48 w-full object-cover opacity-40 md:h-56" />
        ) : (
          <div className="h-48 bg-gradient-to-br from-primary/50 via-navy-light to-navy md:h-56" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent" aria-hidden />
        <div className="absolute inset-0 flex flex-col justify-end p-5">
          <p className="text-xs font-bold uppercase tracking-widest text-gold">Your dream</p>
          <p className="selectable mt-1 line-clamp-3 text-lg font-bold leading-snug text-white md:text-xl">{dream.statement}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm tabular-nums text-white/80">
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays size={13} aria-hidden />
              {formatDay(dream.dream_date, { month: 'short', day: 'numeric', year: 'numeric' })}
            </span>
            <span suppressHydrationWarning>
              · {daysLeft > 0 ? `${daysLeft.toLocaleString('en-US')} day${daysLeft === 1 ? '' : 's'} left` : 'deadline reached'}
            </span>
          </p>
          <div className="mt-3 flex items-center gap-3">
            <div className="progress-track flex-1 bg-white/20" role="progressbar"
              aria-label="Dream progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressPct}>
              <div className="progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
            <span className="text-xs font-semibold tabular-nums text-gold">{progressPct}%</span>
          </div>
        </div>
      </div>

      <div className={cn('grid grid-cols-1 gap-4 md:gap-5', hasCharts && 'lg:grid-cols-2 lg:items-start')}>
        <div className="page-stack min-w-0 anim-up anim-d1">
          {/* Log today's hours */}
          <section className="nafs-card p-4" aria-label="Today's focused hours">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="section-header flex min-w-0 items-center gap-1.5">
                <Target size={12} className="flex-shrink-0 text-gold" aria-hidden />
                <span className="truncate">Today&apos;s focused hours</span>
              </h2>
              <span className="flex-shrink-0 text-xs tabular-nums text-muted-foreground">
                need {requiredPerDay.toFixed(1)}h/day
              </span>
            </div>

            <div className="flex items-center justify-between gap-3">
              <button type="button" onClick={() => logHours(hoursToday - 0.5)} disabled={hoursToday <= 0}
                aria-label="Remove half an hour"
                className="icon-btn icon-btn-solid h-12 w-12">
                <Minus size={22} aria-hidden />
              </button>
              <ProgressRing value={hoursToday} max={Math.max(requiredPerDay, 0.1)} size={124} strokeWidth={10}
                color={metToday ? '#34d399' : '#C9A227'}
                label={`${hours(hoursToday)} of ${requiredPerDay.toFixed(1)} hours today`}>
                <p aria-live="polite" className={cn('text-4xl font-bold tabular-nums',
                  metToday ? 'text-emerald-400' : hoursToday > 0 ? 'text-gold' : 'text-muted-foreground')}>
                  {hours(hoursToday)}<span className="ml-0.5 text-base font-semibold text-muted-foreground">h</span>
                </p>
                <p className="mt-1.5 text-[11px] tabular-nums text-muted-foreground">
                  of {requiredPerDay.toFixed(1)}h
                </p>
              </ProgressRing>
              <button type="button" onClick={() => logHours(hoursToday + 0.5)}
                aria-label="Add half an hour"
                className="icon-btn h-12 w-12 border border-gold/40 bg-gold/15 text-gold">
                <Plus size={22} aria-hidden />
              </button>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {QUICK_ADD.map((n) => (
                <button key={n} type="button" onClick={() => logHours(hoursToday + n)}
                  className="chip min-h-[44px] tabular-nums">
                  <Plus size={13} aria-hidden /> {n} hour{n === 1 ? '' : 's'}
                </button>
              ))}
            </div>

            <p className={cn('mt-3 flex items-center justify-center gap-1.5 text-center text-xs tabular-nums',
              metToday ? 'text-emerald-300' : 'text-muted-foreground')}>
              {metToday
                ? <TrendingUp size={13} className="flex-shrink-0" aria-hidden />
                : <TrendingDown size={13} className="flex-shrink-0 text-red-400" aria-hidden />}
              <span>
                {metToday
                  ? `+${((hoursToday - requiredPerDay) / Math.max(requiredPerDay, 0.1)).toFixed(1)} days pulled closer today`
                  : `${(requiredPerDay - hoursToday).toFixed(1)}h short of breaking even today`}
              </span>
            </p>
            <span className="sr-only" role="status">{loggingHours ? 'Saving' : ''}</span>
          </section>

          {/* Last seven days */}
          <section className="nafs-card p-4" aria-label="Last seven days">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="section-header">Last 7 days</h2>
              <span className="text-xs tabular-nums text-muted-foreground">
                {weekMet} of 7 on target
              </span>
            </div>
            <div className="relative grid h-24 grid-cols-7 items-end gap-2" role="img"
              aria-label={`Hours for the last seven days: ${week.map((d) => hours(d.value)).join(', ')}. Target ${requiredPerDay.toFixed(1)} a day.`}>
              <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-white/25"
                style={{ bottom: `${(requiredPerDay / weekMax) * 100}%` }} />
              {week.map((d) => (
                <div key={d.date} className="flex h-full items-end">
                  <div
                    className={cn('w-full rounded-md transition-[height,background-color] duration-300',
                      d.value === 0 ? 'bg-white/[0.08]' : d.met ? 'bg-emerald-400' : 'bg-gold/80')}
                    style={{ height: d.value === 0 ? 3 : `${Math.max(6, (d.value / weekMax) * 100)}%` }}
                  />
                </div>
              ))}
            </div>
            <div className="mt-2 grid grid-cols-7 gap-2 text-center text-[10px] font-medium leading-none" aria-hidden>
              {week.map((d) => (
                <span key={d.date} className={d.date === today ? 'text-foreground' : 'text-muted-foreground/70'}>
                  {WEEKDAY_INITIALS[weekdayIndex(d.date)]}
                </span>
              ))}
            </div>
          </section>

          {/* Progress stats */}
          <div className="grid grid-cols-2 gap-3">
            <div className="nafs-card min-w-0 p-4">
              <p className="text-xs text-muted-foreground">Progress</p>
              <p className="mt-0.5 text-3xl font-bold tabular-nums text-gold">{progressPct}%</p>
              <p className="mt-1 truncate text-xs tabular-nums text-muted-foreground">
                {Math.round(totalDone).toLocaleString('en-US')} of {Math.round(totalRequired).toLocaleString('en-US')} hrs
              </p>
            </div>
            <div className="nafs-card min-w-0 p-4">
              <p className="text-xs text-muted-foreground">Avg (30d)</p>
              <p className={cn('mt-0.5 text-3xl font-bold tabular-nums',
                trajectory.avgPerDay >= requiredPerDay ? 'text-emerald-400' : 'text-red-400')}>
                {trajectory.avgPerDay.toFixed(1)}
              </p>
              <p className="mt-1 truncate text-xs tabular-nums text-muted-foreground">
                hrs/day · need {requiredPerDay.toFixed(1)}
              </p>
            </div>
            <div className="nafs-card min-w-0 p-4">
              <p className="text-xs text-muted-foreground">On-target streak</p>
              <p className={cn('mt-0.5 flex items-center gap-1.5 text-3xl font-bold tabular-nums',
                streak > 0 ? 'text-orange-400' : 'text-muted-foreground')}>
                {streak}
                {streak > 0 && <Flame size={20} className="flex-shrink-0" aria-hidden />}
              </p>
              <p className="mt-1 truncate text-xs text-muted-foreground">
                day{streak === 1 ? '' : 's'} at {requiredPerDay.toFixed(1)}h or more
              </p>
            </div>
            <div className="nafs-card min-w-0 p-4">
              <p className="text-xs text-muted-foreground">Projected arrival</p>
              <p className={cn('mt-0.5 truncate text-lg font-bold leading-9 tabular-nums',
                trajectory.isOnTrack ? 'text-emerald-400' : 'text-orange-400')}>
                {trajectory.arrivalDate}
              </p>
              <p className={cn('mt-1 flex items-center gap-1 truncate text-xs font-semibold tabular-nums',
                trajectory.isOnTrack ? 'text-emerald-400' : 'text-orange-400')}>
                {trajectory.isOnTrack
                  ? <><CheckCircle2 size={12} className="flex-shrink-0" aria-hidden /> On track</>
                  : <><AlertTriangle size={12} className="flex-shrink-0" aria-hidden /> {trajectory.delayDays}d late</>}
              </p>
            </div>
          </div>
        </div>

        {hasCharts && (
          <div className="page-stack min-w-0 anim-up anim-d2">
            {/* Actual vs required chart */}
            {chartData.length > 2 && (
              <section className="nafs-card p-4">
                <h2 className="section-header mb-3">Actual vs required (30 days)</h2>
                {/* Dragging across a chart scrubs its tooltip, so it must not start a pull-to-refresh. */}
                <div className="h-[140px] md:h-[180px]" data-no-ptr>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                      <XAxis dataKey="date" hide />
                      <YAxis hide />
                      <Tooltip contentStyle={TOOLTIP_STYLE} itemStyle={{ fontSize: 12 }} />
                      <ReferenceLine y={requiredPerDay} stroke="rgba(255,255,255,0.2)" strokeDasharray="4 4" />
                      <Line type="monotone" dataKey="required" stroke="rgba(201,162,39,0.4)" strokeWidth={1} dot={false} name="Required" isAnimationActive={false} />
                      <Line type="monotone" dataKey="actual" stroke="#C9A227" strokeWidth={2} dot={false} name="Actual" isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-2 flex gap-4 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5"><span className="inline-block h-1 w-4 rounded bg-gold/40" />Required</span>
                  <span className="flex items-center gap-1.5"><span className="inline-block h-1 w-4 rounded bg-gold" />Actual</span>
                </div>
              </section>
            )}

            {/* Cumulative pull chart */}
            {pullChart.length > 2 && (
              <section className="nafs-card p-4">
                <h2 className="section-header mb-3">Cumulative days pulled</h2>
                <div className="h-[100px] md:h-[140px]" data-no-ptr>
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={pullChart}>
                      <defs>
                        <linearGradient id="pullGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#34d399" stopOpacity={0.3} />
                          <stop offset="95%" stopColor="#34d399" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <XAxis dataKey="date" hide />
                      <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" />
                      <Tooltip contentStyle={TOOLTIP_STYLE} itemStyle={{ color: '#34d399', fontSize: 12 }} />
                      <Area type="monotone" dataKey="pull" stroke="#34d399" strokeWidth={2} fill="url(#pullGrad)" name="Days pulled" isAnimationActive={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Positive = ahead of your dream date. Negative = falling behind.
                </p>
              </section>
            )}
          </div>
        )}
      </div>

      {/* Edit sheet */}
      <Sheet
        open={editing}
        onClose={closeEdit}
        title="Edit your dream"
        dismissible={!saving}
        footer={
          <>
            <button type="button" onClick={closeEdit} disabled={saving} className="btn btn-secondary flex-1">
              Cancel
            </button>
            <button type="button" onClick={() => { void saveDream() }} disabled={saving} className="btn btn-gold flex-[2]">
              {saving && <Loader2 size={16} className="animate-spin" aria-hidden />}
              Save changes
            </button>
          </>
        }
      >
        <p className="mb-4 text-sm text-muted-foreground">Adjust the target and the math recalculates.</p>
        {fields}
      </Sheet>
    </div>
  )
}
