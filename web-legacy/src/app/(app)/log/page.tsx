'use client'

export const dynamic = 'force-dynamic'

import { useState, useRef, useMemo, useEffect, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { computeWeightedHours, computeRequiredPerDay, computeTodaysPull, computeIdentityScore } from '@/lib/mapping-engine'
import { cn, todayString, getMoodEmoji } from '@/lib/utils'
import { sleepSessionMinutes, formatDuration } from '@/lib/health'
import {
  Camera, Check, Minus, Plus, X, Loader2, Moon, Target, BookOpen, Dumbbell, Smile, PenLine,
  ArrowLeft, ArrowRight, Smartphone, BedDouble,
} from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import { toast } from '@/components/ui/Toast'
import { haptic } from '@/components/ui/haptic'

// 44px-tall touch area for native sliders, tinted to the brand
const RANGE = 'h-11 min-w-0 flex-1 accent-[#C9A227]'

const PRAYER_NAMES = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha']

const STEPS = [
  { key: 'deen', label: 'Deen', title: 'Prayers and Quran', hint: 'Tick what you prayed, then mark the ones that were on time.' },
  { key: 'work', label: 'Work', title: 'Hours that moved you forward', hint: 'Higher-weight work counts for more toward your dream.' },
  { key: 'body', label: 'Body', title: 'Sleep, screen and energy', hint: 'The basics that decide how tomorrow goes.' },
  { key: 'reflect', label: 'Reflect', title: 'Close the day', hint: 'A few honest lines, then save.' },
] as const

interface PrayerEntry {
  completed: boolean
  onTime: boolean
}

function emptyPrayers(): Record<string, PrayerEntry> {
  return Object.fromEntries(PRAYER_NAMES.map((n) => [n, { completed: false, onTime: false }]))
}

export default function LogPage() {
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])
  const fileRef = useRef<HTMLInputElement>(null)

  const [step, setStep] = useState(0)
  const [visited, setVisited] = useState<boolean[]>([true, false, false, false])
  const [dateLabel, setDateLabel] = useState('')
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  // Set when today already has a saved log, so saving again is a known replace.
  const [existing, setExisting] = useState<{ weighted: number } | null>(null)

  // Prayer state
  const [prayers, setPrayers] = useState<Record<string, PrayerEntry>>(emptyPrayers)

  // Numeric fields
  const [dreamHours, setDreamHours] = useState(0)
  const [studyHours, setStudyHours] = useState(0)
  const [screenMins, setScreenMins] = useState(120)
  const [sleepStart, setSleepStart] = useState('23:00')
  const [sleepEnd, setSleepEnd] = useState('06:30')
  const [mood, setMood] = useState(5)
  const [quranPages, setQuranPages] = useState(0)
  const [exercised, setExercised] = useState(false)

  // Activity breakdown for weighted hours
  const [activities, setActivities] = useState([
    { name: 'Shipping code / production', weight: 3.0, hours: 0 },
    { name: 'Portfolio / open source', weight: 2.5, hours: 0 },
    { name: 'Deep learning', weight: 1.5, hours: 0 },
    { name: 'Tutorials / videos', weight: 0.5, hours: 0 },
  ])

  // Free text
  const [reflection, setReflection] = useState('')
  const [photoUrls, setPhotoUrls] = useState<string[]>([])
  const [voiceNoteUrl, setVoiceNoteUrl] = useState<string | null>(null)

  // Warm the route the save button lands on; pick up a log already saved
  // today so saving again does not silently reset it.
  useEffect(() => {
    router.prefetch('/dashboard')
    setDateLabel(new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }))

    let cancelled = false
    async function loadExisting() {
      try {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user || cancelled) return
        const [{ data }, { data: quran }] = await Promise.all([
          supabase.from('daily_logs').select('*')
            .eq('user_id', user.id).eq('date', todayString()).maybeSingle(),
          supabase.from('quran_log').select('pages_read')
            .eq('user_id', user.id).eq('date', todayString()).maybeSingle(),
        ])
        if (cancelled) return
        // Pages already logged today, so a second save does not score them as 0.
        const pages = Number(quran?.pages_read)
        if (Number.isFinite(pages) && pages > 0) setQuranPages((current) => current || pages)
        if (!data) return

        const saved = (data.prayers ?? {}) as Record<string, Partial<PrayerEntry> | undefined>
        setPrayers(Object.fromEntries(PRAYER_NAMES.map((n) => [n, {
          completed: saved[n]?.completed === true,
          onTime: saved[n]?.completed === true && saved[n]?.onTime === true,
        }])))
        if (typeof data.dream_work_hours === 'number') setDreamHours(data.dream_work_hours)
        if (typeof data.study_hours === 'number') setStudyHours(data.study_hours)
        if (typeof data.screen_time_mins === 'number') setScreenMins(data.screen_time_mins)
        if (typeof data.sleep_start === 'string' && data.sleep_start) setSleepStart(data.sleep_start.slice(0, 5))
        if (typeof data.sleep_end === 'string' && data.sleep_end) setSleepEnd(data.sleep_end.slice(0, 5))
        if (typeof data.mood === 'number') setMood(Math.min(10, Math.max(1, Math.round(data.mood))))
        if (typeof data.reflection_text === 'string') setReflection(data.reflection_text)
        if (Array.isArray(data.photo_urls)) setPhotoUrls(data.photo_urls.filter((u: unknown): u is string => typeof u === 'string'))
        if (typeof data.voice_note_url === 'string') setVoiceNoteUrl(data.voice_note_url)
        setExisting({ weighted: Number(data.weighted_hours_today) || 0 })
      } catch {
        /* Starting from a blank form is still a working log. */
      }
    }
    loadExisting()
    return () => { cancelled = true }
  }, [router, supabase])

  function goTo(next: number) {
    const target = Math.min(STEPS.length - 1, Math.max(0, next))
    if (target === step) return
    haptic('light')
    setStep(target)
    setVisited((prev) => prev.map((v, i) => v || i === target))
    window.scrollTo({ top: 0, behavior: 'auto' })
  }

  function togglePrayed(name: string) {
    haptic('light')
    setPrayers((prev) => {
      const was = prev[name].completed
      // Un-ticking a prayer also clears "on time".
      return { ...prev, [name]: { completed: !was, onTime: was ? false : prev[name].onTime } }
    })
  }

  function toggleOnTime(name: string) {
    setPrayers((prev) => (prev[name].completed
      ? { ...prev, [name]: { ...prev[name], onTime: !prev[name].onTime } }
      : prev))
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (!files.length) return
    setUploading(true)

    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { toast.error('You are signed out', { description: 'Sign in again to attach photos.' }); return }

      const uploaded: string[] = []
      let failed = 0
      for (const file of files) {
        const ext = file.name.split('.').pop()
        const path = `${user.id}/${todayString()}-${Date.now()}.${ext}`
        const { error } = await supabase.storage.from('log-photos').upload(path, file)
        if (!error) {
          const { data } = supabase.storage.from('log-photos').getPublicUrl(path)
          uploaded.push(data.publicUrl)
        } else {
          failed++
        }
      }
      if (uploaded.length) setPhotoUrls((prev) => [...prev, ...uploaded])
      if (failed) {
        toast.error(failed === 1 ? 'A photo could not be uploaded' : `${failed} photos could not be uploaded`,
          { description: 'Check your connection and try again.' })
      }
    } catch {
      toast.error('Upload failed', { description: 'Check your connection and try again.' })
    } finally {
      setUploading(false)
    }
  }

  async function handleSave() {
    if (saving) return
    setSaving(true)

    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        toast.error('You are signed out', { description: 'Sign in again to save your day.' })
        return
      }

      // Load dream for computation
      const { data: profile } = await supabase
        .from('users')
        .select('dreams(*)')
        .eq('id', user.id)
        .single()

      const dream = profile?.dreams as any

      // Weighted hours. Per-activity hours are not stored, so when today is
      // already logged and the sliders were left alone, keep what was saved
      // instead of overwriting it with 0.
      const weightedHoursToday = weightedTotal

      // Compute required per day
      const totalRequired = dream ? dream.total_hours_required * 1.8 : 5400
      const requiredPerDay = dream
        ? computeRequiredPerDay(totalRequired, dream.dream_date)
        : 9.0

      const { daysPulled } = computeTodaysPull(weightedHoursToday, requiredPerDay)

      // Compute identity score
      const prayersOnTime = PRAYER_NAMES.filter((n) => prayers[n].onTime).length
      const totalPrayers = PRAYER_NAMES.filter((n) => prayers[n].completed).length
      const sleepOnTime = sleepStart <= '23:30'
      const screenWithinLimit = screenMins <= 120

      const identityScore = computeIdentityScore({
        prayersOnTime,
        totalPrayers: Math.max(totalPrayers, 1),
        quranPagesRead: quranPages,
        dhikrCompleted: false,
        weightedHoursToday,
        requiredPerDay,
        sleepOnTime,
        screenTimeWithinLimit: screenWithinLimit,
        streakIntact: true,
        exercised,
      })

      // Upsert today's log
      const today = todayString()
      const { error } = await supabase.from('daily_logs').upsert({
        user_id: user.id,
        date: today,
        prayers: prayers as any,
        dream_work_hours: dreamHours,
        study_hours: studyHours,
        screen_time_mins: screenMins,
        sleep_start: sleepStart,
        sleep_end: sleepEnd,
        mood,
        reflection_text: reflection || null,
        voice_note_url: voiceNoteUrl,
        photo_urls: photoUrls,
        weighted_hours_today: weightedHoursToday,
        identity_score: identityScore,
        todays_pull_days: daysPulled,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,date' })

      if (error) {
        haptic('error')
        toast.error('Could not save your day', { description: 'Nothing was lost. Check your connection and try again.' })
        return
      }

      // Log Quran if pages > 0
      if (quranPages > 0) {
        await supabase.from('quran_log').upsert({
          user_id: user.id,
          date: today,
          pages_read: quranPages,
        }, { onConflict: 'user_id,date' })
      }

      // Trigger AI pull narrator
      try {
        await fetch('/api/ai/pull-narrator', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            weighted_hours_today: weightedHoursToday,
            required_per_day: requiredPerDay,
            delta_days: daysPulled,
            biggest_drag: screenMins > 120 ? 'screen_time' : 'n/a',
            biggest_win: prayersOnTime >= 4 ? 'prayers_on_time' : 'n/a',
            tomorrow_required: requiredPerDay,
          }),
        })
      } catch {
        /* The log is saved; the verdict can be generated later. */
      }

      haptic('success')
      toast.success('Day logged', {
        description: Number.isFinite(identityScore) ? `Identity score ${Math.round(identityScore)}.` : undefined,
      })
      router.push('/dashboard')
    } catch {
      haptic('error')
      toast.error('Could not save your day', { description: 'Check your connection and try again.' })
    } finally {
      setSaving(false)
    }
  }

  const enteredWeighted = useMemo(
    () => computeWeightedHours(activities.map((a) => ({ weight: a.weight, hours: a.hours }))),
    [activities],
  )
  const rawWorkHours = activities.reduce((sum, a) => sum + a.hours, 0)
  const savedWeighted = existing?.weighted ?? 0
  const keepSavedWork = savedWeighted > 0 && rawWorkHours === 0
  const weightedTotal = keepSavedWork ? savedWeighted : enteredWeighted
  const prayersDone = PRAYER_NAMES.filter((n) => prayers[n].completed).length
  const prayersOnTimeCount = PRAYER_NAMES.filter((n) => prayers[n].onTime).length
  const sleptMins = sleepSessionMinutes(sleepStart, sleepEnd)
  const screenTone = screenMins > 240 ? 'text-red-300' : screenMins > 120 ? 'text-orange-300' : 'text-emerald-300'
  const current = STEPS[step]
  const isLast = step === STEPS.length - 1

  return (
    <div className="page-shell-narrow page-stack">
      <PageHeader title="Daily log" subtitle={dateLabel || ' '} />

      {/* Progress: four steps, tap any to jump */}
      <nav aria-label="Log steps">
        <ol className="grid grid-cols-4 gap-1.5">
          {STEPS.map((s, i) => {
            const state = i === step ? 'current' : visited[i] ? 'done' : 'todo'
            return (
              <li key={s.key}>
                <button type="button" onClick={() => goTo(i)}
                  aria-current={i === step ? 'step' : undefined}
                  aria-label={`Step ${i + 1} of ${STEPS.length}: ${s.label}`}
                  className="pressable-dim flex min-h-[44px] w-full flex-col justify-center gap-1.5">
                  <span className={cn('h-1 w-full rounded-full transition-colors duration-200',
                    state === 'todo' ? 'bg-white/10' : state === 'current' ? 'bg-gold' : 'bg-gold/45')} />
                  <span className={cn('truncate text-center text-[11px] font-semibold uppercase tracking-[0.08em]',
                    state === 'current' ? 'text-gold' : 'text-muted-foreground')}>
                    {s.label}
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      </nav>

      {existing && (
        <div className="notice notice-gold" role="status">
          <span className="min-w-0">
            You already logged today — what you saved is loaded here, and saving again replaces it.
            {keepSavedWork && step === 1 && (
              <> Today&apos;s {savedWeighted.toFixed(1)} weighted hours are kept unless you move a slider; the sliders start at 0 because hours are not stored per activity.</>
            )}
          </span>
        </div>
      )}

      <div key={current.key} className="anim-fade page-stack">
        <div className="px-1">
          <p className="section-header">Step {step + 1} of {STEPS.length}</p>
          <h2 className="mt-1 text-xl font-bold leading-tight text-foreground">{current.title}</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{current.hint}</p>
        </div>

        {/* ---------- Step 1: Deen ---------- */}
        {step === 0 && (
          <>
            <section className="nafs-card p-4 sm:p-5" aria-labelledby="log-prayers">
              <CardTitle id="log-prayers" icon={<Moon size={14} />} title="Prayers"
                trailing={<span className={cn('badge tabular-nums', prayersDone === 5 && 'badge-green')}>{prayersDone}/{PRAYER_NAMES.length}</span>} />
              <div className="divide-y divide-white/[0.06]">
                {PRAYER_NAMES.map((name) => {
                  const p = prayers[name]
                  return (
                    <div key={name} className="flex min-h-[56px] items-center gap-2">
                      <button
                        type="button"
                        onClick={() => togglePrayed(name)}
                        role="checkbox"
                        aria-checked={p.completed}
                        aria-label={`${name} prayed`}
                        className="pressable-dim -ml-1 flex min-h-[56px] min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <span aria-hidden className={cn(
                          'ml-1 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full border-2 transition-colors duration-150',
                          p.completed ? 'border-emerald-400 bg-emerald-400' : 'border-white/25',
                        )}>
                          {p.completed && <Check size={15} strokeWidth={3} className="anim-pop text-[#0b1a2b]" />}
                        </span>
                        <span className={cn('min-w-0 truncate text-[15px] font-medium', p.completed ? 'text-foreground' : 'text-foreground/85')}>
                          {name}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleOnTime(name)}
                        disabled={!p.completed}
                        aria-pressed={p.onTime}
                        aria-label={`${name} on time`}
                        className="chip min-h-[44px] disabled:opacity-35"
                      >
                        On time
                      </button>
                    </div>
                  )
                })}
              </div>
            </section>

            <section className="nafs-card p-4 sm:p-5" aria-labelledby="log-quran">
              <CardTitle id="log-quran" icon={<BookOpen size={14} />} title="Quran pages today" />
              <div className="flex items-center gap-3" role="group" aria-labelledby="log-quran">
                <button type="button" onClick={() => setQuranPages(Math.max(0, quranPages - 1))}
                  disabled={quranPages === 0} aria-label="One page fewer"
                  className="icon-btn icon-btn-solid h-12 w-12"><Minus size={18} aria-hidden /></button>
                <span className="stat-value flex-1 text-center text-3xl text-gold" aria-live="polite">{quranPages}</span>
                <button type="button" onClick={() => setQuranPages(quranPages + 1)} aria-label="One page more"
                  className="icon-btn icon-btn-solid h-12 w-12 border-gold/30 bg-gold/10 text-gold"><Plus size={18} aria-hidden /></button>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {[2, 5, 10].map((n) => (
                  <button key={n} type="button" onClick={() => setQuranPages(quranPages + n)}
                    aria-label={`Add ${n} pages`} className="btn btn-secondary tabular-nums">
                    +{n}
                  </button>
                ))}
              </div>
            </section>
          </>
        )}

        {/* ---------- Step 2: Work ---------- */}
        {step === 1 && (
          <>
            <section className="nafs-card p-4 sm:p-5" aria-labelledby="log-dream">
              <CardTitle id="log-dream" icon={<Target size={14} />} title="Dream work" />
              <div className="space-y-3">
                {activities.map((act, i) => (
                  <div key={act.name}>
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor={`log-act-${i}`} className="min-w-0 truncate text-sm text-foreground">{act.name}</label>
                      <span className={cn('badge flex-shrink-0 tabular-nums',
                        act.weight >= 2.5 ? 'badge-green' : act.weight >= 1.5 ? 'badge-gold' : 'bg-orange-500/15 text-orange-300')}>
                        {act.weight}×
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <input
                        id={`log-act-${i}`}
                        type="range"
                        min={0}
                        max={12}
                        step={0.5}
                        value={act.hours}
                        onChange={(e) => {
                          const hours = Number(e.target.value)
                          setActivities((prev) => prev.map((a, j) => (j === i ? { ...a, hours } : a)))
                        }}
                        className={RANGE}
                      />
                      <span className="w-12 flex-shrink-0 text-right text-sm font-bold tabular-nums text-foreground">
                        {act.hours}h
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Weighted total preview */}
              <div className="surface-inset mt-3 flex items-center justify-between gap-3 px-4 py-3" aria-live="polite">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-foreground">Weighted total</p>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {keepSavedWork ? 'saved earlier today' : `from ${rawWorkHours}h of work`}
                  </p>
                </div>
                <p className="stat-value text-2xl text-gold">{weightedTotal.toFixed(1)}</p>
              </div>
            </section>

            <section className="nafs-card p-4 sm:p-5" aria-labelledby="log-study">
              <CardTitle id="log-study" icon={<BookOpen size={14} />} title="Study"
                trailing={<span className="text-sm font-bold tabular-nums text-foreground">{studyHours}h</span>} />
              <label htmlFor="log-study-hours" className="block text-sm text-muted-foreground">Hours outside dream work</label>
              <input id="log-study-hours" type="range" min={0} max={12} step={0.5} value={studyHours}
                onChange={(e) => setStudyHours(Number(e.target.value))} className={cn(RANGE, 'w-full')} />
            </section>
          </>
        )}

        {/* ---------- Step 3: Body ---------- */}
        {step === 2 && (
          <>
            <section className="nafs-card p-4 sm:p-5" aria-labelledby="log-sleep">
              <CardTitle id="log-sleep" icon={<BedDouble size={14} />} title="Sleep"
                trailing={sleptMins != null && sleptMins > 0
                  ? <span className="text-sm font-bold tabular-nums text-foreground">{formatDuration(sleptMins)}</span>
                  : undefined} />
              <div className="grid grid-cols-2 gap-3">
                <div className="min-w-0">
                  <label htmlFor="log-sleep-start" className="field-label">Slept at</label>
                  <input id="log-sleep-start" type="time" value={sleepStart} onChange={(e) => setSleepStart(e.target.value)}
                    className="log-input min-w-0 px-3 tabular-nums" />
                </div>
                <div className="min-w-0">
                  <label htmlFor="log-sleep-end" className="field-label">Woke at</label>
                  <input id="log-sleep-end" type="time" value={sleepEnd} onChange={(e) => setSleepEnd(e.target.value)}
                    className="log-input min-w-0 px-3 tabular-nums" />
                </div>
              </div>
              <p className="field-hint">In bed by 11:30 PM counts toward your identity score.</p>
            </section>

            <section className="nafs-card p-4 sm:p-5" aria-labelledby="log-screen-title">
              <CardTitle id="log-screen-title" icon={<Smartphone size={14} />} title="Screen time"
                trailing={<span className={cn('text-sm font-bold tabular-nums', screenTone)}>{formatDuration(screenMins)}</span>} />
              <label htmlFor="log-screen" className="sr-only">Screen time in minutes</label>
              <input id="log-screen" type="range" min={0} max={600} step={15} value={screenMins}
                onChange={(e) => setScreenMins(Number(e.target.value))} className={cn(RANGE, 'w-full')} />
              <p className="field-hint">
                {screenMins <= 120 ? 'Within your 2 hour limit.' : `${formatDuration(screenMins - 120)} over your 2 hour limit.`}
              </p>
            </section>

            <button
              type="button"
              onClick={() => { haptic('light'); setExercised(!exercised) }}
              aria-pressed={exercised}
              className={cn('pressable flex min-h-[60px] w-full items-center gap-3 rounded-2xl border px-4 text-left transition-colors',
                exercised ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-white/10 bg-white/[0.05] active:bg-white/10')}
            >
              <Dumbbell size={20} aria-hidden className={cn('flex-shrink-0', exercised ? 'text-emerald-300' : 'text-muted-foreground')} />
              <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-foreground">
                {exercised ? 'Exercised today' : 'Mark exercise done'}
              </span>
              <span aria-hidden className={cn('flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                exercised ? 'border-emerald-400 bg-emerald-400 text-[#0b1a2b]' : 'border-white/25')}>
                {exercised && <Check size={14} strokeWidth={3} className="anim-pop" />}
              </span>
            </button>

            <section className="nafs-card p-4 sm:p-5" aria-labelledby="log-mood">
              <CardTitle id="log-mood" icon={<Smile size={14} />} title="Mood"
                trailing={<span className="text-sm font-bold tabular-nums text-foreground">{mood}/10</span>} />
              <div className="flex items-center gap-3">
                <span className="w-9 flex-shrink-0 text-center text-3xl leading-none" aria-hidden>{getMoodEmoji(mood)}</span>
                <input type="range" min={1} max={10} value={mood} aria-labelledby="log-mood"
                  onChange={(e) => setMood(Number(e.target.value))} className={RANGE} />
              </div>
            </section>
          </>
        )}

        {/* ---------- Step 4: Reflect ---------- */}
        {step === 3 && (
          <>
            <section className="nafs-card p-4 sm:p-5" aria-labelledby="log-reflection">
              <CardTitle id="log-reflection" icon={<PenLine size={14} />} title="Reflection" />
              <textarea
                value={reflection}
                onChange={(e) => setReflection(e.target.value)}
                placeholder="What happened today? What would you tell your future self?"
                aria-labelledby="log-reflection"
                rows={4}
                className="log-input"
              />
            </section>

            <section className="nafs-card p-4 sm:p-5" aria-labelledby="log-photos">
              <CardTitle id="log-photos" icon={<Camera size={14} />} title="Photo proof" />
              <p className="mb-3 text-[13px] leading-relaxed text-muted-foreground">
                Code on screen, a book page, the prayer rug. Taking the photo keeps you honest.
              </p>
              <div className="flex flex-wrap gap-3">
                {photoUrls.map((url, i) => (
                  <div key={url} className="relative h-20 w-20">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt={`Proof ${i + 1}`} width={80} height={80} loading="lazy" decoding="async"
                      className="h-20 w-20 rounded-xl border border-white/10 object-cover" />
                    {/* 44px hit area around a small visible badge */}
                    <button
                      type="button"
                      onClick={() => setPhotoUrls((prev) => prev.filter((_, j) => j !== i))}
                      aria-label={`Remove photo ${i + 1}`}
                      className="pressable absolute -right-4 -top-4 flex h-11 w-11 items-center justify-center"
                    >
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-red-500 text-white shadow ring-2 ring-background">
                        <X size={13} strokeWidth={3} aria-hidden />
                      </span>
                    </button>
                  </div>
                ))}
                {uploading && <div className="skeleton h-20 w-20 rounded-xl" aria-hidden />}
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                  aria-busy={uploading}
                  className={cn('pressable flex items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 bg-white/5 text-sm text-muted-foreground active:bg-white/10 disabled:opacity-60',
                    photoUrls.length > 0 || uploading ? 'h-20 w-20 flex-col text-xs' : 'min-h-[48px] w-full px-4')}
                >
                  <Camera size={18} aria-hidden />
                  {uploading ? 'Uploading…' : photoUrls.length > 0 ? 'Add' : 'Add photo proof'}
                </button>
              </div>
              <input ref={fileRef} type="file" accept="image/*" multiple onChange={handlePhotoUpload}
                className="hidden" tabIndex={-1} aria-hidden />
            </section>

            {/* What is about to be saved */}
            <section aria-labelledby="log-summary">
              <div className="section-row"><h3 id="log-summary" className="section-header">Your day</h3></div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <SummaryTile label="Prayers" value={`${prayersDone}/5`} sub={`${prayersOnTimeCount} on time`} onEdit={() => goTo(0)} />
                <SummaryTile label="Weighted" value={`${weightedTotal.toFixed(1)}h`} sub={`${studyHours}h study`} onEdit={() => goTo(1)} />
                <SummaryTile label="Sleep" value={sleptMins ? formatDuration(sleptMins) : '—'} sub={`Mood ${mood}/10`} onEdit={() => goTo(2)} />
                <SummaryTile label="Screen" value={formatDuration(screenMins)} sub={exercised ? 'Exercised' : 'No exercise'} onEdit={() => goTo(2)} />
              </div>
            </section>
          </>
        )}
      </div>

      {/* Pinned actions: stay within reach above the dock */}
      <div className="sticky bottom-dock z-20 flex gap-2 rounded-2xl bg-background/95 p-1.5 shadow-[0_10px_28px_rgba(0,0,0,0.5)] ring-1 ring-white/[0.08]">
        {step > 0 && (
          <button type="button" onClick={() => goTo(step - 1)} disabled={saving}
            aria-label="Previous step" className="btn btn-secondary btn-lg w-[52px] flex-shrink-0 px-0">
            <ArrowLeft size={18} aria-hidden />
          </button>
        )}
        {isLast ? (
          <button type="button" onClick={handleSave} disabled={saving || uploading} aria-busy={saving}
            className="btn btn-gold btn-lg min-w-0 flex-1">
            {saving
              ? <><Loader2 size={18} className="animate-spin" aria-hidden /> Saving your day…</>
              : <><Check size={18} aria-hidden /> Save log &amp; get verdict</>}
          </button>
        ) : (
          <button type="button" onClick={() => goTo(step + 1)} className="btn btn-gold btn-lg min-w-0 flex-1">
            Next: {STEPS[step + 1].label} <ArrowRight size={18} aria-hidden />
          </button>
        )}
      </div>
    </div>
  )
}

function CardTitle({ id, icon, title, trailing }: {
  id: string
  icon: ReactNode
  title: string
  trailing?: ReactNode
}) {
  return (
    <div className="mb-3 flex min-h-[24px] items-center justify-between gap-3">
      <h3 id={id} className="section-header flex min-w-0 items-center gap-2">
        <span className="flex-shrink-0 text-gold" aria-hidden>{icon}</span>
        <span className="truncate">{title}</span>
      </h3>
      {trailing && <div className="flex-shrink-0">{trailing}</div>}
    </div>
  )
}

function SummaryTile({ label, value, sub, onEdit }: {
  label: string
  value: string
  sub: string
  onEdit: () => void
}) {
  return (
    <button type="button" onClick={onEdit} aria-label={`${label}: ${value}, ${sub}. Edit`}
      className="stat-tile pressable min-h-[76px] text-left">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      <span className="truncate text-xs text-muted-foreground">{sub}</span>
    </button>
  )
}
