'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  X, ListChecks, Repeat, Flame, Trophy, MoonStar, HeartPulse, Smartphone,
  Check, Loader2, Sparkles, ChevronRight, Lightbulb, Plus, type LucideIcon,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { cn, todayString, formatDate } from '@/lib/utils'
import EmptyState from '@/components/ui/EmptyState'
import { isHabitScheduledOn } from '@/lib/history'
import { describeProposal, proposalToCreateBody, type PlanProposal } from '@/lib/plan'

/** Opaque, unique per confirmation, so a retried confirm cannot create twice. */
function newRequestId(): string {
  return globalThis.crypto?.randomUUID?.()
    ?? `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock'
import { useDeenEnabled } from '@/hooks/useDeenEnabled'
import OvercomePanel from '@/components/OvercomePanel'
import type { QuickAddIntent } from '@/lib/quick-add'

interface Props {
  open: boolean
  onClose: () => void
  /** Where to start when opened from a card or the coach; null for the + button. */
  initial?: QuickAddIntent | null
}

const CREATE_ACTIONS: { href: string; icon: LucideIcon; label: string }[] = [
  { href: '/tasks',      icon: ListChecks, label: 'New task' },
  { href: '/habits',     icon: Repeat,     label: 'New habit' },
  { href: '/challenges', icon: Flame,      label: 'New challenge' },
  { href: '/goals',      icon: Trophy,     label: 'New goal' },
  { href: '/deen',       icon: MoonStar,   label: 'Log prayer' },
  { href: '/health',     icon: HeartPulse, label: 'Log health' },
  { href: '/screentime', icon: Smartphone, label: 'Screen time' },
  // Reachable from the + button on every page, because a bug you have to go
  // looking for a form to report is a bug you forget.
  { href: '/improve',    icon: Lightbulb,  label: 'Bug / idea' },
]

interface QuickHabit {
  id: string
  name: string
  emoji: string
  type: 'simple' | 'counter' | 'duration' | 'subject'
  target_value: number
  time_target_mins: number
  unit: string | null
  is_paused: boolean
  schedule_kind: string
  schedule_days: string[] | null
  done: boolean
}

const MODES = [
  { id: 'log', label: 'Log' },
  { id: 'create', label: 'Create' },
  { id: 'plan', label: 'Ask AI' },
] as const

export default function QuickAddSheet({ open, onClose, initial = null }: Props) {
  useBodyScrollLock(open)
  const deenEnabled = useDeenEnabled()
  const router = useRouter()
  // One client for the life of the sheet, so `load` keeps a stable identity.
  const supabase = useMemo(() => createClient(), [])
  const today = todayString()

  // Log is the default: recording something you already do is the common case,
  // and the old sheet made you enter a creation flow to do it.
  const [mode, setMode] = useState<'log' | 'create' | 'plan'>('log')
  const [habits, setHabits] = useState<QuickHabit[] | null>(null)
  const [justLogged, setJustLogged] = useState<{ id: string; name: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Habits with a save in flight. A ref, because nothing renders from it: the
  // row shows its new state at once and is rolled back if the save fails.
  const saving = useRef<Set<string>>(new Set())

  const load = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setHabits([]); return }

    const [{ data: rows }, { data: logs }] = await Promise.all([
      supabase.from('habits')
        .select('id, name, emoji, type, target_value, time_target_mins, unit, is_paused, schedule_kind, schedule_days, sort_order')
        .eq('user_id', user.id).eq('is_active', true).order('sort_order'),
      supabase.from('habit_logs')
        .select('habit_id, completed').eq('user_id', user.id).eq('date', today),
    ])

    const doneIds = new Set((logs ?? []).filter((l: any) => l.completed).map((l: any) => l.habit_id))
    setHabits((rows ?? []).map((h: any) => ({ ...h, done: doneIds.has(h.id) })))
  }, [supabase, today])

  useEffect(() => {
    if (!open) return
    setMode(initial?.mode ?? 'log'); setJustLogged(null); setError(null)
    setHabits(null)
    load()
  }, [open, load, initial])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const createActions = CREATE_ACTIONS.filter((a) => deenEnabled || a.href !== '/deen')

  // Only what can genuinely be finished in one tap. A counter or duration habit
  // needs a number, and offering a control that cannot record it honestly is
  // worse than sending the user to the page that can.
  const oneTap = (habits ?? []).filter(
    (h) => h.type === 'simple' && isHabitScheduledOn(h as any, today),
  )
  const needsDetail = (habits ?? []).filter(
    (h) => h.type !== 'simple' && isHabitScheduledOn(h as any, today),
  )

  async function setHabitDone(h: QuickHabit, done: boolean) {
    if (saving.current.has(h.id)) return
    saving.current.add(h.id)
    setError(null)

    // Optimistic: show the result now, undo it if the server says no.
    const wasDone = h.done
    const prevLogged = justLogged
    const paint = (value: boolean) =>
      setHabits((prev) => (prev ?? []).map((x) => (x.id === h.id ? { ...x, done: value } : x)))
    paint(done)
    setJustLogged(done ? { id: h.id, name: h.name } : null)
    const rollback = () => {
      paint(wasDone)
      setJustLogged((cur) => {
        if (done) return cur?.id === h.id ? null : cur
        return cur ?? prevLogged
      })
    }

    try {
      const res = await fetch('/api/habits/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // An absolute state, not a flip: repeating it is harmless.
        body: JSON.stringify({ habitId: h.id, date: today, completed: done, value: done ? 1 : 0 }),
      })
      if (!res.ok) { rollback(); setError('Could not save that. Try again.'); return }
      router.refresh()   // dashboard, history and streaks read the same rows
    } catch {
      rollback()
      setError('Not saved — check your connection.')
    } finally {
      saving.current.delete(h.id)
    }
  }

  const title = mode === 'log' ? 'Log something' : mode === 'create' ? 'Create' : 'Ask AI to plan it'

  return (
    <div className="modal-overlay items-end sm:items-center"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-labelledby="quick-add-title"
        className="modal-sheet flex flex-col">
        <div className="sheet-handle sm:hidden" aria-hidden />

        {/* Header — the date is shown, because what you log is dated and a
            sheet that hides it invites logging the wrong day. */}
        <div className="sheet-header">
          <div className="min-w-0">
            <h2 id="quick-add-title" className="sheet-title truncate">{title}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{formatDate(today)}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="icon-btn -mr-2.5">
            <X size={20} aria-hidden />
          </button>
        </div>

        {/* Mode switch */}
        <div className="flex-shrink-0 px-5 pb-3">
          <div className="segmented" role="tablist" aria-label="What to do">
            {MODES.map((m) => (
              <button key={m.id} type="button" role="tab" aria-selected={mode === m.id}
                onClick={() => setMode(m.id)}
                className={cn('segmented-item min-h-[44px]', mode === m.id && 'text-gold')}>
                {m.id === 'plan' && <Sparkles size={13} aria-hidden />}
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="sheet-body min-h-0 flex-1 overflow-y-auto overscroll-contain" role="tabpanel">
          {mode === 'log' ? (
            <div className="min-h-[11rem]">
              {habits === null && (
                <div className="space-y-2" role="status" aria-label="Loading habits">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="surface-inset flex min-h-[52px] items-center gap-3 px-3">
                      <div className="skeleton h-7 w-7 flex-shrink-0" />
                      <div className="skeleton h-3.5 w-1/2" />
                    </div>
                  ))}
                </div>
              )}

              {habits !== null && oneTap.length === 0 && needsDetail.length === 0 && (
                <EmptyState bare
                  icon={<Repeat size={24} />}
                  title="Nothing scheduled today"
                  description="Habits you schedule for today appear here for one-tap logging."
                  action={
                    <button type="button" onClick={() => setMode('create')} className="btn btn-gold">
                      <Plus size={16} aria-hidden /> Create something
                    </button>
                  }
                />
              )}

              {oneTap.length > 0 && (
                <div className="space-y-2">
                  {oneTap.map((h) => (
                    <button key={h.id} type="button" onClick={() => setHabitDone(h, !h.done)}
                      aria-pressed={h.done}
                      className={cn('pressable flex min-h-[52px] w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors',
                        h.done ? 'border-emerald-400/40 bg-emerald-400/10' : 'border-white/10 bg-white/5',
                      )}>
                      <span className="w-7 flex-shrink-0 text-center text-lg" aria-hidden>{h.emoji}</span>
                      <span className={cn('min-w-0 flex-1 truncate text-[15px] font-medium',
                        h.done ? 'text-emerald-300' : 'text-foreground')}>{h.name}</span>
                      <span aria-hidden
                        className={cn('flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border transition-colors',
                          h.done ? 'border-emerald-400 bg-emerald-400 text-[#0b1a2b]' : 'border-white/25')}>
                        {h.done && <Check size={14} strokeWidth={3} />}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {/* Undo, because the whole point of one tap is that it is easy to
                  tap the wrong thing. */}
              {justLogged && (
                <div className="surface-inset mt-3 flex items-center gap-3 py-1.5 pl-3 pr-1.5" role="status">
                  <p className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
                    Logged <span className="font-medium text-foreground">{justLogged.name}</span>
                  </p>
                  <button type="button"
                    onClick={() => {
                      const h = (habits ?? []).find((x) => x.id === justLogged.id)
                      if (h) setHabitDone(h, false)
                    }}
                    className="btn btn-sm min-h-[44px] flex-shrink-0 border border-gold/40 bg-gold/10 text-gold">
                    Undo
                  </button>
                </div>
              )}

              {error && <div className="notice notice-error mt-3" role="alert">{error}</div>}

              {needsDetail.length > 0 && (
                <div className="mt-4">
                  <p className="section-header mb-2">Needs a number</p>
                  <div className="flex flex-wrap gap-2">
                    {needsDetail.map((h) => (
                      <Link key={h.id} href="/habits" prefetch onClick={onClose}
                        className="chip min-h-[44px] max-w-full text-foreground">
                        <span aria-hidden>{h.emoji}</span>
                        <span className="truncate">{h.name}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : mode === 'create' ? (
            <>
              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
                {createActions.map((a) => (
                  <Link key={a.href} href={a.href} prefetch onClick={onClose}
                    className="pressable flex min-h-[88px] min-w-0 flex-col items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/[0.04] px-1.5 py-3 text-center active:border-gold/30 active:bg-white/[0.08]">
                    <span className="icon-tile icon-tile-gold" aria-hidden>
                      <a.icon size={18} strokeWidth={2} />
                    </span>
                    <span className="max-w-full text-xs font-medium leading-tight text-foreground">{a.label}</span>
                  </Link>
                ))}
              </div>
              <p className="mt-3 text-center text-xs text-muted-foreground">Tap a card to open its create flow</p>
            </>
          ) : (
            <PlanPanel onClose={onClose} initialPlanMode={initial?.planMode} initialIntent={initial?.intent} />
          )}
        </div>
      </div>
    </div>
  )
}

// ============================================================
// Ask AI — say what you want to do, see where it belongs, confirm
// ============================================================
//
// The model only ever PROPOSES. Nothing is created until the user taps "Add",
// and that goes through the same /api/tasks, /api/habits or /api/challenges
// route a manual entry uses. The proposal card shows the kind, the exact
// numbers, and the model's reason, so what gets added is never a surprise.
function PlanPanel({ onClose, initialPlanMode, initialIntent }: {
  onClose: () => void
  initialPlanMode?: 'plan' | 'overcome'
  initialIntent?: string
}) {
  const router = useRouter()
  // Two jobs: plan something you want to do, or plan a way out of something
  // you have slipped into. The second lives in OvercomePanel.
  const [planMode, setPlanMode] = useState<'plan' | 'overcome'>(initialPlanMode ?? 'plan')
  const [intent, setIntent] = useState(initialPlanMode === 'overcome' ? '' : (initialIntent ?? ''))
  const [busy, setBusy] = useState<'plan' | 'add' | null>(null)
  const [proposal, setProposal] = useState<PlanProposal | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [added, setAdded] = useState<{ label: string; href: string; title: string } | null>(null)
  // One id per proposal, so retrying "Add" after a dropped connection cannot
  // create the item twice. Replaced whenever a new proposal arrives.
  const requestId = useRef('')

  const KIND_STYLE: Record<PlanProposal['kind'], string> = {
    task: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
    habit: 'border-blue-400/40 bg-blue-500/10 text-blue-300',
    challenge: 'border-orange-400/40 bg-orange-500/10 text-orange-300',
  }

  async function plan() {
    if (intent.trim().length < 3 || busy) return
    setBusy('plan'); setError(null); setProposal(null); setAdded(null)
    try {
      const res = await fetch('/api/ai/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intent: intent.trim() }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data?.error || 'Could not plan that.'); return }
      setProposal(data.proposal)
      requestId.current = newRequestId()
    } catch {
      setError('Not sent — check your connection.')
    } finally {
      setBusy(null)
    }
  }

  async function add() {
    if (!proposal || busy) return
    setBusy('add'); setError(null)
    const req = proposalToCreateBody(proposal, requestId.current)
    try {
      const res = await fetch(req.path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data?.error || 'Could not add it.'); return }
      setAdded({ label: req.label, href: req.href, title: proposal.title })
      setProposal(null)
      router.refresh()
    } catch {
      // Keep the request id: retrying is the same intent, not a second one.
      setError('Not added — check your connection and try again.')
    } finally {
      setBusy(null)
    }
  }

  function reset() {
    setProposal(null); setAdded(null); setError(null)
  }

  return (
    <div className="space-y-3">
      <div className="segmented" role="tablist" aria-label="Kind of plan">
        {([['plan', 'Do something'], ['overcome', 'Get out of something']] as const).map(([m, label]) => (
          <button key={m} type="button" role="tab" aria-selected={planMode === m}
            onClick={() => setPlanMode(m)} disabled={!!busy}
            className={cn('segmented-item min-h-[44px] px-2 text-center leading-tight disabled:opacity-60',
              planMode === m && 'text-gold')}>
            {label}
          </button>
        ))}
      </div>

      {planMode === 'overcome' ? (
        <OvercomePanel onClose={onClose} initialIntent={initialIntent} />
      ) : added ? (
        <div className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-4" role="status">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-300">
            <Check size={16} aria-hidden /> Added as a {added.label}
          </p>
          <p className="mt-1 break-words text-[15px] text-foreground">{added.title}</p>
          <div className="mt-3 flex gap-2">
            <Link href={added.href} prefetch onClick={onClose} className="btn btn-teal min-w-0 flex-1">
              Open {added.label}s
            </Link>
            <button type="button" onClick={() => { reset(); setIntent('') }}
              className="btn btn-secondary min-w-0 flex-1">
              Plan another
            </button>
          </div>
        </div>
      ) : proposal ? (
        <div className="surface-inset p-4">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className={cn('rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider',
              KIND_STYLE[proposal.kind])}>
              {proposal.kind}
            </span>
            <span className="text-xs text-muted-foreground">{describeProposal(proposal)}</span>
          </div>
          <p className="break-words text-base font-semibold text-foreground">
            <span className="mr-1.5" aria-hidden>{proposal.emoji}</span>{proposal.title}
          </p>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">{proposal.reason}</p>
          {error && <div className="notice notice-error mt-3" role="alert">{error}</div>}
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={add} disabled={!!busy} className="btn btn-teal min-w-0 flex-[2]">
              {busy === 'add'
                ? <Loader2 size={16} className="animate-spin" aria-hidden />
                : <Check size={16} aria-hidden />}
              Add as {proposal.kind}
            </button>
            <button type="button" onClick={reset} disabled={!!busy} className="btn btn-secondary min-w-0 flex-1">
              Not this
            </button>
          </div>
        </div>
      ) : busy === 'plan' ? (
        // The shape of the proposal card that is about to replace this.
        <div className="surface-inset space-y-3 p-4" role="status" aria-label="Thinking">
          <div className="flex items-center gap-2">
            <Loader2 size={14} className="animate-spin text-gold" aria-hidden />
            <span className="text-[13px] text-muted-foreground">Thinking…</span>
          </div>
          <div className="skeleton h-5 w-2/3" />
          <div className="skeleton h-3 w-full opacity-70" />
          <div className="skeleton h-3 w-4/5 opacity-70" />
          <div className="skeleton h-11 w-full rounded-xl opacity-60" />
        </div>
      ) : (
        <>
          <label htmlFor="quick-plan-intent" className="sr-only">What do you want to do?</label>
          <textarea id="quick-plan-intent" value={intent} onChange={(e) => setIntent(e.target.value)}
            rows={3} autoFocus enterKeyHint="send"
            placeholder="e.g. work 12 hours a day for the next 30 days"
            className="log-input"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); plan() } }} />
          <p className="field-hint !mt-2">
            Say it however you like. The AI works out whether it&apos;s a one-off task, a daily habit,
            or a fixed challenge — and you confirm before anything is added.
          </p>
          {error && <div className="notice notice-error" role="alert">{error}</div>}
          <button type="button" onClick={plan} disabled={intent.trim().length < 3 || !!busy}
            className="btn btn-teal btn-block min-h-[48px]">
            <Sparkles size={16} aria-hidden /> Plan it <ChevronRight size={16} aria-hidden />
          </button>
        </>
      )}
    </div>
  )
}
