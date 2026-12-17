'use client'

import { useEffect } from 'react'

// Replaces the root layout when it fails, so globals.css / Tailwind are not
// available here — everything is inline and self-contained.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error('[global error]', error) }, [error])

  return (
    <html lang="en">
      <body style={{
        margin: 0,
        minHeight: '100dvh',
        boxSizing: 'border-box',
        background:
          'radial-gradient(60% 40% at 85% -10%, rgba(201,162,39,0.10), transparent 70%), ' +
          'radial-gradient(50% 35% at -10% 100%, rgba(15,76,92,0.35), transparent 70%), #0B1A2B',
        color: '#F1F5F9',
        fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
        WebkitTextSizeAdjust: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'calc(env(safe-area-inset-top, 0px) + 24px) 20px calc(env(safe-area-inset-bottom, 0px) + 24px)',
      }}>
        <div role="alert" style={{
          maxWidth: 360,
          width: '100%',
          boxSizing: 'border-box',
          background: 'linear-gradient(160deg, rgba(255,255,255,0.07), rgba(255,255,255,0.03))',
          border: '1px solid rgba(255,255,255,0.1)',
          borderRadius: 20,
          padding: 24,
          textAlign: 'center',
          boxShadow: '0 8px 24px rgba(0,0,0,0.25)',
        }}>
          <div aria-hidden style={{
            margin: '0 auto 16px',
            width: 56,
            height: 56,
            borderRadius: 16,
            background: 'rgba(201,162,39,0.12)',
            border: '1px solid rgba(201,162,39,0.3)',
            color: '#C9A227',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 26,
            fontWeight: 700,
          }}>!</div>
          <h1 style={{ fontSize: 20, fontWeight: 700, margin: '0 0 8px', letterSpacing: '-0.02em' }}>
            NAFS hit a problem
          </h1>
          <p style={{ fontSize: 14, color: '#A3B1C6', margin: '0 0 20px', lineHeight: 1.55 }}>
            Something failed before the app could load. Try refreshing — your data is safe.
          </p>
          <button
            type="button"
            onClick={() => reset()}
            style={{
              width: '100%',
              minHeight: 48,
              padding: '12px 16px',
              borderRadius: 12,
              background: 'linear-gradient(180deg, #E0BC45, #C9A227)',
              color: '#0B1A2B',
              fontWeight: 600,
              fontSize: 16,
              border: 'none',
              cursor: 'pointer',
              touchAction: 'manipulation',
              boxShadow: '0 6px 18px rgba(201,162,39,0.22), inset 0 1px 0 rgba(255,255,255,0.35)',
            }}>
            Try again
          </button>
          <button
            type="button"
            onClick={() => { window.location.href = '/' }}
            style={{
              width: '100%',
              minHeight: 44,
              marginTop: 8,
              padding: '10px 16px',
              borderRadius: 12,
              background: 'transparent',
              color: '#A3B1C6',
              fontWeight: 600,
              fontSize: 14,
              border: '1px solid rgba(255,255,255,0.1)',
              cursor: 'pointer',
              touchAction: 'manipulation',
            }}>
            Reload app
          </button>
        </div>
      </body>
    </html>
  )
}
