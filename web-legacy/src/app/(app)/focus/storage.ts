// Focus timer state. Everything lives in localStorage on this device: the
// timer (so it survives a reload or the phone locking), the settings, and the
// history of finished sessions. No server data is written from here.

export type FocusMode = 'focus' | 'short' | 'long'
export type FocusStatus = 'idle' | 'running' | 'paused'

export interface FocusSettings {
  focusMin: number
  shortMin: number
  longMin: number
  /** A long break follows every N focus sessions. */
  longEvery: number
  /** Start the next phase without a tap when one ends while the app is open. */
  autoStart: boolean
  sound: boolean
  notify: boolean
  keepAwake: boolean
}

export interface FocusTimer {
  mode: FocusMode
  status: FocusStatus
  /** Epoch ms the running phase ends at. The clock is derived from this, never counted down. */
  endAt: number | null
  /** Time left while idle or paused. */
  remainingMs: number
  /** Full length of the current phase (for the ring). */
  durationMs: number
  /** When the current phase was first started. */
  startedAt: number | null
  /** Focus sessions finished in the current set. */
  cycle: number
  /** Local day the set belongs to; a new day starts a new set. */
  cycleDay: string
  taskId: string | null
  taskTitle: string | null
}

export interface FocusSession {
  id: string
  startedAt: number
  endedAt: number
  minutes: number
  taskId: string | null
  taskTitle: string | null
}

export const DEFAULT_SETTINGS: FocusSettings = {
  focusMin: 25,
  shortMin: 5,
  longMin: 15,
  longEvery: 4,
  autoStart: false,
  sound: true,
  notify: false,
  keepAwake: false,
}

export const LIMITS = {
  focusMin: { min: 5, max: 120, step: 5 },
  shortMin: { min: 1, max: 30, step: 1 },
  longMin: { min: 5, max: 60, step: 5 },
  longEvery: { min: 2, max: 8, step: 1 },
} as const

const KEY_SETTINGS = 'nafs:focus:settings'
const KEY_TIMER = 'nafs:focus:timer'
const KEY_HISTORY = 'nafs:focus:history'
const MAX_HISTORY = 600

function read(key: string): unknown {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function write(key: string, value: unknown): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* private mode or storage full: the timer still works for this visit */
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fallback
  return Math.min(max, Math.max(min, n))
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null
}

