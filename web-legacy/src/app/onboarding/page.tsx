'use client'

export const dynamic = 'force-dynamic'

import { useState, useEffect, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Check, ChevronLeft, ArrowRight, Loader2, Moon, Dumbbell, Flame, Target, Smartphone, ListChecks, Sparkles } from 'lucide-react'
import { SkeletonList } from '@/components/ui/Skeleton'
import { toast } from '@/components/ui/Toast'
import { haptic } from '@/components/ui/haptic'
import { celebrate } from '@/components/ui/Celebration'
import { cn } from '@/lib/utils'

// No prayers here — prayers live in Daily Tasks on the home screen
const STARTER_HABITS = [
  { name: 'Exercise', emoji: '💪', type: 'simple', target_value: 1, time_target_mins: 30, unit: '', category: 'health', score_weight: 3 },
  { name: 'Reading', emoji: '📚', type: 'duration', target_value: 30, time_target_mins: 30, unit: 'mins', category: 'health', score_weight: 2 },
  { name: 'Deep Work / Coding', emoji: '💻', type: 'duration', target_value: 120, time_target_mins: 120, unit: 'mins', category: 'work', score_weight: 5 },
  { name: 'No Social Media', emoji: '📵', type: 'simple', target_value: 1, time_target_mins: 0, unit: '', category: 'discipline', score_weight: 3 },
  { name: 'Sleep by 11 PM', emoji: '😴', type: 'simple', target_value: 1, time_target_mins: 0, unit: '', category: 'health', score_weight: 2 },
  { name: 'Drink Water (8 glasses)', emoji: '💧', type: 'counter', target_value: 8, time_target_mins: 0, unit: 'glasses', category: 'health', score_weight: 1 },
  { name: 'Journaling', emoji: '✍️', type: 'duration', target_value: 15, time_target_mins: 15, unit: 'mins', category: 'mindset', score_weight: 2 },
  { name: 'Cold Shower', emoji: '🚿', type: 'simple', target_value: 1, time_target_mins: 0, unit: '', category: 'discipline', score_weight: 1 },
  { name: 'Quran Reading', emoji: '📖', type: 'counter', target_value: 5, time_target_mins: 20, unit: 'pages', category: 'islamic', score_weight: 3 },
  { name: 'Dhikr', emoji: '📿', type: 'counter', target_value: 100, time_target_mins: 10, unit: 'count', category: 'islamic', score_weight: 2 },
]

// A sensible first set: enough to build a day around, few enough to keep.
const RECOMMENDED = ['Exercise', 'Reading', 'Sleep by 11 PM', 'Drink Water (8 glasses)']
const RECOMMENDED_DEEN = [...RECOMMENDED, 'Quran Reading']

const FEATURES = [
  { icon: Moon, title: 'Daily tasks + 5 Prayers', desc: 'Tap each prayer daily. Miss one — your score drops.', deen: true },
  { icon: ListChecks, title: 'Daily tasks', desc: 'Plan your priorities each morning, review them each night.', deen: false },
  { icon: Dumbbell, title: 'Habits with time tracking', desc: 'Set a time target per habit, log actual time done.' },
  { icon: Flame, title: 'Challenges — strict mode', desc: 'Photo proof required. Miss one day — challenge ends.' },
  { icon: Target, title: 'Goals with AI plan', desc: 'Set a goal, AI builds your step-by-step action plan.' },
  { icon: Smartphone, title: 'Screen time tracking', desc: 'Log your daily total and top apps for an honest verdict.' },
] as const

// Literal class names so Tailwind keeps them.
const STAGGER = ['anim-d1', 'anim-d2', 'anim-d3', 'anim-d4', 'anim-d5'] as const

