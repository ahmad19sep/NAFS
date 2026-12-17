'use client'

import { useEffect } from 'react'
import InstallPrompt from './InstallPrompt'

/**
 * Client-side app-shell plumbing, mounted once by the root layout:
 *  - registers the service worker (production only) and keeps it fresh,
 *  - publishes the on-screen keyboard height as --kb so sheets and toasts
 *    rise above it,
 *  - flags <html data-standalone> when launched from the home screen.
 */
export default function PwaBootstrap() {
  // ---- Service worker ----
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    if (process.env.NODE_ENV !== 'production') return

    let registration: ServiceWorkerRegistration | undefined
    const register = () => {
      navigator.serviceWorker
        // updateViaCache 'none': the browser never serves sw.js from HTTP cache,
        // so a deploy's new worker is picked up on the next check.
        .register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .then((reg) => { registration = reg })
        .catch((err) => console.warn('[sw] register failed:', err))
    }

    // A home-screen app can stay open for days: look for a new worker each
    // time it comes back to the foreground.
    const onVisible = () => {
      if (document.visibilityState === 'visible') registration?.update().catch(() => {})
    }

    if (document.readyState === 'complete') register()
    else window.addEventListener('load', register, { once: true })
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('load', register)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  // ---- Standalone flag ----
  useEffect(() => {
    const nav = window.navigator as Navigator & { standalone?: boolean }
    const standalone = window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true
    if (standalone) document.documentElement.dataset.standalone = 'true'
  }, [])

  // ---- Keyboard inset ----
  // iOS (and current Android Chrome) overlay the keyboard instead of resizing
  // the layout viewport, so position:fixed sheets end up underneath it. The
  // visual viewport tells us how much of the bottom is covered.
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const root = document.documentElement
    let raf = 0
    let last = 0

    const measure = () => {
      const covered = root.clientHeight - (vv.offsetTop + vv.height)
      const kb = covered > 80 ? Math.round(covered) : 0
      if (kb === last) return
      last = kb
      root.style.setProperty('--kb', `${kb}px`)
      if (kb > 0) root.dataset.kb = 'open'
      else delete root.dataset.kb

      // Once the sheet has moved up, make sure the field being typed in is visible.
      const el = document.activeElement
      if (kb > 0 && el instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && el.closest('.modal-sheet')) {
        window.setTimeout(() => {
          try { el.scrollIntoView({ block: 'nearest' }) } catch {}
        }, 60)
      }
    }
    const schedule = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(measure)
    }

    vv.addEventListener('resize', schedule)
    vv.addEventListener('scroll', schedule)
    return () => {
      cancelAnimationFrame(raf)
      vv.removeEventListener('resize', schedule)
      vv.removeEventListener('scroll', schedule)
      root.style.removeProperty('--kb')
      delete root.dataset.kb
    }
  }, [])

  return <InstallPrompt />
}
