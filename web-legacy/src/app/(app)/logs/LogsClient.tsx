'use client'

import { useMemo, useState } from 'react'
import { ChevronLeft, Camera, Moon, Zap, NotebookText } from 'lucide-react'
import { cn } from '@/lib/utils'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import { formatDate, getMoodEmoji, scoreColor, formatPullDays } from '@/lib/utils'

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
  { key: 'photos', label: 'Photos' },
  { key: 'high', label: 'High score' },
  { key: 'low', label: 'Low score' },
]

function getPrayerSummary(prayers: any): string {
  if (!prayers) return '0/5'
  const done = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'].filter((n) => prayers[n]?.completed).length
  return `${done}/5`
}

export default function LogsClient({ logs }: Props) {
  const [filter, setFilter] = useState<Filter>('all')
  const [selectedLog, setSelectedLog] = useState<DailyLog | null>(null)

  const filtered = useMemo(() => logs.filter((l) => {
    if (filter === 'photos') return l.photo_urls?.length > 0
    if (filter === 'high') return l.identity_score >= 70
    if (filter === 'low') return l.identity_score < 40
    return true
  }), [logs, filter])

  if (selectedLog) {
    const rows: { label: string; value: React.ReactNode; className?: string }[] = [
      { label: 'Prayers', value: getPrayerSummary(selectedLog.prayers) },
      { label: 'Dream work', value: `${selectedLog.dream_work_hours}h` },
      { label: 'Weighted hours', value: selectedLog.weighted_hours_today.toFixed(1), className: 'font-bold text-gold' },
      {
        label: 'Screen time', value: `${selectedLog.screen_time_mins}m`,
        className: selectedLog.screen_time_mins > 120 ? 'text-red-400' : 'text-emerald-400',
      },
      { label: 'Mood', value: <>{getMoodEmoji(selectedLog.mood)} {selectedLog.mood}/10</> },
    ]
    if (selectedLog.sleep_start && selectedLog.sleep_end) {
      rows.push({ label: 'Sleep', value: `${selectedLog.sleep_start} → ${selectedLog.sleep_end}` })
    }

    return (
      <div className="page-shell page-stack anim-fade">
        <header className="page-header">
          <div className="flex min-w-0 items-center gap-1">
            <button type="button" onClick={() => setSelectedLog(null)} aria-label="Back to all logs"
              className="icon-btn -ml-2.5">
              <ChevronLeft size={22} aria-hidden />
            </button>
            <div className="min-w-0">
              <h1 className="page-title truncate">{formatDate(selectedLog.date)}</h1>
              <p className="page-subtitle truncate">Daily log</p>
            </div>
          </div>
        </header>

        <div className="page-grid-2">
          <div className="flex min-w-0 flex-col gap-4 md:gap-5">
            <div className="grid grid-cols-2 gap-3">
              <div className="nafs-card p-4 text-center">
                <p className={cn('text-3xl font-bold tabular-nums', scoreColor(selectedLog.identity_score))}>
                  {selectedLog.identity_score}%
                </p>
                <p className="mt-1 text-xs text-muted-foreground">Identity score</p>
              </div>
              <div className="nafs-card p-4 text-center">
                <p className={cn('text-3xl font-bold tabular-nums',
                  selectedLog.todays_pull_days >= 0 ? 'text-emerald-400' : 'text-red-400')}>
                  {selectedLog.todays_pull_days >= 0 ? '+' : ''}{selectedLog.todays_pull_days.toFixed(1)}d
                </p>
                <p className="mt-1 text-xs text-muted-foreground">Days pulled</p>
              </div>
            </div>

            <dl className="nafs-card list-group">
              {rows.map((r) => (
                <div key={r.label} className="flex min-h-[48px] items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <dt className="text-muted-foreground">{r.label}</dt>
                  <dd className={cn('min-w-0 truncate text-right font-medium tabular-nums text-foreground', r.className)}>
                    {r.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="flex min-w-0 flex-col gap-4 md:gap-5">
            {selectedLog.photo_urls?.length > 0 && (
              <section>
                <div className="section-row"><h2 className="section-header">Photo proof</h2></div>
                <div className="grid grid-cols-2 gap-2">
                  {selectedLog.photo_urls.map((url, i) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={i} src={url} alt={`Proof ${i + 1}`} loading="lazy" decoding="async"
                      className="aspect-[4/3] w-full rounded-xl border border-white/10 bg-white/5 object-cover" />
                  ))}
                </div>
              </section>
            )}

            {selectedLog.reflection_text && (
              <section className="nafs-card p-4">
                <h2 className="section-header mb-2">Reflection</h2>
                <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground">
                  {selectedLog.reflection_text}
                </p>
              </section>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="page-shell page-stack">
      <PageHeader title="Past Logs" subtitle={`${logs.length} days recorded`} />

      {/* Filter */}
      <div className="scroll-x -mx-4 flex gap-2 px-4 md:mx-0 md:px-0" role="group" aria-label="Filter logs">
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

      {/* Log list */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<NotebookText size={24} />}
          title={logs.length === 0 ? 'No logs yet' : 'No logs match this filter.'}
          description={logs.length === 0 ? 'Days you record will be listed here.' : undefined}
          action={logs.length > 0 && filter !== 'all'
            ? <button type="button" className="btn btn-secondary" onClick={() => setFilter('all')}>Show all</button>
            : undefined}
        />
      ) : (
        <div className="page-grid">
          {filtered.map((log) => (
            <button
              key={log.id}
              type="button"
              onClick={() => setSelectedLog(log)}
              className="nafs-card nafs-card-interactive w-full p-4 text-left"
            >
              <div className="mb-3 flex items-center justify-between gap-3">
                <p className="min-w-0 truncate text-[15px] font-semibold text-foreground">{formatDate(log.date)}</p>
                <div className="flex flex-shrink-0 items-center gap-2">
                  {log.photo_urls?.length > 0 && (
                    <Camera size={14} className="text-muted-foreground" aria-label="Has photos" />
                  )}
                  <span className={cn('text-base font-bold tabular-nums', scoreColor(log.identity_score))}>
                    {log.identity_score}%
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums text-muted-foreground">
                <span className="inline-flex items-center gap-1"><Moon size={12} aria-hidden /> {getPrayerSummary(log.prayers)}</span>
                <span className="inline-flex items-center gap-1"><Zap size={12} aria-hidden /> {log.weighted_hours_today.toFixed(1)} wh</span>
                <span className={log.todays_pull_days >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                  {formatPullDays(log.todays_pull_days)}
                </span>
                <span aria-hidden>{getMoodEmoji(log.mood)}</span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
