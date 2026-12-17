'use client'

export const dynamic = 'force-dynamic'

import { useState, useRef, useMemo, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { computeWeightedHours, computeRequiredPerDay, computeTodaysPull, computeIdentityScore } from '@/lib/mapping-engine'
import { todayString, getMoodEmoji } from '@/lib/utils'
import { Camera, Check, Minus, Plus, X, Loader2, Moon, Target, BookOpen, Dumbbell, Smile, PenLine } from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'

// 44px-tall touch area for native sliders, tinted to the brand
const RANGE = 'h-11 min-w-0 flex-1 accent-[#C9A227]'

const PRAYER_NAMES = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha']

interface PrayerEntry {
  completed: boolean
  onTime: boolean
}

export default function LogPage() {
  const router = useRouter()
  const supabase = createClient()
  const fileRef = useRef<HTMLInputElement>(null)

  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [recording, setRecording] = useState(false)

  // Prayer state
  const [prayers, setPrayers] = useState<Record<string, PrayerEntry>>(
    Object.fromEntries(PRAYER_NAMES.map((n) => [n, { completed: false, onTime: false }]))
  )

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

  // Warm the route the save button lands on
  useEffect(() => { router.prefetch('/dashboard') }, [router])

  function togglePrayer(name: string, field: 'completed' | 'onTime') {
    setPrayers((prev) => ({
      ...prev,
      [name]: { ...prev[name], [field]: !prev[name][field] },
    }))
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    if (!files.length) return
    setUploading(true)

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return

    const uploaded: string[] = []
    for (const file of files) {
      const ext = file.name.split('.').pop()
      const path = `${user.id}/${todayString()}-${Date.now()}.${ext}`
      const { error } = await supabase.storage.from('log-photos').upload(path, file)
      if (!error) {
        const { data } = supabase.storage.from('log-photos').getPublicUrl(path)
        uploaded.push(data.publicUrl)
      }
    }
    setPhotoUrls((prev) => [...prev, ...uploaded])
    setUploading(false)
  }

  async function handleSave() {
    setSaving(true)
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return

    // Load dream for computation
    const { data: profile } = await supabase
      .from('users')
      .select('dreams(*)')
      .eq('id', user.id)
      .single()

    const dream = profile?.dreams as any

    // Compute weighted hours
    const weightedHoursToday = computeWeightedHours(
      activities.map((a) => ({ weight: a.weight, hours: a.hours }))
    )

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
    await supabase.from('daily_logs').upsert({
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
    } catch {}

    router.push('/dashboard')
  }

  const weightedTotal = useMemo(
    () => computeWeightedHours(activities.map((a) => ({ weight: a.weight, hours: a.hours }))),
    [activities],
  )
  const prayersDone = PRAYER_NAMES.filter((n) => prayers[n].completed).length

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="Daily Log"
        subtitle={<span suppressHydrationWarning>
          {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
        </span>}
      />

      <div className="page-grid-2 items-start">
        {/* Prayers */}
        <section className="nafs-card p-5" aria-labelledby="log-prayers">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 id="log-prayers" className="section-header flex items-center gap-2">
              <Moon size={14} aria-hidden className="text-gold" /> Prayers
            </h2>
            <span className="badge tabular-nums">{prayersDone}/{PRAYER_NAMES.length}</span>
          </div>
          <div className="divide-y divide-white/[0.06]">
            {PRAYER_NAMES.map((name) => (
              <div key={name} className="flex min-h-[52px] items-center justify-between gap-3">
                <span className="min-w-0 truncate text-[15px] font-medium text-foreground">{name}</span>
                <div className="flex flex-shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => togglePrayer(name, 'onTime')}
                    disabled={!prayers[name].completed}
                    aria-pressed={prayers[name].onTime}
                    aria-label={`${name} on time`}
                    className="chip min-h-[44px] disabled:opacity-40"
                  >
                    On time
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      togglePrayer(name, 'completed')
                      if (prayers[name].completed) togglePrayer(name, 'onTime')
                    }}
                    role="checkbox"
                    aria-checked={prayers[name].completed}
                    aria-label={`${name} prayed`}
                    className="pressable -mr-2 flex h-11 w-11 items-center justify-center"
                  >
                    <span aria-hidden className={`flex h-7 w-7 items-center justify-center rounded-full border-2 transition-colors
                      ${prayers[name].completed
                        ? 'border-emerald-400 bg-emerald-400/20'
                        : 'border-white/25 bg-transparent'}`}>
                      {prayers[name].completed && <Check size={15} strokeWidth={3} className="text-emerald-400" />}
                    </span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Dream work activities */}
        <section className="nafs-card p-5" aria-labelledby="log-dream">
          <h2 id="log-dream" className="section-header mb-4 flex items-center gap-2">
            <Target size={14} aria-hidden className="text-gold" /> Dream work hours
          </h2>
          <div className="space-y-3">
            {activities.map((act, i) => (
              <div key={i}>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor={`log-act-${i}`} className="min-w-0 truncate text-sm text-foreground">{act.name}</label>
                  <span className={`badge flex-shrink-0 tabular-nums
                    ${act.weight >= 2.5 ? 'badge-green'
                      : act.weight >= 1.5 ? 'badge-gold'
                      : 'bg-orange-500/15 text-orange-300'}`}>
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
                      const updated = [...activities]
                      updated[i] = { ...act, hours: Number(e.target.value) }
                      setActivities(updated)
                    }}
                    className={RANGE}
                  />
                  <span className="w-12 flex-shrink-0 text-right text-sm font-bold tabular-nums text-gold">
                    {act.hours}h
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Weighted total preview */}
          <div className="surface-inset mt-3 flex items-center justify-between gap-3 px-4 py-3" aria-live="polite">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-foreground">Weighted total today</p>
              <p className="text-xs text-muted-foreground">weighted hours</p>
            </div>
            <p className="stat-value text-2xl text-gold">{weightedTotal.toFixed(1)}</p>
          </div>
        </section>

        {/* Study, sleep, screen time */}
        <section className="nafs-card p-5" aria-labelledby="log-study">
          <h2 id="log-study" className="section-header mb-4 flex items-center gap-2">
            <BookOpen size={14} aria-hidden className="text-gold" /> Study &amp; lifestyle
          </h2>
          <div className="space-y-4">
            <div>
              <label htmlFor="log-study-hours" className="block text-sm text-foreground">Study hours (non-dream work)</label>
              <div className="flex items-center gap-3">
                <input id="log-study-hours" type="range" min={0} max={12} step={0.5} value={studyHours}
                  onChange={(e) => setStudyHours(Number(e.target.value))} className={RANGE} />
                <span className="w-12 flex-shrink-0 text-right text-sm font-bold tabular-nums text-gold">{studyHours}h</span>
              </div>
            </div>

            <div>
              <label htmlFor="log-screen" className="block text-sm text-foreground">Screen time (mins)</label>
              <div className="flex items-center gap-3">
                <input id="log-screen" type="range" min={0} max={600} step={15} value={screenMins}
                  onChange={(e) => setScreenMins(Number(e.target.value))} className={RANGE} />
                <span className={`w-14 flex-shrink-0 text-right text-sm font-bold tabular-nums
                  ${screenMins > 240 ? 'text-red-400' : screenMins > 120 ? 'text-orange-400' : 'text-emerald-400'}`}>
                  {screenMins}m
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0">
                <label htmlFor="log-sleep-start" className="field-label">Slept at</label>
                <input id="log-sleep-start" type="time" value={sleepStart} onChange={(e) => setSleepStart(e.target.value)}
                  className="log-input min-w-0 px-3" />
              </div>
              <div className="min-w-0">
                <label htmlFor="log-sleep-end" className="field-label">Woke at</label>
                <input id="log-sleep-end" type="time" value={sleepEnd} onChange={(e) => setSleepEnd(e.target.value)}
                  className="log-input min-w-0 px-3" />
              </div>
            </div>
          </div>
        </section>

        {/* Quran + exercise */}
        <section className="nafs-card p-5" aria-labelledby="log-deen">
          <h2 id="log-deen" className="section-header mb-4 flex items-center gap-2">
            <Dumbbell size={14} aria-hidden className="text-gold" /> Deen &amp; body
          </h2>
          <div className="space-y-4">
            <div>
              <p id="log-quran-label" className="mb-2 text-sm text-foreground">Quran pages read today</p>
              <div className="flex items-center gap-3" role="group" aria-labelledby="log-quran-label">
                <button type="button" onClick={() => setQuranPages(Math.max(0, quranPages - 1))}
                  disabled={quranPages === 0} aria-label="One page fewer"
                  className="icon-btn icon-btn-solid"><Minus size={18} aria-hidden /></button>
                <span className="stat-value flex-1 text-center text-2xl text-gold" aria-live="polite">{quranPages}</span>
                <button type="button" onClick={() => setQuranPages(quranPages + 1)} aria-label="One page more"
                  className="icon-btn icon-btn-solid"><Plus size={18} aria-hidden /></button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setExercised(!exercised)}
              aria-pressed={exercised}
              className={`btn btn-block border
                ${exercised
                  ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300'
                  : 'border-white/10 bg-white/5 text-muted-foreground active:bg-white/10'}`}
            >
              {exercised && <Check size={16} aria-hidden />}
              {exercised ? 'Exercised today' : 'Mark exercise done'}
            </button>
          </div>
        </section>

        {/* Mood */}
        <section className="nafs-card p-5" aria-labelledby="log-mood">
          <h2 id="log-mood" className="section-header mb-3 flex items-center gap-2">
            <Smile size={14} aria-hidden className="text-gold" /> Mood
          </h2>
          <div className="flex items-center gap-3">
            <span className="w-9 flex-shrink-0 text-center text-3xl leading-none" aria-hidden>{getMoodEmoji(mood)}</span>
            <input type="range" min={1} max={10} value={mood} aria-labelledby="log-mood"
              onChange={(e) => setMood(Number(e.target.value))} className={RANGE} />
            <span className="w-6 flex-shrink-0 text-right font-bold tabular-nums text-gold">{mood}</span>
          </div>
        </section>

        {/* Photo proof */}
        <section className="nafs-card p-5" aria-labelledby="log-photos">
          <h2 id="log-photos" className="section-header mb-2 flex items-center gap-2">
            <Camera size={14} aria-hidden className="text-gold" /> Photo proof
          </h2>
          <p className="mb-3 text-[13px] leading-relaxed text-muted-foreground">
            Attach a photo of your work — code on screen, book page, prayer rug.
            The act of taking the photo forces honesty.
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
              className={`pressable flex items-center justify-center gap-2 rounded-xl border border-dashed border-white/20
                         bg-white/5 text-sm text-muted-foreground active:bg-white/10 disabled:opacity-60
                         ${photoUrls.length > 0 || uploading ? 'h-20 w-20 flex-col text-xs' : 'min-h-[48px] w-full px-4'}`}
            >
              <Camera size={18} aria-hidden />
              {uploading ? 'Uploading…' : photoUrls.length > 0 ? 'Add' : 'Add photo proof'}
            </button>
          </div>
          <input ref={fileRef} type="file" accept="image/*" multiple onChange={handlePhotoUpload} className="hidden" />
        </section>

        {/* Reflection */}
        <section className="nafs-card p-5 md:col-span-2" aria-labelledby="log-reflection">
          <h2 id="log-reflection" className="section-header mb-3 flex items-center gap-2">
            <PenLine size={14} aria-hidden className="text-gold" /> Reflection
          </h2>
          <textarea
            value={reflection}
            onChange={(e) => setReflection(e.target.value)}
            placeholder="What happened today? What would you tell your future self?"
            aria-labelledby="log-reflection"
            rows={4}
            className="log-input"
          />
        </section>
      </div>

      {/* Save button */}
      <button
        type="button"
        onClick={handleSave}
        disabled={saving}
        aria-busy={saving}
        className="btn btn-gold btn-lg btn-block md:mx-auto md:max-w-sm"
      >
        {saving && <Loader2 size={18} className="animate-spin" aria-hidden />}
        {saving ? 'Saving your day…' : 'Save log & get verdict'}
      </button>
    </div>
  )
}
