'use client'

import { useState } from 'react'
import { TrendingUp, Loader2, RefreshCw } from 'lucide-react'
import RichText from '@/components/RichText'
import { cn, timeAgo } from '@/lib/utils'
import { aiModelLabel } from '@/lib/ai-model-label'

/**
 * The growth review: what you are improving at, where you lack, the pattern
 * underneath, three rules for the week, one question.
 *
 * Runs on demand, not on a schedule — it is the one paid call in the app
 * when Claude is configured, so the user decides when to spend it. Once per
 * day; asking again the same day returns the morning's review. The card
 * says which model answered, honestly, including when Claude was set up but
 * unavailable and the free model stepped in.
 */

export interface GrowthReview {
  id: string
  content_md: string
  generated_at: string
  model_used?: string | null
}

interface Props {
  initial: GrowthReview | null
  /** Which model will answer right now. From the server, so it is true. */
  deepModel: 'gemini' | 'anthropic' | 'cloudflare'
  /** Outer spacing. Defaults to the bottom margin the coach screen expects. */
  className?: string
}

export default function GrowthReviewCard({ initial, deepModel, className = 'mb-6' }: Props) {
  const [review, setReview] = useState<GrowthReview | null>(initial)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  async function run() {
    if (running) return
    setRunning(true)
    setError(null)
    setNote(null)
    try {
      const res = await fetch('/api/ai/growth-review', { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.review) throw new Error(data?.error || 'The review could not be written right now.')
      setReview(data.review)
      if (data.cached) {
        setNote('Already reviewed today — this is today’s. Tomorrow brings a fresh one.')
      } else {
        const parts: string[] = []
        if (data.fellBack) {
          parts.push(`Written by the free model — Claude did not answer. ${data.fellBackReason ?? ''}`.trim())
        }
        if (data.saved === false && data.hint) parts.push(data.hint)
        if (parts.length) setNote(parts.join(' '))
      }
    } catch (e: any) {
      setError(e?.message || 'The review could not be written right now.')
    } finally {
      setRunning(false)
    }
  }

  const modelLine = `Written by ${aiModelLabel(review?.model_used, deepModel)} · once a day`

  return (
    <section className={cn('nafs-card p-4 sm:p-5', className)} aria-labelledby="growth-review-title" aria-busy={running}>
      <div className="flex items-center gap-3">
        <span className="icon-tile icon-tile-gold" aria-hidden>
          <TrendingUp size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="growth-review-title" className="section-title">Growth review</h2>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{modelLine}</p>
        </div>
        {review && (
          <span className="flex-shrink-0 self-start pt-0.5 text-xs tabular-nums text-muted-foreground">
            {timeAgo(review.generated_at)}
          </span>
        )}
      </div>

      <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">
        What you are improving at, where you lack, the pattern underneath, three rules
        for the week, and one question — from your last 30 days, this week against last,
        and this month against last.
      </p>

      {review ? (
        // The previous review stays readable (dimmed) while a new one is written.
        <div className={cn(
          'mt-4 break-words border-t border-white/[0.08] pt-4 text-[15px] leading-relaxed text-foreground transition-opacity',
          running && 'opacity-60',
        )}>
          <RichText text={review.content_md} />
        </div>
      ) : running ? (
        <div className="surface-inset mt-4 space-y-2.5 p-4" aria-hidden>
          <div className="skeleton h-3.5 w-1/3" />
          <div className="skeleton h-3 w-full opacity-70" />
          <div className="skeleton h-3 w-11/12 opacity-70" />
          <div className="skeleton h-3 w-2/3 opacity-70" />
        </div>
      ) : (
        <div className="surface-inset mt-4 px-4 py-5 text-center">
          <p className="text-sm font-medium text-foreground">No review yet.</p>
        </div>
      )}

      {note && <p className="field-hint mt-3" role="status">{note}</p>}
      {error && <div className="notice notice-error mt-3" role="alert">{error}</div>}

      <button type="button" onClick={run} disabled={running}
        className="btn btn-teal btn-block mt-4 min-h-[48px]">
        {running
          ? <><Loader2 size={16} className="animate-spin" aria-hidden /> Reading your month…</>
          : review
            ? <><RefreshCw size={16} aria-hidden /> Review again</>
            : <><TrendingUp size={16} aria-hidden /> Write my review</>}
      </button>
    </section>
  )
}
