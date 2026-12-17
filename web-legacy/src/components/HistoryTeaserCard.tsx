'use client'

import { memo, useMemo } from 'react'
import Link from 'next/link'
import { BarChart3, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { DayScore } from '@/lib/history'

type Accent = 'gold' | 'teal' | 'emerald' | 'pink' | 'red' | 'purple'

interface Props {
  days: DayScore[]
  title: string
  href: string
  /** Override default "avg X% · tap for breakdown" subtitle */
  subtitle?: string
  /** Leading glyph. Without it a chart icon is shown. */
  emoji?: string
  accent?: Accent
}

const ACCENT_BG: Record<Accent, string> = {
  gold:    'from-gold/[0.12] via-white/[0.03] to-transparent border-gold/25',
  teal:    'from-cyan-500/15 via-white/[0.03] to-transparent border-cyan-400/25',
  emerald: 'from-emerald-500/[0.12] via-white/[0.03] to-transparent border-emerald-400/25',
  pink:    'from-pink-500/[0.12] via-white/[0.03] to-transparent border-pink-400/25',
  red:     'from-red-500/10 via-white/[0.03] to-transparent border-red-400/25',
  purple:  'from-fuchsia-500/[0.12] via-white/[0.03] to-transparent border-fuchsia-400/25',
}
const ACCENT_ICON: Record<Accent, string> = {
  gold:    'bg-gold/15 border-gold/30',
  teal:    'bg-cyan-500/15 border-cyan-400/30',
  emerald: 'bg-emerald-500/15 border-emerald-400/30',
  pink:    'bg-pink-500/15 border-pink-400/30',
  red:     'bg-red-500/15 border-red-400/30',
  purple:  'bg-fuchsia-500/15 border-fuchsia-400/30',
}

function HistoryTeaserCard({
  days, title, href, subtitle, emoji, accent = 'gold',
}: Props) {
  const { avg, best } = useMemo(() => {
    const valid = days.filter((d) => d.max > 0)
    if (valid.length === 0) return { avg: 0, best: 0 }
    return {
      avg: Math.round(valid.reduce((s, d) => s + d.pct, 0) / valid.length),
      best: Math.max(...valid.map((d) => d.pct)),
    }
  }, [days])
  const computedSub = subtitle ?? `avg ${avg}% · best ${best}% · tap for breakdown`

  return (
    <Link href={href} prefetch
      className={cn(
        'nafs-card-interactive block min-w-0 rounded-2xl border bg-gradient-to-br p-4',
        'shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_8px_24px_rgba(0,0,0,0.22)]',
        ACCENT_BG[accent],
      )}>
      <div className="mb-3 flex items-center gap-3">
        <span aria-hidden
          className={cn('flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border text-base', ACCENT_ICON[accent])}>
          {emoji ?? <BarChart3 size={18} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="list-row-title block font-semibold">{title}</span>
          <span className="list-row-sub block tabular-nums">{computedSub}</span>
        </span>
        <ChevronRight size={16} className="flex-shrink-0 text-muted-foreground" aria-hidden />
      </div>
      <Sparkline days={days} avg={avg} />
    </Link>
  )
}

export default memo(HistoryTeaserCard)

function Sparkline({ days, avg }: { days: DayScore[]; avg: number }) {
  return (
    <div className="flex h-10 items-end gap-[2px]" role="img"
      aria-label={`Daily scores for the last ${days.length} days, average ${avg} percent`}>
      {days.map((d) => {
        const height = d.pct === 0 ? 2 : Math.max(4, (d.pct / 100) * 36)
        const color =
          d.pct === 0  ? 'bg-white/[0.08]'
          : d.pct < 40 ? 'bg-red-500/50'
          : d.pct < 65 ? 'bg-orange-500/70'
          : d.pct < 85 ? 'bg-gold/80'
          :              'bg-emerald-400'
        return (
          <div key={d.date}
            className={cn('min-w-0 flex-1 rounded-sm', color)}
            style={{ height: `${height}px` }} />
        )
      })}
    </div>
  )
}
