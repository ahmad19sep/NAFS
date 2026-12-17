'use client'

import { useState, useRef, useMemo, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import {
  Plus, Camera, Trash2, Pencil, Sparkles, Quote, RefreshCw, X, Check, Flame,
  Target, Trophy, AlertTriangle, Anchor, Loader2, ChevronDown,
} from 'lucide-react'
import { cn, todayString } from '@/lib/utils'
import HistoryTeaserCard from '@/components/HistoryTeaserCard'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import Sheet from '@/components/ui/Sheet'
import SwipeRow, { type SwipeAction } from '@/components/ui/SwipeRow'
import ProgressRing from '@/components/ui/ProgressRing'
import { celebrate } from '@/components/ui/Celebration'
import { useToast } from '@/components/ui/Toast'
import { haptic } from '@/components/ui/haptic'
import { computeChallengesHistory } from '@/lib/history'
import {
  type ChallengeFrequency, FREQUENCY,
  totalUnits, unitsElapsed, hasCheckedThisPeriod,
  periodStreak,
} from '@/lib/challenges'
import { usePersistentState } from '../habits/_lib/usePersistentState'
import { useUndoableDelete } from '../habits/_lib/useUndoableDelete'
import { firstOfMonth, formatDay, mondayOf, shiftDate, weekdayIndex, WEEKDAY_INITIALS } from '../habits/_lib/dates'

interface SupportingHabit {
  name: string; emoji: string
  type: 'simple' | 'counter' | 'duration'
  target_value?: number; unit?: string; time_target_mins?: number
}

interface ChallengeAiStarter {
  why_this_works: string
  hardest_obstacle: string
  daily_anchor: string
  supporting_habits: SupportingHabit[]
  generated_at: string
}

interface Checkin {
  date: string
  completed: boolean
  photo_url: string | null
  sadqa_paid: boolean
}

interface Challenge {
  id: string
  title: string
  emoji: string
  description: string                  // = "reason / why"
  duration_days: number
  start_date: string
  frequency: ChallengeFrequency
  requires_photo: boolean
  sadqa_amount: number | null
  sadqa_currency: string
  current_streak: number
  longest_streak: number
  restart_count: number
  last_restart_at: string | null
  status: 'active' | 'completed' | 'failed'
  ai_starter_pack: ChallengeAiStarter | null
  challenge_checkins: Checkin[]
}

interface Props {
  challenges: Challenge[]
  userId: string
}

/**
 * Today's check-in as the user last left it. `row: null` means "no check-in
 * today" (an undone one).
 */
interface CheckinPatch {
  row: { completed: boolean; photo_url: string | null } | null
  streak: number
}

/** Local, not-yet-confirmed changes. Dropped as soon as fresh server data lands. */
interface Optimistic {
  checkins: Record<string, CheckinPatch>
  aiDismissed: string[]
}
const NO_OPTIMISTIC: Optimistic = { checkins: {}, aiDismissed: [] }

const FREQ_KEYS: ChallengeFrequency[] = ['daily', 'weekly', 'monthly', 'yearly']
const FREQ_TONE: Record<ChallengeFrequency, { card: string; label: string; ring: string }> = {
  daily:   { card: 'from-emerald-500/10 via-white/[0.03] to-transparent border-emerald-400/20', label: 'text-emerald-300', ring: '#34d399' },
  weekly:  { card: 'from-cyan-500/10 via-white/[0.03] to-transparent border-cyan-400/20',       label: 'text-cyan-300',    ring: '#22d3ee' },
  monthly: { card: 'from-violet-500/10 via-white/[0.03] to-transparent border-violet-400/20',   label: 'text-violet-300',  ring: '#a78bfa' },
  yearly:  { card: 'from-gold/10 via-white/[0.03] to-transparent border-gold/25',                label: 'text-gold',        ring: '#C9A227' },
}

const FILTERS = ['all', 'todo', 'done'] as const
type Filter = typeof FILTERS[number]
const FILTER_LABEL: Record<Filter, string> = { all: 'All', todo: 'To check in', done: 'Checked in' }

function habitCadence(h: SupportingHabit) {
  return h.type === 'simple' ? 'Yes/No · daily'
    : h.type === 'counter' ? `${h.target_value ?? '?'} ${h.unit ?? ''} · daily`
    : `${h.time_target_mins ?? '?'} min · daily`
}

// ---------- period history ----------
type PeriodState = 'done' | 'missed' | 'pending' | 'none'
interface PeriodCell { start: string; state: PeriodState; current: boolean }

function periodStart(frequency: ChallengeFrequency, date: string): string {
  if (frequency === 'weekly') return mondayOf(date)
  if (frequency === 'monthly') return firstOfMonth(date)
  if (frequency === 'yearly') return `${date.slice(0, 4)}-01-01`
  return date
}

/** The last `count` periods, oldest first, padded with 'none' before the challenge began. */
function recentPeriods(c: Challenge, today: string, count: number): PeriodCell[] {
  const checkins = c.challenge_checkins ?? []
  const firstPeriod = periodStart(c.frequency, c.start_date)
  const cells: PeriodCell[] = []
  let end = today
  for (let i = 0; i < count; i++) {
    const start = periodStart(c.frequency, end)
    if (start < firstPeriod) {
      cells.push({ start, state: 'none', current: false })
    } else {
      const inRange = checkins.filter((ci) => ci.date >= start && ci.date <= end)
      const state: PeriodState = inRange.some((ci) => ci.completed) ? 'done'
        : i === 0 && inRange.length === 0 ? 'pending'
        : 'missed'
      cells.push({ start, state, current: i === 0 })
    }
    end = shiftDate(start, -1)
  }
  return cells.reverse()
}

/** Periods with at least one completed check-in. */
function periodsKept(c: Challenge): number {
  const kept = new Set<string>()
  for (const ci of c.challenge_checkins ?? []) if (ci.completed) kept.add(periodStart(c.frequency, ci.date))
  return kept.size
}

const PERIOD_BAR: Record<PeriodState, string> = {
  done: 'w-full bg-emerald-400',
  missed: 'w-full bg-red-400/45',
  pending: 'w-full bg-gold/15 ring-1 ring-inset ring-gold/60',
  none: 'w-1.5 bg-white/15',
}

// ============================================================
// Page
// ============================================================
export default function ChallengesClient({ challenges, userId }: Props) {
  const router = useRouter()
  const supabase = createClient()
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const today = todayString()

  const [filter, setFilter] = usePersistentState<Filter>('nafs:challenges:filter', 'all', FILTERS)

  // Create / edit sheet. The form keeps its own state so typing never
  // re-renders the challenge list behind it.
  const [showCreate, setShowCreate] = useState(false)
  const [editing, setEditing] = useState<Challenge | null>(null)

  const [checkingIn, setCheckingIn] = useState<string | null>(null)
  const [photoForChallenge, setPhotoForChallenge] = useState<string | null>(null)
  const [uploadingPhoto, setUploadingPhoto] = useState(false)

  // Supporting-habit "Add" feedback
  const [addingHabitKey, setAddingHabitKey] = useState<string | null>(null)
  const [addedHabitKeys, setAddedHabitKeys] = useState<Set<string>>(new Set())

  const refresh = useCallback(() => router.refresh(), [router])
  const { hidden: deleted, remove } = useUndoableDelete(refresh)

  // ---- optimistic layer ----
  const [optimistic, setOptimistic] = useState<Optimistic>(NO_OPTIMISTIC)
  const pendingWrites = useRef(0)
  const writeChain = useRef<Promise<void>>(Promise.resolve())
  useEffect(() => {
    // Fresh server data arrived and nothing is in flight: it is the truth now.
    if (pendingWrites.current === 0) setOptimistic(NO_OPTIMISTIC)
  }, [challenges])

  /**
   * Queue a write. Writes run strictly in order (so an Undo can never land
   * before the check-in it reverses) and the page refreshes once the queue is
   * empty.
   */
  async function track(fn: () => Promise<void>) {
    pendingWrites.current += 1
    const run = writeChain.current.then(fn)
    writeChain.current = run.catch(() => {})
    try {
      await run
    } finally {
      pendingWrites.current -= 1
      if (pendingWrites.current === 0) router.refresh()
    }
  }

  const visible = useMemo(() => {
    const { checkins, aiDismissed } = optimistic
    return challenges
      .filter((c) => !deleted.has(c.id))
      .map((c) => {
        const ci = checkins[c.id]
        const dismissed = aiDismissed.includes(c.id)
        if (!ci && !dismissed) return c
        return {
          ...c,
          ...(dismissed ? { ai_starter_pack: null } : {}),
          ...(ci ? {
            challenge_checkins: [
              ...(c.challenge_checkins ?? []).filter((x) => x.date !== today),
              ...(ci.row ? [{ date: today, completed: ci.row.completed, photo_url: ci.row.photo_url, sadqa_paid: false }] : []),
            ],
            current_streak: ci.streak,
            longest_streak: Math.max(c.longest_streak, ci.streak),
          } : {}),
        }
      })
  }, [challenges, optimistic, today, deleted])

  const active = useMemo(() => visible.filter((c) => c.status === 'active'), [visible])
  const finished = useMemo(() => visible.filter((c) => c.status === 'completed'), [visible])

  // ---- auto-complete challenges past their deadline ----
  useEffect(() => {
    async function autoComplete() {
      let touched = false
      for (const c of active) {
        const elapsed = unitsElapsed(c.frequency, c.start_date, today)
        const total = totalUnits(c.frequency, c.duration_days)
        if (elapsed >= total) {
          await supabase.from('challenges').update({ status: 'completed' }).eq('id', c.id)
          touched = true
        }
      }
      if (touched) router.refresh()
    }
    if (active.length > 0) autoComplete()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ---- history teaser ----
  const history = useMemo(() => {
    const all = challenges.flatMap((c) =>
      (c.challenge_checkins ?? []).map((ci: any) => ({
        challenge_id: c.id, date: ci.date, completed: ci.completed,
      }))
    )
    return computeChallengesHistory(challenges as any, all, today)
  }, [challenges, today])

  const closeForm = useCallback(() => {
    setShowCreate(false)
    setEditing(null)
  }, [])
  function openCreate() {
    setEditing(null)
    setShowCreate(true)
  }
  function openEdit(c: Challenge) {
    setEditing(c)
    setShowCreate(true)
  }

  function dismissChallengeStarter(id: string) {
    setOptimistic((o) => ({ ...o, aiDismissed: [...o.aiDismissed, id] }))
    return track(async () => {
      await supabase.from('challenges').update({ ai_starter_pack: null }).eq('id', id)
    })
  }

  const [generatingAiFor, setGeneratingAiFor] = useState<string | null>(null)
  async function generateChallengeStarter(id: string) {
    setGeneratingAiFor(id)
    try {
      const res = await fetch('/api/ai/challenge-starter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId: id }),
      })
      if (!res.ok) {
        const b = await res.json().catch(() => ({}))
        toast.error('AI tips failed', { description: b?.error || 'Try again in a moment.' })
      } else {
        router.refresh()
      }
    } catch (e: any) {
      toast.error('AI tips failed', { description: e?.message || 'Network error' })
    }
    setGeneratingAiFor(null)
  }

  async function addSupportingHabit(h: SupportingHabit, key: string) {
    setAddingHabitKey(key)
    try {
      const res = await fetch('/api/habits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          name: h.name,
          emoji: h.emoji || '⭐',
          type: h.type,
          target_value: h.target_value ?? 1,
          unit: h.unit ?? '',
          time_target_mins: h.time_target_mins ?? 0,
          category: 'custom',
          score_weight: 2,
          schedule_kind: 'daily',
        }),
      })
      if (res.ok) {
        setAddedHabitKeys((s) => new Set(s).add(key))
        haptic('light')
      } else {
        toast.error('Could not add that habit')
      }
    } catch (e: any) {
      toast.error('Could not add that habit', { description: e?.message || 'Network error' })
    }
    setAddingHabitKey(null)
    router.refresh()
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.target
    const file = input.files?.[0]
    if (!file || !checkingIn) return
    setUploadingPhoto(true)
    const ext = file.name.split('.').pop()
    const path = `${userId}/challenges/${checkingIn}-${today}.${ext}`
    const { error } = await supabase.storage.from('challenge-photos').upload(path, file, { upsert: true })
    if (!error) {
      const { data } = supabase.storage.from('challenge-photos').getPublicUrl(path)
      setPhotoForChallenge(data.publicUrl)
    } else {
      setCheckingIn(null)
      toast.error('Could not upload that photo', { description: 'Check your connection and try again.' })
    }
    setUploadingPhoto(false)
    // Let the same photo be picked again after a failure.
    input.value = ''
  }

  /** Open the camera for one challenge, dropping a photo taken for another. */
  function capturePhoto(id: string) {
    if (checkingIn !== id) setPhotoForChallenge(null)
    setCheckingIn(id)
    fileRef.current?.click()
  }

  /** Put today back exactly as it was before a check-in (the Undo of `checkIn`). */
  function undoCheckIn(before: Challenge) {
    const prevRow = (before.challenge_checkins ?? []).find((c) => c.date === today) ?? null
    setOptimistic((o) => ({
      ...o,
      checkins: {
        ...o.checkins,
        [before.id]: {
          row: prevRow ? { completed: prevRow.completed, photo_url: prevRow.photo_url } : null,
          streak: before.current_streak,
        },
      },
    }))
    void track(async () => {
      try {
        if (prevRow) {
          const { error } = await supabase.from('challenge_checkins').upsert({
            challenge_id: before.id,
            date: today,
            completed: prevRow.completed,
            photo_url: prevRow.photo_url,
          }, { onConflict: 'challenge_id,date' })
          if (error) throw error
        } else {
          const { error } = await supabase.from('challenge_checkins').delete()
            .eq('challenge_id', before.id).eq('date', today)
          if (error) throw error
        }
        const { error: e2 } = await supabase.from('challenges').update({
          current_streak: before.current_streak,
          longest_streak: before.longest_streak,
          status: before.status,
        }).eq('id', before.id)
        if (e2) throw e2
      } catch {
        setOptimistic((o) => {
          const rest = { ...o.checkins }
          delete rest[before.id]
          return { ...o, checkins: rest }
        })
        toast.error('Could not undo that check-in', { description: 'Check your connection and try again.' })
      }
    })
  }

  async function checkIn(challenge: Challenge, completed: boolean) {
    // A proof photo belongs to the challenge it was taken for, never to
    // whichever card is tapped next.
    const mine = checkingIn === challenge.id
    const ownPhoto = mine ? photoForChallenge : null
    if (completed && challenge.requires_photo && !ownPhoto) {
      capturePhoto(challenge.id)
      return
    }

    const photo = completed ? ownPhoto : null
    const prevPhoto = photoForChallenge
    const prevCheckingIn = checkingIn

    // Recompute streak from history. Missed today → streak resets to 0
    // (because periodStreak walks back from today and stops at first non-completed).
    // Challenge itself keeps running until its deadline.
    const updatedCheckins = [
      ...(challenge.challenge_checkins ?? []).filter((c) => c.date !== today),
      { date: today, completed, photo_url: photo, sadqa_paid: false },
    ]
    const newStreak = periodStreak(challenge.frequency, challenge.start_date, updatedCheckins, today)

    // Auto-complete if we've reached the deadline
    const elapsed = unitsElapsed(challenge.frequency, challenge.start_date, today)
    const totalU = totalUnits(challenge.frequency, challenge.duration_days)
    const isComplete = elapsed >= totalU

    // Show the result immediately; the two writes follow.
    // The check-in that finishes the whole list is the one worth confetti.
    const wasChecked = hasCheckedThisPeriod(challenge.frequency, challenge.challenge_checkins ?? [], today)
    const othersLeft = active.some((c) =>
      c.id !== challenge.id && !hasCheckedThisPeriod(c.frequency, c.challenge_checkins ?? [], today))
    if (completed && !wasChecked && !othersLeft) celebrate()
    else haptic(completed ? 'success' : 'warning')
    setOptimistic((o) => ({
      ...o,
      checkins: { ...o.checkins, [challenge.id]: { row: { completed, photo_url: photo }, streak: newStreak } },
    }))
    if (mine) {
      setPhotoForChallenge(null)
      setCheckingIn(null)
    }

    const unit = FREQUENCY[challenge.frequency].unitLabel
    const toastId = `checkin-${challenge.id}`
    toast({
      id: toastId,
      variant: completed ? 'success' : 'default',
      title: completed
        ? `${challenge.title}: ${newStreak} ${unit}${newStreak === 1 ? '' : 's'} in a row`
        : `${challenge.title} marked as missed`,
      description: completed ? undefined : 'Your streak resets. The challenge keeps running.',
      action: { label: 'Undo', onClick: () => undoCheckIn(challenge) },
    })

    await track(async () => {
      try {
        // Insert/upsert today's checkin (success OR miss)
        const { error: e1 } = await supabase.from('challenge_checkins').upsert({
          challenge_id: challenge.id,
          date: today,
          completed,
          photo_url: photo,
        }, { onConflict: 'challenge_id,date' })
        if (e1) throw e1

        const { error: e2 } = await supabase.from('challenges').update({
          current_streak: newStreak,
          longest_streak: Math.max(challenge.longest_streak, newStreak),
          ...(isComplete ? { status: 'completed' } : {}),
        }).eq('id', challenge.id)
        if (e2) throw e2
      } catch {
        // Roll back and give the proof photo back so nothing has to be retaken.
        setOptimistic((o) => {
          const rest = { ...o.checkins }
          delete rest[challenge.id]
          return { ...o, checkins: rest }
        })
        if (mine) {
          setPhotoForChallenge(prevPhoto)
          setCheckingIn(prevCheckingIn)
        }
        toast.dismiss(toastId)
        toast.error('Could not save your check-in', { description: 'Check your connection and try again.' })
      }
    })
  }

  function deleteChallenge(c: Challenge) {
    remove(c.id, `/api/challenges/${c.id}`, `${c.title} deleted`)
  }

  // Today's progress (for header)
  const checkedIds = useMemo(() => new Set(
    active.filter((c) => hasCheckedThisPeriod(c.frequency, c.challenge_checkins ?? [], today)).map((c) => c.id),
  ), [active, today])
  const todayDone = checkedIds.size
  const remaining = active.length - todayDone
  const allDone = active.length > 0 && remaining === 0
  const bestStreak = active.reduce((m, c) => Math.max(m, c.current_streak ?? 0), 0)

  const shown = filter === 'todo' ? active.filter((c) => !checkedIds.has(c.id))
    : filter === 'done' ? active.filter((c) => checkedIds.has(c.id))
    : active
  const counts: Record<Filter, number> = { all: active.length, todo: remaining, done: todayDone }

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="Challenges"
        subtitle={`${active.length} active${finished.length > 0 ? ` · ${finished.length} completed` : ''}`}
        actions={
          <button type="button" onClick={openCreate} className="btn btn-gold">
            <Plus size={18} aria-hidden /> New
          </button>
        }
      />

      {challenges.length > 0 && (
        <div className={active.length > 0 ? 'page-grid-2 items-stretch' : undefined}>
          {/* Check-ins at a glance */}
          {active.length > 0 && (
            <section aria-label="Check-in progress" className="nafs-card flex items-center gap-4 p-4 anim-up">
              <ProgressRing value={todayDone} max={active.length} size={76} strokeWidth={7}
                color={allDone ? '#34d399' : '#C9A227'}
                label={`${todayDone} of ${active.length} challenges checked in`}>
                <span className="text-xl font-bold tabular-nums text-foreground">
                  {todayDone}
                  <span className="text-sm font-semibold text-muted-foreground">/{active.length}</span>
                </span>
              </ProgressRing>
              <div className="min-w-0 flex-1">
                <p className="section-header">Check-ins</p>
                <p className={cn('mt-1 truncate text-lg font-bold leading-tight',
                  allDone ? 'text-emerald-300' : 'text-foreground')}>
                  {allDone ? 'All checked in' : `${remaining} to check in`}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums text-muted-foreground">
                  <span suppressHydrationWarning>
                    {formatDay(today, { weekday: 'short', month: 'short', day: 'numeric' })}
                  </span>
                  {bestStreak > 0 && (
                    <span className="inline-flex items-center gap-1 font-semibold text-orange-400">
                      <Flame size={13} aria-hidden /> {bestStreak} best streak
                    </span>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* History teaser */}
          {challenges.length > 0 && (
            <HistoryTeaserCard
              days={history}
              title="Challenges history"
              href="/history?tab=challenges"
              emoji="🎯"
              accent="pink"
            />
          )}
        </div>
      )}

      {/* Hidden file input */}
      <input ref={fileRef} type="file" accept="image/*" capture="environment"
        onChange={handlePhotoUpload} className="hidden" tabIndex={-1} aria-hidden />

      {/* Create / edit sheet */}
      {showCreate && (
        <ChallengeFormSheet
          key={editing?.id ?? 'new'}
          editing={editing}
          userId={userId}
          today={today}
          onClose={closeForm}
        />
      )}

      {/* Empty state */}
      {active.length === 0 && (
        <EmptyState
          icon={<Target size={24} />}
          title="No active challenges"
          description="Pick something hard and give it a deadline. Check in each period to keep the streak alive."
          action={
            <button type="button" onClick={openCreate} className="btn btn-gold">
              <Plus size={16} aria-hidden /> New challenge
            </button>
          }
        />
      )}

      {/* Active cards */}
      {active.length > 0 && (
        <section aria-label="Active challenges">
          {active.length > 1 && (
            <div className="scroll-x -mx-4 mb-3 px-4 md:mx-0 md:px-0" role="group" aria-label="Filter challenges">
              {FILTERS.map((f) => (
                <button key={f} type="button" aria-pressed={filter === f}
                  onClick={() => { if (filter !== f) { haptic('light'); setFilter(f) } }}
                  className="chip min-h-[44px] font-semibold">
                  {FILTER_LABEL[f]}
                  <span className={cn('rounded-full px-1.5 text-[11px] tabular-nums leading-4',
                    filter === f ? 'bg-gold/20' : 'bg-white/10')}>{counts[f]}</span>
                </button>
              ))}
            </div>
          )}

          {shown.length === 0 ? (
            <div className="nafs-card flex flex-col items-center gap-3 px-4 py-8 text-center">
              <p className="text-sm text-muted-foreground">
                {filter === 'todo' ? 'Everything is checked in.' : 'No check-ins yet this period.'}
              </p>
              <button type="button" onClick={() => setFilter('all')} className="btn btn-secondary">
                Show all challenges
              </button>
            </div>
          ) : (
            <div className="page-grid-2 items-start">
              {shown.map((c) => (
                <ChallengeCard key={c.id} challenge={c} today={today}
                  periodChecked={checkedIds.has(c.id)}
                  checkingIn={checkingIn === c.id}
                  photoForChallenge={photoForChallenge}
                  uploadingPhoto={uploadingPhoto}
                  onCheckIn={(done) => checkIn(c, done)}
                  onEdit={() => openEdit(c)}
                  onDelete={() => deleteChallenge(c)}
                  onCapturePhoto={() => capturePhoto(c.id)}
                  onDismissAi={() => dismissChallengeStarter(c.id)}
                  onGenerateAi={() => generateChallengeStarter(c.id)}
                  generatingAi={generatingAiFor === c.id}
                  addingHabitKey={addingHabitKey}
                  addedHabitKeys={addedHabitKeys}
                  onAddSupportingHabit={addSupportingHabit}
                />
              ))}
            </div>
          )}

          <p className="mt-3 px-1 text-xs text-muted-foreground md:hidden">
            Swipe a challenge right to check in, left to delete it.
          </p>
        </section>
      )}

      {/* Completed */}
      {finished.length > 0 && (
        <section className="cv-auto">
          <div className="section-row">
            <h2 className="section-header flex items-center gap-1.5">
              <Trophy size={12} className="text-gold" aria-hidden /> Completed
            </h2>
            <span className="badge tabular-nums">{finished.length}</span>
          </div>
          <div className="nafs-card list-group">
            {finished.map((c) => {
              const total = totalUnits(c.frequency, c.duration_days)
              return (
                <SwipeRow key={c.id}
                  end={{
                    label: 'Delete', tone: 'red',
                    icon: <Trash2 size={16} aria-hidden />,
                    onAction: () => deleteChallenge(c),
                  }}>
                  <div className="list-row">
                    <span className="icon-tile text-xl" aria-hidden>{c.emoji}</span>
                    <div className="min-w-0 flex-1">
                      <p className="list-row-title">{c.title}</p>
                      <p className="list-row-sub tabular-nums">
                        {total} {FREQUENCY[c.frequency].unitLabel}{total === 1 ? '' : 's'} · kept {periodsKept(c)} · best streak {c.longest_streak}
                      </p>
                    </div>
                    <Trophy size={16} className="flex-shrink-0 text-gold/70" aria-hidden />
                  </div>
                </SwipeRow>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}

// ============================================================
// Create / edit sheet
// ============================================================
function ChallengeFormSheet({ editing, userId, today, onClose }: {
  editing: Challenge | null
  userId: string
  today: string
  onClose: () => void
}) {
  const router = useRouter()
  const supabase = createClient()
  const editingId = editing?.id ?? null

  const [title, setTitle] = useState(editing?.title ?? '')
  const [emoji, setEmoji] = useState(editing?.emoji ?? '🎯')
  const [reason, setReason] = useState(editing?.description ?? '')
  const [frequency, setFrequency] = useState<ChallengeFrequency>(editing?.frequency ?? 'daily')
  const [duration, setDuration] = useState(editing?.duration_days ?? 30)
  const [requiresPhoto, setRequiresPhoto] = useState(editing?.requires_photo ?? false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  // Default duration when frequency changes
  function selectFrequency(f: ChallengeFrequency) {
    setFrequency(f)
    if (f === 'daily')   setDuration(30)
    if (f === 'weekly')  setDuration(84)   // 12 weeks
    if (f === 'monthly') setDuration(180)  // 6 months
    if (f === 'yearly')  setDuration(365)  // 1 year
  }

  // Edits change the challenge definition only — streak and check-ins are kept.
  async function saveEdit() {
    if (!title.trim()) { setCreateError('Title required'); return }
    if (!reason.trim()) { setCreateError('Please write your reason'); return }
    setCreating(true); setCreateError(null)

    try {
      const res = await fetch(`/api/challenges/${editingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          emoji,
          description: reason.trim(),
          frequency,
          duration_days: duration,
          requires_photo: requiresPhoto,
        }),
      })
      setCreating(false)
      if (!res.ok) {
        const b = await res.json().catch(() => ({}))
        setCreateError(b?.error || `Save failed (${res.status})`)
        return
      }
    } catch (e: any) {
      setCreating(false)
      setCreateError(e?.message || 'Network error')
      return
    }
    onClose()
    router.refresh()
  }

  async function createChallenge() {
    if (!title.trim()) { setCreateError('Title required'); return }
    if (!reason.trim()) { setCreateError('Please write your reason'); return }
    setCreating(true); setCreateError(null)

    const { data: created, error } = await supabase.from('challenges').insert({
      user_id: userId,
      title: title.trim(),
      emoji,
      description: reason.trim(),
      duration_days: duration,
      start_date: today,
      frequency,
      requires_photo: requiresPhoto,
      sadqa_amount: null,
      sadqa_currency: 'PKR',
      current_streak: 0,
      longest_streak: 0,
      restart_count: 0,
      status: 'active',
    }).select().single()
    setCreating(false)
    if (error) { setCreateError(error.message); return }

    // Fire AI starter pack in background
    if (created?.id) {
      fetch('/api/ai/challenge-starter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId: created.id }),
      }).then(() => router.refresh()).catch(() => {})
    }

    onClose()
    router.refresh()
  }

  const units = totalUnits(frequency, duration)
  const canSubmit = !!title.trim() && !!reason.trim() && !creating

  return (
    <Sheet
      open
      onClose={onClose}
      title={editingId ? 'Edit challenge' : 'New challenge'}
      footer={
        <div className="flex w-full gap-2">
          <button type="button" onClick={onClose} className="btn btn-secondary flex-1">
            Cancel
          </button>
          <button type="button" onClick={editingId ? saveEdit : createChallenge}
            disabled={!canSubmit} className="btn btn-gold flex-[2]">
            {creating && <Loader2 size={16} className="animate-spin" aria-hidden />}
            {creating
              ? (editingId ? 'Saving…' : 'Starting…')
              : (editingId ? 'Save changes' : 'Start challenge')}
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {editingId && (
          <p className="notice notice-gold text-[13px]">Your streak and past check-ins are kept.</p>
        )}

        {/* Emoji + Title */}
        <div>
          <label htmlFor="challenge-title" className="field-label">Challenge</label>
          <div className="flex gap-2">
            <input value={emoji} onChange={(e) => setEmoji(e.target.value)} aria-label="Emoji"
              className="log-input w-16 flex-shrink-0 px-0 text-center text-2xl" maxLength={2} />
            <input id="challenge-title" value={title} onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Pray Tahajjud, No social media…"
              enterKeyHint="next"
              className="log-input min-w-0 flex-1" />
          </div>
        </div>

        {/* Reason — REQUIRED, prominent */}
        <div>
          <label htmlFor="challenge-reason" className="field-label flex items-center gap-1.5">
            <Sparkles size={13} className="text-gold" aria-hidden /> Why this challenge? (required)
          </label>
          <textarea id="challenge-reason" value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder="Tell yourself why. You'll see this on every check-in."
            rows={3} className="log-input resize-none" />
          <p className="field-hint">A clear reason makes you 3× more likely to follow through.</p>
        </div>

        {/* Frequency */}
        <div>
          <p className="field-label" id="challenge-frequency">Frequency</p>
          <div className="grid grid-cols-4 gap-2" role="group" aria-labelledby="challenge-frequency">
            {FREQ_KEYS.map((f) => (
              <button type="button" key={f} onClick={() => selectFrequency(f)}
                aria-pressed={frequency === f}
                className={cn('pressable flex min-h-[60px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl border px-1 text-xs font-semibold transition-colors',
                  frequency === f
                    ? 'border-gold/50 bg-gold/10 text-gold'
                    : 'border-white/10 bg-white/5 text-muted-foreground'
                )}>
                <span className="text-base" aria-hidden>{FREQUENCY[f].emoji}</span>
                <span className="max-w-full truncate">{FREQUENCY[f].label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Duration */}
        <div>
          <label htmlFor="challenge-duration" className="field-label flex items-center justify-between">
            <span>Duration</span>
            <span className="font-semibold tabular-nums text-foreground">
              {units} {FREQUENCY[frequency].unitLabel}{units !== 1 ? 's' : ''}
            </span>
          </label>
          <input id="challenge-duration" type="range"
            min={frequency === 'yearly' ? 365 : frequency === 'monthly' ? 30 : frequency === 'weekly' ? 7 : 7}
            max={frequency === 'yearly' ? 365 * 5 : frequency === 'monthly' ? 365 : frequency === 'weekly' ? 365 : 365}
            step={frequency === 'yearly' ? 365 : frequency === 'monthly' ? 30 : frequency === 'weekly' ? 7 : 1}
            value={duration}
            onChange={(e) => setDuration(Number(e.target.value))}
            className="h-11 w-full accent-gold" />
        </div>

        {/* Photo proof */}
        <button type="button" role="switch" aria-checked={requiresPhoto}
          onClick={() => setRequiresPhoto(!requiresPhoto)}
          className={cn('pressable-dim flex min-h-[56px] w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors',
            requiresPhoto ? 'border-gold/50 bg-gold/10 text-gold' : 'border-white/10 bg-white/5 text-muted-foreground'
          )}>
          <Camera size={18} className="flex-shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">Photo proof each time</span>
            <span className="block text-xs text-muted-foreground">Forces honesty. You can&apos;t fake a check-in.</span>
          </span>
          <span className={cn('h-6 w-10 flex-shrink-0 rounded-full p-0.5 transition-colors',
            requiresPhoto ? 'bg-gold' : 'bg-white/15'
          )} aria-hidden>
            <span className={cn('block h-5 w-5 rounded-full bg-white transition-transform',
              requiresPhoto && 'translate-x-4'
            )} />
          </span>
        </button>

        {createError && <div className="notice notice-error" role="alert">{createError}</div>}
      </div>
    </Sheet>
  )
}

// ============================================================
// Challenge card
// ============================================================
function ChallengeCard({
  challenge: c, today, periodChecked, checkingIn, photoForChallenge, uploadingPhoto,
  onCheckIn, onEdit, onDelete, onCapturePhoto, onDismissAi, onGenerateAi, generatingAi,
  addingHabitKey, addedHabitKeys, onAddSupportingHabit,
}: {
  challenge: Challenge
  today: string
  periodChecked: boolean
  checkingIn: boolean
  photoForChallenge: string | null
  uploadingPhoto: boolean
  onCheckIn: (done: boolean) => void
  onEdit: () => void
  onDelete: () => void
  onCapturePhoto: () => void
  onDismissAi: () => void
  onGenerateAi: () => void
  generatingAi: boolean
  addingHabitKey: string | null
  addedHabitKeys: Set<string>
  onAddSupportingHabit: (h: SupportingHabit, key: string) => void
}) {
  const [tipsOpen, setTipsOpen] = useState(false)
  const tone = FREQ_TONE[c.frequency]
  const meta = FREQUENCY[c.frequency]
  const elapsed = unitsElapsed(c.frequency, c.start_date, today)
  const total = totalUnits(c.frequency, c.duration_days)
  const pct = Math.min(100, Math.round((elapsed / total) * 100))
  const left = Math.max(0, total - elapsed)
  const periodWord = meta.unitLabel === 'day' ? 'today' : `this ${meta.unitLabel}`
  const pack = c.ai_starter_pack
  const tipsId = `challenge-tips-${c.id}`

  const { periods, kept } = useMemo(
    () => ({ periods: recentPeriods(c, today, 7), kept: periodsKept(c) }),
    [c, today],
  )
  const keptRate = Math.min(100, Math.round((kept / Math.max(1, elapsed)) * 100))
  const missedNow = periods[periods.length - 1]?.state === 'missed'
  const hasPhoto = checkingIn && !!photoForChallenge
  const needsPhoto = c.requires_photo && !hasPhoto

  // A file picker has to be opened by a direct tap, so photo-proof challenges
  // keep their button and skip the swipe shortcut.
  const start: SwipeAction | undefined = periodChecked || c.requires_photo ? undefined : {
    label: `Done ${periodWord}`,
    icon: <Check size={16} aria-hidden />,
    tone: 'green',
    onAction: () => onCheckIn(true),
  }

  return (
    // Check-in and delete both have visible buttons on the card.
    <SwipeRow hideFallback className="min-w-0 rounded-2xl" start={start}
      end={{ label: 'Delete', icon: <Trash2 size={16} aria-hidden />, tone: 'red', onAction: onDelete }}>
      <article className={cn('space-y-4 rounded-2xl border bg-gradient-to-br p-4 sm:p-5', tone.card)}>
        {/* Header */}
        <div className="flex items-start gap-3">
          <ProgressRing value={elapsed} max={total} size={52} strokeWidth={5}
            color={tone.ring} label={`${meta.unitLabel} ${elapsed} of ${total}`}>
            <span className="text-2xl leading-none" aria-hidden>{c.emoji}</span>
          </ProgressRing>
          <div className="min-w-0 flex-1 pt-0.5">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold uppercase tracking-wider">
              <span className={tone.label}>{meta.label}</span>
              {c.current_streak > 0 && (
                <span className="inline-flex items-center gap-1 normal-case tracking-normal tabular-nums text-orange-400">
                  <Flame size={12} aria-hidden /> {c.current_streak}
                  <span className="sr-only"> {meta.unitLabel} streak</span>
                </span>
              )}
            </p>
            <h3 className="mt-1 break-words text-[15px] font-semibold leading-tight text-foreground">{c.title}</h3>
            <p className="mt-1 text-xs tabular-nums text-muted-foreground">
              {meta.unitLabel.charAt(0).toUpperCase() + meta.unitLabel.slice(1)} {elapsed} of {total}
              {' · '}{left === 0 ? `last ${meta.unitLabel}` : `${left} left`}
            </p>
          </div>
          <div className="-mr-2 -mt-1.5 flex flex-shrink-0 items-center">
            <button type="button" onClick={onEdit} aria-label={`Edit ${c.title}`} className="icon-btn -mr-1.5">
              <Pencil size={16} aria-hidden />
            </button>
            <button type="button" onClick={onDelete} aria-label={`Delete ${c.title}`} className="icon-btn active:text-red-400">
              <Trash2 size={16} aria-hidden />
            </button>
          </div>
        </div>

        {/* Reason quote */}
        {c.description && (
          <div className="flex gap-2 border-l-2 border-gold/40 py-0.5 pl-3 text-[13px] text-muted-foreground">
            <Quote size={12} className="mt-0.5 flex-shrink-0 text-gold/70" aria-hidden />
            <p className="min-w-0 break-words leading-snug">{c.description}</p>
          </div>
        )}

        {/* Recent periods */}
        <div className="flex items-end gap-3">
          <div className="grid min-w-0 flex-1 grid-cols-7 gap-1.5" role="img"
            aria-label={`Kept ${periods.filter((p) => p.state === 'done').length} of the last ${periods.filter((p) => p.state !== 'none').length} ${meta.unitLabel}s`}>
            {periods.map((p) => (
              <span key={p.start} className="flex flex-col items-center gap-1.5">
                {c.frequency === 'daily' && (
                  <span className={cn('text-[10px] font-medium leading-none',
                    p.current ? 'text-foreground' : 'text-muted-foreground/70')}>
                    {WEEKDAY_INITIALS[weekdayIndex(p.start)]}
                  </span>
                )}
                <span className={cn('h-1.5 rounded-full transition-colors duration-200', PERIOD_BAR[p.state])} />
              </span>
            ))}
          </div>
          <span className="flex-shrink-0 text-[11px] font-semibold tabular-nums leading-none text-muted-foreground">
            {kept}/{elapsed} kept · {keptRate}%
          </span>
        </div>

        {/* Photo preview */}
        {hasPhoto && !periodChecked && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photoForChallenge ?? undefined} alt="Your proof photo" className="h-36 w-full rounded-xl object-cover" />
        )}

        {/* Check-in actions */}
        <div>
          {periodChecked ? (
            <div className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-center text-sm font-semibold text-emerald-300"
              role="status">
              <Check size={16} className="anim-pop flex-shrink-0" aria-hidden />
              <span className="min-w-0 tabular-nums">
                Done {periodWord} · {c.current_streak} {meta.unitLabel}{c.current_streak === 1 ? '' : 's'} streak
              </span>
            </div>
          ) : checkingIn && uploadingPhoto ? (
            // Only while the upload runs: if the camera is cancelled the
            // buttons below stay, so the card can never get stuck here.
            <div className="flex min-h-[48px] items-center justify-center gap-2 text-sm text-gold" role="status">
              <Loader2 size={16} className="animate-spin" aria-hidden />
              Uploading…
            </div>
          ) : hasPhoto ? (
            <button type="button" onClick={() => onCheckIn(true)}
              className="btn btn-block min-h-[48px] bg-emerald-500 text-white">
              <Check size={16} aria-hidden /> Submit with photo
            </button>
          ) : (
            <div className="grid grid-cols-[2fr_1fr] gap-2.5">
              <button type="button"
                onClick={() => {
                  if (needsPhoto) onCapturePhoto()
                  else onCheckIn(true)
                }}
                className="btn min-h-[48px] min-w-0 border border-emerald-500/30 bg-emerald-500/20 text-emerald-300">
                {needsPhoto
                  ? <Camera size={16} className="flex-shrink-0" aria-hidden />
                  : <Check size={16} className="flex-shrink-0" aria-hidden />}
                <span className="truncate">Done {periodWord}</span>
              </button>
              <button type="button" onClick={() => onCheckIn(false)} disabled={missedNow}
                className="btn min-h-[48px] min-w-0 border border-red-500/20 bg-red-500/10 text-red-300">
                <X size={16} className="flex-shrink-0" aria-hidden />
                <span className="truncate">{missedNow ? 'Missed' : 'Miss'}</span>
              </button>
            </div>
          )}
          {c.requires_photo && !periodChecked && !checkingIn && (
            <p className="mt-2 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
              <Camera size={12} aria-hidden /> Photo proof required each {meta.unitLabel}
            </p>
          )}
        </div>

        {/* AI tips: one quiet row, opened on demand */}
        {!pack ? (
          <button type="button" onClick={onGenerateAi} disabled={generatingAi}
            className="btn btn-ghost btn-block -my-1 text-cyan-300">
            {generatingAi
              ? <RefreshCw size={14} className="animate-spin" aria-hidden />
              : <Sparkles size={14} aria-hidden />}
            {generatingAi ? 'Asking AI…' : 'Get AI tips'}
          </button>
        ) : (
          <div className="-my-1">
            <button type="button" onClick={() => setTipsOpen((o) => !o)}
              aria-expanded={tipsOpen} aria-controls={tipsId}
              className="btn btn-ghost btn-block justify-between px-1 text-cyan-300">
              <span className="flex items-center gap-2"><Sparkles size={14} aria-hidden /> AI tips</span>
              <ChevronDown size={16} aria-hidden
                className={cn('transition-transform duration-200', tipsOpen && 'rotate-180')} />
            </button>
            {tipsOpen && (
              <div id={tipsId} className="anim-fade mt-1 space-y-3 rounded-xl border border-cyan-400/30 bg-gradient-to-br from-cyan-500/10 via-blue-700/5 to-transparent p-3">
                <div className="flex items-start gap-2">
                  <div className="selectable min-w-0 flex-1 space-y-2">
                    {pack.why_this_works && (
                      <p className="flex gap-2 text-[13px] leading-snug text-foreground">
                        <Check size={14} className="mt-0.5 flex-shrink-0 text-emerald-300" aria-hidden />
                        <span className="min-w-0 break-words">{pack.why_this_works}</span>
                      </p>
                    )}
                    {pack.hardest_obstacle && (
                      <p className="flex gap-2 text-[13px] leading-snug text-foreground">
                        <AlertTriangle size={14} className="mt-0.5 flex-shrink-0 text-orange-300" aria-hidden />
                        <span className="min-w-0 break-words">{pack.hardest_obstacle}</span>
                      </p>
                    )}
                    {pack.daily_anchor && (
                      <p className="flex gap-2 text-[13px] leading-snug text-foreground">
                        <Anchor size={14} className="mt-0.5 flex-shrink-0 text-gold" aria-hidden />
                        <span className="min-w-0 break-words">Anchor: {pack.daily_anchor}</span>
                      </p>
                    )}
                  </div>
                  <button type="button" onClick={onDismissAi} aria-label="Clear AI tips"
                    className="icon-btn -mr-1.5 -mt-1.5">
                    <X size={16} aria-hidden />
                  </button>
                </div>

                {(pack.supporting_habits?.length ?? 0) > 0 && (
                  <div className="space-y-1.5 border-t border-white/[0.08] pt-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">Supporting habits</p>
                    {pack.supporting_habits.map((h, i) => {
                      const key = `${c.id}-${i}-${h.name}`
                      const added = addedHabitKeys.has(key)
                      const adding = addingHabitKey === key
                      return (
                        <div key={key} className="surface-inset flex items-center gap-2.5 py-1.5 pl-3 pr-1.5">
                          <span className="text-base" aria-hidden>{h.emoji || '⭐'}</span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13px] font-semibold text-foreground">{h.name}</p>
                            <p className="truncate text-xs text-muted-foreground">{habitCadence(h)}</p>
                          </div>
                          <button type="button" onClick={() => onAddSupportingHabit(h, key)}
                            disabled={added || adding}
                            aria-label={added ? `${h.name} added` : `Add habit ${h.name}`}
                            className={cn('btn min-h-[44px] flex-shrink-0 px-3 text-[13px] disabled:opacity-100',
                              added ? 'border border-emerald-500/30 bg-emerald-500/15 text-emerald-300' : 'bg-cyan-500 text-white'
                            )}>
                            {added ? <><Check size={13} aria-hidden /> Added</>
                              : adding ? <Loader2 size={13} className="animate-spin" aria-hidden />
                              : <><Plus size={13} aria-hidden /> Add</>}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </article>
    </SwipeRow>
  )
}
