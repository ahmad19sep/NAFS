/**
 * Tiny haptic helper. Uses the Vibration API where it exists (Android);
 * iOS Safari has no such API, so there it is a silent no-op.
 * Safe to call anywhere, including during SSR.
 */
export type HapticKind = 'light' | 'medium' | 'success' | 'warning' | 'error'

const PATTERNS: Record<HapticKind, number | number[]> = {
  light: 8,
  medium: 16,
  success: [10, 40, 18],
  warning: [18, 60, 18],
  error: [24, 50, 24, 50, 24],
}

export function haptic(kind: HapticKind = 'light'): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return
  try {
    navigator.vibrate(PATTERNS[kind])
  } catch {
    /* blocked by the browser (no user gesture yet) — ignore */
  }
}

export default haptic
