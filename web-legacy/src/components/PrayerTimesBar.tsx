'use client'

import { useState, useEffect } from 'react'
import { cn } from '@/lib/utils'

interface PrayerTime { name: string; time: string }

interface Props {
  prayerLogs: Record<string, boolean>
}

const PRAYER_ICONS: Record<string, string> = {
  Fajr: '🌙', Dhuhr: '☀️', Asr: '🌤️', Maghrib: '🌅', Isha: '⭐'
}

const PRAYER_NAMES = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha']

export default function PrayerTimesBar({ prayerLogs }: Props) {
  const [prayers, setPrayers] = useState<PrayerTime[]>(
    PRAYER_NAMES.map((name) => ({ name, time: '--:--' })),
  )
  const [nextPrayerName, setNextPrayerName] = useState('')
  const [countdown, setCountdown] = useState('')
  const [hijri, setHijri] = useState('')

  useEffect(() => {
    if (!navigator.geolocation) return
    // The timer is started from inside an async callback, so it is tracked
    // here and cleared on unmount (it used to keep ticking after navigation).
    let cancelled = false
    let timer: ReturnType<typeof setInterval> | undefined

    navigator.geolocation.getCurrentPosition(async (pos) => {
      try {
        const now = new Date()
        const res = await fetch(
          `https://api.aladhan.com/v1/timings/${now.getDate()}-${now.getMonth() + 1}-${now.getFullYear()}?latitude=${pos.coords.latitude}&longitude=${pos.coords.longitude}&method=2`
        )
        const json = await res.json()
        if (cancelled || !json.data) return

        const t = json.data.timings
        const h = json.data.date.hijri
        setHijri(`${h.day} ${h.month.en} ${h.year} AH`)

        const times: string[] = [t.Fajr, t.Dhuhr, t.Asr, t.Maghrib, t.Isha]
        setPrayers(PRAYER_NAMES.map((name, i) => ({ name, time: times[i] })))

        // Start countdown to next prayer
        const updateCountdown = () => {
          const n = new Date()
          for (let i = 0; i < PRAYER_NAMES.length; i++) {
            const [hh0, mm0] = times[i].split(':').map(Number)
            const target = new Date()
            target.setHours(hh0, mm0, 0, 0)
            if (target > n) {
              setNextPrayerName(PRAYER_NAMES[i])
              const diff = target.getTime() - n.getTime()
              const hh = Math.floor(diff / 3600000)
              const mm = Math.floor((diff % 3600000) / 60000)
              const ss = Math.floor((diff % 60000) / 1000)
              setCountdown(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`)
              return
            }
          }
          setNextPrayerName('Fajr (tomorrow)')
        }
        updateCountdown()
        timer = setInterval(updateCountdown, 1000)
      } catch {}
    }, () => {})

    return () => {
      cancelled = true
      if (timer) clearInterval(timer)
    }
  }, [])

  return (
    <div className="space-y-3">
      {/* Hijri + countdown. Fixed height so the row does not jump when the
          times arrive. */}
      <div className="flex min-h-[32px] items-center justify-between gap-3">
        <p className="min-w-0 truncate text-xs text-gold">{hijri}</p>
        {nextPrayerName && (
          <div className="flex flex-shrink-0 items-center gap-2 rounded-full border border-primary/40 bg-primary/15 px-3 py-1">
            <span className="text-xs text-muted-foreground">{nextPrayerName}</span>
            <span className="font-mono text-sm font-bold tabular-nums text-gold">{countdown}</span>
          </div>
        )}
      </div>

      {/* Prayer time row */}
      <ul className="grid grid-cols-5 gap-1.5 sm:gap-2">
        {prayers.map((p) => {
          const done = prayerLogs[p.name] ?? false
          return (
            <li key={p.name}
              aria-label={`${p.name}${p.time !== '--:--' ? ` at ${p.time}` : ''}${done ? ', prayed' : ''}`}
              className={cn(
                'flex min-w-0 flex-col items-center gap-1 rounded-xl border px-1 py-2.5 transition-colors',
                done
                  ? 'border-emerald-400/50 bg-emerald-400/15'
                  : 'border-white/10 bg-white/5'
              )}>
              <span className="text-base leading-none" aria-hidden>{PRAYER_ICONS[p.name]}</span>
              <p className="max-w-full truncate text-[11px] font-medium text-foreground">{p.name}</p>
              <p className="text-[11px] tabular-nums text-muted-foreground">{p.time}</p>
              {/* Always rendered so a logged prayer does not change the tile height. */}
              <span aria-hidden
                className={cn('h-1.5 w-1.5 rounded-full', done ? 'bg-emerald-400' : 'bg-transparent')} />
            </li>
          )
        })}
      </ul>
    </div>
  )
}
