'use client'

export const dynamic = 'force-dynamic'

import { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import {
  ImagePlus, TrendingUp, TrendingDown, Minus, Pencil, Plus, X, Smartphone, Sparkles, ChevronRight, Loader2,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import Sheet from '@/components/ui/Sheet'
import { toast } from '@/components/ui/Toast'
import { haptic } from '@/components/ui/haptic'
import { useOnRefresh } from '@/components/ui/PullToRefresh'
import { Skeleton, SkeletonList } from '@/components/ui/Skeleton'

interface AppUsage { app: string; minutes: number; category: string }
interface Log { id: string; date: string; total_mins: number; apps: AppUsage[]; screenshot_url: string | null; ai_summary: string | null }

function fmtTime(mins: number) {
  if (!mins) return '—'
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`
}

function topApps(apps: AppUsage[], n: number) {
  return [...apps].sort((a, b) => b.minutes - a.minutes).slice(0, n)
}

function dayLabel(date: string, opts: Intl.DateTimeFormatOptions) {
  return new Date(date + 'T12:00:00').toLocaleDateString('en-US', opts)
}

/** The seven dates ending on `today` (YYYY-MM-DD), oldest first. */
function lastSevenDays(today: string): string[] {
  const end = Date.parse(today + 'T12:00:00Z')
  return Array.from({ length: 7 }, (_, i) => new Date(end - (6 - i) * 86_400_000).toISOString().slice(0, 10))
}

export default function ScreentimePage() {
  const supabase = useMemo(() => createClient(), [])
  const fileRef = useRef<HTMLInputElement>(null)
  const [logs, setLogs] = useState<Log[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  // Day picked in the chart (defaults to today) and day opened from history.
  const [chartDate, setChartDate] = useState<string | null>(null)
  const [selectedLog, setSelectedLog] = useState<Log | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [dateLabel, setDateLabel] = useState('')

  // Manual entry — the numbers are the data; a screenshot is only a record
  const [showManual, setShowManual] = useState(false)
  const [manualHours, setManualHours] = useState('')
  const [manualMins, setManualMins] = useState('')
  const [manualApps, setManualApps] = useState<{ app: string; minutes: string }[]>([
    { app: '', minutes: '' },
  ])

  const today = new Date().toISOString().split('T')[0]

  const load = useCallback(async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { setLoading(false); return }
      const { data, error } = await supabase.from('screentime_logs').select('*')
        .eq('user_id', user.id).order('date', { ascending: false }).limit(30)
      if (error) throw error
      setLogs((data ?? []) as Log[])
      setLoadError(false)
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [supabase])

  useEffect(() => {
    setDateLabel(new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }))
    load()
  }, [load])

  useOnRefresh(() => load())

  const todayLog = logs.find((l) => l.date === today)

  function openManual() {
    // Start from what is already saved for today, so an update is an edit.
    if (todayLog?.total_mins) {
      setManualHours(String(Math.floor(todayLog.total_mins / 60) || ''))
      setManualMins(String(todayLog.total_mins % 60 || ''))
    } else {
      setManualHours(''); setManualMins('')
    }
    const saved = (todayLog?.apps ?? []).filter((a) => a.app && a.minutes > 0)
    setManualApps(saved.length
      ? saved.map((a) => ({ app: a.app, minutes: String(a.minutes) }))
      : [{ app: '', minutes: '' }])
    setShowManual(true)
  }

  const closeManual = useCallback(() => setShowManual(false), [])
  const closeDetail = useCallback(() => setDetailOpen(false), [])
  // The log stays set while the sheet animates out, so its content does not blank.
  const openDetail = (log: Log) => { setSelectedLog(log); setDetailOpen(true) }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''
    setUploading(true)

    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { toast.error('You are signed out'); return }

      // 1. Save screenshot to storage
      let screenshotUrl: string | null = null
      try {
        const ext = file.name.split('.').pop() ?? 'jpg'
        const { error } = await supabase.storage.from('screentime-shots')
          .upload(`${user.id}/${today}.${ext}`, file, { upsert: true })
        if (!error) {
          const { data } = supabase.storage.from('screentime-shots').getPublicUrl(`${user.id}/${today}.${ext}`)
          screenshotUrl = data.publicUrl
        }
      } catch {
        /* handled below: no URL means the upload did not land */
      }

      if (!screenshotUrl) {
        toast.error('Screenshot could not be uploaded', { description: 'Check your connection and try again.' })
        return
      }

      // 2. Keep the screenshot as the visual record, preserving any numbers
      //    already entered for today. Reading the image automatically was tried
      //    and dropped — small vision models misread the durations, and a
      //    confident wrong number is worse than none. You type the numbers.
      const { error } = await supabase.from('screentime_logs').upsert({
        user_id: user.id,
        date: today,
        total_mins: todayLog?.total_mins ?? 0,
        apps: todayLog?.apps ?? [],
        screenshot_url: screenshotUrl,
        ai_summary: todayLog?.ai_summary ?? null,
      }, { onConflict: 'user_id,date' })

      if (error) {
        toast.error('Screenshot could not be saved', { description: 'Check your connection and try again.' })
        return
      }

      await load()
      haptic('success')
      if (!todayLog?.total_mins) {
        toast.success('Screenshot saved', { description: 'Now add the numbers so the coach can read them.' })
        openManual()
      } else {
        toast.success('Screenshot saved')
      }
    } finally {
      setUploading(false)
    }
  }

  const manualTotal = (Number(manualHours) || 0) * 60 + (Number(manualMins) || 0)
  const manualValidApps = manualApps
    .filter((a) => a.app.trim() && Number(a.minutes) > 0)
    .map((a) => ({ app: a.app.trim(), minutes: Number(a.minutes) }))
  const manualAppsSum = manualValidApps.reduce((sum, a) => sum + a.minutes, 0)
  const canSaveManual = manualTotal > 0 || manualValidApps.length > 0

  async function saveManual() {
    const totalMins = manualTotal
    const apps = manualValidApps
    if (!totalMins && apps.length === 0) return

    setSaving(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { toast.error('You are signed out'); return }

      // The model turns the numbers into a verdict; a failure here must not lose
      // the data the user just typed, so the summary is simply left empty.
      let summary: string | null = null
      try {
        const res = await fetch('/api/screentime/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            manualData: { total: fmtTime(totalMins), totalMins, apps },
          }),
        })
        const r = await res.json().catch(() => ({}))
        if (res.ok && r.summary) summary = r.summary
      } catch {
        /* saved without a verdict */
      }

      const { error } = await supabase.from('screentime_logs').upsert({
        user_id: user.id,
        date: today,
        total_mins: totalMins,
        apps: apps.map((a) => ({ ...a, category: 'other' })),
        screenshot_url: todayLog?.screenshot_url ?? null,
        ai_summary: summary,
      }, { onConflict: 'user_id,date' })

      if (error) {
        haptic('error')
        toast.error('Could not save', { description: 'Your numbers are still here. Check your connection and try again.' })
        return
      }

      await load()
      setShowManual(false)
      setChartDate(null)
      haptic('success')
      toast.success('Screen time saved', {
        description: summary ? undefined : 'Saved without a coach verdict this time.',
      })
    } finally {
      setSaving(false)
    }
  }

  // ---- Derived: the last seven days ----
  const week = useMemo(() => {
    const byDate = new Map(logs.map((l) => [l.date, l]))
    return lastSevenDays(today).map((date) => ({ date, log: byDate.get(date) ?? null, mins: byDate.get(date)?.total_mins ?? 0 }))
  }, [logs, today])

  const weekLogged = week.filter((d) => d.mins > 0)
  const weekAvg = weekLogged.length ? Math.round(weekLogged.reduce((s, d) => s + d.mins, 0) / weekLogged.length) : 0
  const weekMax = Math.max(1, ...week.map((d) => d.mins))
  // Compared with the other logged days, so today does not dilute its own baseline.
  const others = weekLogged.filter((d) => d.date !== today)
  const baseline = others.length ? Math.round(others.reduce((s, d) => s + d.mins, 0) / others.length) : 0
  const todayMins = todayLog?.total_mins ?? 0
  const delta = todayMins > 0 && baseline > 0 ? todayMins - baseline : null

  const activeDate = chartDate ?? today
  const activeDay = week.find((d) => d.date === activeDate) ?? week[week.length - 1]
  const activeLog = activeDay?.log ?? null
  const activeApps = useMemo(() => topApps(activeLog?.apps ?? [], 6), [activeLog])
  const activeAppMax = Math.max(1, ...activeApps.map((a) => a.minutes))

  // History rows are derived once per load, not on every keystroke in the form
  const historyRows = useMemo(() => logs.map((log, i) => {
    const prev = logs[i + 1]
    return {
      log,
      diff: prev?.total_mins && log.total_mins ? log.total_mins - prev.total_mins : 0,
      label: dayLabel(log.date, { weekday: 'short', month: 'short', day: 'numeric' }),
      apps: topApps(log.apps ?? [], 3).map((a) => a.app).join(' · '),
    }
  }), [logs])

  if (loading) return (
    <div className="page-shell page-stack" aria-busy="true" aria-label="Loading screen time">
      <PageHeader title="Screen time" subtitle={' '} />
      <div className="grid gap-4 md:grid-cols-2 md:items-start md:gap-5">
        <div className="page-stack">
          <Skeleton className="h-[148px] w-full rounded-2xl" />
          <Skeleton className="h-[196px] w-full rounded-2xl" />
        </div>
        <div>
          <div className="section-row"><Skeleton className="h-3 w-16" /></div>
          <SkeletonList rows={4} />
        </div>
      </div>
    </div>
  )

  if (loadError && logs.length === 0) return (
    <div className="page-shell page-stack">
      <PageHeader title="Screen time" subtitle={dateLabel} />
      <EmptyState
        icon={<Smartphone size={24} />}
        title="Could not load your screen time"
        description="Check your connection and try again."
        action={<button type="button" className="btn btn-gold" onClick={() => { setLoading(true); load() }}>Try again</button>}
      />
    </div>
  )

  const isToday = activeDate === today

  return (
    <div className="page-shell page-stack">
      <PageHeader title="Screen time" subtitle={dateLabel} />

      {/* One column until there is history to sit beside it */}
      <div className={cn('grid gap-4 md:items-start md:gap-5', logs.length > 0 && 'md:grid-cols-2')}>
        <div className={cn('page-stack min-w-0', logs.length === 0 && 'mx-auto w-full max-w-xl')}>
          {/* ---------- Today ---------- */}
          <section className="nafs-card-gold p-5" aria-labelledby="st-today">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 id="st-today" className="section-header">Today</h2>
                <p className="mt-2 font-bold leading-none tabular-nums text-foreground"
                  style={{ fontFamily: 'var(--font-display), var(--font-inter), system-ui, sans-serif' }}>
                  {todayMins > 0 ? (
                    <>
                      {todayMins >= 60 && <><span className="text-[40px]">{Math.floor(todayMins / 60)}</span><span className="mr-2 text-lg text-muted-foreground">h</span></>}
                      <span className="text-[40px]">{todayMins % 60}</span><span className="text-lg text-muted-foreground">m</span>
                    </>
                  ) : (
                    <span className="text-[40px] text-muted-foreground">—</span>
                  )}
                </p>
              </div>
              {todayLog?.screenshot_url && (
                <button type="button" onClick={() => openDetail(todayLog)} aria-label="View today's screenshot"
                  className="pressable flex-shrink-0 overflow-hidden rounded-lg border border-white/10">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={todayLog.screenshot_url} alt="" width={44} height={60} loading="lazy" decoding="async"
                    className="h-[60px] w-11 object-cover" />
                </button>
              )}
            </div>

            <p className="mt-3 flex min-h-[20px] items-center gap-1.5 text-[13px] leading-snug text-muted-foreground">
              {todayMins === 0 ? (
                'Nothing logged yet today.'
              ) : delta == null ? (
                'Log a few more days to see how today compares.'
              ) : Math.abs(delta) < 5 ? (
                <><Minus size={14} aria-hidden className="flex-shrink-0" /> Right on your recent average of {fmtTime(baseline)}.</>
              ) : delta > 0 ? (
                <><TrendingUp size={14} aria-hidden className="flex-shrink-0 text-red-300" />
                  <span><span className="font-semibold text-red-300">{fmtTime(delta)} more</span> than your recent average.</span></>
              ) : (
                <><TrendingDown size={14} aria-hidden className="flex-shrink-0 text-emerald-300" />
                  <span><span className="font-semibold text-emerald-300">{fmtTime(-delta)} less</span> than your recent average.</span></>
              )}
            </p>

            <div className="mt-4 flex gap-2">
              <button type="button" onClick={openManual} className="btn btn-gold min-w-0 flex-1">
                {todayMins > 0 ? <Pencil size={16} aria-hidden /> : <Plus size={16} aria-hidden />}
                <span className="truncate">{todayMins > 0 ? 'Update' : 'Log screen time'}</span>
              </button>
              <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading} aria-busy={uploading}
                className="btn btn-secondary min-w-0 flex-1">
                {uploading ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <ImagePlus size={16} aria-hidden />}
                <span className="truncate">{uploading ? 'Uploading…' : todayLog?.screenshot_url ? 'Replace shot' : 'Screenshot'}</span>
              </button>
            </div>
            {/*
              Explicit MIME types rather than image/* — the Android WebView in the
              Capacitor shell jumps straight to the camera for the wildcard, which
              makes picking an existing screenshot impossible. Listing the types
              sends it to the gallery/files picker instead.
            */}
            <input ref={fileRef} type="file"
              accept="image/png,image/jpeg,image/jpg,image/webp,image/heic"
              onChange={handleUpload} className="hidden" tabIndex={-1} aria-hidden />
          </section>

          {/* ---------- Last 7 days ---------- */}
          {weekLogged.length > 0 && (
            <section className="nafs-card p-4 sm:p-5" aria-labelledby="st-week">
              <div className="flex items-baseline justify-between gap-3">
                <h2 id="st-week" className="section-header">Last 7 days</h2>
                <p className="text-xs tabular-nums text-muted-foreground">
                  avg <span className="font-semibold text-foreground">{fmtTime(weekAvg)}</span>
                </p>
              </div>

              <p className="mt-3 text-sm tabular-nums text-muted-foreground" aria-live="polite">
                <span className="font-semibold text-foreground">
                  {isToday ? 'Today' : dayLabel(activeDate, { weekday: 'long', month: 'short', day: 'numeric' })}
                </span>
                {' · '}{activeDay.mins > 0 ? fmtTime(activeDay.mins) : 'not logged'}
              </p>

              {/* One series, one hue; the picked day is the only emphasis. */}
              <div className="relative mt-3" data-no-ptr>
                {weekAvg > 0 && (
                  <div aria-hidden className="pointer-events-none absolute inset-x-0 border-t border-dashed border-white/25"
                    style={{ bottom: `calc(24px + ${(weekAvg / weekMax) * 96}px)` }} />
                )}
                <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="Screen time per day, last seven days">
                  {week.map((d) => {
                    const picked = d.date === activeDate
                    const h = d.mins > 0 ? Math.max(4, Math.round((d.mins / weekMax) * 96)) : 0
                    return (
                      <button key={d.date} type="button"
                        onClick={() => { haptic('light'); setChartDate(d.date === today ? null : d.date) }}
                        aria-pressed={picked}
                        aria-label={`${dayLabel(d.date, { weekday: 'long', month: 'short', day: 'numeric' })}: ${d.mins > 0 ? fmtTime(d.mins) : 'not logged'}`}
                        title={`${dayLabel(d.date, { weekday: 'short', month: 'short', day: 'numeric' })} · ${d.mins > 0 ? fmtTime(d.mins) : 'not logged'}`}
                        className="group flex min-w-0 flex-col items-center justify-end rounded-lg pt-1">
                        <span className="flex h-24 w-full items-end justify-center">
                          {h > 0 ? (
                            <span className={cn('w-full max-w-[28px] rounded-t-[4px] transition-[height,background-color] duration-300',
                              picked ? 'bg-gold' : 'bg-gold/35 group-hover:bg-gold/55')}
                              style={{ height: h }} />
                          ) : (
                            <span className={cn('h-1 w-1 rounded-full', picked ? 'bg-gold' : 'bg-white/20')} />
                          )}
                        </span>
                        <span className={cn('flex h-6 items-center text-[11px] font-medium',
                          picked ? 'text-foreground' : 'text-muted-foreground')}>
                          {d.date === today ? 'Today' : dayLabel(d.date, { weekday: 'narrow' })}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Dashed line: average of logged days. Tap a day for its apps.</p>
            </section>
          )}

          {/* ---------- Apps + verdict for the picked day ---------- */}
          {activeLog && (activeApps.length > 0 || activeLog.ai_summary) && (
            <section className="nafs-card overflow-hidden" aria-labelledby="st-apps">
              {activeLog.ai_summary && (
                <div className="p-4 sm:p-5">
                  <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-gold">
                    <Sparkles size={13} aria-hidden /> Coach verdict{isToday ? '' : ` · ${dayLabel(activeDate, { weekday: 'short' })}`}
                  </p>
                  <p className="selectable text-sm leading-relaxed text-foreground [overflow-wrap:anywhere]">{activeLog.ai_summary}</p>
                </div>
              )}
              {activeApps.length > 0 && (
                <div className={cn('p-4 sm:p-5', activeLog.ai_summary && 'border-t border-white/[0.08]')}>
                  <h2 id="st-apps" className="section-header mb-3">Top apps{isToday ? ' today' : ''}</h2>
                  <AppBars apps={activeApps} max={activeAppMax} total={activeLog.total_mins} />
                </div>
              )}
            </section>
          )}

          {logs.length === 0 && (
            <EmptyState
              icon={<Smartphone size={24} />}
              title="Start with today"
              description="Open Screen Time in your phone's settings, then type in the total and your top apps. The coach turns it into a verdict."
              action={<button type="button" onClick={openManual} className="btn btn-gold">Log screen time</button>}
            />
          )}
        </div>

        {/* ---------- History ---------- */}
        {logs.length > 0 && (
          <section className="min-w-0" aria-labelledby="st-history">
            <div className="section-row">
              <h2 id="st-history" className="section-header">History</h2>
              <span className="badge tabular-nums">{logs.length}</span>
            </div>
            <div className="nafs-card list-group">
              {historyRows.map(({ log, diff, label, apps }) => (
                <button key={log.id} type="button" onClick={() => openDetail(log)}
                  aria-haspopup="dialog" className="list-row">
                  {log.screenshot_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={log.screenshot_url} alt="" loading="lazy" decoding="async"
                      width={36} height={48}
                      className="h-12 w-9 flex-shrink-0 rounded-lg border border-white/10 object-cover" />
                  ) : (
                    <span className="flex h-12 w-9 flex-shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-muted-foreground" aria-hidden>
                      <Smartphone size={16} />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2">
                      <span className="list-row-title">{label}</span>
                      {log.date === today && <span className="badge badge-gold flex-shrink-0">Today</span>}
                    </p>
                    <p className="list-row-sub">{apps || (log.total_mins > 0 ? 'No apps listed' : 'Screenshot only')}</p>
                  </div>
                  <div className="flex-shrink-0 text-right">
                    {log.total_mins > 0 && (
                      <p className="text-[15px] font-bold tabular-nums text-foreground">{fmtTime(log.total_mins)}</p>
                    )}
                    {diff !== 0 && (
                      <p className={cn('mt-0.5 flex items-center justify-end gap-0.5 text-xs tabular-nums',
                        diff > 0 ? 'text-red-300' : 'text-emerald-300'
                      )}>
                        {diff > 0 ? <TrendingUp size={12} aria-hidden /> : <TrendingDown size={12} aria-hidden />}
                        <span className="sr-only">{diff > 0 ? 'up' : 'down'}</span>
                        {fmtTime(Math.abs(diff))}
                      </p>
                    )}
                  </div>
                  <ChevronRight size={16} aria-hidden className="-mr-1 flex-shrink-0 text-muted-foreground/60" />
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* ---------- Manual entry ---------- */}
      <Sheet open={showManual} onClose={closeManual} dismissible={!saving}
        title={todayMins > 0 ? "Update today's screen time" : "Today's screen time"}
        footer={
          <button type="button" onClick={saveManual} disabled={saving || !canSaveManual} aria-busy={saving}
            className="btn btn-gold btn-lg flex-1">
            {saving ? <><Loader2 size={18} className="animate-spin" aria-hidden /> Saving…</> : 'Save screen time'}
          </button>
        }>
        <div className="space-y-5">
          <fieldset>
            <legend className="field-label">Total time</legend>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex items-center gap-2">
                <input type="number" inputMode="numeric" min="0" max="24"
                  value={manualHours} onChange={(e) => setManualHours(e.target.value)}
                  placeholder="4" aria-label="Hours"
                  className="log-input min-w-0 flex-1 text-center text-lg font-semibold tabular-nums" />
                <span className="w-7 flex-shrink-0 text-[13px] text-muted-foreground">hrs</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="number" inputMode="numeric" min="0" max="59"
                  value={manualMins} onChange={(e) => setManualMins(e.target.value)}
                  placeholder="30" aria-label="Minutes"
                  className="log-input min-w-0 flex-1 text-center text-lg font-semibold tabular-nums" />
                <span className="w-7 flex-shrink-0 text-[13px] text-muted-foreground">min</span>
              </label>
            </div>
          </fieldset>

          <fieldset>
            <legend className="field-label">Top apps</legend>
            <div className="space-y-2">
              {manualApps.map((row, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input value={row.app}
                    onChange={(e) => setManualApps((prev) =>
                      prev.map((r, j) => (j === i ? { ...r, app: e.target.value } : r)))}
                    placeholder="WhatsApp" aria-label={`App ${i + 1} name`}
                    autoCapitalize="words" maxLength={80}
                    className="log-input min-w-0 flex-1" />
                  <input type="number" inputMode="numeric" min="0" value={row.minutes}
                    onChange={(e) => setManualApps((prev) =>
                      prev.map((r, j) => (j === i ? { ...r, minutes: e.target.value } : r)))}
                    placeholder="45" aria-label={`App ${i + 1} minutes`}
                    className="log-input w-[72px] flex-shrink-0 px-2 text-center tabular-nums" />
                  <span className="flex-shrink-0 text-[13px] text-muted-foreground" aria-hidden>m</span>
                  {manualApps.length > 1 && (
                    <button type="button"
                      onClick={() => setManualApps((prev) => prev.filter((_, j) => j !== i))}
                      aria-label={`Remove app ${i + 1}`}
                      className="icon-btn -mr-2 active:text-red-300">
                      <X size={16} aria-hidden />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <button type="button"
              onClick={() => setManualApps((prev) => [...prev, { app: '', minutes: '' }])}
              className="btn btn-ghost btn-block mt-2 border border-dashed border-white/15">
              <Plus size={16} aria-hidden /> Add app
            </button>
            {manualAppsSum > 0 && manualAppsSum > manualTotal && (
              <p className="field-hint text-amber-200" role="status">
                Your apps add up to {fmtTime(manualAppsSum)}, more than the total. Raise the total to cover them, or the coach cannot give a verdict.
              </p>
            )}
          </fieldset>
        </div>
      </Sheet>

      {/* ---------- A day from history ---------- */}
      <Sheet open={detailOpen && !!selectedLog} onClose={closeDetail}
        title={selectedLog ? dayLabel(selectedLog.date, { weekday: 'long', month: 'long', day: 'numeric' }) : ''}>
        {selectedLog && <DayDetail log={selectedLog} />}
      </Sheet>
    </div>
  )
}

/** Horizontal bars, longest first, value at the end of each row. */
function AppBars({ apps, max, total }: { apps: AppUsage[]; max: number; total: number }) {
  return (
    <ol className="space-y-3">
      {apps.map((app, i) => (
        <li key={`${app.app}-${i}`}>
          <div className="mb-1 flex justify-between gap-3 text-[13px]">
            <span className="truncate font-medium text-foreground">{app.app}</span>
            <span className="flex-shrink-0 tabular-nums text-muted-foreground">
              {fmtTime(app.minutes)}
              {total > 0 && <span className="text-muted-foreground/70"> · {Math.min(100, Math.round((app.minutes / total) * 100))}%</span>}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div className="h-full rounded-full bg-gold/70"
              style={{ width: `${Math.max(2, Math.round((app.minutes / max) * 100))}%` }} />
          </div>
        </li>
      ))}
    </ol>
  )
}

function DayDetail({ log }: { log: Log }) {
  const apps = topApps(log.apps ?? [], 10)
  const max = Math.max(1, ...apps.map((a) => a.minutes))
  const empty = !log.total_mins && apps.length === 0 && !log.ai_summary && !log.screenshot_url
  return (
    <div className="space-y-5">
      <div>
        <p className="section-header">Total</p>
        <p className="stat-value mt-1.5 text-3xl">{fmtTime(log.total_mins)}</p>
      </div>

      {log.ai_summary && (
        <div className="surface-inset p-4">
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-gold">
            <Sparkles size={13} aria-hidden /> Coach verdict
          </p>
          <p className="selectable text-sm leading-relaxed text-foreground [overflow-wrap:anywhere]">{log.ai_summary}</p>
        </div>
      )}

      {apps.length > 0 && (
        <div>
          <p className="section-header mb-3">Top apps</p>
          <AppBars apps={apps} max={max} total={log.total_mins} />
        </div>
      )}

      {log.screenshot_url && (
        <div>
          <p className="section-header mb-3">Screenshot</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={log.screenshot_url} alt="Screen time screenshot for this day"
            loading="lazy" decoding="async"
            className="max-h-[70dvh] w-full rounded-xl border border-white/10 bg-black/20 object-contain" />
        </div>
      )}

      {empty && <p className="text-sm text-muted-foreground">Nothing was recorded for this day.</p>}
    </div>
  )
}
