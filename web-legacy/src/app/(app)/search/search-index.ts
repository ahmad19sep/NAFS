import {
  Repeat, ListTodo, Target, Flag, Trophy, Mountain, Plus, Wand2, ClipboardCheck, Timer,
  Sparkles, NotebookPen, CircleDot, MoonStar, HeartPulse, Settings,
  type LucideIcon,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { navSections } from '@/components/ui/nav'
import { GOAL_TYPE_BY_KEY, progressFromMilestones, type GoalType } from '@/lib/goals'
import { isMissed, periodAnchorFor, periodLabel, type Task, type TaskType } from '@/lib/tasks'
import { todayString } from '@/lib/utils'

/* ------------------------------------------------------------------ */
/* Text folding: case, accent and Arabic-diacritic insensitive         */
/* ------------------------------------------------------------------ */

// Latin combining marks, Arabic harakat, superscript alef and tatweel. Written as escapes so no editor can normalise them away.
const MARKS = /[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g

/** Folded text plus, for every folded code unit, the original slice it came from. */
export interface Folded {
  text: string
  start: number[]
  end: number[]
}

export function fold(input: string): Folded {
  let text = ''
  const start: number[] = []
  const end: number[] = []
  let i = 0
  for (const ch of input) {
    const f = ch.normalize('NFD').replace(MARKS, '').toLowerCase()
    if (f.length === 0) {
      // A bare combining mark: keep it attached to the letter before it.
      if (end.length > 0) end[end.length - 1] = i + ch.length
    } else {
      for (let k = 0; k < f.length; k++) {
        start.push(i)
        end.push(i + ch.length)
      }
      text += f
    }
    i += ch.length
  }
  return { text, start, end }
}

export function foldQuery(query: string): { text: string; tokens: string[] } {
  const tokens = fold(query).text.split(/\s+/).filter(Boolean)
  return { text: tokens.join(' '), tokens }
}

/** Merged [from, to) ranges of the ORIGINAL string that match any token. */
export function matchRanges(folded: Folded, tokens: string[]): Array<[number, number]> {
  const found: Array<[number, number]> = []
  for (const token of tokens) {
    let at = folded.text.indexOf(token)
    while (at !== -1) {
      found.push([folded.start[at], folded.end[at + token.length - 1]])
      at = folded.text.indexOf(token, at + token.length)
    }
  }
  if (found.length < 2) return found
  found.sort((a, b) => a[0] - b[0])
  const merged: Array<[number, number]> = [found[0]]
  for (let k = 1; k < found.length; k++) {
    const last = merged[merged.length - 1]
    if (found[k][0] <= last[1]) last[1] = Math.max(last[1], found[k][1])
    else merged.push(found[k])
  }
  return merged
}

/* ------------------------------------------------------------------ */
/* Entries                                                             */
/* ------------------------------------------------------------------ */

export type GroupId = 'habit' | 'task' | 'goal' | 'challenge' | 'dream' | 'action' | 'section'

export const GROUPS: Array<{ id: GroupId; label: string; noun: [string, string] }> = [
  { id: 'habit', label: 'Habits', noun: ['habit', 'habits'] },
  { id: 'task', label: 'Tasks', noun: ['task', 'tasks'] },
  { id: 'goal', label: 'Goals', noun: ['goal', 'goals'] },
  { id: 'challenge', label: 'Challenges', noun: ['challenge', 'challenges'] },
  { id: 'dream', label: 'Dream', noun: ['dream', 'dreams'] },
  { id: 'action', label: 'Actions', noun: ['action', 'actions'] },
  { id: 'section', label: 'Go to', noun: ['screen', 'screens'] },
]

export interface EntryBadge {
  text: string
  tone?: 'gold' | 'green' | 'red'
}

export interface Entry {
  /** Unique and safe to use inside a DOM id. */
  id: string
  group: GroupId
  title: string
  sub: string
  /** Where the result goes... */
  href?: string
  /** ...or what it does instead of navigating. */
  run?: 'quick-add' | 'plan'
  icon: LucideIcon
  /** The user's own emoji for the item, when it has one. */
  emoji?: string
  badge?: EntryBadge
  /** Tie-break inside a group: higher first. */
  weight: number
  fTitle: Folded
  fSub: Folded
  /** Folded subtitle + hidden keywords. */
  hay: string
}

type EntryInit = Omit<Entry, 'fTitle' | 'fSub' | 'hay'>

function makeEntry(init: EntryInit, extra = ''): Entry {
  const fSub = fold(init.sub)
  return { ...init, fTitle: fold(init.title), fSub, hay: `${fSub.text} ${fold(extra).text}` }
}

/* ------------------------------------------------------------------ */
/* Static entries: actions and app sections                            */
/* ------------------------------------------------------------------ */

interface ActionDef {
  id: string
  title: string
  sub: string
  icon: LucideIcon
  href?: string
  run?: Entry['run']
  keywords: string
  deen?: boolean
}

// Order matters: the first few are what an empty search screen offers.
const ACTIONS: ActionDef[] = [
  { id: 'log', title: 'Log something', sub: 'Quick add', icon: Plus, run: 'quick-add', keywords: 'add new record habit quick create' },
  { id: 'checkin', title: 'Check in', sub: 'Review your day', icon: ClipboardCheck, href: '/checkin', keywords: 'daily check-in checkin mood evening' },
  { id: 'focus', title: 'Start a focus session', sub: 'Focus timer', icon: Timer, href: '/focus', keywords: 'pomodoro deep work concentrate' },
  { id: 'plan', title: 'Plan with AI', sub: 'Turn an idea into habits and tasks', icon: Wand2, run: 'plan', keywords: 'add new create suggest overcome' },
  { id: 'coach', title: 'Ask the coach', sub: 'Coach', icon: Sparkles, href: '/coach', keywords: 'ai chat advice question help' },
  { id: 'journal', title: "Write today's log", sub: 'Daily log', icon: NotebookPen, href: '/log', keywords: 'journal diary reflection note' },
  { id: 'add-habit', title: 'Add a habit', sub: 'Opens Habits', icon: Repeat, href: '/habits', keywords: 'new create routine' },
  { id: 'add-task', title: 'Add a task', sub: 'Opens Tasks', icon: ListTodo, href: '/tasks', keywords: 'new create todo to-do' },
  { id: 'add-goal', title: 'Set a goal', sub: 'Opens Goals', icon: Target, href: '/goals', keywords: 'new add create target' },
  { id: 'add-challenge', title: 'Start a challenge', sub: 'Opens Challenges', icon: Trophy, href: '/challenges', keywords: 'new add create streak' },
  { id: 'tasbih', title: 'Count tasbih', sub: 'Tasbih counter', icon: CircleDot, href: '/tasbih', keywords: 'dhikr zikr', deen: true },
  { id: 'prayer', title: 'Log a prayer', sub: 'Deen', icon: MoonStar, href: '/deen', keywords: 'salah namaz quran fajr', deen: true },
  { id: 'health', title: 'Log health', sub: 'Health', icon: HeartPulse, href: '/health', keywords: 'weight sleep water meal' },
  { id: 'settings', title: 'Change settings', sub: 'Profile', icon: Settings, href: '/profile', keywords: 'notifications theme account preferences' },
]

export function staticEntries(deenEnabled: boolean): Entry[] {
  const actions = ACTIONS
    .filter((a) => deenEnabled || !a.deen)
    .map((a, i) => makeEntry({
      id: `action-${a.id}`, group: 'action', title: a.title, sub: a.sub,
      href: a.href, run: a.run, icon: a.icon, weight: -i,
    }, a.keywords))

  let order = 0
  const sections = navSections(deenEnabled).flatMap((section) =>
    section.items
      .filter((item) => item.href !== '/search')
      .map((item) => makeEntry({
        id: `section-${item.href.replace(/[^a-z0-9]+/gi, '-')}`,
        group: 'section', title: item.label, sub: section.title,
        href: item.href, icon: item.icon, weight: -(order++),
      }, item.keywords ?? '')),
  )
  return [...actions, ...sections]
}

/* ------------------------------------------------------------------ */
/* The user's own items                                                */
/* ------------------------------------------------------------------ */

type Row = Record<string, unknown>
interface QueryResult { data: unknown; error: unknown }

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const rows = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : [])

/**
 * Ask for the few columns search needs; if the database is on an older shape
 * and rejects one of them, fall back to the same `*` query the screens use.
 * Returns null when the source could not be loaded at all.
 */
async function pull(
  run: (cols: string) => PromiseLike<QueryResult>,
  cols: string,
  fallback = '*',
): Promise<Row[] | null> {
  try {
    let res = await run(cols)
    if (res.error) res = await run(fallback)
    if (res.error) return null
    return rows(res.data)
  } catch {
    return null
  }
}

const TASK_TYPE_LABEL: Record<TaskType, string> = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' }

function habitEntries(list: Row[]): Entry[] {
  return list.filter((h) => str(h.name)).map((h, i) => {
    const streak = num(h.current_streak)
    const paused = h.is_paused === true
    return makeEntry({
      id: `habit-${str(h.id) || i}`, group: 'habit', title: str(h.name),
      sub: paused ? 'Paused' : streak > 0 ? `${streak}-day streak` : 'Habit',
      href: '/habits', icon: Repeat, emoji: str(h.emoji) || undefined,
      weight: (paused ? 0 : 1000) + Math.min(streak, 999),
    }, `${str(h.why)} ${str(h.category)} ${str(h.subject_name)}`)
  })
}

function taskEntries(list: Row[], today: string): Entry[] {
  const seen = new Set<string>()
  const out: Entry[] = []
  // Newest period first, so a repeated title keeps its most recent copy.
  const sorted = [...list].sort((a, b) => str(b.period_date).localeCompare(str(a.period_date)))
  for (const [i, t] of sorted.entries()) {
    const title = str(t.title)
    const type = (['daily', 'weekly', 'monthly'] as const).find((k) => k === t.type) ?? 'daily'
    const period = str(t.period_date)
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(period)) continue
    const key = `${type}|${fold(title).text}`
    if (seen.has(key)) continue
    seen.add(key)

    const done = t.status === 'completed'
    const task = { type, status: done ? 'completed' : 'active', period_date: period } as Task
    const missed = isMissed(task, today)
    const current = period >= periodAnchorFor(type, today)
    const badge: EntryBadge | undefined = done
      ? { text: 'Done', tone: 'green' }
      : missed
        ? { text: 'Missed', tone: 'red' }
        : t.priority === 'high' ? { text: 'High', tone: 'gold' } : undefined

    out.push(makeEntry({
      id: `task-${str(t.id) || i}`, group: 'task', title,
      sub: `${TASK_TYPE_LABEL[type]} · ${periodLabel(type, period, today)}`,
      href: '/tasks', icon: ListTodo, badge,
      // Open and current first, then open, then finished; newest inside each.
      weight: (done ? 0 : current ? 2000 : 1000) + (sorted.length - i) / (sorted.length + 1),
    }, str(t.note)))
  }
  return out
}

