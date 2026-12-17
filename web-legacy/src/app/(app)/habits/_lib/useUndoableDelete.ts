'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from '@/components/ui/Toast'
import { haptic } from '@/components/ui/haptic'

/** How long the Undo toast stays up before the delete is sent. */
const UNDO_MS = 5000

interface Pending {
  timer: number
  url: string
}

const NONE: ReadonlySet<string> = new Set<string>()

/**
 * Delete with Undo, for rows whose server delete cannot be reversed.
 *
 * The row is hidden at once and a toast offers Undo. The DELETE request is
 * only sent when the toast has run out; leaving the page (or closing the app)
 * sends anything still waiting, so a delete is never silently dropped. If the
 * request fails the row comes back and an error toast explains why.
 *
 *   const { hidden, remove } = useUndoableDelete(refresh)
 *   remove(goal.id, `/api/goals/${goal.id}`, 'Goal deleted')
 */
export function useUndoableDelete(onCommitted: () => void) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(NONE)
  const pending = useRef(new Map<string, Pending>())
  const alive = useRef(true)
  const onCommittedRef = useRef(onCommitted)
  useEffect(() => { onCommittedRef.current = onCommitted })

  const unhide = useCallback((id: string) => {
    setHidden((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }, [])

  const commit = useCallback(async (id: string, leaving: boolean) => {
    const entry = pending.current.get(id)
    if (!entry) return
    pending.current.delete(id)
    window.clearTimeout(entry.timer)
    // Past this point Undo can no longer do anything, so it must not be offered.
    toast.dismiss(`delete-${id}`)
    try {
      const res = await fetch(entry.url, { method: 'DELETE', keepalive: leaving })
      if (!res.ok) throw new Error(String(res.status))
      if (alive.current) onCommittedRef.current()
    } catch {
      if (!alive.current) return
      unhide(id)
      toast.error('Could not delete that', { description: 'Check your connection and try again.' })
    }
  }, [unhide])

  const remove = useCallback((id: string, url: string, title: string) => {
    if (pending.current.has(id)) return
    haptic('medium')
    setHidden((prev) => new Set(prev).add(id))
    const toastId = `delete-${id}`
    const timer = window.setTimeout(() => { void commit(id, false) }, UNDO_MS)
    pending.current.set(id, { timer, url })
    toast({
      id: toastId,
      title,
      duration: UNDO_MS,
      action: {
        label: 'Undo',
        onClick: () => {
          const entry = pending.current.get(id)
          if (!entry) return // already sent
          window.clearTimeout(entry.timer)
          pending.current.delete(id)
          unhide(id)
        },
      },
    })
  }, [commit, unhide])

  // Send whatever is still waiting when the screen goes away.
  useEffect(() => {
    alive.current = true
    const waiting = pending.current
    const flush = () => {
      Array.from(waiting.keys()).forEach((id) => { void commit(id, true) })
    }
    // A home-screen web app that is swiped away on iOS often gets no
    // `pagehide`; going to the background is the last reliable signal.
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibility)
      flush()
      alive.current = false
    }
  }, [commit])

  return { hidden, remove }
}
