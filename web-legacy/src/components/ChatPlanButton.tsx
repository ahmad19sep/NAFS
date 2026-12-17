'use client'

import { useState } from 'react'
import { ClipboardList, Loader2, X } from 'lucide-react'
import PlanSteps from '@/components/PlanSteps'
import type { RecoveryPlan } from '@/lib/plan'

/**
 * "Build a plan from this" — turns the conversation into something real.
 *
 * The coach chat listens and works the problem out with you. This is the step
 * after: it sends the whole conversation to the deep path, where a stronger
 * model reads what was actually said and proposes concrete tasks, habits and
 * challenges. Nothing is created until the user ticks and confirms.
 *
 * It sits under the chat rather than firing on its own, because it is a paid
 * call and because a plan built before the user has finished explaining is a
 * plan for the wrong problem.
 */

interface Msg { role: 'user' | 'assistant'; content: string }

interface Props {
  messages: Msg[]
  /** Called after steps are created, so the page can refresh. */
  onCreated?: () => void
  onNavigate?: () => void
  /** Tighter spacing for the floating bubble. */
  compact?: boolean
}

export default function ChatPlanButton({ messages, onCreated, onNavigate, compact }: Props) {
  const [plan, setPlan] = useState<RecoveryPlan | null>(null)
  const [dropped, setDropped] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  // Nothing to plan from until the user has actually said something.
  const said = messages.filter((m) => m.role === 'user').length
  if (said === 0) return null

  async function build() {
    if (busy) return
    setBusy(true); setError(null); setNote(null)
    try {
      const res = await fetch('/api/ai/plan-from-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: messages.slice(-12) }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.recovery) throw new Error(data?.error || 'Could not build a plan from this yet.')
      setPlan(data.recovery)
      setDropped(Number(data.dropped) || 0)
      if (data.fellBack) {
        setNote(`Built by the free model — Claude did not answer. ${data.fellBackReason ?? ''}`.trim())
      }
    } catch (e: any) {
      setError(e?.message || 'Could not build a plan from this yet.')
    } finally {
      setBusy(false)
    }
  }

  if (plan) {
    return (
      <div className={compact ? 'space-y-2' : 'space-y-3'}>
        <div className="flex items-center justify-between gap-2">
          <p className="section-header text-gold">Proposed plan</p>
          <button type="button" onClick={() => setPlan(null)} aria-label="Dismiss the plan"
            className="icon-btn -my-1.5 -mr-2">
            <X size={18} aria-hidden />
          </button>
        </div>
        {note && <p className="text-xs leading-snug text-muted-foreground">{note}</p>}
        <PlanSteps plan={plan} dropped={dropped} showHeader
          onCreated={onCreated} onNavigate={onNavigate}
          onDiscard={() => setPlan(null)} discardLabel="Discard" />
      </div>
    )
  }

  return (
    <div>
      <button type="button" onClick={build} disabled={busy} aria-busy={busy}
        className="btn btn-block border border-gold/30 bg-gold/10 text-gold active:bg-gold/20">
        {busy
          ? <><Loader2 size={16} className="animate-spin" aria-hidden /> Working out a plan…</>
          : <><ClipboardList size={16} aria-hidden /> Build a plan from this</>}
      </button>
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>
  )
}
