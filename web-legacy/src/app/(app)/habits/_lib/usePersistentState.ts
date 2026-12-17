'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * A string choice (filter, sort) remembered in localStorage.
 *
 * The first render always uses `initial`, on the server and in the browser, so
 * there is no hydration mismatch; the stored value is applied in an effect.
 * Storage can be unavailable (private mode, blocked site data): every access
 * is guarded and the control simply stops being remembered.
 */
export function usePersistentState<T extends string>(
  key: string,
  initial: T,
  allowed: readonly T[],
): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(initial)
  const allowedRef = useRef(allowed)

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key)
      if (raw !== null && (allowedRef.current as readonly string[]).includes(raw)) setValue(raw as T)
    } catch {
      /* storage unavailable */
    }
  }, [key])

  const set = useCallback((next: T) => {
    setValue(next)
    try {
      window.localStorage.setItem(key, next)
    } catch {
      /* storage unavailable */
    }
  }, [key])

  return [value, set]
}