function goalEntries(list: Row[]): Entry[] {
  const out: Entry[] = []
  list.forEach((g, i) => {
    const title = str(g.title)
    if (!title) return
    const milestones = rows(g.goal_milestones)
    const pct = Math.max(0, Math.min(100, Math.round(
      milestones.length > 0
        ? progressFromMilestones(milestones.map((m) => ({ done: m.done === true })))
        : num(g.progress_pct),
    )))
    const typeLabel = GOAL_TYPE_BY_KEY[g.goal_type as GoalType]?.label
    const goalId = str(g.id) || String(i)
    out.push(makeEntry({
      id: `goal-${goalId}`, group: 'goal', title,
      sub: typeLabel ? `${typeLabel} goal` : 'Goal',
      href: '/goals', icon: Target, emoji: str(g.emoji) || undefined,
      badge: pct >= 100 ? { text: 'Done', tone: 'green' } : { text: `${pct}%`, tone: pct > 0 ? 'gold' : undefined },
      weight: (pct >= 100 ? 1000 : 2000) - i,
    }, `${str(g.description)} ${str(g.category)}`))

    milestones.forEach((m, k) => {
      const name = str(m.title)
      if (!name) return
      const done = m.done === true
      out.push(makeEntry({
        id: `milestone-${str(m.id) || `${goalId}-${k}`}`, group: 'goal', title: name,
        sub: `Milestone · ${title}`,
        href: '/goals', icon: Flag,
        badge: done ? { text: 'Done', tone: 'green' } : undefined,
        weight: (done ? 0 : 500) - i,
      }))
    })
  })
  return out
}

