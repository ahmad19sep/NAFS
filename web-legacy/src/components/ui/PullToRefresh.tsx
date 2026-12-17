'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import { haptic } from './haptic'

/**
 * Pull to refresh for the whole app. Mounted ONCE by the (app) layout — pages
 * must not mount their own.
 *
 * A home-screen web app has no reload button, so pulling down at the top of
 * any page re-fetches it: server components via router.refresh(), and client
 * pages that load their own data via useOnRefresh(() => load()).
 *
 * Only the small indicator moves; the page itself is never transformed.
 * Opt a region out (canvases, timers, tap counters) with data-no-ptr.
 */

export const REFRESH_EVENT = 'nafs:refresh'

interface RefreshDetail {
  waitUntil: (p: Promise<unknown>) => void
}

/**
 * Run `callback` when the user pulls to refresh. Return a promise to keep the
 * spinner up until your data has landed.
 */
export function useOnRefresh(callback: () => void | Promise<unknown>): void {
  const ref = useRef(callback)
  useEffect(() => { ref.current = callback })
  useEffect(() => {
    const onRefresh = (e: Event) => {
      const detail = (e as CustomEvent<RefreshDetail>).detail
      try {
        const result = ref.current()
        if (result && typeof (result as Promise<unknown>).then === 'function') detail?.waitUntil(result as Promise<unknown>)
      } catch {
        /* a page's refresh failing must not break the gesture */
      }
    }
    window.addEventListener(REFRESH_EVENT, onRefresh)
    return () => window.removeEventListener(REFRESH_EVENT, onRefresh)
  }, [])
}

const TRIGGER = 64 // px of indicator travel that arms the refresh
const MAX = 96
const SLOP = 12

export default function PullToRefresh({ disabled = false }: { disabled?: boolean }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [busy, setBusy] = useState(false)
  const dotRef = useRef<HTMLDivElement>(null)
  const iconRef = useRef<HTMLSpanElement>(null)
  const refreshing = busy || pending
  const refreshingRef = useRef(false)
  useEffect(() => { refreshingRef.current = refreshing }, [refreshing])

  // Park the indicator in its resting or spinning position.
  useEffect(() => {
    const dot = dotRef.current
    if (!dot) return
    dot.dataset.settling = 'true'
    dot.style.transform = refreshing ? 'translateY(3.25rem)' : ''
    dot.style.opacity = refreshing ? '1' : ''
  }, [refreshing])

  useEffect(() => {
    if (disabled) return
    let startX = 0
    let startY = 0
    let tracking = false
    let pulling = false
    let pull = 0
    let armed = false

    const place = (px: number) => {
      const dot = dotRef.current
      if (!dot) return
      dot.dataset.settling = 'false'
      dot.style.transform = `translateY(${px - 12}px)`
      dot.style.opacity = String(Math.min(1, px / 40))
      if (iconRef.current) iconRef.current.style.transform = `rotate(${px * 3.4}deg)`
    }

    const rest = () => {
      const dot = dotRef.current
      if (!dot) return
      dot.dataset.settling = 'true'
      dot.style.transform = ''
      dot.style.opacity = ''
    }

    const run = async () => {
      setBusy(true)
      haptic('medium')
      const waits: Promise<unknown>[] = [new Promise((r) => window.setTimeout(r, 650))]
      const detail: RefreshDetail = { waitUntil: (p) => { waits.push(p) } }
      window.dispatchEvent(new CustomEvent<RefreshDetail>(REFRESH_EVENT, { detail }))
      startTransition(() => { router.refresh() })
      // Never spin forever if a page's promise hangs.
      await Promise.race([
        Promise.allSettled(waits),
        new Promise((r) => window.setTimeout(r, 8000)),
      ])
      setBusy(false)
    }

    const onStart = (e: TouchEvent) => {
      tracking = false
      pulling = false
      if (refreshingRef.current || e.touches.length !== 1) return
      const scroller = document.scrollingElement
      if ((scroller?.scrollTop ?? window.scrollY) > 0) return
      // A sheet / dialog is open (they lock the page).
      if (document.documentElement.style.overflow === 'hidden' || document.body.style.overflow === 'hidden') return
      const target = e.target instanceof Element ? e.target : null
      if (!target) return
      if (target.closest('[data-no-ptr], nav, .toast, .modal-overlay, [role="dialog"], input, textarea, select, [contenteditable="true"], canvas')) return
      // Inside a nested scroller that is not at its top: let it scroll.
      for (let el: Element | null = target; el && el !== document.body; el = el.parentElement) {
        if (el.scrollTop > 0) return
      }
      startX = e.touches[0].clientX
      startY = e.touches[0].clientY
      tracking = true
      pull = 0
      armed = false
    }

    const onMove = (e: TouchEvent) => {
      if (!tracking) return
      const dx = e.touches[0].clientX - startX
      const dy = e.touches[0].clientY - startY
      if (!pulling) {
        if (dy < -4 || Math.abs(dx) > Math.abs(dy)) { tracking = false; return }
        if (dy < SLOP) return
        if ((document.scrollingElement?.scrollTop ?? 0) > 0) { tracking = false; return }
        pulling = true
      }
      pull = Math.max(0, Math.min(MAX, (dy - SLOP) * 0.5))
      place(pull)
      const nowArmed = pull >= TRIGGER
      if (nowArmed !== armed) {
        armed = nowArmed
        if (armed) haptic('light')
      }
    }

    const onEnd = () => {
      if (!tracking) return
      tracking = false
      if (!pulling) return
      pulling = false
      if (armed) void run()
      else rest()
    }

    window.addEventListener('touchstart', onStart, { passive: true })
    window.addEventListener('touchmove', onMove, { passive: true })
    window.addEventListener('touchend', onEnd, { passive: true })
    window.addEventListener('touchcancel', onEnd, { passive: true })
    return () => {
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
      window.removeEventListener('touchcancel', onEnd)
    }
  }, [disabled, router])

  return (
    <div ref={dotRef} className="ptr-indicator" role="status" aria-live="polite">
      <span ref={iconRef} className={refreshing ? 'flex animate-spin' : 'flex'} aria-hidden>
        <RefreshCw size={17} strokeWidth={2.4} />
      </span>
      {refreshing && <span className="sr-only">Refreshing</span>}
    </div>
  )
}
