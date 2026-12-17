'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { cn, scoreColor } from '@/lib/utils'
import {
  Pencil, KeyRound, Share2, BarChart3, Download, Bell, Globe,
  Info, LogOut, ChevronRight, Check, X, Loader2, Mail, Camera, Trash2,
  UserCircle2, Briefcase, MapPin, Cake, Heart, Send, Award, Lock, AlertTriangle, Printer,
  Lightbulb, MoonStar, Palette,
} from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import Sheet from '@/components/ui/Sheet'
import { BADGES, TIER_COLORS, type BadgeDef } from '@/lib/badges'
import { levelFor } from '@/lib/levels'
import { enablePush, pushSupported } from '@/lib/push'
import LifeNotes from '@/components/LifeNotes'
import type { CoachNote } from '@/lib/coach-notes'

interface DayScore { date: string; pct: number; earned: number; max: number }
interface Props {
  profile: any
  dailyScores: DayScore[]
  earnedBadges: Record<string, string>  // badge_id → earned_at ISO
  /** Distinct days with anything recorded, all time. Drives the level.
   *  Named apart from the 30-day `daysLogged` the stats card computes below. */
  lifetimeDays: number
  /** Answers to the coach's life questions, newest first. */
  lifeNotes: CoachNote[]
}

export default function ProfileClient({ profile, dailyScores, earnedBadges, lifetimeDays, lifeNotes }: Props) {
  const router = useRouter()
  const supabase = createClient()

  const fileRef = useRef<HTMLInputElement>(null)

  // Defensive name chain — treat known placeholders as empty so a real name wins
  const PLACEHOLDERS_LOWER = new Set(['', 'friend', 'no name', 'user'])
  const emailPrefix = (profile?.email as string | undefined)?.split('@')[0] ?? ''
  const rawProfileName: string = ((profile?.name as string | undefined) ?? '').trim()
  const resolvedName: string =
    PLACEHOLDERS_LOWER.has(rawProfileName.toLowerCase())
      ? (emailPrefix || 'Friend')
      : rawProfileName

  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(resolvedName)
  const [avatarUrl, setAvatarUrl] = useState<string | null>(profile?.avatar_url ?? null)
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [resetSending, setResetSending] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)

  // "About me" sheet state
  const initialAbout = (profile?.about_me ?? {}) as {
    bio?: string; occupation?: string; birth_date?: string; location?: string; interests?: string[]
  }
  const [aboutOpen, setAboutOpen] = useState(false)
  const [aboutBio, setAboutBio] = useState(initialAbout.bio ?? '')
  const [aboutOccupation, setAboutOccupation] = useState(initialAbout.occupation ?? '')
  const [aboutBirthDate, setAboutBirthDate] = useState(initialAbout.birth_date ?? '')
  const [aboutLocation, setAboutLocation] = useState(initialAbout.location ?? '')
  const [aboutInterests, setAboutInterests] = useState((initialAbout.interests ?? []).join(', '))
  const [aboutSaving, setAboutSaving] = useState(false)
  const [aboutMe, setAboutMe] = useState(initialAbout)
  const aboutFilled = !!(aboutMe.bio || aboutMe.occupation || aboutMe.birth_date || aboutMe.location || (aboutMe.interests?.length))

  // Nightly verdict pref. Still stored as notify_email_daily — the column is
  // reused rather than migrated now that delivery is push rather than email.
  const [emailDaily, setEmailDaily]   = useState<boolean>(!!profile?.notify_email_daily)
  const [deenOn, setDeenOn]           = useState<boolean>((profile?.deen_enabled ?? true) as boolean)
  const [pushOn, setPushOn]           = useState<boolean>(
    !!profile?.push_subscription && profile?.notifications_enabled !== false
  )
  const [savingPref, setSavingPref]   = useState<string | null>(null)
  const [sendingTest, setSendingTest] = useState<'daily' | null>(null)

  // Delete account
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteText, setDeleteText] = useState('')
  const [deleting, setDeleting] = useState(false)

  // Theme (persisted in localStorage; applied on <html data-theme>)
  const [theme, setTheme] = useState<string>('midnight')
  useEffect(() => {
    try { setTheme(localStorage.getItem('ascend-theme') || 'midnight') } catch {}
  }, [])
  function applyTheme(t: string) {
    setTheme(t)
    try { localStorage.setItem('ascend-theme', t) } catch {}
    if (t === 'midnight') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = t
  }

  // Timezone — auto-detect from the device and keep the DB in sync
  const detectedTz = typeof Intl !== 'undefined'
    ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC'
  useEffect(() => {
    if (!detectedTz || detectedTz === profile?.timezone) return
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user) supabase.from('users').update({ timezone: detectedTz }).eq('id', user.id).then(() => {})
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Badges
  const [badgeOpen, setBadgeOpen] = useState<BadgeDef | null>(null)
  // Stable close handlers: Sheet re-subscribes its key listener when onClose changes.
  const closeBadge = useCallback(() => setBadgeOpen(null), [])
  const closeAbout = useCallback(() => setAboutOpen(false), [])
  const closeDelete = useCallback(() => { if (!deleting) setDeleteOpen(false) }, [deleting])
  const earnedCount = Object.keys(earnedBadges).length
  const totalCount  = BADGES.length

  async function shareBadge(b: BadgeDef) {
    const text =
      `${b.emoji} I just earned the "${b.name}" badge on NAFS!\n` +
      `${b.description}\n\n` +
      `Tracking my self-accountability journey, one day at a time.`
    try {
      if (typeof navigator !== 'undefined' && (navigator as any).share) {
        await (navigator as any).share({ title: `NAFS — ${b.name}`, text })
      } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text)
        flash('ok', 'Copied to clipboard')
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') flash('err', 'Share failed')
    }
  }

  // Stats — computed from the same engagement-aware daily scores as the dashboard
  const { avgScore, bestScore, daysLogged } = useMemo(() => {
    const validDays = dailyScores.filter((d) => d.max > 0)
    return {
      avgScore: validDays.length > 0
        ? Math.round(validDays.reduce((s, d) => s + d.pct, 0) / validDays.length) : 0,
      bestScore: validDays.length > 0 ? Math.max(...validDays.map((d) => d.pct)) : 0,
      daysLogged: validDays.length,
    }
  }, [dailyScores])

  function flash(type: 'ok' | 'err', text: string) {
    setToast({ type, text })
    setTimeout(() => setToast(null), 2500)
  }

  async function saveName() {
    const trimmed = name.trim()
    if (!trimmed) { flash('err', 'Name cannot be empty'); return }
    setSaving(true)
    try {
      const { data: { user }, error: authErr } = await supabase.auth.getUser()
      if (authErr || !user) { flash('err', 'Not signed in'); setSaving(false); return }

      const { data, error } = await supabase
        .from('users')
        .update({ name: trimmed })
        .eq('id', user.id)
        .select()
        .maybeSingle()

      if (error) { flash('err', error.message); setSaving(false); return }
      if (!data)  { flash('err', 'Update was blocked (RLS). Are you signed in?'); setSaving(false); return }

      setSaving(false)
      setEditing(false)
      flash('ok', 'Name updated')
      router.refresh()
    } catch (e: any) {
      setSaving(false)
      flash('err', e?.message || 'Save failed')
    }
  }

  async function onAvatarPicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''  // reset so picking the same file again still fires
    if (!file) return
    if (!file.type.startsWith('image/')) { flash('err', 'Pick an image file'); return }
    if (file.size > 5 * 1024 * 1024) { flash('err', 'Max 5MB'); return }

    setUploadingAvatar(true)
    try {
      const { data: { user }, error: authErr } = await supabase.auth.getUser()
      if (authErr || !user) { flash('err', 'Not signed in'); setUploadingAvatar(false); return }

      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase()
      const path = `${user.id}.${ext}`

      const { error: upErr } = await supabase.storage
        .from('avatars')
        .upload(path, file, { upsert: true, contentType: file.type })
      if (upErr) { flash('err', upErr.message); setUploadingAvatar(false); return }

      const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path)
      const finalUrl = `${pub.publicUrl}?v=${Date.now()}`

      const { error: dbErr } = await supabase
        .from('users')
        .update({ avatar_url: finalUrl })
        .eq('id', user.id)
      if (dbErr) { flash('err', dbErr.message); setUploadingAvatar(false); return }

      setAvatarUrl(finalUrl)
      setUploadingAvatar(false)
      flash('ok', 'Profile picture updated')
      router.refresh()
    } catch (e: any) {
      setUploadingAvatar(false)
      flash('err', e?.message || 'Upload failed')
    }
  }

  async function removeAvatar() {
    if (!avatarUrl) return
    if (!confirm('Remove profile picture?')) return
    setUploadingAvatar(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { setUploadingAvatar(false); return }

      // Best-effort delete from storage (ignore failure)
      try {
        const match = avatarUrl.match(/avatars\/([^?]+)/)
        if (match) await supabase.storage.from('avatars').remove([match[1]])
      } catch {}

      const { error } = await supabase.from('users').update({ avatar_url: null }).eq('id', user.id)
      if (error) { flash('err', error.message); setUploadingAvatar(false); return }
      setAvatarUrl(null)
      setUploadingAvatar(false)
      flash('ok', 'Profile picture removed')
      router.refresh()
    } catch (e: any) {
      setUploadingAvatar(false)
      flash('err', e?.message || 'Remove failed')
    }
  }

  async function resetPassword() {
    if (!profile?.email) return
    setResetSending(true)
    const next = encodeURIComponent('/auth?reset=1')
    const { error } = await supabase.auth.resetPasswordForEmail(profile.email, {
      redirectTo: `${window.location.origin}/auth/callback?next=${next}`,
    })
    setResetSending(false)
    if (error) { flash('err', error.message); return }
    flash('ok', `Reset link sent to ${profile.email}`)
  }

  async function shareProgress() {
    setSharing(true)
    const text =
      `🌙 NAFS — my self-accountability journey\n\n` +
      `Avg score · ${avgScore}%\n` +
      `Best day · ${bestScore}%\n` +
      `Days logged · ${daysLogged}\n\n` +
      `Building consistency, one day at a time.`

    try {
      if (typeof navigator !== 'undefined' && (navigator as any).share) {
        await (navigator as any).share({ title: 'My NAFS progress', text })
        flash('ok', 'Shared')
      } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text)
        flash('ok', 'Copied to clipboard')
      } else {
        flash('err', 'Sharing not supported on this device')
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') flash('err', 'Share failed')
    }
    setSharing(false)
  }

  async function exportData() {
    const data = {
      profile: { name: profile.name, email: profile.email },
      daily_scores: dailyScores,
      exported_at: new Date().toISOString(),
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `nafs-export-${new Date().toISOString().split('T')[0]}.json`
    a.click()
    URL.revokeObjectURL(url)
    flash('ok', 'Export downloaded')
  }

  async function signOut() {
    setSigningOut(true)
    await supabase.auth.signOut()
    router.push('/auth')
  }

  async function deleteAccount() {
    if (deleteText !== 'DELETE') return
    setDeleting(true)
    try {
      const res = await fetch('/api/user/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE' }),
      })
      if (!res.ok) {
        const b = await res.json().catch(() => ({}))
        flash('err', b?.error || 'Delete failed')
        setDeleting(false)
        return
      }
      router.push('/auth')
    } catch (e: any) {
      flash('err', e?.message || 'Network error')
      setDeleting(false)
    }
  }

  async function toggleEmailPref(key: 'notify_email_daily', value: boolean) {
    // Optimistic: the switch moves at once and rolls back if the write fails.
    setSavingPref(key)
    if (key === 'notify_email_daily') setEmailDaily(value)
    const rollback = () => { if (key === 'notify_email_daily') setEmailDaily(!value) }
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { rollback(); flash('err', 'Not signed in'); return }
      const { error } = await supabase.from('users').update({ [key]: value }).eq('id', user.id)
      if (error) { rollback(); flash('err', error.message); return }
    } catch (e) {
      rollback(); flash('err', (e as Error)?.message || 'Network error'); return
    } finally {
      setSavingPref(null)
    }
    flash('ok', value ? 'Email reports enabled' : 'Email reports disabled')
  }

  async function toggleDeen(value: boolean) {
    setSavingPref('deen_enabled')
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setSavingPref(null); flash('err', 'Not signed in'); return }
    const { error } = await supabase.from('users').update({ deen_enabled: value }).eq('id', user.id)
    setSavingPref(null)
    if (error) { flash('err', error.message); return }
    setDeenOn(value)
    flash('ok', value ? 'Faith features enabled' : 'Faith features hidden')
    router.refresh()
  }

  async function togglePush(value: boolean) {
    setSavingPref('push')
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { flash('err', 'Not signed in'); return }

      if (value) {
        const r = await enablePush()
        if (!r.ok) {
          const msg =
            r.reason === 'unsupported'
              ? 'Not supported here. On iPhone: install NAFS to your home screen first (Share → Add to Home Screen), then enable from inside the app.'
              : r.reason === 'denied'
                ? 'Permission denied. Allow notifications for NAFS in your phone settings, then try again.'
                : 'Could not subscribe. Try again.'
          flash('err', msg)
          return
        }
        await supabase.from('users').update({ notifications_enabled: true }).eq('id', user.id)
        setPushOn(true)
        flash('ok', 'Notifications on — sending a test…')
        fetch('/api/notifications/test', { method: 'POST' }).catch(() => {})
      } else {
        await supabase.from('users').update({ notifications_enabled: false }).eq('id', user.id)
        setPushOn(false)
        flash('ok', 'Notifications off')
      }
    } finally {
      setSavingPref(null)
    }
  }

  async function sendTestPush() {
    setSendingTest('push' as any)
    try {
      const res = await fetch('/api/notifications/test', { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) flash('err', data?.error || 'Test failed')
      else flash('ok', 'Sent! Check your notifications.')
    } catch (e: any) {
      flash('err', e?.message || 'Network error')
    }
    setSendingTest(null)
  }

  async function sendTestReport(which: 'daily') {
    setSendingTest(which)
    try {
      const res = await fetch('/api/cron/daily-report?test=1')
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { flash('err', data?.error || 'Failed to send'); return }
      flash('ok', `${which === 'daily' ? 'Daily' : 'Weekly'} test sent to ${profile?.email}`)
    } catch (e: any) {
      flash('err', e?.message || 'Network error')
    }
    setSendingTest(null)
  }

  async function saveAbout() {
    setAboutSaving(true)
    const interests = aboutInterests
      .split(',').map((s) => s.trim()).filter(Boolean).slice(0, 12)
    const payload: Record<string, any> = {
      bio: aboutBio.trim() || undefined,
      occupation: aboutOccupation.trim() || undefined,
      birth_date: aboutBirthDate || undefined,
      location: aboutLocation.trim() || undefined,
      interests: interests.length ? interests : undefined,
    }
    // Strip undefined keys
    const clean = Object.fromEntries(Object.entries(payload).filter(([, v]) => v !== undefined))
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { setAboutSaving(false); flash('err', 'Not signed in'); return }
      const { error } = await supabase.from('users')
        .update({ about_me: clean }).eq('id', user.id)
      setAboutSaving(false)
      if (error) { flash('err', error.message); return }
      setAboutMe(clean)
      setAboutOpen(false)
      flash('ok', 'About you updated')
    } catch (e: any) {
      setAboutSaving(false)
      flash('err', e?.message || 'Save failed')
    }
  }

  const memberSince = (() => {
    const raw = profile?.created_at
    if (!raw) return null
    const d = new Date(raw)
    if (isNaN(d.getTime())) return null
    return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
  })()
  const lvl = levelFor(lifetimeDays)
  const badgeTone = badgeOpen ? TIER_COLORS[badgeOpen.tier] : null
  const badgeEarnedAt = badgeOpen ? earnedBadges[badgeOpen.id] : undefined

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="Settings"
        subtitle={new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
      />

      {/* Profile hero card */}
      <div className="nafs-card-gold p-5">
        <div className="flex items-center gap-4">
          {/* Avatar with upload */}
          <div className="relative flex-shrink-0">
            <input ref={fileRef} type="file" accept="image/*"
              className="hidden" onChange={onAvatarPicked} tabIndex={-1} aria-hidden />
            <button
              type="button"
              onClick={() => !uploadingAvatar && fileRef.current?.click()}
              disabled={uploadingAvatar}
              aria-label="Change profile picture"
              className="pressable relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl
                         border border-gold/30 bg-gradient-to-br from-primary to-teal-light
                         text-2xl font-bold text-gold shadow-lg disabled:opacity-60 md:h-20 md:w-20">
              {avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <span aria-hidden>{((name || emailPrefix || 'N').trim()[0] ?? 'N').toUpperCase()}</span>
              )}
              {uploadingAvatar && (
                <span className="absolute inset-0 flex items-center justify-center bg-black/50">
                  <Loader2 size={18} className="animate-spin text-white" aria-hidden />
                </span>
              )}
            </button>
            {/* Camera badge */}
            <span className="pointer-events-none absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center
                             rounded-full border-2 border-background bg-gold shadow-md" aria-hidden>
              <Camera size={11} className="stroke-[2.5] text-[#0b1a2b]" />
            </span>
          </div>

          <div className="min-w-0 flex-1">
            {editing ? (
              <div className="flex items-center gap-1.5">
                <input value={name} onChange={(e) => setName(e.target.value)}
                  aria-label="Your name"
                  className="log-input min-w-0 flex-1 px-3 font-semibold"
                  autoFocus autoComplete="name" enterKeyHint="done"
                  onKeyDown={(e) => e.key === 'Enter' && saveName()} />
                <button type="button" onClick={saveName} disabled={saving || !name.trim()}
                  aria-label="Save name"
                  className="btn btn-teal w-11 flex-shrink-0 px-0">
                  {saving ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Check size={18} aria-hidden />}
                </button>
                <button type="button" onClick={() => { setEditing(false); setName(profile?.name ?? '') }}
                  aria-label="Cancel editing name"
                  className="icon-btn icon-btn-solid">
                  <X size={18} aria-hidden />
                </button>
              </div>
            ) : (
              <>
                <p className="truncate text-lg font-bold leading-tight text-foreground md:text-xl">{name || emailPrefix || 'Friend'}</p>
                <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{profile?.email}</p>
                {memberSince && (
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    Member since {memberSince}
                  </p>
                )}
              </>
            )}
          </div>
          {!editing && (
            <button type="button" onClick={() => setEditing(true)} aria-label="Edit name"
              className="icon-btn icon-btn-solid">
              <Pencil size={16} aria-hidden />
            </button>
          )}
        </div>

        {/* Quick stats row */}
        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/10 pt-4">
          <Stat label="Avg" value={`${avgScore}%`} valClass={scoreColor(avgScore)} />
          <Stat label="Best" value={`${bestScore}%`} valClass={scoreColor(bestScore)} />
          <Stat label="Days" value={String(daysLogged)} valClass="text-foreground" />
        </div>
      </div>

      {/* Toast — fixed overlay so it never shifts the page layout. Sits above
          sheets on purpose: errors raised from inside a sheet must be seen. */}
      <div className="pointer-events-none fixed inset-x-0 top-safe z-[80] flex justify-center px-4 pt-3"
        role="status" aria-live="polite">
        {toast && (
          <div className={cn(
            'anim-up max-w-sm rounded-xl border px-4 py-2.5 text-center text-sm font-medium shadow-lg',
            toast.type === 'ok' ? 'border-emerald-500/30 bg-emerald-950 text-emerald-300'
                                : 'border-red-500/30 bg-red-950 text-red-300'
          )}>
            {toast.text}
          </div>
        )}
      </div>

      {/* THE COACH'S LIFE QUESTIONS — kept in the user's words, read with their data */}
      <LifeNotes notes={lifeNotes} />

      {/* Settings groups flow into two columns from tablet up */}
      <div className="md:columns-2 md:gap-5 [&>*:last-child]:mb-0 [&>*]:mb-4 [&>*]:break-inside-avoid md:[&>*]:mb-5">
        {/* ACCOUNT */}
        <Section title="Account">
          <Row icon={<Camera size={18} />} label="Profile picture"
            subLabel={avatarUrl ? 'Tap to change' : 'Tap to upload a photo'}
            onClick={() => fileRef.current?.click()}
            loading={uploadingAvatar} />
          {avatarUrl && (
            <Row icon={<Trash2 size={18} />} label="Remove picture"
              onClick={removeAvatar} />
          )}
          <Row icon={<Pencil size={18} />} label="Edit name"
            value={name || '—'}
            onClick={() => setEditing(true)} />
          <Row icon={<Mail size={18} />} label="Email"
            value={profile?.email}
            rightDim />
          <Row icon={<KeyRound size={18} />} label="Reset password"
            subLabel="Email yourself a reset link"
            onClick={resetPassword}
            loading={resetSending} />
        </Section>

        {/* ABOUT YOU */}
        <Section title="About you">
          <Row icon={<UserCircle2 size={18} />} label="Tell us more about yourself"
            subLabel={aboutFilled ? 'Bio, occupation, location, interests' : 'Helps the AI personalize your insights'}
            value={aboutFilled ? 'Edit' : undefined}
            onClick={() => setAboutOpen(true)} />
        </Section>

        {/* LEVEL — counts days recorded, so it only ever goes up. A level driven
            by score would fall on a bad week, punishing you exactly when you're
            already struggling. */}
        <section>
          <div className="section-row">
            <h2 className="section-header">Level</h2>
            <span className="text-xs tabular-nums text-muted-foreground">
              {lvl.daysLogged} day{lvl.daysLogged === 1 ? '' : 's'} recorded
            </span>
          </div>
          <div className="nafs-card p-4">
            {lvl.current ? (
              <p className="text-lg font-bold leading-tight text-foreground">
                <span className="text-gold">Level {lvl.current.number}</span>
                <span className="font-normal text-muted-foreground"> · </span>
                {lvl.current.name}
              </p>
            ) : (
              <p className="text-lg font-bold leading-tight text-foreground">Not started yet</p>
            )}
            {lvl.next ? (
              <>
                <div className="progress-track mt-3">
                  <div className="progress-fill" style={{ width: `${lvl.pctToNext}%` }} />
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {lvl.daysToNext} more day{lvl.daysToNext === 1 ? '' : 's'} to{' '}
                  <span className="text-foreground">Level {lvl.next.number} · {lvl.next.name}</span>
                </p>
              </>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">Every level reached.</p>
            )}
          </div>
        </section>

        {/* BADGES */}
        <section>
          <div className="section-row">
            <h2 className="section-header flex items-center gap-1.5">
              <Award size={12} className="text-gold" aria-hidden /> Badges
            </h2>
            <span className="text-xs tabular-nums text-muted-foreground">
              {earnedCount} / {totalCount} earned
            </span>
          </div>
          <BadgesGrid earned={earnedBadges} onSelect={setBadgeOpen} />
        </section>

        {/* PERFORMANCE */}
        <Section title="Performance & sharing">
          <Row icon={<Share2 size={18} />} label="Share my progress"
            subLabel="Avg, best, and streak summary"
            onClick={shareProgress} loading={sharing} />
          <RowLink icon={<Printer size={18} />} label="Weekly & monthly report"
            subLabel="Full detailed breakdown — print or save as PDF"
            href="/reports" />
          <RowLink icon={<BarChart3 size={18} />} label="View full history"
            subLabel="30-day breakdown by feature"
            href="/history" />
          <RowLink icon={<Lightbulb size={18} />} label="Bugs & ideas"
            subLabel="Note anything broken or worth improving"
            href="/improve" />
          <Row icon={<Download size={18} />} label="Export my data"
            subLabel="Download a JSON copy of your logs"
            onClick={exportData} />
        </Section>

        {/* NOTIFICATIONS */}
        <Section title="Notifications">
          {/* Email delivery was removed; the nightly verdict arrives as a push
              notification. The stored preference is reused rather than migrated,
              so turning this off still stops the nightly send. */}
          <ToggleRow icon={<Bell size={18} />} label="Nightly verdict"
            subLabel="Score, AI verdict and tomorrow's focus, pushed each night"
            value={emailDaily}
            saving={savingPref === 'notify_email_daily'}
            onToggle={(v) => toggleEmailPref('notify_email_daily', v)} />
          {emailDaily && (
            <Row icon={<Send size={18} />} label="Send tonight's verdict now"
              subLabel="Arrives as a notification on this device"
              onClick={() => sendTestReport('daily')}
              loading={sendingTest === 'daily'} />
          )}
          <ToggleRow icon={<Bell size={18} />} label="Push notifications"
            subLabel={pushSupported()
              ? 'Task deadline alerts on this device'
              : 'On iPhone: install to home screen first'}
            value={pushOn}
            saving={savingPref === 'push'}
            onToggle={togglePush} />
          {pushOn && (
            <Row icon={<Send size={18} />} label="Send a test notification"
              subLabel="Arrives on this device in seconds"
              onClick={sendTestPush}
              loading={sendingTest === ('push' as any)} />
          )}
        </Section>

        {/* PREFERENCES */}
        <Section title="Preferences">
          <ToggleRow icon={<MoonStar size={18} />} label="Faith features (Deen)"
            subLabel="Daily prayers, Qur'an & dhikr tracking and prayer scoring"
            value={deenOn}
            saving={savingPref === 'deen_enabled'}
            onToggle={toggleDeen} />
          <div className="px-4 py-3.5">
            <div className="mb-3 flex items-center gap-3">
              <span className="icon-tile text-muted-foreground"><Palette size={18} aria-hidden /></span>
              <p className="text-[15px] font-medium text-foreground" id="theme-label">Theme</p>
            </div>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-labelledby="theme-label">
              {THEMES.map((t) => (
                <button key={t.id} type="button" role="radio" aria-checked={theme === t.id}
                  onClick={() => applyTheme(t.id)}
                  className={cn('pressable rounded-xl border p-2 transition-colors',
                    theme === t.id ? 'border-gold/60 bg-gold/10' : 'border-white/10 hover:border-white/25 active:border-white/25'
                  )}>
                  <span className="block h-10 w-full rounded-lg border border-white/10" style={{ background: t.swatch }} />
                  <span className={cn('mt-1.5 block text-xs font-semibold',
                    theme === t.id ? 'text-gold' : 'text-muted-foreground')}>{t.label}</span>
                </button>
              ))}
            </div>
          </div>
          <Row icon={<Globe size={18} />} label="Timezone"
            subLabel="Detected from your device automatically"
            value={detectedTz} rightDim />
        </Section>

        {/* ABOUT */}
        <Section title="About">
          <Row icon={<Info size={18} />} label="Version" value="0.1.0" rightDim />
        </Section>
      </div>

      {/* Sign out + Delete account */}
      <div className="mx-auto flex w-full max-w-md flex-col gap-2">
        <button type="button" onClick={signOut} disabled={signingOut}
          className="btn btn-danger btn-lg btn-block">
          {signingOut ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <LogOut size={18} aria-hidden />}
          {signingOut ? 'Signing out…' : 'Sign out'}
        </button>

        <button type="button" onClick={() => { setDeleteOpen(true); setDeleteText('') }}
          className="btn btn-ghost btn-block text-red-400">
          <Trash2 size={15} aria-hidden />
          Delete account permanently
        </button>
      </div>

      <p className="text-center text-xs text-muted-foreground">
        NAFS · v0.1.0 · built for self-accountability
      </p>

      {/* Delete account confirmation */}
      <Sheet
        open={deleteOpen}
        onClose={closeDelete}
        title="Delete account?"
        className="sm:max-w-sm"
        footer={
          <>
            <button type="button" onClick={closeDelete} disabled={deleting}
              className="btn btn-secondary flex-1">
              Cancel
            </button>
            <button type="button" onClick={deleteAccount} disabled={deleting || deleteText !== 'DELETE'}
              className="btn flex-1 bg-red-500 text-white active:bg-red-600 disabled:opacity-30">
              {deleting ? 'Deleting…' : 'Delete forever'}
            </button>
          </>
        }
      >
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl border border-red-500/40 bg-red-500/15">
            <AlertTriangle size={22} className="text-red-400" aria-hidden />
          </span>
          <p className="text-sm leading-relaxed text-muted-foreground">
            This permanently deletes your profile, habits, prayers, tasks, challenges, goals, health logs and all history. <span className="font-semibold text-red-400">This cannot be undone.</span>
          </p>
        </div>

        <label htmlFor="delete-confirm" className="field-label mt-4">
          Type <span className="font-bold text-red-400">DELETE</span> to confirm
        </label>
        <input id="delete-confirm" type="text" value={deleteText}
          onChange={(e) => setDeleteText(e.target.value)}
          placeholder="DELETE"
          autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false}
          enterKeyHint="done"
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
          className="log-input text-center font-bold tracking-widest"
          autoFocus />
      </Sheet>

      {/* Badge detail sheet */}
      <Sheet
        open={badgeOpen !== null}
        onClose={closeBadge}
        title={badgeOpen?.name}
        className="sm:max-w-sm"
        footer={badgeOpen && (
          <>
            <button type="button" onClick={closeBadge} className="btn btn-secondary flex-1">
              Close
            </button>
            {!!badgeEarnedAt && (
              <button type="button" onClick={() => shareBadge(badgeOpen)} className="btn btn-teal flex-[2]">
                <Share2 size={16} aria-hidden /> Share
              </button>
            )}
          </>
        )}
      >
        {badgeOpen && badgeTone && (
          <div className="pt-1 text-center">
            <div className={cn('mx-auto flex h-24 w-24 items-center justify-center rounded-3xl text-5xl ring-2',
              badgeTone.bg, badgeTone.ring, !badgeEarnedAt && 'opacity-30 grayscale'
            )} aria-hidden>
              {badgeOpen.emoji}
            </div>
            <p className={cn('mt-3 text-[11px] font-semibold uppercase tracking-widest', badgeTone.text)}>
              {badgeTone.label}
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{badgeOpen.description}</p>
            {badgeEarnedAt ? (
              <p className="mt-3 inline-flex items-center justify-center gap-1 text-xs text-emerald-400">
                <Check size={13} aria-hidden />
                Earned {new Date(badgeEarnedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}
              </p>
            ) : (
              <p className="mt-3 flex items-center justify-center gap-1 text-xs text-muted-foreground">
                <Lock size={12} aria-hidden /> Not yet earned
              </p>
            )}
          </div>
        )}
      </Sheet>

      {/* About-you sheet */}
      <Sheet
        open={aboutOpen}
        onClose={closeAbout}
        title="About you"
        footer={
          <>
            <button type="button" onClick={closeAbout} className="btn btn-secondary flex-1">
              Cancel
            </button>
            <button type="button" onClick={saveAbout} disabled={aboutSaving} className="btn btn-gold flex-[2]">
              {aboutSaving && <Loader2 size={16} className="animate-spin" aria-hidden />}
              {aboutSaving ? 'Saving…' : 'Save'}
            </button>
          </>
        }
      >
        <p className="-mt-1 mb-4 text-[13px] text-muted-foreground">Helps the AI personalize what it says</p>
        <div className="space-y-4">
          {/* Bio */}
          <div>
            <label htmlFor="about-bio" className="field-label flex items-center gap-1.5">
              <UserCircle2 size={13} aria-hidden /> Short bio
            </label>
            <textarea id="about-bio" value={aboutBio} onChange={(e) => setAboutBio(e.target.value)}
              placeholder="Who you are, what you're working on, what matters."
              rows={3} className="log-input resize-none" maxLength={500} />
            <p className="field-hint text-right tabular-nums">{aboutBio.length} / 500</p>
          </div>
          {/* Occupation */}
          <div>
            <label htmlFor="about-occupation" className="field-label flex items-center gap-1.5">
              <Briefcase size={13} aria-hidden /> Occupation / role
            </label>
            <input id="about-occupation" value={aboutOccupation} onChange={(e) => setAboutOccupation(e.target.value)}
              placeholder="e.g. CS student, software engineer" className="log-input" />
          </div>
          {/* Birth date */}
          <div>
            <label htmlFor="about-birth" className="field-label flex items-center gap-1.5">
              <Cake size={13} aria-hidden /> Birth date
            </label>
            <input id="about-birth" type="date" value={aboutBirthDate}
              onChange={(e) => setAboutBirthDate(e.target.value)}
              max={new Date().toISOString().split('T')[0]}
              className="log-input" />
          </div>
          {/* Location */}
          <div>
            <label htmlFor="about-location" className="field-label flex items-center gap-1.5">
              <MapPin size={13} aria-hidden /> Location
            </label>
            <input id="about-location" value={aboutLocation} onChange={(e) => setAboutLocation(e.target.value)}
              placeholder="e.g. Karachi, Pakistan" className="log-input" />
          </div>
          {/* Interests */}
          <div>
            <label htmlFor="about-interests" className="field-label flex items-center gap-1.5">
              <Heart size={13} aria-hidden /> Interests
            </label>
            <input id="about-interests" value={aboutInterests} onChange={(e) => setAboutInterests(e.target.value)}
              placeholder="e.g. coding, fitness, calligraphy"
              className="log-input" />
            <p className="field-hint">Comma-separated. Max 12.</p>
          </div>
        </div>
      </Sheet>
    </div>
  )
}

