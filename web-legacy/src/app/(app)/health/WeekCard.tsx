import { memo, useMemo } from 'react'
import { cn } from '@/lib/utils'
import { formatDuration } from '@/lib/health'

/**
 * The last seven days of saved health logs at a glance: a sleep bar per night
 * against the 7 hour goal, plus the week's averages. Reads saved rows only, so
 * today appears once it has been saved.
 */

interface HealthRow {
  date: string
  sleep_hours?: number | null
  water_glasses?: number | null
  steps?: number | null
  exercise_done?: boolean | null
}

const SLEEP_GOAL = 7
const CHART_H = 72

function lastSevenDays(today: string): string[] {
  const end = Date.parse(today + 'T12:00:00Z')
  return Array.from({ length: 7 }, (_, i) => new Date(end - (6 - i) * 86_400_000).toISOString().slice(0, 10))
}

function weekday(date: string, style: 'narrow' | 'long') {
  return new Date(date + 'T12:00:00').toLocaleDateString('en-US', { weekday: style })
}

function average(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
}

function WeekCard({ logs, today, className }: { logs: HealthRow[]; today: string; className?: string }) {
  const week = useMemo(() => {
    const byDate = new Map(logs.map((l) => [l.date, l]))
    return lastSevenDays(today).map((date) => ({ date, row: byDate.get(date) ?? null }))
  }, [logs, today])

  const sleep = week.map((d) => Number(d.row?.sleep_hours) || 0)
  const avgSleep = average(sleep.filter((h) => h > 0))
  const avgWater = average(week.map((d) => Number(d.row?.water_glasses) || 0).filter((n) => n > 0))
  const avgSteps = average(week.map((d) => Number(d.row?.steps) || 0).filter((n) => n > 0))
  const activeDays = week.filter((d) => d.row?.exercise_done).length
  const loggedDays = week.filter((d) => d.row).length
  const scaleMax = Math.max(9, ...sleep)

  return (
    <section className={cn('nafs-card p-4 sm:p-5', className)} aria-labelledby="health-week">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="health-week" className="section-header">This week</h2>
        <p className="text-xs tabular-nums text-muted-foreground">{loggedDays}/7 days logged</p>
      </div>

      {loggedDays === 0 ? (
        <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">
          Save today&apos;s log to start your week. Sleep, water, steps and exercise are summarised here.
        </p>
      ) : (
        <>
          {/* Sleep per night. One series, one hue; the goal is a reference line. */}
          <div className="mt-4">
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <p className="text-[13px] font-medium text-foreground">Sleep per night</p>
              <p className="text-[11px] text-muted-foreground">dashed line: {SLEEP_GOAL}h goal</p>
            </div>
            <div className="relative">
              <div aria-hidden className="pointer-events-none absolute inset-x-0 border-t border-dashed border-white/25"
                style={{ bottom: 22 + (SLEEP_GOAL / scaleMax) * CHART_H }} />
              <ol className="grid grid-cols-7 gap-1.5">
                {week.map((d, i) => {
                  const hours = sleep[i]
                  const h = hours > 0 ? Math.max(4, Math.round((hours / scaleMax) * CHART_H)) : 0
                  const label = hours > 0 ? formatDuration(Math.round(hours * 60)) : 'not logged'
                  return (
                    <li key={d.date} className="flex min-w-0 flex-col items-center"
                      title={`${weekday(d.date, 'long')} · ${label}`}>
                      <span className="sr-only">{weekday(d.date, 'long')}: {label}</span>
                      <span aria-hidden className="flex w-full items-end justify-center" style={{ height: CHART_H }}>
                        {h > 0
                          ? <span className="w-full max-w-[26px] rounded-t-[4px] bg-indigo-300/80" style={{ height: h }} />
                          : <span className="h-1 w-1 rounded-full bg-white/20" />}
                      </span>
                      <span aria-hidden className={cn('flex h-[22px] items-end text-[11px] font-medium',
                        d.date === today ? 'text-foreground' : 'text-muted-foreground')}>
                        {weekday(d.date, 'narrow')}
                      </span>
                    </li>
                  )
                })}
              </ol>
            </div>
          </div>

          <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Tile label="Avg sleep" value={avgSleep != null ? formatDuration(Math.round(avgSleep * 60)) : '—'} />
            <Tile label="Avg water" value={avgWater != null ? `${Math.round(avgWater * 10) / 10}` : '—'} unit={avgWater != null ? 'glasses' : undefined} />
            <Tile label="Avg steps" value={avgSteps != null ? Math.round(avgSteps).toLocaleString('en-US') : '—'} />
            <Tile label="Active days" value={String(activeDays)} unit="of 7" />
          </dl>
        </>
      )}
    </section>
  )
}

function Tile({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="stat-tile">
      <dt className="stat-label">{label}</dt>
      <dd className="stat-value">
        {value}
        {unit && <span className="ml-1 text-xs font-medium text-muted-foreground">{unit}</span>}
      </dd>
    </div>
  )
}

export default memo(WeekCard)