export default function OnboardingPage() {
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])

  const [step, setStep] = useState(1)
  const [userName, setUserName] = useState('')
  // Faith features. Unknown (older accounts) keeps the original, faith-first copy.
  const [deen, setDeen] = useState(true)
  const [selectedHabits, setSelectedHabits] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    router.prefetch('/dashboard')
    async function load() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push('/auth'); return }

      // Try to fetch profile from DB (signup may have already saved it).
      // select('*') so an optional column that is missing cannot break the load.
      const { data: profile } = await supabase
        .from('users')
        .select('*')
        .eq('id', user.id)
        .maybeSingle()

      const displayName = profile?.name
        || user.user_metadata?.full_name
        || user.user_metadata?.name
        || user.email?.split('@')[0]
        || 'Friend'
      setUserName(displayName)
      const flag = (profile as { deen_enabled?: boolean | null } | null)?.deen_enabled
        ?? user.user_metadata?.deen_enabled
      if (flag === false) setDeen(false)
      setLoading(false)
    }
    load()
  }, [router, supabase])

  const habits = useMemo(
    () => STARTER_HABITS.filter((h) => deen || h.category !== 'islamic'),
    [deen],
  )
  const recommended = deen ? RECOMMENDED_DEEN : RECOMMENDED
  const features = FEATURES.filter((f) => !('deen' in f) || f.deen === deen)

  function goTo(next: number) {
    setStep(next)
    window.scrollTo({ top: 0, behavior: 'auto' })
  }

  function toggleHabit(name: string) {
    haptic('light')
    setSelectedHabits((prev) =>
      prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]
    )
  }

  async function finish() {
    if (saving) return
    setSaving(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push('/auth'); return }

      const { error: profileError } = await supabase.from('users').upsert({
        id: user.id,
        name: userName,
        email: user.email!,
        onboarding_complete: true,
      })
      if (profileError) throw profileError

      // Coming back to this screen must not add the same habit twice.
      const { data: existing } = await supabase.from('habits').select('name').eq('user_id', user.id)
      const have = new Set((existing ?? []).map((h: { name: string }) => h.name))

      const habitsToAdd = STARTER_HABITS
        .filter((h) => selectedHabits.includes(h.name) && !have.has(h.name))
        .map((h, i) => ({
          user_id: user.id,
          name: h.name,
          emoji: h.emoji,
          type: h.type,
          target_value: h.target_value,
          time_target_mins: h.time_target_mins,
          unit: h.unit,
          category: h.category,
          score_weight: h.score_weight,
          current_streak: 0,
          longest_streak: 0,
          is_active: true,
          sort_order: i,
        }))

      if (habitsToAdd.length > 0) {
        const { error } = await supabase.from('habits').insert(habitsToAdd)
        if (error) throw error
      }

      celebrate({ y: 0.7 })
      toast.success('You are all set', {
        description: habitsToAdd.length
          ? `${habitsToAdd.length} ${habitsToAdd.length === 1 ? 'habit' : 'habits'} ready on your Habits tab.`
          : 'Add habits any time from the Habits tab.',
      })
      router.push('/dashboard')
    } catch {
      haptic('error')
      toast.error('Could not finish setting up', { description: 'Check your connection and try again.' })
      setSaving(false)
    }
  }

  if (loading) return (
    <div className="min-h-app flex flex-col" aria-busy="true" aria-label="Loading">
      <div className="pt-safe"><div className="h-1 w-full bg-white/10" /></div>
      <div className="page-shell-narrow flex-1 space-y-6 pt-[4.5rem]">
        <div className="skeleton h-20 w-20 rounded-3xl" />
        <div className="space-y-3">
          <div className="skeleton h-7 w-2/3" />
          <div className="skeleton h-4 w-full opacity-70" />
          <div className="skeleton h-4 w-5/6 opacity-70" />
        </div>
        <SkeletonList rows={5} />
      </div>
    </div>
  )

  const firstName = userName.split(' ')[0]
  const selectedPoints = STARTER_HABITS
    .filter((h) => selectedHabits.includes(h.name))
    .reduce((s, h) => s + h.score_weight, 0)
  const allRecommended = recommended.every((n) => selectedHabits.includes(n))

  return (
    <div className="min-h-app flex flex-col">
      {/* Progress + step bar, pinned and clear of the notch */}
      <div className="sticky top-0 z-30 bg-background pt-safe">
        <div className="h-1 w-full bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={2} aria-valuenow={step}
          aria-label="Onboarding progress">
          <div className="h-full bg-gradient-to-r from-primary to-gold transition-[width] duration-500"
            style={{ width: `${(step / 2) * 100}%` }} />
        </div>
        <div className="page-shell-narrow flex min-h-[52px] items-center justify-between">
          <button type="button" onClick={() => step > 1 && goTo(1)} disabled={saving}
            aria-hidden={step === 1} tabIndex={step === 1 ? -1 : 0}
            className={cn('btn btn-ghost -ml-3 px-3', step === 1 && 'pointer-events-none opacity-0')}>
            <ChevronLeft size={18} aria-hidden /> Back
          </button>
          <span className="text-xs font-medium tabular-nums text-muted-foreground">Step {step} of 2</span>
          <div className="w-[76px]" aria-hidden />
        </div>
      </div>

      <div className="page-shell-narrow flex flex-1 flex-col">

        {/* Step 1: Welcome */}
        {step === 1 && (
          <div key="step-1" className="anim-up flex flex-1 flex-col gap-7 pb-[calc(var(--safe-bottom)+1.5rem)] pt-3">
            <div>
              <div className="mb-5 h-20 w-20 overflow-hidden rounded-3xl shadow-[0_16px_40px_rgba(201,162,39,0.18)] ring-1 ring-gold/25">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/icons/icon.svg" alt="" width={80} height={80} className="h-full w-full" />
              </div>
              <h1 className="text-[28px] font-bold leading-tight text-foreground md:text-[32px]">
                {deen ? 'Bismillah' : 'Welcome'}, {firstName}
              </h1>
              <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
                {deen
                  ? 'NAFS tracks your prayers, habits, challenges and goals — all in one place.'
                  : 'NAFS tracks your habits, tasks, challenges and goals — all in one place.'}
                {' '}AI analyzes your day every evening and shows where you&apos;re falling behind.
              </p>
            </div>

            <ul className="nafs-card list-group">
              {features.map(({ icon: Icon, title, desc }, i) => (
                <li key={title} className={cn('anim-up flex min-h-[64px] items-center gap-3 px-4 py-3', STAGGER[Math.min(i, STAGGER.length - 1)])}>
                  <span className="icon-tile icon-tile-gold" aria-hidden><Icon size={18} /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-semibold leading-snug text-foreground">{title}</p>
                    <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{desc}</p>
                  </div>
                </li>
              ))}
            </ul>

            <button type="button" onClick={() => goTo(2)}
              className="btn btn-gold btn-lg btn-block mt-auto">
              Get started <ArrowRight size={18} aria-hidden />
            </button>
          </div>
        )}

        {/* Step 2: Habits */}
        {step === 2 && (
          <div key="step-2" className="anim-up flex flex-1 flex-col gap-4 pt-3">
            <div>
              <h1 className="text-[28px] font-bold leading-tight text-foreground md:text-[32px]">Pick your habits</h1>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                {deen
                  ? 'Things you want to do regularly — not daily tasks like prayers. '
                  : 'Things you want to do regularly. '}
                Each one adds its points to your daily score.
              </p>
            </div>

            {/* One tap to a sensible start */}
            <button type="button"
              aria-pressed={allRecommended}
              onClick={() => {
                haptic('light')
                setSelectedHabits((prev) => allRecommended
                  ? prev.filter((n) => !recommended.includes(n))
                  : Array.from(new Set([...prev, ...recommended])))
              }}
              className={cn('pressable flex min-h-[56px] w-full items-center gap-3 rounded-2xl border px-4 py-2.5 text-left transition-colors',
                allRecommended ? 'border-gold/50 bg-gold/10' : 'border-dashed border-gold/35 bg-gold/[0.04] active:bg-gold/10')}>
              <Sparkles size={18} aria-hidden className="flex-shrink-0 text-gold" />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-gold">
                  {allRecommended ? 'Recommended set selected' : 'Start with the recommended set'}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {recommended.length} habits most people keep
                </span>
              </span>
              {allRecommended && <Check size={18} strokeWidth={2.5} aria-hidden className="anim-pop flex-shrink-0 text-gold" />}
            </button>

            <div className="grid grid-cols-1 gap-2 md:grid-cols-2 md:gap-3">
              {habits.map((h) => {
                const isSelected = selectedHabits.includes(h.name)
                return (
                  <button key={h.name} type="button" onClick={() => toggleHabit(h.name)}
                    role="checkbox" aria-checked={isSelected}
                    className={cn(
                      'pressable flex min-h-[64px] w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors',
                      isSelected
                        ? 'border-gold/50 bg-gold/10'
                        : 'border-white/10 bg-white/5 active:bg-white/10'
                    )}>
                    <span className="flex-shrink-0 text-2xl" aria-hidden>{h.emoji}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-medium leading-snug text-foreground">{h.name}</p>
                      <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                        {h.time_target_mins > 0 ? `${h.time_target_mins} min/day · ` : ''}
                        {h.score_weight} pt{h.score_weight !== 1 ? 's' : ''}
                      </p>
                    </div>
                    <div aria-hidden className={cn(
                      'flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                      isSelected ? 'border-gold bg-gold' : 'border-white/25'
                    )}>
                      {isSelected && <Check size={14} strokeWidth={3} className="anim-pop text-[#0b1a2b]" />}
                    </div>
                  </button>
                )
              })}
            </div>

            <p className="text-center text-xs text-muted-foreground">
              You can change these any time from the Habits tab.
            </p>

            {/* Pinned action bar; solid so the list scrolls cleanly beneath it */}
            <div className="sticky bottom-0 z-20 -mx-4 mt-auto space-y-2 border-t border-white/[0.08] bg-background px-4 pb-[calc(var(--safe-bottom)+0.75rem)] pt-3 md:-mx-6 md:px-6">
              <div className="flex justify-between gap-3 px-1 text-xs tabular-nums text-muted-foreground" aria-live="polite">
                <span>{selectedHabits.length} selected</span>
                <span>+{selectedPoints} pts to daily score</span>
              </div>
              <button type="button" onClick={finish} disabled={saving} aria-busy={saving}
                className={cn('btn btn-lg btn-block', selectedHabits.length > 0 ? 'btn-gold' : 'btn-secondary')}>
                {saving && <Loader2 size={18} className="animate-spin" aria-hidden />}
                {saving ? 'Setting up NAFS…'
                  : selectedHabits.length === 0 ? 'Skip for now'
                  : deen ? "Let's go — بسم الله"
                  : `Start with ${selectedHabits.length} ${selectedHabits.length === 1 ? 'habit' : 'habits'}`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
