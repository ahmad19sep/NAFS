'use client'

import { useState, useEffect } from 'react'
import { MoonStar } from 'lucide-react'
import { cn } from '@/lib/utils'

interface Props {
  nextPrayerName: string
  /** "HH:MM" (24h). If that time has passed today it is taken as tomorrow's. */
  nextPrayerTime: string
  /** Drop the card chrome to embed the countdown in another card. */
  bare?: boolean
  className?: string
}

const pad = (n: number) => String(n).padStart(2, '0')

function remaining(time: string): { clock: string; spoken: string } | null {
  const [h, m] = time.split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null
  const now = new Date()
  const target = new Date()
  target.setHours(h, m, 0, 0)
  if (target <= now) target.setDate(target.getDate() + 1)

  const diff = target.getTime() - now.getTime()
  const hours = Math.floor(diff / 3600000)
  const mins = Math.floor((diff % 3600000) / 60000)
  const secs = Math.floor((diff % 60000) / 1000)
  return {
    clock: `${pad(hours)}:${pad(mins)}:${pad(secs)}`,
    spoken: hours > 0 ? `${hours} hours ${mins} minutes` : `${mins} minutes`,
  }
}

/** Live countdown to the next prayer. Ticks only while the page is visible. */
export default function PrayerCountdown({ nextPrayerName, nextPrayerTime, bare, className }: Props) {
  // Empty until mounted: the clock depends on the device time, so it must not
  // be part of the server render.
  const [left, setLeft] = useState<{ clock: string; spoken: string } | null>(null)

  useEffect(() => {
    let id: ReturnType<typeof setInterval> | undefined
    const tick = () => setLeft(remaining(nextPrayerTime))
    const start = () => {
      if (id) clearInterval(id)
      id = undefined
      if (document.visibilityState === 'hidden') return
      tick()
      id = setInterval(tick, 1000)
    }
    start()
    document.addEventListener('visibilitychange', start)
    return () => {
      if (id) clearInterval(id)
      document.removeEventListener('visibilitychange', start)
    }
  }, [nextPrayerTime])

  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-3',
        !bare && 'min-h-[64px] rounded-2xl border border-primary/40 bg-primary/15 px-4 py-3',
        className,
      )}
    >
      <span className="icon-tile icon-tile-gold" aria-hidden>
        <MoonStar size={18} />
      </span>
      <div className="min-w-0">
        <p className="truncate text-xs leading-snug text-muted-foreground">
          <span className="font-semibold text-foreground">{nextPrayerName}</span> in
        </p>
        {/* Fixed line height so the row does not jump when the clock mounts. */}
        <p
          className="min-h-[1.75rem] text-xl font-bold leading-7 tabular-nums text-gold"
          style={{ fontFamily: 'var(--font-display), var(--font-inter), system-ui, sans-serif' }}
          role="timer"
          aria-live="off"
          aria-label={left ? `${nextPrayerName} in ${left.spoken}` : undefined}
        >
          {left?.clock ?? '--:--:--'}
        </p>
      </div>
    </div>
  )
}
