'use client'

import { memo, useMemo } from 'react'
import { cn } from '@/lib/utils'
import { formatPrettyDate, type DayScore } from '@/lib/history'

interface Props {
  days: DayScore[]
  selectedDate: string | null
  onSelect: (date: string | null) => void
  today: string
  title?: string
  /** Bar color override — defaults to score-based gradient */
  accent?: 'gold' | 'teal' | 'emerald' | 'pink' | 'red'
  /** Axis captions under the first and last bar. Default: the first date and "Today". */
  startLabel?: string
  endLabel?: string
  /** Spoken label for one bar. Default: the date. */
  describe?: (day: DayScore) => string
}

function barColor(pct: number, accent: Props['accent']): string {
  if (pct === 0) return 'bg-white/10'
  // Score-based gradient by default
  if (!accent) {
    if (pct < 30) return 'bg-red-500/60'
    if (pct < 50) return 'bg-orange-500/70'
    if (pct < 75) return 'bg-gold/80'
    return 'bg-emerald-400'
  }
  // Single-accent variants (intensity by score)
  const intensity = pct >= 80 ? '/100' : pct >= 60 ? '/80' : pct >= 40 ? '/60' : '/40'
  const map = { gold: 'bg-gold', teal: 'bg-teal-light', emerald: 'bg-emerald-400', pink: 'bg-pink-400', red: 'bg-red-400' }
  return map[accent] + intensity
}

function HistoryGraph({ days, selectedDate, onSelect, today, title, accent, startLabel, endLabel, describe }: Props) {
  const { avg, best } = useMemo(() => {
    const valid = days.filter((d) => d.max > 0)
    return {
      avg: days.length > 0
        ? Math.round(valid.reduce((s, d) => s + d.pct, 0) / Math.max(1, valid.length))
        : 0,
      best: Math.max(0, ...days.map((d) => d.pct)),
    }
  }, [days])

  const first = days[0]
  const last = days[days.length - 1]
  const leftCaption = startLabel ?? (first ? formatPrettyDate(first.date) : '')
  const rightCaption = endLabel ?? (last ? (last.date === today ? 'Today' : formatPrettyDate(last.date)) : '')

  return (
    <div className="nafs-card p-4 md:p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="section-header min-w-0 truncate">{title ?? 'Last 30 days'}</p>
        <div className="flex flex-shrink-0 items-center gap-3 text-xs">
          <span className="text-muted-foreground">avg <span className="font-semibold tabular-nums text-foreground">{avg}%</span></span>
          <span className="text-muted-foreground">best <span className="font-semibold tabular-nums text-foreground">{best}%</span></span>
        </div>
      </div>

      {/* Each column is a full-height tap target; the bar inside carries the value. */}
      <div className="relative flex h-32 items-stretch gap-[2px] md:h-40" role="group" aria-label={title ?? 'Last 30 days'}>
        {/* Quiet guides at 100% and 50% */}
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-white/[0.07]" />
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-white/[0.07]" />
        {days.map((d) => {
          const isSelected = d.date === selectedDate
          const isToday = d.date === today
          return (
            <button
              key={d.date}
              type="button"
              aria-label={`${describe ? describe(d) : formatPrettyDate(d.date)}: ${d.max > 0 ? `${d.pct} percent` : 'no data'}`}
              aria-pressed={isSelected}
              onClick={() => onSelect(isSelected ? null : d.date)}
              className={cn(
                'group relative min-w-[3px] flex-1 cursor-pointer rounded-sm transition-colors',
                'focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold',
                isSelected ? 'bg-gold/10' : 'active:bg-white/10',
              )}
            >
              <span
                className={cn(
                  'absolute inset-x-0 bottom-0 mx-auto block max-w-[28px] rounded-t-[4px] rounded-b-[1px] transition-opacity',
                  barColor(d.pct, accent),
                  isSelected
                    ? 'opacity-100 ring-2 ring-gold'
                    : isToday
                    ? 'opacity-100 outline outline-1 outline-white/40'
                    : 'opacity-80 group-hover:opacity-100',
                )}
                // 0% keeps a 2px stub so empty days still register
                style={{ height: d.pct === 0 ? '2px' : `max(4px, ${d.pct}%)` }}
              />
            </button>
          )
        })}
      </div>
      <div className="mt-2 flex justify-between text-[11px] text-muted-foreground">
        <span>{leftCaption}</span>
        <span>{rightCaption}</span>
      </div>
    </div>
  )
}

export default memo(HistoryGraph)
