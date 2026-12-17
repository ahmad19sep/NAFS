'use client'

export const dynamic = 'force-dynamic'

import { useState, useEffect, useMemo, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import { validateEmail } from '@/lib/email-validator'
import PasswordInput from '@/components/PasswordInput'
import { ChevronLeft, Loader2, MailCheck, Check, Flame, Target, Sparkles, AlertCircle } from 'lucide-react'

type Mode = 'signin' | 'signup' | 'forgot' | 'reset'
type Gender = 'male' | 'female' | 'prefer_not_to_say'
/** A "check your inbox" screen shown after an email has been sent. */
type Sent = { kind: 'confirm' | 'reset'; email: string }

const MIN_PASSWORD = 6

/** Supabase's wording, turned into something a person would say. */
function friendlyError(message: string | undefined | null): string {
  const m = (message ?? '').toLowerCase()
  if (!m) return 'Something went wrong. Please try again.'
  if (m.includes('invalid login credentials')) return 'That email and password do not match. Check them and try again.'
  if (m.includes('email not confirmed')) return 'Confirm your email first — open the link we sent you, then sign in.'
  if (m.includes('already registered') || m.includes('already been registered')) return 'An account with this email already exists. Sign in instead.'
  if (m.includes('rate limit') || m.includes('too many') || m.includes('security purposes')) return 'Too many attempts. Wait a minute and try again.'
  if (m.includes('failed to fetch') || m.includes('network') || m.includes('load failed')) return "Couldn't reach the server. Check your connection and try again."
  if (m.includes('should be different')) return 'Choose a password you have not used before.'
  if (m.includes('session') && m.includes('missing')) return 'This reset link has expired. Request a new one.'
  return message as string
}

/** 0 = too short, 1 = weak, 2 = good, 3 = strong. */
function passwordStrength(pw: string): 0 | 1 | 2 | 3 {
  if (pw.length < MIN_PASSWORD) return 0
  let score = 1
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length
  if (pw.length >= 8 && variety >= 2) score = 2
  if (pw.length >= 12 && variety >= 3) score = 3
  return score as 1 | 2 | 3
}

function AuthInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const supabase = useMemo(() => createClient(), [])

  const initialMode: Mode = searchParams.get('reset') === '1' ? 'reset' : 'signin'
  const [mode, setMode] = useState<Mode>(initialMode)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [suggestion, setSuggestion] = useState<string | null>(null)
  const [sent, setSent] = useState<Sent | null>(null)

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

  // Warm the screen a successful sign-in lands on.
  useEffect(() => { router.prefetch('/dashboard') }, [router])

  function switchMode(next: Mode) {
    setMode(next)
    setSent(null)
    setError(null); setMessage(null); setSuggestion(null)
    setPassword(''); setNewPassword(''); setConfirmPassword('')
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (loading) return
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

        if (error) { setError(friendlyError(error.message)); return }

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
          setSent({ kind: 'confirm', email: email.trim().toLowerCase() })
        }
      }

      else if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (error) setError(friendlyError(error.message))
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
        if (error) { setError(friendlyError(error.message)); return }
        setSent({ kind: 'reset', email: email.trim().toLowerCase() })
      }

      else if (mode === 'reset') {
        if (newPassword.length < MIN_PASSWORD) { setError(`Password must be at least ${MIN_PASSWORD} characters`); return }
        if (newPassword !== confirmPassword) { setError('Passwords do not match'); return }
        const { error } = await supabase.auth.updateUser({ password: newPassword })
        if (error) { setError(friendlyError(error.message)); return }
        setMessage('Password updated. Taking you in…')
        setTimeout(() => router.push('/dashboard'), 800)
      }
    } catch (err: unknown) {
      setError(friendlyError(err instanceof Error ? err.message : 'network'))
    } finally {
      setLoading(false)
    }
  }

  async function handleGoogle() {
    setLoading(true); setError(null)
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: `${window.location.origin}/auth/callback` },
      })
      if (error) { setError(friendlyError(error.message)); setLoading(false) }
    } catch (err: unknown) {
      setError(friendlyError(err instanceof Error ? err.message : 'network'))
      setLoading(false)
    }
  }

  // ---------- titles ----------
  const headline = ({
    signin: { title: 'Welcome back', sub: 'Sign in to pick up where you left off.' },
    signup: { title: 'Create your account', sub: 'It takes less than a minute.' },
    forgot: { title: 'Forgot your password?', sub: "Enter your email and we'll send a reset link." },
    reset:  { title: 'Set a new password', sub: 'Choose one you will remember.' },
  } as const)[mode]

  const isTabbed = mode === 'signin' || mode === 'signup'
  const confirmMismatch = mode === 'reset' && confirmPassword.length > 0 && newPassword !== confirmPassword

  // ---------- "Check your inbox" ----------
  if (sent) {
    return (
      <AuthShell>
        <div className="anim-up nafs-card w-full max-w-sm p-6 text-center sm:max-w-md sm:p-8" role="status">
          <div className="anim-pop mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-emerald-400/30 bg-emerald-500/10 text-emerald-300" aria-hidden>
            <MailCheck size={28} />
          </div>
          <h2 className="mt-4 text-xl font-bold leading-tight text-foreground">Check your inbox</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {sent.kind === 'confirm' ? 'We sent a confirmation link to' : 'We sent a password reset link to'}
          </p>
          <p className="selectable mt-1 text-[15px] font-semibold text-foreground [overflow-wrap:anywhere]">{sent.email}</p>
          <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">
            {sent.kind === 'confirm'
              ? 'Open it on this device to activate your account. Nothing there? Check spam, or try again with a different address.'
              : 'Open it on this device to choose a new password. Nothing there? Check your spam folder.'}
          </p>
          <div className="mt-6 space-y-2">
            <button type="button" onClick={() => switchMode('signin')} className="btn btn-gold btn-lg btn-block">
              Back to sign in
            </button>
            <button type="button"
              onClick={() => { setSent(null); setError(null) }}
              className="btn btn-ghost btn-block">
              Use a different email
            </button>
          </div>
        </div>
      </AuthShell>
    )
  }

  return (
    <AuthShell>
      {/* Card */}
      <div className="anim-up anim-d2 nafs-card w-full max-w-sm p-5 sm:max-w-md sm:p-7">

        {/* Tabs (only signin/signup) */}
        {isTabbed && (
          <div className="segmented mb-6" role="tablist" aria-label="Sign in or sign up">
            <button type="button" role="tab" aria-selected={mode === 'signin'}
              onClick={() => switchMode('signin')}
              className="segmented-item min-h-[44px] text-sm">
              Sign in
            </button>
            <button type="button" role="tab" aria-selected={mode === 'signup'}
              onClick={() => switchMode('signup')}
              className="segmented-item min-h-[44px] text-sm">
              Create account
            </button>
          </div>
        )}

        {/* Mode headline */}
        <div key={mode} className="anim-fade mb-5">
          <h2 className="text-[22px] font-bold leading-tight text-foreground">{headline.title}</h2>
          <p className="mt-1 text-sm leading-snug text-muted-foreground">{headline.sub}</p>
        </div>

        {error && (
          <div role="alert" className="notice notice-error anim-fade mb-4">
            <AlertCircle size={17} aria-hidden className="mt-px flex-shrink-0" />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="[overflow-wrap:anywhere]">{error}</p>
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
          </div>
        )}
        {message && (
          <div role="status"
            className="notice anim-fade mb-4 border-emerald-400/30 bg-emerald-500/10 text-emerald-200 [overflow-wrap:anywhere]">
            <Check size={17} aria-hidden className="mt-px flex-shrink-0" />
            <span className="min-w-0">{message}</span>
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
              <span className="flex-shrink-0 text-xs text-muted-foreground">or with email</span>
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
                  placeholder="Your name" required className="log-input"
                  autoComplete="name" autoCapitalize="words" enterKeyHint="next" />
              </div>

              <div role="group" aria-labelledby="auth-gender-label">
                <span id="auth-gender-label" className="field-label">Gender</span>
                <div className="grid grid-cols-2 gap-2">
                  {(['male', 'female'] as const).map((g) => (
                    <button key={g} type="button" onClick={() => setGender(g)}
                      aria-pressed={gender === g}
                      className={cn('pressable flex min-h-[48px] items-center justify-center gap-2 rounded-xl border text-[15px] font-medium transition-colors',
                        gender === g
                          ? 'border-gold/50 bg-gold/15 text-gold'
                          : 'border-white/10 bg-white/5 text-muted-foreground active:bg-white/10'
                      )}>
                      {gender === g && <Check size={16} strokeWidth={2.5} aria-hidden className="anim-pop" />}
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
                  'relative h-7 w-12 shrink-0 rounded-full transition-colors duration-200',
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
                placeholder="you@example.com" required className="log-input" autoComplete="email"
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
                    Forgot password?
                  </button>
                )}
              </div>
              <PasswordInput id="auth-password" value={password} onChange={setPassword}
                required minLength={MIN_PASSWORD}
                placeholder={mode === 'signup' ? 'Create a password' : 'Your password'}
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} />
              {mode === 'signup' && <StrengthMeter password={password} />}
            </div>
          )}

          {/* Reset password fields */}
          {mode === 'reset' && (
            <>
              <div>
                <label htmlFor="auth-new-password" className="field-label">New password</label>
                <PasswordInput id="auth-new-password" value={newPassword} onChange={setNewPassword}
                  required minLength={MIN_PASSWORD} autoComplete="new-password" placeholder="Create a password" />
                <StrengthMeter password={newPassword} />
              </div>
              <div>
                <label htmlFor="auth-confirm-password" className="field-label">Confirm new password</label>
                <PasswordInput id="auth-confirm-password" value={confirmPassword} onChange={setConfirmPassword}
                  required minLength={MIN_PASSWORD} autoComplete="new-password" placeholder="Type it again" />
                {confirmMismatch && <p className="field-error" role="status">These do not match yet.</p>}
              </div>
            </>
          )}

          <button type="submit" disabled={loading} aria-busy={loading}
            className="btn btn-gold btn-lg btn-block !mt-6">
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

        {isTabbed && (
          <p className="mt-5 text-center text-[13px] text-muted-foreground">
            {mode === 'signin' ? 'New to NAFS?' : 'Already have an account?'}{' '}
            <button type="button" onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')}
              className="pressable-dim -my-3 inline-flex min-h-[44px] items-center px-1 font-semibold text-gold">
              {mode === 'signin' ? 'Create an account' : 'Sign in'}
            </button>
          </p>
        )}
      </div>
    </AuthShell>
  )
}

