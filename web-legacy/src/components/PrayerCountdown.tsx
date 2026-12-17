'use client'

import { useState, useEffect } from 'react'
import { MoonStar } from 'lucide-react'

interface Props {
  nextPrayerName: string
  nextPrayerTime: string
}

export default function PrayerCountdown({ nextPrayerName, nextPrayerTime }: Props) {
  const [timeLeft, setTimeLeft] = useState('')

  useEffect(() => {
    function compute() {
      const [h, m] = nextPrayerTime.split(':').map(Number)
      const now = new Date()
      const target = new Date()
      target.setHours(h, m, 0, 0)
      if (target <= now) target.setDate(target.getDate() + 1)

      const diff = target.getTime() - now.getTime()
      const hours = Math.floor(diff / 3600000)
      const mins = Math.floor((diff % 3600000) / 60000)
      const secs = Math.floor((diff % 60000) / 1000)
      setTimeLeft(`${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`)
    }
    compute()
    const id = setInterval(compute, 1000)
    return () => clearInterval(id)
  }, [nextPrayerTime])

  return (
    <div className="flex min-h-[64px] items-center gap-3 rounded-2xl border border-primary/40 bg-primary/15 px-4 py-3">
      <span className="icon-tile icon-tile-gold" aria-hidden>
        <MoonStar size={18} />
      </span>
      <div className="min-w-0">
        <p className="truncate text-xs text-muted-foreground">{nextPrayerName} in</p>
        {/* Fixed line height so the row does not jump when the clock mounts. */}
        <p className="min-h-[1.75rem] font-mono text-lg font-bold leading-7 tabular-nums text-gold"
          role="timer" aria-live="off">
          {timeLeft || '--:--:--'}
        </p>
      </div>
    </div>
  )
}
