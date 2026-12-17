/**
 * Tasbih data: the preset adhkar and the on-device counter store.
 *
 * Everything lives in localStorage under "nafs:tasbih" (no backend). All
 * access is SSR-safe and wrapped in try/catch; call `loadTasbih` from an
 * effect, never during render.
 */

export interface Dhikr {
  id: string
  /** Transliteration, used as the display name. */
  name: string
  /** Empty for the free counter. */
  arabic: string
  meaning: string
  defaultTarget: number
}

export const ADHKAR: readonly Dhikr[] = [
  {
    id: 'subhanallah',
    name: 'SubhanAllah',
    arabic: 'سُبْحَانَ اللَّهِ',
    meaning: 'Glory be to Allah',
    defaultTarget: 33,
  },
  {
    id: 'alhamdulillah',
    name: 'Alhamdulillah',
    arabic: 'الْحَمْدُ لِلَّهِ',
    meaning: 'All praise is due to Allah',
    defaultTarget: 33,
  },
  {
    id: 'allahuakbar',
    name: 'Allahu Akbar',
    arabic: 'اللَّهُ أَكْبَرُ',
    meaning: 'Allah is the Greatest',
    defaultTarget: 33,
  },
  {
    id: 'tahlil',
    name: 'La ilaha illa Allah',
    arabic: 'لَا إِلَٰهَ إِلَّا اللَّهُ',
    meaning: 'There is no god but Allah',
    defaultTarget: 100,
  },
  {
    id: 'istighfar',
    name: 'Astaghfirullah',
    arabic: 'أَسْتَغْفِرُ اللَّهَ',
    meaning: 'I seek forgiveness from Allah',
    defaultTarget: 100,
  },
  {
    id: 'tasbih-hamd',
    name: 'SubhanAllahi wa bihamdihi',
    arabic: 'سُبْحَانَ اللَّهِ وَبِحَمْدِهِ',
    meaning: 'Glory and praise be to Allah',
    defaultTarget: 100,
  },
  {
    id: 'tasbih-azim',
    name: 'SubhanAllahi wa bihamdihi, SubhanAllahil Azim',
    arabic: 'سُبْحَانَ اللَّهِ وَبِحَمْدِهِ، سُبْحَانَ اللَّهِ الْعَظِيمِ',
    meaning: 'Glory and praise be to Allah; glory be to Allah, the Most Great',
    defaultTarget: 100,
  },
  {
    id: 'hawqala',
    name: 'La hawla wa la quwwata illa billah',
    arabic: 'لَا حَوْلَ وَلَا قُوَّةَ إِلَّا بِاللَّهِ',
    meaning: 'There is no might and no power except with Allah',
    defaultTarget: 100,
  },
  {
    id: 'salawat',
    name: 'Allahumma salli ala Muhammad',
    arabic: 'اللَّهُمَّ صَلِّ عَلَىٰ مُحَمَّدٍ',
    meaning: 'O Allah, send blessings upon Muhammad',
    defaultTarget: 100,
  },
  {
    id: 'free',
    name: 'Free count',
    arabic: '',
    meaning: 'Count anything, with no fixed phrase',
    defaultTarget: 100,
  },
]

export const PRESET_TARGETS = [33, 99, 100] as const
export const MAX_TARGET = 99999

export const TASBIH_KEY = 'nafs:tasbih'
/** Days of per-day totals kept on the device. */
const KEEP_DAYS = 120

type Counts = Record<string, number>

export interface TasbihStore {
  v: 1
  activeId: string
  /** Target per dhikr id; falls back to the preset default. */
  targets: Counts
  /** Running count of the current session per dhikr id. */
  counts: Counts
  /** The day `counts` belongs to. A new day starts every counter at 0. */
  countsDate: string
  /** date (YYYY-MM-DD) -> dhikr id -> count */
  daily: Record<string, Counts>
  lifetime: Counts
}

export function emptyStore(today = ''): TasbihStore {
  return {
    v: 1, activeId: ADHKAR[0].id, targets: {}, counts: {}, countsDate: today, daily: {}, lifetime: {},
  }
}

export function getDhikr(id: string): Dhikr {
  return ADHKAR.find((d) => d.id === id) ?? ADHKAR[0]
}

