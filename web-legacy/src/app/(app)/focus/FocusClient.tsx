'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Bell, Check, ChevronRight, Minus, Pause, Play, Plus, RotateCcw, SkipForward,
  SlidersHorizontal, Sun, Target, Timer, Trash2, Volume2, Zap,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { TaskPriority, TaskType } from '@/lib/tasks'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import ProgressRing from '@/components/ui/ProgressRing'
import Segmented from '@/components/ui/Segmented'
import Sheet from '@/components/ui/Sheet'
import SwipeRow from '@/components/ui/SwipeRow'
import { Skeleton } from '@/components/ui/Skeleton'
import { celebrate } from '@/components/ui/Celebration'
import { haptic } from '@/components/ui/haptic'
import { useToast } from '@/components/ui/Toast'
import {
  DEFAULT_SETTINGS, LIMITS, dayKey, formatClock, formatMinutes, idleTimer,
  loadHistory, loadSettings, loadTimer, sanitizeSettings, saveHistory, saveSettings, saveTimer, summarize,
  type FocusMode, type FocusSession, type FocusSettings, type FocusTimer,
} from './storage'

export interface FocusTask {
  id: string
  title: string
  type: TaskType
  priority: TaskPriority
}

interface Props {
  tasks: FocusTask[]
  /** From /focus?task=<id> ("Focus on this" in Tasks). */
  initialTaskId: string | null
}

const MODE_LABEL: Record<FocusMode, string> = { focus: 'Focus', short: 'Short break', long: 'Long break' }
const MODE_COLOR: Record<FocusMode, string> = { focus: '#C9A227', short: '#2DD4BF', long: '#2DD4BF' }
const TYPE_LABEL: Record<TaskType, string> = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' }
const MODE_OPTIONS: { value: FocusMode; label: string }[] = [
  { value: 'focus', label: 'Focus' },
  { value: 'short', label: 'Break' },
  { value: 'long', label: 'Long break' },
]
const PRESETS = [
  { focusMin: 25, shortMin: 5, longMin: 15 },
  { focusMin: 50, shortMin: 10, longMin: 20 },
  { focusMin: 90, shortMin: 15, longMin: 30 },
] as const
const RECENT_COUNT = 6

/** A phase that is noticed more than this long after it ended happened while the app was away. */
const LATE_MS = 3000

function remainingOf(t: FocusTimer, now: number): number {
  return t.status === 'running' && t.endAt !== null ? Math.max(0, t.endAt - now) : t.remainingMs
}