const THEMES = [
  { id: 'midnight', label: 'Midnight', swatch: 'linear-gradient(135deg,#0B1A2B,#16314a)' },
  { id: 'obsidian', label: 'Obsidian', swatch: 'linear-gradient(135deg,#090b10,#161a23)' },
  { id: 'ocean',    label: 'Ocean',    swatch: 'linear-gradient(135deg,#0a1d24,#11313c)' },
]

// ============================================================
// Building blocks
// ============================================================
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="section-row"><h2 className="section-header">{title}</h2></div>
      <div className="nafs-card list-group">
        {children}
      </div>
    </section>
  )
}

function Stat({ label, value, valClass }: { label: string; value: string; valClass: string }) {
  return (
    <div className="min-w-0 text-center">
      <p className={cn('truncate text-xl font-bold tabular-nums leading-tight', valClass)}>{value}</p>
      <p className="mt-0.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
    </div>
  )
}

/** Shared inner layout of a settings row: icon tile, label, trailing slot. */
function RowInner({
  icon, label, subLabel, right, chevron, wide,
}: {
  icon: React.ReactNode
  label: string
  subLabel?: string
  right?: React.ReactNode
  chevron?: boolean
  /** Static value rows (email, timezone): give the value more room before it truncates. */
  wide?: boolean
}) {
  return (
    <>
      <span className="icon-tile text-muted-foreground" aria-hidden>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium leading-snug text-foreground">{label}</span>
        {subLabel && <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{subLabel}</span>}
      </span>
      {(right || chevron) && (
        <span className={cn('flex flex-shrink-0 items-center gap-1.5', wide ? 'max-w-[62%]' : 'max-w-[45%]')}>
          {right}
          {chevron && <ChevronRight size={16} className="flex-shrink-0 text-muted-foreground" aria-hidden />}
        </span>
      )}
    </>
  )
}