const STRENGTH = [
  { label: `At least ${MIN_PASSWORD} characters`, bar: 'bg-white/25', text: 'text-muted-foreground' },
  { label: 'Weak — add length, numbers or symbols', bar: 'bg-orange-400', text: 'text-orange-300' },
  { label: 'Good', bar: 'bg-gold', text: 'text-gold' },
  { label: 'Strong', bar: 'bg-emerald-400', text: 'text-emerald-300' },
] as const

/** Three-segment strength bar with the level spelled out beneath it. */
function StrengthMeter({ password }: { password: string }) {
  const level = password ? passwordStrength(password) : 0
  const s = STRENGTH[level]
  return (
    <div className="mt-2">
      <div className="flex gap-1" aria-hidden>
        {[1, 2, 3].map((n) => (
          <span key={n} className={cn('h-1 flex-1 rounded-full transition-colors duration-200',
            password && level >= n ? s.bar : 'bg-white/10')} />
        ))}
      </div>
      <p className={cn('mt-1.5 text-xs leading-snug', password ? s.text : 'text-muted-foreground')} aria-live="polite">
        {password ? s.label : STRENGTH[0].label}
      </p>
    </div>
  )
}

const VALUE_PROPS = [
  { icon: Flame, title: 'Habits that hold', text: 'Streaks, time targets and reminders that keep you honest every day.' },
  { icon: Target, title: 'Goals with a plan', text: 'Turn a dream into weekly steps and see exactly how far you are.' },
  { icon: Sparkles, title: 'A coach that reads your data', text: 'A nightly verdict from what you actually did, not what you meant to do.' },
] as const

