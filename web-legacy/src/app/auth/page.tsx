'use client'

export const dynamic = 'force-dynamic'

import { useState, useEffect, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import { validateEmail } from '@/lib/email-validator'
import PasswordInput from '@/components/PasswordInput'
import { ChevronLeft, Loader2 } from 'lucide-react'

type Mode = 'signin' | 'signup' | 'forgot' | 'reset'
type Gender = 'male' | 'female' | 'prefer_not_to_say'

function AuthInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const supabase = createClient()

  const initialMode: Mode = searchParams.get('reset') === '1' ? 'reset' : 'signin'
  const [mode, setMode] = useState<Mode>(initialMode)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [suggestion, setSuggestion] = useState<string | null>(null)

  // Signup fields
  const [name, setName] = useState('')
  const [gender, setGender] = useState<Gender | ''>('')
  const [deenEnabled, setDeenEnabled] = useState(false)

  // Shared
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  // Reset
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  // Re-sync mode if URL param changes (e.g. after callback redirect)
  useEffect(() => {
    if (searchParams.get('reset') === '1') setMode('reset')
    if (searchParams.get('error') === 'network') {
      setError("Couldn't reach the server. Check your connection and sign in again.")
    }
  }, [searchParams])

  function switchMode(next: Mode) {
    setMode(next)
    setError(null); setMessage(null); setSuggestion(null)
    setPassword(''); setNewPassword(''); setConfirmPassword('')
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null); setMessage(null); setSuggestion(null)
    setLoading(true)

    try {
      if (mode === 'signup') {
        if (!name.trim()) { setError('Please enter your name'); return }
        if (!gender) { setError('Please select your gender'); return }

        const v = validateEmail(email)
        if (!v.ok) {
          setError(v.error ?? 'Invalid email')
          if (v.suggestion) setSuggestion(v.suggestion)
          return
        }

        const { data, error } = await supabase.auth.signUp({
          email: email.trim().toLowerCase(),
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback`,
            data: { name: name.trim(), gender, deen_enabled: deenEnabled },
          },
        })

        if (error) { setError(error.message); return }

        if (data.user && data.session) {
          const row = {
            id: data.user.id,
            email: data.user.email!,
            name: name.trim(),
            gender,
            onboarding_complete: true,
          }
          const { error: upErr } = await supabase.from('users')
            .upsert({ ...row, deen_enabled: deenEnabled })
          // deen_enabled column may not exist yet (migration not run) —
          // never let that block account creation
          if (upErr) await supabase.from('users').upsert(row)
          router.push('/dashboard')
        } else {
          setMessage(
            `We sent a confirmation link to ${email.trim().toLowerCase()}. ` +
            `Click it to activate your account — no link, no account.`
          )
        }
      }

      else if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) setError(error.message)
        else router.push('/')
      }

      else if (mode === 'forgot') {
        const v = validateEmail(email)
        if (!v.ok) {
          setError(v.error ?? 'Invalid email')
          if (v.suggestion) setSuggestion(v.suggestion)
          return
        }
        const next = encodeURIComponent('/auth?reset=1')
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
          redirectTo: `${window.location.origin}/auth/callback?next=${next}`,
        })
        if (error) { setError(error.message); return }
        setMessage(
          `Reset link sent. Check ${email.trim().toLowerCase()} (and your spam folder).`
        )
      }

      else if (mode === 'reset') {
        if (newPassword.length < 6) { setError('Password must be at least 6 characters'); return }
        if (newPassword !== confirmPassword) { setError('Passwords do not match'); return }
        const { error } = await supabase.auth.updateUser({ password: newPassword })
        if (error) { setError(error.message); return }
        setMessage('Password updated. Redirecting…')
        setTimeout(() => router.push('/dashboard'), 800)
      }
    } finally {
      setLoading(false)
    }
  }

  async function handleGoogle() {
    setLoading(true); setError(null)
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    })
    if (error) { setError(error.message); setLoading(false) }
  }

  // ---------- titles ----------
  const headline = ({
    signin: { title: 'Welcome back', sub: 'Sign in to continue your journey' },
    signup: { title: 'Create account', sub: 'Start your accountability journey' },
    forgot: { title: 'Forgot password?', sub: "Enter your email and we'll send a reset link" },
    reset:  { title: 'Set a new password', sub: 'Choose a password you can remember' },
  } as const)[mode]

  const isTabbed = mode === 'signin' || mode === 'signup'

  return (
    <AuthShell>
      {/* Card */}
      <div className="anim-up anim-d2 nafs-card w-full max-w-sm p-5 sm:max-w-md sm:p-7">

        {/* Tabs (only signin/signup) */}
        {isTabbed && (
          <div className="segmented mb-5" role="tablist" aria-label="Sign in or sign up">
            <button type="button" role="tab" aria-selected={mode === 'signin'}
              onClick={() => switchMode('signin')}
              className={cn('segmented-item min-h-[40px] text-sm', mode === 'signin' && '!text-gold')}>
              Sign in
            </button>
            <button type="button" role="tab" aria-selected={mode === 'signup'}
              onClick={() => switchMode('signup')}
              className={cn('segmented-item min-h-[40px] text-sm', mode === 'signup' && '!text-gold')}>
              Sign up
            </button>
          </div>
        )}

        {/* Mode headline */}
        <div className="mb-5">
          <h2 className="text-xl font-bold leading-tight text-foreground">{headline.title}</h2>
          <p className="mt-1 text-sm leading-snug text-muted-foreground">{headline.sub}</p>
        </div>

        {error && (
          <div role="alert" className="notice notice-error mb-4 flex-col">
            <p>{error}</p>
            {suggestion && (
              <button
                type="button"
                onClick={() => { setEmail(suggestion); setSuggestion(null); setError(null) }}
                className="btn btn-sm max-w-full border border-gold/40 bg-gold/10 text-gold active:bg-gold/20"
              >
                <span className="truncate">Use {suggestion}</span>
              </button>
            )}
          </div>
        )}
        {message && (
          <div role="status"
            className="notice mb-4 border-emerald-400/30 bg-emerald-500/10 text-emerald-200 [overflow-wrap:anywhere]">
            {message}
          </div>
        )}

        {/* Google button — only on signin/signup */}
        {isTabbed && (
          <>
            <button
              onClick={handleGoogle}
              disabled={loading}
              type="button"
              className="btn btn-secondary btn-lg btn-block gap-3 text-[15px]"
            >
              <svg className="h-5 w-5 flex-shrink-0" viewBox="0 0 24 24" aria-hidden>
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
              </svg>
              Continue with Google
            </button>

            <div className="my-5 flex items-center gap-3" role="separator">
              <div className="divider flex-1" />
              <span className="flex-shrink-0 text-xs text-muted-foreground">or {mode === 'signup' ? 'sign up with email' : 'sign in with email'}</span>
              <div className="divider flex-1" />
            </div>
          </>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">

          {mode === 'signup' && (
            <>
              <div>
                <label htmlFor="auth-name" className="field-label">Full name</label>
                <input id="auth-name" type="text" value={name} onChange={(e) => setName(e.target.value)}
                  placeholder="Ahmad Siddique" required className="log-input"
                  autoComplete="name" autoCapitalize="words" enterKeyHint="next" />
              </div>

              <div role="group" aria-labelledby="auth-gender-label">
                <span id="auth-gender-label" className="field-label">Gender</span>
                <div className="grid grid-cols-2 gap-2">
                  {(['male', 'female'] as const).map((g) => (
                    <button key={g} type="button" onClick={() => setGender(g)}
                      aria-pressed={gender === g}
                      className={cn('pressable min-h-[48px] rounded-xl border text-[15px] font-medium transition-colors',
                        gender === g
                          ? 'border-gold/50 bg-gold/15 text-gold'
                          : 'border-white/10 bg-white/5 text-muted-foreground active:bg-white/10'
                      )}>
                      {g === 'male' ? 'Male' : 'Female'}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={deenEnabled}
                onClick={() => setDeenEnabled(!deenEnabled)}
                className={cn(
                  'pressable flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors',
                  deenEnabled
                    ? 'border-gold/50 bg-gold/10'
                    : 'border-white/10 bg-white/5 active:bg-white/10'
                )}
              >
                <span className="min-w-0">
                  <span className={cn('block text-[15px] font-semibold', deenEnabled ? 'text-gold' : 'text-foreground')}>
                    Faith features
                  </span>
                  <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                    Daily prayers, Qur&apos;an &amp; deen tracking (for Muslim users)
                  </span>
                </span>
                <span aria-hidden className={cn(
                  'relative h-7 w-12 shrink-0 rounded-full transition-colors',
                  deenEnabled ? 'bg-gold' : 'bg-white/15'
                )}>
                  <span className={cn(
                    'absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform duration-200',
                    deenEnabled && 'translate-x-5'
                  )} />
                </span>
              </button>
            </>
          )}

          {/* Email — for signin/signup/forgot */}
          {(isTabbed || mode === 'forgot') && (
            <div>
              <label htmlFor="auth-email" className="field-label">Email</label>
              <input id="auth-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                placeholder="ahmad@example.com" required className="log-input" autoComplete="email"
                inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                enterKeyHint={mode === 'forgot' ? 'send' : 'next'} />
            </div>
          )}

          {/* Password — for signin/signup */}
          {isTabbed && (
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-3">
                <label htmlFor="auth-password" className="field-label !mb-0">Password</label>
                {mode === 'signin' && (
                  <button type="button" onClick={() => switchMode('forgot')}
                    className="pressable-dim -my-3 -mr-2 inline-flex min-h-[44px] items-center px-2 text-[13px] font-medium text-gold">
                    Forgot?
                  </button>
                )}
              </div>
              <PasswordInput id="auth-password" value={password} onChange={setPassword}
                required minLength={6}
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} />
              {mode === 'signup' && (
                <p className="field-hint">At least 6 characters</p>
              )}
            </div>
          )}

          {/* Reset password fields */}
          {mode === 'reset' && (
            <>
              <div>
                <label htmlFor="auth-new-password" className="field-label">New password</label>
                <PasswordInput id="auth-new-password" value={newPassword} onChange={setNewPassword}
                  required minLength={6} autoComplete="new-password" />
                <p className="field-hint">At least 6 characters</p>
              </div>
              <div>
                <label htmlFor="auth-confirm-password" className="field-label">Confirm new password</label>
                <PasswordInput id="auth-confirm-password" value={confirmPassword} onChange={setConfirmPassword}
                  required minLength={6} autoComplete="new-password" />
              </div>
            </>
          )}

          <button type="submit" disabled={loading} aria-busy={loading}
            className="btn btn-gold btn-lg btn-block !mt-5">
            {loading && <Loader2 size={18} className="animate-spin" aria-hidden />}
            {loading
              ? 'Please wait…'
              : mode === 'signup' ? 'Create account'
              : mode === 'signin' ? 'Sign in'
              : mode === 'forgot' ? 'Send reset link'
              : 'Update password'}
          </button>

          {/* Back to sign-in (forgot/reset) */}
          {(mode === 'forgot' || mode === 'reset') && (
            <button type="button" onClick={() => switchMode('signin')}
              className="btn btn-ghost btn-block">
              <ChevronLeft size={16} aria-hidden /> Back to sign in
            </button>
          )}
        </form>
      </div>
    </AuthShell>
  )
}

/** Brand moment + footer around the card. Shared with the Suspense fallback
 *  so the screen does not jump when the form mounts. */
function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-app flex flex-col items-center px-4 pb-[calc(var(--safe-bottom)+1.5rem)] pt-[calc(var(--safe-top)+2rem)] sm:justify-center sm:px-6 sm:py-10">
      {/* Brand moment */}
      <div className="mb-7 flex flex-col items-center text-center">
        <div className="anim-up h-[76px] w-[76px] overflow-hidden rounded-[22px]
                        shadow-[0_16px_40px_rgba(201,162,39,0.18)] ring-1 ring-gold/25 sm:h-[88px] sm:w-[88px] sm:rounded-[26px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/icon.svg" alt="" width={88} height={88} className="h-full w-full" />
        </div>
        <h1 className="anim-up anim-d1 mt-4 text-[32px] font-semibold leading-none tracking-tight text-foreground sm:text-[34px]">
          NAFS
        </h1>
        <p className="anim-up anim-d1 mt-2 text-sm text-muted-foreground">
          The mirror that doesn&apos;t lie.
        </p>
        <div className="anim-up anim-d1 mt-4 flex flex-wrap items-center justify-center gap-1.5">
          {['Habits', 'Goals', 'Health', 'AI Coach'].map((t) => (
            <span key={t} className="badge px-2.5 py-1 font-medium">
              {t}
            </span>
          ))}
        </div>
      </div>

      {children}

      {/* Footer */}
      <p className="anim-up anim-d3 mt-7 max-w-xs text-center text-xs leading-relaxed text-muted-foreground">
        Discipline is choosing what you want most
        <br />over what you want now.
      </p>
    </div>
  )
}

export default function AuthPage() {
  return (
    <Suspense
      fallback={
        <AuthShell>
          <div aria-hidden className="nafs-card w-full max-w-sm space-y-4 p-5 sm:max-w-md sm:p-7">
            <div className="skeleton h-12 w-full rounded-xl" />
            <div className="skeleton h-6 w-40" />
            <div className="skeleton h-[52px] w-full rounded-2xl" />
            <div className="skeleton h-12 w-full rounded-xl" />
            <div className="skeleton h-12 w-full rounded-xl" />
            <div className="skeleton h-[52px] w-full rounded-2xl" />
          </div>
        </AuthShell>
      }
    >
      <AuthInner />
    </Suspense>
  )
}