function Row({
  icon, label, subLabel, value, onClick, rightDim, loading,
}: {
  icon: React.ReactNode
  label: string
  subLabel?: string
  value?: string
  onClick?: () => void
  rightDim?: boolean
  loading?: boolean
}) {
  const right = loading
    ? <Loader2 size={16} className="animate-spin text-muted-foreground" aria-hidden />
    : value ? <span className="min-w-0 truncate text-[13px] tabular-nums text-muted-foreground">{value}</span>
    : null
  if (!onClick) {
    return (
      <div className="flex min-h-[56px] w-full items-center gap-3 px-4 py-3">
        <RowInner icon={icon} label={label} subLabel={subLabel} right={right} wide />
      </div>
    )
  }
  return (
    <button type="button" onClick={onClick} aria-busy={loading || undefined} className="list-row">
      <RowInner icon={icon} label={label} subLabel={subLabel} right={right} chevron={!rightDim} />
    </button>
  )
}

function RowLink({
  icon, label, subLabel, value, href,
}: {
  icon: React.ReactNode
  label: string
  subLabel?: string
  value?: string
  href: string
}) {
  return (
    <Link href={href} className="list-row">
      <RowInner icon={icon} label={label} subLabel={subLabel}
        right={value ? <span className="text-[13px] text-muted-foreground">{value}</span> : null}
        chevron />
    </Link>
  )
}

