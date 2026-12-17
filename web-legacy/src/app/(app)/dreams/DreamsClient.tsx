'use client'

import { useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Area, AreaChart, CartesianGrid, Line, LineChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis, ReferenceLine
} from 'recharts'
import { Pencil, Target, Loader2, Minus, Plus, Sparkles, TrendingUp, TrendingDown, CheckCircle2, AlertTriangle } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { computeTrajectory, computeRequiredPerDay } from '@/lib/mapping-engine'
import { cn, formatDateShort, daysUntil, todayString } from '@/lib/utils'
import PageHeader from '@/components/ui/PageHeader'

interface Props {
  dream: any
  logs: { date: string; weighted_hours_today: number; todays_pull_days: number }[]
}

const TOOLTIP_STYLE = { background: '#0B1A2B', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8 }

export default function DreamsClient({ dream, logs }: Props) {
  const router = useRouter()
  const supabase = createClient()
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
  const [logError, setLogError] = useState<string | null>(null)

  // Hours logging is optimistic: the number moves instantly, writes are
  // coalesced (latest value wins) and rolled back if the save fails.
  const latestHours = useRef(hoursToday)
  const savedHours = useRef(hoursToday)
  const writing = useRef(false)

  async function saveDream() {
    if (!statement.trim()) { setError('Describe your dream first'); return }
    if (!dreamDate || daysUntil(dreamDate) < 1) { setError('Pick a future deadline'); return }
    if (!totalHours || totalHours < 1) { setError('Estimate the hours it needs'); return }
    setSaving(true); setError(null)
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setSaving(false); return }
    const { error: err } = await supabase.from('dreams').upsert({
      user_id: user.id,
      statement: statement.trim(),
      dream_date: dreamDate,
      total_hours_required: totalHours,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' })
    setSaving(false)
    if (err) { setError(err.message); return }
    setEditing(false)
    router.refresh()
  }

  async function logHours(value: number) {
    const v = Math.max(0, Math.round(value * 2) / 2)
    setHoursToday(v)
    setLogError(null)
    latestHours.current = v
    if (writing.current || !dream) return
    writing.current = true
    setLoggingHours(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        latestHours.current = savedHours.current
        setHoursToday(savedHours.current)
        return
      }
      const required = computeRequiredPerDay(dream.total_hours_required * 1.8, dream.dream_date)
      // Keep writing until the stored value matches the latest tap.
      while (savedHours.current !== latestHours.current) {
        const next = latestHours.current
        const pull = required > 0 ? (next - required) / required : 0
        const { error: err } = await supabase.from('daily_logs').upsert({
          user_id: user.id, date: today,
          weighted_hours_today: next,
          todays_pull_days: parseFloat(pull.toFixed(2)),
        }, { onConflict: 'user_id,date' })
        if (err) {
          latestHours.current = savedHours.current
          setHoursToday(savedHours.current)
          setLogError('Could not save your hours. Check your connection and try again.')
          break
        }
        savedHours.current = next
      }
    } catch {
      latestHours.current = savedHours.current
      setHoursToday(savedHours.current)
      setLogError('Could not save your hours. Check your connection and try again.')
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
    const recent = logs.slice(-30)
    const last30 = recent.map((l) => l.weighted_hours_today)
    const totalDone = logs.reduce((s, l) => s + l.weighted_hours_today, 0)
    const trajectory = computeTrajectory(last30, totalRequired, totalDone, dream.dream_date)
    const requiredPerDay = computeRequiredPerDay(totalRequired, dream.dream_date)
    const daysLeft = daysUntil(dream.dream_date)
    const progressPct = Math.min(100, Math.round((totalDone / totalRequired) * 100))

    const chartData = recent.map((l) => ({
      date: formatDateShort(l.date),
      actual: parseFloat(l.weighted_hours_today.toFixed(1)),
      required: parseFloat(requiredPerDay.toFixed(1)),
    }))

    let running = 0
    const pullChart = logs.map((l) => {
      running += l.todays_pull_days
      return { date: formatDateShort(l.date), pull: parseFloat(running.toFixed(1)) }
    })

    return { totalRequired, trajectory, requiredPerDay, daysLeft, progressPct, chartData, pullChart }
  }, [dream, logs])

  // ---------- No dream yet / editing → definition form ----------
  if (!dream || editing || !stats) {
    return (
      <div className="page-shell-narrow page-stack">
        <PageHeader
          title={dream ? 'Edit your dream' : 'Dreams & Mapping'}
          subtitle={dream ? 'Adjust the target — the math recalculates.' : 'Define the one thing you’re building toward.'}
        />

        {!dream && (
          <div className="nafs-card-gold flex items-start gap-3 p-5 anim-up">
            <span className="icon-tile icon-tile-gold" aria-hidden><Sparkles size={18} /></span>
            <p className="min-w-0 text-sm leading-relaxed text-muted-foreground">
              Set a dream, estimate the focused hours it needs, and NAFS will tell you
              every single day whether you moved <span className="font-semibold text-emerald-400">closer</span> or
              <span className="font-semibold text-red-400"> further</span> from it. The math does the rest.
            </p>
          </div>
        )}

        <form
          className="nafs-card space-y-4 p-5 anim-up anim-d1"
          onSubmit={(e) => { e.preventDefault(); saveDream() }}
          noValidate
        >
          <div>
            <label htmlFor="dream-statement" className="field-label">Your dream — one sentence</label>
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
            Tip: mastery-level skills take 1,000–5,000 focused hours. NAFS adds an
            automatic ×1.8 reality buffer because everything takes longer than planned.
          </p>

          {error && <div className="notice notice-error" role="alert">{error}</div>}

          <div className="flex gap-2 pt-1">
            {dream && (
              <button type="button" onClick={() => { setEditing(false); setError(null) }}
                className="btn btn-secondary flex-1">
                Cancel
              </button>
            )}
            <button type="submit" disabled={saving} className="btn btn-gold flex-[2]">
              {saving && <Loader2 size={16} className="animate-spin" aria-hidden />}
              {dream ? 'Save changes' : 'Lock in my dream'}
            </button>
          </div>
        </form>
      </div>
    )
  }

  // ---------- Dream exists → trajectory dashboard ----------
  const { totalRequired, trajectory, requiredPerDay, daysLeft, progressPct, chartData, pullChart } = stats
  const metToday = hoursToday >= requiredPerDay
  const hasCharts = chartData.length > 2 || pullChart.length > 2

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="Dreams & Mapping"
        subtitle="The math doesn't lie."
        actions={
          <button type="button" onClick={() => setEditing(true)} aria-label="Edit dream" className="icon-btn icon-btn-solid">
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
          <p className="mt-1 line-clamp-3 text-lg font-bold leading-snug text-white md:text-xl">{dream.statement}</p>
          <p className="mt-1 text-sm tabular-nums text-white/80">{dream.dream_date} · {daysLeft} days left</p>
          <div className="mt-3 flex items-center gap-3">
            <div className="progress-track flex-1 bg-white/20">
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
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => logHours(hoursToday - 0.5)} disabled={hoursToday <= 0}
                aria-label="Remove half an hour"
                className="icon-btn icon-btn-solid h-12 w-12">
                <Minus size={20} aria-hidden />
              </button>
              <div className="min-w-0 flex-1 text-center">
                <p aria-live="polite" className={cn('text-3xl font-bold tabular-nums',
                  metToday ? 'text-emerald-400' : hoursToday > 0 ? 'text-gold' : 'text-muted-foreground'
                )}>
                  {hoursToday}<span className="ml-1 text-base font-semibold text-muted-foreground">h</span>
                </p>
                <div className="progress-track mt-2">
                  <div className={cn('h-full rounded-full transition-[width] duration-300',
                    metToday ? 'bg-emerald-400' : 'bg-gold')}
                    style={{ width: `${Math.min(100, (hoursToday / Math.max(requiredPerDay, 0.1)) * 100)}%` }} />
                </div>
              </div>
              <button type="button" onClick={() => logHours(hoursToday + 0.5)}
                aria-label="Add half an hour"
                className="icon-btn h-12 w-12 border border-gold/40 bg-gold/15 text-gold">
                <Plus size={20} aria-hidden />
              </button>
            </div>
            <p className={cn('mt-3 flex items-center justify-center gap-1.5 text-center text-xs',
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
            {logError && <div className="notice notice-error mt-3" role="alert">{logError}</div>}
          </section>

          {/* Progress stats */}
          <div className="grid grid-cols-2 gap-3">
            <div className="nafs-card min-w-0 p-4">
              <p className="text-xs text-muted-foreground">Progress</p>
              <p className="mt-0.5 text-3xl font-bold tabular-nums text-gold">{progressPct}%</p>
              <p className="mt-1 truncate text-xs tabular-nums text-muted-foreground">
                of {Math.round(totalRequired).toLocaleString()} hrs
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
          </div>

          <div className="nafs-card flex items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">Projected arrival</p>
              <p className={cn('truncate text-lg font-bold tabular-nums',
                trajectory.isOnTrack ? 'text-emerald-400' : 'text-orange-400')}>
                {trajectory.arrivalDate}
              </p>
            </div>
            <span className={cn('inline-flex flex-shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold tabular-nums',
              trajectory.isOnTrack
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                : 'border-orange-500/30 bg-orange-500/10 text-orange-400')}>
              {trajectory.isOnTrack
                ? <><CheckCircle2 size={13} aria-hidden /> On track</>
                : <><AlertTriangle size={13} aria-hidden /> {trajectory.delayDays}d late</>}
            </span>
          </div>
        </div>

        {hasCharts && (
          <div className="page-stack min-w-0 anim-up anim-d2">
            {/* Actual vs required chart */}
            {chartData.length > 2 && (
              <section className="nafs-card p-4">
                <h2 className="section-header mb-3">Actual vs required (30 days)</h2>
                <div className="h-[140px] md:h-[180px]">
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
                <div className="h-[100px] md:h-[140px]">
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
    </div>
  )
}
