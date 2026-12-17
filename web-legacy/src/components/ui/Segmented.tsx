'use client'

import type { KeyboardEvent, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { haptic } from './haptic'

export interface SegmentedOption<T extends string> {
  value: T
  label: ReactNode
  icon?: ReactNode
  disabled?: boolean
}

interface SegmentedProps<T extends string> {
  value: T
  onChange: (value: T) => void
  options: readonly SegmentedOption<T>[]
  /** Accessible name of the group, e.g. "Range". */
  label: string
  /** Stretch to the container (default) or hug the content. */
  fit?: boolean
  className?: string
}

/**
 * Segmented control / tabs built on the .segmented classes.
 * Arrow keys move between options.
 *
 *   <Segmented label="Range" value={range} onChange={setRange}
 *     options={[{ value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} />
 */
export default function Segmented<T extends string>({
  value, onChange, options, label, fit, className,
}: SegmentedProps<T>) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    const enabled = options.filter((o) => !o.disabled)
    const i = enabled.findIndex((o) => o.value === value)
    if (i === -1 || enabled.length < 2) return
    e.preventDefault()
    const next = enabled[(i + (e.key === 'ArrowRight' ? 1 : enabled.length - 1)) % enabled.length]
    onChange(next.value)
    const buttons = e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    buttons[options.indexOf(next)]?.focus()
  }

  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className={cn('segmented', fit && 'inline-flex', className)}>
      {options.map((o) => {
        const selected = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            disabled={o.disabled}
            onClick={() => {
              if (selected) return
              haptic('light')
              onChange(o.value)
            }}
            className={cn('segmented-item min-w-0', o.disabled && 'opacity-40')}
          >
            {o.icon}
            <span className="truncate">{o.label}</span>
          </button>
        )
      })}
    </div>
  )
}
