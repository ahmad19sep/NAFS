'use client'

import { useCallback, useMemo, useState } from 'react'
import { Camera, ChevronLeft, ChevronRight, Moon, NotebookText, Search, X, Zap } from 'lucide-react'
import { cn, getMoodEmoji, scoreColor } from '@/lib/utils'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import ProgressRing from '@/components/ui/ProgressRing'
import Sheet from '@/components/ui/Sheet'

interface DailyLog {
  id: string
  date: string
  prayers: any
  dream_work_hours: number
  study_hours: number
  screen_time_mins: number
  mood: number
  reflection_text: string | null
  photo_urls: string[]
  weighted_hours_today: number
  identity_score: number
  todays_pull_days: number
  sleep_start: string | null
  sleep_end: string | null
}

interface Props {
  logs: DailyLog[]
}

type Filter = 'all' | 'photos' | 'high' | 'low'

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'high', label: '70% and up' },
  { key: 'low', label: 'Under 40%' },
  { key: 'photos', label: 'Photos' },
]

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** Older rows can carry nulls; never let one reach toFixed(). */
function num(v: unknown): number {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}

/**
 * Formats a YYYY-MM-DD at local noon, so the day never slips across midnight
 * in any timezone and the server and the phone print the same text.
 */
function dayLabel(date: string, opts: Intl.DateTimeFormatOptions): string {
  const d = new Date(`${date.slice(0, 10)}T12:00:00`)
  if (isNaN(d.getTime())) return date
  return d.toLocaleDateString('en-US', opts)
}

function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number)
  return `${MONTHS[(m || 1) - 1] ?? ''} ${y || ''}`.trim()
}

function getPrayerSummary(prayers: any): string {
  if (!prayers) return '0/5'
  const done = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'].filter((n) => prayers[n]?.completed).length
  return `${done}/5`
}

function ringColor(score: number): string {
  if (score >= 80) return '#34d399'
  if (score >= 60) return '#facc15'
  if (score >= 40) return '#fb923c'
  return '#f87171'
}

