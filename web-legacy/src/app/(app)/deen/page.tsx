'use client'

export const dynamic = 'force-dynamic'

import { useState, useEffect, useMemo, useCallback, memo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { cn, todayString } from '@/lib/utils'
import {
  Plus, Minus, X, Flame, Trophy, Check, Moon, Sun, CloudSun, Sunset, Star, Sparkles,
  type LucideIcon,
} from 'lucide-react'
import { PRAYERS, type PrayerStatus } from '@/lib/scoring'
import HistoryTeaserCard from '@/components/HistoryTeaserCard'
import { computeDeenHistory } from '@/lib/history'
import { useDeenEnabled } from '@/hooks/useDeenEnabled'
import Link from 'next/link'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import Sheet from '@/components/ui/Sheet'
import { Skeleton, SkeletonList } from '@/components/ui/Skeleton'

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

export default function DeenPage() {
  const supabase = createClient()
  const today = todayString()
  const deenEnabled = useDeenEnabled()

  const [loading, setLoading] = useState(true)
  const [prayers, setPrayers] = useState<Record<string, PrayerStatus>>(
    PRAYERS.reduce((acc, p) => ({ ...acc, [p]: 0 }), {})
  )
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

  useEffect(() => {
    async function load() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return

      // Past 90 days for heatmap + streak
      const ninetyAgo = new Date()
      ninetyAgo.setDate(ninetyAgo.getDate() - 89)

      // Today's log and the 90-day range are independent — fetch together
      const [{ data }, { data: past }] = await Promise.all([
        supabase.from('prayer_logs')
          .select('*').eq('user_id', user.id).eq('date', today).single(),
        supabase.from('prayer_logs')
          .select('date, fajr, dhuhr, asr, maghrib, isha, extra_prayers')
          .eq('user_id', user.id)
          .gte('date', ninetyAgo.toISOString().split('T')[0])
          .order('date', { ascending: true }),
      ])
      if (data) {
        setPrayers({
          Fajr: (data.fajr ?? 0) as PrayerStatus,
          Dhuhr: (data.dhuhr ?? 0) as PrayerStatus,
          Asr: (data.asr ?? 0) as PrayerStatus,
          Maghrib: (data.maghrib ?? 0) as PrayerStatus,
          Isha: (data.isha ?? 0) as PrayerStatus,
        })
        setItems(data.extra_prayers ?? [])
      }
      setPastLogs(past ?? [])

      // The page is usable now. The Hijri date below is decorative and comes
      // from an external API, so it must never hold the screen back.
      setLoading(false)

      // Hijri date (external API — abort after 5s)
      try {
        const now = new Date()
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 5000)
        const res = await fetch(
          `https://api.aladhan.com/v1/gToH/${now.getDate()}-${now.getMonth() + 1}-${now.getFullYear()}`,
          { signal: ctrl.signal }
        )
        clearTimeout(timer)
        const json = await res.json()
        if (json.data) setHijriDate(`${json.data.hijri.day} ${json.data.hijri.month.en} ${json.data.hijri.year} AH`)
      } catch {
        // Non-fatal — Hijri date is decorative
      }
    }
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function persist(newPrayers: Record<string, PrayerStatus>, newItems: DeenItem[]) {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    await supabase.from('prayer_logs').upsert({
      user_id: user.id, date: today,
      fajr: newPrayers.Fajr, dhuhr: newPrayers.Dhuhr, asr: newPrayers.Asr,
      maghrib: newPrayers.Maghrib, isha: newPrayers.Isha,
      extra_prayers: newItems,
    }, { onConflict: 'user_id,date' })

    // Update local copy of today's log in pastLogs so streak/heatmap updates live
    setPastLogs((prev) => {
      const filtered = prev.filter((l) => l.date !== today)
      return [...filtered, {
        date: today,
        fajr: newPrayers.Fajr, dhuhr: newPrayers.Dhuhr, asr: newPrayers.Asr,
        maghrib: newPrayers.Maghrib, isha: newPrayers.Isha,
        extra_prayers: newItems,
      }].sort((a, b) => a.date.localeCompare(b.date))
    })
  }

  function cyclePrayer(name: string) {
    const next = ((prayers[name] + 1) % 3) as PrayerStatus
    const updated = { ...prayers, [name]: next }
    setPrayers(updated)
    persist(updated, items)
  }

  function updateItem(i: number, patch: Partial<DeenItem>) {
    const updated = [...items]
    updated[i] = { ...updated[i], ...patch }
    setItems(updated)
    persist(prayers, updated)
  }

  function removeItem(i: number) {
    const updated = items.filter((_, j) => j !== i)
    setItems(updated)
    persist(prayers, updated)
  }

  function addSuggested(s: typeof SUGGESTED[0]) {
    if (items.find((x) => x.name === s.name)) return
    const newItem: DeenItem = { ...s,
      ...(s.type === 'count' ? { value: 0 } : { done: false }),
    }
    const updated = [...items, newItem]
    setItems(updated)
    persist(prayers, updated)
  }

  function addCustom() {
    if (!customName.trim()) return
    const newItem: DeenItem = {
      name: customName.trim(), emoji: customEmoji, type: customType,
      score_weight: customScore,
      ...(customType === 'count' ? { value: 0, target: customTarget, unit: customUnit } : { done: false }),
    }
    const updated = [...items, newItem]
    setItems(updated)
    persist(prayers, updated)
    setCustomName(''); setCustomEmoji('✨'); setCustomType('boolean'); setCustomScore(1); setCustomTarget(1); setCustomUnit('')
    setShowAdd(false)
  }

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
      <Skeleton className="h-[188px] w-full rounded-2xl" />
      <Skeleton className="h-[76px] w-full rounded-2xl" />
      <div className="page-grid-2 items-start">
        <SkeletonList rows={5} />
        <SkeletonList rows={3} />
      </div>
    </div>
  )

  const tone =
    todayScore.pct === 100 ? 'text-emerald-400'
    : todayScore.pct >= 70 ? 'text-gold'
    : todayScore.pct >= 40 ? 'text-orange-400' : 'text-muted-foreground'
  const prayerPoints = PRAYERS.reduce((s, p) => s + prayers[p], 0)

  return (
    <div className="page-shell page-stack">
      {/* Hijri date arrives late from an external API — its line is reserved */}
      <PageHeader title="Deen" subtitle={hijriDate || ' '} />

      {/* Today + streak */}
      <section className="nafs-card-gold p-5" aria-label="Today's Deen score">
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="section-header">Today</p>
            <p className="mt-1.5 text-sm tabular-nums text-muted-foreground">
              {todayScore.earned}/{todayScore.max} points today
            </p>
          </div>
          <p className={cn('font-bold leading-none tabular-nums text-[40px]', tone)}
            style={{ fontFamily: 'var(--font-display), var(--font-inter), system-ui, sans-serif' }}>
            {todayScore.pct}<span className="text-xl">%</span>
          </p>
        </div>
        {/* Daily progress bar */}
        <div className="progress-track mt-3 h-2" role="progressbar"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={todayScore.pct}>
          <div className={cn('h-full rounded-full transition-[width] duration-300 ease-out',
            todayScore.pct === 100 ? 'bg-emerald-400'
            : todayScore.pct >= 70 ? 'bg-gold'
            : 'bg-orange-400'
          )} style={{ width: `${todayScore.pct}%` }} />
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="stat-tile">
            <span className="stat-value flex items-center gap-1.5 text-orange-400">
              <Flame size={18} aria-hidden /> {currentStreak}
              <span className="text-xs font-medium text-muted-foreground">days</span>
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
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          Pray all 5 (alone is OK) + complete every deen item → streak continues.
          Jamat is a bonus. Miss a prayer or task → streak resets.
        </p>
      </section>

      {/* History teaser */}
      <HistoryTeaserCard
        days={deenHistory}
        title="Deen history"
        href="/history?tab=deen"
        emoji="🕌"
        accent="gold"
      />

      <div className="page-grid-2 items-start">
        {/* 5 Daily Prayers */}
        <section className="min-w-0" aria-labelledby="deen-prayers">
          <div className="section-row">
            <h2 id="deen-prayers" className="section-header">5 Daily Prayers</h2>
            <span className="badge badge-gold tabular-nums">{prayerPoints}/10</span>
          </div>
          <div className="nafs-card list-group">
            {PRAYERS.map((p) => (
              <PrayerRow key={p} name={p} status={prayers[p]} onTap={cyclePrayer} />
            ))}
          </div>
          <p className="field-hint px-1">1 pt alone · 2 pts in jamat</p>
        </section>

        {/* Custom deen items */}
        <section className="min-w-0" aria-labelledby="deen-items">
          <div className="section-row">
            <h2 id="deen-items" className="section-header">My Deen items</h2>
            <button type="button" onClick={() => setShowAdd(true)}
              className="btn btn-ghost btn-sm -mr-2 text-gold">
              <Plus size={15} aria-hidden /> Add
            </button>
          </div>

          {items.length === 0 ? (
            <EmptyState
              icon={<Sparkles size={24} />}
              title="No items yet"
              description="Tap Add to track Quran, Dhikr, Tahajjud, Sadaqah, etc."
              action={
                <button type="button" onClick={() => setShowAdd(true)} className="btn btn-gold">
                  <Plus size={16} aria-hidden /> Add item
                </button>
              }
            />
          ) : (
            <div className="space-y-2">
              {items.map((item, i) => (
                <DeenItemRow key={i} item={item}
                  onUpdate={(patch) => updateItem(i, patch)}
                  onRemove={() => removeItem(i)} />
              ))}
            </div>
          )}
        </section>
      </div>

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
              <p className="field-label" id="deen-type">Type</p>
              <div className="segmented" role="tablist" aria-labelledby="deen-type">
                {(['boolean', 'count'] as const).map((t) => (
                  <button key={t} type="button" role="tab" aria-selected={customType === t}
                    onClick={() => setCustomType(t)}
                    className="segmented-item min-h-[44px]">
                    {t === 'boolean' ? 'Yes / No' : 'Counter'}
                  </button>
                ))}
              </div>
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
