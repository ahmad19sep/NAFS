import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface ProgressRingProps {
  /** Current value, 0..max. Clamped. */
  value: number
  /** Default 100. */
  max?: number
  /** Outer diameter in px. Default 64. */
  size?: number
  /** Default: size / 10, min 3. */
  strokeWidth?: number
  /** Any CSS colour. Default brand gold. */
  color?: string
  trackColor?: string
  /** Centred content (number, icon). */
  children?: ReactNode
  /** Accessible name. Default "NN%". */
  label?: string
  className?: string
}

/**
 * Circular progress (Apple Fitness style). Pure SVG, works in server and
 * client components; the arc animates when `value` changes.
 *
 *   <ProgressRing value={done} max={total} size={88}><span className="stat-value">{done}</span></ProgressRing>
 */
export default function ProgressRing({
  value, max = 100, size = 64, strokeWidth, color = '#C9A227',
  trackColor = 'rgba(255, 255, 255, 0.1)', children, label, className,
}: ProgressRingProps) {
  const sw = strokeWidth ?? Math.max(3, Math.round(size / 10))
  const r = (size - sw) / 2
  const c = 2 * Math.PI * r
  const ratio = max > 0 && Number.isFinite(value) ? Math.min(1, Math.max(0, value / max)) : 0
  const pct = Math.round(ratio * 100)

  return (
    <div
      role="img"
      aria-label={label ?? `${pct}%`}
      className={cn('relative inline-flex flex-shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={trackColor} strokeWidth={sw} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={sw}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - ratio)}
          style={{
            transition: 'stroke-dashoffset 0.6s var(--ease-out), stroke 0.2s ease',
            opacity: ratio === 0 ? 0 : 1,
          }}
        />
      </svg>
      {children != null && (
        <div className="relative flex min-w-0 flex-col items-center justify-center text-center leading-none">
          {children}
        </div>
      )}
    </div>
  )
}
