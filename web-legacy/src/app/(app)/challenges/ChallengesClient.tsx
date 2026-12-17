'use client'

import { useState, useRef, useMemo, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import {
  Plus, Camera, Trash2, Pencil, Sparkles, Quote, RefreshCw, X, Check, Flame,
  Target, Trophy, AlertTriangle, Anchor, Loader2,
} from 'lucide-react'
import { cn, todayString } from '@/lib/utils'
import HistoryTeaserCard from '@/components/HistoryTeaserCard'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import Sheet from '@/components/ui/Sheet'
import { computeChallengesHistory } from '@/lib/history'
import {
  type ChallengeFrequency, FREQUENCY,
  totalUnits, unitsElapsed, hasCheckedThisPeriod,
  periodStreak,
} from '@/lib/challenges'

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
  challenge_checkins: {
    date: string
    completed: boolean
    photo_url: string | null
    sadqa_paid: boolean
  }[]
}

interface Props {
  challenges: Challenge[]
  userId: string
}

/** Local, not-yet-confirmed changes. Dropped as soon as fresh server data lands. */
interface Optimistic {
  checkins: Record<string, { completed: boolean; photo_url: string | null; streak: number }>
  hidden: string[]
  aiDismissed: string[]
}
const NO_OPTIMISTIC: Optimistic = { checkins: {}, hidden: [], aiDismissed: [] }

