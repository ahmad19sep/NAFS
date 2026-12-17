'use client'

import { useEffect, useId, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

interface SheetProps {
  open: boolean
  onClose: () => void
  title?: ReactNode
  /** Pinned below the scroll area (action buttons). */
  footer?: ReactNode
  children: ReactNode
  /** Extra classes for the sheet panel (e.g. "sm:max-w-lg"). */
  className?: string
}

/**
 * Bottom sheet on phones, centred dialog from sm up. Closes on backdrop tap
 * and Escape, locks page scroll while open, and scrolls its own body.
 */
export default function Sheet({ open, onClose, title, footer, children, className }: SheetProps) {
  const titleId = useId()

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    const root = document.documentElement
    const prev = root.style.overflow
    root.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      root.style.overflow = prev
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="modal-overlay items-end sm:items-center"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        className={cn('modal-sheet flex flex-col', className)}
      >
        <div className="sheet-handle sm:hidden" aria-hidden />
        <div className="sheet-header">
          <h2 id={titleId} className="sheet-title min-w-0 truncate">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="icon-btn -mr-2.5">
            <X size={20} aria-hidden />
          </button>
        </div>
        <div className="sheet-body min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {children}
        </div>
        {footer && <div className="sheet-footer">{footer}</div>}
      </div>
    </div>
  )
}
