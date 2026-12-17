'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { cn, scoreColor } from '@/lib/utils'
import {
  Pencil, KeyRound, Share2, BarChart3, Download, Bell, Globe,
  Info, LogOut, ChevronRight, Check, Loader2, Mail, Camera, Trash2,
  UserCircle2, Briefcase, MapPin, Cake, Heart, Send, Award, Lock, AlertTriangle, Printer,
  Lightbulb, MoonStar, Palette, Flame, BellRing,
} from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import Sheet from '@/components/ui/Sheet'
import ProgressRing from '@/components/ui/ProgressRing'
import { useToast } from '@/components/ui/Toast'
import { BADGES, TIER_COLORS, type BadgeDef, type BadgeTier } from '@/lib/badges'
import { levelFor } from '@/lib/levels'
import { enablePush, pushSupported } from '@/lib/push'
import LifeNotes from '@/components/LifeNotes'
import type { CoachNote } from '@/lib/coach-notes'
import ShareCardSheet from './_components/ShareCardSheet'
import type { ShareCardSpec } from './_lib/share-card'

interface DayScore { date: string; pct: number; earned: number; max: number }
interface Props {
  profile: any
  dailyScores: DayScore[]
  earnedBadges: Record<string, string>  // badge_id → earned_at ISO
  /** Distinct days with anything recorded, all time. Drives the level.
   *  Named apart from the 30-day `daysLogged` the stats card computes below. */
  lifetimeDays: number
  /** Consecutive days with anything recorded, counted back from today. */
  dayStreak: number
  /** Answers to the coach's life questions, newest first. */
  lifeNotes: CoachNote[]
}

interface ShareRequest { spec: ShareCardSpec; title: string; fileName: string; text: string }

const PLACEHOLDERS_LOWER = new Set(['', 'friend', 'no name', 'user'])
const WEEKDAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const WEEKDAY_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
/** Canvas needs real colours; these mirror TIER_COLORS' text tones. */
const TIER_HEX: Record<BadgeTier, string> = {
  bronze: '#D9924E',
  silver: '#CBD5E1',
  gold: '#E0BC45',
  platinum: '#F0ABFC',
}

