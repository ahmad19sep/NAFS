'use client'

import { memo, useEffect, useMemo, useRef, type KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'
import { formatPrettyDate, type DayScore } from '@/lib/history'

interface Props {
  /** Oldest first, starting on a Monday and ending today. */
  scores: DayScore[]
  today: string
  selected: string
  onSelect: (date: string) => void
  /** What the calendar is showing, for assistive tech. */
  label: string
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** One hue, light to strong: the more of the day that was done, the more gold. */
const LEVEL_BG = [
  'rgba(255, 255, 255, 0.09)', // scored, nothing done
  'rgba(201, 162, 39, 0.30)',
  'rgba(201, 162, 39, 0.55)',
  'rgba(201, 162, 39, 0.80)',
  '#E8C651',                   // everything done
] as const

function levelOf(s: DayScore): number | null {
  if (s.max === 0) return null
  if (s.pct <= 0) return 0
  if (s.pct < 34) return 1
  if (s.pct < 67) return 2
  if (s.pct < 100) return 3
  return 4
}

function cellStyle(level: number | null) {
  return level === null
    ? { boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.08)' }
    : { backgroundColor: LEVEL_BG[level] }
}

const SIZING = '[--cell:16px] [--gap:3px] md:[--cell:18px] lg:[--cell:20px] xl:[--cell:26px] xl:[--gap:4px]'

function Heatmap({ scores, today, selected, onSelect, label }: Props) {
  const gridRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)

  // Keep the selected day in view when it is changed from outside the grid
  // (the previous / next arrows). Only the calendar's own sideways scroll is
  // touched, never the page.
  useEffect(() => {
    const scroller = scrollerRef.current
    const cell = gridRef.current?.querySelector<HTMLElement>(`[data-date="${selected}"]`)
    if (!scroller || !cell || scroller.scrollWidth <= scroller.clientWidth) return
    const s = scroller.getBoundingClientRect()
    const c = cell.getBoundingClientRect()
    const pad = 8
    if (c.left < s.left + pad) scroller.scrollLeft -= s.left + pad - c.left
    else if (c.right > s.right - pad) scroller.scrollLeft += c.right - (s.right - pad)
  }, [selected])

  const weeks = Math.ceil(scores.length / 7)
  const trailing = weeks * 7 - scores.length

  // A month name sits over the first week that starts in that month.
  const monthLabels = useMemo(() => {
    const marks: { col: number; text: string }[] = []
    let prev = ''
    for (let c = 0; c < weeks; c++) {
      const monday = scores[c * 7]?.date
      if (!monday) break
      const month = monday.slice(5, 7)
      if (month !== prev) marks.push({ col: c, text: MONTHS[Number(month) - 1] })
      prev = month
    }
    // The first label is dropped when the next one would run into it.
    if (marks.length > 1 && marks[1].col - marks[0].col < 3) marks.shift()
    const byCol = new Map(marks.map((m) => [m.col, m.text]))
    return Array.from({ length: weeks }, (_, c) => byCol.get(c) ?? '')
  }, [scores, weeks])

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const i = scores.findIndex((s) => s.date === selected)
    if (i === -1) return
    const moves: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }
    let next: number
    if (e.key in moves) next = i + moves[e.key]
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = scores.length - 1
    else return
    e.preventDefault()
    next = Math.max(0, Math.min(scores.length - 1, next))
    if (next === i) return
    const date = scores[next].date
    onSelect(date)
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${date}"]`)?.focus()
  }

  const hasSelection = scores.some((s) => s.date === selected)

  return (
    <div className={cn('flex min-w-0 gap-2', SIZING)}>
      {/* Weekday labels stay put while the weeks scroll */}
      <div
        aria-hidden
        className="grid flex-shrink-0 pt-5 text-[10px] leading-none text-muted-foreground"
        style={{ gridTemplateRows: 'repeat(7, var(--cell))', rowGap: 'var(--gap)' }}
      >
        {['Mon', '', 'Wed', '', 'Fri', '', ''].map((d, i) => (
          <span key={i} className="flex items-center">{d}</span>
        ))}
      </div>

      {/* row-reverse makes the scroller open on the most recent weeks without
          any script; from md up everything fits and it lines up left. */}
      <div ref={scrollerRef} className="scrollbar-hide -mr-4 flex min-w-0 flex-1 flex-row-reverse overflow-x-auto overscroll-x-contain pr-4 md:mr-0 md:flex-row md:pr-0">
        <div className="flex-shrink-0 px-1 pb-1.5">
          <div
            aria-hidden
            className="mb-1 grid h-4 text-[10px] leading-4 text-muted-foreground"
            style={{ gridAutoFlow: 'column', gridAutoColumns: 'var(--cell)', columnGap: 'var(--gap)' }}
          >
            {monthLabels.map((m, c) => (
              <span key={c} className="whitespace-nowrap">{m}</span>
            ))}
          </div>

          <div
            ref={gridRef}
            role="group"
            aria-label={`${label}. Arrow keys move between days.`}
            onKeyDown={onKeyDown}
            className="grid"
            style={{
              gridAutoFlow: 'column',
              gridTemplateRows: 'repeat(7, var(--cell))',
              gridAutoColumns: 'var(--cell)',
              gap: 'var(--gap)',
            }}
          >
            {scores.map((s, i) => {
              const isSelected = s.date === selected
              const isToday = s.date === today
              const level = levelOf(s)
              return (
                <button
                  key={s.date}
                  type="button"
                  data-date={s.date}
                  tabIndex={isSelected || (!hasSelection && i === scores.length - 1) ? 0 : -1}
                  aria-pressed={isSelected}
                  aria-label={`${formatPrettyDate(s.date)}${isToday ? ', today' : ''}: ${
                    s.max > 0 ? `${s.pct} percent` : 'nothing to score'}`}
                  onClick={() => onSelect(s.date)}
                  className={cn(
                    'relative block h-full w-full rounded-[4px] xl:rounded-md',
                    'transition-transform duration-150 active:scale-90',
                    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold',
                    isSelected && 'z-[1] ring-2 ring-white ring-offset-1 ring-offset-background',
                  )}
                  style={cellStyle(level)}
                >
                  {isToday && (
                    <span aria-hidden className={cn(
                      'absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full',
                      level !== null && level >= 3 ? 'bg-[#0b1a2b]' : 'bg-white',
                    )} />
                  )}
                </button>
              )
            })}
            {Array.from({ length: trailing }, (_, i) => <span key={`f${i}`} aria-hidden />)}
          </div>
        </div>
      </div>
    </div>
  )
}

export default memo(Heatmap)

/** Legend for the calendar: a "nothing to score" swatch, then less to more. */
export function HeatmapLegend({ binary }: { binary?: boolean }) {
  const levels = binary ? [0, 4] : [0, 1, 2, 3, 4]
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="h-3 w-3 rounded-[3px]" style={cellStyle(null)} />
        {binary ? 'Rest day' : 'Nothing planned'}
      </span>
      <span className="inline-flex items-center gap-1.5">
        {binary ? 'Missed' : 'Less'}
        <span aria-hidden className="inline-flex gap-[3px]">
          {levels.map((l) => (
            <span key={l} className="h-3 w-3 rounded-[3px]" style={cellStyle(l)} />
          ))}
        </span>
        {binary ? 'Done' : 'More'}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="relative h-3 w-3 rounded-[3px]" style={cellStyle(0)}>
          <span className="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white" />
        </span>
        Today
      </span>
    </div>
  )
}