/** Local calendar day as YYYY-MM-DD. */
export function dayKey(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Epoch ms of local midnight on the Monday of the week containing `ts`. */
export function weekStart(ts: number): number {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d.getTime()
}

export function durationFor(mode: FocusMode, s: FocusSettings): number {
  const min = mode === 'focus' ? s.focusMin : mode === 'short' ? s.shortMin : s.longMin
  return min * 60_000
}

export function sanitizeSettings(v: unknown): FocusSettings {
  const o = isRecord(v) ? v : {}
  const d = DEFAULT_SETTINGS
  return {
    focusMin: clampInt(o.focusMin, LIMITS.focusMin.min, LIMITS.focusMin.max, d.focusMin),
    shortMin: clampInt(o.shortMin, LIMITS.shortMin.min, LIMITS.shortMin.max, d.shortMin),
    longMin: clampInt(o.longMin, LIMITS.longMin.min, LIMITS.longMin.max, d.longMin),
    longEvery: clampInt(o.longEvery, LIMITS.longEvery.min, LIMITS.longEvery.max, d.longEvery),
    autoStart: bool(o.autoStart, d.autoStart),
    sound: bool(o.sound, d.sound),
    notify: bool(o.notify, d.notify),
    keepAwake: bool(o.keepAwake, d.keepAwake),
  }
}

export function idleTimer(mode: FocusMode, s: FocusSettings, now: number, keep?: Partial<FocusTimer>): FocusTimer {
  const durationMs = durationFor(mode, s)
  return {
    mode,
    status: 'idle',
    endAt: null,
    remainingMs: durationMs,
    durationMs,
    startedAt: null,
    cycle: keep?.cycle ?? 0,
    cycleDay: keep?.cycleDay ?? dayKey(now),
    taskId: keep?.taskId ?? null,
    taskTitle: keep?.taskTitle ?? null,
  }
}

export function loadSettings(): FocusSettings {
  return sanitizeSettings(read(KEY_SETTINGS))
}

export function saveSettings(s: FocusSettings): void {
  write(KEY_SETTINGS, s)
}

export function loadTimer(s: FocusSettings, now: number): FocusTimer {
  const o = read(KEY_TIMER)
  if (!isRecord(o)) return idleTimer('focus', s, now)
  const mode: FocusMode = o.mode === 'short' || o.mode === 'long' ? o.mode : 'focus'
  const status: FocusStatus = o.status === 'running' || o.status === 'paused' ? o.status : 'idle'
  const keep = {
    cycle: clampInt(o.cycle, 0, LIMITS.longEvery.max, 0),
    cycleDay: str(o.cycleDay) ?? dayKey(now),
    taskId: str(o.taskId),
    taskTitle: str(o.taskTitle),
  }
  const base = idleTimer(mode, s, now, keep)
  if (status === 'idle') return base

  const maxMs = 24 * 60 * 60_000
  const durationMs = clampInt(o.durationMs, 1000, maxMs, base.durationMs)
  const startedAt = typeof o.startedAt === 'number' && Number.isFinite(o.startedAt) ? o.startedAt : null
  if (status === 'running') {
    // A running timer without a usable end time cannot be resumed honestly.
    if (typeof o.endAt !== 'number' || !Number.isFinite(o.endAt)) return base
    return { ...base, status, endAt: o.endAt, durationMs, remainingMs: durationMs, startedAt }
  }
  return { ...base, status, durationMs, remainingMs: clampInt(o.remainingMs, 0, durationMs, durationMs), startedAt }
}

export function saveTimer(t: FocusTimer): void {
  write(KEY_TIMER, t)
}

export function loadHistory(): FocusSession[] {
  const o = read(KEY_HISTORY)
  if (!Array.isArray(o)) return []
  const out: FocusSession[] = []
  for (const item of o) {
    if (!isRecord(item)) continue
    const { id, startedAt, endedAt, minutes } = item
    if (typeof id !== 'string' || typeof endedAt !== 'number' || !Number.isFinite(endedAt)) continue
    if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) continue
    out.push({
      id,
      startedAt: typeof startedAt === 'number' && Number.isFinite(startedAt) ? startedAt : endedAt - minutes * 60_000,
      endedAt,
      minutes: Math.round(minutes),
      taskId: str(item.taskId),
      taskTitle: str(item.taskTitle),
    })
  }
  // Newest first.
  return out.sort((a, b) => b.endedAt - a.endedAt).slice(0, MAX_HISTORY)
}

export function saveHistory(list: FocusSession[]): void {
  write(KEY_HISTORY, list.slice(0, MAX_HISTORY))
}

export interface FocusSummary {
  todayMin: number
  weekMin: number
  todaySessions: number
}

export function summarize(history: FocusSession[], now: number): FocusSummary {
  const today = dayKey(now)
  const week = weekStart(now)
  let todayMin = 0
  let weekMin = 0
  let todaySessions = 0
  for (const s of history) {
    if (s.endedAt >= week) weekMin += s.minutes
    if (dayKey(s.endedAt) === today) {
      todayMin += s.minutes
      todaySessions += 1
    }
  }
  return { todayMin, weekMin, todaySessions }
}

/** 45 -> "45m", 80 -> "1h 20m", 120 -> "2h". */
export function formatMinutes(min: number): string {
  if (min < 60) return `${min}m`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

/** Remaining ms -> "24:59" (minutes may exceed 59). */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}
