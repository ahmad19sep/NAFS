'use client'

export const dynamic = 'force-dynamic'

import { useState, useEffect, useMemo, useCallback, useRef, memo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { cn, todayString } from '@/lib/utils'
import {
  Plus, Minus, X, Flame, Trophy, Check, Moon, Sun, CloudSun, Sunset, Star, Sparkles,
  ChevronRight, CircleDot, RefreshCw, TriangleAlert,
  type LucideIcon,
} from 'lucide-react'
import { PRAYERS, type PrayerStatus } from '@/lib/scoring'
import HistoryTeaserCard from '@/components/HistoryTeaserCard'
import PrayerTimesBar from '@/components/PrayerTimesBar'
import { computeDeenHistory } from '@/lib/history'
import { useDeenEnabled } from '@/hooks/useDeenEnabled'
import Link from 'next/link'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import Sheet from '@/components/ui/Sheet'
import Segmented from '@/components/ui/Segmented'
import ProgressRing from '@/components/ui/ProgressRing'
import Celebration from '@/components/ui/Celebration'
import { Skeleton, SkeletonList } from '@/components/ui/Skeleton'
import { toast } from '@/components/ui/Toast'
import { haptic } from '@/components/ui/haptic'
import { useOnRefresh } from '@/components/ui/PullToRefresh'
import { dayTotal, formatCount, loadTasbih } from '../tasbih/store'

const PRAYER_ICONS: Record<string, LucideIcon> = {
  Fajr: Moon, Dhuhr: Sun, Asr: CloudSun, Maghrib: Sunset, Isha: Star,
}

type ItemType = 'count' | 'boolean'

interface DeenItem {
  name: string
  type: ItemType
  emoji: string
  score_weight: number
  value?: number
  target?: number
  unit?: string
  done?: boolean
}

const SUGGESTED: { name: string; type: ItemType; emoji: string; score_weight: number; target?: number; unit?: string }[] = [
  { name: 'Tahajjud', type: 'boolean', emoji: '🌃', score_weight: 3 },
  { name: 'Witr', type: 'boolean', emoji: '🤲', score_weight: 2 },
  { name: 'Sunnah (Rawatib)', type: 'boolean', emoji: '✨', score_weight: 2 },
  { name: 'Duha', type: 'boolean', emoji: '🌅', score_weight: 2 },
  { name: 'Tarawih', type: 'boolean', emoji: '🕌', score_weight: 3 },

  { name: 'Quran', type: 'count', emoji: '📖', score_weight: 3, target: 5, unit: 'pages' },
  { name: 'Dhikr', type: 'count', emoji: '📿', score_weight: 2, target: 100, unit: 'count' },
  { name: 'Hadith', type: 'count', emoji: '📜', score_weight: 1, target: 1, unit: 'hadith' },
  { name: 'Islamic Learning', type: 'count', emoji: '🎓', score_weight: 2, target: 15, unit: 'mins' },
  { name: 'Listen to Quran', type: 'count', emoji: '🎧', score_weight: 1, target: 10, unit: 'mins' },

  { name: 'Sadaqah', type: 'boolean', emoji: '💝', score_weight: 2 },
  { name: 'Sunnah Fast', type: 'boolean', emoji: '🌙', score_weight: 3 },
  { name: 'Helped someone', type: 'boolean', emoji: '🤝', score_weight: 1 },
  { name: 'Istighfar (100x)', type: 'boolean', emoji: '🤲', score_weight: 1 },
]

interface PastLog {
  date: string
  fajr: number
  dhuhr: number
  asr: number
  maghrib: number
  isha: number
  extra_prayers: DeenItem[]
}

// --- Compute scores ---
function computeDayScore(log: PastLog | null, todayItems?: DeenItem[]) {
  if (!log) return { earned: 0, max: 0, perfect: false, acceptable: false, pct: 0 }
  const prayerEarned = (log.fajr ?? 0) + (log.dhuhr ?? 0) + (log.asr ?? 0) + (log.maghrib ?? 0) + (log.isha ?? 0)
  const prayerMax = 10
  const extras = log.extra_prayers ?? []
  const itemsForCalc = todayItems ?? extras
  const itemEarned = extras.reduce((s, x) => {
    if (x.type === 'count') return s + ((x.value ?? 0) >= (x.target ?? 1) ? (x.score_weight ?? 1) : 0)
    if (x.type === 'boolean') return s + (x.done ? (x.score_weight ?? 1) : 0)
    return s
  }, 0)
  const itemMax = itemsForCalc.reduce((s, x) => s + (x.score_weight ?? 1), 0)
  const earned = prayerEarned + itemEarned
  const max = prayerMax + itemMax
  const pct = max > 0 ? Math.round((earned / max) * 100) : 0

  // Acceptable day = all 5 prayers prayed (≥1 each) + all custom items done
  const allPrayersPrayed =
    (log.fajr ?? 0) >= 1 && (log.dhuhr ?? 0) >= 1 && (log.asr ?? 0) >= 1 &&
    (log.maghrib ?? 0) >= 1 && (log.isha ?? 0) >= 1
  const allItemsDone = extras.every((x) =>
    x.type === 'count' ? (x.value ?? 0) >= (x.target ?? 1) : x.done === true
  )
  const acceptable = allPrayersPrayed && allItemsDone

  return { earned, max, perfect: max > 0 && earned === max, acceptable, pct }
}

type Prayers = Record<string, PrayerStatus>
interface Snapshot { prayers: Prayers; items: DeenItem[] }

const blankPrayers = (): Prayers => PRAYERS.reduce((acc, p) => ({ ...acc, [p]: 0 }), {} as Prayers)

const DISPLAY_FONT = 'var(--font-display), var(--font-inter), system-ui, sans-serif'

export default function DeenPage() {
  const supabase = useMemo(() => createClient(), [])
  const today = todayString()
  const deenEnabled = useDeenEnabled()

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [prayers, setPrayers] = useState<Prayers>(blankPrayers)
  const [items, setItems] = useState<DeenItem[]>([])
  const [pastLogs, setPastLogs] = useState<PastLog[]>([])
  const [showAdd, setShowAdd] = useState(false)
  const [customName, setCustomName] = useState('')
  const [customEmoji, setCustomEmoji] = useState('✨')
  const [customType, setCustomType] = useState<ItemType>('boolean')
  const [customScore, setCustomScore] = useState(1)
  const [customTarget, setCustomTarget] = useState(1)
  const [customUnit, setCustomUnit] = useState('')
  const [hijriDate, setHijriDate] = useState('')
  const [tasbihToday, setTasbihToday] = useState<number | null>(null)

  // What is on screen, what the server last confirmed, and what still has to
  // be written. Saves run one at a time (latest wins), so quick taps can never
  // land out of order, and a failed save puts the screen back to `saved`.
  const stateRef = useRef<Snapshot>({ prayers, items })
  const savedRef = useRef<Snapshot>({ prayers, items })
  const pendingRef = useRef<Snapshot | null>(null)
  const savingRef = useRef(false)
  const editSeqRef = useRef(0)
  const userIdRef = useRef<string | null>(null)

  const load = useCallback(async () => {
    const seq = editSeqRef.current
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error('Not signed in')
      userIdRef.current = user.id

      // Past 90 days for heatmap + streak
      const ninetyAgo = new Date()
      ninetyAgo.setDate(ninetyAgo.getDate() - 89)

      // Today's log and the 90-day range are independent — fetch together
      const [todayRes, pastRes] = await Promise.all([
        supabase.from('prayer_logs')
          .select('*').eq('user_id', user.id).eq('date', today).maybeSingle(),
        supabase.from('prayer_logs')
          .select('date, fajr, dhuhr, asr, maghrib, isha, extra_prayers')
          .eq('user_id', user.id)
          .gte('date', ninetyAgo.toISOString().split('T')[0])
          .order('date', { ascending: true }),
      ])
      if (todayRes.error || pastRes.error) throw new Error('Could not load')

      // A refresh must not overwrite a change that is still being saved, or
      // one made (and saved) after this request went out.
      if (!pendingRef.current && !savingRef.current && seq === editSeqRef.current) {
        const data = todayRes.data
        const snap: Snapshot = {
          prayers: data ? {
            Fajr: (data.fajr ?? 0) as PrayerStatus,
            Dhuhr: (data.dhuhr ?? 0) as PrayerStatus,
            Asr: (data.asr ?? 0) as PrayerStatus,
            Maghrib: (data.maghrib ?? 0) as PrayerStatus,
            Isha: (data.isha ?? 0) as PrayerStatus,
          } : blankPrayers(),
          items: (data?.extra_prayers ?? []) as DeenItem[],
        }
        stateRef.current = snap
        savedRef.current = snap
        setPrayers(snap.prayers)
        setItems(snap.items)
      }
      // Same rule for the history: a save made meanwhile already updated today's entry.
      if (seq === editSeqRef.current) setPastLogs((pastRes.data ?? []) as PastLog[])
      setLoadError(false)
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [supabase, today])

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useOnRefresh(() => load())

  // Hijri date (external API — abort after 5s). Decorative: it never holds the
  // screen back and failing is silent.
  useEffect(() => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 5000)
    const now = new Date()
    fetch(
      `https://api.aladhan.com/v1/gToH/${now.getDate()}-${now.getMonth() + 1}-${now.getFullYear()}`,
      { signal: ctrl.signal },
    )
      .then((res) => res.json())
      .then((json) => {
        if (json?.data?.hijri) {
          setHijriDate(`${json.data.hijri.day} ${json.data.hijri.month.en} ${json.data.hijri.year} AH`)
        }
      })
      .catch(() => { /* non-fatal */ })
      .finally(() => clearTimeout(timer))
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [])

  // Today's tasbih total lives on the device (see /tasbih).
  useEffect(() => {
    const read = () => {
      if (document.visibilityState === 'hidden') return
      const t = todayString()
      setTasbihToday(dayTotal(loadTasbih(t), t))
    }
    read()
    document.addEventListener('visibilitychange', read)
    return () => document.removeEventListener('visibilitychange', read)
  }, [])

  const flush = useCallback(async () => {
    if (savingRef.current) return
    savingRef.current = true
    try {
      while (pendingRef.current) {
        const next = pendingRef.current
        pendingRef.current = null
        let ok = false
        try {
          let uid = userIdRef.current
          if (!uid) {
            const { data: { user } } = await supabase.auth.getUser()
            uid = user?.id ?? null
            userIdRef.current = uid
          }
          if (uid) {
            const { error } = await supabase.from('prayer_logs').upsert({
              user_id: uid, date: today,
              fajr: next.prayers.Fajr, dhuhr: next.prayers.Dhuhr, asr: next.prayers.Asr,
              maghrib: next.prayers.Maghrib, isha: next.prayers.Isha,
              extra_prayers: next.items,
            }, { onConflict: 'user_id,date' })
            ok = !error
          }
        } catch {
          ok = false
        }

        if (ok) {
          savedRef.current = next
          // Update the local copy of today's log so streak/heatmap update live
          setPastLogs((prev) => {
            const filtered = prev.filter((l) => l.date !== today)
            return [...filtered, {
              date: today,
              fajr: next.prayers.Fajr, dhuhr: next.prayers.Dhuhr, asr: next.prayers.Asr,
              maghrib: next.prayers.Maghrib, isha: next.prayers.Isha,
              extra_prayers: next.items,
            }].sort((a, b) => a.date.localeCompare(b.date))
          })
        } else {
          // Roll back to the last state the server confirmed.
          pendingRef.current = null
          const back = savedRef.current
          stateRef.current = back
          setPrayers(back.prayers)
          setItems(back.items)
          haptic('error')
          toast.error('Could not save', {
            id: 'deen-save',
            description: 'Your last change was undone. Check your connection and try again.',
          })
        }
      }
    } finally {
      savingRef.current = false
    }
  }, [supabase, today])

  /** Show the change now, then save it. */
  const apply = useCallback((next: Snapshot) => {
    editSeqRef.current++
    stateRef.current = next
    setPrayers(next.prayers)
    setItems(next.items)
    pendingRef.current = next
    void flush()
  }, [flush])

  const cyclePrayer = useCallback((name: string) => {
    const cur = stateRef.current
    const next = (((cur.prayers[name] ?? 0) + 1) % 3) as PrayerStatus
    haptic(next === 0 ? 'light' : 'medium')
    apply({ prayers: { ...cur.prayers, [name]: next }, items: cur.items })
  }, [apply])

  function updateItem(i: number, patch: Partial<DeenItem>) {
    const cur = stateRef.current
    if (!cur.items[i]) return
    const updated = [...cur.items]
    updated[i] = { ...updated[i], ...patch }
    haptic('light')
    apply({ prayers: cur.prayers, items: updated })
  }

  function removeItem(i: number) {
    const cur = stateRef.current
    const removed = cur.items[i]
    if (!removed) return
    apply({ prayers: cur.prayers, items: cur.items.filter((_, j) => j !== i) })
    toast({
      title: `${removed.name} removed`,
      action: {
        label: 'Undo',
        onClick: () => {
          const now = stateRef.current
          if (now.items.some((x) => x.name === removed.name)) return
          const restored = [...now.items]
          restored.splice(Math.min(i, restored.length), 0, removed)
          apply({ prayers: now.prayers, items: restored })
        },
      },
    })
  }

  function addSuggested(s: typeof SUGGESTED[0]) {
    const cur = stateRef.current
    if (cur.items.find((x) => x.name === s.name)) return
    const newItem: DeenItem = { ...s,
      ...(s.type === 'count' ? { value: 0 } : { done: false }),
    }
    haptic('light')
    apply({ prayers: cur.prayers, items: [...cur.items, newItem] })
  }

  function addCustom() {
    if (!customName.trim()) return
    const cur = stateRef.current
    const newItem: DeenItem = {
      name: customName.trim(), emoji: customEmoji, type: customType,
      score_weight: customScore,
      ...(customType === 'count'
        ? { value: 0, target: Math.max(1, Math.floor(customTarget) || 1), unit: customUnit.trim() }
        : { done: false }),
    }
    apply({ prayers: cur.prayers, items: [...cur.items, newItem] })
    setCustomName(''); setCustomEmoji('✨'); setCustomType('boolean'); setCustomScore(1); setCustomTarget(1); setCustomUnit('')
    setShowAdd(false)
  }

  const openAdd = useCallback(() => setShowAdd(true), [])
  const closeAdd = useCallback(() => setShowAdd(false), [])

  // Today's score (using current items)
  const todayScore = useMemo(() => computeDayScore({
    date: today,
    fajr: prayers.Fajr, dhuhr: prayers.Dhuhr, asr: prayers.Asr,
    maghrib: prayers.Maghrib, isha: prayers.Isha,
    extra_prayers: items,
  }, items), [today, prayers, items])

  // 30-day Deen history (for teaser sparkline)
  const deenHistory = useMemo(
    () => computeDeenHistory(pastLogs as any, today),
    [pastLogs, today]
  )

  // Last 90 days, scored. Only recomputed when the logs or items change — not
  // while typing in the add form.
  const heatmapDays = useMemo(() => {
    const byDate = new Map(pastLogs.map((p) => [p.date, p]))
    const days: { date: string; pct: number; acceptable: boolean; perfect: boolean; isToday: boolean }[] = []
    const todayObj = new Date(today)
    for (let i = 89; i >= 0; i--) {
      const d = new Date(todayObj)
      d.setDate(todayObj.getDate() - i)
      const dateStr = d.toISOString().split('T')[0]
      const log = byDate.get(dateStr) ?? null
      const score = computeDayScore(log, items)
      days.push({
        date: dateStr, pct: score.pct,
        acceptable: score.acceptable, perfect: score.perfect,
        isToday: dateStr === today,
      })
    }
    return days
  }, [pastLogs, items, today])

  // Streak = consecutive acceptable days (all prayers prayed + all items done; jamat is bonus)
  const { currentStreak, longestStreak } = useMemo(() => {
    let streak = 0
    for (let i = heatmapDays.length - 1; i >= 0; i--) {
      const d = heatmapDays[i]
      if (d.isToday && !d.acceptable) continue  // don't penalize for today not yet done
      if (d.acceptable) streak++
      else break
    }
    let longest = 0, cur = 0
    for (const d of heatmapDays) {
      if (d.acceptable) { cur++; longest = Math.max(longest, cur) }
      else cur = 0
    }
    return { currentStreak: streak, longestStreak: longest }
  }, [heatmapDays])

  const availableSuggestions = useMemo(
    () => SUGGESTED.filter((s) => !items.find((x) => x.name === s.name)),
    [items]
  )

  const prayerLogs = useMemo(
    () => PRAYERS.reduce((acc, p) => ({ ...acc, [p]: (prayers[p] ?? 0) > 0 }), {} as Record<string, boolean>),
    [prayers]
  )

  if (!deenEnabled) return (
    <div className="page-shell-narrow">
      <EmptyState
        className="mt-8"
        icon={<Moon size={24} />}
        title="Faith features are off"
        description={<>
          The Deen module (daily prayers, Qur&apos;an &amp; dhikr tracking) is currently
          disabled for your account. You can switch it on anytime.
        </>}
        action={<Link href="/profile" prefetch className="btn btn-gold">Enable in Profile</Link>}
      />
    </div>
  )

  if (loading) return (
    <div className="page-shell page-stack" aria-busy="true" aria-label="Loading Deen">
      <PageHeader title="Deen" subtitle={' '} />
      <Skeleton className="h-[236px] w-full rounded-2xl md:h-[172px]" />
      <div className="page-grid-2 items-start">
        <div className="space-y-4">
          <Skeleton className="h-[156px] w-full rounded-2xl" />
          <SkeletonList rows={5} />
        </div>
        <div className="space-y-4">
          <Skeleton className="h-[72px] w-full rounded-2xl" />
          <SkeletonList rows={3} />
        </div>
      </div>
    </div>
  )

  const pct = todayScore.pct
  const ringColor = pct === 100 ? '#34D399' : pct >= 70 ? '#C9A227' : pct >= 40 ? '#FB923C' : '#C9A227'
  const prayerPoints = PRAYERS.reduce((s, p) => s + prayers[p], 0)
  const prayedCount = PRAYERS.filter((p) => prayers[p] > 0).length
  const itemsDone = items.filter((x) =>
    x.type === 'count' ? (x.value ?? 0) >= (x.target ?? 1) : x.done === true
  ).length
  const headline =
    pct === 100 ? 'Everything done'
    : prayedCount === 5 ? 'All five prayed'
    : `${prayedCount} of 5 prayers`

  return (
    <div className="page-shell page-stack">
      <Celebration trigger={pct === 100} />

      {/* Hijri date arrives late from an external API — its line is reserved */}
      <PageHeader
        title="Deen"
        subtitle={hijriDate || ' '}
        actions={
          <Link href="/tasbih" prefetch className="btn btn-secondary">
            <CircleDot size={16} aria-hidden /> Tasbih
          </Link>
        }
      />

      {loadError && (
        <div className="notice notice-error items-center" role="alert">
          <TriangleAlert size={18} className="flex-shrink-0" aria-hidden />
          <p className="min-w-0 flex-1">Could not load your Deen log. What you see may be out of date.</p>
          <button type="button" onClick={() => load()} className="btn btn-secondary btn-sm min-h-[44px] flex-shrink-0">
            <RefreshCw size={14} aria-hidden /> Retry
          </button>
        </div>
      )}

      {/* Today + streak */}
      <section className="nafs-card-gold p-5" aria-label="Today's Deen score">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:gap-6">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <ProgressRing value={pct} size={96} strokeWidth={9} color={ringColor}
              label={`Today's Deen score: ${pct} percent`}>
              <span className="font-bold leading-none tabular-nums text-foreground text-[26px]"
                style={{ fontFamily: DISPLAY_FONT }}>
                {pct}<span className="text-sm font-semibold text-muted-foreground">%</span>
              </span>
            </ProgressRing>
            <div className="min-w-0 flex-1">
              <p className="section-header">Today</p>
              <p className={cn('mt-1 truncate text-xl font-bold leading-tight',
                pct === 100 ? 'text-emerald-300' : 'text-foreground')}
                style={{ fontFamily: DISPLAY_FONT }}>
                {headline}
              </p>
              <p className="mt-1 truncate text-sm tabular-nums text-muted-foreground">
                {todayScore.earned} of {todayScore.max} points
                {items.length > 0 && <> · {itemsDone}/{items.length} items</>}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 md:w-[300px] md:flex-shrink-0">
            <div className="stat-tile">
              <span className="stat-value flex items-center gap-1.5 text-orange-400">
                <Flame size={18} aria-hidden /> {currentStreak}
                <span className="text-xs font-medium text-muted-foreground">{currentStreak === 1 ? 'day' : 'days'}</span>
              </span>
              <span className="stat-label">Deen streak</span>
            </div>
            <div className="stat-tile">
              <span className="stat-value flex items-center gap-1.5 text-gold">
                <Trophy size={17} aria-hidden /> {longestStreak}
              </span>
              <span className="stat-label">Longest</span>
            </div>
          </div>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          Pray all five (alone counts) and finish every Deen item to keep the streak.
          Jamat earns a bonus point.
        </p>
      </section>

      <div className="page-grid-2 items-start">
        {/* 5 Daily Prayers */}
        <section className="min-w-0" aria-labelledby="deen-prayers">
          <div className="section-row">
            <h2 id="deen-prayers" className="section-header">5 Daily Prayers</h2>
            <span className="badge badge-gold tabular-nums">{prayerPoints}/10</span>
          </div>
          <PrayerTimesBar prayerLogs={prayerLogs} className="mb-3" />
          <div className="nafs-card list-group">
            {PRAYERS.map((p) => (
              <PrayerRow key={p} name={p} status={prayers[p]} onTap={cyclePrayer} />
            ))}
          </div>
          <p className="field-hint px-1">Tap a prayer to cycle: alone (1 pt), in jamat (2 pts), not prayed.</p>
        </section>

        <div className="min-w-0 space-y-4 md:space-y-5">
          {/* Tasbih */}
          <Link href="/tasbih" prefetch
            className="nafs-card nafs-card-interactive flex min-h-[72px] items-center gap-3 p-4">
            <span className="icon-tile icon-tile-gold" aria-hidden><CircleDot size={18} /></span>
            <span className="min-w-0 flex-1">
              <span className="list-row-title block font-semibold">Tasbih</span>
              <span className="list-row-sub block tabular-nums">
                {tasbihToday === null ? ' '
                  : tasbihToday > 0 ? `${formatCount(tasbihToday)} counted today`
                  : 'Dhikr counter with targets and totals'}
              </span>
            </span>
            <ChevronRight size={16} className="flex-shrink-0 text-muted-foreground" aria-hidden />
          </Link>

          {/* Custom deen items */}
          <section className="min-w-0" aria-labelledby="deen-items">
            <div className="section-row">
              <h2 id="deen-items" className="section-header">My Deen items</h2>
              {items.length > 0 && (
                <button type="button" onClick={openAdd}
                  className="btn btn-ghost -my-2 -mr-2 px-3 text-gold">
                  <Plus size={16} aria-hidden /> Add
                </button>
              )}
            </div>

            {items.length === 0 ? (
              <EmptyState
                icon={<Sparkles size={24} />}
                title="No items yet"
                description="Track Quran, dhikr, Tahajjud, Sadaqah or anything else you want to keep up daily."
                action={
                  <button type="button" onClick={openAdd} className="btn btn-gold">
                    <Plus size={16} aria-hidden /> Add item
                  </button>
                }
              />
            ) : (
              <div className="space-y-2">
                {items.map((item, i) => (
                  <DeenItemRow key={`${item.name}-${i}`} item={item}
                    onUpdate={(patch) => updateItem(i, patch)}
                    onRemove={() => removeItem(i)} />
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* History teaser */}
      <HistoryTeaserCard
        days={deenHistory}
        title="Deen history"
        href="/history?tab=deen"
        emoji="🕌"
        accent="gold"
      />

      {/* Add panel */}
      <Sheet open={showAdd} onClose={closeAdd} title="Add Deen item"
        footer={<>
          <button type="button" onClick={closeAdd} className="btn btn-secondary flex-1">Cancel</button>
          <button type="button" onClick={addCustom} disabled={!customName.trim()}
            className="btn btn-gold flex-1">
            Add ({customScore}pt)
          </button>
        </>}>
        <div className="space-y-5">
          {availableSuggestions.length > 0 && (
            <div>
              <p className="field-label">Quick add</p>
              <div className="flex flex-wrap gap-2">
                {availableSuggestions.map((s) => (
                  <button key={s.name} type="button" onClick={() => addSuggested(s)}
                    className="chip min-h-[44px] text-foreground">
                    <span aria-hidden>{s.emoji}</span>
                    <span>{s.name}</span>
                    <span className="text-[11px] font-semibold text-gold">{s.score_weight}pt</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-4">
            <div>
              <p className="field-label">Or create custom</p>
              <div className="flex gap-2">
                <input type="text" value={customEmoji} onChange={(e) => setCustomEmoji(e.target.value)}
                  aria-label="Emoji" maxLength={2}
                  className="log-input w-14 flex-shrink-0 px-0 text-center text-lg" />
                <input type="text" value={customName} onChange={(e) => setCustomName(e.target.value)}
                  placeholder="Item name…" aria-label="Item name" autoCapitalize="sentences"
                  enterKeyHint="done"
                  className="log-input min-w-0 flex-1" />
              </div>
            </div>

            <div>
              <p className="field-label">Type</p>
              <Segmented<ItemType>
                label="Type"
                value={customType}
                onChange={setCustomType}
                className="[&>button]:min-h-[44px]"
                options={[
                  { value: 'boolean', label: 'Yes / No' },
                  { value: 'count', label: 'Counter' },
                ]}
              />
            </div>

            <div>
              <p className="field-label" id="deen-weight">Score weight (how many pts when done)</p>
              <div className="grid grid-cols-5 gap-2" role="group" aria-labelledby="deen-weight">
                {[1, 2, 3, 4, 5].map((w) => (
                  <button key={w} type="button" aria-pressed={customScore === w}
                    onClick={() => setCustomScore(w)}
                    className={cn('pressable flex min-h-[44px] items-center justify-center rounded-xl border text-[15px] font-bold tabular-nums',
                      customScore === w ? 'border-gold/60 bg-gold/20 text-gold' : 'border-white/10 bg-white/5 text-muted-foreground'
                    )}>
                    {w}
                  </button>
                ))}
              </div>
            </div>

            {customType === 'count' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="field-label" htmlFor="deen-target">Target</label>
                  <input id="deen-target" type="number" inputMode="numeric" value={customTarget} min={1}
                    onChange={(e) => setCustomTarget(Number(e.target.value))}
                    className="log-input tabular-nums" />
                </div>
                <div>
                  <label className="field-label" htmlFor="deen-unit">Unit</label>
                  <input id="deen-unit" type="text" value={customUnit}
                    onChange={(e) => setCustomUnit(e.target.value)}
                    placeholder="pages, mins…" autoCapitalize="none" className="log-input" />
                </div>
              </div>
            )}
          </div>
        </div>
      </Sheet>
    </div>
  )
}

const PRAYER_LABELS = ['Tap to mark', 'Prayed alone', 'In jamat']
const PRAYER_TONES = ['', 'bg-emerald-500/10', 'bg-gold/[0.12]']

const PrayerRow = memo(function PrayerRow({ name, status, onTap }: {
  name: string; status: PrayerStatus; onTap: (name: string) => void
}) {
  const Icon = PRAYER_ICONS[name] ?? Star
  return (
    <button type="button" onClick={() => onTap(name)}
      aria-label={`${name}: ${PRAYER_LABELS[status]}, ${status} points. Tap to change.`}
      className={cn('list-row', PRAYER_TONES[status])}>
      <span className={cn('icon-tile',
        status === 2 ? 'icon-tile-gold'
        : status === 1 ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300' : 'text-muted-foreground'
      )} aria-hidden>
        <Icon size={18} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="list-row-title font-semibold">{name}</p>
        <p className="list-row-sub">{PRAYER_LABELS[status]}</p>
      </div>
      <div className="flex flex-shrink-0 gap-1" aria-hidden>
        <span className={cn('h-2.5 w-2.5 rounded-full transition-colors', status >= 1 ? 'bg-emerald-400' : 'bg-white/15')} />
        <span className={cn('h-2.5 w-2.5 rounded-full transition-colors', status >= 2 ? 'bg-gold' : 'bg-white/15')} />
      </div>
      <span className="w-8 flex-shrink-0 text-right text-[13px] font-bold tabular-nums text-foreground" aria-hidden>
        {status}pt
      </span>
    </button>
  )
})

function DeenItemRow({ item, onUpdate, onRemove }: {
  item: DeenItem; onUpdate: (p: Partial<DeenItem>) => void; onRemove: () => void
}) {
  // COUNT
  if (item.type === 'count') {
    const value = item.value ?? 0
    const target = item.target ?? 1
    const reached = value >= target
    return (
      <div className={cn('rounded-2xl border p-3 transition-colors',
        reached ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-white/10 bg-white/[0.04]'
      )}>
        <div className="flex items-center gap-3">
          <span className="w-7 flex-shrink-0 text-center text-xl" aria-hidden>{item.emoji}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold text-foreground">{item.name}</p>
            <p className="truncate text-xs tabular-nums text-muted-foreground">
              {value}/{target} {item.unit} · {item.score_weight}pt{reached && ' · done'}
            </p>
          </div>
          <button type="button" onClick={onRemove} aria-label={`Remove ${item.name}`}
            className="icon-btn -mr-1.5 active:text-red-300">
            <X size={16} aria-hidden />
          </button>
        </div>
        <div className="mt-2 flex items-center gap-3">
          <button type="button" onClick={() => onUpdate({ value: Math.max(0, value - 1) })}
            disabled={value <= 0} aria-label={`Decrease ${item.name}`}
            className="icon-btn icon-btn-solid">
            <Minus size={18} aria-hidden />
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-center text-lg font-bold leading-none tabular-nums text-gold" aria-live="polite">{value}</p>
            {target > 1 && (
              <div className="progress-track mt-2">
                <div className={cn('h-full rounded-full transition-[width] duration-300 ease-out', reached ? 'bg-emerald-400' : 'bg-gold')}
                  style={{ width: `${Math.min(100, (value / target) * 100)}%` }} />
              </div>
            )}
          </div>
          <button type="button" onClick={() => onUpdate({ value: value + 1 })}
            aria-label={`Increase ${item.name}`}
            className="icon-btn icon-btn-solid border-gold/30 bg-gold/10 text-gold">
            <Plus size={18} aria-hidden />
          </button>
        </div>
      </div>
    )
  }

  // BOOLEAN
  const done = item.done ?? false
  return (
    <div className={cn('flex items-center rounded-2xl border pr-1.5 transition-colors',
      done ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-white/10 bg-white/[0.04]'
    )}>
      <button type="button" onClick={() => onUpdate({ done: !done })} aria-pressed={done}
        className="pressable-dim flex min-h-[60px] min-w-0 flex-1 items-center gap-3 rounded-2xl p-3 text-left">
        <span className="w-7 flex-shrink-0 text-center text-xl" aria-hidden>{item.emoji}</span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-[15px] font-semibold', done ? 'text-emerald-300' : 'text-foreground')}>
            {item.name}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {done ? `Done · ${item.score_weight} pt` : `Tap when done · ${item.score_weight} pt`}
          </span>
        </span>
        <span className={cn('flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border-2 transition-colors',
          done ? 'border-emerald-400 bg-emerald-400 text-[#0b1a2b]' : 'border-white/25'
        )} aria-hidden>
          {done && <Check size={14} strokeWidth={3} />}
        </span>
      </button>
      <button type="button" onClick={onRemove} aria-label={`Remove ${item.name}`}
        className="icon-btn active:text-red-300">
        <X size={16} aria-hidden />
      </button>
    </div>
  )
}
