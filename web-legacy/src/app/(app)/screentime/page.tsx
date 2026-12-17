'use client'

export const dynamic = 'force-dynamic'

import { useState, useRef, useEffect, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Upload, TrendingUp, TrendingDown, Pencil, Plus, X, Smartphone, Zap } from 'lucide-react'
import { cn } from '@/lib/utils'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import { Skeleton, SkeletonList } from '@/components/ui/Skeleton'

interface AppUsage { app: string; minutes: number; category: string }
interface Log { id: string; date: string; total_mins: number; apps: AppUsage[]; screenshot_url: string | null; ai_summary: string | null }

const CAT_COLORS: Record<string, string> = {
  social: 'bg-red-400', entertainment: 'bg-orange-400',
  productivity: 'bg-emerald-400', communication: 'bg-purple-400',
  learning: 'bg-blue-400', other: 'bg-gray-400',
}

function fmtTime(mins: number) {
  if (!mins) return '—'
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`
}

function topApps(apps: AppUsage[], n: number) {
  return [...apps].sort((a, b) => b.minutes - a.minutes).slice(0, n)
}

export default function ScreentimePage() {
  const supabase = createClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const [logs, setLogs] = useState<Log[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [selectedLog, setSelectedLog] = useState<Log | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Manual entry — the fallback whenever the screenshot can't be read
  const [showManual, setShowManual] = useState(false)
  const [manualHours, setManualHours] = useState('')
  const [manualMins, setManualMins] = useState('')
  const [manualApps, setManualApps] = useState<{ app: string; minutes: string }[]>([
    { app: '', minutes: '' },
  ])

  const today = new Date().toISOString().split('T')[0]

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [])

  async function load() {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    const { data } = await supabase.from('screentime_logs').select('*')
      .eq('user_id', user.id).order('date', { ascending: false }).limit(30)
    const list = data ?? []
    setLogs(list)
    if (list.length > 0) setSelectedLog(list[0])
    setLoading(false)
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''
    setSaving(true)

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setSaving(false); return }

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
    } catch {}

    // 2. Keep the screenshot as the visual record, preserving any numbers
    //    already entered for today. Reading the image automatically was tried
    //    and dropped — small vision models misread the durations, and a
    //    confident wrong number is worse than none. You type the numbers.
    await supabase.from('screentime_logs').upsert({
      user_id: user.id,
      date: today,
      total_mins: todayLog?.total_mins ?? 0,
      apps: todayLog?.apps ?? [],
      screenshot_url: screenshotUrl,
      ai_summary: todayLog?.ai_summary ?? null,
    }, { onConflict: 'user_id,date' })

    await load()
    setSaving(false)

    if (!todayLog?.total_mins) {
      setNotice('Screenshot saved. Now add the numbers below and the coach will read them.')
      setShowManual(true)
    }
  }

  async function saveManual() {
    const totalMins = (Number(manualHours) || 0) * 60 + (Number(manualMins) || 0)
    const apps = manualApps
      .filter((a) => a.app.trim() && Number(a.minutes) > 0)
      .map((a) => ({ app: a.app.trim(), minutes: Number(a.minutes) }))
    if (!totalMins && apps.length === 0) return

    setSaving(true)
    setNotice(null)
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setSaving(false); return }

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
    } catch {}

    await supabase.from('screentime_logs').upsert({
      user_id: user.id,
      date: today,
      total_mins: totalMins,
      apps: apps.map((a) => ({ ...a, category: 'other' })),
      screenshot_url: todayLog?.screenshot_url ?? null,
      ai_summary: summary,
    }, { onConflict: 'user_id,date' })

    await load()
    setShowManual(false)
    setManualHours(''); setManualMins('')
    setManualApps([{ app: '', minutes: '' }])
    setSaving(false)
  }

  const todayLog = logs.find((l) => l.date === today)
  const todayTopApps = useMemo(() => topApps(todayLog?.apps ?? [], 6), [todayLog])

  // History rows are derived once per load, not on every keystroke in the form
  const historyRows = useMemo(() => logs.map((log, i) => {
    const prev = logs[i + 1]
    return {
      log,
      diff: prev?.total_mins ? log.total_mins - prev.total_mins : 0,
      label: new Date(log.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
      apps: topApps(log.apps ?? [], 3).map((a) => a.app).join(' · '),
    }
  }), [logs])

  const dateLabel = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })

  if (loading) return (
    <div className="page-shell page-stack" aria-busy="true" aria-label="Loading screen time">
      <PageHeader title="Screen Time" subtitle={"\u00A0"} />
      <div className="grid gap-4 md:grid-cols-2 md:items-start md:gap-5">
        <div className="page-stack">
          <Skeleton className="h-[60px] w-full rounded-2xl" />
          <Skeleton className="h-[88px] w-full rounded-2xl" />
          <Skeleton className="h-40 w-full rounded-2xl" />
        </div>
        <div>
          <div className="section-row"><Skeleton className="h-3 w-16" /></div>
          <SkeletonList rows={4} />
        </div>
      </div>
    </div>
  )

  return (
    <div className="page-shell page-stack">
      <PageHeader title="Screen Time" subtitle={dateLabel} />

      <div className="grid gap-4 md:grid-cols-2 md:items-start md:gap-5">
        {/* ---------- Today ---------- */}
        <div className="page-stack min-w-0">
          {/* Attaching a screenshot is optional — the numbers below are the data */}
          <button type="button" onClick={() => fileRef.current?.click()} disabled={saving}
            aria-busy={saving}
            className="nafs-card nafs-card-interactive flex w-full items-center gap-3 px-4 py-3 text-left disabled:opacity-60">
            <span className="icon-tile" aria-hidden>
              <Upload size={18} className={saving ? 'animate-pulse' : undefined} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="list-row-title block">
                {saving ? 'Saving…' : todayLog?.screenshot_url ? 'Replace screenshot' : 'Attach screenshot'}
              </span>
              <span className="list-row-sub block">optional · kept as your visual record</span>
            </span>
          </button>
          {/*
            Explicit MIME types rather than image/* — the Android WebView in the
            Capacitor shell jumps straight to the camera for the wildcard, which
            makes picking an existing screenshot impossible. Listing the types
            sends it to the gallery/files picker instead.
          */}
          <input ref={fileRef} type="file"
            accept="image/png,image/jpeg,image/jpg,image/webp,image/heic"
            onChange={handleUpload} className="hidden" tabIndex={-1} aria-hidden />

          {notice && (
            <div className="notice notice-gold" role="status">{notice}</div>
          )}

          {/* Manual entry */}
          {!showManual ? (
            <button type="button" onClick={() => setShowManual(true)}
              className="nafs-card-gold nafs-card-interactive flex w-full items-center gap-4 p-4 text-left">
              <span className="icon-tile icon-tile-gold h-12 w-12" aria-hidden>
                <Pencil size={20} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="section-title block">
                  {todayLog?.total_mins ? "Update today's screen time" : "Add today's screen time"}
                </span>
                <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground">
                  Total plus your top apps — the coach gives a verdict
                </span>
              </span>
            </button>
          ) : (
            <div className="nafs-card anim-fade space-y-4 p-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="section-title">Today&apos;s screen time</h2>
                <button type="button" onClick={() => { setShowManual(false); setNotice(null) }}
                  aria-label="Close" className="icon-btn -mr-2 -my-1">
                  <X size={18} aria-hidden />
                </button>
              </div>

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
                        autoCapitalize="words"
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
              </fieldset>

              <button type="button" onClick={saveManual} disabled={saving} aria-busy={saving}
                className="btn btn-gold btn-lg btn-block">
                {saving ? 'Saving…' : 'Save screen time'}
              </button>
            </div>
          )}

          {/* Today's screenshot */}
          {todayLog?.screenshot_url && (
            <div className="nafs-card overflow-hidden">
              <div className="flex items-center justify-between gap-3 px-4 pb-3 pt-4">
                <h2 className="section-title">Today&apos;s upload</h2>
                {todayLog.total_mins > 0 && (
                  <p className="text-xl font-bold tabular-nums text-foreground">{fmtTime(todayLog.total_mins)}</p>
                )}
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={todayLog.screenshot_url} alt="Today's screen time screenshot"
                loading="lazy" decoding="async"
                className="max-h-96 w-full bg-black/20 object-contain" />
              {todayLog.ai_summary && (
                <div className="border-t border-white/10 p-4">
                  <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-gold">
                    <Zap size={13} aria-hidden /> AI verdict
                  </p>
                  <p className="text-sm leading-relaxed text-foreground">{todayLog.ai_summary}</p>
                </div>
              )}
              {todayTopApps.length > 0 && (
                <ol className="space-y-3 border-t border-white/10 p-4">
                  {todayTopApps.map((app, i) => (
                    <li key={i} className="flex items-center gap-3">
                      <span className="w-4 flex-shrink-0 text-xs tabular-nums text-muted-foreground">{i + 1}</span>
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex justify-between gap-3 text-[13px]">
                          <span className="truncate font-medium text-foreground">{app.app}</span>
                          <span className="flex-shrink-0 tabular-nums text-muted-foreground">{fmtTime(app.minutes)}</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                          <div className={cn('h-full rounded-full', CAT_COLORS[app.category] ?? 'bg-white/30')}
                            style={{ width: `${Math.round((app.minutes / todayLog.total_mins) * 100)}%` }} />
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}

          {/* No data yet */}
          {!todayLog && (
            <EmptyState
              icon={<Smartphone size={24} />}
              title="No upload yet today"
              description={<>Upload your screen time screenshot.<br />It saves by date — one per day.</>}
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
              {historyRows.map(({ log, diff, label, apps }) => {
                const isSelected = selectedLog?.date === log.date
                return (
                  <button key={log.id} type="button" aria-pressed={isSelected}
                    onClick={() => setSelectedLog(isSelected ? null : log)}
                    className={cn('list-row', isSelected && 'bg-gold/[0.07]')}>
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
                      {apps && <p className="list-row-sub">{apps}</p>}
                    </div>
                    <div className="flex-shrink-0 text-right">
                      {log.total_mins > 0 && (
                        <p className="text-[15px] font-bold tabular-nums text-foreground">{fmtTime(log.total_mins)}</p>
                      )}
                      {diff !== 0 && log.total_mins > 0 && (
                        <p className={cn('mt-0.5 flex items-center justify-end gap-0.5 text-xs tabular-nums',
                          diff > 0 ? 'text-red-300' : 'text-emerald-300'
                        )}>
                          {diff > 0 ? <TrendingUp size={12} aria-hidden /> : <TrendingDown size={12} aria-hidden />}
                          <span className="sr-only">{diff > 0 ? 'up' : 'down'}</span>
                          {Math.abs(diff)}m
                        </p>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
