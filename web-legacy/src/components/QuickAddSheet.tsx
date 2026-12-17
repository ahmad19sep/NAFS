'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  X, Repeat, Flame, Trophy, MoonStar, HeartPulse, Smartphone, Clock, Flag,
  Check, Loader2, Sparkles, ChevronRight, Lightbulb, Plus, ListChecks, type LucideIcon,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { cn, todayString, formatDate } from '@/lib/utils'
import EmptyState from '@/components/ui/EmptyState'
import Sheet from '@/components/ui/Sheet'
import Segmented from '@/components/ui/Segmented'
import { toast } from '@/components/ui/Toast'
import { haptic } from '@/components/ui/haptic'
import { isHabitScheduledOn } from '@/lib/history'
import { describeProposal, proposalToCreateBody, type PlanProposal } from '@/lib/plan'
import type { TaskType } from '@/lib/tasks'
import { useDeenEnabled } from '@/hooks/useDeenEnabled'
import OvercomePanel from '@/components/OvercomePanel'
import type { QuickAddIntent } from '@/lib/quick-add'

/** Opaque, unique per confirmation, so a retried confirm cannot create twice. */
function newRequestId(): string {
  return globalThis.crypto?.randomUUID?.()
    ?? `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

interface Props {
  open: boolean
  onClose: () => void
  /** Where to start when opened from a card or the coach; null for the + button. */
  initial?: QuickAddIntent | null
}

type Mode = 'add' | 'log' | 'plan'

const MODES: { value: Mode; label: string; icon?: React.ReactNode }[] = [
  { value: 'add', label: 'Add' },
  { value: 'log', label: 'Log' },
  { value: 'plan', label: 'Ask AI', icon: <Sparkles size={13} aria-hidden /> },
]

/** Last tab used (Add or Log), so the sheet opens where this person works. */
const MODE_KEY = 'nafs:quick-add-mode'

function rememberedMode(): Mode {
  try {
    const m = window.localStorage.getItem(MODE_KEY)
    if (m === 'add' || m === 'log') return m
  } catch { /* storage blocked */ }
  return 'add'
}

// Everything that is more than a line of text has its own page with a real
// form. Tasks are not here: the Add tab captures them in place.
const CREATE_ACTIONS: { href: string; icon: LucideIcon; label: string }[] = [
  { href: '/habits',     icon: Repeat,     label: 'Habit' },
  { href: '/challenges', icon: Flame,      label: 'Challenge' },
  { href: '/goals',      icon: Trophy,     label: 'Goal' },
  { href: '/deen',       icon: MoonStar,   label: 'Prayer' },
  { href: '/health',     icon: HeartPulse, label: 'Health' },
  { href: '/screentime', icon: Smartphone, label: 'Screen time' },
  // Reachable from the + button on every page, because a bug you have to go
  // looking for a form to report is a bug you forget.
  { href: '/improve',    icon: Lightbulb,  label: 'Bug / idea' },
  { href: '/tasks',      icon: ListChecks, label: 'All tasks' },
]

export default function QuickAddSheet({ open, onClose, initial = null }: Props) {
  // The body mounts fresh each time the sheet opens (Sheet renders nothing
  // while closed), and again if a new starting point arrives while it is open.
  const bodyKey = initial ? `${initial.mode}:${initial.planMode ?? ''}:${initial.intent ?? ''}` : 'plain'
  return (
    <Sheet open={open} onClose={onClose} title="Quick add">
      <QuickAddBody key={bodyKey} onClose={onClose} initial={initial} />
    </Sheet>
  )
}

function QuickAddBody({ onClose, initial }: { onClose: () => void; initial: QuickAddIntent | null }) {
  const deenEnabled = useDeenEnabled()
  // Client only: Sheet never renders on the server, so reading storage in the
  // initialiser is safe.
  // A caller may also ask for 'add' or 'log' outright (Home's "Add a task"),
  // which beats the remembered tab.
  const [mode, setMode] = useState<Mode>(() => {
    const asked = (initial as { mode?: string } | null)?.mode
    return asked === 'add' || asked === 'log' || asked === 'plan' ? asked : rememberedMode()
  })

  const changeMode = useCallback((m: Mode) => {
    setMode(m)
    if (m === 'plan') return
    try { window.localStorage.setItem(MODE_KEY, m) } catch { /* storage blocked */ }
  }, [])

  return (
    <>
      <Segmented label="What to do" value={mode} onChange={changeMode} options={MODES}
        className="mb-4 [&>button]:min-h-[44px]" />
      <div role="tabpanel">
        {mode === 'add' ? (
          <CapturePanel onClose={onClose} deenEnabled={deenEnabled} />
        ) : mode === 'log' ? (
          <LogPanel onClose={onClose} onCreate={() => changeMode('add')} />
        ) : (
          <PlanPanel onClose={onClose} initialPlanMode={initial?.planMode} initialIntent={initial?.intent} />
        )}
      </div>
    </>
  )
}

// ============================================================
// Add — type it, press return, keep typing
// ============================================================
//
// One field. Return adds the task and leaves the cursor where it was, so a
// list of five things is five lines of typing and nothing else. A time written
// the way people write it ("call the bank at 4pm") becomes the due time, shown
// as a chip that can be removed before adding.

interface ParsedDue { title: string; due: string; label: string }

const TIME_RE = /(^|\s)((?:at|by|@)\s*)?(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?(?=$|\s|[.,!?])/gi

/** Find a clock time in free text. Null unless it is unambiguous. */
function parseDue(text: string): ParsedDue | null {
  let best: { index: number; length: number; h: number; min: number } | null = null
  for (const m of Array.from(text.matchAll(TIME_RE))) {
    const meridiem = m[5]?.toLowerCase()
    const hasMinutes = m[4] != null
    let h = Number(m[3])
    const min = hasMinutes ? Number(m[4]) : 0
    if (meridiem) {
      if (h < 1 || h > 12) continue
      if (meridiem === 'pm' && h < 12) h += 12
      if (meridiem === 'am' && h === 12) h = 0
    } else {
      // A bare number is not a time, and without am/pm only a 24-hour time
      // is unambiguous: "18:30", "12:30" or a zero-padded "09:30". "at 3:30"
      // could be either half of the day (and "read at 3:16" is no time at
      // all), so it stays in the title rather than becoming a 3 am deadline.
      const padded = m[3].length === 2 && m[3][0] === '0'
      if (!hasMinutes || h > 23 || (h < 12 && !padded)) continue
    }
    const lead = m[1].length
    best = { index: (m.index ?? 0) + lead, length: m[0].length - lead, h, min }
  }
  if (!best) return null
  const title = `${text.slice(0, best.index)} ${text.slice(best.index + best.length)}`
    .replace(/\s+/g, ' ').replace(/\s+([.,!?])/g, '$1').trim()
  if (!title) return null
  const mm = String(best.min).padStart(2, '0')
  return {
    title,
    due: `${String(best.h).padStart(2, '0')}:${mm}`,
    label: `${best.h % 12 === 0 ? 12 : best.h % 12}:${mm} ${best.h < 12 ? 'am' : 'pm'}`,
  }
}

const WHEN: { value: TaskType; label: string }[] = [
  { value: 'daily', label: 'Today' },
  { value: 'weekly', label: 'This week' },
  { value: 'monthly', label: 'This month' },
]
const WHEN_NOUN: Record<TaskType, string> = { daily: 'Today', weekly: 'This week', monthly: 'This month' }

interface AddedTask {
  key: string
  id: string | null
  title: string
  meta: string
  status: 'saving' | 'saved' | 'removing'
}

function CapturePanel({ onClose, deenEnabled }: { onClose: () => void; deenEnabled: boolean }) {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [type, setType] = useState<TaskType>('daily')
  const [high, setHigh] = useState(false)
  const [ignoreTime, setIgnoreTime] = useState(false)
  const [added, setAdded] = useState<AddedTask[]>([])
  const [error, setError] = useState<string | null>(null)

  // Only daily tasks carry a time of day.
  const parsed = useMemo(
    () => (type === 'daily' && !ignoreTime ? parseDue(text) : null),
    [text, type, ignoreTime],
  )
  const canAdd = text.trim().length > 0

  async function submit(e?: FormEvent) {
    e?.preventDefault()
    const raw = text.trim()
    if (!raw) return
    const title = parsed?.title ?? raw
    const key = newRequestId()
    const meta = [WHEN_NOUN[type], parsed && `due ${parsed.label}`, high && 'high priority']
      .filter(Boolean).join(' · ')
    const body = {
      title, type,
      priority: high ? 'high' : 'medium',
      due_time: parsed?.due ?? null,
      request_id: key,
    }

    // Optimistic: the line is in the list and the field is empty before the
    // request leaves, so the next thought is not kept waiting on the network.
    haptic('light')
    setAdded((p) => [{ key, id: null, title, meta, status: 'saving' as const }, ...p].slice(0, 20))
    setText(''); setHigh(false); setIgnoreTime(false); setError(null)
    inputRef.current?.focus()

    const fail = (message: string) => {
      setAdded((p) => p.filter((a) => a.key !== key))
      // Hand the words back, unless something new has been typed since.
      setText((cur) => (cur.trim() ? cur : raw))
      setError(message)
    }
    try {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.task?.id) { fail(data?.error || 'That task was not added. Try again.'); return }
      setAdded((p) => p.map((a) => (a.key === key ? { ...a, id: data.task.id as string, status: 'saved' as const } : a)))
      router.refresh()
    } catch {
      fail('Not added. Check your connection and try again.')
    }
  }

  async function undo(item: AddedTask) {
    if (!item.id || item.status !== 'saved') return
    const set = (status: AddedTask['status']) =>
      setAdded((p) => p.map((a) => (a.key === item.key ? { ...a, status } : a)))
    set('removing')
    setError(null)
    try {
      const res = await fetch(`/api/tasks/${item.id}`, { method: 'DELETE' })
      if (!res.ok) { set('saved'); setError('That task could not be removed. Try again.'); return }
      setAdded((p) => p.filter((a) => a.key !== item.key))
      router.refresh()
    } catch {
      set('saved')
      setError('Not removed. Check your connection and try again.')
    }
  }

  const createActions = CREATE_ACTIONS.filter((a) => deenEnabled || a.href !== '/deen')

  return (
    <div>
      <form onSubmit={submit} className="flex items-stretch gap-2">
        <label htmlFor="quick-add-task" className="sr-only">New task</label>
        <input
          id="quick-add-task" ref={inputRef} type="text" value={text}
          onChange={(e) => { setText(e.target.value); if (!e.target.value) setIgnoreTime(false) }}
          placeholder="What needs doing?"
          autoFocus autoComplete="off" autoCapitalize="sentences" enterKeyHint="done" maxLength={200}
          className="log-input min-w-0 flex-1"
        />
        <button type="submit" disabled={!canAdd} aria-label="Add task"
          className="btn btn-gold min-h-[48px] w-12 flex-shrink-0 px-0">
          <Plus size={20} strokeWidth={2.4} aria-hidden />
        </button>
      </form>

      <Segmented label="When" value={type} onChange={setType} options={WHEN}
        className="mt-3 [&>button]:min-h-[44px]" />

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" aria-pressed={high} onClick={() => setHigh((v) => !v)}
          className="chip min-h-[44px]">
          <Flag size={14} aria-hidden /> High priority
        </button>
        {parsed && (
          <span className="chip chip-active anim-pop min-h-[44px] pr-0">
            <Clock size={14} aria-hidden /> Due {parsed.label}
            <button type="button" onClick={() => setIgnoreTime(true)}
              aria-label={`Do not set a due time of ${parsed.label}`}
              className="-my-1 flex h-11 w-11 items-center justify-center rounded-full text-gold/80">
              <X size={14} aria-hidden />
            </button>
          </span>
        )}
      </div>

      {error && <div className="notice notice-error mt-3" role="alert">{error}</div>}

      {added.length > 0 ? (
        <div className="mt-4">
          <p className="section-header mb-2" aria-live="polite">Added · {added.length}</p>
          <ul className="surface-inset divide-y divide-white/[0.06] overflow-hidden">
            {added.map((a) => (
              <li key={a.key} className="anim-fade flex min-h-[52px] items-center gap-3 py-1 pl-3 pr-1">
                <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-emerald-400/15 text-emerald-300" aria-hidden>
                  {a.status === 'saved'
                    ? <Check size={14} strokeWidth={3} />
                    : <Loader2 size={13} className="animate-spin" />}
                </span>
                <span className="min-w-0 flex-1 py-1.5">
                  <span className="block truncate text-[15px] font-medium leading-snug text-foreground">{a.title}</span>
                  <span className="block truncate text-xs leading-snug text-muted-foreground">{a.meta}</span>
                </span>
                <button type="button" onClick={() => undo(a)} disabled={a.status !== 'saved'}
                  aria-label={`Undo adding ${a.title}`}
                  className="btn btn-ghost min-h-[44px] flex-shrink-0 px-3 text-[13px] text-gold">
                  Undo
                </button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={onClose} className="btn btn-secondary btn-block mt-3">Done</button>
        </div>
      ) : (
        <p className="field-hint">
          Press return to add and keep typing. Write a time, like “4pm”, to set when it is due.
        </p>
      )}

      <div className="mt-5">
        <p className="section-header mb-1">Or open</p>
        <div className="-mx-1 grid grid-cols-4 gap-0.5">
          {createActions.map((a) => (
            <Link key={a.href} href={a.href} prefetch onClick={onClose} className="nav-tile justify-center">
              <span className="icon-tile icon-tile-gold" aria-hidden>
                <a.icon size={18} strokeWidth={2} />
              </span>
              <span className="max-w-full truncate">{a.label}</span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  )
}

// ============================================================
// Log — tick off what you already do
// ============================================================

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

interface QuickTask { id: string; title: string; done: boolean }

function LogPanel({ onClose, onCreate }: { onClose: () => void; onCreate: () => void }) {
  const router = useRouter()
  // One client for the life of the panel, so `load` keeps a stable identity.
  const supabase = useMemo(() => createClient(), [])
  const today = todayString()

  const [habits, setHabits] = useState<QuickHabit[] | null>(null)
  const [tasks, setTasks] = useState<QuickTask[]>([])
  const [loadError, setLoadError] = useState(false)
  // Rows with a save in flight. A ref, because nothing renders from it: the
  // row shows its new state at once and is rolled back if the save fails.
  const saving = useRef<Set<string>>(new Set())

  const load = useCallback(async () => {
    setLoadError(false)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { setHabits([]); setTasks([]); return }

      const [{ data: rows, error: habitsError }, { data: logs }, { data: taskRows }] = await Promise.all([
        supabase.from('habits')
          .select('id, name, emoji, type, target_value, time_target_mins, unit, is_paused, schedule_kind, schedule_days, sort_order')
          .eq('user_id', user.id).eq('is_active', true).order('sort_order'),
        supabase.from('habit_logs')
          .select('habit_id, completed').eq('user_id', user.id).eq('date', today),
        supabase.from('tasks')
          .select('id, title, status, created_at')
          .eq('user_id', user.id).eq('type', 'daily').eq('period_date', today).order('created_at'),
      ])
      if (habitsError) { setLoadError(true); setHabits([]); return }

      const doneIds = new Set((logs ?? []).filter((l: any) => l.completed).map((l: any) => l.habit_id))
      setHabits((rows ?? []).map((h: any) => ({ ...h, done: doneIds.has(h.id) })))
      setTasks((taskRows ?? []).map((t: any) => ({ id: t.id, title: t.title, done: t.status === 'completed' })))
    } catch {
      setLoadError(true)
      setHabits([])
    }
  }, [supabase, today])

  useEffect(() => { void load() }, [load])

  // Absolute states, not flips: repeating a request is harmless. The Undo
  // toast is offered once the save has landed, so undoing can never race it.
  const setDone = useCallback(async (kind: 'habit' | 'task', id: string, name: string, done: boolean) => {
    const key = `quick-${kind}:${id}`
    if (saving.current.has(key)) return
    saving.current.add(key)
    const paint = (value: boolean) => {
      if (kind === 'habit') setHabits((p) => (p ?? []).map((x) => (x.id === id ? { ...x, done: value } : x)))
      else setTasks((p) => p.map((x) => (x.id === id ? { ...x, done: value } : x)))
    }
    paint(done)
    haptic('light')
    toast.dismiss(key)

    let ok = false
    try {
      const res = kind === 'habit'
        ? await fetch('/api/habits/log', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ habitId: id, date: today, completed: done, value: done ? 1 : 0 }),
          })
        : await fetch(`/api/tasks/${id}/toggle`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ completed: done }),
          })
      ok = res.ok
    } catch {
      ok = false
    }
    saving.current.delete(key)

    if (!ok) {
      paint(!done)
      toast.error('That was not saved', { description: 'Check your connection and try again.' })
      return
    }
    router.refresh()   // Home, history and streaks read the same rows
    if (done) {
      toast({
        id: key,
        title: kind === 'habit' ? 'Habit logged' : 'Task completed',
        description: name,
        action: { label: 'Undo', onClick: () => { void setDone(kind, id, name, false) } },
      })
    }
  }, [router, today])

  // Only what can genuinely be finished in one tap. A counter or duration habit
  // needs a number, and offering a control that cannot record it honestly is
  // worse than sending the user to the page that can.
  const oneTap = (habits ?? []).filter(
    (h) => h.type === 'simple' && isHabitScheduledOn(h as any, today),
  )
  const needsDetail = (habits ?? []).filter(
    (h) => h.type !== 'simple' && isHabitScheduledOn(h as any, today),
  )
  const empty = habits !== null && oneTap.length === 0 && needsDetail.length === 0 && tasks.length === 0

  return (
    <div className="min-h-[11rem]">
      {/* The date is shown, because what you log is dated and a sheet that
          hides it invites logging the wrong day. */}
      <p className="mb-3 text-xs text-muted-foreground">Logging for {formatDate(new Date())}</p>

      {habits === null && (
        <div className="space-y-2" role="status" aria-label="Loading today">
          {[0, 1, 2].map((i) => (
            <div key={i} className="surface-inset flex min-h-[52px] items-center gap-3 px-3">
              <div className="skeleton h-7 w-7 flex-shrink-0" />
              <div className="skeleton h-3.5 w-1/2" />
            </div>
          ))}
        </div>
      )}

      {loadError && (
        <div className="notice notice-error" role="alert">
          <span className="min-w-0 flex-1">Today could not be loaded.</span>
          <button type="button" onClick={() => { setHabits(null); void load() }}
            className="-my-2 -mr-2 inline-flex min-h-[44px] flex-shrink-0 items-center px-2 text-sm font-semibold underline">
            Retry
          </button>
        </div>
      )}

      {empty && !loadError && (
        <EmptyState bare
          icon={<Repeat size={24} />}
          title="Nothing scheduled today"
          description="Today's tasks and habits appear here for one-tap logging."
          action={
            <button type="button" onClick={onCreate} className="btn btn-gold">
              <Plus size={16} aria-hidden /> Add a task
            </button>
          }
        />
      )}

      {oneTap.length > 0 && (
        <section aria-label="Habits">
          {tasks.length > 0 && <p className="section-header mb-2">Habits</p>}
          <div className="space-y-2">
            {oneTap.map((h) => (
              <LogRow key={h.id} label={h.name} emoji={h.emoji} done={h.done}
                onToggle={() => setDone('habit', h.id, h.name, !h.done)} />
            ))}
          </div>
        </section>
      )}

      {tasks.length > 0 && (
        <section aria-label="Tasks" className={cn(oneTap.length > 0 && 'mt-4')}>
          {oneTap.length > 0 && <p className="section-header mb-2">Tasks</p>}
          <div className="space-y-2">
            {tasks.map((t) => (
              <LogRow key={t.id} label={t.title} done={t.done}
                onToggle={() => setDone('task', t.id, t.title, !t.done)} />
            ))}
          </div>
        </section>
      )}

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
  )
}

function LogRow({ label, emoji, done, onToggle }: {
  label: string
  emoji?: string
  done: boolean
  onToggle: () => void
}) {
  return (
    <button type="button" onClick={onToggle} aria-pressed={done}
      className={cn('pressable flex min-h-[52px] w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors',
        done ? 'border-emerald-400/40 bg-emerald-400/10' : 'border-white/10 bg-white/5',
      )}>
      {emoji && <span className="w-7 flex-shrink-0 text-center text-lg" aria-hidden>{emoji}</span>}
      <span className={cn('min-w-0 flex-1 truncate text-[15px] font-medium',
        done ? 'text-emerald-300' : 'text-foreground')}>{label}</span>
      <span aria-hidden
        className={cn('flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border transition-colors',
          done ? 'border-emerald-400 bg-emerald-400 text-[#0b1a2b]' : 'border-white/25')}>
        {done && <Check size={14} strokeWidth={3} className="anim-pop" />}
      </span>
    </button>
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
