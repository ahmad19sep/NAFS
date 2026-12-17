'use client'

import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { haptic } from './haptic'

export interface SwipeAction {
  /** Shown beside the icon while swiping; also the accessible name of the fallback button. */
  label: string
  icon?: ReactNode
  /** Runs once when the row is swiped past the threshold and released (or the fallback button is pressed). */
  onAction: () => void
  tone?: 'neutral' | 'green' | 'gold' | 'red'
}

interface SwipeRowProps {
  children: ReactNode
  /** Revealed by swiping right (from the leading edge), e.g. complete. */
  start?: SwipeAction
  /** Revealed by swiping left (from the trailing edge), e.g. delete. */
  end?: SwipeAction
  disabled?: boolean
  /** Hide the hover / keyboard buttons when the row already shows its own controls for these actions. */
  hideFallback?: boolean
  className?: string
}

/**
 * Swipe a row sideways to trigger an action, the way Mail / Things do.
 *
 * Touch: drag past the threshold and let go; the row snaps back and the action
 * fires (do your optimistic update in `onAction`, pair it with an Undo toast).
 * Vertical scrolling is untouched. Mouse, keyboard and screen readers get the
 * same actions as small buttons that appear on hover / focus.
 */
export default function SwipeRow({ children, start, end, disabled, hideFallback, className }: SwipeRowProps) {
  const contentRef = useRef<HTMLDivElement>(null)
  const startRef = useRef<HTMLDivElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const g = useRef({ pid: -1, x: 0, y: 0, dx: 0, locked: false, armed: false, threshold: 96 })
  const swallowClick = useRef(false)
  const timers = useRef<number[]>([])

  useEffect(() => {
    const list = timers.current
    return () => { list.forEach((t) => window.clearTimeout(t)) }
  }, [])

  const paint = (dx: number, animate: boolean) => {
    const content = contentRef.current
    if (!content) return
    const t = animate ? '0.22s var(--ease-out)' : ''
    content.style.transition = animate ? `transform ${t}` : 'none'
    content.style.transform = dx === 0 ? '' : `translate3d(${dx}px, 0, 0)`
    for (const [el, w] of [[startRef.current, Math.max(0, dx)], [endRef.current, Math.max(0, -dx)]] as const) {
      if (!el) continue
      el.style.transition = animate ? `width ${t}` : 'none'
      el.style.width = `${w}px`
    }
  }

  const setArmed = (armed: boolean, dx: number) => {
    const el = dx > 0 ? startRef.current : endRef.current
    startRef.current?.removeAttribute('data-armed')
    endRef.current?.removeAttribute('data-armed')
    if (armed) el?.setAttribute('data-armed', 'true')
  }

  const settle = () => {
    paint(0, true)
    setArmed(false, 0)
    timers.current.push(window.setTimeout(() => {
      if (g.current.pid === -1 && contentRef.current) contentRef.current.style.transition = ''
    }, 240))
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || e.pointerType === 'mouse' || (!start && !end) || g.current.pid !== -1) return
    // React bubbles events out of portals: ignore touches inside a sheet this row happens to own.
    if (!e.currentTarget.contains(e.target as Node)) return
    const width = e.currentTarget.offsetWidth
    g.current = {
      pid: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, locked: false, armed: false,
      threshold: Math.min(110, Math.max(72, width * 0.32)),
    }
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = g.current
    if (s.pid !== e.pointerId) return
    let dx = e.clientX - s.x
    const dy = e.clientY - s.y
    if (!s.locked) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return
      // Mostly vertical: it is a scroll, leave it alone.
      if (Math.abs(dy) > Math.abs(dx)) { s.pid = -1; return }
      s.locked = true
      try { e.currentTarget.setPointerCapture(e.pointerId) } catch {}
    }
    if ((dx > 0 && !start) || (dx < 0 && !end)) dx = 0
    // Past the threshold the row keeps moving, but with resistance.
    const over = Math.abs(dx) - s.threshold
    if (over > 0) dx = Math.sign(dx) * (s.threshold + over * 0.35)
    s.dx = dx
    paint(dx, false)
    const armed = Math.abs(dx) >= s.threshold
    if (armed !== s.armed) {
      s.armed = armed
      setArmed(armed, dx)
      if (armed) haptic('light')
    }
  }

  const onPointerEnd = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const s = g.current
    if (s.pid !== e.pointerId) return
    const { locked, armed, dx } = s
    s.pid = -1
    if (!locked) return
    // The finger lifting must not also "click" whatever is under it.
    swallowClick.current = true
    timers.current.push(window.setTimeout(() => { swallowClick.current = false }, 350))
    settle()
    if (cancelled || !armed) return
    const action = dx > 0 ? start : end
    action?.onAction()
  }

  const actions = [start, end].filter((a): a is SwipeAction => Boolean(a))

  return (
    <div className={cn('swipe-row', className)}>
      {start && (
        <div ref={startRef} className="swipe-row-action swipe-row-start" data-tone={start.tone ?? 'neutral'} aria-hidden>
          <span>{start.icon}{start.label}</span>
        </div>
      )}
      {end && (
        <div ref={endRef} className="swipe-row-action swipe-row-end" data-tone={end.tone ?? 'neutral'} aria-hidden>
          <span>{end.label}{end.icon}</span>
        </div>
      )}
      <div
        ref={contentRef}
        className="swipe-row-content"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => onPointerEnd(e, false)}
        onPointerCancel={(e) => onPointerEnd(e, true)}
        onClickCapture={(e) => {
          if (!swallowClick.current) return
          swallowClick.current = false
          e.preventDefault()
          e.stopPropagation()
        }}
      >
        {children}
      </div>
      {!disabled && !hideFallback && actions.length > 0 && (
        <div className="swipe-row-fallback">
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              aria-label={a.label}
              title={a.label}
              onClick={a.onAction}
              className={cn('icon-btn h-9 w-9 rounded-lg', !a.icon && 'w-auto px-2.5 text-xs font-semibold')}
            >
              {a.icon ?? a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
