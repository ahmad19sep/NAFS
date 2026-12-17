'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react'
import { usePathname } from 'next/navigation'
import { AlertCircle, Check } from 'lucide-react'
import { haptic } from './haptic'

/**
 * Toasts with an optional action (Undo).
 *
 *   const toast = useToast()
 *   toast({ title: 'Task deleted', action: { label: 'Undo', onClick: restore } })
 *   toast.success('Saved')
 *   toast.error('Could not save', { description: 'Check your connection.' })
 *
 * `toast` can also be imported directly and called outside React (event
 * handlers, catch blocks). The viewport is mounted once by <ToastProvider> in
 * the root layout; it sits above the dock, the home indicator and the keyboard.
 */

export type ToastVariant = 'default' | 'success' | 'error'

export interface ToastOptions {
  title: ReactNode
  description?: ReactNode
  variant?: ToastVariant
  /** One inline action, e.g. Undo. The toast closes when it is pressed. */
  action?: { label: string; onClick: () => void }
  /** ms before it closes itself. Default 4000 (6000 with an action). */
  duration?: number
  /** Reuse an id to replace a toast that is still showing. */
  id?: string
}

export interface ToastFn {
  (options: ToastOptions): string
  success: (title: ReactNode, options?: Omit<ToastOptions, 'title' | 'variant'>) => string
  error: (title: ReactNode, options?: Omit<ToastOptions, 'title' | 'variant'>) => string
  dismiss: (id?: string) => void
}

type Item = ToastOptions & { id: string }
type Msg = { type: 'add'; item: Item } | { type: 'dismiss'; id?: string }

const listeners = new Set<(msg: Msg) => void>()
let seq = 0

function emit(msg: Msg) {
  listeners.forEach((l) => l(msg))
}

export const toast: ToastFn = Object.assign(
  (options: ToastOptions) => {
    const id = options.id ?? `t${++seq}`
    emit({ type: 'add', item: { ...options, id } })
    return id
  },
  {
    success: (title: ReactNode, options?: Omit<ToastOptions, 'title' | 'variant'>) =>
      toast({ ...options, title, variant: 'success' }),
    error: (title: ReactNode, options?: Omit<ToastOptions, 'title' | 'variant'>) =>
      toast({ ...options, title, variant: 'error' }),
    dismiss: (id?: string) => emit({ type: 'dismiss', id }),
  },
)

/** Stable function; safe in dependency arrays. */
export function useToast(): ToastFn {
  return toast
}

const MAX_VISIBLE = 3
const EXIT_MS = 180

export function ToastProvider({ children }: { children?: ReactNode }) {
  return (
    <>
      {children}
      <ToastViewport />
    </>
  )
}

function ToastViewport() {
  const [items, setItems] = useState<(Item & { leaving?: boolean })[]>([])
  const pathname = usePathname()
  // Screens outside the app shell have no dock to clear.
  const noDock = /^\/(auth|onboarding|privacy)(\/|$)/.test(pathname ?? '') || pathname === '/'

  const remove = useCallback((id: string) => {
    setItems((list) => list.map((t) => (t.id === id ? { ...t, leaving: true } : t)))
    window.setTimeout(() => {
      setItems((list) => list.filter((t) => !(t.id === id && t.leaving)))
    }, EXIT_MS)
  }, [])

  useEffect(() => {
    const onMsg = (msg: Msg) => {
      if (msg.type === 'add') {
        setItems((list) => {
          const without = list.filter((t) => t.id !== msg.item.id)
          return [...without, msg.item].slice(-MAX_VISIBLE)
        })
      } else if (msg.id) {
        remove(msg.id)
      } else {
        setItems([])
      }
    }
    listeners.add(onMsg)
    return () => { listeners.delete(onMsg) }
  }, [remove])

  return (
    <div
      className="toast-viewport"
      data-nodock={noDock ? 'true' : undefined}
      role="region"
      aria-label="Notifications"
      aria-live="polite"
      aria-relevant="additions text"
    >
      {items.map((item) => (
        <ToastCard key={item.id} item={item} onDismiss={remove} />
      ))}
    </div>
  )
}

function ToastCard({ item, onDismiss }: { item: Item & { leaving?: boolean }; onDismiss: (id: string) => void }) {
  const { id, title, description, variant = 'default', action } = item
  const duration = item.duration ?? (action ? 6000 : 4000)
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pid: number; x: number; y: number; moved: boolean } | null>(null)
  const [held, setHeld] = useState(false)

  // Auto-dismiss; paused while a finger or the pointer rests on it.
  useEffect(() => {
    if (held || item.leaving || !Number.isFinite(duration) || duration <= 0) return
    const t = window.setTimeout(() => onDismiss(id), duration)
    return () => window.clearTimeout(t)
  }, [held, item.leaving, duration, id, onDismiss])

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return
    drag.current = { pid: e.pointerId, x: e.clientX, y: e.clientY, moved: false }
    setHeld(true)
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch {}
  }

  const offset = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return { dx: 0, dy: 0 }
    const dx = e.clientX - d.x
    const dy = Math.max(0, e.clientY - d.y) // only downwards, towards the edge
    return Math.abs(dx) > dy ? { dx, dy: 0 } : { dx: 0, dy }
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    const el = ref.current
    if (!d || !el || d.pid !== e.pointerId) return
    const { dx, dy } = offset(e)
    if (Math.abs(dx) > 6 || dy > 6) d.moved = true
    if (!d.moved) return
    el.style.transition = 'none'
    el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`
    el.style.opacity = String(Math.max(0.3, 1 - (Math.abs(dx) + dy) / 220))
  }

  const finish = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = drag.current
    const el = ref.current
    if (!d || d.pid !== e.pointerId) return
    drag.current = null
    setHeld(false)
    const { dx, dy } = offset(e)
    const far = Math.abs(dx) > 70 || dy > 36
    if (el) {
      el.style.transition = ''
      if (!far || cancelled) {
        el.style.transform = ''
        el.style.opacity = ''
      }
    }
    if (cancelled) return
    // A swipe past the threshold, or a plain tap, dismisses.
    if (far || !d.moved) onDismiss(id)
  }

  return (
    <div
      ref={ref}
      role={variant === 'error' ? 'alert' : 'status'}
      className="toast"
      data-leaving={item.leaving ? 'true' : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => finish(e, false)}
      onPointerCancel={(e) => finish(e, true)}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => { if (!drag.current) setHeld(false) }}
    >
      {variant === 'success' && (
        <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-emerald-400/15 text-emerald-300" aria-hidden>
          <Check size={16} strokeWidth={2.6} />
        </span>
      )}
      {variant === 'error' && (
        <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-red-500/15 text-red-300" aria-hidden>
          <AlertCircle size={16} strokeWidth={2.4} />
        </span>
      )}
      <div className="min-w-0 flex-1 py-1.5 pr-2">
        <p className="toast-title">{title}</p>
        {description && <p className="toast-desc">{description}</p>}
      </div>
      {action && (
        <button
          type="button"
          className="toast-action"
          onClick={() => {
            haptic('light')
            action.onClick()
            onDismiss(id)
          }}
        >
          {action.label}
        </button>
      )}
    </div>
  )
}

export default ToastProvider