/** Local YYYY-MM-DD for file names. Only ever called from an event handler. */
function localStamp() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function cardDate(d: Date = new Date()) {
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export default function ProfileClient({
  profile, dailyScores, earnedBadges, lifetimeDays, dayStreak, lifeNotes,
}: Props) {
  const router = useRouter()
  const supabase = createClient()
  const toast = useToast()

  const fileRef = useRef<HTMLInputElement>(null)

  // Defensive name chain — treat known placeholders as empty so a real name wins
  const emailPrefix = (profile?.email as string | undefined)?.split('@')[0] ?? ''
  const rawProfileName: string = ((profile?.name as string | undefined) ?? '').trim()
  const resolvedName: string =
    PLACEHOLDERS_LOWER.has(rawProfileName.toLowerCase())
      ? (emailPrefix || 'Friend')
      : rawProfileName

  const [name, setName] = useState(resolvedName)
  const [nameOpen, setNameOpen] = useState(false)
  const [nameDraft, setNameDraft] = useState(resolvedName)
  const [avatarUrl, setAvatarUrl] = useState<string | null>(profile?.avatar_url ?? null)
  const [saving, setSaving] = useState(false)
  const [resetSending, setResetSending] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [removeOpen, setRemoveOpen] = useState(false)

  // Share card
  const [share, setShare] = useState<ShareRequest | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  const shareTimer = useRef<number | null>(null)
  useEffect(() => () => {
    if (shareTimer.current) window.clearTimeout(shareTimer.current)
  }, [])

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
  const [sendingTest, setSendingTest] = useState<'daily' | 'push' | null>(null)

  // Delete account
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteText, setDeleteText] = useState('')
  const [deleting, setDeleting] = useState(false)

  // Device facts are read after mount: the server cannot know them, and
  // rendering them straight away would not match the server's HTML.
  const [theme, setTheme] = useState<string>('midnight')
  const [deviceTz, setDeviceTz] = useState<string | null>(null)
  const [pushCapable, setPushCapable] = useState(true)
  useEffect(() => {
    try { setTheme(localStorage.getItem('ascend-theme') || 'midnight') } catch {}
    setPushCapable(pushSupported())

    // Timezone — auto-detect from the device and keep the DB in sync
    let tz: string | null = null
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || null } catch {}
    setDeviceTz(tz)
    if (!tz || tz === profile?.timezone) return
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user) supabase.from('users').update({ timezone: tz }).eq('id', user.id).then(() => {})
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function applyTheme(t: string) {
    setTheme(t)
    try { localStorage.setItem('ascend-theme', t) } catch {}
    if (t === 'midnight') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = t
  }

  // Badges
  const [badgeOpen, setBadgeOpen] = useState<BadgeDef | null>(null)
  // Stable close handlers: Sheet re-subscribes its key listener when onClose changes.
  const closeBadge = useCallback(() => setBadgeOpen(null), [])
  const closeAbout = useCallback(() => setAboutOpen(false), [])
  const closeDelete = useCallback(() => { if (!deleting) setDeleteOpen(false) }, [deleting])
  const closeName = useCallback(() => { if (!saving) setNameOpen(false) }, [saving])
  const closeRemove = useCallback(() => setRemoveOpen(false), [])
  const closeShare = useCallback(() => setShareOpen(false), [])
  const earnedCount = Object.keys(earnedBadges).length
  const totalCount  = BADGES.length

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

  // The last seven days, oldest first; the final entry is today.
  const week = useMemo(() => {
    const days = dailyScores.slice(-7).map((d, i, all) => {
      const dow = new Date(`${d.date}T12:00:00`).getDay()
      return {
        date: d.date,
        letter: WEEKDAY_LETTER[dow] ?? '',
        name: WEEKDAY_NAME[dow] ?? d.date,
        pct: d.max > 0 ? d.pct : null,
        today: i === all.length - 1,
      }
    })
    const scored = days.filter((d) => d.pct != null)
    const avg = scored.length
      ? Math.round(scored.reduce((s, d) => s + (d.pct ?? 0), 0) / scored.length) : null
    return { days, avg, logged: scored.length }
  }, [dailyScores])

  const lvl = levelFor(lifetimeDays)
  const displayName = name || emailPrefix || 'Friend'

  function flash(type: 'ok' | 'err', text: string, description?: string) {
    if (type === 'ok') toast.success(text, { description })
    else toast.error(text, { description })
  }

  // ---- Share cards ----
  function shareProgress() {
    const hasStreak = dayStreak > 0
    const spec: ShareCardSpec = {
      name: displayName,
      subtitle: lvl.current ? `Level ${lvl.current.number} · ${lvl.current.name}` : 'Just getting started',
      avatarUrl,
      eyebrow: 'My progress',
      hero: hasStreak
        ? { kind: 'number', value: String(dayStreak), unit: dayStreak === 1 ? 'day' : 'days', label: 'Current streak' }
        : { kind: 'number', value: String(lifetimeDays), unit: lifetimeDays === 1 ? 'day' : 'days', label: 'Recorded so far' },
      stats: [
        { label: '30-day avg', value: `${avgScore}%` },
        hasStreak
          ? { label: 'Days recorded', value: String(lifetimeDays) }
          : { label: 'Best day', value: `${bestScore}%` },
        { label: 'Badges', value: `${earnedCount}/${totalCount}` },
      ],
      chart: {
        title: 'This week',
        note: week.avg != null ? `${week.avg}% avg` : undefined,
        bars: week.days.map((d) => ({ pct: d.pct, label: d.letter, accent: d.today })),
      },
      dateLabel: cardDate(),
    }
    const text =
      `NAFS: my self-accountability journey\n\n` +
      (hasStreak ? `Streak · ${dayStreak} day${dayStreak === 1 ? '' : 's'}\n` : '') +
      (lvl.current ? `Level ${lvl.current.number} · ${lvl.current.name}\n` : '') +
      `Avg score · ${avgScore}%\n` +
      `Best day · ${bestScore}%\n` +
      `Days recorded · ${lifetimeDays}\n` +
      `Badges · ${earnedCount}/${totalCount}\n\n` +
      `Building consistency, one day at a time.`
    setShare({ spec, title: 'Share your progress', fileName: `nafs-progress-${localStamp()}`, text })
    setShareOpen(true)
  }

  function shareBadge(b: BadgeDef) {
    const earnedAt = earnedBadges[b.id]
    const tone = TIER_COLORS[b.tier]
    const spec: ShareCardSpec = {
      name: displayName,
      subtitle: lvl.current ? `Level ${lvl.current.number} · ${lvl.current.name}` : undefined,
      avatarUrl,
      eyebrow: 'Badge earned',
      hero: { kind: 'emoji', emoji: b.emoji, title: b.name, label: `${tone.label} badge`, tint: TIER_HEX[b.tier] },
      caption: b.description,
      stats: [
        { label: 'Earned', value: earnedAt ? cardDate(new Date(earnedAt)) : 'Today' },
        { label: 'Badges', value: `${earnedCount}/${totalCount}` },
        dayStreak > 0
          ? { label: 'Day streak', value: String(dayStreak) }
          : { label: 'Days recorded', value: String(lifetimeDays) },
      ],
      dateLabel: cardDate(),
    }
    const text =
      `${b.emoji} I just earned the "${b.name}" badge on NAFS!\n` +
      `${b.description}\n\n` +
      `Tracking my self-accountability journey, one day at a time.`
    // One sheet at a time: each Sheet restores the page's scroll lock to what
    // it found when it opened, so two overlapping would leave the page locked.
    // Wait for the badge sheet's exit before the share sheet comes up.
    setBadgeOpen(null)
    setShare({ spec, title: `${b.name} badge`, fileName: `nafs-badge-${b.id}`, text })
    if (shareTimer.current) window.clearTimeout(shareTimer.current)
    shareTimer.current = window.setTimeout(() => setShareOpen(true), 300)
  }

  // ---- Account ----
  function openName() {
    setNameDraft(name)
    setNameOpen(true)
  }

  async function saveName() {
    const trimmed = nameDraft.trim()
    if (!trimmed) { flash('err', 'Name cannot be empty'); return }
    if (trimmed === name) { setNameOpen(false); return }
    setSaving(true)
    try {
      const { data: { user }, error: authErr } = await supabase.auth.getUser()
      if (authErr || !user) { flash('err', 'Not signed in'); return }

      const { data, error } = await supabase
        .from('users')
        .update({ name: trimmed })
        .eq('id', user.id)
        .select()
        .maybeSingle()

      if (error) { flash('err', 'Could not save your name', error.message); return }
      if (!data)  { flash('err', 'Could not save your name', 'The update was blocked. Sign in again and retry.'); return }

      setName(trimmed)
      setNameOpen(false)
      flash('ok', 'Name updated')
      router.refresh()
    } catch (e: any) {
      flash('err', 'Could not save your name', e?.message)
    } finally {
      setSaving(false)
    }
  }

  async function onAvatarPicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''  // reset so picking the same file again still fires
    if (!file) return
    if (!file.type.startsWith('image/')) { flash('err', 'Pick an image file'); return }
    if (file.size > 5 * 1024 * 1024) { flash('err', 'That photo is too large', 'The limit is 5 MB.'); return }

    setUploadingAvatar(true)
    try {
      const { data: { user }, error: authErr } = await supabase.auth.getUser()
      if (authErr || !user) { flash('err', 'Not signed in'); return }

      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase()
      const path = `${user.id}.${ext}`

      const { error: upErr } = await supabase.storage
        .from('avatars')
        .upload(path, file, { upsert: true, contentType: file.type })
      if (upErr) { flash('err', 'Upload failed', upErr.message); return }

      const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path)
      const finalUrl = `${pub.publicUrl}?v=${Date.now()}`

      const { error: dbErr } = await supabase
        .from('users')
        .update({ avatar_url: finalUrl })
        .eq('id', user.id)
      if (dbErr) { flash('err', 'Upload failed', dbErr.message); return }

      setAvatarUrl(finalUrl)
      flash('ok', 'Profile picture updated')
      router.refresh()
    } catch (e: any) {
      flash('err', 'Upload failed', e?.message)
    } finally {
      setUploadingAvatar(false)
    }
  }

  async function removeAvatar() {
    if (!avatarUrl) return
    setRemoveOpen(false)
    setUploadingAvatar(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { flash('err', 'Not signed in'); return }

      // Best-effort delete from storage (ignore failure)
      try {
        const match = avatarUrl.match(/avatars\/([^?]+)/)
        if (match) await supabase.storage.from('avatars').remove([match[1]])
      } catch {}

      const { error } = await supabase.from('users').update({ avatar_url: null }).eq('id', user.id)
      if (error) { flash('err', 'Could not remove the picture', error.message); return }
      setAvatarUrl(null)
      flash('ok', 'Profile picture removed')
      router.refresh()
    } catch (e: any) {
      flash('err', 'Could not remove the picture', e?.message)
    } finally {
      setUploadingAvatar(false)
    }
  }

  async function resetPassword() {
    if (!profile?.email || resetSending) return
    setResetSending(true)
    try {
      const next = encodeURIComponent('/auth?reset=1')
      const { error } = await supabase.auth.resetPasswordForEmail(profile.email, {
        redirectTo: `${window.location.origin}/auth/callback?next=${next}`,
      })
      if (error) { flash('err', 'Could not send the link', error.message); return }
      flash('ok', 'Reset link sent', `Check ${profile.email}`)
    } catch (e: any) {
      flash('err', 'Could not send the link', e?.message)
    } finally {
      setResetSending(false)
    }
  }

  function exportData() {
    try {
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
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
      flash('ok', 'Export downloaded')
    } catch {
      flash('err', 'Could not build the export')
    }
  }

  async function signOut() {
    setSigningOut(true)
    try {
      await supabase.auth.signOut()
      router.push('/auth')
    } catch (e: any) {
      setSigningOut(false)
      flash('err', 'Could not sign out', e?.message)
    }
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
        flash('err', 'Delete failed', b?.error)
        setDeleting(false)
        return
      }
      router.push('/auth')
    } catch (e: any) {
      flash('err', 'Delete failed', e?.message || 'Network error')
      setDeleting(false)
    }
  }

  // ---- Preferences ----
  async function toggleEmailPref(key: 'notify_email_daily', value: boolean) {
    // Optimistic: the switch moves at once and rolls back if the write fails.
    setSavingPref(key)
    setEmailDaily(value)
    const rollback = () => setEmailDaily(!value)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { rollback(); flash('err', 'Not signed in'); return }
      const { error } = await supabase.from('users').update({ [key]: value }).eq('id', user.id)
      if (error) { rollback(); flash('err', 'Could not save', error.message); return }
    } catch (e) {
      rollback(); flash('err', 'Could not save', (e as Error)?.message || 'Network error'); return
    } finally {
      setSavingPref(null)
    }
    flash('ok', value ? 'Nightly verdict on' : 'Nightly verdict off')
  }

  async function toggleDeen(value: boolean) {
    // Optimistic, with rollback.
    setSavingPref('deen_enabled')
    setDeenOn(value)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { setDeenOn(!value); flash('err', 'Not signed in'); return }
      const { error } = await supabase.from('users').update({ deen_enabled: value }).eq('id', user.id)
      if (error) { setDeenOn(!value); flash('err', 'Could not save', error.message); return }
      flash('ok', value ? 'Faith features enabled' : 'Faith features hidden')
      router.refresh()
    } catch (e) {
      setDeenOn(!value)
      flash('err', 'Could not save', (e as Error)?.message || 'Network error')
    } finally {
      setSavingPref(null)
    }
  }

  async function togglePush(value: boolean) {
    setSavingPref('push')
    try {
      if (value) {
        // First thing after the tap: iOS only shows the permission prompt
        // while the tap still counts as a user gesture.
        const r = await enablePush()
        if (!r.ok) {
          if (r.reason === 'unsupported') {
            flash('err', 'Not supported here',
              'On iPhone, add NAFS to your Home Screen first (Share, then Add to Home Screen) and turn this on from inside the app.')
          } else if (r.reason === 'denied') {
            flash('err', 'Permission denied',
              'Allow notifications for NAFS in your phone settings, then try again.')
          } else {
            flash('err', 'Could not subscribe', 'Try again in a moment.')
          }
          return
        }
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) { flash('err', 'Not signed in'); return }
        const { error } = await supabase.from('users').update({ notifications_enabled: true }).eq('id', user.id)
        if (error) { flash('err', 'Could not save', error.message); return }
        setPushOn(true)
        flash('ok', 'Notifications on', 'A test is on its way.')
        fetch('/api/notifications/test', { method: 'POST' }).catch(() => {})
      } else {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) { flash('err', 'Not signed in'); return }
        const { error } = await supabase.from('users').update({ notifications_enabled: false }).eq('id', user.id)
        if (error) { flash('err', 'Could not save', error.message); return }
        setPushOn(false)
        flash('ok', 'Notifications off')
      }
    } catch (e) {
      flash('err', 'Could not save', (e as Error)?.message || 'Network error')
    } finally {
      setSavingPref(null)
    }
  }

  async function sendTestPush() {
    if (sendingTest) return
    setSendingTest('push')
    try {
      const res = await fetch('/api/notifications/test', { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) flash('err', 'Test failed', data?.error)
      else flash('ok', 'Sent', 'Check your notifications.')
    } catch (e: any) {
      flash('err', 'Test failed', e?.message || 'Network error')
    } finally {
      setSendingTest(null)
    }
  }

  async function sendTestReport() {
    if (sendingTest) return
    setSendingTest('daily')
    try {
      const res = await fetch('/api/cron/daily-report?test=1')
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { flash('err', 'Could not send it', data?.error); return }
      flash('ok', "Tonight's verdict sent", 'It arrives as a notification on this device.')
    } catch (e: any) {
      flash('err', 'Could not send it', e?.message || 'Network error')
    } finally {
      setSendingTest(null)
    }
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
      if (!user) { flash('err', 'Not signed in'); return }
      const { error } = await supabase.from('users')
        .update({ about_me: clean }).eq('id', user.id)
      if (error) { flash('err', 'Could not save', error.message); return }
      setAboutMe(clean)
      setAboutOpen(false)
      flash('ok', 'About you updated')
    } catch (e: any) {
      flash('err', 'Could not save', e?.message)
    } finally {
      setAboutSaving(false)
    }
  }

  const memberSince = (() => {
    const raw = profile?.created_at
    if (!raw) return null
    const d = new Date(raw)
    if (isNaN(d.getTime())) return null
    // Fixed zone, so the server and the phone always print the same month.
    return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  })()
  const badgeTone = badgeOpen ? TIER_COLORS[badgeOpen.tier] : null
  const badgeEarnedAt = badgeOpen ? earnedBadges[badgeOpen.id] : undefined
  const weekSummary = week.days
    .map((d) => `${d.name} ${d.pct == null ? 'not logged' : `${d.pct}%`}`).join(', ')

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="Profile"
        subtitle="Your progress, account and settings"
        actions={
          <button type="button" onClick={shareProgress} aria-label="Share my progress card"
            className="icon-btn icon-btn-solid">
            <Share2 size={18} aria-hidden />
          </button>
        }
      />

      <input ref={fileRef} type="file" accept="image/*"
        className="hidden" onChange={onAvatarPicked} tabIndex={-1} aria-hidden />

      {/* Profile hero card */}
      <section className="nafs-card-gold anim-up p-5" aria-label="Your profile">
        <div className="flex items-center gap-4">
          {/* Avatar with upload */}
          <div className="relative flex-shrink-0">
            <button
              type="button"
              onClick={() => !uploadingAvatar && fileRef.current?.click()}
              disabled={uploadingAvatar}
              aria-label="Change profile picture"
              className="pressable relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-full
                         border border-gold/40 bg-gradient-to-br from-primary to-teal-light
                         text-2xl font-bold text-gold shadow-lg disabled:opacity-60 md:h-20 md:w-20">
              {avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <span aria-hidden>{(displayName.trim()[0] ?? 'N').toUpperCase()}</span>
              )}
              {uploadingAvatar && (
                <span className="absolute inset-0 flex items-center justify-center bg-black/50">
                  <Loader2 size={18} className="animate-spin text-white" aria-hidden />
                </span>
              )}
            </button>
            {/* Camera badge */}
            <span className="pointer-events-none absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center
                             rounded-full border-2 border-background bg-gold shadow-md" aria-hidden>
              <Camera size={11} className="stroke-[2.5] text-[#0b1a2b]" />
            </span>
          </div>

          <div className="min-w-0 flex-1">
            <h2 className="truncate text-xl font-bold leading-tight text-foreground">{displayName}</h2>
            <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{profile?.email}</p>
            {memberSince && (
              <p className="mt-0.5 truncate text-xs text-muted-foreground">Member since {memberSince}</p>
            )}
          </div>
          <button type="button" onClick={openName} aria-label="Edit name"
            className="icon-btn icon-btn-solid">
            <Pencil size={16} aria-hidden />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="badge badge-gold px-2.5 py-1 text-xs">
            <Award size={13} aria-hidden />
            {lvl.current ? `Level ${lvl.current.number} · ${lvl.current.name}` : 'Level 1 starts with your first log'}
          </span>
          {dayStreak > 0 && (
            <span className="badge px-2.5 py-1 text-xs tabular-nums text-foreground">
              <Flame size={13} className="text-gold" aria-hidden />
              {dayStreak}-day streak
            </span>
          )}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 border-t border-white/10 pt-4 md:grid-cols-2 md:gap-6">
          {/* This week */}
          <div>
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <p className="section-header">This week</p>
              <p className="text-xs tabular-nums text-muted-foreground">
                {week.avg != null ? `${week.avg}% avg · ${week.logged}/7 days` : 'Nothing logged yet'}
              </p>
            </div>
            <div className="flex items-end gap-1.5" role="img" aria-label={`Last seven days: ${weekSummary}`}>
              {week.days.map((d) => (
                <div key={d.date} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
                  <div className="relative h-12 w-full overflow-hidden rounded-md bg-white/[0.07]">
                    {d.pct != null && (
                      <div
                        className={cn('absolute inset-x-0 bottom-0 rounded-md', d.today ? 'bg-gold' : 'bg-gold/50')}
                        style={{ height: `${Math.max(8, Math.min(100, d.pct))}%` }}
                      />
                    )}
                  </div>
                  <span className={cn('text-[11px] leading-none', d.today ? 'font-bold text-foreground' : 'text-muted-foreground')}>
                    {d.letter}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Last 30 days */}
          <div>
            <p className="section-header mb-2">Last 30 days</p>
            <div className="grid grid-cols-3 gap-2">
              <Stat label="Avg" value={`${avgScore}%`} valClass={daysLogged ? scoreColor(avgScore) : 'text-muted-foreground'} />
              <Stat label="Best" value={`${bestScore}%`} valClass={daysLogged ? scoreColor(bestScore) : 'text-muted-foreground'} />
              <Stat label="Days" value={String(daysLogged)} valClass="text-foreground" />
            </div>
          </div>
        </div>

        <button type="button" onClick={shareProgress} className="btn btn-gold btn-block mt-4">
          <Share2 size={16} aria-hidden /> Share progress card
        </button>
      </section>

      {/* THE COACH'S LIFE QUESTIONS — kept in the user's words, read with their data */}
      <LifeNotes notes={lifeNotes} />

      {/* Settings groups flow into two columns from tablet up */}
      <div className="md:columns-2 md:gap-5 [&>*:last-child]:mb-0 [&>*]:mb-5 [&>*]:break-inside-avoid">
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
          <div className="nafs-card flex items-center gap-4 p-4">
            <ProgressRing value={lvl.pctToNext} size={64} strokeWidth={6}
              label={lvl.next ? `${lvl.pctToNext}% of the way to level ${lvl.next.number}` : 'Every level reached'}>
              <span className="text-xl font-bold tabular-nums text-foreground">{lvl.current?.number ?? 0}</span>
            </ProgressRing>
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-semibold leading-tight text-foreground">
                {lvl.current ? lvl.current.name : 'Not started yet'}
              </p>
              {lvl.next ? (
                <p className="mt-1 text-[13px] leading-snug text-muted-foreground">
                  {lvl.daysToNext} more day{lvl.daysToNext === 1 ? '' : 's'} to{' '}
                  <span className="text-foreground">Level {lvl.next.number} · {lvl.next.name}</span>
                </p>
              ) : (
                <p className="mt-1 text-[13px] text-muted-foreground">Every level reached.</p>
              )}
            </div>
          </div>
        </section>

        {/* BADGES */}
        <section>
          <div className="section-row">
            <h2 className="section-header">Badges</h2>
            <span className="text-xs tabular-nums text-muted-foreground">
              {earnedCount} of {totalCount} earned
            </span>
          </div>
          <BadgesGrid earned={earnedBadges} onSelect={setBadgeOpen} />
        </section>

        {/* ACCOUNT */}
        <Section title="Account">
          <Row icon={<UserCircle2 size={17} />} label="Name" value={displayName} onClick={openName} />
          <Row icon={<Camera size={17} />} label="Profile picture"
            value={avatarUrl ? 'Change' : 'Add'}
            onClick={() => fileRef.current?.click()}
            loading={uploadingAvatar} />
          {avatarUrl && (
            <Row icon={<Trash2 size={17} />} label="Remove picture" onClick={() => setRemoveOpen(true)} />
          )}
          <Row icon={<Mail size={17} />} label="Email" value={profile?.email} />
          <Row icon={<KeyRound size={17} />} label="Reset password"
            subLabel="Emails you a reset link"
            onClick={resetPassword}
            loading={resetSending} />
          <Row icon={<Heart size={17} />} label="About you"
            subLabel={aboutFilled ? 'Bio, occupation, location, interests' : 'Helps the coach personalise what it says'}
            value={aboutFilled ? 'Edit' : 'Add'}
            onClick={() => setAboutOpen(true)} />
        </Section>

        {/* NOTIFICATIONS */}
        <Section title="Notifications"
          footer={pushCapable ? undefined : 'On iPhone, add NAFS to your Home Screen first, then turn notifications on from inside the app.'}>
          <ToggleRow icon={<Bell size={17} />} label="Push notifications"
            subLabel="Task deadline alerts on this device"
            value={pushOn}
            saving={savingPref === 'push'}
            onToggle={togglePush} />
          {pushOn && (
            <Row icon={<Send size={17} />} label="Send a test notification"
              subLabel="Arrives on this device in seconds"
              onClick={sendTestPush}
              loading={sendingTest === 'push'} />
          )}
          {/* Email delivery was removed; the nightly verdict arrives as a push
              notification. The stored preference is reused rather than migrated,
              so turning this off still stops the nightly send. */}
          <ToggleRow icon={<BellRing size={17} />} label="Nightly verdict"
            subLabel="Score, verdict and tomorrow's focus, pushed each night"
            value={emailDaily}
            saving={savingPref === 'notify_email_daily'}
            onToggle={(v) => toggleEmailPref('notify_email_daily', v)} />
          {emailDaily && (
            <Row icon={<Send size={17} />} label="Send tonight's verdict now"
              subLabel="Arrives as a notification on this device"
              onClick={sendTestReport}
              loading={sendingTest === 'daily'} />
          )}
        </Section>

        {/* PREFERENCES */}
        <Section title="Preferences">
          <ToggleRow icon={<MoonStar size={17} />} label="Faith features (Deen)"
            subLabel="Prayers, Qur'an and dhikr tracking, and prayer scoring"
            value={deenOn}
            saving={savingPref === 'deen_enabled'}
            onToggle={toggleDeen} />
          <div className="px-4 py-3.5">
            <div className="mb-3 flex items-center gap-3">
              <span className={cn(TILE, 'text-muted-foreground')} aria-hidden><Palette size={17} /></span>
              <p className="text-[15px] font-medium text-foreground" id="theme-label">Theme</p>
            </div>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-labelledby="theme-label">
              {THEMES.map((t) => (
                <button key={t.id} type="button" role="radio" aria-checked={theme === t.id}
                  onClick={() => applyTheme(t.id)}
                  className={cn('pressable min-h-[44px] rounded-xl border p-2 transition-colors',
                    theme === t.id ? 'border-gold/60 bg-gold/10' : 'border-white/10 hover:border-white/25 active:border-white/25'
                  )}>
                  <span className="block h-10 w-full rounded-lg border border-white/10" style={{ background: t.swatch }} />
                  <span className={cn('mt-1.5 block text-xs font-semibold',
                    theme === t.id ? 'text-gold' : 'text-muted-foreground')}>{t.label}</span>
                </button>
              ))}
            </div>
          </div>
          <Row icon={<Globe size={17} />} label="Timezone"
            subLabel="Detected from this device"
            value={deviceTz ?? profile?.timezone ?? undefined} />
        </Section>

        {/* PROGRESS & DATA */}
        <Section title="Progress and data">
          <Row icon={<Share2 size={17} />} label="Share progress card"
            subLabel="A picture of your streak, level and week"
            onClick={shareProgress} />
          <RowLink icon={<Printer size={17} />} label="Weekly and monthly report"
            subLabel="Full breakdown to print or save as PDF"
            href="/reports" />
          <RowLink icon={<BarChart3 size={17} />} label="History"
            subLabel="30-day breakdown by feature"
            href="/history" />
          <Row icon={<Download size={17} />} label="Export my data"
            subLabel="Downloads a JSON copy of your scores"
            onClick={exportData} />
        </Section>

        {/* ABOUT */}
        <Section title="About NAFS">
          <RowLink icon={<Lightbulb size={17} />} label="Bugs and ideas"
            subLabel="Note anything broken or worth improving"
            href="/improve" />
          <Row icon={<Info size={17} />} label="Version" value="0.1.0" />
        </Section>

        {/* SESSION */}
        <Section title="Session">
          <Row icon={<LogOut size={17} />} label={signingOut ? 'Signing out…' : 'Sign out'}
            onClick={() => { if (!signingOut) signOut() }} loading={signingOut} plain />
          <Row icon={<Trash2 size={17} />} label="Delete account"
            subLabel="Permanently removes everything"
            onClick={() => { setDeleteOpen(true); setDeleteText('') }} danger />
        </Section>
      </div>

      <p className="text-center text-xs text-muted-foreground">
        NAFS · v0.1.0 · built for self-accountability
      </p>

      {/* Share card */}
      <ShareCardSheet
        open={shareOpen}
        onClose={closeShare}
        spec={share?.spec ?? null}
        title={share?.title ?? 'Share'}
        fileName={share?.fileName ?? 'nafs-card'}
        text={share?.text ?? ''}
      />

      {/* Name */}
      <Sheet
        open={nameOpen}
        onClose={closeName}
        title="Your name"
        className="sm:max-w-sm"
        dismissible={!saving}
        footer={
          <>
            <button type="button" onClick={closeName} disabled={saving} className="btn btn-secondary flex-1">
              Cancel
            </button>
            <button type="button" onClick={saveName} disabled={saving || !nameDraft.trim()}
              className="btn btn-gold flex-[2]">
              {saving && <Loader2 size={16} className="animate-spin" aria-hidden />}
              {saving ? 'Saving…' : 'Save'}
            </button>
          </>
        }
      >
        <label htmlFor="profile-name" className="field-label">Shown across the app and on your share cards</label>
        <input id="profile-name" value={nameDraft} onChange={(e) => setNameDraft(e.target.value)}
          className="log-input font-semibold"
          autoFocus autoComplete="name" autoCapitalize="words" enterKeyHint="done" maxLength={80}
          onKeyDown={(e) => { if (e.key === 'Enter') saveName() }} />
      </Sheet>

      {/* Remove picture confirmation */}
      <Sheet
        open={removeOpen}
        onClose={closeRemove}
        title="Remove profile picture?"
        className="sm:max-w-sm"
        footer={
          <>
            <button type="button" onClick={closeRemove} className="btn btn-secondary flex-1">Keep it</button>
            <button type="button" onClick={removeAvatar} className="btn btn-danger flex-1">Remove</button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-muted-foreground">
          Your initial is shown instead. You can add a new photo at any time.
        </p>
      </Sheet>

      {/* Delete account confirmation */}
      <Sheet
        open={deleteOpen}
        onClose={closeDelete}
        title="Delete account?"
        className="sm:max-w-sm"
        dismissible={!deleting}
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
          className="log-input text-center font-bold tracking-widest" />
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
              <button type="button" onClick={() => shareBadge(badgeOpen)} className="btn btn-gold flex-[2]">
                <Share2 size={16} aria-hidden /> Share badge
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
        <p className="-mt-1 mb-4 text-[13px] text-muted-foreground">Helps the coach personalise what it says</p>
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

/** Small rounded icon tile at the start of a settings row. */
const TILE = 'flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[10px] border border-white/10 bg-white/[0.06]'

/** A grouped, inset list in the iOS Settings manner: caption, rows, optional footnote. */
function Section({ title, footer, children }: { title: string; footer?: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="section-row"><h2 className="section-header">{title}</h2></div>
      <div className="nafs-card list-group">
        {children}
      </div>
      {footer && <p className="mt-2 px-1 text-xs leading-relaxed text-muted-foreground">{footer}</p>}
    </section>
  )
}

function Stat({ label, value, valClass }: { label: string; value: string; valClass: string }) {
  return (
    <div className="stat-tile items-center px-1.5 text-center">
      <span className={cn('stat-value', valClass)}>{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  )
}

/** Shared inner layout of a settings row: icon tile, label, trailing slot. */
function RowInner({
  icon, label, subLabel, right, chevron, wide, tone,
}: {
  icon: React.ReactNode
  label: string
  subLabel?: string
  right?: React.ReactNode
  chevron?: boolean
  /** Static value rows (email, timezone): give the value more room before it truncates. */
  wide?: boolean
  tone?: 'danger'
}) {
  return (
    <>
      <span className={cn(TILE, tone === 'danger' ? 'border-red-400/25 bg-red-500/10 text-red-300' : 'text-muted-foreground')} aria-hidden>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block text-[15px] font-medium leading-snug', tone === 'danger' ? 'text-red-300' : 'text-foreground')}>
          {label}
        </span>
        {subLabel && <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{subLabel}</span>}
      </span>
      {(right || chevron) && (
        <span className={cn('flex min-w-0 flex-shrink-0 items-center gap-1', wide ? 'max-w-[60%]' : 'max-w-[45%]')}>
          {right}
          {chevron && <ChevronRight size={16} className="flex-shrink-0 text-muted-foreground/70" aria-hidden />}
        </span>
      )}
    </>
  )
}

function Row({
  icon, label, subLabel, value, onClick, loading, danger, plain,
}: {
  icon: React.ReactNode
  label: string
  subLabel?: string
  value?: string
  /** Omit for a static, read-only row. */
  onClick?: () => void
  loading?: boolean
  danger?: boolean
  /** An action that leads nowhere (sign out): no chevron. */
  plain?: boolean
}) {
  const right = loading
    ? <Loader2 size={16} className="animate-spin text-muted-foreground" aria-hidden />
    : value ? <span className="selectable min-w-0 truncate text-[13px] tabular-nums text-muted-foreground">{value}</span>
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
      <RowInner icon={icon} label={label} subLabel={subLabel} right={right}
        chevron={!plain && !danger && !loading} tone={danger ? 'danger' : undefined} />
    </button>
  )
}

function RowLink({
  icon, label, subLabel, href,
}: {
  icon: React.ReactNode
  label: string
  subLabel?: string
  href: string
}) {
  return (
    <Link href={href} className="list-row">
      <RowInner icon={icon} label={label} subLabel={subLabel} chevron />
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
          description="Your first one is a single log away. They unlock as you show up."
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
              <Lock size={13} aria-hidden /> {lockedList.length} still to earn
            </span>
            <ChevronRight size={16} aria-hidden
              className={cn('text-muted-foreground transition-transform duration-200', showLocked && 'rotate-90')} />
          </button>
          {showLocked && (
            <div className="anim-fade flex flex-wrap gap-2 px-4 pb-4">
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
          <span className={cn('relative block h-[30px] w-[50px] flex-shrink-0 rounded-full transition-colors duration-200',
            value ? 'bg-gold' : 'bg-white/15'
          )}>
            <span className={cn(
              'absolute left-0.5 top-0.5 flex h-[26px] w-[26px] items-center justify-center rounded-full bg-white shadow transition-transform duration-200',
              value && 'translate-x-5'
            )}>
              {saving && <Loader2 size={12} className="animate-spin text-slate-500" aria-hidden />}
            </span>
          </span>
        } />
    </button>
  )
}