export function targetFor(store: TasbihStore, id: string): number {
  const t = store.targets[id]
  return t && t >= 1 ? t : getDhikr(id).defaultTarget
}

/** Local calendar date shifted by `days`, as YYYY-MM-DD. */
export function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const dt = new Date(y, (m || 1) - 1, (d || 1) + days)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

function cleanCounts(raw: unknown, max = Number.MAX_SAFE_INTEGER): Counts {
  const out: Counts = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = Math.min(max, Math.floor(v))
  }
  return out
}

/** Read and sanitise the store. Returns a fresh store on the server or on any error. */
export function loadTasbih(today: string): TasbihStore {
  const fresh = emptyStore(today)
  if (typeof window === 'undefined') return fresh
  try {
    const raw = window.localStorage.getItem(TASBIH_KEY)
    if (!raw) return fresh
    const p = JSON.parse(raw) as Partial<TasbihStore> | null
    if (!p || typeof p !== 'object') return fresh

    const cutoff = shiftDate(today, -KEEP_DAYS)
    const daily: Record<string, Counts> = {}
    if (p.daily && typeof p.daily === 'object') {
      for (const [date, counts] of Object.entries(p.daily)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < cutoff) continue
        const c = cleanCounts(counts)
        if (Object.keys(c).length > 0) daily[date] = c
      }
    }
    const sameDay = p.countsDate === today
    return {
      v: 1,
      activeId: typeof p.activeId === 'string' && ADHKAR.some((d) => d.id === p.activeId) ? p.activeId : fresh.activeId,
      targets: cleanCounts(p.targets, MAX_TARGET),
      counts: sameDay ? cleanCounts(p.counts) : {},
      countsDate: today,
      daily,
      lifetime: cleanCounts(p.lifetime),
    }
  } catch {
    return fresh
  }
}

/** True when a saved store can be read back from this device. */
export function hasTasbihData(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(TASBIH_KEY) !== null
  } catch {
    return false
  }
}

export function saveTasbih(store: TasbihStore): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(TASBIH_KEY, JSON.stringify(store))
  } catch {
    /* private mode or quota: the counter still works for this visit */
  }
}

/** Session counters belong to one day; entering a new day clears them. */
function onDay(store: TasbihStore, today: string): TasbihStore {
  return store.countsDate === today ? store : { ...store, counts: {}, countsDate: today }
}

export function increment(prev: TasbihStore, id: string, today: string): TasbihStore {
  const s = onDay(prev, today)
  const day = s.daily[today] ?? {}
  return {
    ...s,
    counts: { ...s.counts, [id]: (s.counts[id] ?? 0) + 1 },
    daily: { ...s.daily, [today]: { ...day, [id]: (day[id] ?? 0) + 1 } },
    lifetime: { ...s.lifetime, [id]: (s.lifetime[id] ?? 0) + 1 },
  }
}

/** Takes back the last count, from the session and from both totals. */
export function decrement(prev: TasbihStore, id: string, today: string): TasbihStore {
  const s = onDay(prev, today)
  if ((s.counts[id] ?? 0) <= 0) return s
  const day = s.daily[today] ?? {}
  return {
    ...s,
    counts: { ...s.counts, [id]: s.counts[id] - 1 },
    daily: { ...s.daily, [today]: { ...day, [id]: Math.max(0, (day[id] ?? 0) - 1) } },
    lifetime: { ...s.lifetime, [id]: Math.max(0, (s.lifetime[id] ?? 0) - 1) },
  }
}

const sum = (c: Counts | undefined) => (c ? Object.values(c).reduce((a, b) => a + b, 0) : 0)

export function dayTotal(store: TasbihStore, date: string): number {
  return sum(store.daily[date])
}

/** Total over the 7 days ending on `today`. */
export function weekTotal(store: TasbihStore, today: string): number {
  let total = 0
  for (let i = 0; i < 7; i++) total += dayTotal(store, shiftDate(today, -i))
  return total
}

export function lifetimeTotal(store: TasbihStore): number {
  return sum(store.lifetime)
}

/** Fixed locale so the grouping is the same everywhere. */
export function formatCount(n: number): string {
  return n.toLocaleString('en-US')
}
