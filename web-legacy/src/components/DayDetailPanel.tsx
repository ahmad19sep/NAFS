'use client'

import { TrendingUp, TrendingDown, Minus, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatPrettyDate, type DayScore } from '@/lib/history'

interface Props {
  selected: DayScore
  prevPct?: number
  today: string
  onClose: () => void
  children?: React.ReactNode
}

export default function DayDetailPanel({ selected, prevPct, today, onClose, children }: Props) {
  const delta = prevPct !== undefined ? selected.pct - prevPct : null
  const isToday = selected.date === today

  return (
    <div className="nafs-card anim-up p-4 md:p-5" aria-live="polite">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">
            {isToday ? 'Today' : formatPrettyDate(selected.date)}
          </p>
          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
            <span className={cn('text-3xl font-bold tabular-nums leading-tight',
              selected.pct >= 75 ? 'text-emerald-400'
              : selected.pct >= 50 ? 'text-gold'
              : selected.pct > 0 ? 'text-orange-400'
              : 'text-muted-foreground'
            )}>
              {selected.pct}%
            </span>
            {selected.max > 0 && (
              <span className="text-xs tabular-nums text-muted-foreground">
                {selected.earned} / {selected.max}
              </span>
            )}
          </div>
        </div>

        <button type="button" onClick={onClose} aria-label="Close day details"
          className="icon-btn -mr-2 -mt-2">
          <X size={18} aria-hidden />
        </button>
      </div>

      {delta !== null && (
        <div className={cn(
          'mt-2 inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold tabular-nums',
          delta > 0
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
            : delta < 0
            ? 'border-red-500/30 bg-red-500/10 text-red-400'
            : 'border-white/10 bg-white/5 text-muted-foreground'
        )}>
          {delta > 0 ? <TrendingUp size={12} aria-hidden /> : delta < 0 ? <TrendingDown size={12} aria-hidden /> : <Minus size={12} aria-hidden />}
          {delta > 0 ? '+' : ''}{delta}%
          <span className="ml-0.5 text-[11px] font-medium opacity-80">vs prev day</span>
        </div>
      )}

      {/* Verdict line */}
      {delta !== null && (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          {delta > 5 ? 'Better than the previous day — keep the momentum.'
            : delta > 0 ? 'Slight improvement vs the day before.'
            : delta === 0 ? 'Same as the day before.'
            : delta > -5 ? 'Slightly worse than the day before.'
            : 'Worse than the day before — small reset tomorrow.'}
        </p>
      )}

      {/* Per-feature breakdown */}
      {children && <div className="mt-3 border-t border-white/[0.08] pt-3">{children}</div>}
    </div>
  )
}
