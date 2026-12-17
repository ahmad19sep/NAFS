'use client'

import { aiModelLabel } from '@/lib/ai-model-label'

import { useCallback, useState, type PointerEvent as ReactPointerEvent } from 'react'
import Link from 'next/link'
import {
  ChevronLeft, ChevronRight, Printer, ExternalLink, FileText,
  Sparkles, Loader2, RefreshCw, Share2,
} from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import { cn } from '@/lib/utils'
import ShareCardSheet from '../profile/_components/ShareCardSheet'
import type { ShareCardSpec } from '../profile/_lib/share-card'
import {
  prettyDate,
  type ReportData, type ReportPeriod, type AreaComparison, type Severity,
} from '@/lib/report'
import { reportToHtml, reportFileName, type ReportReview } from '@/lib/report-html'
import RichText from '@/components/RichText'

// Roles validated against the navy card surface (#132B41):
//   now  #6EC5D8  7.34:1   teal, this period
//   prev #2C6E7F  2.51:1   same hue, dark step (ordinal floor 2:1)
//   accent #C9A227 5.99:1  emphasis, always directly labelled
//   up   #3fca3f  6.71:1   down #f08a8a  6.01:1   (delta text)
const NOW = '#6EC5D8'
const PREV = '#2C6E7F'
const ACCENT = '#C9A227'
const TRACK = 'rgba(255,255,255,0.10)'

const SEVERITY_ICON: Record<Severity, string> = { critical: '●', serious: '▲', warning: '■' }
const SEVERITY_CHIP: Record<Severity, string> = {
  critical: 'bg-[#d03b3b]/20 text-red-100',
  serious: 'bg-[#ec835a]/20 text-orange-100',
  warning: 'bg-[#fab219]/20 text-amber-100',
}
const SEVERITY_EDGE: Record<Severity, string> = {
  critical: 'border-l-[#d03b3b]',
  serious: 'border-l-[#ec835a]',
  warning: 'border-l-[#fab219]',
}

function clamp(n: number) { return Math.max(0, Math.min(100, n)) }

// ─── Pieces ───────────────────────────────────────────────────────────────────

function Card({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="nafs-card mb-4 break-inside-avoid p-4 md:mb-5 md:p-5">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="section-title min-w-0 truncate">{title}</h2>
        {note && <span className="flex-shrink-0 text-[11px] tabular-nums text-muted-foreground">{note}</span>}
      </div>
      {children}
    </section>
  )
}

/** Signed change — arrow plus sign, so direction never rests on colour alone. */
function Delta({ value, unit = 'pts' }: { value: number | null; unit?: string }) {
  if (value == null) return <span className="text-muted-foreground">—</span>
  if (value === 0) return <span className="text-muted-foreground tabular-nums">▬ 0</span>
  const up = value > 0
  return (
    <span
      className="whitespace-nowrap font-semibold tabular-nums"
      style={{ color: up ? '#3fca3f' : '#f08a8a' }}
    >
      {up ? '▲' : '▼'} {up ? '+' : ''}{value}{unit ? ` ${unit}` : ''}
    </span>
  )
}

/** One ratio against a limit. One hue — never a value ramp. */
function Meter({ label, right, pct }: { label: string; right: string; pct: number }) {
  return (
    <div className="mb-3 last:mb-0">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[13px] text-foreground">{label}</span>
        <span className="flex-shrink-0 text-[11px] tabular-nums text-muted-foreground">{right}</span>
      </div>
      <div className="h-1.5 rounded-full" style={{ background: TRACK }}>
        <div className="h-full rounded-full" style={{ width: `${clamp(pct)}%`, background: NOW }} />
      </div>
    </div>
  )
}