function BadgesGrid({ earned, onSelect }: {
  earned: Record<string, string>
  onSelect: (b: BadgeDef) => void
}) {
  const [showLocked, setShowLocked] = useState(false)
  const earnedList = useMemo(() => BADGES.filter((b) => earned[b.id]), [earned])
  const lockedList = useMemo(() => BADGES.filter((b) => !earned[b.id]), [earned])

  return (
    <div className="nafs-card overflow-hidden">
      {/* Earned shelf */}
      {earnedList.length === 0 ? (
        <EmptyState
          bare
          className="py-7"
          icon={<Award size={24} />}
          title="No badges yet"
          description="Your first one is a single log away — they unlock as you show up."
        />
      ) : (
        <div className="scroll-x flex gap-2.5 px-4 py-4">
          {earnedList.map((b) => {
            const tone = TIER_COLORS[b.tier]
            return (
              <button key={b.id} type="button" onClick={() => onSelect(b)}
                aria-label={`${b.name}, ${tone.label} badge`}
                className={cn('pressable w-[84px] shrink-0 rounded-2xl border border-white/10 px-2 py-3 text-center', tone.bg)}>
                <span className="block text-[28px] leading-none" aria-hidden>{b.emoji}</span>
                <span className="mt-2 line-clamp-2 block text-[11px] font-semibold leading-tight text-foreground">
                  {b.name}
                </span>
                <span className={cn('mt-1.5 inline-block rounded-full bg-black/25 px-1.5 py-px text-[9px] font-bold uppercase tracking-wider', tone.text)}>
                  {tone.label}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {/* Locked — collapsed by default */}
      {lockedList.length > 0 && (
        <div className="border-t border-white/[0.06]">
          <button type="button" onClick={() => setShowLocked(!showLocked)}
            aria-expanded={showLocked}
            className="list-row min-h-[48px] justify-between">
            <span className="flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
              <Lock size={13} aria-hidden /> {lockedList.length} locked
            </span>
            <ChevronRight size={16} aria-hidden
              className={cn('text-muted-foreground transition-transform', showLocked && 'rotate-90')} />
          </button>
          {showLocked && (
            <div className="flex flex-wrap gap-2 px-4 pb-4">
              {lockedList.map((b) => (
                <button key={b.id} type="button" onClick={() => onSelect(b)} title={b.name}
                  aria-label={`${b.name}, locked`}
                  className="pressable flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.03] text-lg">
                  <span className="opacity-40 grayscale" aria-hidden>{b.emoji}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function ToggleRow({
  icon, label, subLabel, value, saving, onToggle,
}: {
  icon: React.ReactNode
  label: string
  subLabel?: string
  value: boolean
  saving: boolean
  onToggle: (next: boolean) => void
}) {
  return (
    <button type="button" role="switch" aria-checked={value} aria-busy={saving || undefined}
      onClick={() => !saving && onToggle(!value)} disabled={saving}
      className="list-row">
      <RowInner icon={icon} label={label} subLabel={subLabel}
        right={
          <span className={cn('relative block h-7 w-12 flex-shrink-0 rounded-full transition-colors duration-200',
            value ? 'bg-gold' : 'bg-white/15'
          )}>
            <span className={cn(
              'absolute left-0.5 top-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-white shadow transition-transform duration-200',
              value && 'translate-x-5'
            )}>
              {saving && <Loader2 size={12} className="animate-spin text-slate-500" aria-hidden />}
            </span>
          </span>
        } />
    </button>
  )
}
