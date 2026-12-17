'use client'

import {
  useEffect, useId, useLayoutEffect, useRef, useState,
  type PointerEvent as ReactPointerEvent, type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface SheetProps {
  open: boolean
  onClose: () => void
  title?: ReactNode
  /** Pinned below the scroll area (action buttons). */
  footer?: ReactNode
  children: ReactNode
  /** Extra classes for the sheet panel (e.g. "sm:max-w-lg"). */
  className?: string
  /** Set false to disable drag / backdrop / Escape dismissal (e.g. while saving). Default true. */
  dismissible?: boolean
}

const EXIT_MS = 240
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

// useLayoutEffect warns during SSR; the sheet never renders on the server.
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/**
 * Bottom sheet on phones, centred dialog from sm up.
 *
 * - Rendered in a portal on <body>, so no ancestor transform / overflow /
 *   stacking context can clip or misplace it.
 * - Closes on backdrop tap, Escape, the X button, or by dragging the handle /
 *   header down on touch. Animates out before unmounting.
 * - Traps Tab focus while open and restores focus to the opener on close.
 * - Locks page scroll, scrolls its own body, and rises above the keyboard
 *   (see --kb in globals.css).
 */
export default function Sheet({
  open, onClose, title, footer, children, className, dismissible = true,
}: SheetProps) {
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  const dismissibleRef = useRef(dismissible)
  const drag = useRef<{ pid: number; y: number; t: number; dy: number } | null>(null)

  const [mounted, setMounted] = useState(false)
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>(open ? 'open' : 'closed')

  useEffect(() => {
    onCloseRef.current = onClose
    dismissibleRef.current = dismissible
  })

  useEffect(() => { setMounted(true) }, [])

  // open -> closing -> closed, so the exit can animate.
  useEffect(() => {
    setPhase((p) => (open ? 'open' : p === 'open' ? 'closing' : p))
  }, [open])

  useEffect(() => {
    if (phase !== 'closing') return
    const t = window.setTimeout(() => setPhase('closed'), EXIT_MS)
    return () => window.clearTimeout(t)
  }, [phase])

  const shown = mounted && phase !== 'closed'

  // A drag leaves an inline transform; drop it as the exit starts so the CSS
  // transition continues from where the finger let go.
  useIsoLayoutEffect(() => {
    if (phase !== 'closing') return
    const panel = panelRef.current
    if (!panel) return
    panel.style.transition = ''
    panel.style.transform = ''
  }, [phase])

  // Scroll lock + focus in / focus restore.
  useEffect(() => {
    if (!shown) return
    const root = document.documentElement
    const prevOverflow = root.style.overflow
    root.style.overflow = 'hidden'

    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const panel = panelRef.current
    // Focus the panel itself, not the first field: focusing an input would
    // throw the keyboard up on iOS. Children using autoFocus keep their focus.
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true })

    return () => {
      root.style.overflow = prevOverflow
      if (opener && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [shown])

  // Escape + Tab trap. Only the top-most sheet answers.
  useEffect(() => {
    if (!shown || phase !== 'open') return
    const onKey = (e: KeyboardEvent) => {
      const panel = panelRef.current
      if (!panel) return
      const panels = document.querySelectorAll('[data-sheet-panel]')
      if (panels[panels.length - 1] !== panel) return

      if (e.key === 'Escape') {
        if (dismissibleRef.current) { e.stopPropagation(); onCloseRef.current() }
        return
      }
      if (e.key !== 'Tab') return
      const nodes = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter((el) => el.offsetParent !== null || el === document.activeElement)
      if (nodes.length === 0) { e.preventDefault(); panel.focus(); return }
      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      const active = document.activeElement
      if (!panel.contains(active)) { e.preventDefault(); first.focus(); return }
      if (e.shiftKey && (active === first || active === panel)) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [shown, phase])

  // ---- Drag to dismiss (touch / pen, phone layout only) ----
  const onGrabDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dismissible || phase !== 'open') return
    if (e.pointerType === 'mouse' || window.innerWidth >= 640) return
    if ((e.target as HTMLElement).closest('button, a, input, select, textarea')) return
    drag.current = { pid: e.pointerId, y: e.clientY, t: e.timeStamp, dy: 0 }
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch {}
  }

  const onGrabMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    const panel = panelRef.current
    if (!d || !panel || d.pid !== e.pointerId) return
    const raw = e.clientY - d.y
    // Follows the finger downwards; resists (a little give) upwards.
    d.dy = raw > 0 ? raw : Math.max(-14, raw / 6)
    panel.style.transition = 'none'
    panel.style.transform = `translate3d(0, ${d.dy}px, 0)`
  }

  const onGrabEnd = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = drag.current
    const panel = panelRef.current
    if (!d || d.pid !== e.pointerId) return
    drag.current = null
    if (!panel) return
    const velocity = d.dy / Math.max(1, e.timeStamp - d.t) // px per ms
    const far = d.dy > Math.min(140, panel.offsetHeight * 0.3)
    const flick = d.dy > 24 && velocity > 0.55
    if (!cancelled && (far || flick)) {
      // Leave the inline transform in place; the closing phase animates on from it.
      onCloseRef.current()
      // If the owner declined to close, settle back instead of hanging there.
      window.setTimeout(() => {
        const p = panelRef.current
        if (p && p.dataset.state === 'open' && !drag.current) {
          p.style.transition = 'transform 0.26s var(--ease-out)'
          p.style.transform = ''
        }
      }, 320)
      return
    }
    panel.style.transition = 'transform 0.26s var(--ease-out)'
    panel.style.transform = ''
    window.setTimeout(() => {
      if (!drag.current && panelRef.current) panelRef.current.style.transition = ''
    }, 280)
  }

  if (!shown) return null

  const grab = {
    onPointerDown: onGrabDown,
    onPointerMove: onGrabMove,
    onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => onGrabEnd(e, false),
    onPointerCancel: (e: ReactPointerEvent<HTMLDivElement>) => onGrabEnd(e, true),
  }

  return createPortal(
    <div
      className="modal-overlay items-end sm:items-center"
      data-state={phase}
      onClick={(e) => { if (dismissible && e.target === e.currentTarget) onClose() }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        data-sheet-panel=""
        data-state={phase}
        className={cn('modal-sheet flex flex-col', className)}
      >
        <div className="sheet-grab flex-shrink-0" {...grab}>
          <div className="sheet-handle sm:hidden" aria-hidden />
          <div className="sheet-header">
            <h2 id={titleId} className="sheet-title min-w-0 truncate">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              disabled={!dismissible}
              aria-label="Close"
              className="icon-btn -mr-2.5"
            >
              <X size={20} aria-hidden />
            </button>
          </div>
        </div>
        <div className="sheet-body min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {children}
        </div>
        {footer && <div className="sheet-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}
