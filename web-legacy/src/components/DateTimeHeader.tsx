'use client'

import { useState, useEffect } from 'react'

interface Props {
  showClock?: boolean
  hijriDate?: string
}

export default function DateTimeHeader({ showClock = true, hijriDate }: Props) {
  const [time, setTime] = useState('')
  const [date, setDate] = useState('')

  useEffect(() => {
    function update() {
      const now = new Date()
      // Identical strings are a no-op for React, so ticking every second only
      // re-renders when the minute (or the day) actually changes.
      setTime(now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }))
      setDate(now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))
    }
    update()
    const id = setInterval(update, 1000)
    return () => clearInterval(id)
  }, [])

  return (
    <div className="flex min-h-[44px] items-center justify-between gap-3">
      <div className="min-w-0">
        {/* Reserve the line before the client clock mounts, so nothing shifts. */}
        <p className="min-h-[1.25rem] truncate text-sm text-muted-foreground">{date}</p>
        {hijriDate && <p className="truncate text-xs text-gold">{hijriDate}</p>}
      </div>
      {showClock && (
        <p className="min-h-[2rem] flex-shrink-0 font-display text-2xl font-bold tabular-nums tracking-tight text-foreground"
          aria-label={time ? `Current time ${time}` : undefined}>
          {time}
        </p>
      )}
    </div>
  )
}
