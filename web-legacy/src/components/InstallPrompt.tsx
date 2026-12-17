'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Download, Share, Plus, X } from 'lucide-react'

type BIPEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const DISMISS_KEY = 'nafs:install-dismissed-at'
const COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000 // 7 days

function isStandalone() {
  if (typeof window === 'undefined') return false
  const mql = window.matchMedia('(display-mode: standalone)').matches
  const iosStandalone = (window.navigator as any).standalone === true
  return mql || iosStandalone
}

function isIOSSafari() {
  if (typeof window === 'undefined') return false
  const ua = window.navigator.userAgent
  const isIOS = /iPad|iPhone|iPod/.test(ua) && !(window as any).MSStream
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua)
  return isIOS && isSafari
}

function recentlyDismissed() {
  if (typeof window === 'undefined') return false
  try {
    const ts = Number(window.localStorage.getItem(DISMISS_KEY) ?? 0)
    return ts > 0 && Date.now() - ts < COOLDOWN_MS
  } catch {
    return false // storage blocked (private mode)
  }
}

export default function InstallPrompt() {
  const [bip, setBip] = useState<BIPEvent | null>(null)
  const [showIOS, setShowIOS] = useState(false)
  const [open, setOpen] = useState(false)
  const pathname = usePathname()
  // Screens outside the app shell have no dock to clear.
  const noDock = /^\/(auth|onboarding|privacy)(\/|$)/.test(pathname ?? '')

  useEffect(() => {
    if (isStandalone() || recentlyDismissed()) return

    const onBIP = (e: Event) => {
      e.preventDefault()
      setBip(e as BIPEvent)
      setOpen(true)
    }
    window.addEventListener('beforeinstallprompt', onBIP)

    if (isIOSSafari()) {
      const t = setTimeout(() => { setShowIOS(true); setOpen(true) }, 4000)
      return () => { window.removeEventListener('beforeinstallprompt', onBIP); clearTimeout(t) }
    }
    return () => window.removeEventListener('beforeinstallprompt', onBIP)
  }, [])

  const dismiss = () => {
    try { window.localStorage.setItem(DISMISS_KEY, String(Date.now())) } catch {}
    setOpen(false)
  }

  const install = async () => {
    if (!bip) return
    try {
      await bip.prompt()
      const choice = await bip.userChoice
      if (choice.outcome === 'accepted') setOpen(false)
      else dismiss()
    } catch {
      // prompt() can only be used once; treat a failure as "not now".
      dismiss()
    }
    setBip(null)
  }

  if (!open) return null

  return (
    // Sits above the dock (and below sheets); never covers the navigation.
    <div
      role="dialog"
      aria-label="Install NAFS"
      className={`${noDock ? 'bottom-[calc(var(--safe-bottom)+0.75rem)]' : 'bottom-dock'} anim-up fixed inset-x-3 z-40 mx-auto max-w-md sm:left-auto sm:right-4 sm:mx-0 sm:w-full sm:max-w-sm`}
    >
      <div className="rounded-2xl border border-white/10 bg-popover p-4 shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
        <div className="flex items-start gap-3">
          <div className="icon-tile icon-tile-gold" aria-hidden>
            <Download size={18} />
          </div>
          <div className="min-w-0 flex-1 pt-0.5">
            <p className="text-[15px] font-semibold leading-snug text-foreground">Install NAFS</p>
            {bip && !showIOS && (
              <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
                Add NAFS to your home screen for one-tap access and a full-screen experience.
              </p>
            )}
            {showIOS && (
              <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
                Tap <Share size={13} className="mx-0.5 inline align-[-2px]" aria-hidden /> Share, then{' '}
                <span className="font-semibold text-foreground">Add to Home Screen</span>{' '}
                <Plus size={13} className="mx-0.5 inline align-[-2px]" aria-hidden /> to install NAFS.
              </p>
            )}
          </div>
          <button type="button" onClick={dismiss} aria-label="Dismiss" className="icon-btn -mr-2 -mt-2">
            <X size={18} aria-hidden />
          </button>
        </div>

        {bip && !showIOS && (
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={install} className="btn btn-gold flex-1">
              Install
            </button>
            <button type="button" onClick={dismiss} className="btn btn-secondary">
              Later
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
