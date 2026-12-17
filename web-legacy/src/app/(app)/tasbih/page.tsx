'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, Check, ChevronUp, Moon, RotateCcw, Undo2 } from 'lucide-react'
import { cn, todayString } from '@/lib/utils'
import { useDeenEnabled } from '@/hooks/useDeenEnabled'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import ProgressRing from '@/components/ui/ProgressRing'
import Sheet from '@/components/ui/Sheet'
import { haptic } from '@/components/ui/haptic'
import DhikrPicker from './DhikrPicker'
import {
  ADHKAR, dayTotal, decrement, emptyStore, formatCount, getDhikr, hasTasbihData, increment, lifetimeTotal,
  loadTasbih, saveTasbih, targetFor, type TasbihStore,
} from './store'

const GOLD = '#C9A227'
const GREEN = '#34D399'
const DISPLAY_FONT = 'var(--font-display), var(--font-inter), system-ui, sans-serif'
/** Adhkar with a phrase, in order; "Next" walks this list. */
const SEQUENCE = ADHKAR.filter((d) => d.arabic)

export default function TasbihPage() {
  const deenEnabled = useDeenEnabled()

  // The store is read from localStorage after mount, so the server render and
  // the first client render are identical (an empty counter, hidden).
  const [store, setStore] = useState<TasbihStore>(() => emptyStore())
  const [today, setToday] = useState('')
  const [ready, setReady] = useState(false)
  const storeRef = useRef(store)

  const [pickerOpen, setPickerOpen] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)

  const [area, setArea] = useState<HTMLDivElement | null>(null)
  const [ringSize, setRingSize] = useState(232)
  const ringRef = useRef<HTMLDivElement>(null)
  // When the target was last reached, so a fast tap that lands on the "Next"
  // button the instant it appears still counts instead of switching dhikr.
  const reachedAtRef = useRef(0)

  const commit = useCallback((next: TasbihStore) => {
    storeRef.current = next
    setStore(next)
    saveTasbih(next)
  }, [])

  // Load on mount, and again whenever the app comes back to the foreground:
  // the day may have changed, or another tab may have counted.
  useEffect(() => {
    let first = true
    const sync = () => {
      if (document.visibilityState === 'hidden') return
      const t = todayString()
      // If storage is unavailable (private mode) there is nothing to re-read,
      // so keep what is in memory instead of replacing it with an empty store.
      if (!first && !hasTasbihData()) {
        setToday(t)
        return
      }
      first = false
      const loaded = loadTasbih(t)
      storeRef.current = loaded
      setStore(loaded)
      setToday(t)
      setReady(true)
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [])

  // The ring fills whatever room the tap area has.
  useEffect(() => {
    if (!area || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const fit = Math.min(area.clientWidth - 40, area.clientHeight - 104)
      setRingSize(Math.round(Math.max(148, Math.min(320, fit))))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(area)
    return () => ro.disconnect()
  }, [area])

  const pulse = useCallback((big: boolean) => {
    const el = ringRef.current
    if (!el || typeof el.animate !== 'function') return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    el.animate(
      big
        ? [{ transform: 'scale(1)' }, { transform: 'scale(1.05)' }, { transform: 'scale(1)' }]
        : [{ transform: 'scale(1)' }, { transform: 'scale(0.97)' }, { transform: 'scale(1)' }],
      { duration: big ? 360 : 150, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
    )
  }, [])

  const count = useCallback(() => {
    const t = todayString()
    const prev = storeRef.current
    const id = prev.activeId
    const next = increment(prev, id, t)
    commit(next)
    setToday(t)
    const reached = next.counts[id] % targetFor(next, id) === 0
    if (reached) reachedAtRef.current = Date.now()
    haptic(reached ? 'success' : 'light')
    pulse(reached)
  }, [commit, pulse])

  const undo = useCallback(() => {
    const prev = storeRef.current
    if ((prev.counts[prev.activeId] ?? 0) <= 0) return
    commit(decrement(prev, prev.activeId, todayString()))
    haptic('light')
  }, [commit])

  const reset = useCallback(() => {
    const prev = storeRef.current
    commit({ ...prev, counts: { ...prev.counts, [prev.activeId]: 0 } })
    setConfirmReset(false)
    haptic('medium')
  }, [commit])

  const selectDhikr = useCallback((id: string) => {
    const prev = storeRef.current
    if (prev.activeId !== id) {
      commit({ ...prev, activeId: id })
      haptic('light')
    }
    setPickerOpen(false)
  }, [commit])

  const setTarget = useCallback((target: number) => {
    const prev = storeRef.current
    commit({ ...prev, targets: { ...prev.targets, [prev.activeId]: target } })
  }, [commit])

  /** Move to the next dhikr; if it was left on a finished round, start it fresh. */
  const goNext = useCallback((id: string) => {
    const prev = storeRef.current
    const c = prev.counts[id] ?? 0
    const finished = c > 0 && c % targetFor(prev, id) === 0
    commit({ ...prev, activeId: id, counts: finished ? { ...prev.counts, [id]: 0 } : prev.counts })
    haptic('light')
  }, [commit])

  const closePicker = useCallback(() => setPickerOpen(false), [])
  const closeConfirm = useCallback(() => setConfirmReset(false), [])

  if (!deenEnabled) return (
    <div className="page-shell-narrow">
      <EmptyState
        className="mt-8"
        icon={<Moon size={24} />}
        title="Faith features are off"
        description="Tasbih is part of the Deen module, which is disabled for your account. You can switch it on anytime."
        action={<Link href="/profile" prefetch className="btn btn-gold">Enable in Profile</Link>}
      />
    </div>
  )

  const dhikr = getDhikr(store.activeId)
  const target = targetFor(store, dhikr.id)
  const total = store.counts[dhikr.id] ?? 0
  const rounds = Math.floor(total / target)
  const inRound = total % target
  const complete = total > 0 && inRound === 0
  const shown = complete ? target : inRound

  const seqIndex = SEQUENCE.findIndex((d) => d.id === dhikr.id)
  const nextDhikr = seqIndex >= 0 ? SEQUENCE[(seqIndex + 1) % SEQUENCE.length] : null

  const digits = String(shown).length
  const numberSize = Math.round(ringSize * (digits <= 2 ? 0.34 : digits === 3 ? 0.28 : digits === 4 ? 0.22 : 0.18))

  const caption =
    total === 0 ? 'Tap anywhere to count'
    : complete ? 'Target reached. Tap to keep going'
    : rounds > 0 ? `Round ${rounds + 1} · ${formatCount(total)} in total`
    : `${formatCount(target - inRound)} to go`

  const subtitle = ready
    ? `Today ${formatCount(dayTotal(store, today))} · All time ${formatCount(lifetimeTotal(store))}`
    : ' '

  return (
    <div className="page-shell">
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-6">
        <section
          aria-label="Tasbih counter"
          className="flex min-w-0 flex-col gap-3 min-h-[calc(100dvh_-_var(--safe-top)_-_var(--safe-bottom)_-_var(--dock-space)_-_2.5rem)] lg:min-h-[calc(100dvh_-_5rem)]"
        >
          <PageHeader title="Tasbih" subtitle={subtitle} backHref="/deen" backLabel="Back to Deen" />

          {/* The phrase being counted */}
          <div key={dhikr.id} className="anim-fade flex min-h-[7rem] flex-col items-center justify-center px-2 text-center">
            {dhikr.arabic ? (
              <p
                lang="ar"
                className={cn(
                  'arabic selectable max-w-full font-medium text-foreground',
                  dhikr.arabic.length > 32 ? 'text-2xl leading-[1.9]' : 'text-[32px] leading-[1.7]',
                )}
              >
                {dhikr.arabic}
              </p>
            ) : null}
            <p className={cn('max-w-full font-semibold text-gold', dhikr.arabic ? 'mt-1 text-[15px] leading-snug' : 'text-xl')}>
              {dhikr.name}
            </p>
            <p className="mt-0.5 max-w-[32ch] text-[13px] leading-snug text-muted-foreground">{dhikr.meaning}</p>
          </div>

          {/* Tap area: the whole card counts */}
          <div ref={setArea} data-no-ptr className="relative min-h-[264px] flex-1">
            <button
              type="button"
              onClick={count}
              disabled={!ready}
              aria-label={`Count ${dhikr.name}. ${shown} of ${target}.`}
              className={cn(
                'nafs-card absolute inset-0 flex w-full touch-manipulation select-none items-center justify-center rounded-3xl pb-12',
                'transition-colors duration-150 active:border-white/20 active:bg-white/[0.04]',
                complete && 'border-emerald-400/25',
              )}
            >
              <div ref={ringRef} className={cn('transition-opacity duration-200', ready ? 'opacity-100' : 'opacity-0')}>
                <ProgressRing
                  value={shown}
                  max={target}
                  size={ringSize}
                  strokeWidth={Math.max(8, Math.round(ringSize / 22))}
                  color={complete ? GREEN : GOLD}
                  trackColor="rgba(255, 255, 255, 0.08)"
                  label={`${shown} of ${target}`}
                >
                  <span
                    className="font-bold leading-none tabular-nums text-foreground"
                    style={{ fontSize: numberSize, fontFamily: DISPLAY_FONT, letterSpacing: '-0.03em' }}
                  >
                    {shown}
                  </span>
                  <span
                    className={cn(
                      'mt-2 flex items-center gap-1 text-sm font-medium tabular-nums',
                      complete ? 'text-emerald-300' : 'text-muted-foreground',
                    )}
                  >
                    {complete && <Check size={15} strokeWidth={3} aria-hidden />}
                    {complete ? 'Complete' : `of ${formatCount(target)}`}
                  </span>
                </ProgressRing>
              </div>
            </button>

            {/* Sits over the bottom of the tap area; never inside the button */}
            <div className="pointer-events-none absolute inset-x-0 bottom-3 flex min-h-[44px] items-center justify-center px-3">
              {ready && complete && nextDhikr ? (
                <button
                  type="button"
                  onClick={() => {
                    if (Date.now() - reachedAtRef.current < 700) count()
                    else goNext(nextDhikr.id)
                  }}
                  className="btn btn-gold anim-up pointer-events-auto max-w-full"
                >
                  <span className="truncate">Next: {nextDhikr.name}</span>
                  <ArrowRight size={16} aria-hidden className="flex-shrink-0" />
                </button>
              ) : (
                <p className="truncate text-[13px] tabular-nums text-muted-foreground" aria-hidden>
                  {ready ? caption : ' '}
                </p>
              )}
            </div>
          </div>

          <p className="sr-only" role="status">
            {complete ? `${dhikr.name}: target of ${target} reached.` : ''}
          </p>

          {/* Thumb row */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={undo}
              disabled={!ready || total === 0}
              aria-label="Undo last count"
              className="btn btn-secondary btn-lg w-[52px] flex-shrink-0 px-0 lg:w-auto lg:px-5"
            >
              <Undo2 size={20} aria-hidden />
              <span className="hidden lg:inline">Undo</span>
            </button>

            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              disabled={!ready}
              aria-haspopup="dialog"
              aria-label={`${dhikr.name}, target ${target}. Change dhikr or target`}
              className="btn btn-secondary btn-lg min-w-0 flex-1 justify-between lg:hidden"
            >
              <span className="min-w-0 truncate text-left">{dhikr.name}</span>
              <span className="flex flex-shrink-0 items-center gap-1.5">
                <span className="badge badge-gold tabular-nums">{formatCount(target)}</span>
                <ChevronUp size={18} aria-hidden className="text-muted-foreground" />
              </span>
            </button>
            <p className="hidden min-w-0 flex-1 truncate text-center text-[13px] text-muted-foreground lg:block">
              Click the card, or focus it and press Space
            </p>

            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              disabled={!ready || total === 0}
              aria-label="Reset counter"
              className="btn btn-secondary btn-lg w-[52px] flex-shrink-0 px-0 lg:w-auto lg:px-5"
            >
              <RotateCcw size={19} aria-hidden />
              <span className="hidden lg:inline">Reset</span>
            </button>
          </div>
        </section>

        {/* Desktop: the picker is always visible */}
        <aside
          aria-label="Dhikr and target"
          className="nafs-card hidden overflow-y-auto p-5 lg:block lg:max-h-[calc(100dvh_-_5rem)]"
        >
          {ready && (
            <DhikrPicker key={dhikr.id} idPrefix="tasbih-side" store={store} today={today}
              onSelect={selectDhikr} onTarget={setTarget} />
          )}
        </aside>
      </div>

      <Sheet open={pickerOpen} onClose={closePicker} title="Dhikr and target">
        <DhikrPicker key={dhikr.id} idPrefix="tasbih-sheet" store={store} today={today}
          onSelect={selectDhikr} onTarget={setTarget} />
      </Sheet>

      <Sheet
        open={confirmReset}
        onClose={closeConfirm}
        title="Reset this counter?"
        footer={<>
          <button type="button" onClick={closeConfirm} className="btn btn-secondary flex-1">Cancel</button>
          <button type="button" onClick={reset} className="btn btn-danger flex-1">Reset to 0</button>
        </>}
      >
        <p className="text-sm leading-relaxed text-muted-foreground">
          <span className="font-semibold text-foreground">{dhikr.name}</span> goes back to 0
          {total > 0 ? <> from {formatCount(total)}</> : null}. Your totals for today and all time are kept.
        </p>
      </Sheet>
    </div>
  )
}