/** Before → after for one area. Two shades of one hue, 2px surface ring on the dots. */
function Dumbbell({ row }: { row: AreaComparison }) {
  const now = row.current ?? 0
  const prev = row.previous
  const lo = prev == null ? now : Math.min(now, prev)
  const hi = prev == null ? now : Math.max(now, prev)
  return (
    <div className="relative h-3 w-full">
      <div className="absolute left-0 right-0 top-[5px] h-0.5 rounded" style={{ background: TRACK }} />
      {prev != null && (
        <div
          className="absolute top-[5px] h-0.5 rounded"
          style={{ left: `${clamp(lo)}%`, width: `${clamp(hi - lo)}%`, background: PREV }}
        />
      )}
      {prev != null && (
        <span
          className="absolute top-0.5 -ml-1 h-2 w-2 rounded-full ring-2 ring-[#0B1A2B]"
          style={{ left: `${clamp(prev)}%`, background: PREV }}
        />
      )}
      <span
        className="absolute top-0.5 -ml-1 h-2 w-2 rounded-full ring-2 ring-[#0B1A2B]"
        style={{ left: `${clamp(now)}%`, background: NOW }}
      />
    </div>
  )
}

// ─── Screen ───────────────────────────────────────────────────────────────────

interface Props {
  report: ReportData
  /** The coach's written read of this period, if one has been written. */
  initialReview: ReportReview | null
  /** Which model writes it right now. From the server, so it is true. */
  deepModel: 'gemini' | 'anthropic' | 'cloudflare'
}

