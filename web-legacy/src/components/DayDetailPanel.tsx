'use client'

import type { ReactNode } from 'react'
import { TrendingUp, TrendingDown, Minus, X, ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatPrettyDate, type DayScore } from '@/lib/history'

interface Props {
  selected: DayScore
  prevPct?: number
  today: string
  /** Shows a close button when given. */
  onClose?: () => void
  /** Shows previous / next buttons when given — far easier than hitting a thin bar or a small cell. */
  onStep?: (dir: -1 | 1) => void
  canPrev?: boolean
  canNext?: boolean
  /** What one entry is, for the comparison wording. Default "day". */
  unit?: 'day' | 'week' | 'month'
  /** Overrides the date heading (e.g. "Week of May 11"). */
  heading?: string
  /** Render without the card surface, for use inside another card. */
  embedded?: boolean
  className?: string
  children?: ReactNode
}

export default function DayDetailPanel({
  selected, prevPct, today, onClose, onStep, canPrev = true, canNext = true,
  unit = 'day', heading, embedded, className, children,
}: Props) {
  const scored = selected.max > 0
  const delta = scored && prevPct !== undefined ? selected.pct - prevPct : null
  const isToday = unit === 'day' && selected.date === today
  const title = heading ?? (isToday ? `Today, ${formatPrettyDate(selected.date)}` : formatPrettyDate(selected.date))

  return (
    <div className={cn(!embedded && 'nafs-card anim-fade p-4 md:p-5', className)}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0" aria-live="polite">
          <p className="break-words text-[13px] font-medium leading-snug text-muted-foreground">{title}</p>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
            {scored ? (
              <>
                <span className={cn('text-3xl font-bold leading-none tabular-nums',
                  selected.pct >= 75 ? 'text-emerald-400'
                  : selected.pct >= 50 ? 'text-gold'
                  : selected.pct > 0 ? 'text-orange-400'
                  : 'text-muted-foreground'
                )} style={{ fontFamily: 'var(--font-display), var(--font-inter), system-ui, sans-serif' }}>
                  {selected.pct}%
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {selected.earned} of {selected.max}
                </span>
              </>
            ) : (
              <span className="text-base font-semibold leading-8 text-muted-foreground">Nothing to score</span>
            )}
          </div>
        </div>

        <div className="-mr-2 -mt-2 flex flex-shrink-0 items-center">
          {onStep && (
            <>
              <button type="button" onClick={() => onStep(-1)} disabled={!canPrev}
                aria-label={`Previous ${unit}`} className="icon-btn">
                <ChevronLeft size={20} aria-hidden />
              </button>
              <button type="button" onClick={() => onStep(1)} disabled={!canNext}
                aria-label={`Next ${unit}`} className="icon-btn">
                <ChevronRight size={20} aria-hidden />
              </button>
            </>
          )}
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Close details" className="icon-btn">
              <X size={18} aria-hidden />
            </button>
          )}
        </div>
      </div>

      {delta !== null && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span className={cn('badge px-2.5 py-1 tabular-nums',
            delta > 0 ? 'badge-green' : delta < 0 ? 'badge-red' : '')}>
            {delta > 0 ? <TrendingUp size={12} aria-hidden /> : delta < 0 ? <TrendingDown size={12} aria-hidden /> : <Minus size={12} aria-hidden />}
            {delta > 0 ? '+' : ''}{delta} pts
          </span>
          <span className="text-xs leading-snug text-muted-foreground">
            {delta > 5 ? `Better than the ${unit} before.`
              : delta > 0 ? `Slightly better than the ${unit} before.`
              : delta === 0 ? `Same as the ${unit} before.`
              : delta >= -5 ? `Slightly below the ${unit} before.`
              : `Below the ${unit} before.`}
          </span>
        </div>
      )}

      {children && <div className="mt-4 border-t border-white/[0.08] pt-4">{children}</div>}
    </div>
  )
}