function sessionId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export default function FocusClient({ tasks, initialTaskId }: Props) {
  const router = useRouter()
  const toast = useToast()

  // Storage is read after mount, so the server and first client render agree.
  const [ready, setReady] = useState(false)
  const [settings, setSettings] = useState<FocusSettings>(DEFAULT_SETTINGS)
  const [timer, setTimer] = useState<FocusTimer>(() => idleTimer('focus', DEFAULT_SETTINGS, 0, { cycleDay: '' }))
  const [history, setHistory] = useState<FocusSession[]>([])
  const [now, setNow] = useState(0)
  const [sheet, setSheet] = useState<'settings' | 'task' | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [wakeSupported, setWakeSupported] = useState(false)

  // Refs mirror the state so timer callbacks always act on the latest values
  // and a phase can never be completed twice.
  const settingsRef = useRef(settings)
  const timerRef = useRef(timer)
  const historyRef = useRef(history)
  const tasksRef = useRef(tasks)
  const audioRef = useRef<AudioContext | null>(null)
  const loaded = useRef(false)
  useEffect(() => { tasksRef.current = tasks }, [tasks])

  const commitTimer = useCallback((next: FocusTimer) => {
    timerRef.current = next
    setTimer(next)
    saveTimer(next)
  }, [])
  const commitSettings = useCallback((next: FocusSettings) => {
    settingsRef.current = next
    setSettings(next)
    saveSettings(next)
  }, [])
  const commitHistory = useCallback((next: FocusSession[]) => {
    historyRef.current = next
    setHistory(next)
    saveHistory(next)
  }, [])

  const closeSheet = useCallback(() => setSheet(null), [])

  // ---- feedback ----
  const unlockAudio = useCallback(() => {
    // An AudioContext may only start from a tap; Start is that tap.
    try {
      const Ctor = window.AudioContext
        ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return
      if (!audioRef.current) audioRef.current = new Ctor()
      if (audioRef.current.state === 'suspended') void audioRef.current.resume()
    } catch {
      /* no audio on this device */
    }
  }, [])

  const chime = useCallback(() => {
    const ctx = audioRef.current
    if (!ctx || ctx.state !== 'running') return
    try {
      const t0 = ctx.currentTime
      ;[784, 1046.5].forEach((freq, i) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        const at = t0 + i * 0.22
        osc.type = 'sine'
        osc.frequency.value = freq
        gain.gain.setValueAtTime(0.0001, at)
        gain.gain.exponentialRampToValueAtTime(0.22, at + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.6)
        osc.connect(gain).connect(ctx.destination)
        osc.start(at)
        osc.stop(at + 0.65)
      })
    } catch {
      /* ignore */
    }
  }, [])

  const notify = useCallback(async (title: string, body: string) => {
    try {
      if (!('Notification' in window) || Notification.permission !== 'granted') return
      const options = { body, tag: 'nafs-focus', icon: '/icons/icon-192.png', data: { url: '/focus' } }
      // iOS only shows notifications through the service worker registration.
      const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined
      if (reg) await reg.showNotification(title, options)
      else new Notification(title, options)
    } catch {
      /* best effort */
    }
  }, [])

  const markTaskDone = useCallback(async (taskId: string) => {
    try {
      const res = await fetch(`/api/tasks/${taskId}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: true }),
      })
      if (!res.ok) throw new Error('failed')
      const t = timerRef.current
      if (t.taskId === taskId) commitTimer({ ...t, taskId: null, taskTitle: null })
      toast.success('Task marked done')
      router.refresh()
    } catch {
      toast.error('Task not updated', { description: 'Check your connection and try again from Tasks.' })
    }
  }, [commitTimer, router, toast])

  // ---- phase end ----
  // `endedAt` is when the phase really ended (its stored end time), which may
  // be well before now if the phone was locked or the app was closed.
  const finish = useCallback((endedAt: number, early: boolean) => {
    const t = timerRef.current
    const s = settingsRef.current
    const nowTs = Date.now()
    const late = nowTs - endedAt > LATE_MS
    const today = dayKey(nowTs)
    let cycle = t.cycleDay === today ? t.cycle : 0
    let next: FocusMode = 'focus'
    let logged = 0

    if (t.mode === 'focus') {
      const leftMs = early ? remainingOf(t, nowTs) : 0
      logged = Math.round((t.durationMs - leftMs) / 60_000)
      if (logged >= 1) {
        const session: FocusSession = {
          id: sessionId(),
          startedAt: t.startedAt ?? endedAt - logged * 60_000,
          endedAt,
          minutes: logged,
          taskId: t.taskId,
          taskTitle: t.taskTitle,
        }
        commitHistory([session, ...historyRef.current].sort((a, b) => b.endedAt - a.endedAt))
        cycle = Math.min(cycle + 1, s.longEvery)
      }
      next = logged >= 1 && cycle >= s.longEvery ? 'long' : 'short'
    } else if (t.mode === 'long' || cycle >= s.longEvery) {
      cycle = 0
    }

    const base = idleTimer(next, s, nowTs, { cycle, cycleDay: today, taskId: t.taskId, taskTitle: t.taskTitle })
    // Only chain phases while the app is actually in front of the user.
    const auto = s.autoStart && !late
    commitTimer(auto ? { ...base, status: 'running', endAt: nowTs + base.durationMs, startedAt: nowTs } : base)
    setNow(nowTs)

    const nextLine = next === 'focus'
      ? 'Ready for the next focus session.'
      : `Time for a ${next === 'long' ? 'long' : 'short'} break.`

    if (t.mode === 'focus') {
      if (logged < 1) return // skipped before a minute passed: nothing to report
      const taskId = t.taskId
      toast({
        id: 'focus-phase',
        variant: 'success',
        title: early ? 'Session ended early' : 'Focus session complete',
        description: `${formatMinutes(logged)} logged${t.taskTitle ? ` on ${t.taskTitle}` : ''}. ${nextLine}`,
        action: taskId ? { label: 'Mark done', onClick: () => { void markTaskDone(taskId) } } : undefined,
        duration: taskId ? 10_000 : 6000,
      })
    } else if (!early) {
      toast({ id: 'focus-phase', title: 'Break over', description: nextLine })
    }

    if (early || late) return
    if (s.sound) chime()
    if (next === 'long') celebrate()
    else haptic('success')
    if (s.notify && document.visibilityState !== 'visible') {
      void notify(
        t.mode === 'focus' ? 'Focus session complete' : 'Break over',
        t.mode === 'focus' ? `${formatMinutes(logged)} logged. ${nextLine}` : nextLine,
      )
    }
  }, [chime, commitHistory, commitTimer, markTaskDone, notify, toast])

  // ---- load once ----
  useEffect(() => {
    if (loaded.current) return
    loaded.current = true
    const nowTs = Date.now()
    const s = loadSettings()
    let t = loadTimer(s, nowTs)
    // A new day starts a new set of sessions.
    if (t.status === 'idle' && t.cycleDay !== dayKey(nowTs)) {
      t = idleTimer('focus', s, nowTs, { taskId: t.taskId, taskTitle: t.taskTitle })
    }

    const requested = initialTaskId ? tasksRef.current.find((x) => x.id === initialTaskId) : undefined
    if (requested && t.taskId !== requested.id) {
      if (t.status === 'idle') {
        t = idleTimer('focus', s, nowTs, { cycle: t.cycle, cycleDay: t.cycleDay, taskId: requested.id, taskTitle: requested.title })
      } else {
        // Do not hijack a session that is already under way.
        toast({
          title: 'A session is already running',
          description: t.taskTitle ? `Linked to ${t.taskTitle}.` : 'It is not linked to a task.',
          action: {
            label: 'Switch task',
            onClick: () => commitTimer({ ...timerRef.current, taskId: requested.id, taskTitle: requested.title }),
          },
          duration: 8000,
        })
      }
    }
    if (initialTaskId) {
      // Drop ?task so a reload does not link it again after the user changes it.
      try { window.history.replaceState(window.history.state, '', window.location.pathname) } catch { /* ignore */ }
    }

    settingsRef.current = s
    setSettings(s)
    historyRef.current = loadHistory()
    setHistory(historyRef.current)
    commitTimer(t)
    setNow(nowTs)
    setWakeSupported('wakeLock' in navigator)
    setReady(true)
  }, [commitTimer, initialTaskId, toast])

  // ---- clock ----
  // The countdown is always `endAt - now`, so a throttled or frozen tab (phone
  // locked, app in the background) just catches up when it wakes.
  useEffect(() => {
    if (!ready) return
    const check = () => {
      const t = timerRef.current
      const n = Date.now()
      const endAt = t.status === 'running' ? t.endAt : null
      // Polled four times a second to stay aligned with the wall clock, but
      // only re-render when the displayed second actually changes.
      setNow((prev) => (
        endAt !== null && n < endAt && Math.ceil((endAt - n) / 1000) === Math.ceil((endAt - prev) / 1000) ? prev : n
      ))
      if (endAt !== null && n >= endAt) finish(endAt, false)
    }
    check()
    const id = timer.status === 'running' ? window.setInterval(check, 250) : undefined
    document.addEventListener('visibilitychange', check)
    window.addEventListener('pageshow', check)
    window.addEventListener('focus', check)
    return () => {
      if (id !== undefined) window.clearInterval(id)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('pageshow', check)
      window.removeEventListener('focus', check)
    }
  }, [ready, timer.status, finish])

  // ---- keep the screen awake while running (opt-in) ----
  useEffect(() => {
    if (!ready || !settings.keepAwake || timer.status !== 'running') return
    if (!('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let cancelled = false
    const acquire = async () => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return
      try {
        const l = await navigator.wakeLock.request('screen')
        if (cancelled) void l.release().catch(() => {})
        else lock = l
      } catch {
        /* low power mode or not allowed */
      }
    }
    void acquire()
    // The lock is dropped whenever the page is hidden; take it again on return.
    const onVisible = () => { void acquire() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      if (lock) void lock.release().catch(() => {})
    }
  }, [ready, settings.keepAwake, timer.status])

  const remaining = remainingOf(timer, now)
  const clock = formatClock(remaining)
  const active = timer.status !== 'idle'

  // ---- tab title while a phase is under way ----
  const baseTitle = useRef<string | null>(null)
  useEffect(() => {
    if (!ready || !active) return
    if (baseTitle.current === null) baseTitle.current = document.title
    document.title = `${clock} · ${MODE_LABEL[timer.mode]}`
  }, [ready, active, clock, timer.mode])
  useEffect(() => {
    if (active || baseTitle.current === null) return
    document.title = baseTitle.current
    baseTitle.current = null
  }, [active])
  useEffect(() => () => {
    if (baseTitle.current !== null) document.title = baseTitle.current
  }, [])

  // ---- controls ----
  const start = () => {
    const t = timerRef.current
    if (t.status === 'running') return
    unlockAudio()
    haptic('medium')
    const n = Date.now()
    const left = t.remainingMs > 0 ? t.remainingMs : t.durationMs
    // A fresh session must not be logged against a task that is no longer open.
    const stale = t.status === 'idle' && t.taskId !== null && !tasksRef.current.some((x) => x.id === t.taskId)
    commitTimer({
      ...t,
      status: 'running',
      endAt: n + left,
      remainingMs: left,
      startedAt: t.startedAt ?? n,
      cycleDay: t.cycleDay || dayKey(n),
      taskId: stale ? null : t.taskId,
      taskTitle: stale ? null : t.taskTitle,
    })
    setNow(n)
  }

  const pause = () => {
    const t = timerRef.current
    if (t.status !== 'running') return
    haptic('light')
    const n = Date.now()
    commitTimer({ ...t, status: 'paused', endAt: null, remainingMs: remainingOf(t, n) })
    setNow(n)
  }

  const reset = () => {
    const t = timerRef.current
    if (t.status === 'idle') return
    const n = Date.now()
    // Undo brings the session back paused at the point it was reset.
    const snapshot: FocusTimer = { ...t, status: 'paused', endAt: null, remainingMs: remainingOf(t, n) }
    commitTimer(idleTimer(t.mode, settingsRef.current, n, t))
    setNow(n)
    if (snapshot.durationMs - snapshot.remainingMs >= 60_000) {
      toast({
        id: 'focus-reset',
        title: 'Timer reset',
        action: {
          label: 'Undo',
          onClick: () => { if (timerRef.current.status === 'idle') commitTimer(snapshot) },
        },
      })
    }
  }

  const skip = () => {
    if (timerRef.current.status === 'idle') return
    haptic('light')
    finish(Date.now(), true)
  }

  const selectMode = (mode: FocusMode) => {
    const t = timerRef.current
    if (t.status !== 'idle' || t.mode === mode) return
    commitTimer(idleTimer(mode, settingsRef.current, Date.now(), t))
  }

  const updateSettings = useCallback((patch: Partial<FocusSettings>) => {
    const next = sanitizeSettings({ ...settingsRef.current, ...patch })
    commitSettings(next)
    const t = timerRef.current
    // New lengths apply straight away unless a phase is under way.
    if (t.status === 'idle') commitTimer(idleTimer(t.mode, next, Date.now(), t))
  }, [commitSettings, commitTimer])

  const toggleNotify = async () => {
    if (settingsRef.current.notify) { updateSettings({ notify: false }); return }
    if (!('Notification' in window)) {
      toast.error('Notifications are not available here', {
        description: 'On iPhone, open NAFS from the Home Screen icon to enable them.',
      })
      return
    }
    let permission = Notification.permission
    if (permission === 'default') {
      try { permission = await Notification.requestPermission() } catch { permission = 'denied' }
    }
    if (permission !== 'granted') {
      toast.error('Notifications are blocked', { description: 'Allow them for NAFS in your device settings.' })
      return
    }
    updateSettings({ notify: true })
  }

  const linkTask = (task: FocusTask | null) => {
    commitTimer({ ...timerRef.current, taskId: task?.id ?? null, taskTitle: task?.title ?? null })
    setSheet(null)
  }

  const removeSession = useCallback((session: FocusSession) => {
    commitHistory(historyRef.current.filter((s) => s.id !== session.id))
    toast({
      title: 'Session removed',
      action: {
        label: 'Undo',
        onClick: () => {
          if (historyRef.current.some((s) => s.id === session.id)) return
          commitHistory([...historyRef.current, session].sort((a, b) => b.endedAt - a.endedAt))
        },
      },
    })
  }, [commitHistory, toast])

  const clearHistory = () => {
    const previous = historyRef.current
    if (previous.length === 0) return
    commitHistory([])
    setSheet(null)
    toast({
      title: 'Focus history cleared',
      action: {
        label: 'Undo',
        onClick: () => {
          // Keep anything logged since the clear.
          const ids = new Set(previous.map((s) => s.id))
          const fresh = historyRef.current.filter((s) => !ids.has(s.id))
          commitHistory([...fresh, ...previous].sort((a, b) => b.endedAt - a.endedAt))
        },
      },
      duration: 8000,
    })
  }

  // ---- derived ----
  const summary = useMemo(() => summarize(history, now), [history, now])
  const elapsed = Math.max(0, timer.durationMs - remaining)
  const color = MODE_COLOR[timer.mode]
  const isFocus = timer.mode === 'focus'
  const cycle = Math.min(timer.cycle, settings.longEvery)

  // A linked task that has since been completed or deleted is dropped once
  // the timer is idle; a session already under way keeps its label.
  const linked = useMemo(() => {
    if (!timer.taskId) return null
    const live = tasks.find((t) => t.id === timer.taskId)
    if (live) return { id: live.id, title: live.title }
    return active && timer.taskTitle ? { id: timer.taskId, title: timer.taskTitle } : null
  }, [tasks, timer.taskId, timer.taskTitle, active])

  const statusLine = !ready ? ''
    : timer.status === 'paused' ? 'Paused'
    : timer.status === 'running' && timer.endAt !== null
      ? `Ends ${new Date(timer.endAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
      : isFocus ? 'Ready when you are' : 'Take a breather'

  const primaryLabel = timer.status === 'running' ? 'Pause'
    : timer.status === 'paused' ? 'Resume'
    : isFocus ? 'Start focus' : 'Start break'

  const shown = showAll ? history.slice(0, 60) : history.slice(0, RECENT_COUNT)
  const todayKey = now ? dayKey(now) : ''
  const yesterdayKey = now ? dayKey(now - 86_400_000) : ''
  const sessionWhen = (s: FocusSession) => {
    const key = dayKey(s.endedAt)
    const d = new Date(s.endedAt)
    const day = key === todayKey ? 'Today'
      : key === yesterdayKey ? 'Yesterday'
      : d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
    return `${day}, ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
  }

  const presetActive = (p: (typeof PRESETS)[number]) =>
    settings.focusMin === p.focusMin && settings.shortMin === p.shortMin && settings.longMin === p.longMin

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="Focus"
        subtitle={
          !ready ? 'One thing at a time'
            : summary.todaySessions > 0
              ? `${formatMinutes(summary.todayMin)} focused today`
              : 'One thing at a time'
        }
        actions={
          <button type="button" onClick={() => setSheet('settings')} aria-label="Timer settings" className="icon-btn icon-btn-solid">
            <SlidersHorizontal size={19} aria-hidden />
          </button>
        }
      />

      <div className="flex flex-col gap-4 md:gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-x-6">
        {/* ---- Timer ---- */}
        <section
          aria-label="Timer"
          className="nafs-card anim-up flex flex-col items-center gap-5 px-4 py-5 [--dial:max(11rem,min(68vw,44dvh,17.5rem))] sm:px-6 sm:py-7 lg:[--dial:max(12rem,min(20rem,50dvh))]"
        >
          <div className="w-full max-w-sm">
            <Segmented
              label="Timer mode"
              value={timer.mode}
              onChange={selectMode}
              options={MODE_OPTIONS.map((o) => ({ ...o, disabled: active && o.value !== timer.mode }))}
              className="[&>button]:min-h-[40px] [&>button]:px-2"
            />
            {active && (
              <p className="mt-2 text-center text-xs text-muted-foreground">Reset or skip to change mode.</p>
            )}
          </div>

          <ProgressRing
            value={ready ? elapsed : 0}
            max={timer.durationMs}
            size={280}
            strokeWidth={12}
            color={color}
            label={ready ? `${MODE_LABEL[timer.mode]}: ${clock} remaining` : 'Timer loading'}
            className="!h-[var(--dial)] !w-[var(--dial)] [&>svg]:h-full [&>svg]:w-full"
          >
            <span className="section-header" style={{ color }}>{MODE_LABEL[timer.mode]}</span>
            {ready ? (
              <span
                role="timer"
                aria-live="off"
                className="mt-2 font-bold leading-none tabular-nums text-foreground"
                style={{
                  fontFamily: 'var(--font-display), var(--font-inter), system-ui, sans-serif',
                  letterSpacing: '-0.03em',
                  // Scales with the dial, so it also fits in landscape and with 3-digit minutes.
                  fontSize: 'clamp(2.25rem, calc(var(--dial) * 0.23), 3.75rem)',
                }}
              >
                {clock}
              </span>
            ) : (
              <Skeleton className="mt-2 h-12 w-32 rounded-xl" />
            )}
            <span className="mt-2.5 min-h-[16px] text-xs font-medium text-muted-foreground">{statusLine}</span>
          </ProgressRing>

          {/* Position in the set */}
          <div className="flex flex-col items-center gap-2" aria-label={`${cycle} of ${settings.longEvery} focus sessions done in this set`} role="img">
            <div className="flex items-center gap-1.5">
              {Array.from({ length: settings.longEvery }, (_, i) => (
                <span
                  key={i}
                  className={cn(
                    'h-1.5 rounded-full transition-all duration-200',
                    i < cycle ? 'w-5 bg-gold'
                      : i === cycle && isFocus ? 'w-5 bg-gold/30'
                      : 'w-1.5 bg-white/15',
                  )}
                />
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              {isFocus
                ? `Session ${Math.min(cycle + 1, settings.longEvery)} of ${settings.longEvery}`
                : timer.mode === 'long' ? 'Set complete. Enjoy the long break.' : `${cycle} of ${settings.longEvery} sessions done`}
            </p>
          </div>

          {/* Controls */}
          <div className="flex w-full max-w-sm items-center justify-center gap-3">
            <button
              type="button"
              onClick={reset}
              disabled={!ready || !active}
              aria-label="Reset timer"
              className="icon-btn icon-btn-solid h-[52px] w-[52px] rounded-2xl"
            >
              <RotateCcw size={20} aria-hidden />
            </button>
            <button
              type="button"
              onClick={timer.status === 'running' ? pause : start}
              disabled={!ready}
              className={cn('btn btn-lg min-w-0 flex-1', timer.status === 'running' ? 'btn-secondary' : 'btn-gold')}
            >
              {timer.status === 'running' ? <Pause size={19} aria-hidden /> : <Play size={19} aria-hidden />}
              <span className="truncate">{primaryLabel}</span>
            </button>
            <button
              type="button"
              onClick={skip}
              disabled={!ready || !active}
              aria-label={isFocus ? 'End session now and log the time so far' : 'Skip break'}
              className="icon-btn icon-btn-solid h-[52px] w-[52px] rounded-2xl"
            >
              <SkipForward size={20} aria-hidden />
            </button>
          </div>

          {/* Linked task */}
          <button
            type="button"
            onClick={() => setSheet('task')}
            disabled={!ready}
            className="surface-inset pressable flex min-h-[56px] w-full max-w-sm items-center gap-3 px-3 py-2 text-left"
          >
            <span className={cn('icon-tile h-9 w-9 rounded-lg', linked && 'icon-tile-gold')} aria-hidden>
              <Target size={17} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {linked ? 'Focusing on' : 'Task'}
              </span>
              <span className={cn('block truncate text-[15px] font-medium leading-snug', linked ? 'text-foreground' : 'text-muted-foreground')}>
                {linked ? linked.title : 'Link a task (optional)'}
              </span>
            </span>
            <ChevronRight size={18} className="flex-shrink-0 text-muted-foreground" aria-hidden />
          </button>
        </section>

        {/* ---- Summary + history ---- */}
        <div className="flex min-w-0 flex-col gap-4 md:gap-5">
          <section aria-label="Focus summary" className="grid grid-cols-3 gap-2 anim-up anim-d1">
            <div className="stat-tile">
              {ready ? <span className="stat-value">{formatMinutes(summary.todayMin)}</span> : <Skeleton className="h-5 w-12" />}
              <span className="stat-label">Today</span>
            </div>
            <div className="stat-tile">
              {ready ? <span className="stat-value">{formatMinutes(summary.weekMin)}</span> : <Skeleton className="h-5 w-12" />}
              <span className="stat-label">This week</span>
            </div>
            <div className="stat-tile">
              {ready ? <span className="stat-value">{summary.todaySessions}</span> : <Skeleton className="h-5 w-8" />}
              <span className="stat-label">Sessions</span>
            </div>
          </section>

          <section aria-labelledby="focus-recent" className="anim-up anim-d2">
            <div className="section-row">
              <h2 id="focus-recent" className="section-header">Recent sessions</h2>
              {history.length > RECENT_COUNT && (
                <button
                  type="button"
                  onClick={() => setShowAll((v) => !v)}
                  aria-expanded={showAll}
                  className="-my-2 -mr-2 inline-flex min-h-[44px] items-center rounded-lg px-2 text-[13px] font-semibold text-gold"
                >
                  {showAll ? 'Show less' : 'Show all'}
                </button>
              )}
            </div>
            {!ready ? (
              <div className="nafs-card space-y-3 p-4" aria-hidden>
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-4 w-2/3 opacity-70" />
              </div>
            ) : history.length === 0 ? (
              <EmptyState
                icon={<Timer size={24} />}
                title="No sessions yet"
                description="Finish a focus session and it is logged here, on this device."
              />
            ) : (
              <ul className="nafs-card list-group">
                {shown.map((s) => (
                  <li key={s.id}>
                    <SwipeRow end={{ label: 'Remove', icon: <Trash2 size={16} aria-hidden />, tone: 'red', onAction: () => removeSession(s) }}>
                      {/* Not tappable, so no pressed / hover state. */}
                      <div className="flex min-h-[56px] w-full items-center gap-3 px-4 py-3">
                        <span className="min-w-0 flex-1">
                          <span className="list-row-title block">{s.taskTitle ?? 'Focus session'}</span>
                          <span className="list-row-sub block">{sessionWhen(s)}</span>
                        </span>
                        <span className="flex-shrink-0 text-sm font-semibold tabular-nums text-foreground">
                          {formatMinutes(s.minutes)}
                        </span>
                      </div>
                    </SwipeRow>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {/* ---- Task picker ---- */}
      <Sheet open={sheet === 'task'} onClose={closeSheet} title="Focus on">
        {tasks.length === 0 ? (
          <EmptyState
            bare
            icon={<Target size={24} />}
            title="No open tasks"
            description="Add a task and you can aim a session at it."
            action={<Link href="/tasks" className="btn btn-secondary">Go to Tasks</Link>}
          />
        ) : (
          <ul className="list-group -mx-1 border border-white/[0.07]">
            <li>
              <button type="button" onClick={() => linkTask(null)} aria-pressed={!linked} className="list-row">
                <span className="min-w-0 flex-1 list-row-title text-muted-foreground">No task</span>
                {!linked && <Check size={18} className="flex-shrink-0 text-gold" aria-hidden />}
              </button>
            </li>
            {tasks.map((t) => {
              const selected = linked?.id === t.id
              return (
                <li key={t.id}>
                  <button type="button" onClick={() => linkTask(t)} aria-pressed={selected} className="list-row">
                    <span
                      aria-hidden
                      className={cn('h-2 w-2 flex-shrink-0 rounded-full',
                        t.priority === 'high' ? 'bg-red-500' : t.priority === 'medium' ? 'bg-gold' : 'bg-white/30')}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="list-row-title block">{t.title}</span>
                      <span className="list-row-sub block">{TYPE_LABEL[t.type]} task</span>
                    </span>
                    {selected && <Check size={18} className="flex-shrink-0 text-gold" aria-hidden />}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </Sheet>

      {/* ---- Settings ---- */}
      <Sheet open={sheet === 'settings'} onClose={closeSheet} title="Timer settings">
        <div className="space-y-5">
          <div>
            <p className="field-label" id="focus-presets">Presets</p>
            <div className="flex flex-wrap gap-2" role="group" aria-labelledby="focus-presets">
              {PRESETS.map((p) => (
                <button
                  key={p.focusMin}
                  type="button"
                  aria-pressed={presetActive(p)}
                  onClick={() => updateSettings(p)}
                  className="chip min-h-[44px] tabular-nums"
                >
                  {p.focusMin} / {p.shortMin}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="field-label">Lengths</p>
            <div className="list-group border border-white/[0.07]">
              <Stepper label="Focus" unit="min" value={settings.focusMin} {...LIMITS.focusMin}
                onChange={(v) => updateSettings({ focusMin: v })} />
              <Stepper label="Short break" unit="min" value={settings.shortMin} {...LIMITS.shortMin}
                onChange={(v) => updateSettings({ shortMin: v })} />
              <Stepper label="Long break" unit="min" value={settings.longMin} {...LIMITS.longMin}
                onChange={(v) => updateSettings({ longMin: v })} />
              <Stepper label="Long break after" unit="sessions" value={settings.longEvery} {...LIMITS.longEvery}
                onChange={(v) => updateSettings({ longEvery: v })} />
            </div>
            {active && <p className="field-hint">New lengths apply from the next phase.</p>}
          </div>

          <div>
            <p className="field-label">When a phase ends</p>
            <div className="list-group border border-white/[0.07]">
              <Toggle
                icon={<Zap size={17} aria-hidden />}
                label="Start the next phase automatically"
                checked={settings.autoStart}
                onChange={() => updateSettings({ autoStart: !settings.autoStart })}
              />
              <Toggle
                icon={<Volume2 size={17} aria-hidden />}
                label="Play a chime"
                checked={settings.sound}
                onChange={() => { unlockAudio(); updateSettings({ sound: !settings.sound }) }}
              />
              <Toggle
                icon={<Bell size={17} aria-hidden />}
                label="Send a notification"
                checked={settings.notify}
                onChange={() => { void toggleNotify() }}
              />
              {wakeSupported && (
                <Toggle
                  icon={<Sun size={17} aria-hidden />}
                  label="Keep the screen awake while running"
                  checked={settings.keepAwake}
                  onChange={() => updateSettings({ keepAwake: !settings.keepAwake })}
                />
              )}
            </div>
            <p className="field-hint">
              The timer keeps counting while your phone is locked and catches up when you come back. Chimes and
              notifications can only fire while NAFS is open.
            </p>
          </div>

          <button type="button" onClick={clearHistory} disabled={history.length === 0} className="btn btn-danger btn-block">
            <Trash2 size={17} aria-hidden /> Clear focus history
          </button>
        </div>
      </Sheet>
    </div>
  )
}

// ============================================================
// Settings rows
// ============================================================
function Stepper({ label, unit, value, min, max, step, onChange }: {
  label: string; unit: string; value: number; min: number; max: number; step: number
  onChange: (value: number) => void
}) {
  return (
    <div className="flex min-h-[56px] items-center gap-2 py-1.5 pl-4 pr-1.5">
      <span className="min-w-0 flex-1 text-[15px] font-medium leading-snug text-foreground">{label}</span>
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - step))}
        disabled={value <= min}
        aria-label={`Decrease ${label.toLowerCase()}`}
        className="icon-btn icon-btn-solid"
      >
        <Minus size={17} aria-hidden />
      </button>
      <span className="w-[4.25rem] flex-shrink-0 text-center leading-tight" aria-live="polite">
        <span className="block text-base font-semibold tabular-nums text-foreground">{value}</span>
        <span className="block text-[11px] text-muted-foreground">{unit}</span>
      </span>
      <button
        type="button"
        onClick={() => onChange(Math.min(max, value + step))}
        disabled={value >= max}
        aria-label={`Increase ${label.toLowerCase()}`}
        className="icon-btn icon-btn-solid"
      >
        <Plus size={17} aria-hidden />
      </button>
    </div>
  )
}

function Toggle({ icon, label, checked, onChange }: {
  icon: React.ReactNode; label: string; checked: boolean; onChange: () => void
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={onChange} className="list-row">
      <span className="flex-shrink-0 text-muted-foreground">{icon}</span>
      <span className="min-w-0 flex-1 text-[15px] font-medium leading-snug text-foreground">{label}</span>
      <span
        aria-hidden
        className={cn(
          'relative h-[30px] w-[50px] flex-shrink-0 rounded-full transition-colors duration-200',
          checked ? 'bg-gold' : 'bg-white/15',
        )}
      >
        <span
          className={cn(
            'absolute left-[3px] top-[3px] h-6 w-6 rounded-full bg-white shadow transition-transform duration-200',
            checked && 'translate-x-5',
          )}
        />
      </span>
    </button>
  )
}