/** Brand moment + footer around the card. Shared with the Suspense fallback
 *  so the screen does not jump when the form mounts. On large screens the
 *  brand sits beside the form. */
function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-app flex flex-col items-center px-4 pb-[calc(var(--safe-bottom)+1.5rem)] pt-[calc(var(--safe-top)+2rem)] sm:justify-center sm:px-6 sm:py-10 lg:flex-row lg:justify-center lg:gap-16 lg:px-10">
      {/* Brand moment */}
      <div className="mb-7 flex flex-col items-center text-center lg:mb-0 lg:max-w-sm lg:items-start lg:text-left">
        <div className="anim-up h-[76px] w-[76px] overflow-hidden rounded-[22px]
                        shadow-[0_16px_40px_rgba(201,162,39,0.18)] ring-1 ring-gold/25 sm:h-[88px] sm:w-[88px] sm:rounded-[26px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/icon.svg" alt="" width={88} height={88} className="h-full w-full" />
        </div>
        <h1 className="anim-up anim-d1 mt-4 text-[32px] font-semibold leading-none tracking-tight text-foreground sm:text-[34px] lg:mt-6 lg:text-[44px]">
          NAFS
        </h1>
        <p className="anim-up anim-d1 mt-2 text-[15px] text-muted-foreground lg:mt-3 lg:text-lg">
          The mirror that doesn&apos;t lie.
        </p>

        {/* Value props: desktop only, so the phone gets to the form at once */}
        <ul className="anim-up anim-d2 mt-8 hidden space-y-5 lg:block">
          {VALUE_PROPS.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex gap-3.5">
              <span className="icon-tile icon-tile-gold" aria-hidden><Icon size={18} /></span>
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold text-foreground">{title}</span>
                <span className="mt-0.5 block text-sm leading-relaxed text-muted-foreground">{text}</span>
              </span>
            </li>
          ))}
        </ul>

        <p className="anim-up anim-d3 mt-8 hidden max-w-xs text-sm italic leading-relaxed text-muted-foreground lg:block">
          Discipline is choosing what you want most over what you want now.
        </p>
      </div>

      <div className="flex w-full flex-col items-center lg:w-auto lg:min-w-[28rem]">
        {children}

        {/* Footer */}
        <p className="anim-up anim-d3 mt-7 max-w-xs text-center text-xs leading-relaxed text-muted-foreground lg:hidden">
          Discipline is choosing what you want most
          <br />over what you want now.
        </p>
      </div>
    </div>
  )
}

export default function AuthPage() {
  return (
    <Suspense
      fallback={
        <AuthShell>
          <div aria-hidden className="nafs-card w-full max-w-sm space-y-4 p-5 sm:max-w-md sm:p-7">
            <div className="skeleton h-[54px] w-full rounded-xl" />
            <div className="skeleton h-7 w-40" />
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