export default function LogsClient({ logs }: Props) {
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // Kept after closing so the sheet still has content while it slides away.
  const [lastSelected, setLastSelected] = useState<DailyLog | null>(null)

  const summary = useMemo(() => {
    if (logs.length === 0) return null
    const scores = logs.map((l) => num(l.identity_score))
    return {
      avg: Math.round(scores.reduce((s, n) => s + n, 0) / scores.length),
      best: Math.max(...scores),
      reflections: logs.filter((l) => l.reflection_text?.trim()).length,
    }
  }, [logs])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return logs.filter((l) => {
      if (filter === 'photos' && !(l.photo_urls?.length > 0)) return false
      if (filter === 'high' && num(l.identity_score) < 70) return false
      if (filter === 'low' && num(l.identity_score) >= 40) return false
      if (!q) return true
      return (l.reflection_text ?? '').toLowerCase().includes(q)
        || dayLabel(l.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).toLowerCase().includes(q)
    })
  }, [logs, filter, query])

  // Month sections, newest first (the query already orders by date).
  const groups = useMemo(() => {
    const out: { key: string; items: DailyLog[] }[] = []
    for (const log of filtered) {
      const key = String(log.date).slice(0, 7)
      const last = out[out.length - 1]
      if (last && last.key === key) last.items.push(log)
      else out.push({ key, items: [log] })
    }
    return out
  }, [filtered])

  const selectedIndex = selectedId ? filtered.findIndex((l) => l.id === selectedId) : -1
  const selected = selectedIndex >= 0 ? filtered[selectedIndex] : null
  const shown = selected ?? lastSelected
  const newer = selectedIndex > 0 ? filtered[selectedIndex - 1] : null
  const older = selectedIndex >= 0 && selectedIndex < filtered.length - 1 ? filtered[selectedIndex + 1] : null

  const open = (log: DailyLog) => { setLastSelected(log); setSelectedId(log.id) }
  const close = useCallback(() => setSelectedId(null), [])
  const reset = () => { setFilter('all'); setQuery('') }

  const detailRows: { label: string; value: React.ReactNode; className?: string }[] = shown ? [
    { label: 'Prayers', value: getPrayerSummary(shown.prayers) },
    { label: 'Dream work', value: `${num(shown.dream_work_hours)}h` },
    { label: 'Study', value: `${num(shown.study_hours)}h` },
    { label: 'Weighted hours', value: num(shown.weighted_hours_today).toFixed(1), className: 'font-bold text-gold' },
    {
      label: 'Screen time', value: `${num(shown.screen_time_mins)}m`,
      className: num(shown.screen_time_mins) > 120 ? 'text-red-400' : 'text-emerald-400',
    },
    ...(shown.mood != null
      ? [{ label: 'Mood', value: <>{getMoodEmoji(num(shown.mood))} {num(shown.mood)}/10</> }]
      : []),
    ...(shown.sleep_start && shown.sleep_end
      ? [{ label: 'Sleep', value: `${shown.sleep_start} → ${shown.sleep_end}` }]
      : []),
  ] : []

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="Past logs"
        subtitle={logs.length === 0 ? 'Your daily record' : `${logs.length} day${logs.length === 1 ? '' : 's'} recorded`}
      />

      {summary && (
        <div className="grid grid-cols-3 gap-2 md:gap-3">
          <div className="stat-tile">
            <span className={cn('stat-value', scoreColor(summary.avg))}>{summary.avg}%</span>
            <span className="stat-label">Average</span>
          </div>
          <div className="stat-tile">
            <span className={cn('stat-value', scoreColor(summary.best))}>{summary.best}%</span>
            <span className="stat-label">Best day</span>
          </div>
          <div className="stat-tile">
            <span className="stat-value">{summary.reflections}</span>
            <span className="stat-label">Written</span>
          </div>
        </div>
      )}

      {logs.length > 0 && (
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          {/* Search */}
          <div className="relative md:w-72 md:flex-shrink-0">
            <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search reflections"
              aria-label="Search reflections and dates"
              enterKeyHint="search"
              autoComplete="off"
              className="log-input pl-10 pr-11 [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} aria-label="Clear search"
                className="icon-btn absolute right-0.5 top-1/2 -translate-y-1/2">
                <X size={16} aria-hidden />
              </button>
            )}
          </div>

          {/* Filter */}
          <div className="scroll-x -mx-4 px-4 md:mx-0 md:px-0" role="group" aria-label="Filter logs">
            {FILTERS.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
                className="chip min-h-[44px] px-4 text-sm"
              >
                {key === 'photos' && <Camera size={14} aria-hidden />}
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Log list */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<NotebookText size={24} />}
          title={logs.length === 0 ? 'No logs yet' : 'Nothing matches'}
          description={logs.length === 0
            ? 'Each day you record shows up here, with its score, reflection and photos.'
            : 'Try a different word, or clear the filter.'}
          action={logs.length > 0
            ? <button type="button" className="btn btn-secondary" onClick={reset}>Show all days</button>
            : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
          {groups.map((group) => (
            <section key={group.key} className="min-w-0">
              <div className="section-row">
                <h2 className="section-header">{monthLabel(group.key)}</h2>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {group.items.length} day{group.items.length === 1 ? '' : 's'}
                </span>
              </div>
              <ul className="nafs-card list-group">
                {group.items.map((log) => {
                  const score = num(log.identity_score)
                  const pull = num(log.todays_pull_days)
                  return (
                    <li key={log.id}>
                      <button type="button" onClick={() => open(log)} className="list-row">
                        <ProgressRing value={score} size={44} strokeWidth={4} color={ringColor(score)}
                          label={`Identity score ${score}%`}>
                          <span className="text-[13px] font-bold tabular-nums text-foreground">{score}</span>
                        </ProgressRing>
                        <span className="min-w-0 flex-1">
                          <span className="list-row-title block">
                            {dayLabel(log.date, { weekday: 'short', month: 'short', day: 'numeric' })}
                          </span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums text-muted-foreground">
                            <span className="inline-flex items-center gap-1"><Moon size={12} aria-hidden /> {getPrayerSummary(log.prayers)}</span>
                            <span className="inline-flex items-center gap-1"><Zap size={12} aria-hidden /> {num(log.weighted_hours_today).toFixed(1)} wh</span>
                            <span className={pull >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                              {pull >= 0 ? '+' : ''}{pull.toFixed(1)}d
                            </span>
                          </span>
                        </span>
                        {log.photo_urls?.length > 0 && (
                          <Camera size={15} className="flex-shrink-0 text-muted-foreground" aria-label="Has photos" />
                        )}
                        <ChevronRight size={16} className="flex-shrink-0 text-muted-foreground/70" aria-hidden />
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      {/* Day detail */}
      <Sheet
        open={selected !== null}
        onClose={close}
        title={shown ? dayLabel(shown.date, { weekday: 'long', month: 'long', day: 'numeric' }) : undefined}
        className="sm:max-w-lg"
        footer={
          <>
            <button type="button" onClick={() => older && open(older)} disabled={!older}
              className="btn btn-secondary flex-1">
              <ChevronLeft size={16} aria-hidden /> Earlier
            </button>
            <button type="button" onClick={() => newer && open(newer)} disabled={!newer}
              className="btn btn-secondary flex-1">
              Later <ChevronRight size={16} aria-hidden />
            </button>
          </>
        }
      >
        {shown && (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="surface-inset p-4 text-center">
                <p className={cn('text-3xl font-bold tabular-nums', scoreColor(num(shown.identity_score)))}>
                  {num(shown.identity_score)}%
                </p>
                <p className="mt-1 text-xs text-muted-foreground">Identity score</p>
              </div>
              <div className="surface-inset p-4 text-center">
                <p className={cn('text-3xl font-bold tabular-nums',
                  num(shown.todays_pull_days) >= 0 ? 'text-emerald-400' : 'text-red-400')}>
                  {num(shown.todays_pull_days) >= 0 ? '+' : ''}{num(shown.todays_pull_days).toFixed(1)}d
                </p>
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {num(shown.todays_pull_days) >= 0 ? 'Days closer' : 'Days further'}
                </p>
              </div>
            </div>

            <dl className="surface-inset divide-y divide-white/[0.06] overflow-hidden">
              {detailRows.map((r) => (
                <div key={r.label} className="flex min-h-[46px] items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <dt className="text-muted-foreground">{r.label}</dt>
                  <dd className={cn('min-w-0 truncate text-right font-medium tabular-nums text-foreground', r.className)}>
                    {r.value}
                  </dd>
                </div>
              ))}
            </dl>

            {shown.reflection_text?.trim() && (
              <section>
                <h3 className="section-header mb-2 px-1">Reflection</h3>
                <p className="selectable whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground">
                  {shown.reflection_text}
                </p>
              </section>
            )}

            {shown.photo_urls?.length > 0 && (
              <section>
                <h3 className="section-header mb-2 px-1">Photo proof</h3>
                <div className="grid grid-cols-2 gap-2">
                  {shown.photo_urls.map((url, i) => (
                    <a key={`${i}-${url}`} href={url} target="_blank" rel="noopener noreferrer"
                      aria-label={`Open photo ${i + 1} at full size`}
                      className="pressable block overflow-hidden rounded-xl border border-white/10 bg-white/5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={url} alt={`Proof ${i + 1}`} loading="lazy" decoding="async"
                        className="aspect-[4/3] w-full object-cover" />
                    </a>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </Sheet>
    </div>
  )
}
