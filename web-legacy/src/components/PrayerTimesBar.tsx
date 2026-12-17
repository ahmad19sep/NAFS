'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check, CloudSun, LocateFixed, MapPin, Moon, RefreshCw, Star, Sun, Sunset, type LucideIcon,
} from 'lucide-react'
import { cn, todayString } from '@/lib/utils'
import PrayerCountdown from '@/components/PrayerCountdown'
import { toast } from '@/components/ui/Toast'

interface Props {
  /** Prayer name -> prayed today. */
  prayerLogs: Record<string, boolean>
  className?: string
}

const PRAYER_NAMES = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'] as const
const PRAYER_ICONS: Record<string, LucideIcon> = {
  Fajr: Moon, Dhuhr: Sun, Asr: CloudSun, Maghrib: Sunset, Isha: Star,
}

/** Last known location (rounded to about 1 km) and the times fetched for it. */
const STORAGE_KEY = 'nafs:prayer-times'
interface Saved { lat: number; lng: number; date: string; times: string[] }

type Status = 'init' | 'idle' | 'loading' | 'ready' | 'denied' | 'error'

const isTime = (t: unknown): t is string => typeof t === 'string' && /^\d{2}:\d{2}$/.test(t)

function readSaved(): Saved | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const s = JSON.parse(raw) as Partial<Saved> | null
    if (!s || typeof s.lat !== 'number' || typeof s.lng !== 'number') return null
    if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng)) return null
    const times = Array.isArray(s.times) && s.times.length === 5 && s.times.every(isTime) ? s.times : []
    return { lat: s.lat, lng: s.lng, date: typeof s.date === 'string' ? s.date : '', times }
  } catch {
    return null
  }
}

function writeSaved(saved: Saved) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
  } catch {
    /* storage unavailable: the times still show for this visit */
  }
}

function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

/**
 * Today's five prayer times with a countdown to the next one.
 *
 * Location is asked for only when the user taps "Turn on"; after that the
 * rounded coordinates are remembered on the device, so later visits load the
 * times without another permission prompt.
 */
