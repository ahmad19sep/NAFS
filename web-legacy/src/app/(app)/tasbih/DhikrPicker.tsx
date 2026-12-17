'use client'

import { useState } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import Segmented from '@/components/ui/Segmented'
import {
  ADHKAR, MAX_TARGET, PRESET_TARGETS, dayTotal, formatCount, lifetimeTotal, targetFor, weekTotal,
  type TasbihStore,
} from './store'

type TargetMode = '33' | '99' | '100' | 'custom'

interface DhikrPickerProps {
  store: TasbihStore
  /** Local date, YYYY-MM-DD. */
  today: string
  onSelect: (id: string) => void
  onTarget: (target: number) => void
  /** Prefix for element ids, so two pickers can exist in one document. */
  idPrefix: string
}

/**
 * Target, totals and the list of adhkar. Shown in a sheet on phones and as a
 * side panel on desktop. Mount it with `key={store.activeId}` so the custom
 * target field follows the active dhikr.
 */
export default function DhikrPicker({ store, today, onSelect, onTarget, idPrefix }: DhikrPickerProps) {
  const activeId = store.activeId
  const target = targetFor(store, activeId)
  const isPreset = (PRESET_TARGETS as readonly number[]).includes(target)

  const [customOpen, setCustomOpen] = useState(false)
  const [customText, setCustomText] = useState(String(target))
  const mode: TargetMode = customOpen || !isPreset ? 'custom' : (String(target) as TargetMode)

  const todayByDhikr = store.daily[today] ?? {}

  return (
    <div className="space-y-5">
      <div>
        <p className="field-label">Target</p>
        <Segmented<TargetMode>
          label="Target"
          value={mode}
          className="[&>button]:min-h-[44px]"
          onChange={(v) => {
            if (v === 'custom') {
              setCustomText(String(target))
              setCustomOpen(true)
            } else {
              setCustomOpen(false)
              onTarget(Number(v))
            }
          }}
          options={[
            { value: '33', label: '33' },
            { value: '99', label: '99' },
            { value: '100', label: '100' },
            { value: 'custom', label: 'Custom' },
          ]}
        />
        {mode === 'custom' && (
          <div className="mt-3">
            <label className="field-label" htmlFor={`${idPrefix}-custom-target`}>Custom target</label>
            <input
              id={`${idPrefix}-custom-target`}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="off"
              enterKeyHint="done"
              maxLength={5}
              value={customText}
              onChange={(e) => {
                const text = e.target.value.replace(/\D/g, '').slice(0, 5)
                setCustomText(text)
                const n = Number(text)
                if (text && n >= 1 && n <= MAX_TARGET) onTarget(n)
              }}
              onBlur={() => setCustomText(String(target))}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
              className="log-input tabular-nums"
            />
            <p className="field-hint">Any number from 1 to {formatCount(MAX_TARGET)}.</p>
          </div>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="stat-tile">
          <span className="stat-value text-gold">{formatCount(dayTotal(store, today))}</span>
          <span className="stat-label">Today</span>
        </div>
        <div className="stat-tile">
          <span className="stat-value">{formatCount(weekTotal(store, today))}</span>
          <span className="stat-label">7 days</span>
        </div>
        <div className="stat-tile">
          <span className="stat-value">{formatCount(lifetimeTotal(store))}</span>
          <span className="stat-label">All time</span>
        </div>
      </div>

      <div>
        <p className="field-label" id={`${idPrefix}-adhkar`}>Dhikr</p>
        <ul className="surface-inset list-group" aria-labelledby={`${idPrefix}-adhkar`}>
          {ADHKAR.map((d) => {
            const active = d.id === activeId
            return (
              <li key={d.id}>
                <button
                  type="button"
                  onClick={() => onSelect(d.id)}
                  aria-current={active ? 'true' : undefined}
                  className={cn('list-row items-start', active && 'bg-gold/[0.08]')}
                >
                  <span className="min-w-0 flex-1">
                    <span className={cn('block text-[15px] font-medium leading-snug', active ? 'text-gold' : 'text-foreground')}>
                      {d.name}
                    </span>
                    {d.arabic && (
                      <span lang="ar" className="arabic mt-1 block text-right text-xl leading-[1.9] text-foreground/90">
                        {d.arabic}
                      </span>
                    )}
                    <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{d.meaning}</span>
                    <span className="mt-1.5 block text-[11px] tabular-nums leading-none text-muted-foreground/80">
                      Today {formatCount(todayByDhikr[d.id] ?? 0)} · All time {formatCount(store.lifetime[d.id] ?? 0)}
                    </span>
                  </span>
                  <span
                    aria-hidden
                    className={cn(
                      'mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                      active ? 'border-gold bg-gold text-[#0b1a2b]' : 'border-white/20',
                    )}
                  >
                    {active && <Check size={14} strokeWidth={3} />}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
