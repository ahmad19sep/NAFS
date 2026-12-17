'use client'

import { memo } from 'react'
import { scoreColor } from '@/lib/utils'

interface Props {
  score: number
  size?: number
  strokeWidth?: number
}

function IdentityScoreRing({ score, size = 160, strokeWidth = 10 }: Props) {
  const radius = (size - strokeWidth) / 2
  const circumference = 2 * Math.PI * radius
  const progress = Math.max(0, Math.min(score / 100, 1))
  const strokeDashoffset = circumference * (1 - progress)

  const color = score >= 80 ? '#34d399' : score >= 60 ? '#fbbf24' : score >= 40 ? '#fb923c' : '#f87171'

  return (
    <div
      className="relative flex max-w-full flex-shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`Identity score ${score} percent`}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden
        style={{ transform: 'rotate(-90deg)' }}
      >
        {/* Background ring */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth={strokeWidth}
        />
        {/* Progress ring */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          style={{ transition: 'stroke-dashoffset 1s cubic-bezier(0.16,1,0.3,1), stroke 0.5s ease' }}
        />
      </svg>

      {/* Center text */}
      <div className="absolute inset-0 flex flex-col items-center justify-center" aria-hidden>
        <span className={`font-display text-4xl font-bold leading-none tabular-nums ${scoreColor(score)}`}>
          {score}%
        </span>
        <span className="mt-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">identity</span>
      </div>
    </div>
  )
}

export default memo(IdentityScoreRing)