function challengeEntries(list: Row[]): Entry[] {
  return list.filter((c) => str(c.title)).map((c, i) => {
    const status = str(c.status)
    const streak = num(c.current_streak)
    const days = num(c.duration_days)
    const active = status === 'active'
    const badge: EntryBadge | undefined = status === 'completed'
      ? { text: 'Completed', tone: 'green' }
      : active
        ? (streak > 0 ? { text: `${streak} in a row`, tone: 'gold' } : undefined)
        : status ? { text: status.charAt(0).toUpperCase() + status.slice(1) } : undefined
    return makeEntry({
      id: `challenge-${str(c.id) || i}`, group: 'challenge', title: str(c.title),
      sub: days > 0 ? `${days}-day challenge` : 'Challenge',
      href: '/challenges', icon: Trophy, emoji: str(c.emoji) || undefined, badge,
      weight: (active ? 1000 : 0) - i,
    }, str(c.description))
  })
}

function dreamEntries(list: Row[]): Entry[] {
  return list.filter((d) => str(d.statement)).map((d, i) => makeEntry({
    id: `dream-${str(d.id) || i}`, group: 'dream', title: str(d.statement),
    sub: str(d.why) || 'Your dream',
    href: '/dreams', icon: Mountain, weight: -i,
  }))
}