export default function PrayerTimesBar({ prayerLogs, className }: Props) {
  const [status, setStatus] = useState<Status>('init')
  const [times, setTimes] = useState<string[]>([])
  // Minutes since midnight; refreshed exactly when the next prayer starts.
  const [nowMin, setNowMin] = useState(0)
  const reqRef = useRef(0)
  // True while the user's own "update location" request is running.
  const [locating, setLocating] = useState(false)
  const timesRef = useRef<string[]>([])
  useEffect(() => { timesRef.current = times }, [times])

  const fetchTimes = useCallback(async (lat: number, lng: number, fallback: string[], notify = false) => {
    const req = ++reqRef.current
    if (fallback.length === 5) {
      // Yesterday's times are within a minute or two: show them while loading.
      setTimes(fallback)
      setStatus('ready')
    } else {
      setStatus('loading')
    }
    const ctrl = new AbortController()
    const timeout = setTimeout(() => ctrl.abort(), 8000)
    try {
      const now = new Date()
      const res = await fetch(
        `https://api.aladhan.com/v1/timings/${now.getDate()}-${now.getMonth() + 1}-${now.getFullYear()}?latitude=${lat}&longitude=${lng}&method=2`,
        { signal: ctrl.signal },
      )
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const json = await res.json()
      const t = json?.data?.timings
      const next = PRAYER_NAMES.map((name) => String(t?.[name] ?? '').slice(0, 5))
      if (!next.every(isTime)) throw new Error('Unexpected response')
      if (req !== reqRef.current) return
      setTimes(next)
      setStatus('ready')
      writeSaved({ lat, lng, date: todayString(), times: next })
      if (notify) toast.success('Prayer times updated')
    } catch {
      if (req !== reqRef.current) return
      if (fallback.length !== 5) setStatus('error')
      else if (notify) toast.error('Could not update prayer times')
    } finally {
      clearTimeout(timeout)
      if (notify && req === reqRef.current) setLocating(false)
    }
  }, [])

  const locate = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatus('error')
      return
    }
    const req = ++reqRef.current
    const had = timesRef.current.length === 5
    setLocating(true)
    setStatus((s) => (s === 'ready' ? s : 'loading'))
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (req !== reqRef.current) return
        const lat = Math.round(pos.coords.latitude * 100) / 100
        const lng = Math.round(pos.coords.longitude * 100) / 100
        // Keep the times already on screen while the new ones load.
        void fetchTimes(lat, lng, had ? timesRef.current : [], true)
      },
      (err) => {
        if (req !== reqRef.current) return
        setLocating(false)
        const denied = err.code === err.PERMISSION_DENIED
        // Keep showing saved times if we have them; only the update failed.
        if (had) {
          toast.error(denied ? 'Location is blocked' : 'Could not get your location', {
            description: denied ? 'Allow location for NAFS in your device settings.' : undefined,
          })
        }
        setStatus((s) => (s === 'ready' ? s : denied ? 'denied' : 'error'))
      },
      { timeout: 10000, maximumAge: 60 * 60 * 1000 },
    )
  }, [fetchTimes])

  /** Use what is saved on the device; never prompts. */
  const restore = useCallback(() => {
    const saved = readSaved()
    const now = new Date()
    setNowMin(now.getHours() * 60 + now.getMinutes())
    if (!saved) {
      // Never replace a request that is in flight, or its result, with the prompt.
      setStatus((s) => (s === 'init' ? 'idle' : s))
      return
    }
    if (saved.date === todayString() && saved.times.length === 5) {
      setTimes(saved.times)
      setStatus('ready')
      return
    }
    setLocating(false)
    void fetchTimes(saved.lat, saved.lng, saved.times)
  }, [fetchTimes])

  useEffect(() => {
    restore()
    // Coming back to the app: the day or the next prayer may have changed.
    const onVisible = () => {
      if (document.visibilityState === 'visible') restore()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      // A plain request counter, not a DOM node: bumping it drops late responses.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      reqRef.current++
    }
  }, [restore])

  // Index of the next prayer; after Isha it is tomorrow's Fajr.
  const upcoming = times.findIndex((t) => minutesOf(t) > nowMin)
  const nextIndex = times.length === 5 ? (upcoming === -1 ? 0 : upcoming) : -1

  // Wake up when the next prayer begins (or at midnight) to move the marker.
  useEffect(() => {
    if (times.length !== 5) return
    const now = new Date()
    const target = new Date()
    if (upcoming === -1) {
      target.setHours(24, 0, 0, 200)
    } else {
      const [h, m] = times[upcoming].split(':').map(Number)
      target.setHours(h, m, 0, 200)
    }
    const wait = Math.max(1000, target.getTime() - now.getTime())
    // restore() re-reads the clock and, after midnight, fetches the new day.
    const id = setTimeout(restore, wait)
    return () => clearTimeout(id)
  }, [times, upcoming, nowMin, restore])

  if (status === 'idle' || status === 'denied' || status === 'error') {
    const denied = status === 'denied'
    return (
      <div className={cn('nafs-card flex items-center gap-3 p-4', className)}>
        <span className="icon-tile" aria-hidden><MapPin size={18} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-medium leading-snug text-foreground">
            {status === 'idle' ? 'Prayer times' : denied ? 'Location is blocked' : 'Could not load prayer times'}
          </p>
          <p className="text-xs leading-snug text-muted-foreground" role={status === 'idle' ? undefined : 'alert'}>
            {status === 'idle'
              ? 'Use your location to show today’s times and a countdown.'
              : denied
                ? 'Allow location for NAFS in your device settings, then try again.'
                : 'Check your connection and try again.'}
          </p>
        </div>
        <button type="button" onClick={locate} className="btn btn-secondary flex-shrink-0">
          {status === 'idle' ? 'Turn on' : <><RefreshCw size={15} aria-hidden /> Retry</>}
        </button>
      </div>
    )
  }

  const loading = status !== 'ready'

  return (
    <div className={cn('nafs-card p-4', className)} aria-busy={loading}>
      {/* Fixed height so nothing jumps when the times arrive. */}
      <div className="flex min-h-[48px] items-center justify-between gap-2">
        {loading ? (
          <div className="flex items-center gap-3" aria-hidden>
            <div className="skeleton h-10 w-10 rounded-xl" />
            <div className="space-y-2">
              <div className="skeleton h-3 w-16" />
              <div className="skeleton h-5 w-24" />
            </div>
          </div>
        ) : (
          <PrayerCountdown bare nextPrayerName={PRAYER_NAMES[nextIndex]} nextPrayerTime={times[nextIndex]} />
        )}
        <button type="button" onClick={locate} disabled={loading || locating} aria-busy={locating}
          aria-label="Update location for prayer times" className="icon-btn -mr-2">
          <LocateFixed size={18} aria-hidden className={cn(locating && 'motion-safe:animate-pulse')} />
        </button>
      </div>

      <ul className="mt-3 grid grid-cols-5 gap-1.5 sm:gap-2">
        {PRAYER_NAMES.map((name, i) => {
          const Icon = PRAYER_ICONS[name]
          const done = prayerLogs[name] ?? false
          const isNext = !loading && i === nextIndex
          const time = times[i]
          return (
            <li key={name}
              aria-label={`${name}${time ? ` at ${time}` : ''}${done ? ', prayed' : ''}${isNext ? ', next' : ''}`}
              aria-current={isNext ? 'time' : undefined}
              className={cn(
                'flex min-w-0 flex-col items-center gap-1 rounded-xl border px-0.5 py-2.5 transition-colors duration-200',
                done ? 'border-emerald-400/30 bg-emerald-400/10'
                : isNext ? 'border-gold/45 bg-gold/10'
                : 'border-white/[0.07] bg-white/[0.04]',
              )}>
              <span aria-hidden className={cn('flex h-5 items-center',
                done ? 'text-emerald-300' : isNext ? 'text-gold' : 'text-muted-foreground')}>
                {done ? <Check size={16} strokeWidth={3} /> : <Icon size={16} />}
              </span>
              <span className="max-w-full truncate text-[11px] font-semibold leading-tight text-foreground">{name}</span>
              {time
                ? <span className="text-[11px] leading-tight tabular-nums text-muted-foreground">{time}</span>
                : <span aria-hidden className="skeleton my-0.5 h-2.5 w-7" />}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