export default function ReportsClient({ report: d, initialReview, deepModel }: Props) {
  const [printing, setPrinting] = useState(false)
  const unit = d.period === 'weekly' ? 'week' : 'month'

  // The read travels into the printout, so it has to live here rather than
  // inside the card — print() reads it at the moment the user prints.
  const [review, setReview] = useState<ReportReview | null>(initialReview)
  const [writing, setWriting] = useState(false)
  const [reviewNote, setReviewNote] = useState<string | null>(null)
  const [reviewError, setReviewError] = useState<string | null>(null)

  // Day under the finger / pointer on the daily chart.
  const [activeDate, setActiveDate] = useState<string | null>(null)
  const activeDay = activeDate ? d.days.find((x) => x.date === activeDate) ?? null : null

  function pickDay(e: ReactPointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    if (box.width <= 0 || d.days.length === 0) return
    const i = Math.floor(((e.clientX - box.left) / box.width) * d.days.length)
    setActiveDate(d.days[Math.min(d.days.length - 1, Math.max(0, i))].date)
  }

  // Share card for this period
  const [share, setShare] = useState<{ spec: ShareCardSpec; text: string; fileName: string } | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  const closeShare = useCallback(() => setShareOpen(false), [])

  function openShare() {
    const delta = d.score_delta
    const caption = delta == null
      ? undefined
      : delta === 0
        ? `Level with last ${unit}.`
        : `${delta > 0 ? 'Up' : 'Down'} ${Math.abs(delta)} pts on last ${unit}.`
    const kind = d.period === 'weekly' ? 'Weekly' : 'Monthly'
    const spec: ShareCardSpec = {
      name: d.user.name?.trim() || 'My NAFS',
      subtitle: d.label,
      eyebrow: `${kind} report`,
      hero: { kind: 'number', value: String(d.avg_score), unit: '%', label: 'Average daily score' },
      caption,
      stats: [
        { label: 'Days logged', value: `${d.days_logged}/${d.days_elapsed}` },
        { label: 'Strong days', value: String(d.strong_days) },
        { label: 'Best streak', value: `${d.best_streak}d` },
      ],
      chart: d.days.length > 0 ? {
        title: 'Daily score',
        note: d.best_day ? `Best ${d.best_day.weekday} ${d.best_day.score}%` : undefined,
        bars: d.days.map((day) => ({
          pct: day.logged ? day.score : null,
          label: d.period === 'weekly' ? day.weekday.slice(0, 1) : undefined,
          accent: day.logged && day.date === d.best_day?.date,
        })),
      } : undefined,
      dateLabel: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
    }
    const text =
      `NAFS ${kind.toLowerCase()} report · ${d.label}\n\n` +
      `Average daily score · ${d.avg_score}%\n` +
      (caption ? `${caption}\n` : '') +
      `Days logged · ${d.days_logged}/${d.days_elapsed}\n` +
      `Strong days · ${d.strong_days}\n` +
      `Best streak · ${d.best_streak}d`
    setShare({ spec, text, fileName: `nafs-${d.period}-report-${d.start}` })
    setShareOpen(true)
  }

  async function writeReview() {
    if (writing) return
    setWriting(true); setReviewError(null); setReviewNote(null)
    try {
      const res = await fetch('/api/ai/report-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ period: d.period, offset: d.offset }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.review) throw new Error(data?.error || 'The read could not be written right now.')
      setReview(data.review)
      const notes: string[] = []
      if (data.fellBack) {
        notes.push(`Written by the free model — Claude did not answer. ${data.fellBackReason ?? ''}`.trim())
      }
      if (data.saved === false && data.hint) notes.push(data.hint)
      if (notes.length) setReviewNote(notes.join(' '))
    } catch (e: any) {
      setReviewError(e?.message || 'The read could not be written right now.')
    } finally {
      setWriting(false)
    }
  }

  function href(period: ReportPeriod, offset: number) {
    return `/reports?period=${period}&offset=${Math.max(0, offset)}`
  }

  /** Render the printable document into a hidden iframe and open the print dialog. */
  function print() {
    setPrinting(true)
    const frame = document.createElement('iframe')
    frame.setAttribute('aria-hidden', 'true')
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
    // onload before srcdoc, and before the frame is in the DOM, so the event
    // can never fire ahead of the handler being attached
    frame.onload = () => {
      try {
        frame.contentWindow?.focus()
        frame.contentWindow?.print()
      } catch {
        openPrintable()
      } finally {
        setPrinting(false)
        setTimeout(() => frame.remove(), 60_000)
      }
    }
    frame.srcdoc = reportToHtml(d, { review })
    document.body.appendChild(frame)
    // never leave the button stuck on "Preparing…" if load never fires
    setTimeout(() => setPrinting(false), 8_000)
  }

  /**
   * Fallback for webviews where window.print() is a no-op, and for iOS
   * standalone PWAs where printing an iframe is unreliable: open the report as
   * its own page, where the system Share → Print always works.
   */
  function openPrintable() {
    const blob = new Blob([reportToHtml(d, { autoPrint: true, review })], { type: 'text/html' })
    const url = URL.createObjectURL(blob)
    const w = window.open(url, '_blank')
    if (!w) {
      const a = document.createElement('a')
      a.href = url
      a.download = `${reportFileName(d)}.html`
      a.click()
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }

  const pctRows = d.comparison.filter((c) => c.unit === '%')
  const countRows = d.comparison.filter((c) => c.unit !== '%')

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="Reports"
        subtitle="Your week and month, in detail"
        backHref="/dashboard"
        actions={d.days_logged > 0 ? (
          <button type="button" onClick={openShare} aria-label={`Share this ${unit} as an image`}
            className="icon-btn icon-btn-solid">
            <Share2 size={18} aria-hidden />
          </button>
        ) : undefined}
      />

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        {/* Weekly / monthly */}
        <nav className="segmented md:w-64" aria-label="Report period">
          {(['weekly', 'monthly'] as ReportPeriod[]).map((p) => (
            <Link key={p} href={href(p, 0)} scroll={false}
              aria-current={d.period === p ? 'page' : undefined}
              className={cn('segmented-item min-h-[40px] capitalize', d.period === p && 'active')}>
              {p}
            </Link>
          ))}
        </nav>

        {/* Period stepper */}
        <div className="flex items-center justify-between gap-2 md:justify-end">
          <Link href={href(d.period, d.offset + 1)} scroll={false}
            aria-label={`Previous ${unit}`} className="icon-btn icon-btn-solid">
            <ChevronLeft size={18} aria-hidden />
          </Link>
          <div className="min-w-0 text-center md:min-w-[11rem]">
            <p className="truncate text-[15px] font-semibold text-foreground">{d.label}</p>
            <p className="text-xs text-muted-foreground">
              {d.offset === 0 ? `This ${unit}` : d.offset === 1 ? `Last ${unit}` : `${d.offset} ${unit}s ago`}
              {d.offset > 1 && (
                <>
                  {' · '}
                  <Link href={href(d.period, 0)} scroll={false}
                    className="relative font-semibold text-gold underline-offset-2 after:absolute after:-inset-x-3 after:-inset-y-3.5 after:content-[''] hover:underline">
                    Back to now
                  </Link>
                </>
              )}
            </p>
          </div>
          {d.offset === 0 ? (
            <span className="icon-btn icon-btn-solid opacity-30" aria-hidden>
              <ChevronRight size={18} />
            </span>
          ) : (
            <Link href={href(d.period, d.offset - 1)} scroll={false}
              aria-label={`Next ${unit}`} className="icon-btn icon-btn-solid">
              <ChevronRight size={18} aria-hidden />
            </Link>
          )}
        </div>
      </div>

      <div className={cn('grid grid-cols-1 items-start gap-4 md:gap-5', d.days_logged > 0 && 'lg:grid-cols-2')}>
      {/* Hero — the one number the report leads with */}
      <div className="nafs-card border-l-2 p-5" style={{ borderLeftColor: NOW }}>
        <p className="section-header">
          Average daily score
        </p>
        <div className="mt-1 flex flex-wrap items-end gap-x-3 gap-y-1">
          <span className="text-[52px] font-extrabold leading-none tracking-tight tabular-nums" style={{ color: NOW }}>
            {d.avg_score}<span className="text-2xl font-bold">%</span>
          </span>
          <div className="pb-1.5 text-xs">
            {d.score_delta == null ? (
              <span className="text-muted-foreground">No previous {unit} yet</span>
            ) : (
              <>
                <Delta value={d.score_delta} />
                <span className="ml-1 text-muted-foreground">
                  vs {d.prev_avg_score}% last {unit}
                </span>
              </>
            )}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2">
          {[
            [`${d.days_logged}/${d.days_elapsed}`, 'Logged'],
            [`${d.strong_days}`, 'Strong'],
            [`${d.best_streak}d`, 'Best run'],
          ].map(([v, l]) => (
            <div key={l} className="stat-tile items-center px-1.5 text-center">
              <span className="stat-value">{v}</span>
              <span className="stat-label">{l}</span>
            </div>
          ))}
        </div>
      </div>

      {/* The coach's read — explains the period in words, and prints with it */}
      {d.days_logged > 0 && (
        <div className="nafs-card flex flex-col p-4 md:p-5">
          <div className="mb-1 flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-3">
              <span className="icon-tile icon-tile-gold">
                <Sparkles size={18} aria-hidden />
              </span>
              <div className="min-w-0">
                <h2 className="section-title">The coach&apos;s read</h2>
                <p className="text-[11px] text-muted-foreground">
                  Written by {aiModelLabel(review?.model_used, deepModel)} · prints with the report
                </p>
              </div>
            </div>
            {review && (
              <span className="flex-shrink-0 text-[11px] text-muted-foreground">
                {prettyDate(review.generated_at.slice(0, 10))}
              </span>
            )}
          </div>

          {review ? (
            <>
              <div className="mt-3 break-words text-sm leading-relaxed text-foreground/90">
                <RichText text={review.content_md} />
              </div>
              <p className="mt-3 border-t border-white/10 pt-2 text-[11px] leading-relaxed text-muted-foreground">
                One reading of the numbers. The cards below are the record — trust a figure
                there over a figure here.
              </p>
            </>
          ) : (
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              Six short sections in plain words: how the {unit} went, what improved, where you
              need to improve, the pattern underneath, three things to do next {unit}, and one
              question. It is written once and saved, so the printout carries it.
            </p>
          )}

          {reviewNote && <div className="notice mt-3 text-xs">{reviewNote}</div>}
          {reviewError && <div className="notice notice-error mt-3" role="alert">{reviewError}</div>}

          {writing && !review && (
            <div className="mt-3 space-y-2" aria-hidden>
              <div className="skeleton h-3 w-full" />
              <div className="skeleton h-3 w-11/12 opacity-70" />
              <div className="skeleton h-3 w-2/3 opacity-70" />
            </div>
          )}

          <button type="button" onClick={writeReview} disabled={writing} aria-busy={writing}
            className="btn btn-teal btn-block mt-4 lg:mt-auto">
            {writing
              ? <><Loader2 size={16} className="animate-spin" aria-hidden /> Reading your {unit}…</>
              : review
                ? <><RefreshCw size={16} aria-hidden /> Write it again</>
                : <><Sparkles size={16} aria-hidden /> Write the read</>}
          </button>
        </div>
      )}
      </div>

      {/* Detail cards flow into two columns from tablet up */}
      <div className="md:columns-2 md:gap-5 [&>*:last-child]:mb-0">

      {/* Progress vs last period */}
      {d.comparison.length > 0 && (
        <Card title={`Progress vs last ${unit}`} note={d.previousLabel}>
          <div className="mb-3 flex items-center gap-3 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ background: PREV }} /> Last {unit}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ background: NOW }} /> This {unit}
            </span>
            <span className="ml-auto">0–100%</span>
          </div>

          {pctRows.map((c) => (
            <div key={c.key} className="mb-3">
              <div className="mb-1 flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-[13px] text-foreground">
                  {c.emoji} {c.label}
                </span>
                <span className="flex-shrink-0 text-[11px] tabular-nums">
                  <span className="font-semibold text-foreground">{c.current == null ? '—' : `${c.current}%`}</span>
                  <span className="ml-2"><Delta value={c.delta} /></span>
                </span>
              </div>
              <Dumbbell row={c} />
              <p className="mt-0.5 text-[11px] text-muted-foreground">{c.detail}</p>
            </div>
          ))}

          {countRows.map((c) => (
            <div key={c.key} className="mb-1 flex items-baseline justify-between gap-2 border-t border-white/10 pt-2">
              <span className="min-w-0 truncate text-[13px] text-foreground">{c.emoji} {c.label}</span>
              <span className="flex-shrink-0 text-[11px] tabular-nums">
                <span className="font-semibold text-foreground">{c.current ?? 0}</span>
                <span className="ml-2"><Delta value={c.delta} unit="pages" /></span>
              </span>
            </div>
          ))}

          <p className="mt-2 border-t border-white/10 pt-2 text-[11px] leading-relaxed text-muted-foreground">
            Every area is measured against all {d.days_elapsed} elapsed days, so a day you
            did not log counts against it.
          </p>
        </Card>
      )}

      {/* Where to improve */}
      {d.focus.length > 0 && (
        <Card title="Where to improve next" note={`${d.focus.length} ranked`}>
          <ol className="space-y-2.5">
            {d.focus.map((f, i) => (
              <li key={f.key}
                className={cn('rounded-xl border border-white/10 border-l-2 bg-white/[0.03] p-3', SEVERITY_EDGE[f.severity])}>
                <div className="flex items-center gap-2">
                  <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-white/10 text-[11px] font-bold text-foreground">
                    {i + 1}
                  </span>
                  <span className="flex-1 truncate text-sm font-semibold text-foreground">
                    {f.emoji} {f.title}
                  </span>
                  <span className={cn('flex-shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide', SEVERITY_CHIP[f.severity])}>
                    {SEVERITY_ICON[f.severity]} {f.severityLabel}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                  {f.area} · <span className="font-semibold text-foreground/80">{f.stat}</span>
                  {f.delta != null && f.delta !== 0 && <> · <Delta value={f.delta} /></>}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-foreground/80">{f.why}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  <span className="font-semibold text-foreground/70">Do this:</span> {f.action}
                </p>
              </li>
            ))}
          </ol>
        </Card>
      )}

      {/* Wins */}
      {d.wins.length > 0 && (
        <Card title="What went well">
          {d.wins.map((w) => (
            <div key={w.key} className="flex items-baseline gap-2 border-b border-white/5 py-1.5 last:border-b-0">
              <span style={{ color: '#3fca3f' }} className="font-bold">▲</span>
              <span className="flex-1 text-xs text-foreground">{w.emoji} {w.label}</span>
              <span className="text-[11px] font-semibold tabular-nums" style={{ color: '#3fca3f' }}>
                +{w.delta}{w.unit === 'pages' ? ' pages' : ' pts'}
              </span>
            </div>
          ))}
        </Card>
      )}

      {/* Daily score — one series, emphasis on the extremes */}
      {d.days.length > 0 && (
        <Card title="Daily score" note={`${d.strong_days} strong · ${d.weak_days} weak`}>
          {/* Drag or hover across the bars to read any day. pan-y keeps the
              page scrolling vertically from here. */}
          <div
            className="relative flex h-28 cursor-crosshair items-end gap-[3px] border-b border-white/15"
            style={{ touchAction: 'pan-y' }}
            data-no-ptr
            role="img"
            aria-label={`Daily scores from ${prettyDate(d.days[0].date)} to ${prettyDate(d.days[d.days.length - 1].date)}, average ${d.avg_score}%`}
            onPointerDown={pickDay}
            onPointerMove={(e) => { if (e.pointerType === 'mouse' || e.buttons > 0 || e.pressure > 0) pickDay(e) }}
            onPointerLeave={(e) => { if (e.pointerType === 'mouse') setActiveDate(null) }}
          >
            {d.avg_score > 0 && (
              <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-white/20"
                style={{ bottom: `${clamp(d.avg_score)}%` }}>
                <span className="absolute right-0 -top-3.5 rounded bg-background px-1 text-[10px] tabular-nums text-muted-foreground">
                  avg {d.avg_score}%
                </span>
              </div>
            )}
            {d.days.map((day) => {
              const emph = day.logged && (day.date === d.best_day?.date || day.date === d.worst_day?.date)
              const dim = activeDay != null && activeDay.date !== day.date
              return (
                <div key={day.date} className="flex h-full flex-1 flex-col justify-end">
                  <div className="rounded-t transition-opacity duration-150"
                    style={{
                      height: `${Math.max(2, clamp(day.score))}%`,
                      background: day.logged ? (emph ? ACCENT : NOW) : TRACK,
                      opacity: dim ? 0.4 : 1,
                    }} />
                </div>
              )
            })}
          </div>
          <div className="mt-1.5 flex min-h-[18px] items-center justify-between gap-2 text-[11px] tabular-nums text-muted-foreground" aria-live="polite">
            {activeDay ? (
              <>
                <span className="font-semibold text-foreground">
                  {activeDay.weekday} {prettyDate(activeDay.date)}
                </span>
                <span className="font-semibold" style={{ color: activeDay.logged ? NOW : undefined }}>
                  {activeDay.logged ? `${activeDay.score}%` : 'Not logged'}
                </span>
              </>
            ) : (
              <>
                <span>{prettyDate(d.days[0].date)}</span>
                {d.best_day && d.worst_day && (
                  <span className="min-w-0 truncate" style={{ color: ACCENT }}>
                    best {d.best_day.weekday} {d.best_day.score}% · low {d.worst_day.weekday} {d.worst_day.score}%
                  </span>
                )}
                <span>{prettyDate(d.days[d.days.length - 1].date)}</span>
              </>
            )}
          </div>
        </Card>
      )}

      {/* Insights */}
      <Card title="What the numbers say">
        <ul className="space-y-2">
          {d.insights.map((line, i) => (
            <li key={i} className="flex gap-2 text-[13px] leading-relaxed text-foreground/85">
              <span className="text-gold">•</span><span>{line}</span>
            </li>
          ))}
        </ul>
      </Card>

      {/* Salah */}
      {d.deenEnabled && d.prayers_possible > 0 && (
        <Card title="Salah" note={`${d.prayer_points}/${d.prayer_points_max} quality pts`}>
          {d.prayer_breakdown.map((p) => (
            <Meter key={p.key} label={p.label}
              right={`${p.prayed}/${d.days_elapsed}${p.jamat ? ` · ${p.jamat} jamaat` : ''}`}
              pct={p.pct} />
          ))}
          {d.extra_prayers.length > 0 && (
            <div className="mt-3 border-t border-white/10 pt-3">
              <p className="mb-2 text-[11px] uppercase tracking-wider text-muted-foreground">Extra / nafl</p>
              {d.extra_prayers.map((x) => (
                <Meter key={x.name} label={x.name} right={`${x.done}/${x.days}`} pct={x.pct} />
              ))}
            </div>
          )}
          {d.quran_pages > 0 && (
            <p className="mt-1 text-[11px] text-muted-foreground">
              Quran {d.quran_pages} pages over {d.quran_days} days
              {d.quran_surahs.length > 0 && ` — ${d.quran_surahs.slice(0, 4).join(', ')}`}
            </p>
          )}
        </Card>
      )}

      {/* Habits */}
      {d.habits.length > 0 && (
        <Card title="Habits" note={`${d.habit_completion_pct}% overall`}>
          {d.habits.map((h) => (
            <Meter key={h.id} label={`${h.emoji} ${h.name}`}
              right={`${h.done_days}/${h.scheduled_days} · best run ${h.best_run}d`} pct={h.pct} />
          ))}
        </Card>
      )}

      {/* Tasks */}
      {d.tasks_total > 0 && (
        <Card title="Tasks" note={`${d.tasks_pct}% completed`}>
          {d.tasks.map((t) => (
            <Meter key={t.type} label={t.type.charAt(0).toUpperCase() + t.type.slice(1)}
              right={`${t.completed}/${t.total}`} pct={t.pct} />
          ))}
          {d.missed_tasks.length > 0 && (
            <div className="mt-2 border-t border-white/10 pt-2">
              <p className="mb-1.5 text-[11px] text-muted-foreground">Unfinished ({d.missed_tasks.length})</p>
              {d.missed_tasks.slice(0, 6).map((t, i) => (
                <p key={i} className="mb-1 truncate text-[11px] text-foreground/70">
                  • {t.title} <span className="text-muted-foreground">— {prettyDate(t.date)}</span>
                </p>
              ))}
              {d.missed_tasks.length > 6 && (
                <p className="text-[11px] text-muted-foreground">+{d.missed_tasks.length - 6} more in the printout</p>
              )}
            </div>
          )}
        </Card>
      )}

      {/* Challenges */}
      {d.challenges.length > 0 && (
        <Card title="Challenges">
          {d.challenges.map((c) => (
            <Meter key={c.id} label={`${c.emoji} ${c.title}`}
              right={`${c.checkins}/${c.possible_days} · day ${c.day_of}/${c.duration_days}`} pct={c.pct} />
          ))}
        </Card>
      )}

      {/* Goals */}
      {d.goals.length > 0 && (
        <Card title="Goals">
          {d.goals.map((g) => (
            <Meter key={g.id} label={`${g.emoji} ${g.title}`}
              right={g.milestones_total
                ? `${g.progress_pct}% · ${g.milestones_done}/${g.milestones_total} milestones`
                : `${g.progress_pct}%`}
              pct={g.progress_pct} />
          ))}
        </Card>
      )}

      {/* Health */}
      {d.health.days_logged > 0 && (
        <Card title="Health" note={`${d.health.days_logged} days logged`}>
          <div className="grid grid-cols-3 gap-2">
            {[
              ['Avg sleep', d.health.avg_sleep == null ? '—' : `${d.health.avg_sleep}h`, ''],
              ['Avg steps', d.health.avg_steps == null ? '—' : Math.round(d.health.avg_steps).toLocaleString('en-US'), ''],
              ['Exercise', `${d.health.exercise_days}d`, `${d.health.exercise_minutes} min`],
              ['Avg water', d.health.avg_water == null ? '—' : String(d.health.avg_water), 'glasses/day'],
              ['Avg mood', d.health.avg_mood == null ? '—' : `${d.health.avg_mood}/10`, ''],
              ['Weight', d.health.weight_end == null ? '—' : `${d.health.weight_end}kg`,
                d.health.weight_change == null ? '' : `${d.health.weight_change > 0 ? '+' : ''}${d.health.weight_change} kg`],
            ].map(([label, value, sub]) => (
              <div key={label} className="surface-inset min-w-0 p-2.5 text-center">
                <p className="truncate text-base font-bold leading-tight tabular-nums text-foreground">{value}</p>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
                {sub && <p className="text-[10px] text-muted-foreground/70">{sub}</p>}
              </div>
            ))}
          </div>
          {d.health.metrics.length > 0 && (
            <div className="mt-3 border-t border-white/10 pt-3">
              <p className="mb-2 text-[11px] uppercase tracking-wider text-muted-foreground">Your metrics</p>
              {d.health.metrics.map((m) => (
                <Meter key={m.id} label={`${m.emoji} ${m.name}`} right={`${m.done}/${m.days}`} pct={m.pct} />
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Weekday pattern */}
      {d.weekday_avgs.length >= 2 && (
        <Card title="Weekday pattern">
          {d.weekday_avgs.map((w) => (
            <Meter key={w.weekday} label={w.weekday} right={`${w.avg}%`} pct={w.avg} />
          ))}
        </Card>
      )}

      {/* Reflections */}
      {d.reflections.length > 0 && (
        <Card title="Your reflections" note={`${d.reflections.length} entries`}>
          {d.reflections.slice(0, 5).map((r) => (
            <div key={r.date} className="mb-3 border-l-2 border-white/15 pl-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: NOW }}>
                {prettyDate(r.date, { weekday: 'short', day: 'numeric', month: 'short' })}
              </p>
              {r.text && <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground/80">{r.text}</p>}
              {r.verdict && <p className="mt-1 text-[11px] text-muted-foreground"><strong>NAFS:</strong> {r.verdict}</p>}
            </div>
          ))}
          {d.reflections.length > 5 && (
            <p className="text-[11px] text-muted-foreground">+{d.reflections.length - 5} more in the printout</p>
          )}
        </Card>
      )}

      </div>

      {/* Empty state */}
      {d.days_logged === 0 && (
        <EmptyState
          icon={<FileText size={24} />}
          title="Nothing logged yet"
          description={<>Log prayers, habits or tasks and this {unit}&apos;s report will fill in.</>}
        />
      )}

      <p className="text-center text-xs leading-relaxed text-muted-foreground">
        The printout adds the full day-by-day log and every reflection
        {review ? ", and opens with the coach's read" : ''}.
      </p>

      {/* Room for the fixed print bar so it never covers the last card */}
      <div className="h-14" aria-hidden />

      {/* Print bar — floats above the dock on phones, above the page edge on desktop */}
      <div className="pointer-events-none fixed bottom-dock left-sidebar right-0 z-30 px-4 md:px-6">
        <div className="pointer-events-auto mx-auto flex max-w-xl gap-2 rounded-2xl border border-white/10 bg-popover p-2 shadow-[0_10px_30px_rgba(0,0,0,0.45)]">
          <button type="button" onClick={print} disabled={printing} aria-busy={printing}
            className="btn btn-gold min-w-0 flex-1">
            {printing ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Printer size={16} aria-hidden />}
            <span className="truncate">{printing ? 'Preparing…' : 'Print / Save as PDF'}</span>
          </button>
          <button type="button" onClick={openPrintable} title="Open the printable page in a new tab"
            aria-label="Open the printable page in a new tab"
            className="icon-btn icon-btn-solid">
            <ExternalLink size={18} aria-hidden />
          </button>
        </div>
      </div>

      <ShareCardSheet
        open={shareOpen}
        onClose={closeShare}
        spec={share?.spec ?? null}
        title={`Share this ${unit}`}
        fileName={share?.fileName ?? 'nafs-report'}
        text={share?.text ?? ''}
      />
    </div>
  )
}