export interface SearchIndex {
  entries: Entry[]
  /** Human names of the sources that could not be loaded. */
  failed: string[]
}

/** One light round of queries; everything after this is filtered in memory. */
export async function fetchIndex(userId: string): Promise<SearchIndex> {
  const supabase = createClient()
  const today = todayString()
  const since = new Date()
  since.setMonth(since.getMonth() - 6)
  const sinceStr = since.toISOString().split('T')[0]

  const [habits, tasks, goals, challenges, dreams] = await Promise.all([
    pull((cols) => supabase.from('habits').select(cols)
      .eq('user_id', userId).eq('is_active', true).order('sort_order'),
    'id, name, emoji, current_streak, is_paused, why, category, subject_name'),
    pull((cols) => supabase.from('tasks').select(cols)
      .eq('user_id', userId).gte('period_date', sinceStr)
      .order('period_date', { ascending: false }).limit(600),
    'id, title, note, type, priority, status, period_date'),
    pull((cols) => supabase.from('goals').select(cols)
      .eq('user_id', userId).order('created_at', { ascending: false }),
    'id, title, emoji, description, goal_type, category, progress_pct, goal_milestones(id, title, done)',
    '*, goal_milestones(*)'),
    pull((cols) => supabase.from('challenges').select(cols)
      .eq('user_id', userId).order('created_at', { ascending: false }),
    'id, title, emoji, description, duration_days, current_streak, status'),
    pull((cols) => supabase.from('dreams').select(cols).eq('user_id', userId).limit(5),
    'id, statement, why'),
  ])

  const failed: string[] = []
  if (!habits) failed.push('habits')
  if (!tasks) failed.push('tasks')
  if (!goals) failed.push('goals')
  if (!challenges) failed.push('challenges')
  if (!dreams) failed.push('dreams')

  return {
    failed,
    entries: [
      ...habitEntries(habits ?? []),
      ...taskEntries(tasks ?? [], today),
      ...goalEntries(goals ?? []),
      ...challengeEntries(challenges ?? []),
      ...dreamEntries(dreams ?? []),
    ],
  }
}

/* ------------------------------------------------------------------ */
/* Matching                                                            */
/* ------------------------------------------------------------------ */

const BOUNDARY = /[\s\-_/.,:;()'"&+]/

function atWordStart(text: string, token: string): boolean {
  let at = text.indexOf(token)
  while (at !== -1) {
    if (at === 0 || BOUNDARY.test(text[at - 1])) return true
    at = text.indexOf(token, at + 1)
  }
  return false
}

/** 0 = no match. Every token has to appear somewhere in the entry. */
export function scoreEntry(entry: Entry, queryText: string, tokens: string[]): number {
  const title = entry.fTitle.text
  let inTitle = 0
  for (const token of tokens) {
    if (title.includes(token)) inTitle++
    else if (!entry.hay.includes(token)) return 0
  }
  if (inTitle < tokens.length) return inTitle > 0 ? 40 : 20
  if (title === queryText) return 110
  if (title.startsWith(queryText)) return 100
  if (tokens.every((token) => atWordStart(title, token))) return 80
  return 60
}

export interface ResultGroup {
  id: GroupId
  label: string
  items: Entry[]
  best: number
}

export function searchEntries(entries: Entry[], query: string): ResultGroup[] {
  const { text, tokens } = foldQuery(query)
  if (tokens.length === 0) return []

  const byGroup = new Map<GroupId, Array<{ entry: Entry; score: number }>>()
  for (const entry of entries) {
    const score = scoreEntry(entry, text, tokens)
    if (score === 0) continue
    const bucket = byGroup.get(entry.group)
    if (bucket) bucket.push({ entry, score })
    else byGroup.set(entry.group, [{ entry, score }])
  }

  const groups: ResultGroup[] = []
  for (const def of GROUPS) {
    const bucket = byGroup.get(def.id)
    if (!bucket) continue
    bucket.sort((a, b) => b.score - a.score || b.entry.weight - a.entry.weight)
    groups.push({ id: def.id, label: def.label, items: bucket.map((b) => b.entry), best: bucket[0].score })
  }
  // Strongest group first; GROUPS order (the user's own things first) breaks ties.
  return groups
    .map((group, i) => ({ group, i }))
    .sort((a, b) => b.group.best - a.group.best || a.i - b.i)
    .map((x) => x.group)
}