const FREQ_KEYS: ChallengeFrequency[] = ['daily', 'weekly', 'monthly', 'yearly']
const FREQ_TONE: Record<ChallengeFrequency, { card: string; chip: string; ring: string }> = {
  daily:   { card: 'from-emerald-500/10 via-white/[0.03] to-transparent border-emerald-400/20', chip: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30', ring: 'ring-emerald-400/30' },
  weekly:  { card: 'from-cyan-500/10 via-white/[0.03] to-transparent border-cyan-400/20',       chip: 'bg-cyan-500/15 text-cyan-300 border-cyan-400/30',         ring: 'ring-cyan-400/30' },
  monthly: { card: 'from-violet-500/10 via-white/[0.03] to-transparent border-violet-400/20',   chip: 'bg-violet-500/15 text-violet-300 border-violet-400/30',   ring: 'ring-violet-400/30' },
  yearly:  { card: 'from-gold/10 via-white/[0.03] to-transparent border-gold/25',                chip: 'bg-gold/15 text-gold border-gold/30',                       ring: 'ring-gold/30' },
}

function habitCadence(h: SupportingHabit) {
  return h.type === 'simple' ? 'Yes/No · daily'
    : h.type === 'counter' ? `${h.target_value ?? '?'} ${h.unit ?? ''} · daily`
    : `${h.time_target_mins ?? '?'} min · daily`
}

// ============================================================
// Page
// ============================================================
export default function ChallengesClient({ challenges, userId }: Props) {
  const router = useRouter()
  const supabase = createClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const today = todayString()

  // Create / edit sheet. The form keeps its own state so typing never
  // re-renders the challenge list behind it.
  const [showCreate, setShowCreate] = useState(false)
  const [editing, setEditing] = useState<Challenge | null>(null)

  const [checkingIn, setCheckingIn] = useState<string | null>(null)
  const [photoForChallenge, setPhotoForChallenge] = useState<string | null>(null)
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  // Supporting-habit "Add" feedback
  const [addingHabitKey, setAddingHabitKey] = useState<string | null>(null)
  const [addedHabitKeys, setAddedHabitKeys] = useState<Set<string>>(new Set())

  // ---- optimistic layer ----
  const [optimistic, setOptimistic] = useState<Optimistic>(NO_OPTIMISTIC)
  const pendingWrites = useRef(0)
  useEffect(() => {
    // Fresh server data arrived and nothing is in flight: it is the truth now.
    if (pendingWrites.current === 0) setOptimistic(NO_OPTIMISTIC)
  }, [challenges])

  /** Run a write; refresh once every in-flight write has settled. */
  async function track(fn: () => Promise<void>) {
    pendingWrites.current += 1
    try {
      await fn()
    } finally {
      pendingWrites.current -= 1
      if (pendingWrites.current === 0) router.refresh()
    }
  }

  const visible = useMemo(() => {
    const { checkins, hidden, aiDismissed } = optimistic
    return challenges
      .filter((c) => !hidden.includes(c.id))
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
              { date: today, completed: ci.completed, photo_url: ci.photo_url, sadqa_paid: false },
            ],
            current_streak: ci.streak,
            longest_streak: Math.max(c.longest_streak, ci.streak),
          } : {}),
        }
      })
  }, [challenges, optimistic, today])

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
    setActionError(null)
    try {
      const res = await fetch('/api/ai/challenge-starter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId: id }),
      })
      if (!res.ok) {
        const b = await res.json().catch(() => ({}))
        setActionError(b?.error || 'AI tips failed — try again')
      } else {
        router.refresh()
      }
    } catch (e: any) {
      setActionError(e?.message || 'Network error')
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
      if (res.ok) setAddedHabitKeys((s) => new Set(s).add(key))
      else setActionError('Could not add that habit — try again')
    } catch (e: any) {
      setActionError(e?.message || 'Network error')
    }
    setAddingHabitKey(null)
    router.refresh()
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file || !checkingIn) return
    setUploadingPhoto(true)
    const ext = file.name.split('.').pop()
    const path = `${userId}/challenges/${checkingIn}-${today}.${ext}`
    const { error } = await supabase.storage.from('challenge-photos').upload(path, file, { upsert: true })
    if (!error) {
      const { data } = supabase.storage.from('challenge-photos').getPublicUrl(path)
      setPhotoForChallenge(data.publicUrl)
    }
    setUploadingPhoto(false)
  }

  async function checkIn(challenge: Challenge, completed: boolean) {
    if (completed && challenge.requires_photo && !photoForChallenge) {
      setCheckingIn(challenge.id)
      fileRef.current?.click()
      return
    }

    const photo = completed ? photoForChallenge : null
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
    setActionError(null)
    setOptimistic((o) => ({
      ...o,
      checkins: { ...o.checkins, [challenge.id]: { completed, photo_url: photo, streak: newStreak } },
    }))
    setPhotoForChallenge(null)
    setCheckingIn(null)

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
        setPhotoForChallenge(prevPhoto)
        setCheckingIn(prevCheckingIn)
        setActionError('Could not save your check-in. Check your connection and try again.')
      }
    })
  }

  async function deleteChallenge(id: string) {
    if (!confirm('Delete this challenge?')) return
    setOptimistic((o) => ({ ...o, hidden: [...o.hidden, id] }))
    await track(async () => {
      try {
        const res = await fetch(`/api/challenges/${id}`, { method: 'DELETE' })
        if (!res.ok) throw new Error()
      } catch {
        setOptimistic((o) => ({ ...o, hidden: o.hidden.filter((x) => x !== id) }))
        setActionError('Could not delete that challenge — try again')
      }
    })
  }

  // Today's progress (for header)
  const todayDone = active.filter((c) => hasCheckedThisPeriod(c.frequency, c.challenge_checkins ?? [], today)).length
  const pct = active.length > 0 ? Math.round((todayDone / active.length) * 100) : 0
  const allDone = pct === 100 && active.length > 0

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="Challenges"
        subtitle={`${active.length} active · ${todayDone} on track this period`}
        actions={
          <button type="button" onClick={openCreate} className="btn btn-secondary">
            <Plus size={16} className="text-gold" aria-hidden /> New
          </button>
        }
      />

      {actionError && (
        <div className="notice notice-error items-center" role="alert">
          <AlertTriangle size={16} className="flex-shrink-0" aria-hidden />
          <p className="min-w-0 flex-1">{actionError}</p>
          <button type="button" onClick={() => setActionError(null)} aria-label="Dismiss"
            className="icon-btn -my-2 -mr-2">
            <X size={16} aria-hidden />
          </button>
        </div>
      )}

      {/* Aggregate progress */}
      <div className="nafs-card p-4 anim-up">
        <div className="mb-2.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-foreground">Today&apos;s check-in progress</p>
            <p className="truncate text-xs text-muted-foreground" suppressHydrationWarning>
              {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
            </p>
          </div>
          <span className={cn('flex-shrink-0 text-2xl font-bold tabular-nums',
            allDone ? 'text-emerald-400' : pct >= 50 ? 'text-gold' : 'text-muted-foreground'
          )}>{pct}%</span>
        </div>
        <div className="progress-track">
          <div className={cn('h-full rounded-full transition-[width] duration-300',
            allDone ? 'bg-emerald-400' : 'bg-gold'
          )} style={{ width: `${pct}%` }} />
        </div>
      </div>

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
          description="Pick something hard. Skip a period → it auto-restarts."
          action={
            <button type="button" onClick={openCreate} className="btn btn-gold">
              <Plus size={16} aria-hidden /> New challenge
            </button>
          }
        />
      )}

      {/* Active cards */}
      {active.length > 0 && (
        <div className="page-grid-2 items-start">
          {active.map((c) => (
            <ChallengeCard key={c.id} challenge={c} today={today}
              checkingIn={checkingIn === c.id}
              photoForChallenge={photoForChallenge}
              uploadingPhoto={uploadingPhoto}
              onCheckIn={(done) => checkIn(c, done)}
              onEdit={() => openEdit(c)}
              onDelete={() => deleteChallenge(c.id)}
              onCapturePhoto={() => { setCheckingIn(c.id); fileRef.current?.click() }}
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
            {finished.map((c) => (
              <div key={c.id} className="flex min-h-[56px] items-center gap-3 py-2 pl-4 pr-1.5">
                <span className="icon-tile text-xl" aria-hidden>{c.emoji}</span>
                <div className="min-w-0 flex-1">
                  <p className="list-row-title truncate">{c.title}</p>
                  <p className="list-row-sub truncate tabular-nums">
                    {totalUnits(c.frequency, c.duration_days)} {FREQUENCY[c.frequency].unitLabel}s ·
                    best streak {c.longest_streak}
                  </p>
                </div>
                <button type="button" onClick={() => deleteChallenge(c.id)} aria-label={`Delete ${c.title}`}
                  className="icon-btn active:text-red-400">
                  <Trash2 size={16} aria-hidden />
                </button>
              </div>
            ))}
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
        <div className="flex gap-2">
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
  challenge: c, today, checkingIn, photoForChallenge, uploadingPhoto,
  onCheckIn, onEdit, onDelete, onCapturePhoto, onDismissAi, onGenerateAi, generatingAi,
  addingHabitKey, addedHabitKeys, onAddSupportingHabit,
}: {
  challenge: Challenge
  today: string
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
  const tone = FREQ_TONE[c.frequency]
  const meta = FREQUENCY[c.frequency]
  const elapsed = unitsElapsed(c.frequency, c.start_date, today)
  const total = totalUnits(c.frequency, c.duration_days)
  const pct = Math.min(100, Math.round((elapsed / total) * 100))
  const periodChecked = hasCheckedThisPeriod(c.frequency, c.challenge_checkins ?? [], today)
  const completedDays = (c.challenge_checkins ?? []).filter((ck) => ck.completed).length
  const completionRate = total > 0 ? Math.round((completedDays / total) * 100) : 0
  const periodWord = meta.unitLabel === 'day' ? 'today' : `this ${meta.unitLabel}`
  const pack = c.ai_starter_pack

  return (
    <article className={cn(
      'relative min-w-0 space-y-4 overflow-hidden rounded-2xl border bg-gradient-to-br p-4 sm:p-5',
      tone.card
    )}>
      {/* Header */}
      <div className="flex items-start gap-3">
        <div className={cn('flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl text-2xl ring-1', tone.chip, tone.ring)} aria-hidden>
          {c.emoji}
        </div>
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider', tone.chip)}>
              <span aria-hidden>{meta.emoji}</span> {meta.label}
            </span>
            {c.current_streak > 0 && (
              <span className="inline-flex items-center gap-1 text-sm font-bold tabular-nums text-orange-400">
                <Flame size={14} aria-hidden /> {c.current_streak}
                <span className="sr-only"> streak</span>
              </span>
            )}
          </div>
          <h3 className="break-words font-bold leading-tight text-foreground">{c.title}</h3>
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
        <div className="flex gap-2 border-l-2 border-gold/40 py-0.5 pl-3 text-[13px] italic text-muted-foreground">
          <Quote size={12} className="mt-0.5 flex-shrink-0 text-gold/70" aria-hidden />
          <p className="min-w-0 break-words leading-snug">{c.description}</p>
        </div>
      )}

      {/* Manual AI tips trigger when none yet */}
      {!pack && (
        <button type="button" onClick={onGenerateAi} disabled={generatingAi}
          className="btn btn-block border border-cyan-400/30 bg-cyan-500/10 text-cyan-300">
          {generatingAi
            ? <RefreshCw size={14} className="animate-spin" aria-hidden />
            : <Sparkles size={14} aria-hidden />}
          {generatingAi ? 'Asking AI…' : 'Get AI tips'}
        </button>
      )}

      {/* AI starter pack */}
      {pack && (
        <div className="space-y-3 rounded-xl border border-cyan-400/30 bg-gradient-to-br from-cyan-500/10 via-blue-700/5 to-transparent p-3">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1 space-y-2">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                <Sparkles size={12} aria-hidden /> AI tips
              </p>
              {pack.why_this_works && (
                <p className="flex gap-2 text-[13px] leading-snug text-foreground">
                  <Check size={14} className="mt-0.5 flex-shrink-0 text-emerald-300" aria-hidden />
                  <span className="min-w-0">{pack.why_this_works}</span>
                </p>
              )}
              {pack.hardest_obstacle && (
                <p className="flex gap-2 text-[13px] leading-snug text-foreground">
                  <AlertTriangle size={14} className="mt-0.5 flex-shrink-0 text-orange-300" aria-hidden />
                  <span className="min-w-0">{pack.hardest_obstacle}</span>
                </p>
              )}
              {pack.daily_anchor && (
                <p className="flex gap-2 text-[13px] leading-snug text-foreground">
                  <Anchor size={14} className="mt-0.5 flex-shrink-0 text-gold" aria-hidden />
                  <span className="min-w-0">Anchor: {pack.daily_anchor}</span>
                </p>
              )}
            </div>
            <button type="button" onClick={onDismissAi} aria-label="Close AI tips"
              className="icon-btn -mr-1.5 -mt-1.5">
              <X size={16} aria-hidden />
            </button>
          </div>

          {(pack.supporting_habits?.length ?? 0) > 0 && (
            <div className="space-y-1.5 border-t border-white/[0.08] pt-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">Supporting habits</p>
              {pack.supporting_habits!.map((h, i) => {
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
                      className={cn('btn btn-sm flex-shrink-0 disabled:opacity-100',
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

      {/* Progress */}
      <div>
        <div className="mb-1.5 flex justify-between gap-3 text-xs text-muted-foreground">
          <span className="font-medium tabular-nums">
            {meta.label.replace('ly', '')} {elapsed} of {total}
          </span>
          <span className="font-semibold tabular-nums">{pct}%</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-gradient-to-r from-primary via-teal-light to-gold transition-[width] duration-300"
            style={{ width: `${pct}%` }} />
        </div>
        <div className="mt-1.5 flex justify-between gap-3 text-[11px] tabular-nums text-muted-foreground">
          <span>Started {new Date(c.start_date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
          <span>{Math.max(0, total - elapsed)} {meta.unitLabel}{total - elapsed === 1 ? '' : 's'} left</span>
        </div>
        {completedDays > 0 && (
          <p className="mt-1 flex items-center gap-1 text-[11px] tabular-nums text-muted-foreground">
            <Check size={11} className="flex-shrink-0 text-emerald-400" aria-hidden />
            {completedDays} of {total} {meta.unitLabel}s done so far ({completionRate}% completion)
          </p>
        )}
      </div>

      {/* Photo proof badge */}
      {c.requires_photo && (
        <div className="flex items-center gap-2 text-xs text-gold">
          <Camera size={13} aria-hidden /> Photo proof required each {meta.unitLabel}
        </div>
      )}

      {/* Photo preview */}
      {checkingIn && photoForChallenge && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photoForChallenge} alt="Your proof photo" className="h-36 w-full rounded-xl object-cover" />
      )}

      {/* Check-in actions */}
      <div>
        {periodChecked ? (
          <div className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-center text-sm font-semibold text-emerald-300"
            role="status">
            <Check size={16} className="flex-shrink-0" aria-hidden />
            <span className="min-w-0 tabular-nums">
              Done {periodWord} · {c.current_streak} {meta.unitLabel}{c.current_streak === 1 ? '' : 's'} streak
            </span>
          </div>
        ) : checkingIn && !photoForChallenge && c.requires_photo ? (
          <div className="flex min-h-[48px] items-center justify-center gap-2 text-sm text-gold" role="status">
            {uploadingPhoto
              ? <Loader2 size={16} className="animate-spin" aria-hidden />
              : <Camera size={16} aria-hidden />}
            {uploadingPhoto ? 'Uploading…' : 'Take your proof photo'}
          </div>
        ) : (
          <div className="grid grid-cols-[2fr_1fr] gap-2.5">
            <button type="button"
              onClick={() => {
                if (c.requires_photo && !photoForChallenge) onCapturePhoto()
                else onCheckIn(true)
              }}
              className="btn min-h-[48px] min-w-0 border border-emerald-500/30 bg-emerald-500/20 text-emerald-300">
              <Check size={16} className="flex-shrink-0" aria-hidden />
              <span className="truncate">Done {periodWord}</span>
            </button>
            <button type="button"
              onClick={() => {
                if (confirm(`Mark this ${meta.unitLabel} as missed? Your streak resets, but the challenge keeps running until ${new Date(new Date(c.start_date + 'T12:00:00').getTime() + c.duration_days * 86400000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.`))
                  onCheckIn(false)
              }}
              className="btn min-h-[48px] min-w-0 border border-red-500/20 bg-red-500/10 text-red-300">
              <X size={16} className="flex-shrink-0" aria-hidden />
              <span className="truncate">Missed</span>
            </button>
          </div>
        )}
        {checkingIn && photoForChallenge && !periodChecked && (
          <button type="button" onClick={() => onCheckIn(true)}
            className="btn btn-block mt-2.5 min-h-[48px] bg-emerald-500 text-white">
            <Check size={16} aria-hidden /> Submit with photo
          </button>
        )}
      </div>
    </article>
  )
}
