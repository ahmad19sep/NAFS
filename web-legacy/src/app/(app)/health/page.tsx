'use client'

export const dynamic = 'force-dynamic'

import { useState, useEffect, useMemo, useCallback, useRef, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { cn, todayString } from '@/lib/utils'
import { Droplet, Footprints, Moon, Sun, Dumbbell, Scale, Ruler, Plus, Minus, X, Trash2, Sparkles, RefreshCw, Check, HeartPulse, Loader2 } from 'lucide-react'
import HistoryTeaserCard from '@/components/HistoryTeaserCard'
import { computeHealthHistory } from '@/lib/history'
import { computeBMI } from '@/lib/bmi'
import { classifyWrite } from '@/lib/write-conflict'
import { healthProgress } from '@/lib/health-progress'
import {
  type CustomMetric, type CustomMetricType, type ExtrasValues, type SleepSession,
  makeMetricId, isMetricDone,
  makeSleepSessionId, sleepSessionMinutes, totalSleepMinutes, formatDuration,
} from '@/lib/health'
import MealsCard from '@/components/MealsCard'
import { type Meal, ensureCoreMeals } from '@/lib/food'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import Sheet from '@/components/ui/Sheet'
import { Skeleton, SkeletonCard } from '@/components/ui/Skeleton'
import ProgressRing from '@/components/ui/ProgressRing'
import { toast } from '@/components/ui/Toast'
import { haptic } from '@/components/ui/haptic'
import WeekCard from './WeekCard'

// ============================================================
// Page
// ============================================================
export default function HealthPage() {
  const router = useRouter()
  const supabase = createClient()
  const today = todayString()

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [userId, setUserId] = useState<string | null>(null)

  // Profile (one-time)
  const [heightCm, setHeightCm] = useState<number | null>(null)
  const [profileWeight, setProfileWeight] = useState<number | null>(null)
  const [extrasConfig, setExtrasConfig] = useState<CustomMetric[]>([])
  const [hiddenDefaults, setHiddenDefaults] = useState<string[]>([])

  // Daily entry
  const [water, setWater] = useState(0)
  const [steps, setSteps] = useState('')
  const [exercise, setExercise] = useState(false)
  const [exerciseMins, setExerciseMins] = useState('')
  const [weight, setWeight] = useState('')
  const [notes, setNotes] = useState('')
  const [extrasValues, setExtrasValues] = useState<ExtrasValues>({})
  const [sleepSessions, setSleepSessions] = useState<SleepSession[]>([])
  const [meals, setMeals] = useState<Meal[]>(() => ensureCoreMeals([]))

  // Setup modal
  const [showSetup, setShowSetup] = useState(false)
  const [setupHeight, setSetupHeight] = useState('')
  const [setupWeight, setSetupWeight] = useState('')
  const [setupSaving, setSetupSaving] = useState(false)
  const [setupError, setSetupError] = useState<string | null>(null)

  // Add-metric form
  const [showAddMetric, setShowAddMetric] = useState(false)
  const [newMetricName, setNewMetricName] = useState('')
  const [newMetricEmoji, setNewMetricEmoji] = useState('💊')
  const [newMetricType, setNewMetricType] = useState<CustomMetricType>('boolean')
  const [newMetricTarget, setNewMetricTarget] = useState('')
  const [newMetricUnit, setNewMetricUnit] = useState('')

  const [history30, setHistory30] = useState<any[]>([])

  // AI recommendation state
  type AiHealthRec = {
    summary: string
    priorities: string[]
    suggested_goals: Array<{ title: string; type: 'weekly' | 'monthly' | 'yearly'; category: string }>
    suggested_habits: Array<{
      name: string; emoji: string; type: 'simple' | 'counter' | 'duration'
      target_value?: number; unit?: string; time_target_mins?: number
    }>
    generated_at: string
  }
  const [aiRec, setAiRec] = useState<AiHealthRec | null>(null)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiDismissed, setAiDismissed] = useState(false)
  const [adding, setAdding] = useState<string | null>(null)
  const [addedKeys, setAddedKeys] = useState<Set<string>>(new Set())

  // Today's row and the version it was at when this page loaded. Together they
  // let a save refuse to overwrite a change made somewhere else.
  const [logId, setLogId] = useState<string | null>(null)
  const [loadedAt, setLoadedAt] = useState<string | null>(null)
  const [conflict, setConflict] = useState(false)

  // Latest settings, for actions that run later (Undo in a toast).
  const extrasConfigRef = useRef<CustomMetric[]>([])
  const hiddenDefaultsRef = useRef<string[]>([])
  useEffect(() => {
    extrasConfigRef.current = extrasConfig
    hiddenDefaultsRef.current = hiddenDefaults
  }, [extrasConfig, hiddenDefaults])

  useEffect(() => {
    async function load() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      setUserId(user.id)

      const thirtyAgo = new Date()
      thirtyAgo.setDate(thirtyAgo.getDate() - 29)
      const thirtyAgoStr = thirtyAgo.toISOString().split('T')[0]

      const [{ data: profile }, { data: todayLog }, { data: rangeLogs }] = await Promise.all([
        // Use select('*') so missing optional columns don't break the load
        supabase.from('users').select('*').eq('id', user.id).maybeSingle(),
        supabase.from('health_logs').select('*').eq('user_id', user.id).eq('date', today).maybeSingle(),
        supabase.from('health_logs').select('*').eq('user_id', user.id).gte('date', thirtyAgoStr),
      ])

      setHeightCm(profile?.height_cm ?? null)
      setProfileWeight(profile?.weight_kg ?? null)
      setExtrasConfig((profile?.health_extras_config ?? []) as CustomMetric[])
      setHiddenDefaults((profile?.health_defaults_hidden ?? []) as string[])
      setAiRec((profile?.ai_health_recommendation ?? null) as AiHealthRec | null)

      // First-time setup is required only when height OR weight is missing.
      // Sleep schedule is optional and can be set later in profile.
      const isFirstTime = !profile?.height_cm || !profile?.weight_kg
      if (isFirstTime) {
        setShowSetup(true)
        setSetupHeight(String(profile?.height_cm ?? ''))
        setSetupWeight(String(profile?.weight_kg ?? ''))
      }

      if (todayLog) {
        setLogId(todayLog.id)
        setLoadedAt(todayLog.updated_at)
        setWater(todayLog.water_glasses ?? 0)
        setSteps(String(todayLog.steps ?? ''))
        setExercise(todayLog.exercise_done ?? false)
        setExerciseMins(String(todayLog.exercise_minutes ?? ''))
        setWeight(String(todayLog.weight_kg ?? ''))
        setNotes(todayLog.notes ?? '')
        setExtrasValues((todayLog.extras ?? {}) as ExtrasValues)

        // Sessions win; fall back to the old single bedtime/wake pair on rows
        // saved before the migration.
        const stored = (todayLog.sleep_sessions ?? []) as SleepSession[]
        if (Array.isArray(stored) && stored.length) {
          setSleepSessions(stored.map((s) => ({
            id: s.id ?? makeSleepSessionId(),
            start: (s.start ?? '').slice(0, 5),
            end: (s.end ?? '').slice(0, 5),
          })))
        } else if (todayLog.sleep_time && todayLog.wake_time) {
          setSleepSessions([{
            id: makeSleepSessionId(),
            start: todayLog.sleep_time.slice(0, 5),
            end: todayLog.wake_time.slice(0, 5),
          }])
        }

        setMeals(ensureCoreMeals(todayLog.meals as Meal[] | null))
      }
      setHistory30(rangeLogs ?? [])
      setLoading(false)
    }
    load()
  }, [])

  // ---- derived ----
  const bmi = useMemo(
    () => (heightCm && profileWeight ? computeBMI(profileWeight, heightCm) : null),
    [heightCm, profileWeight]
  )
  const sleptMins = useMemo(() => totalSleepMinutes(sleepSessions), [sleepSessions])
  const history = useMemo(() => computeHealthHistory(history30, today), [history30, today])

  function addSleepSession() {
    setSleepSessions((prev) => [...prev, { id: makeSleepSessionId(), start: '', end: '' }])
  }
  function updateSleepSession(id: string, patch: Partial<SleepSession>) {
    setSleepSessions((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  }
  function removeSleepSession(id: string) {
    setSleepSessions((prev) => prev.filter((s) => s.id !== id))
  }

  // ---- actions ----
  async function saveSetup() {
    setSetupError(null)
    const h = Number(setupHeight)
    const w = Number(setupWeight)
    if (!h || h < 80 || h > 250) { setSetupError('Please enter a valid height (80–250 cm)'); return }
    if (!w || w < 20 || w > 400) { setSetupError('Please enter a valid weight (20–400 kg)'); return }
    setSetupSaving(true)

    const { data: { user }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !user) { setSetupSaving(false); setSetupError('Not signed in'); return }

    let { data: updated, error } = await supabase
      .from('users').update({ height_cm: h, weight_kg: w }).eq('id', user.id)
      .select('height_cm, weight_kg').maybeSingle()

    // No row matched → the users profile row is missing (e.g. signup ran
    // before migrations). Create it now instead of failing.
    if (!updated && !error) {
      const meta = (user.user_metadata ?? {}) as Record<string, any>
      const fallbackName =
        (meta.name || meta.full_name || '').trim() || (user.email?.split('@')[0] ?? '')
      const ins = await supabase.from('users')
        .upsert({
          id: user.id,
          email: user.email ?? '',
          name: fallbackName,
          onboarding_complete: true,
          height_cm: h,
          weight_kg: w,
        })
        .select('height_cm, weight_kg').maybeSingle()
      updated = ins.data
      error   = ins.error
    }

    setSetupSaving(false)
    if (error) { setSetupError(error.message); return }
    if (!updated) { setSetupError('Could not save your profile. Please sign out and back in.'); return }

    setHeightCm(updated.height_cm)
    setProfileWeight(updated.weight_kg)
    setShowSetup(false)

    // Fire-and-forget AI recommendation if one doesn't exist yet
    if (!aiRec) generateAiRecommendation()
  }

  async function generateAiRecommendation() {
    setAiLoading(true)
    try {
      const res = await fetch('/api/ai/health-recommend', { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.recommendation) {
        setAiRec(data.recommendation)
      } else {
        console.warn('health-recommend failed:', data?.error)
      }
    } catch (err) {
      console.warn('health-recommend network error:', err)
    }
    setAiLoading(false)
  }

  async function addSuggestedGoal(g: { title: string; type: 'weekly' | 'monthly' | 'yearly'; category: string }, key: string) {
    setAdding(key)
    const start = today
    const days = g.type === 'weekly' ? 7 : g.type === 'monthly' ? 30 : 365
    const deadline = new Date(today + 'T12:00:00')
    deadline.setDate(deadline.getDate() + days)
    if (!userId) { setAdding(null); return }
    const { error } = await supabase.from('goals').insert({
      user_id: userId,
      title: g.title,
      emoji: '🎯',
      goal_type: g.type,
      category: g.category || 'health',
      start_date: start,
      deadline: deadline.toISOString().split('T')[0],
      progress_pct: 0,
      linked_habit_ids: [],
    })
    setAdding(null)
    if (error) { toast.error('Could not add the goal', { description: 'Check your connection and try again.' }); return }
    setAddedKeys((s) => new Set(s).add(key))
    toast.success('Goal added', { description: g.title })
  }

  async function addSuggestedHabit(h: AiHealthRec['suggested_habits'][number], key: string) {
    setAdding(key)
    let ok = false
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
          category: 'health',
          score_weight: 2,
          schedule_kind: 'daily',
        }),
      })
      ok = res.ok
    } catch {
      ok = false
    }
    setAdding(null)
    if (!ok) { toast.error('Could not add the habit', { description: 'Check your connection and try again.' }); return }
    setAddedKeys((s) => new Set(s).add(key))
    toast.success('Habit added', { description: h.name })
  }

  /** Saves a profile setting; resolves false when the write failed. */
  async function saveProfileSetting(patch: { health_extras_config?: CustomMetric[]; health_defaults_hidden?: string[] }): Promise<boolean> {
    if (!userId) return false
    try {
      const { error } = await supabase.from('users').update(patch).eq('id', userId)
      return !error
    } catch {
      return false
    }
  }

  async function addCustomMetric() {
    if (!newMetricName.trim()) return
    const m: CustomMetric = {
      id: makeMetricId(newMetricName),
      name: newMetricName.trim(),
      emoji: newMetricEmoji || '⭐',
      type: newMetricType,
      target: newMetricType === 'boolean' ? null
            : newMetricTarget ? Number(newMetricTarget) : null,
      unit: newMetricType === 'boolean' ? null : newMetricUnit.trim() || null,
    }
    const previous = extrasConfig
    const next = [...extrasConfig, m]
    setExtrasConfig(next)
    setShowAddMetric(false)
    setNewMetricName(''); setNewMetricEmoji('💊')
    setNewMetricType('boolean'); setNewMetricTarget(''); setNewMetricUnit('')
    if (await saveProfileSetting({ health_extras_config: next })) {
      toast.success('Metric added', { description: m.name })
    } else {
      setExtrasConfig(previous)
      toast.error('Could not add the metric', { description: 'Check your connection and try again.' })
    }
  }

  async function removeCustomMetric(id: string) {
    const previous = extrasConfig
    const metric = previous.find((m) => m.id === id)
    if (!metric) return
    const index = previous.indexOf(metric)
    const previousValue = extrasValues[id]
    const next = previous.filter((m) => m.id !== id)
    setExtrasConfig(next)
    // Clear today's value too
    setExtrasValues((v) => { const copy = { ...v }; delete copy[id]; return copy })

    if (!(await saveProfileSetting({ health_extras_config: next }))) {
      setExtrasConfig(previous)
      if (previousValue !== undefined) setExtrasValues((v) => ({ ...v, [id]: previousValue }))
      toast.error('Could not remove the metric', { description: 'Check your connection and try again.' })
      return
    }
    toast({
      title: `${metric.name} removed`,
      description: 'Past data is kept in history.',
      action: {
        label: 'Undo',
        onClick: async () => {
          const current = extrasConfigRef.current
          if (current.some((m) => m.id === id)) return
          const restored = [...current]
          restored.splice(Math.min(index, restored.length), 0, metric)
          setExtrasConfig(restored)
          if (previousValue !== undefined) setExtrasValues((v) => ({ ...v, [id]: previousValue }))
          if (!(await saveProfileSetting({ health_extras_config: restored }))) {
            setExtrasConfig(current)
            toast.error('Could not restore the metric')
          }
        },
      },
    })
  }

  function updateExtra(id: string, value: number | boolean | null) {
    setExtrasValues((prev) => ({ ...prev, [id]: value }))
  }

  async function hideDefault(id: string, label: string) {
    const previous = hiddenDefaults
    const next = Array.from(new Set([...previous, id]))
    setHiddenDefaults(next)
    if (!(await saveProfileSetting({ health_defaults_hidden: next }))) {
      setHiddenDefaults(previous)
      toast.error(`Could not hide ${label.toLowerCase()}`, { description: 'Check your connection and try again.' })
      return
    }
    toast({
      title: `${label} hidden`,
      description: 'Add it back any time from Add metric. Past data is kept.',
      action: { label: 'Undo', onClick: () => { unhideDefault(id) } },
    })
  }
  async function unhideDefault(id: string) {
    const previous = hiddenDefaultsRef.current
    if (!previous.includes(id)) return
    const next = previous.filter((x) => x !== id)
    setHiddenDefaults(next)
    if (!(await saveProfileSetting({ health_defaults_hidden: next }))) {
      setHiddenDefaults(previous)
      toast.error('Could not add it back', { description: 'Check your connection and try again.' })
    }
  }
  const isHidden = (id: string) => hiddenDefaults.includes(id)

  // Optional built-ins — offered in "+ Add metric" once removed.
  // Sleep and meals aren't here: they're permanent parts of the page.
  const BUILTIN_METRICS = [
    { id: 'water',    name: 'Water',    icon: Droplet,    tint: 'text-blue-400' },
    { id: 'steps',    name: 'Steps',    icon: Footprints, tint: 'text-emerald-400' },
    { id: 'exercise', name: 'Exercise', icon: Dumbbell,   tint: 'text-pink-400' },
    { id: 'weight',   name: 'Weight',   icon: Scale,      tint: 'text-gold' },
  ] as const
  const hiddenBuiltins = BUILTIN_METRICS.filter((b) => isHidden(b.id))
  const nothingTracked = hiddenBuiltins.length === BUILTIN_METRICS.length && extrasConfig.length === 0

  async function save() {
    if (!userId) return
    setSaving(true)
    const dailyWeightNum = weight ? Number(weight) : null

    // Only complete periods count; sleep_hours carries the summed total so the
    // dashboard, reports and AI prompts need no changes.
    const sessions = sleepSessions.filter((s) => sleepSessionMinutes(s.start, s.end) != null)
    const totalMins = totalSleepMinutes(sessions)

    const payload = {
      user_id: userId, date: today,
      water_glasses: water,
      steps: steps ? Number(steps) : null,
      exercise_done: exercise,
      exercise_minutes: exerciseMins ? Number(exerciseMins) : null,
      weight_kg: dailyWeightNum,
      notes: notes || null,
      extras: extrasValues,
      meals,
      sleep_sessions: sessions,
      sleep_hours: sessions.length ? Math.round(totalMins / 6) / 10 : null,
      sleep_time: sessions[0]?.start ?? null,
      wake_time: sessions[sessions.length - 1]?.end ?? null,
      updated_at: new Date().toISOString(),
    }

    // LOG-01. Every field here is an absolute value taken from this form, so a
    // plain upsert is last-write-wins: open the page on a phone and a laptop,
    // save on both, and whichever saved first is silently replaced — including
    // fields the second device never touched. The row's updated_at acts as a
    // version. If it moved since this page loaded, someone else wrote to today
    // and we stop rather than overwrite them.
    let saved: { id: string; updated_at: string } | null = null

    const isInsert = !logId
    const { data, error } = isInsert
      ? await supabase.from('health_logs').insert(payload)
          .select('id, updated_at').maybeSingle()
      : await supabase.from('health_logs').update(payload)
          .eq('id', logId).eq('updated_at', loadedAt)
          .select('id, updated_at').maybeSingle()

    const outcome = classifyWrite(error, !!data, isInsert)
    if (outcome.kind !== 'saved') {
      setSaving(false)
      if (outcome.kind === 'conflict') setConflict(true)
      else { haptic('error'); toast.error('Could not save', { description: 'Nothing was lost. Check your connection and try again.' }) }
      return
    }
    saved = data

    if (saved) {
      setLogId(saved.id)
      setLoadedAt(saved.updated_at)
    }

    if (dailyWeightNum) {
      await supabase.from('users').update({ weight_kg: dailyWeightNum }).eq('id', userId)
      setProfileWeight(dailyWeightNum)
    }

    setSaving(false)
    haptic('success')
    toast.success('Health log saved', { description: `${progress.done} of ${progress.total} tracked today.` })
    router.push('/dashboard')
  }

  const closeAddMetric = useCallback(() => setShowAddMetric(false), [])

  const dateLabel = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })

  if (loading) return (
    <div className="page-shell page-stack" aria-busy="true" aria-label="Loading health">
      <PageHeader title="Health" subtitle={"\u00A0"} />
      <Skeleton className="h-[68px] w-full rounded-2xl" />
      <div className="page-grid-2">
        <Skeleton className="h-[104px] w-full rounded-2xl" />
        <Skeleton className="h-[116px] w-full rounded-2xl" />
      </div>
      <div className="grid gap-4 md:grid-cols-2 md:items-start md:gap-5">
        <div className="page-stack">
          <SkeletonCard lines={3} className="p-5" />
          <SkeletonCard lines={6} className="p-5" />
        </div>
        <div className="page-stack">
          <SkeletonCard lines={2} className="p-5" />
          <SkeletonCard lines={3} className="p-5" />
          <SkeletonCard lines={2} className="p-5" />
        </div>
      </div>
    </div>
  )

  // ============================================================
  // First-time setup — blocks everything else until done
  // ============================================================
  if (showSetup) {
    const previewBmi = (() => {
      const h = Number(setupHeight), w = Number(setupWeight)
      return h && w ? computeBMI(w, h) : null
    })()
    // Editing an existing profile (opened from the BMI banner) can be backed
    // out of; the first-time setup cannot.
    const canCancel = !!heightCm && !!profileWeight
    return (
      <div className="page-shell-narrow">
        <div className="mb-6 mt-2 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-red-400/30 bg-red-500/15 text-red-300" aria-hidden>
            <HeartPulse size={26} />
          </div>
          <h1 className="page-title">Set up your health profile</h1>
          <p className="mx-auto mt-1.5 max-w-xs text-sm leading-relaxed text-muted-foreground">
            We&apos;ll ask once — these power your BMI banner and health insights.
          </p>
        </div>

        <form className="nafs-card space-y-5 p-5" noValidate
          onSubmit={(e) => { e.preventDefault(); if (!setupSaving) saveSetup() }}>
          {/* Height + Weight */}
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0">
              <label htmlFor="setup-height" className="field-label flex items-center gap-1.5">
                <Ruler size={13} aria-hidden /> Height
              </label>
              <div className="flex items-center gap-2">
                <input id="setup-height" type="number" inputMode="decimal" value={setupHeight}
                  onChange={(e) => setSetupHeight(e.target.value)}
                  placeholder="170" min={80} max={250}
                  className="log-input min-w-0 flex-1 px-2 text-center text-lg font-bold tabular-nums" autoFocus />
                <span className="flex-shrink-0 text-[13px] text-muted-foreground">cm</span>
              </div>
            </div>
            <div className="min-w-0">
              <label htmlFor="setup-weight" className="field-label flex items-center gap-1.5">
                <Scale size={13} aria-hidden /> Weight
              </label>
              <div className="flex items-center gap-2">
                <input id="setup-weight" type="number" inputMode="decimal" value={setupWeight}
                  onChange={(e) => setSetupWeight(e.target.value)}
                  placeholder="70" min={20} max={400} step="0.1"
                  className="log-input min-w-0 flex-1 px-2 text-center text-lg font-bold tabular-nums" />
                <span className="flex-shrink-0 text-[13px] text-muted-foreground">kg</span>
              </div>
            </div>
          </div>

          {/* Height reserved so the button does not jump as the preview appears */}
          <div className="min-h-[46px]">
            {previewBmi && (
              <div className={cn('rounded-xl border px-3 py-3 text-center', TONE_BOX[previewBmi.tone])}>
                <p className="text-sm">
                  <span className="text-muted-foreground">BMI · </span>
                  <span className="font-bold tabular-nums">{previewBmi.value}</span>
                  <span className={cn('ml-1.5 font-semibold', TONE_TEXT[previewBmi.tone])}>{previewBmi.label}</span>
                </p>
              </div>
            )}
          </div>

          {setupError && (
            <div className="notice notice-error flex-col gap-0.5" role="alert">
              <p className="font-semibold">Couldn&apos;t save</p>
              <p>{setupError}</p>
            </div>
          )}

          <div className="flex gap-2">
            {canCancel && (
              <button type="button" onClick={() => { setSetupError(null); setShowSetup(false) }}
                disabled={setupSaving} className="btn btn-secondary btn-lg flex-1">
                Cancel
              </button>
            )}
            <button type="submit" disabled={setupSaving} aria-busy={setupSaving}
              className="btn btn-gold btn-lg flex-1">
              {setupSaving ? 'Saving…' : 'Continue'}
            </button>
          </div>
        </form>

        <p className="mt-4 text-center text-xs text-muted-foreground">
          Change these any time from the Health page.
        </p>
      </div>
    )
  }

  // ============================================================
  // Daily entry view
  // ============================================================
  // The same selector Home uses, fed from what is on screen rather than from
  // the saved row, so the count follows edits before they are saved. Home reads
  // the stored row through the identical function, so the two cannot drift.
  const progress = healthProgress(
    {
      sleep_sessions: sleepSessions,
      meals,
      water_glasses: water,
      steps: steps ? Number(steps) : null,
      exercise_done: exercise,
      extras: extrasValues,
    },
    hiddenDefaults,
    extrasConfig,
  )
  const tracked = progress.done
  const total = progress.total
  const trackedPct = total > 0 ? Math.min(100, Math.round((tracked / total) * 100)) : 0

  return (
    <div className="page-shell page-stack">
      <PageHeader title="Health" subtitle={dateLabel} />

      {/* Today at a glance: how much is logged, and which parts */}
      <section className="nafs-card flex items-center gap-4 p-4 sm:p-5" aria-label="Logged today">
        <ProgressRing value={tracked} max={Math.max(total, 1)} size={76}
          color={tracked === total && total > 0 ? '#34d399' : '#C9A227'}
          label={`${tracked} of ${total} logged today`}>
          <span className="stat-value text-[22px]">{tracked}<span className="text-sm font-medium text-muted-foreground">/{total}</span></span>
        </ProgressRing>
        <div className="min-w-0 flex-1">
          <h2 className="section-title">
            {tracked === 0 ? 'Nothing logged yet'
              : tracked === total ? 'Everything logged'
              : `${total - tracked} left to log`}
          </h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">{trackedPct}% of today tracked</p>
          <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Tracked categories">
            {progress.categories.map((c) => (
              <li key={c.id} className={cn('badge max-w-full', c.done && 'badge-green')}>
                {c.done && <Check size={11} strokeWidth={3} aria-hidden />}
                <span className="truncate">{c.label}</span>
                <span className="sr-only">{c.done ? ' logged' : ' not logged'}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Someone saved today's health log elsewhere while this page was open.
          Neither version is discarded automatically — reloading shows theirs,
          and the entries here stay on screen until then. */}
      {conflict && (
        <div className="rounded-2xl border border-orange-500/40 bg-orange-500/10 p-4" role="alert">
          <p className="text-[15px] font-semibold text-orange-300">Today was updated somewhere else</p>
          <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
            Another device saved today&apos;s health log after this page loaded. Saving
            now would overwrite it, including anything it recorded that isn&apos;t on
            this screen. Reload to see the newer version, then re-enter anything missing.
          </p>
          <button type="button" onClick={() => window.location.reload()}
            className="btn btn-teal mt-3">
            Reload today
          </button>
        </div>
      )}

      <div className="page-grid-2 md:items-start">
        <WeekCard logs={history30} today={today} />

        <div className="page-stack min-w-0">
          {/* BMI: the number, and where it sits on the scale */}
          {bmi && (
            <section className="nafs-card p-4 sm:p-5" aria-label="Body mass index">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="section-header">BMI</p>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <p className="stat-value text-3xl">{bmi.value}</p>
                    <p className={cn('truncate text-sm font-semibold', TONE_TEXT[bmi.tone])}>{bmi.label}</p>
                  </div>
                  <p className="mt-1 truncate text-xs tabular-nums text-muted-foreground">
                    {profileWeight} kg · {heightCm} cm
                  </p>
                </div>
                <button type="button"
                  onClick={() => {
                    setSetupHeight(String(heightCm ?? ''))
                    setSetupWeight(String(profileWeight ?? ''))
                    setShowSetup(true)
                  }}
                  aria-label="Edit height and weight"
                  className="icon-btn icon-btn-solid -mr-1 -mt-1">
                  <Ruler size={18} aria-hidden />
                </button>
              </div>
              <BmiScale value={bmi.value} />
            </section>
          )}

          {/* History teaser */}
          <HistoryTeaserCard
            days={history}
            title="Health history"
            href="/history?tab=health"
            emoji="❤️"
            accent="red"
          />
        </div>
      </div>

      {/* AI Health recommendation */}
      <AiHealthCard
        rec={aiRec}
        loading={aiLoading}
        dismissed={aiDismissed}
        onGenerate={() => { setAiDismissed(false); generateAiRecommendation() }}
        onDismiss={() => setAiDismissed(true)}
        onShow={() => setAiDismissed(false)}
        onAddGoal={addSuggestedGoal}
        onAddHabit={addSuggestedHabit}
        addingKey={adding}
        addedKeys={addedKeys}
      />

      <div className="grid gap-4 md:grid-cols-2 md:items-start md:gap-5">
        {/* ---------- The two permanent metrics: sleep and meals ---------- */}
        <div className="page-stack min-w-0">
          {/* Sleep — one card per period, so a night plus naps all count */}
          {(() => {
            const hrs = sleptMins / 60
            const inRange = hrs >= 7 && hrs <= 9
            return (
              <section className="nafs-card p-4 sm:p-5" aria-label="Sleep">
                <MetricHeader
                  icon={<Moon size={18} />}
                  tileClass={cn('border-indigo-400/20 bg-indigo-500/10', inRange ? 'text-emerald-400' : 'text-indigo-300')}
                  title="Sleep"
                  sub={sleepSessions.length > 1
                    ? `${sleepSessions.length} periods · goal 7–9 hrs`
                    : 'night sleep + naps · goal 7–9 hrs'}
                  value={
                    <span className={cn('text-2xl font-semibold', inRange ? 'text-emerald-400' : 'text-foreground')}>
                      {sleptMins > 0 ? formatDuration(sleptMins) : '—'}
                    </span>
                  }
                />

                <div className="space-y-2.5">
                  {sleepSessions.map((s, i) => {
                    const mins = sleepSessionMinutes(s.start, s.end)
                    return (
                      <div key={s.id} className="surface-inset p-3">
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <p className="section-header">{i === 0 ? 'Sleep' : `Nap ${i}`}</p>
                          <div className="flex items-center gap-1">
                            <span className={cn('text-[13px] font-bold tabular-nums',
                              mins == null ? 'font-medium text-muted-foreground' : 'text-indigo-300'
                            )}>
                              {mins == null ? 'set both times' : formatDuration(mins)}
                            </span>
                            <button type="button" onClick={() => removeSleepSession(s.id)}
                              className="icon-btn -my-1 -mr-2 active:text-red-300"
                              aria-label={`Remove sleep period ${i + 1}`}>
                              <X size={16} aria-hidden />
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div className="min-w-0">
                            <label htmlFor={`sleep-start-${s.id}`} className="field-label flex items-center gap-1.5">
                              <Moon size={12} aria-hidden /> Slept at
                            </label>
                            <input id={`sleep-start-${s.id}`} type="time" value={s.start}
                              onChange={(e) => updateSleepSession(s.id, { start: e.target.value })}
                              className="log-input min-w-0 px-2 text-center font-semibold tabular-nums" />
                          </div>
                          <div className="min-w-0">
                            <label htmlFor={`sleep-end-${s.id}`} className="field-label flex items-center gap-1.5">
                              <Sun size={12} aria-hidden /> Woke at
                            </label>
                            <input id={`sleep-end-${s.id}`} type="time" value={s.end}
                              onChange={(e) => updateSleepSession(s.id, { end: e.target.value })}
                              className="log-input min-w-0 px-2 text-center font-semibold tabular-nums" />
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>

                <button type="button" onClick={addSleepSession}
                  className={cn('btn btn-ghost btn-block border border-dashed border-white/15',
                    sleepSessions.length > 0 && 'mt-2.5')}>
                  <Plus size={16} aria-hidden />
                  {sleepSessions.length === 0 ? 'Add sleep' : 'Add another sleep or nap'}
                </button>

                {sleptMins > 0 && (
                  <p className={cn('mt-3 text-center text-[13px] font-medium',
                    inRange ? 'text-emerald-400' : 'text-orange-400'
                  )}>
                    {formatDuration(sleptMins)} total
                    {sleepSessions.length > 1 && ` across ${sleepSessions.length} periods`}
                    {inRange ? ' — healthy range' : ' · aim for 7–9 hrs'}
                  </p>
                )}
              </section>
            )
          })()}

          {/* Meals — breakfast, lunch and dinner are permanent; extras optional */}
          <MealsCard meals={meals} onChange={setMeals} />
        </div>

        {/* ---------- Optional metrics ---------- */}
        <div className="page-stack min-w-0">
          {/* Water */}
          {!isHidden('water') && (
            <section className="nafs-card p-4 sm:p-5" aria-label="Water">
              <MetricHeader
                icon={<Droplet size={18} />}
                tileClass={cn('border-blue-400/20 bg-blue-500/10', water >= 8 ? 'text-emerald-400' : 'text-blue-400')}
                title="Water"
                sub="8 glasses ≈ 2 litres"
                value={<>
                  <span className={cn('text-2xl font-semibold', water >= 8 ? 'text-emerald-400' : 'text-foreground')}>{water}</span>
                  <span className="text-sm text-muted-foreground"> / 8</span>
                </>}
                onHide={() => hideDefault('water', 'Water')}
                hideLabel="Hide water"
              />
              <div className="flex items-center gap-3">
                <button type="button" onClick={() => setWater(Math.max(0, water - 1))} disabled={water <= 0}
                  aria-label="Remove glass" className="icon-btn icon-btn-solid">
                  <Minus size={18} aria-hidden />
                </button>
                <div className="flex min-w-0 flex-1 gap-1.5" role="img" aria-label={`${water} of 8 glasses`}>
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className={cn('h-2.5 flex-1 rounded-full transition-colors duration-200',
                      i < water
                        ? (water >= 8 ? 'bg-emerald-400' : 'bg-gradient-to-r from-sky-400 to-blue-400')
                        : 'bg-white/[0.08]'
                    )} />
                  ))}
                </div>
                <button type="button" onClick={() => setWater(Math.min(12, water + 1))}
                  aria-label="Add glass"
                  className="icon-btn icon-btn-solid border-blue-400/30 bg-blue-500/15 text-blue-300">
                  <Plus size={18} aria-hidden />
                </button>
              </div>
              {water >= 8 && (
                <p className="mt-3 text-center text-[13px] font-medium text-emerald-400">Goal reached — well hydrated</p>
              )}
            </section>
          )}

          {/* Steps */}
          {!isHidden('steps') && (() => {
            const stepsNum = steps ? Number(steps) : 0
            const stepsTarget = 8000
            const stepsPct = Math.min(100, (stepsNum / stepsTarget) * 100)
            const stepsHit = stepsNum >= stepsTarget
            const addSteps = (n: number) => setSteps(String(Math.max(0, stepsNum + n)))
            return (
              <section className="nafs-card p-4 sm:p-5" aria-label="Steps">
                <MetricHeader
                  icon={<Footprints size={18} />}
                  tileClass="border-emerald-400/20 bg-emerald-500/10 text-emerald-400"
                  title="Steps"
                  sub={`goal ${stepsTarget.toLocaleString()}`}
                  value={
                    <span className={cn('text-2xl font-semibold', stepsHit ? 'text-emerald-400' : 'text-foreground')}>
                      {stepsNum.toLocaleString()}
                    </span>
                  }
                  onHide={() => hideDefault('steps', 'Steps')}
                  hideLabel="Hide steps"
                />

                <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                  <div className={cn('h-full rounded-full transition-[width] duration-300 ease-out',
                    stepsHit ? 'bg-emerald-400' : 'bg-gradient-to-r from-emerald-600 to-emerald-400'
                  )} style={{ width: `${stepsPct}%` }} />
                </div>
                <div className="mt-1.5 flex justify-between text-xs tabular-nums text-muted-foreground">
                  <span>0</span><span>{stepsHit ? 'goal reached' : `${Math.round(stepsPct)}%`}</span><span>{(stepsTarget / 1000)}k</span>
                </div>

                <input type="number" inputMode="numeric" value={steps} onChange={(e) => setSteps(e.target.value)}
                  placeholder="0" min="0" aria-label="Steps today"
                  className="log-input mt-3 text-center text-lg font-semibold tabular-nums" />
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {[500, 1000, 2500].map((n) => (
                    <button key={n} type="button" onClick={() => addSteps(n)}
                      aria-label={`Add ${n} steps`}
                      className="btn btn-secondary tabular-nums">
                      +{n >= 1000 ? `${n / 1000}k` : n}
                    </button>
                  ))}
                </div>
              </section>
            )
          })()}

          {/* Exercise */}
          {!isHidden('exercise') && (() => {
            const exMins = exerciseMins ? Number(exerciseMins) : 0
            const exTarget = 30
            const exPct = Math.min(100, (exMins / exTarget) * 100)
            const exHit = exMins >= exTarget
            return (
              <section className="nafs-card space-y-3 p-4 sm:p-5" aria-label="Exercise">
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => setExercise(!exercise)} aria-pressed={exercise}
                    className={cn('pressable flex min-h-[56px] min-w-0 flex-1 items-center gap-3 rounded-xl border p-3 text-left transition-colors',
                      exercise ? 'border-pink-500/40 bg-pink-500/10' : 'border-white/10 bg-white/5'
                    )}>
                    <Dumbbell size={20} aria-hidden className={cn('flex-shrink-0', exercise ? 'text-pink-400' : 'text-muted-foreground')} />
                    <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-foreground">
                      {exercise ? 'Exercised today' : 'Mark exercise done'}
                    </span>
                    <span className={cn('flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                      exercise ? 'border-pink-400 bg-pink-400 text-[#0b1a2b]' : 'border-white/25'
                    )} aria-hidden>
                      {exercise && <Check size={14} strokeWidth={3} />}
                    </span>
                  </button>
                  <button type="button" onClick={() => hideDefault('exercise', 'Exercise')}
                    className="icon-btn -mr-2 active:text-red-300" aria-label="Hide exercise">
                    <Trash2 size={16} aria-hidden />
                  </button>
                </div>
                {exercise && (
                  <div className="anim-fade">
                    <div className="mb-1.5 flex items-baseline justify-between gap-3">
                      <label htmlFor="exercise-mins" className="field-label mb-0">Minutes</label>
                      <span className={cn('text-[13px] font-bold tabular-nums',
                        exHit ? 'text-emerald-400' : 'text-pink-400'
                      )}>{exMins} / {exTarget} min</span>
                    </div>
                    <input id="exercise-mins" type="number" inputMode="numeric" value={exerciseMins}
                      onChange={(e) => setExerciseMins(e.target.value)}
                      placeholder="30" min="0" className="log-input tabular-nums" />
                    <div className="progress-track mt-2.5">
                      <div className={cn('h-full rounded-full transition-[width] duration-300 ease-out',
                        exHit ? 'bg-emerald-400' : 'bg-pink-400'
                      )} style={{ width: `${exPct}%` }} />
                    </div>
                  </div>
                )}
              </section>
            )
          })()}

          {/* ---------- Custom metrics ---------- */}
          <section className="nafs-card p-4" aria-labelledby="my-metrics">
            <div className="mb-2 flex min-h-[36px] items-center justify-between gap-3">
              <h2 id="my-metrics" className="section-header">My metrics</h2>
              <button type="button" onClick={() => setShowAddMetric(true)}
                className="btn btn-ghost btn-sm -mr-2 text-gold">
                <Plus size={15} aria-hidden /> Add metric
              </button>
            </div>
            {nothingTracked && (
              <EmptyState bare className="py-6"
                icon={<Plus size={22} />}
                title="Track what matters to you"
                description="Water, steps, exercise, weight — or anything custom like vitamins, coffee, mood."
                action={
                  <button type="button" onClick={() => setShowAddMetric(true)} className="btn btn-gold">
                    Add your first metric
                  </button>
                }
              />
            )}
            {!nothingTracked && extrasConfig.length === 0 && hiddenBuiltins.length > 0 && (
              <p className="py-2 text-center text-[13px] text-muted-foreground">
                Add more — {hiddenBuiltins.map((b) => b.name.toLowerCase()).join(', ')} or anything custom.
              </p>
            )}
            {!nothingTracked && extrasConfig.length === 0 && hiddenBuiltins.length === 0 && (
              <p className="py-2 text-center text-[13px] text-muted-foreground">
                Anything custom — vitamins, coffee, mood.
              </p>
            )}

            {extrasConfig.length > 0 && (
              <div className="space-y-2">
                {extrasConfig.map((m) => (
                  <ExtraMetricRow key={m.id} metric={m}
                    value={extrasValues[m.id]}
                    onChange={(v) => updateExtra(m.id, v)}
                    onRemove={() => removeCustomMetric(m.id)} />
                ))}
              </div>
            )}
          </section>

          {/* Weight (daily check-in) */}
          {!isHidden('weight') && (
            <section className="nafs-card p-4 sm:p-5" aria-label="Weight">
              <div className="mb-3 flex items-center gap-3">
                <span className="icon-tile icon-tile-gold" aria-hidden><Scale size={18} /></span>
                <label htmlFor="weight-today" className="section-title min-w-0 flex-1 truncate">
                  Today&apos;s weight (optional)
                </label>
                <button type="button" onClick={() => hideDefault('weight', 'Weight')}
                  className="icon-btn -mr-2 active:text-red-300" aria-label="Hide weight">
                  <Trash2 size={16} aria-hidden />
                </button>
              </div>
              <div className="flex items-center gap-2.5">
                <input id="weight-today" type="number" inputMode="decimal" value={weight}
                  onChange={(e) => setWeight(e.target.value)}
                  placeholder={String(profileWeight ?? '75')} step="0.1" min="0"
                  className="log-input min-w-0 flex-1 text-center text-xl font-bold tabular-nums" />
                <span className="flex-shrink-0 text-muted-foreground">kg</span>
              </div>
              <p className="field-hint">Logging weight updates your BMI banner.</p>
            </section>
          )}

          {/* Notes */}
          <div>
            <label htmlFor="health-notes" className="section-header mb-2 block px-1">Notes</label>
            <textarea id="health-notes" value={notes} onChange={(e) => setNotes(e.target.value)}
              placeholder="How are you feeling today?" rows={3}
              className="log-input resize-none" />
          </div>
        </div>
      </div>

      {/* Stays within reach above the dock while the form scrolls */}
      <div className="sticky bottom-dock z-20 rounded-2xl shadow-[0_10px_28px_rgba(0,0,0,0.5)] md:w-72 md:self-end">
        <button type="button" onClick={save} disabled={saving} aria-busy={saving}
          className="btn btn-gold btn-lg btn-block">
          {saving
            ? <><Loader2 size={18} className="animate-spin" aria-hidden /> Saving…</>
            : <><Check size={18} aria-hidden /> Save health log</>}
        </button>
      </div>

      {/* Add metric */}
      <Sheet open={showAddMetric} onClose={closeAddMetric} title="Add metric"
        footer={<>
          <button type="button" onClick={closeAddMetric} className="btn btn-secondary flex-1">Cancel</button>
          <button type="button" onClick={addCustomMetric} disabled={!newMetricName.trim()}
            className="btn btn-gold flex-1">
            Add
          </button>
        </>}>
        <div className="space-y-5">
          {hiddenBuiltins.length > 0 && (
            <div>
              <p className="field-label">Quick add</p>
              <div className="flex flex-wrap gap-2">
                {hiddenBuiltins.map((b) => (
                  <button key={b.id} type="button" onClick={() => unhideDefault(b.id)}
                    className="chip min-h-[44px] text-foreground">
                    <b.icon size={15} className={b.tint} aria-hidden />
                    {b.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="space-y-4">
            <div>
              <p className="field-label">{hiddenBuiltins.length > 0 ? 'Or create custom' : 'Create custom'}</p>
              <div className="flex gap-2">
                <input value={newMetricEmoji} onChange={(e) => setNewMetricEmoji(e.target.value)}
                  maxLength={2} aria-label="Emoji"
                  className="log-input w-14 flex-shrink-0 px-0 text-center text-lg" />
                <input value={newMetricName} onChange={(e) => setNewMetricName(e.target.value)}
                  placeholder="Metric name (e.g. Vitamins)" aria-label="Metric name"
                  enterKeyHint="done" className="log-input min-w-0 flex-1" />
              </div>
            </div>
            <div>
              <p className="field-label" id="metric-type">Type</p>
              <div className="segmented" role="tablist" aria-labelledby="metric-type">
                {(['boolean', 'counter', 'number'] as CustomMetricType[]).map((t) => (
                  <button key={t} type="button" role="tab" aria-selected={newMetricType === t}
                    onClick={() => setNewMetricType(t)}
                    className="segmented-item min-h-[44px]">
                    {t === 'boolean' ? 'Yes/No' : t === 'counter' ? 'Counter' : 'Number'}
                  </button>
                ))}
              </div>
            </div>
            {newMetricType !== 'boolean' && (
              <div className="grid grid-cols-2 gap-3">
                <div className="min-w-0">
                  <label htmlFor="metric-target" className="field-label">Target (optional)</label>
                  <input id="metric-target" type="number" inputMode="decimal" value={newMetricTarget}
                    onChange={(e) => setNewMetricTarget(e.target.value)}
                    placeholder="3" className="log-input tabular-nums" />
                </div>
                <div className="min-w-0">
                  <label htmlFor="metric-unit" className="field-label">Unit (optional)</label>
                  <input id="metric-unit" value={newMetricUnit} onChange={(e) => setNewMetricUnit(e.target.value)}
                    placeholder="cups, mg…" autoCapitalize="none" className="log-input" />
                </div>
              </div>
            )}
          </div>
        </div>
      </Sheet>
    </div>
  )
}

// BMI tone → classes (kept literal so Tailwind sees them)
type Tone = 'red' | 'gold' | 'emerald' | 'orange'
const TONE_BOX: Record<Tone, string> = {
  emerald: 'border-emerald-500/30 bg-emerald-500/10',
  gold: 'border-gold/30 bg-gold/10',
  orange: 'border-orange-500/30 bg-orange-500/10',
  red: 'border-red-500/30 bg-red-500/10',
}
const TONE_TEXT: Record<Tone, string> = {
  emerald: 'text-emerald-400',
  gold: 'text-gold',
  orange: 'text-orange-400',
  red: 'text-red-400',
}

// ============================================================
// BMI scale: four labelled bands with a marker at the current value
// ============================================================
const BMI_MIN = 15
const BMI_MAX = 35
const BMI_BANDS = [
  { label: 'Under', to: 18.5, bar: 'bg-orange-400/70' },
  { label: 'Healthy', to: 25, bar: 'bg-emerald-400/80' },
  { label: 'Over', to: 30, bar: 'bg-gold/80' },
  { label: 'Obese', to: BMI_MAX, bar: 'bg-red-400/70' },
] as const

function BmiScale({ value }: { value: number }) {
  const pct = Math.min(100, Math.max(0, ((value - BMI_MIN) / (BMI_MAX - BMI_MIN)) * 100))
  let from: number = BMI_MIN
  return (
    <div className="mt-4" aria-hidden>
      <div className="relative">
        <div className="flex h-2 gap-0.5 overflow-hidden rounded-full">
          {BMI_BANDS.map((b) => {
            const width = ((b.to - from) / (BMI_MAX - BMI_MIN)) * 100
            from = b.to
            return <span key={b.label} className={b.bar} style={{ width: `${width}%` }} />
          })}
        </div>
        <span className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-[hsl(var(--card))] bg-foreground shadow"
          style={{ left: `${pct}%` }} />
      </div>
      <div className="mt-1.5 flex text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        <span className="truncate" style={{ width: '17.5%' }}>Under</span>
        <span className="truncate" style={{ width: '32.5%' }}>Healthy</span>
        <span className="truncate" style={{ width: '25%' }}>Over</span>
        <span className="truncate" style={{ width: '25%' }}>Obese</span>
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground">Healthy range 18.5 – 24.9</p>
    </div>
  )
}

// ============================================================
// Shared metric card header: icon tile, title + hint, value, optional hide
// ============================================================
function MetricHeader({ icon, tileClass, title, sub, value, onHide, hideLabel }: {
  icon: ReactNode
  tileClass: string
  title: string
  sub: string
  value: ReactNode
  onHide?: () => void
  hideLabel?: string
}) {
  return (
    <div className="mb-4 flex items-center gap-3">
      <span className={cn('icon-tile', tileClass)} aria-hidden>{icon}</span>
      <div className="min-w-0 flex-1">
        <h2 className="section-title">{title}</h2>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">{sub}</p>
      </div>
      <p className="flex-shrink-0 whitespace-nowrap tabular-nums">{value}</p>
      {onHide && (
        <button type="button" onClick={onHide} aria-label={hideLabel}
          className="icon-btn -ml-1 -mr-2 active:text-red-300">
          <Trash2 size={16} aria-hidden />
        </button>
      )}
    </div>
  )
}

// ============================================================
// AI health recommendation card
// ============================================================
function AiHealthCard({
  rec, loading, dismissed, onGenerate, onDismiss, onShow, onAddGoal, onAddHabit, addingKey, addedKeys,
}: {
  rec: any | null
  loading: boolean
  dismissed: boolean
  onGenerate: () => void
  onDismiss: () => void
  onShow: () => void
  onAddGoal: (g: any, key: string) => void
  onAddHabit: (h: any, key: string) => void
  addingKey: string | null
  addedKeys: Set<string>
}) {
  if (rec && dismissed) {
    return (
      <button type="button" onClick={onShow}
        className="btn btn-secondary btn-block text-gold">
        <Sparkles size={16} aria-hidden />
        Show AI health plan
      </button>
    )
  }

  if (!rec && !loading) {
    return (
      <button type="button" onClick={onGenerate}
        className="nafs-card-gold nafs-card-interactive flex min-h-[52px] w-full items-center justify-center gap-2 px-4 py-3 text-[15px] font-semibold text-gold">
        <Sparkles size={17} aria-hidden />
        Get AI health recommendations
      </button>
    )
  }

  if (loading && !rec) {
    return (
      <div className="nafs-card-gold space-y-3 p-5" role="status" aria-live="polite">
        <p className="flex items-center gap-2.5 text-[15px] font-medium text-gold">
          <Sparkles size={17} className="animate-pulse" aria-hidden />
          Analyzing your health profile…
        </p>
        <div className="skeleton h-3 w-full" />
        <div className="skeleton h-3 w-4/5 opacity-70" />
        <div className="skeleton h-3 w-2/3 opacity-70" />
      </div>
    )
  }

  const dt = new Date(rec.generated_at)
  const dateStr = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

  return (
    <section className="nafs-card-gold space-y-4 p-4 sm:p-5" aria-label="AI health plan">
      {/* Header */}
      <div className="flex items-start gap-3">
        <span className="icon-tile icon-tile-gold" aria-hidden><Sparkles size={18} /></span>
        <div className="min-w-0 flex-1">
          <p className="section-header truncate">AI health plan · {dateStr}</p>
          <h2 className="mt-1 text-[15px] font-bold leading-snug text-foreground">Your personalized starting point</h2>
        </div>
        <div className="-mr-1.5 -mt-0.5 flex flex-shrink-0 items-center">
          <button type="button" onClick={onGenerate} disabled={loading} aria-busy={loading}
            className="icon-btn" aria-label="Re-generate">
            <RefreshCw size={18} className={loading ? 'animate-spin' : ''} aria-hidden />
          </button>
          <button type="button" onClick={onDismiss} className="icon-btn" aria-label="Close">
            <X size={18} aria-hidden />
          </button>
        </div>
      </div>

      {/* Summary */}
      <p className="text-sm leading-relaxed text-foreground">{rec.summary}</p>

      <div className="grid gap-4 md:grid-cols-2 md:gap-5 lg:grid-cols-3">
        {/* Priorities */}
        {rec.priorities?.length > 0 && (
          <div className="min-w-0">
            <p className="section-header mb-2 text-gold">Focus areas</p>
            <ul className="space-y-1.5">
              {rec.priorities.map((p: string, i: number) => (
                <li key={i} className="flex gap-2 text-[13px] text-foreground">
                  <span className="mt-[7px] h-1 w-1 flex-shrink-0 rounded-full bg-gold" aria-hidden />
                  <span className="leading-snug">{p}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Suggested goals */}
        {rec.suggested_goals?.length > 0 && (
          <div className="min-w-0">
            <p className="section-header mb-2 text-gold">Suggested goals</p>
            <div className="space-y-2">
              {rec.suggested_goals.map((g: any, i: number) => {
                const key = `g-${i}-${g.title}`
                return (
                  <SuggestionRow key={key}
                    emoji="🎯"
                    title={g.title}
                    sub={<span className="capitalize">{g.type} · {g.category}</span>}
                    added={addedKeys.has(key)}
                    busy={addingKey === key}
                    onAdd={() => onAddGoal(g, key)} />
                )
              })}
            </div>
          </div>
        )}

        {/* Suggested habits */}
        {rec.suggested_habits?.length > 0 && (
          <div className="min-w-0">
            <p className="section-header mb-2 text-gold">Suggested habits</p>
            <div className="space-y-2">
              {rec.suggested_habits.map((h: any, i: number) => {
                const key = `h-${i}-${h.name}`
                return (
                  <SuggestionRow key={key}
                    emoji={h.emoji || '⭐'}
                    title={h.name}
                    sub={h.type === 'simple' ? 'Yes/No · daily'
                      : h.type === 'counter' ? `${h.target_value ?? '?'} ${h.unit ?? ''} · daily`
                      : `${h.time_target_mins ?? '?'} min · daily`}
                    added={addedKeys.has(key)}
                    busy={addingKey === key}
                    onAdd={() => onAddHabit(h, key)} />
                )
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

function SuggestionRow({ emoji, title, sub, added, busy, onAdd }: {
  emoji: string
  title: string
  sub: ReactNode
  added: boolean
  busy: boolean
  onAdd: () => void
}) {
  return (
    <div className="surface-inset flex items-center gap-2.5 p-2.5 pl-3">
      <span className="flex-shrink-0 text-lg" aria-hidden>{emoji}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-foreground">{title}</p>
        <p className="truncate text-xs text-muted-foreground">{sub}</p>
      </div>
      <button type="button" onClick={onAdd} disabled={added || busy} aria-busy={busy}
        aria-label={added ? `${title} added` : `Add ${title}`}
        className={cn('btn flex-shrink-0 px-3 text-[13px]',
          added ? 'border border-emerald-500/30 bg-emerald-500/15 text-emerald-300 disabled:opacity-100' : 'btn-teal'
        )}>
        {added ? <><Check size={14} aria-hidden /> Added</> : busy ? '…' : <><Plus size={14} aria-hidden /> Add</>}
      </button>
    </div>
  )
}

// ============================================================
// Custom metric row
// ============================================================
function ExtraMetricRow({ metric, value, onChange, onRemove }: {
  metric: CustomMetric
  value: number | boolean | null | undefined
  onChange: (v: number | boolean | null) => void
  onRemove: () => void
}) {
  const done = isMetricDone(metric, value)

  if (metric.type === 'boolean') {
    const v = value === true
    return (
      <div className={cn('flex items-center rounded-2xl border pr-1.5 transition-colors',
        v ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-white/10 bg-white/[0.04]'
      )}>
        <button type="button" onClick={() => onChange(!v)} aria-pressed={v}
          className="pressable-dim flex min-h-[60px] min-w-0 flex-1 items-center gap-3 rounded-2xl p-3 text-left">
          <span className="w-7 flex-shrink-0 text-center text-xl" aria-hidden>{metric.emoji}</span>
          <span className="min-w-0 flex-1">
            <span className={cn('block truncate text-[15px] font-semibold', v ? 'text-emerald-300' : 'text-foreground')}>
              {metric.name}
            </span>
            <span className="block text-xs text-muted-foreground">
              {v ? 'Done' : 'Tap when done'}
            </span>
          </span>
          <span className={cn('flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border-2 transition-colors',
            v ? 'border-emerald-400 bg-emerald-400 text-[#0b1a2b]' : 'border-white/25'
          )} aria-hidden>
            {v && <Check size={14} strokeWidth={3} />}
          </span>
        </button>
        <button type="button" onClick={onRemove} aria-label={`Remove ${metric.name}`}
          className="icon-btn active:text-red-300">
          <Trash2 size={16} aria-hidden />
        </button>
      </div>
    )
  }

  // counter / number
  const n = typeof value === 'number' ? value : 0
  const showStepper = metric.type === 'counter'
  const hasBar = !!metric.target && metric.target > 0
  const bar = hasBar && (
    <div className="progress-track mt-2">
      <div className={cn('h-full rounded-full transition-[width] duration-300 ease-out', done ? 'bg-emerald-400' : 'bg-gold')}
        style={{ width: `${Math.min(100, (n / (metric.target as number)) * 100)}%` }} />
    </div>
  )
  return (
    <div className={cn('rounded-2xl border p-3 transition-colors',
      done ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-white/10 bg-white/[0.04]'
    )}>
      <div className="flex items-center gap-3">
        <span className="w-7 flex-shrink-0 text-center text-xl" aria-hidden>{metric.emoji}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold text-foreground">{metric.name}</p>
          <p className="truncate text-xs tabular-nums text-muted-foreground">
            {n}{metric.target ? ` / ${metric.target}` : ''} {metric.unit ?? ''}{done && ' · done'}
          </p>
        </div>
        {!showStepper && (
          <input type="number" inputMode="decimal" value={n || ''}
            onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
            aria-label={metric.name}
            className="log-input w-24 flex-shrink-0 px-2 text-center font-bold tabular-nums" />
        )}
        <button type="button" onClick={onRemove} aria-label={`Remove ${metric.name}`}
          className="icon-btn -mr-1.5 active:text-red-300">
          <Trash2 size={16} aria-hidden />
        </button>
      </div>
      {showStepper ? (
        <div className="mt-2 flex items-center gap-3">
          <button type="button" onClick={() => onChange(Math.max(0, n - 1))} disabled={n <= 0}
            aria-label={`Decrease ${metric.name}`} className="icon-btn icon-btn-solid">
            <Minus size={18} aria-hidden />
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-center text-lg font-bold leading-none tabular-nums text-gold" aria-live="polite">{n}</p>
            {bar}
          </div>
          <button type="button" onClick={() => onChange(n + 1)}
            aria-label={`Increase ${metric.name}`}
            className="icon-btn icon-btn-solid border-gold/30 bg-gold/10 text-gold">
            <Plus size={18} aria-hidden />
          </button>
        </div>
      ) : bar}
    </div>
  )
}
