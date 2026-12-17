'use client'

import { useEffect } from 'react'
import { AlertTriangle, RefreshCw, Home, WifiOff } from 'lucide-react'
import Link from 'next/link'

export default function ErrorBoundary({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error('[app error]', error) }, [error])

  const isNetworkErr =
    error?.message?.toLowerCase().includes('fetch failed') ||
    error?.message?.toLowerCase().includes('timeout') ||
    error?.message?.toLowerCase().includes('network')

  const Icon = isNetworkErr ? WifiOff : AlertTriangle

  return (
    <div
      className="min-h-app flex flex-col items-center justify-center px-5"
      style={{
        paddingTop: 'calc(env(safe-area-inset-top, 0px) + 2.5rem)',
        paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 2.5rem)',
      }}
    >
      <div className="nafs-card anim-up w-full max-w-sm space-y-5 p-6 text-center" role="alert">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-gold/30 bg-gold/10">
          <Icon size={26} className="text-gold" aria-hidden />
        </div>
        <div>
          <h1 className="text-xl font-bold text-foreground">
            {isNetworkErr ? "Can't reach the server" : 'Something went wrong'}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {isNetworkErr
              ? 'Your connection to NAFS dropped. Check your wifi/internet and try again — your data is safe.'
              : 'NAFS hit an unexpected error. The team has been notified. Try refreshing.'}
          </p>
        </div>

        {error?.message && !isNetworkErr && (
          <details className="text-left">
            <summary className="flex min-h-[36px] cursor-pointer items-center text-xs text-muted-foreground">
              Details
            </summary>
            <pre className="surface-inset mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all p-3 text-[11px] leading-relaxed text-muted-foreground">
              {error.message}{error.digest ? `\n\nDigest: ${error.digest}` : ''}
            </pre>
          </details>
        )}

        <div className="flex gap-2">
          <button type="button" onClick={() => reset()} className="btn btn-gold flex-1">
            <RefreshCw size={16} aria-hidden /> Try again
          </button>
          <Link href="/dashboard" prefetch className="btn btn-secondary flex-1">
            <Home size={16} aria-hidden /> Home
          </Link>
        </div>
      </div>
    </div>
  )
}
